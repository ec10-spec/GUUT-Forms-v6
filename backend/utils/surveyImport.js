import XLSX from "xlsx";
import { httpError } from "./http.js";
import { validateValue } from "./answers.js";
import { toDate, MAX_IMPORT_ROWS } from "./importer.js";

// Builds a form FROM a survey export: SurveyMonkey first, and any one-row-per-response file (Google Forms,
// Typeform, Excel). SurveyMonkey's "All responses" export can use two header rows: the question, then
// "Response", "Open-Ended Response" or one column per choice. Question types are guessed from the answers
// and the person can change them before anything is saved.

const norm = (s) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
const low = (s) => norm(s).toLowerCase();
export const IMPORT_TYPES = ["text", "textarea", "number", "email", "date", "checkbox", "select", "rating"];
const DROP = /^(respondent ?id|collector ?id|ip address|custom data( \d+)?|response id|submission id|network id|#|user agent|tags|collector|language|start date \(utc\))$/;
const WHEN = ["end date", "submit date (utc)", "submitted at", "submit date", "timestamp", "date submitted", "submitted", "date modified", "date created", "start date"];
const PERSON = /^(email address|first name|last name)$/;
const GENERIC = /^(response|open-ended response|)$/;
const OTHER = /^other\b/;
const MAX_FIELDS = 300;

/** Rows of trimmed strings. CSV is read as plain UTF-8 text so answers like "1-5" don't turn into dates. */
function readGrid(base64) {
  if (typeof base64 !== "string" || !base64) throw httpError(400, "Choose a file to import.");
  const buf = Buffer.from(base64, "base64");
  const binary = (buf[0] === 0x50 && buf[1] === 0x4b) || (buf[0] === 0xd0 && buf[1] === 0xcf);
  if (buf.subarray(0, 4).toString() === "%PDF") throw httpError(400, "That is a PDF. Export the responses as CSV or Excel instead.");
  let wb;
  try {
    wb = binary ? XLSX.read(buf, { type: "buffer", cellDates: true }) : XLSX.read(buf.toString("utf8").replace(/^\ufeff/, ""), { type: "string", raw: true });
  } catch { throw httpError(400, "Couldn't read that file. Use a .csv, .xlsx or .xls file. If you downloaded a .zip, unzip it first."); }
  let best = [];
  for (const n of wb.SheetNames) {
    const g = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: "", blankrows: false, dateNF: "yyyy-mm-dd" });
    if (g.length > best.length) best = g;
  }
  const width = best.reduce((m, r) => Math.max(m, r.length), 0);
  return best.map((r) => Array.from({ length: width }, (_, i) => String(r[i] ?? "").trim()));
}

/** Groups the columns into questions: [{ label, cols: [{ i, sub }] }]. */
function questionsOf(grid) {
  const head = grid[0].map(norm);
  const isMonkey = head.some((h) => /^respondent ?id$/i.test(h)) && head.some((h) => /^collector ?id$/i.test(h));
  const idCol = head.findIndex((h) => /^respondent ?id$/i.test(h));
  const second = grid[1] || [];
  const twoRows = isMonkey && !second[idCol] && second.some((c) => c);
  const groups = [];
  head.forEach((h, i) => {
    const sub = twoRows ? norm(second[i]) : "";
    if (h || !groups.length) groups.push({ label: h || `Column ${i + 1}`, named: !!h, cols: [{ i, sub }] });
    else if (twoRows) groups[groups.length - 1].cols.push({ i, sub });
    else groups.push({ label: `Column ${i + 1}`, named: false, cols: [{ i, sub: "" }] });
  });
  return { groups, rows: grid.slice(twoRows ? 2 : 1), isMonkey };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATEISH = /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})(\b.*)?$/;
const NUMBER = /^[-+]?\d+(\.\d+)?$/;
const distinct = (vals) => { const m = new Map(); for (const v of vals) { const k = low(v); if (k && !m.has(k)) m.set(k, norm(v)); } return m; };
const splitMulti = (v, comma = false) => String(v).split(comma ? /\s*[;,\n]\s*/ : /\s*[;\n]\s*/).map(norm).filter(Boolean);
/**
 * Google Sheets joins ticked boxes with ", ". That is only read as a list when the same pieces turn up in
 * different combinations, so a single choice such as "Sales, marketing" stays whole.
 */
