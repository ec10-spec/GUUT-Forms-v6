// Fast checks of the pure logic: no database, no network. They run before every Vercel build (vercel.json),
// so a deploy stops if one fails. Run: npm run test:unit
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { availabilityOf, cleanAvailability } from "../utils/availability.js";
import { validateValue, cleanSubmission } from "../utils/answers.js";
import { readSurvey, buildSurvey, guessType } from "../utils/surveyImport.js";
import { buildKpis, sanitizeKpis } from "../utils/kpis.js";
import { sanitizeSigners, signToken, parseSignToken, tokenOk, nextSigner, hashDocument } from "../utils/signing.js";
import { toDate, parseWorkbook, suggestMapping, cleanRows } from "../utils/importer.js";
import { PROVIDERS } from "../utils/aiProviders.js";
import { parseFilters, filterRows, crossTab, sanitizeView } from "../utils/analyticsView.js";
import { contentHash } from "../utils/approval.js";

const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
const field = (id, type, label, extra = {}) => ({ id, type, label, options: [], order: 0, ...extra });

test("the answer rules are identical in the app and on the server", () => {
  const body = (p) => { const s = fs.readFileSync(new URL(p, import.meta.url), "utf8"); return s.slice(s.indexOf("export const LIMITS")); };
  assert.equal(body("../utils/answers.js"), body("../../frontend/src/lib/answers.js"));
});

test("availability: closed, date, limit", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  assert.equal(availabilityOf({}, 0, now).open, true);
  assert.equal(availabilityOf({ closed: true }, 0, now).reason, "closed");
  assert.equal(availabilityOf({ closeAt: "2026-05-31" }, 0, now).reason, "date");
  assert.equal(availabilityOf({ closeAt: "2026-06-02" }, 0, now).open, true);
  assert.equal(availabilityOf({ maxResponses: 3 }, 2, now).open, true);
  assert.equal(availabilityOf({ maxResponses: 3 }, 3, now).reason, "limit");
  assert.deepEqual(cleanAvailability({ closed: false }, {}, { reason: "date" }, now), { closed: false, closeAt: null });
  assert.throws(() => cleanAvailability({ closeAt: "2020-01-01" }, {}, {}, now));
  assert.throws(() => cleanAvailability({ maxResponses: 0 }, {}, {}, now));
});

test("signature answers need a name and consent", () => {
  const f = field("s", "signature", "Sign here");
  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal(validateValue(f, { name: "Ann Lee", method: "typed", consent: true }).error, null);
  assert.equal(validateValue(f, { name: "Ann Lee", method: "drawn", image: png, consent: true }).value.image, png);
  assert.ok(validateValue(f, { name: "Ann Lee", method: "typed" }).error);
  assert.ok(validateValue(f, { name: "Ann Lee", method: "drawn", image: "data:text/html,x", consent: true }).error);
  assert.ok(validateValue(f, "Ann").error);
  assert.equal(cleanSubmission({ fields: [{ ...f, required: true }] }, {}).errors.length, 1);
});

test("SurveyMonkey export with two header rows", () => {
  const csv = [
    "Respondent ID,Collector ID,Start Date,End Date,IP Address,Email Address,First Name,How satisfied are you?,,Which do you use?,,,Rate us,Comments",
    ",,,,,,,Response,Other (please specify),Email,Phone,Chat,Response,Open-Ended Response",
    "118,42,03/01/2026 10:00:00 AM,03/01/2026 10:05:00 AM,1.2.3.4,,,Very satisfied,,Email,,Chat,5,\"Great, thanks\"",
    "119,42,03/02/2026 10:00:00 AM,03/02/2026 10:05:00 AM,1.2.3.4,,,Not satisfied,,,Phone,,2,Slow",
    "120,42,03/03/2026 10:00:00 AM,03/03/2026 10:05:00 AM,1.2.3.4,,,Very satisfied,,Email,,,4,",
    "121,42,03/04/2026 10:00:00 AM,03/04/2026 10:05:00 AM,1.2.3.4,,,,Depends on the day,Email,Phone,,5,Café visit",
  ].join("\n");
  const s = readSurvey(b64(csv), "Customer_Survey.csv");
  assert.equal(s.isMonkey, true);
  assert.equal(s.title, "Customer Survey");
  assert.deepEqual(s.questions.map((q) => [q.label, q.type]), [
    ["How satisfied are you?", "text"], ["How satisfied are you?: Other (please specify)", "text"],
    ["Which do you use?", "checkbox"], ["Rate us", "rating"], ["Comments", "text"],
  ]);
  const out = buildSurvey(s, { q1: "select", q5: "skip" });
  assert.equal(out.rows.length, 4);
  assert.deepEqual(out.fields[0].options, ["Not satisfied", "Very satisfied"]);
  assert.deepEqual(out.rows[0].answers.q3, ["Email", "Chat"]);
  assert.equal(out.rows[0].createdAt.toISOString().slice(0, 10), "2026-03-01");
  assert.ok(!JSON.stringify(out).includes("1.2.3.4"), "IP addresses are never imported");
});

