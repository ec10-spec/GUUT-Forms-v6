import crypto from "crypto";
import { httpError } from "./http.js";
import { validateValue } from "./answers.js";

// E-signatures. The respondent signs in a "signature" question; any further signers sign afterwards, in
// order, through a private link. Each signature is kept with the signer's name and the time,
// next to a SHA-256 fingerprint of the questions and answers that were signed.

export const MAX_SIGNERS = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const secret = () => process.env.JWT_SECRET || "guut-forms-dev-secret-change-me";

/** Signer settings from the builder. */
export function sanitizeSigners(input, fields) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) throw httpError(400, "signers must be a list.");
  if (input.length > MAX_SIGNERS) throw httpError(400, `A form can have at most ${MAX_SIGNERS} signers after submission.`);
  const seen = new Set();
  return input.map((s, i) => {
    const label = String(s?.label || "").trim().slice(0, 80);
    if (!label) throw httpError(400, `Signer ${i + 1} needs a name or role, for example "Manager".`);
    let id = String(s.id || `s${i + 1}`).slice(0, 40);
    while (seen.has(id)) id = `${id}_${i}`;
    seen.add(id);
    if (s.source === "question") {
      if (fields && !fields.some((f) => f.id === s.fieldId && f.type === "email")) throw httpError(400, `${label}: choose an Email question that holds their address.`);
      return { id, label, source: "question", email: "", fieldId: String(s.fieldId || "") };
    }
    const email = String(s.email || "").trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) throw httpError(400, `${label}: enter a valid email address.`);
    return { id, label, source: "email", email, fieldId: null };
  });
}

const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v ?? null);
/** Fingerprint of a signed response: the questions as asked and every answer except the signature images. */
export function hashDocument(document, answers) {
  const list = (document?.fields || []).map((f) => [f.id, f.type, f.label, f.type === "signature" ? answers?.[f.id]?.name || "" : canonical(answers?.[f.id])]);
  return crypto.createHash("sha256").update(JSON.stringify([document?.title || "", document?.description || "", list])).digest("hex");
}

/** Records made before 23 Dec 2026 also held an IP address and browser. They are dropped whenever a record is saved. */
export const withoutDevice = ({ ip, userAgent, ...s }) => s;

/** The extra fields a new response carries when signatures are involved, or {} when they aren't. */
export function startSigning(req, form, answers) {
  const signed = form.fields.filter((f) => f.type === "signature" && answers[f.id]?.name);
  const signers = form.signers || [];
  if (!signed.length && !signers.length) return {};
  const fields = [...form.fields].sort((a, b) => a.order - b.order).map((f) => ({ id: f.id, type: f.type, label: f.label }));
  const document = { title: form.title, description: form.description || "", fields };
  const list = signers.map((s) => {
    const email = s.source === "question" ? String(answers[s.fieldId] || "").trim().toLowerCase() : s.email;
    if (!EMAIL.test(email || "")) {
      const f = form.fields.find((x) => x.id === s.fieldId);
      const message = `"${f?.label || s.label}" is needed so ${s.label} can sign.`;
      throw httpError(400, message, { code: "INVALID_ANSWERS", fields: f ? [{ fieldId: f.id, message }] : [] });
    }
    return { id: s.id, label: s.label, email, status: "pending", name: "", method: null, image: "", at: null, sentAt: null, reason: "" };
  });
  return {
    document, documentHash: hashDocument(document, answers),
    signatures: signed.map((f) => ({ fieldId: f.id, name: answers[f.id].name, method: answers[f.id].method, at: new Date() })),
    signers: list, signStatus: list.length ? "pending" : "completed",
  };
}

/** Index of the person whose turn it is, or -1. */
export const nextSigner = (signers) => {
  const list = signers || [];
  if (list.some((s) => s.status === "declined")) return -1;
  return list.findIndex((s) => s.status === "pending");
};

// ---- private links. The signature covers the signer's address, so changing the address ends the old link.
const mac = (s) => crypto.createHmac("sha256", secret()).update(`sign:${s}`).digest("base64url").slice(0, 43);
export const signToken = (formId, submissionId, i, email) => `${formId}.${submissionId}.${i}.${mac(`${formId}.${submissionId}.${i}.${email}`)}`;
export function parseSignToken(token) {
  const m = /^([a-f\d]{24})\.([a-f\d]{24})\.(\d)\.([\w-]{43})$/i.exec(String(token || ""));
  return m ? { formId: m[1], submissionId: m[2], index: Number(m[3]), sig: m[4] } : null;
}
export function tokenOk(t, email) {
  const want = mac(`${t.formId}.${t.submissionId}.${t.index}.${email}`);
  return want.length === t.sig.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(t.sig));
}

/** A signer's own signature, checked like a signature answer. */
export function cleanSignature(body) {
  const { value, error } = validateValue({ type: "signature" }, { name: body?.name, method: body?.method, image: body?.image, consent: body?.consent });
  if (error || !value) throw httpError(400, `Your signature ${error || "is missing"}.`, { code: "INVALID_SIGNATURE" });
  return { name: value.name, method: value.method, image: value.image, at: new Date() };
}

/** What people with access to the responses see: everything but the private link. */
export const signersView = (signers) => (signers || []).map((s) => ({ id: s.id, label: s.label, email: s.email, status: s.status, name: s.name, method: s.method || null, image: s.image || "", at: s.at, sentAt: s.sentAt, reason: s.reason || "" }));