function commaList(vals) {
  if (share(vals, (v) => v.includes(", ")) < 0.15) return null;
  const whole = [...distinct(vals).values()];
  const parts = distinct(whole.flatMap((v) => splitMulti(v, true)));
  const seen = (p) => whole.filter((v) => splitMulti(v, true).some((x) => low(x) === p)).length;
  const reused = [...parts.keys()].filter((p) => seen(p) > 1).length;
  if (parts.size < 2 || parts.size > 30 || parts.size > whole.length || reused < parts.size / 2 || [...parts.values()].some((p) => p.length > 60)) return null;
  return [...parts.values()].sort(byValue);
}
const share = (vals, test) => (vals.length ? vals.filter(test).length / vals.length : 0);
const byValue = (a, b) => a.localeCompare(b, "en", { numeric: true });

/** Best type for one column of answers. */
export function guessType(vals) {
  if (!vals.length) return { type: "text" };
  if (share(vals, (v) => EMAIL.test(v)) >= 0.9) return { type: "email" };
  if (vals.every((v) => NUMBER.test(v))) return { type: vals.every((v) => /^[1-5]$/.test(v)) ? "rating" : "number" };
  if (share(vals, (v) => DATEISH.test(v) && !!toDate(v)) >= 0.9) return { type: "date" };
  if (share(vals, (v) => v.includes(";")) >= 0.15) {
    const parts = distinct(vals.flatMap((v) => splitMulti(v)));
    if (parts.size <= 30 && parts.size < vals.length) return { type: "checkbox", options: [...parts.values()].sort(byValue) };
  }
  const listed = commaList(vals);
  if (listed) return { type: "checkbox", options: listed, comma: true };
  const d = distinct(vals);
  const longest = Math.max(...vals.map((v) => v.length));
  if (d.size <= 20 && longest <= 120 && vals.length >= 4 && d.size <= vals.length / 2) return { type: "select", options: [...d.values()].sort(byValue) };
  const avg = vals.reduce((n, v) => n + v.length, 0) / vals.length;
  return { type: longest > 200 || avg > 60 || vals.some((v) => v.includes("\n")) ? "textarea" : "text" };
}