test("one-header export: types, UTF-8 and ranges that look like dates", () => {
  const rows = ["1-5", "6-10", "1-5", "6-10", "1-5", "6-10"].map((r, i) => `2026-01-0${i + 1},${r},p${i}@x.co,${i * 10},"Red; Blue",Zoë`);
  const s = readSurvey(b64(["Timestamp,Team size,Email,Spend,Colours,Name", ...rows].join("\n")), "x.csv");
  const by = Object.fromEntries(s.questions.map((q) => [q.label, q]));
  assert.deepEqual(by["Team size"].options, ["1-5", "6-10"]);
  assert.equal(by.Email.type, "email"); assert.equal(by.Spend.type, "number"); assert.equal(by.Colours.type, "checkbox");
  assert.equal(by.Name.sample[0], "Zoë");
  assert.equal(guessType(["1", "5", "3"]).type, "rating");
  assert.throws(() => readSurvey(b64("Only a header"), "x.csv"));
});

test("KPIs: values, previous period, targets and groups", () => {
  const form = { fields: [field("r", "rating", "Overall", { order: 0 }), field("n", "number", "How likely are you to recommend us?", { order: 1 }), field("t", "select", "Team", { options: ["A", "B"], order: 2 })] };
  const now = new Date("2026-06-30T12:00:00Z");
  const row = (day, r, n, t) => ({ createdAt: new Date(`2026-${day}T10:00:00Z`), answers: { r, n, t } });
  const rows = [row("05-10", 1, 3, "A"), row("05-12", 5, 9, "B"), row("06-10", 5, 10, "A"), row("06-12", 4, 9, "A"), row("06-20", 2, 5, "B"), row("06-21", 5, 8, "B")];
  form.kpis = sanitizeKpis([{ metric: "csat", fieldId: "r", target: 80 }, { metric: "nps", fieldId: "n" }, { metric: "share", fieldId: "t", option: "A" }, { metric: "responses" }], form);
  const k = buildKpis(form, rows, { days: 30, by: "t", now });
  assert.deepEqual(k.kpis.map((x) => x.value), [75, 25, 50, 4]);
  assert.deepEqual(k.kpis.map((x) => x.previous), [50, 0, 50, 2]);
  assert.equal(k.kpis[0].met, false); assert.equal(k.kpis[3].change, 2);
  assert.deepEqual(k.segment.groups.map((g) => [g.label, g.responses, g.values[0]]), [["A", 2, 100], ["B", 2, 50]]);
  assert.throws(() => sanitizeKpis([{ metric: "csat", fieldId: "t" }], form));
  assert.ok(buildKpis({ ...form, kpis: undefined }, rows, { days: 0, now }).kpis.some((x) => x.metric === "nps"));
});

test("signing links and order", () => {
  const f = "a".repeat(24), s = "b".repeat(24);
  const t = parseSignToken(signToken(f, s, 1, "x@y.co"));
  assert.equal(t.index, 1); assert.equal(tokenOk(t, "x@y.co"), true); assert.equal(tokenOk(t, "z@y.co"), false);
  assert.equal(parseSignToken("nope"), null);
  assert.equal(nextSigner([{ status: "signed" }, { status: "pending" }]), 1);
  assert.equal(nextSigner([{ status: "declined" }, { status: "pending" }]), -1);
  assert.throws(() => sanitizeSigners([{ label: "Boss", email: "bad" }], []));
  assert.throws(() => sanitizeSigners([{ label: "Boss", source: "question", fieldId: "x" }], []));
  const d = { title: "T", fields: [{ id: "a", type: "text", label: "A" }] };
  assert.notEqual(hashDocument(d, { a: "1" }), hashDocument(d, { a: "2" }));
});

