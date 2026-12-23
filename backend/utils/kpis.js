import crypto from "crypto";
import { validateValue, visibleFieldIds, isEmpty } from "./answers.js";
import { httpError } from "./http.js";

// KPIs for a form's responses: a few headline numbers with an optional target, the change from the period
// before, a small trend, and a comparison between groups. All of it is worked out here in plain JS.

export const METRICS = {
  responses: { label: "Responses", unit: "count", types: null },
  average: { label: "Average", unit: "number", types: ["rating", "number"] },
  sum: { label: "Total", unit: "number", types: ["number"] },
  csat: { label: "Satisfaction score (4 and 5 out of 5)", unit: "percent", types: ["rating"] },
  nps: { label: "Net Promoter Score (0 to 10)", unit: "score", types: ["number", "select"] },
  share: { label: "Share choosing an answer", unit: "percent", types: ["select", "checkbox"] },
};
const MAX_KPIS = 12;
const round = (n, d = 1) => (n == null || !Number.isFinite(n) ? null : Number(n.toFixed(d)));
const RECOMMEND = /recommend|\bnps\b/i;
const isScale = (f) => f.type === "select" && (f.options || []).length >= 10 && (f.options || []).every((o) => { const n = parseInt(o, 10); return n >= 0 && n <= 10; });

/** Sensible KPIs for a form nobody has set up yet. */
export function suggestKpis(form) {
  const fields = [...(form.fields || [])].sort((a, b) => a.order - b.order);
  const out = [{ id: "responses", label: "Responses", metric: "responses" }];
  const cut = (s) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);
  const nps = fields.find((f) => (f.type === "number" && RECOMMEND.test(f.label)) || (isScale(f) && RECOMMEND.test(f.label)));
  if (nps) out.push({ id: "nps", label: cut(`NPS: ${nps.label}`), metric: "nps", fieldId: nps.id });
  for (const f of fields.filter((x) => x.type === "rating").slice(0, 2)) {
    out.push({ id: `csat_${f.id}`, label: cut(`Satisfied: ${f.label}`), metric: "csat", fieldId: f.id });
    out.push({ id: `avg_${f.id}`, label: cut(`Average: ${f.label}`), metric: "average", fieldId: f.id });
  }
  for (const f of fields.filter((x) => x.type === "number" && x !== nps).slice(0, 1)) out.push({ id: `avg_${f.id}`, label: cut(`Average: ${f.label}`), metric: "average", fieldId: f.id });
  return out.slice(0, 6);
}

/** Checks KPI settings against the form's questions. */
export function sanitizeKpis(input, form) {
  if (!Array.isArray(input)) throw httpError(400, "kpis must be a list.");
  if (input.length > MAX_KPIS) throw httpError(400, `A form can have at most ${MAX_KPIS} KPIs.`);
  const byId = new Map((form.fields || []).map((f) => [f.id, f]));
  return input.map((k) => {
    const m = METRICS[k?.metric];
    if (!m) throw httpError(400, "Choose what to measure.");
    const f = m.types ? byId.get(k.fieldId) : null;
    if (m.types && (!f || !m.types.includes(f.type))) throw httpError(400, `"${m.label}" needs a ${m.types.join(" or ")} question.`);
    if (k.metric === "share" && !(f.options || []).includes(k.option)) throw httpError(400, "Choose which answer to track.");
    const target = k.target === null || k.target === undefined || k.target === "" ? null : Number(k.target);
    if (target !== null && !Number.isFinite(target)) throw httpError(400, "The target must be a number.");
    const label = String(k.label || "").trim().slice(0, 80) || (k.metric === "share" ? `${k.option}: ${f.label}`.slice(0, 80) : f ? `${m.label.split(" (")[0]}: ${f.label}`.slice(0, 80) : m.label);
    return { id: String(k.id || crypto.randomBytes(5).toString("hex")).slice(0, 80), label, metric: k.metric, fieldId: f?.id || null, option: k.metric === "share" ? k.option : null, target };
  });
}

