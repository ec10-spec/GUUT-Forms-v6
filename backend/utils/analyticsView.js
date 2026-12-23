import { validateValue, visibleFieldIds } from "./answers.js";
import { HEX } from "../models/tenantSchemas.js";
import { httpError } from "./http.js";

// The Analytics screen: which responses are shown (filters), one question drawn across another (split), and
// how the page looks (chart types, colours, order and width of the cards), saved with the form.

export const PERIODS = [7, 14, 28, 90, 365];
const FILTERABLE = new Set(["select", "checkbox", "rating"]);
const TYPES = new Set(["bars", "columns", "stacked", "pie", "line"]);
export const PALETTE_IDS = ["guut", "ocean", "soft"];
const DAY = 86400000;

export const cleanDays = (v) => (PERIODS.includes(Number(v)) ? Number(v) : 0);

/** Reads the ?filters= JSON: { questionId: answer }. Unknown questions and answers are a 400, not ignored. */
export function parseFilters(raw, form) {
  if (!raw) return [];
  let o;
  try { o = JSON.parse(String(raw)); } catch { throw httpError(400, "The filters couldn't be read."); }
  if (!o || typeof o !== "object" || Array.isArray(o)) throw httpError(400, "The filters couldn't be read.");
  return Object.entries(o).filter(([, v]) => v !== "" && v !== null).slice(0, 20).map(([id, v]) => {
    const field = (form.fields || []).find((f) => f.id === id);
    if (!field || !FILTERABLE.has(field.type)) throw httpError(400, "One of the filters uses a question that no longer exists.", { code: "BAD_FILTER" });
    return { field, value: String(v) };
  });
}

/** Did this response give that answer, to a question it was shown? */
const gave = (field, row, visible, value) => {
  if (!visible.has(field.id)) return false;
  const { value: v, error } = validateValue(field, row.answers?.[field.id]);
  return !error && (Array.isArray(v) ? v.includes(value) : String(v) === value);
};

export function filterRows(form, rows, { days = 0, filters = [], now = Date.now() } = {}) {
  const since = days ? now - days * DAY : null;
  return rows.filter((r) => {
    if (since !== null && +new Date(r.createdAt) < since) return false;
    if (!filters.length) return true;
    const visible = visibleFieldIds(form.fields || [], r.answers || {});
    return filters.every((f) => gave(f.field, r, visible, f.value));
  });
}

export const optionsOf = (f) => (f.type === "rating" ? ["1", "2", "3", "4", "5"] : f.options || []);

/** Counts of one question's answers inside each answer of another. */
export function crossTab(form, rows, fieldId, byId) {
  const f = (form.fields || []).find((x) => x.id === fieldId), by = (form.fields || []).find((x) => x.id === byId);
  if (!f || !by || f === by || !FILTERABLE.has(f.type) || !FILTERABLE.has(by.type)) return null;
  const vis = new Map(rows.map((r) => [r, visibleFieldIds(form.fields || [], r.answers || {})]));
  return {
    by: by.id, byLabel: by.label, byType: by.type,
    groups: optionsOf(by).slice(0, 30).map((g) => {
      const inGroup = rows.filter((r) => gave(by, r, vis.get(r), g));
      return { label: g, responses: inGroup.length, data: optionsOf(f).map((o) => ({ label: o, count: inGroup.filter((r) => gave(f, r, vis.get(r), o)).length })) };
    }),
  };
}

/** Checks a saved screen. Cards are a list (order matters); questions that no longer exist are dropped. */
export function sanitizeView(input, form) {
  if (!input || typeof input !== "object") throw httpError(400, "Nothing to save.");
  const known = new Map((form.fields || []).map((f) => [f.id, f]));
  const seen = new Set();
  const cards = (Array.isArray(input.cards) ? input.cards : []).filter((c) => c && (c.id === "time" || known.has(c.id)) && !seen.has(c.id) && seen.add(c.id)).map((c) => ({
    id: String(c.id), type: TYPES.has(c.type) ? c.type : null, full: !!c.full,
    split: known.has(c.split) && FILTERABLE.has(known.get(c.split).type) && c.split !== c.id ? c.split : null,
    colors: (Array.isArray(c.colors) ? c.colors : []).filter((x) => x && HEX.test(String(x.color || ""))).slice(0, 200).map((x) => ({ label: String(x.label ?? "").slice(0, 1000), color: String(x.color).toLowerCase() })),
  }));
  return { palette: PALETTE_IDS.includes(input.palette) ? input.palette : "guut", cards };
}
