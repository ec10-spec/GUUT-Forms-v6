import { httpError } from "./http.js";

// Is a published form taking responses? An owner can close it by hand, set a closing date, or set a maximum
// number of responses. Imported rows never count toward the maximum.

export const DEFAULT_CLOSED_MESSAGE = "This form is closed and no longer accepts responses.";

/** { open, reason: null | "closed" | "date" | "limit" }. count is only needed when maxResponses is set. */
export function availabilityOf(form, count = 0, now = new Date()) {
  if (form.closed) return { open: false, reason: "closed" };
  if (form.closeAt && new Date(form.closeAt) <= now) return { open: false, reason: "date" };
  if (form.maxResponses && count >= form.maxResponses) return { open: false, reason: "limit" };
  return { open: true, reason: null };
}

/** Looks the count up only when it matters. */
export async function checkAvailability(tenant, form) {
  const count = form.maxResponses && !form.closed ? await tenant.Submission.countDocuments({ formId: form._id, imported: { $ne: true } }) : 0;
  return { ...availabilityOf(form, count), collected: count };
}

export async function assertAccepting(tenant, form) {
  const a = await checkAvailability(tenant, form);
  if (!a.open) throw httpError(403, form.closedMessage || DEFAULT_CLOSED_MESSAGE, { code: "FORM_CLOSED" });
}

/** What the builder and the form list need to show the state. */
export const availabilityView = (form, a) => ({
  open: a.open, reason: a.reason, closed: !!form.closed, closeAt: form.closeAt || null,
  maxResponses: form.maxResponses || null, closedMessage: form.closedMessage || "",
});

/** Validates a change. Reopening clears whatever closed the form (a past date, a reached maximum). */
export function cleanAvailability(body, form, current, now = new Date()) {
  const out = {};
  if (body?.closeAt !== undefined) {
    if (body.closeAt === null || body.closeAt === "") out.closeAt = null;
    else {
      const d = new Date(body.closeAt);
      if (Number.isNaN(d.getTime())) throw httpError(400, "Choose a valid closing date.");
      if (d <= now) throw httpError(400, "The closing date must be in the future. To stop now, turn off responses.");
      out.closeAt = d;
    }
  }
  if (body?.maxResponses !== undefined) {
    if (body.maxResponses === null || body.maxResponses === "") out.maxResponses = null;
    else {
      const n = Number(body.maxResponses);
      if (!Number.isInteger(n) || n < 1 || n > 1000000) throw httpError(400, "The maximum must be a whole number of 1 or more.");
      out.maxResponses = n;
    }
  }
  if (body?.closedMessage !== undefined) out.closedMessage = String(body.closedMessage || "").trim().slice(0, 300);
  if (body?.closed !== undefined) {
    out.closed = !!body.closed;
    if (!out.closed) {
      if (current.reason === "date" && out.closeAt === undefined) out.closeAt = null;
      if (current.reason === "limit" && out.maxResponses === undefined) out.maxResponses = null;
    }
  }
  if (!Object.keys(out).length) throw httpError(400, "Nothing to change.");
  return out;
}
