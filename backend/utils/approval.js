import crypto from "crypto";
import mongoose from "mongoose";
import Team from "../models/Team.js";
import { isAdminOf } from "../middleware/auth.js";
import { httpError } from "./http.js";

// Final sign-off before a form goes live. It applies to forms shared with a team that has "Approval required"
// on and at least one approver. An approver of that team, or a company admin, can publish directly; everyone
// else needs an approval of exactly the version being published.

const cond = (s) => (s?.fieldId ? [s.fieldId, s.op || "eq", (s.values?.length ? s.values : s.equals != null ? [s.equals] : []).map(String)] : null);
/** Fingerprint of what respondents see, so an approval only covers the version that was approved. */
export function contentHash(form) {
  const t = form.theme || {};
  const data = [
    form.title || "", form.description || "",
    [...(form.fields || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((f) => [f.id, f.type, f.label, f.placeholder || "", !!f.required, [...(f.options || [])], cond(f.showIf), [...(f.accept || [])], f.maxSizeMb || null]),
    [t.primaryColor || "", t.backgroundColor || "", t.headerImage || ""].map((x) => x.toLowerCase()),
    [...(form.signers || [])].map((s) => [s.id, s.label, s.source, s.email || "", s.fieldId || ""]),
  ];
  return crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export const hasApprover = (team) => team.members.some((m) => m.role === "approver");

async function requiringTeams(idx) {
  const ids = (idx.teamShares || []).map((t) => t.teamId).filter((t) => mongoose.isValidObjectId(t));
  if (!ids.length) return [];
  return (await Team.find({ _id: { $in: ids }, requireApproval: true })).filter(hasApprover);
}

/** null when this person may publish this content now, else { team } naming the team whose sign-off is missing. */
export async function approvalNeeded(req, idx, form) {
  const teams = await requiringTeams(idx);
  if (!teams.length || isAdminOf(req, idx.companyId)) return null;
  if (teams.some((t) => t.members.some((m) => m.userId === req.userId && m.role === "approver"))) return null;
  const r = idx.review || {};
  if (r.status === "approved" && r.final && teams.some((t) => String(t._id) === r.teamId) && r.contentHash === contentHash(form)) return null;
  return { team: teams[0].name };
}

export async function assertCanPublish(req, idx, form) {
  const need = await approvalNeeded(req, idx, form);
  if (need) throw httpError(403, `Forms shared with ${need.team} need an approver's sign-off before they go live. Ask for a review first.`, { code: "APPROVAL_REQUIRED" });
}

/** Saving to a live form changes what respondents see at once, so it needs the same sign-off. */
export async function assertCanEditLive(req, idx, before, after) {
  if (!idx.publishedAt || contentHash(before) === contentHash(after)) return;
  const need = await approvalNeeded(req, idx, after);
  if (need) throw httpError(403, `This form is live and ${need.team} requires an approver's sign-off for changes. Take the form offline (click "Live"), make your edits, then ask for approval.`, { code: "APPROVAL_REQUIRED" });
}
