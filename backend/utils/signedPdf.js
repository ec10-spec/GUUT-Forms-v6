import PDFDocument from "pdfkit";
import { hashDocument } from "./signing.js";
import { isFileRef } from "./answers.js";
import { localDateTime } from "./time.js";

const NAVY = "#001549", MUTED = "#6b7280", INK = "#1a1d29", LINE = "#d5d9e2";
const textOf = (v) => (isFileRef(v) ? `File: ${v.name}` : Array.isArray(v) ? v.join(", ") || "-" : v === undefined || v === null || v === "" ? "-" : String(v));

/** Streams one signed response: the questions and answers, every signature, and the audit trail. */
export function streamSignedPdf(res, { sub, tz = "UTC" }) {
  const title = sub.document?.title || "Form";
  const when = (d) => (d ? `${localDateTime(d, tz)} (${tz})` : "-");
  res.header("Content-Type", "application/pdf");
  res.attachment(`${title.replace(/[^\w-]+/g, "_")}_signed.pdf`);
  const doc = new PDFDocument({ margin: 48, size: "A4", info: { Title: `${title} (signed)`, Producer: "GUUT Forms" } });
  doc.pipe(res);
  const left = doc.page.margins.left, width = doc.page.width - left * 2;
  const room = (h) => { if (doc.y + h > doc.page.height - 56) doc.addPage(); };
  const small = (t) => doc.fillColor(MUTED).font("Helvetica").fontSize(9).text(t, left, doc.y, { width });

  function signature({ name, method, image }) {
    room(80);
    const png = method === "drawn" && /^data:image\/png;base64,/.test(image || "") ? Buffer.from(image.split(",")[1], "base64") : null;
    const y = doc.y;
    let drawn = false;
    if (png) { try { doc.image(png, left, y + 2, { fit: [220, 52] }); drawn = true; } catch { /* unreadable image: fall back to the name */ } }
    if (!drawn) doc.fillColor(INK).font("Times-Italic").fontSize(24).text(name || "-", left, y + 18, { width: 300, lineBreak: false, height: 30 });
    doc.moveTo(left, y + 58).lineTo(left + 240, y + 58).strokeColor(LINE).stroke();
    doc.y = y + 62;
    small(name || "-");
  }

  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(20).text(title, { width });
  if (sub.document?.description) { doc.moveDown(0.3); doc.fillColor(INK).font("Helvetica").fontSize(11).text(sub.document.description, { width }); }
  doc.moveDown(0.3); small(`Submitted ${when(sub.createdAt)}`); doc.moveDown(1);
  for (const f of sub.document?.fields || []) {
    const v = sub.answers?.[f.id];
    room(40);
    small(f.label);
    if (f.type === "signature" && v?.name) signature(v);
    else doc.fillColor(INK).font("Helvetica").fontSize(11).text(f.type === "signature" ? "-" : textOf(v), left, doc.y, { width });
    doc.moveDown(0.6);
  }
  for (const s of (sub.signers || []).filter((x) => x.status === "signed")) { small(s.label); signature(s); doc.moveDown(0.6); }

  room(160); doc.moveDown(0.6);
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(14).text("Audit trail", left, doc.y, { width }); doc.moveDown(0.4);
  small(`Status: ${{ completed: "Completed", pending: "Waiting for signatures", declined: "Declined" }[sub.signStatus] || "-"}`);
  small(`Response ID: ${sub._id}`);
  const same = hashDocument(sub.document, sub.answers) === sub.documentHash;
  small(`Document fingerprint (SHA-256): ${sub.documentHash}`);
  small(same ? "The questions and answers match the fingerprint taken when the form was submitted." : "WARNING: the stored answers do not match the fingerprint taken when the form was submitted.");
  doc.moveDown(0.5);
  const label = new Map((sub.document?.fields || []).map((f) => [f.id, f.label]));
  const lines = [
    ...(sub.signatures || []).map((s) => [`${s.name}, respondent ("${label.get(s.fieldId) || "Signature"}")`, "Signed", s]),
    ...(sub.signers || []).map((s) => [`${s.name || s.label}, ${s.label} <${s.email}>`, { signed: "Signed", declined: "Declined", pending: "Not signed yet" }[s.status], s]),
  ];
  for (const [who, what, s] of lines) {
    room(50);
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(10).text(who, left, doc.y, { width });
    small(s.at ? `${what} ${when(s.at)}. ${s.method ? `Method: ${s.method}. ` : ""}IP address: ${s.ip || "not recorded"}.` : what);
    if (s.at && s.userAgent) small(`Browser: ${s.userAgent}`);
    if (s.reason) small(`Reason: ${s.reason}`);
    doc.moveDown(0.4);
  }
  doc.end();
}