/** Reads a file into questions with guessed types. Nothing is saved. */
export function readSurvey(base64, filename = "") {
  const grid = readGrid(base64);
  if (grid.length < 2) throw httpError(400, "The file needs a header row and at least one response.");
  const { groups, rows: all, isMonkey } = questionsOf(grid);
  const rows = all.filter((r) => r.some(Boolean));
  if (!rows.length) throw httpError(400, "That file has questions but no responses.");
  if (rows.length > MAX_IMPORT_ROWS) throw httpError(400, `That file has ${rows.length} responses. The limit is ${MAX_IMPORT_ROWS} per import.`);
  if (isMonkey === false && /summary/i.test(filename) && rows.length < 3) throw httpError(400, "That looks like a summary export. Export individual responses (one row per person) instead.");

  const column = (i) => rows.map((r) => r[i]).filter(Boolean);
  let when = -1;
  for (const w of WHEN) { const g = groups.find((x) => low(x.label) === w); if (g && column(g.cols[0].i).some((v) => toDate(v))) { when = g.cols[0].i; break; } }

  // Typeform: one column per choice, headed by the choice itself and holding its text when ticked. Side by
  // side, those columns are one question; an empty column just before them carries its wording.
  if (groups.every((g) => g.cols.length === 1)) {
    const ticked = (g) => { const v = column(g.cols[0].i); return g.named && v.length > 0 && v.every((x) => low(x) === low(g.label)); };
    for (let i = 0; i < groups.length; i++) {
      let n = i;
      while (n < groups.length && ticked(groups[n])) n++;
      if (n - i < 2) continue;
      const before = groups[i - 1];
      const titled = before?.named && !DROP.test(low(before.label)) && !WHEN.includes(low(before.label)) && !column(before.cols[0].i).length;
      const run = groups.slice(i, n);
      const merged = { label: titled ? before.label : "Choose all that apply", named: true, cols: run.map((g) => ({ i: g.cols[0].i, sub: g.label })) };
      groups.splice(titled ? i - 1 : i, run.length + (titled ? 1 : 0), merged);
      if (titled) i--;
    }
  }

  const questions = [];
  const add = (q) => questions.push({ key: `q${questions.length + 1}`, ...q });
  for (const g of groups) {
    const name = low(g.label);
    if (g.cols.some((c) => c.i === when) || DROP.test(name) || (when >= 0 && WHEN.includes(name))) continue;
    if (PERSON.test(name) && !column(g.cols[0].i).length) continue;
    if (!g.named && !g.cols.some((c) => column(c.i).length)) continue;
    // "Other (please specify)" next to a choice question holds free text, so it becomes its own question.
    const other = g.cols.length > 1 ? g.cols.filter((c) => OTHER.test(low(c.sub)) && column(c.i).some((v) => low(v) !== low(c.sub))) : [];
    const cols = g.cols.filter((c) => !other.includes(c));
    const tickBox = cols.length > 1 || (cols.length === 1 && other.length && !GENERIC.test(low(cols[0].sub)));
    if (tickBox && cols.every((c) => c.sub && column(c.i).every((v) => low(v) === low(c.sub)))) {
      add({ label: g.label, type: "checkbox", options: [...distinct(cols.map((c) => c.sub)).values()], cols: cols.map((c) => c.i), split: true });
    } else {
      for (const c of cols) add({ label: cols.length > 1 && !GENERIC.test(low(c.sub)) ? `${g.label}: ${c.sub}` : g.label, ...guessType(column(c.i)), cols: [c.i] });
    }
    for (const c of other) add({ label: `${g.label}: ${c.sub}`, type: "text", cols: [c.i] });
  }
  if (!questions.length) throw httpError(400, "No questions were found in that file.");
  if (questions.length > MAX_FIELDS) throw httpError(400, `That file has ${questions.length} questions. A form can have at most ${MAX_FIELDS}.`);
  for (const q of questions) {
    q.label = q.label.slice(0, 300);
    q.filled = rows.filter((r) => q.cols.some((i) => r[i])).length;
    q.sample = [...distinct(rows.map((r) => q.cols.map((i) => r[i]).filter(Boolean).join("; "))).values()].slice(0, 3).map((s) => s.slice(0, 80));
  }
  const title = norm(String(filename).replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ")).slice(0, 120) || "Imported survey";
  return { questions, rows, when, isMonkey, title };
}

export const surveyPreview = (s) => ({
  source: s.isMonkey ? "surveymonkey" : "other", title: s.title, rowCount: s.rows.length, hasDates: s.when >= 0,
  questions: s.questions.map(({ key, label, type, options, filled, sample, split }) => ({ key, label, type, options: options || [], filled, sample, fixed: !!split })),
});

/** Applies the person's choices ({ key: type | "skip" }) and converts every row to stored answers. */
export function buildSurvey(s, types = {}) {
  const used = s.questions.map((q) => {
    const t = types?.[q.key];
    if (t === "skip") return null;
    if (q.split || !IMPORT_TYPES.includes(t) || t === q.type) return q;
    const vals = s.rows.map((r) => r[q.cols[0]]).filter(Boolean);
    const comma = t === "checkbox" && !vals.some((v) => v.includes(";"));
    const options = t === "select" ? [...distinct(vals).values()] : t === "checkbox" ? [...distinct(vals.flatMap((v) => splitMulti(v, comma))).values()] : [];
    if (options.length > 200) throw httpError(400, `"${q.label}" has ${options.length} different answers, too many for a choice question. Use Text instead.`);
    return { ...q, type: t, comma, options: options.sort(byValue) };
  }).filter(Boolean);
  if (!used.length) throw httpError(400, "Keep at least one question.");
  const fields = used.map((q, order) => ({
    id: q.key, type: q.type, label: q.label || `Question ${order + 1}`, placeholder: "", required: false,
    options: ["select", "checkbox"].includes(q.type) ? (q.options?.length ? q.options : ["Option 1"]) : [], order,
    showIf: { fieldId: null, op: "eq", equals: null },
  }));
  let blanked = 0;
  const out = [];
  for (const r of s.rows) {
    const answers = {};
    let any = false;
    used.forEach((q, n) => {
      const f = fields[n];
      const key = new Map(f.options.map((o) => [low(o), o]));
      let v = r[q.cols[0]];
      if (q.type === "checkbox") v = (q.split ? q.cols.map((i) => r[i]).filter(Boolean) : splitMulti(v, q.comma)).map((x) => key.get(low(x)) ?? x);
      else if (q.type === "select") v = key.get(low(v)) ?? v;
      else if (q.type === "date" && v) v = toDate(v)?.toISOString().slice(0, 10) || v;
      else if (q.type === "number" && v) v = v.replace(/[,$\s]/g, "").replace(/%$/, "");
      else if (q.type === "text") v = v.slice(0, 500);
      else if (q.type === "textarea") v = v.slice(0, 5000);
      const { value, error } = validateValue(f, v);
      if (error) blanked++;
      answers[f.id] = value;
      if (Array.isArray(value) ? value.length : value !== "") any = true;
    });
    if (any) out.push({ answers, createdAt: s.when >= 0 ? toDate(r[s.when]) : null });
  }
  return { fields, rows: out, blanked, skipped: s.rows.length - out.length };
}
