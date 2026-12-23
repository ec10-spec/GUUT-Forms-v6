import User from "../models/User.js";
import Company from "../models/Company.js";
import FormIndex from "../models/FormIndex.js";
import Team from "../models/Team.js";
import TokenUsage from "../models/TokenUsage.js";
import NotifyState from "../models/NotifyState.js";
import Log from "../models/Log.js";
import { getTenant, dropTenant } from "../config/db.js";
import { deleteFiles } from "./uploads.js";
import { logger } from "./logger.js";
import { background } from "./background.js";
import { sendMail, renderEmail } from "./mailer.js";
import { httpError, escapeRegex } from "./http.js";

// Permanent deletion of an account or a whole company. Customer data goes first and accounts last, so if a
// step fails the person can still sign in and try again: every step is safe to repeat.

const chunks = (a, n = 100) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Forms with their responses, files and saved analysis chats, plus the directory entries. */
async function eraseForms(tenant, ids) {
  let responses = 0;
  for (const part of chunks(ids)) {
    if (tenant) {
      responses += (await tenant.Submission.deleteMany({ formId: { $in: part } })).deletedCount || 0;
      await tenant.AnalysisChat.deleteMany({ formId: { $in: part } });
      for (const b of ["uploads", "assets"]) await deleteFiles(tenant, b, { "metadata.formId": { $in: part.map(String) } });
      await tenant.Form.deleteMany({ _id: { $in: part } });
    }
    await NotifyState.deleteMany({ formId: { $in: part } });
    await FormIndex.deleteMany({ _id: { $in: part } });
  }
  return { forms: ids.length, responses };
}

/** Everything held about one person outside their forms: memberships, shares, chats, usage and logs. */
async function erasePerson(user, tenant) {
  const id = String(user._id);
  if (tenant) { await tenant.AssistantChat.deleteMany({ userId: id }); await tenant.AnalysisChat.deleteMany({ userId: id }); }
  for (const t of await Team.find({ "members.userId": id })) {
    t.members = t.members.filter((m) => m.userId !== id);
    if (!t.members.length) { await dropTeam(t); continue; }
    if (t.createdBy === id) t.createdBy = (t.members.find((m) => m.role === "approver") || t.members[0]).userId; // someone must still be able to manage it
    await t.save();
  }
  for (const idx of await FormIndex.find({ $or: [{ "collaborators.userId": id }, { "accessRequests.userId": id }] })) {
    idx.collaborators = idx.collaborators.filter((c) => c.userId !== id);
    idx.accessRequests = idx.accessRequests.filter((r) => r.userId !== id);
    await idx.save();
  }
  await NotifyState.deleteMany({ ownerId: id });
  await TokenUsage.deleteMany({ userId: id });
  await Log.deleteMany({ $or: [{ userId: id }, { email: user.email }, { message: { $regex: escapeRegex(user.email), $options: "i" } }] });
  await User.deleteOne({ _id: user._id });
}

async function dropTeam(t) {
  const id = String(t._id);
  for (const idx of await FormIndex.find({ "teamShares.teamId": id })) { idx.teamShares = idx.teamShares.filter((s) => s.teamId !== id); await idx.save(); }
  await t.deleteOne();
}

/**
 * A whole company or personal workspace: every form, response, file, team and account in it.
 * When a company linked its own database, that database is left alone unless includeOwnDatabase is true.
 */
export async function eraseCompany(company, { includeOwnDatabase = false } = {}) {
  const own = !!company.customUriEncrypted;
  const tenant = own && !includeOwnDatabase ? null : await getTenant(company); // unreachable database: stops here, nothing deleted
  const ids = (await FormIndex.find({ companyId: company._id }).select("_id")).map((i) => i._id);
  const stats = await eraseForms(tenant, ids);
  for (const t of await Team.find({ companyId: company._id, open: { $ne: true } })) await dropTeam(t);
  const people = await User.find({ companyId: company._id, role: { $ne: "superadmin" } });
  for (const u of people) await erasePerson(u, tenant);
  // People still waiting to join keep their account and choose another workspace.
  for (const u of await User.find({ "membership.requestedCompanyId": company._id })) {
    u.membership = { status: u.companyId ? "active" : "declined", requestedCompanyId: null, requestedAt: null };
    await u.save();
  }
  await Log.deleteMany({ companyId: String(company._id) });
  await dropTenant(company._id);
  await Company.deleteOne({ _id: company._id });
  return { ...stats, accounts: people.length, emails: people.map((u) => u.email), ownDatabaseKept: own && !includeOwnDatabase };
}

/**
 * One person's own account. An individual's workspace goes with it. A company member's forms belong to the
 * company, so they move to a company admin. The only admin can't leave a company without anyone in charge.
 */
export async function eraseAccount(user) {
  if (user.role === "superadmin") throw httpError(403, "Platform accounts can't be deleted here.");
  const company = user.companyId ? await Company.findById(user.companyId) : null;
  if (!company) { await erasePerson(user, null); return { forms: 0, responses: 0, transferred: 0 }; }
  if (company.type === "individual") return { ...(await eraseCompany(company, { includeOwnDatabase: true })), transferred: 0 };
  const admins = await User.find({ companyId: company._id, role: "admin", active: true, _id: { $ne: user._id } }).sort({ createdAt: 1 }).limit(1);
  if (!admins.length) {
    throw httpError(400, user.role === "admin"
      ? "You are the only admin. Make someone else an admin first, or delete the whole company under Admin, Billing."
      : "Your company has no active admin to take over your forms. Contact support.", { code: "SOLE_ADMIN" });
  }
  const heir = String(admins[0]._id);
  const tenant = await getTenant(company);
  const mine = await FormIndex.find({ companyId: company._id, ownerId: String(user._id) });
  for (const idx of mine) {
    await tenant.Form.updateOne({ _id: idx._id }, { $set: { ownerId: heir } });
    idx.ownerId = heir;
    idx.collaborators = idx.collaborators.filter((c) => c.userId !== heir);
    await idx.save();
  }
  await erasePerson(user, tenant);
  return { forms: 0, responses: 0, transferred: mine.length };
}

/** Counts for the confirmation screen. */
export async function erasePreview(company) {
  const ids = (await FormIndex.find({ companyId: company._id }).select("_id")).map((i) => i._id);
  let responses = null;
  try {
    const t = await getTenant(company);
    responses = 0;
    for (const part of chunks(ids)) responses += await t.Submission.countDocuments({ formId: { $in: part } });
  } catch { /* their database is unreachable: the count stays unknown */ }
  return { name: company.name, type: company.type, forms: ids.length, responses, accounts: await User.countDocuments({ companyId: company._id }), ownDatabase: !!company.customUriEncrypted };
}

/** eraseCompany, plus a record that it happened and a note to everyone whose account went with it. */
export async function deleteCompany(company, opts) {
  const { emails, ...stats } = await eraseCompany(company, opts);
  logger.info("admin", "Company deleted with all of its data", { meta: { type: company.type, ...stats } });
  const { text, html } = renderEmail({
    heading: "Your account was deleted",
    lines: [company.type === "business" ? `${company.name} closed its GUUT Forms account. The company's forms, responses and member accounts, including yours, have been permanently deleted.` : "Your GUUT Forms account and the data in it have been permanently deleted."],
    footer: "You can create a new account at any time.",
  });
  background(Promise.all(emails.map((to) => sendMail({ to, subject: "Your GUUT Forms account was deleted", text, html }))));
  return stats;
}