test("approval fingerprint follows content, not formatting", () => {
  const form = { title: "T", fields: [field("a", "text", "A")], theme: { primaryColor: "#ABCDEF" } };
  assert.equal(contentHash(form), contentHash({ ...form, theme: { primaryColor: "#abcdef", headerImage: null } }));
  assert.notEqual(contentHash(form), contentHash({ ...form, fields: [field("a", "text", "B")] }));
});

test("AI keys are checked per provider", () => {
  assert.deepEqual(Object.keys(PROVIDERS), ["anthropic", "openai", "gemini", "mistral"]);
  assert.ok(PROVIDERS.gemini.keyError("sk-abcdefghijklmnopqrstuv"));
  assert.equal(PROVIDERS.gemini.keyError("AIzaSyA1234567890abcdefghij"), null);
  assert.ok(PROVIDERS.anthropic.keyError("AIzaSyA1234567890abcdefghij"));
});

test("Gemini and Mistral requests and replies", async () => {
  const { runModel } = await import("../utils/aiProviders.js");
  const real = globalThis.fetch;
  const calls = [];
  const reply = (status, body) => { globalThis.fetch = async (url, o) => { calls.push({ url: String(url), headers: o.headers, body: JSON.parse(o.body) }); return new Response(JSON.stringify(body), { status }); }; };
  try {
    reply(200, { candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: "{\"a\":1}" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, thoughtsTokenCount: 2 } });
    const g = await runModel({ provider: "gemini", apiKey: "k", model: "gemini-3.8-flash", system: "S", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "yo" }, { role: "user", content: "go" }], maxTokens: 100 });
    assert.deepEqual(g, { text: "{\"a\":1}", inputTokens: 5, outputTokens: 5, truncated: false });
    assert.match(calls[0].url, /models\/gemini-3\.8-flash:generateContent$/);
    assert.equal(calls[0].headers["x-goog-api-key"], "k");
    assert.deepEqual(calls[0].body.contents.map((c) => c.role), ["user", "model", "user"]);
    reply(400, { error: { message: "API key not valid. Please pass a valid API key." } });
    await assert.rejects(runModel({ provider: "gemini", apiKey: "k", model: "m", system: "S", prompt: "p", maxTokens: 10 }), (e) => e.code === "BAD_API_KEY");
    reply(200, { choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    const m = await runModel({ provider: "mistral", apiKey: "k", model: "mistral-large-latest", system: "S", prompt: "p", maxTokens: 50 });
    assert.equal(m.text, "ok");
    const last = calls.at(-1);
    assert.equal(last.url, "https://api.mistral.ai/v1/chat/completions");
    assert.equal(last.body.max_tokens, 50); assert.equal(last.body.max_completion_tokens, undefined);
    await assert.rejects(runModel({ provider: "mistral", apiKey: "k", model: "m", system: "S", prompt: "p", maxTokens: 10, attachment: { kind: "pdf", base64: "eA==" } }), (e) => e.code === "ATTACHMENT_UNSUPPORTED");
  } finally { globalThis.fetch = real; }
});

test("analytics: filters, split and saved screen", () => {
  const form = { fields: [field("v", "select", "Visit", { options: ["New", "Weekly"] }), field("r", "rating", "Rate", { order: 1 }), field("c", "checkbox", "Order", { options: ["Tea", "Cake"], order: 2 }), field("t", "text", "Name", { order: 3 })] };
  const now = +new Date("2026-06-30T00:00:00Z");
  const row = (d, v, r, c) => ({ createdAt: new Date(now - d * 864e5), answers: { v, r, c } });
  const rows = [row(1, "New", 5, ["Tea"]), row(10, "Weekly", 4, ["Tea", "Cake"]), row(40, "Weekly", 5, []), row(2, "Gone", 5, [])];
  const f = (o) => parseFilters(JSON.stringify(o), form);
  assert.equal(filterRows(form, rows, { now, filters: f({ r: "5" }) }).length, 3);
  assert.equal(filterRows(form, rows, { now, days: 14, filters: f({ v: "Weekly" }) }).length, 1);
  assert.equal(filterRows(form, rows, { now, filters: f({ c: "Cake", v: "" }) }).length, 1);
  assert.throws(() => f({ t: "x" })); assert.throws(() => f({ gone: "x" })); assert.throws(() => parseFilters("{", form));
  const x = crossTab(form, rows, "r", "v");
  assert.deepEqual(x.groups.map((g) => [g.label, g.responses, g.data[4].count]), [["New", 1, 1], ["Weekly", 2, 1]]);
  assert.equal(crossTab(form, rows, "t", "v"), null);
  const v = sanitizeView({ palette: "x", cards: [{ id: "r", type: "pie", full: 1, split: "v", colors: [{ label: "5", color: "#ABCDEF" }, { label: "4", color: "red" }] }, { id: "r" }, { id: "gone" }, { id: "time", type: "bad" }] }, form);
  assert.deepEqual(v, { palette: "guut", cards: [{ id: "r", type: "pie", full: true, split: "v", colors: [{ label: "5", color: "#abcdef" }] }, { id: "time", type: null, full: false, split: null, colors: [] }] });
});