/** { value, n } for one KPI over some rows. Only valid answers to questions that were shown count. */
export function measure(kpi, field, rows, visible) {
  if (kpi.metric === "responses") return { value: rows.length, n: rows.length };
  if (!field) return { value: null, n: 0 };
  const vals = [];
  for (const r of rows) {
    if (!visible.get(r)?.has(field.id)) continue;
    const { value, error } = validateValue(field, r.answers?.[field.id]);
    if (!error && !isEmpty(value)) vals.push(value);
  }
  const n = vals.length;
  if (!n) return { value: null, n };
  const mean = () => vals.reduce((a, b) => a + b, 0) / n;
  switch (kpi.metric) {
    case "average": return { value: round(mean(), 2), n };
    case "sum": return { value: round(vals.reduce((a, b) => a + b, 0), 2), n };
    case "csat": return { value: round((vals.filter((v) => v >= 4).length / n) * 100), n };
    case "share": return { value: round((vals.filter((v) => (Array.isArray(v) ? v.includes(kpi.option) : v === kpi.option)).length / n) * 100), n };
    case "nps": {
      const s = vals.map((v) => (typeof v === "number" ? v : parseInt(v, 10))).filter((v) => v >= 0 && v <= 10);
      if (!s.length) return { value: null, n: 0 };
      return { value: round(((s.filter((v) => v >= 9).length - s.filter((v) => v <= 6).length) / s.length) * 100, 0), n: s.length };
    }
    default: return { value: null, n };
  }
}

const DAY = 86400000;
/**
 * days: 7, 14, 28, 30, 90 or 365, or 0 for all time (no comparison). by: a choice or rating question to compare groups.
 * Rows are oldest first.
 */
export function buildKpis(form, rows, { days = 30, by = null, now = new Date() } = {}) {
  const span = [7, 14, 28, 30, 90, 365].includes(Number(days)) ? Number(days) : 0;
  const fields = [...(form.fields || [])].sort((a, b) => a.order - b.order);
  const byId = new Map(fields.map((f) => [f.id, f]));
  const custom = Array.isArray(form.kpis);
  const kpis = custom ? form.kpis : suggestKpis(form);
  const visible = new Map(rows.map((r) => [r, visibleFieldIds(fields, r.answers || {})]));
  const at = (r) => +new Date(r.createdAt);
  const end = +now + 1;
  const start = span ? end - span * DAY : rows.length ? at(rows[0]) : end - DAY;
  const current = span ? rows.filter((r) => at(r) >= start && at(r) < end) : rows;
  const previous = span ? rows.filter((r) => at(r) >= start - span * DAY && at(r) < start) : [];
  const steps = 8, width = Math.max(1, (end - start) / steps);
  const buckets = Array.from({ length: steps }, () => []);
  for (const r of current) buckets[Math.min(steps - 1, Math.max(0, Math.floor((at(r) - start) / width)))].push(r);

  const seg = by ? byId.get(by) : null;
  const segOk = seg && ["select", "checkbox", "rating"].includes(seg.type);
  const groups = segOk ? (seg.type === "rating" ? [5, 4, 3, 2, 1] : seg.options || []).slice(0, 30).map((g) => {
    const inGroup = current.filter((r) => {
      if (!visible.get(r)?.has(seg.id)) return false;
      const { value, error } = validateValue(seg, r.answers?.[seg.id]);
      return !error && (Array.isArray(value) ? value.includes(g) : value === g);
    });
    return { label: seg.type === "rating" ? `${g} of 5` : String(g), rows: inGroup };
  }) : [];

  return {
    days: span, custom, total: current.length, previousTotal: span ? previous.length : null,
    kpis: kpis.map((k) => {
      const f = k.fieldId ? byId.get(k.fieldId) : null;
      const cur = measure(k, f, current, visible);
      const prev = span ? measure(k, f, previous, visible) : null;
      const comparable = prev && cur.value !== null && prev.value !== null && (k.metric !== "responses" || prev.n > 0);
      return {
        id: k.id, label: k.label, metric: k.metric, unit: METRICS[k.metric]?.unit || "number", fieldId: k.fieldId || null, option: k.option || null,
        question: f?.label || null, missing: !!k.fieldId && !f, value: cur.value, n: cur.n,
        previous: prev?.value ?? null, change: comparable ? round(cur.value - prev.value, 2) : null,
        target: k.target ?? null, met: k.target != null && cur.value !== null ? cur.value >= k.target : null,
        trend: buckets.map((b) => measure(k, f, b, visible).value),
      };
    }),
    segment: segOk ? { fieldId: seg.id, label: seg.label, groups: groups.map((g) => ({ label: g.label, responses: g.rows.length, values: kpis.map((k) => measure(k, byId.get(k.fieldId), g.rows, visible).value) })) } : null,
    segments: fields.filter((f) => ["select", "checkbox", "rating"].includes(f.type)).map((f) => ({ id: f.id, label: f.label })),
  };
}
