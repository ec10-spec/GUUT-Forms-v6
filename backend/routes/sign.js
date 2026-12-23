import { Router } from "express";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import FormIndex from "../models/FormIndex.js";
import User from "../models/User.js";
import { tenantForCompanyId } from "../middleware/auth.js";
import { httpError } from "../utils/http.js";
import { logger } from "../utils/logger.js";
import { parseSignToken, tokenOk, nextSigner, cleanSignature } from "../utils/signing.js";
import { streamSignedPdf } from "../utils/signedPdf.js";
import { inviteSigner, notifySigningDone } from "../utils/notify.js";
import { bumpStorage, submissionSize } from "../utils/storage.js";
import { isFileRef } from "../utils/answers.js";
import { signedFileUrl } from "../utils/uploads.js";
import { safeTz } from "../utils/time.js";

// Signing after a response was submitted. No account needed: the private link in the email is the key.
// The token travels in the query string or the body, never in the path, so it can't end up in the logs.
//   GET  /api/sign?token=      what the signer is asked to sign
//   POST /api/sign             { token, name, method, image, consent } or { token, decline: true, reason }
//   GET  /api/sign/pdf?token=  the signed copy, once everyone has signed
const router = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { error: "Too many attempts. Try again in a few minutes." } });
router.use(limiter);

const gone = () => httpError(404, "This signing link isn't valid any more. Ask the person who sent the form for a new one.", { code: "BAD_SIGN_LINK" });

async function open(req, token) {
  const t = parseSignToken(token);
  if (!t) throw gone();
  const idx = await FormIndex.findById(t.formId);
  if (!idx) throw gone();
  req.logCompanyId = idx.companyId;
  const tenant = await tenantForCompanyId(idx.companyId, { publicFacing: true });
  const sub = await tenant.Submission.findOne({ _id: t.submissionId, formId: idx._id }).lean();
  const me = sub?.signers?.[t.index];
  if (!me || !tokenOk(t, me.email)) throw gone();
  return { t, idx, tenant, sub, me };
}

function view({ t, idx, sub, me }, owner) {
  return {
    title: sub.document?.title || "", description: sub.document?.description || "", submittedAt: sub.createdAt, from: owner,
    answers: (sub.document?.fields || []).map((f) => {
      const v = sub.answers?.[f.id];
      return { id: f.id, type: f.type, label: f.label, value: isFileRef(v) ? { name: v.name, url: signedFileUrl(String(idx._id), v.fileId, 3600) } : v ?? "" };
    }),
    me: { label: me.label, status: me.status, name: me.name, at: me.at },
    myTurn: nextSigner(sub.signers) === t.index,
    signers: sub.signers.map((s) => ({ label: s.label, status: s.status, name: s.name, at: s.at })),
    signStatus: sub.signStatus,
  };
}
const ownerName = async (idx) => { const u = mongoose.isValidObjectId(idx.ownerId) ? await User.findById(idx.ownerId).select("name") : null; return u?.name || "GUUT Forms user"; };

router.get("/", async (req, res) => {
  const s = await open(req, req.query.token);
  res.setHeader("Cache-Control", "no-store");
  res.json(view(s, await ownerName(s.idx)));
});

router.post("/", async (req, res) => {
  const s = await open(req, req.body?.token);
  const { t, idx, tenant, sub, me } = s;
  if (me.status !== "pending") throw httpError(409, me.status === "signed" ? "You already signed this." : "You already declined this.", { code: "ALREADY_DONE" });
  if (nextSigner(sub.signers) !== t.index) throw httpError(409, sub.signStatus === "declined" ? "Another signer declined, so this can't be signed any more." : "It isn't your turn to sign yet. The signers before you go first.", { code: "NOT_YOUR_TURN" });

  const decline = req.body?.decline === true;
  const signature = decline
    ? { at: new Date(), ip: String(req.ip || "").slice(0, 64), userAgent: String(req.header("user-agent") || "").slice(0, 300), reason: String(req.body?.reason || "").trim().slice(0, 300) }
    : cleanSignature(req, req.body);
  const next = { ...me, ...signature, status: decline ? "declined" : "signed" };
  const signers = sub.signers.map((x, i) => (i === t.index ? next : x));
  const signStatus = decline ? "declined" : signers.every((x) => x.status === "signed") ? "completed" : "pending";
  const sizeBytes = submissionSize(sub.answers, signers);
  // Only counts while this signer is still pending, so a double click or two open tabs can't sign twice.
  const done = await tenant.Submission.updateOne(
    { _id: sub._id, signStatus: "pending", [`signers.${t.index}.status`]: "pending" },
    { $set: { signers, signStatus, sizeBytes } },
  );
  if (!done.modifiedCount) throw httpError(409, "This was just signed or declined. Reload the page to see its status.", { code: "ALREADY_DONE" });
  await bumpStorage(idx.companyId, sizeBytes - (sub.sizeBytes || 0));
  logger.info("form", `Signer ${decline ? "declined" : "signed"}`, { req, meta: { formId: String(idx._id), submissionId: String(sub._id), step: t.index + 1, of: signers.length } });
  const fresh = { ...sub, signers, signStatus };
  if (signStatus === "pending") inviteSigner({ idx, sub: fresh, i: nextSigner(signers) });
  else notifySigningDone({ idx, sub: fresh });
  res.json(view({ t, idx, sub: fresh, me: next }, await ownerName(idx)));
});

router.get("/pdf", async (req, res) => {
  const { sub } = await open(req, req.query.token);
  if (sub.signStatus !== "completed") throw httpError(409, "The signed copy is ready once everyone has signed.");
  streamSignedPdf(res, { sub, tz: safeTz(req.query.tz) });
});

export default router;