test("checkboxes from Google Forms and Typeform exports", () => {
  const google = readSurvey(b64(["Timestamp,Uses,Role,Note", ...["Email, Phone", "Phone", "Email, Chat", "Chat", "Email", "Phone, Chat"].map((u, i) => `2026-03-0${i + 1},"${u}","${i % 2 ? "Sales, marketing" : "IT, security"}","Well, it was fine on day ${i}, thanks"`)].join("\n")), "g.csv");
  const q = Object.fromEntries(google.questions.map((x) => [x.label, x]));
  assert.equal(q.Uses.type, "checkbox"); assert.deepEqual(q.Uses.options, ["Chat", "Email", "Phone"]);
  assert.equal(q.Role.type, "select"); assert.notEqual(q.Note.type, "checkbox");
  assert.deepEqual(buildSurvey(google).rows[0].answers[q.Uses.key], ["Email", "Phone"]);
  const type = readSurvey(b64(["#,Which do you use?,Email,Phone,Age,Submit Date (UTC)", "a,,Email,Phone,30,2026-03-01 10:00:00", "b,,Email,,41,2026-03-02 10:00:00"].join("\n")), "t.csv");
  assert.deepEqual(type.questions.map((x) => [x.label, x.type]), [["Which do you use?", "checkbox"], ["Age", "number"]]);
  assert.deepEqual(buildSurvey(type).rows.map((r) => r.answers.q1), [["Email", "Phone"], ["Email"]]);
});

test("imports: answers stay as typed, times use the right zone", () => {
  const enc = (x) => Buffer.from(x, "utf8").toString("base64");
  const p = parseWorkbook(enc("When,Size\n2026-10-27 20:10,1-5\n"), "a.csv");
  assert.deepEqual(p.rows, [["2026-10-27 20:10", "1-5"]]);
  assert.equal(parseWorkbook(Buffer.from([65, 10, 0x43, 0x61, 0x66, 0xe9, 10]).toString("base64"), "b.csv").rows[0][0], "Caf\u00e9");
  const iso = (v, tz) => toDate(v, tz)?.toISOString();
  assert.equal(iso("10/27/2026 8:10:00 PM", "America/Los_Angeles"), "2026-10-28T03:10:00.000Z");
  assert.equal(iso("2026-10-27 20:10", "Asia/Kolkata"), "2026-10-27T14:40:00.000Z");
  assert.equal(iso("2026-11-01 12:00", "America/New_York"), "2026-11-01T17:00:00.000Z"); // the day clocks change
  assert.equal(iso("2026/10/27 8:10:00 PM EST", "Asia/Kolkata"), "2026-10-28T01:10:00.000Z");
  assert.equal(iso("2026-10-27T20:10:00+02:00", "Asia/Kolkata"), "2026-10-27T18:10:00.000Z");
  for (const d of ["2026-10-27", "10/27/2026", "10/27/26", "Oct 27, 2026"]) assert.equal(iso(d, "America/Los_Angeles"), "2026-10-27T12:00:00.000Z", d);
  assert.equal(toDate("not a date"), null);
  // A CSV exported from GUUT Forms keeps its exact times when it is imported again.
  const f = [{ id: "a", type: "text", label: "Name", order: 0 }];
  const own = parseWorkbook(enc("Submitted (America/Los_Angeles),Submitted (UTC),Name\n2026-10-27 20:10,2026-10-28 03:10,Lee\n"));
  const m = suggestMapping(own.headers, f);
  assert.equal(m.timestampColumn, "Submitted (UTC)");
  assert.equal(cleanRows({ fields: f, ...own, ...m, tz: "Asia/Dubai" }).rows[0].createdAt.toISOString(), "2026-10-28T03:10:00.000Z");
});
