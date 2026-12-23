import User from "../models/User.js";
import mongoose from "mongoose";
import FormIndex from "../models/FormIndex.js";
import Team from "../models/Team.js";
import NotifyState from "../models/NotifyState.js";
import { tenantForCompanyId } from "../middleware/auth.js";
import { sendMail, renderEmail, mailEnabled, appUrl } from "./mailer.js";
import { logger } from "./logger.js";
import { background } from "./background.js";
import { signToken } from "./signing.js";

// Every function here is best-effort and NEVER throws: a notification problem
// must not break form creation, submissions or sharing. Emails carry counts and
// links only, never response content.

const link = (formId) => `${appUrl()}/#/edit/${formId}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

async function titleOf(idx) {
  try {
    const tenant = await tenantForCompanyId(idx.companyId);
    return (await tenant.Form.findById(idx._id).select("title").lean())?.title || null;
  } catch {
    return null;
  }
}

// Callers don't await these, so each run is registered as background work (see utils/background.js):
// on Vercel the email still goes out after the reply has been sent.
const safe = (fn) => (...args) => background((async () => {
  try { return await fn(...args); } catch (err) { logger.warn("system", `Notification error: ${String(err.message).slice(0, 200)}`); }
})());

/** A form was created: tell the company's admins (not the creator). */
export const notifyFormCreated = safe(async ({ form, companyId, creator }) => {
  if (!mailEnabled()) return;
  const admins = await User.find({
    companyId, role: "admin", active: true, _id: { $ne: creator._id },
    "notifications.formCreated": { $ne: false },
  }).select("email");
  const who = creator.name || creator.email;
  for (const a of admins) {
    const { text, html } = renderEmail({
      heading: "A new form was created",
      lines: [`${who} created the form "${form.title}" in your company.`],
      cta: "Open form", url: link(form._id),
    });
    await sendMail({ to: a.email, subject: `New form created: ${form.title}`, text, html });
  }
});

async function sendResponseEmail(idx, owner, count) {
  const title = (await titleOf(idx)) || "your form";
  const lines = count === 1
    ? [`You have 1 new response on "${title}".`]
    : [`You have ${count} new responses on "${title}" since your last update.`];
  lines.push("Open the form and go to the Responses tab to review them.");
  const { text, html } = renderEmail({ heading: count === 1 ? "You have a new response" : "You have new responses", lines, cta: "View responses", url: link(idx._id) });
  await sendMail({ to: owner.email, subject: `You have ${plural(count, "new response")} on "${title}"`, text, html });
}

/** Atomically takes the pending count (so two workers never send twice), then emails it. */
async function flush(state, owner) {
  const claimed = await NotifyState.findOneAndUpdate(
    { _id: state._id, pendingCount: { $gt: 0 } },
    { $set: { pendingCount: 0, firstPendingAt: null, lastSentAt: new Date() } },
    { new: false }
  );
  if (!claimed) return;
  const idx = await FormIndex.findById(state.formId);
  if (!idx) return;
  try {
    await sendResponseEmail(idx, owner, claimed.pendingCount);
  } catch (err) {
    // Put the count back so the next pass retries instead of losing it.
    await NotifyState.updateOne({ _id: state._id }, { $inc: { pendingCount: claimed.pendingCount }, $set: { firstPendingAt: claimed.firstPendingAt || new Date() } });
    throw err;
  }
}

/** Everyone who should hear about a response: the creator, plus people the form is shared with who opted in. */
async function recipientsOf(idx) {
  const ids = new Set([idx.ownerId]);
  const shared = new Set((idx.collaborators || []).map((c) => c.userId));
  const teamIds = (idx.teamShares || []).map((t) => t.teamId).filter((t) => mongoose.isValidObjectId(t));
  if (teamIds.length) for (const t of await Team.find({ _id: { $in: teamIds } }).select("members.userId")) for (const m of t.members) shared.add(m.userId);
  const optedIn = shared.size
    ? await User.find({ _id: { $in: [...shared].filter((x) => mongoose.isValidObjectId(x)) }, active: true, "notifications.sharedResponses": true })
    : [];
  const out = [];
  const owner = await User.findById(idx.ownerId);
  if (owner?.active) out.push(owner);
  for (const u of optedIn) if (String(u._id) !== String(idx.ownerId)) out.push(u);
  return out;
}

async function notifyOne(idx, person) {
  const r = person.notifications?.responses || {};
  if (r.enabled === false) return;
  const mode = r.mode || "every";
  if (mode === "every") return sendResponseEmail(idx, person, 1);

  const state = await NotifyState.findOneAndUpdate(
    { formId: idx._id, ownerId: String(person._id) },
    { $inc: { pendingCount: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  if (!state.firstPendingAt) {
    await NotifyState.updateOne({ _id: state._id, firstPendingAt: null }, { $set: { firstPendingAt: new Date() } });
    state.firstPendingAt = new Date();
  }
  if (mode === "count" && state.pendingCount >= (r.count || 10)) await flush(state, person);
  // "hours" mode is picked up by the scheduler below.
}

/** A response arrived: notify the form's creator, and anyone it is shared with who turned that on, per THEIR settings. */
export const notifyResponse = safe(async (idx) => {
  if (!mailEnabled()) return;
  for (const person of await recipientsOf(idx)) {
    try { await notifyOne(idx, person); } catch (err) { logger.warn("system", `Notification error: ${String(err.message).slice(0, 200)}`); }
  }
});

/** Looks at everything waiting and sends what is due under each creator's CURRENT settings. */
let running = false;
export async function flushDue() {
  if (running || !mailEnabled()) return;
  running = true;
  try {
    const waiting = await NotifyState.find({ pendingCount: { $gt: 0 } }).limit(500);
    for (const st of waiting) {
      try {
        const owner = await User.findById(st.ownerId);
        const r = owner?.notifications?.responses || {};
        if (!owner || !owner.active || r.enabled === false) { await st.deleteOne(); continue; }
        const mode = r.mode || "every";
        const waitedMs = st.firstPendingAt ? Date.now() - st.firstPendingAt.getTime() : 0;
        const due =
          mode === "every" ||
          (mode === "count" && st.pendingCount >= (r.count || 10)) ||
          (mode === "hours" && st.firstPendingAt && waitedMs >= (r.hours || 24) * 3600 * 1000);
        if (due) await flush(st, owner);
      } catch (err) {
        logger.warn("system", `Digest send failed: ${String(err.message).slice(0, 200)}`);
      }
    }
  } finally {
    running = false;
  }
}

export function startNotificationScheduler() {
  if (!mailEnabled()) {
    console.log("Email is off (set BREVO_API_KEY or SMTP_HOST, plus MAIL_FROM, to turn it on).");
    return;
  }
  setInterval(() => flushDue().catch(() => {}), 60 * 1000).unref();
  console.log("Email notifications on (digest check every minute).");
}

/** A teammate asked for access: tell the form's owner (or the company admins if the owner is gone). */
export const notifyAccessRequest = safe(async ({ idx, requester, role, message }) => {
  if (!mailEnabled()) return;
  let people = [];
  const owner = await User.findById(idx.ownerId);
  if (owner?.active) people = [owner];
  else people = await User.find({ companyId: idx.companyId, role: "admin", active: true });
  people = people.filter((p) => p.notifications?.accessRequests !== false && String(p._id) !== String(requester._id));
  const title = (await titleOf(idx)) || "a form";
  const who = requester.name || requester.email;
  for (const p of people) {
    const { text, html } = renderEmail({
      heading: "Someone asked for access to your form",
      lines: [`${who} (${requester.email}) asked for ${role === "editor" ? "edit" : "view"} access to "${title}".`, ...(message ? [`Message: ${message}`] : []), "Open the form, choose Share, and approve or decline the request."],
      cta: "Review request", url: link(idx._id),
    });
    await sendMail({ to: p.email, subject: `${who} requested access to "${title}"`, text, html });
  }
});

/** The requester hears the outcome; also used when an owner grants access directly. */
export const notifyAccessDecision = safe(async ({ idx, user, outcome, role }) => {
  if (!mailEnabled()) return;
  const title = (await titleOf(idx)) || "a form";
  const granted = outcome === "granted";
  const { text, html } = renderEmail({
    heading: granted ? "You now have access to a form" : "Your access request was declined",
    lines: [granted ? `You can now ${role === "editor" ? "edit" : "view"} "${title}".` : `Your request for access to "${title}" was declined.`],
    ...(granted ? { cta: "Open form", url: link(idx._id) } : {}),
  });
  await sendMail({ to: user.email, subject: granted ? `You now have ${role === "editor" ? "edit" : "view"} access to "${title}"` : `Access request declined: "${title}"`, text, html });
});

/** An employee asked to join a business: tell its admins. */
export const notifyJoinRequest = safe(async ({ company, requester }) => {
  if (!mailEnabled()) return;
  const admins = await User.find({ companyId: company._id, role: "admin", active: true, "notifications.accessRequests": { $ne: false } }).select("email");
  const who = requester.name || requester.email;
  for (const a of admins) {
    const { text, html } = renderEmail({
      heading: "Someone wants to join your company",
      lines: [`${who} (${requester.email}) signed up with your company code and is waiting for your approval.`, "Open Admin > Team to approve or decline."],
      cta: "Review request", url: `${appUrl()}/#/admin`,
    });
    await sendMail({ to: a.email, subject: `${who} asked to join ${company.name}`, text, html });
  }
});

/** The employee hears the outcome. */
export const notifyJoinDecision = safe(async ({ company, user, approved }) => {
  if (!mailEnabled()) return;
  const { text, html } = renderEmail({
    heading: approved ? `You're in: welcome to ${company.name}` : "Your request to join was declined",
    lines: [approved ? `A company admin approved your account. You can now build and share forms with ${company.name}.` : `${company.name} declined your request. You can keep using GUUT Forms as an individual.`],
    cta: "Open GUUT Forms", url: appUrl(),
  });
  await sendMail({ to: user.email, subject: approved ? `You've been approved at ${company.name}` : `Your request to join ${company.name} was declined`, text, html });
});

/** Someone was added to a team: tell them (open teams can include people from other accounts). */
export const notifyTeamAdded = safe(async ({ team, user, addedBy }) => {
  if (!mailEnabled()) return;
  const who = addedBy.name || addedBy.email;
  const { text, html } = renderEmail({
    heading: `You were added to the team "${team.name}"`,
    lines: [`${who} added you to the team "${team.name}". You will see forms that are shared with the team under Forms. You can leave the team at any time from the Teams page.`],
    cta: "Open Teams", url: `${appUrl()}/#/teams`,
  });
  await sendMail({ to: user.email, subject: `${who} added you to "${team.name}"`, text, html });
});

/** A teammate asked for a form to be listed publicly: tell the company's admins. */
export const notifyListingRequest = safe(async ({ company, requester, title }) => {
  if (!mailEnabled()) return;
  const admins = await User.find({ companyId: company._id, role: "admin", active: true, "notifications.accessRequests": { $ne: false } }).select("email");
  const who = requester.name || requester.email;
  for (const a of admins) {
    const { text, html } = renderEmail({
      heading: "A form needs approval to be listed publicly",
      lines: [`${who} asked to list "${title}" in the public repository.`, "Open Approvals to approve or decline."],
      cta: "Review request", url: `${appUrl()}/#/approvals`,
    });
    await sendMail({ to: a.email, subject: `Approval needed: "${title}" public listing`, text, html });
  }
});

export const notifyListingDecision = safe(async ({ user, title, approved }) => {
  if (!mailEnabled()) return;
  const { text, html } = renderEmail({
    heading: approved ? "Your form is now listed publicly" : "Your public listing request was declined",
    lines: [approved ? `"${title}" is now listed in the public repository.` : `A company admin declined listing "${title}" in the public repository. It is still available to the people you shared it with.`],
    cta: "Open GUUT Forms", url: appUrl(),
  });
  await sendMail({ to: user.email, subject: approved ? `"${title}" is now public` : `Public listing declined: "${title}"`, text, html });
});

const signFooter = "You received this because someone named you as a signer. If you don't recognise it, you can ignore this email.";
/** It is this signer's turn: send their private link. Resolves to true when the email went out. */
export const inviteSigner = safe(async ({ idx, sub, i, reminder = false }) => {
  const s = sub.signers?.[i];
  if (!mailEnabled() || !s) return false;
  const owner = mongoose.isValidObjectId(idx.ownerId) ? await User.findById(idx.ownerId).select("name") : null;
  const title = sub.document?.title || "a form";
  const { text, html } = renderEmail({
    heading: reminder ? "Reminder: your signature is needed" : "Your signature is needed",
    lines: [`${owner?.name || "Someone using GUUT Forms"} asked you to sign "${title}" as ${s.label}.`, "Open the link to read it and sign. The link is private to you, so please don't forward it."],
    cta: "Read and sign", url: `${appUrl()}/#/sign?token=${signToken(idx._id, sub._id, i, s.email)}`, footer: signFooter,
  });
  const r = await sendMail({ to: s.email, subject: `${reminder ? "Reminder: please sign" : "Please sign"} "${title}"`, text, html });
  if (!r.sent) return false;
  const tenant = await tenantForCompanyId(idx.companyId);
  await tenant.Submission.updateOne({ _id: sub._id }, { $set: { [`signers.${i}.sentAt`]: new Date() } });
  return true;
});

/** Everyone signed, or someone declined: tell the form's owner, and give signers their copy when complete. */
export const notifySigningDone = safe(async ({ idx, sub }) => {
  if (!mailEnabled()) return;
  const title = sub.document?.title || "a form";
  const complete = sub.signStatus === "completed";
  const owner = mongoose.isValidObjectId(idx.ownerId) ? await User.findById(idx.ownerId).select("email active") : null;
  if (owner?.active) {
    const who = sub.signers.find((s) => s.status === "declined")?.label;
    const { text, html } = renderEmail({
      heading: complete ? "Everyone has signed" : "A signer declined",
      lines: [complete ? `All signatures on a response to "${title}" are in. The signed PDF is in the form's Responses tab.` : `${who} declined to sign a response to "${title}". Open the form's Responses tab for the details.`],
      cta: "Open form", url: link(idx._id),
    });
    await sendMail({ to: owner.email, subject: complete ? `Signed by everyone: "${title}"` : `Signature declined: "${title}"`, text, html });
  }
  if (!complete) return;
  for (const [i, s] of sub.signers.entries()) {
    const { text, html } = renderEmail({
      heading: "Everyone has signed", lines: [`All signatures on "${title}" are in. You can download a signed copy from the same private link.`],
      cta: "Get the signed copy", url: `${appUrl()}/#/sign?token=${signToken(idx._id, sub._id, i, s.email)}`, footer: signFooter,
    });
    await sendMail({ to: s.email, subject: `Signed copy ready: "${title}"`, text, html });
  }
});

/** An editor asked a team's reviewers to review a form: tell each reviewer (not the requester). */
// role: who is asked now, "reviewer" or "approver" (approvers are asked once the reviewers are done).
export const notifyReviewRequest = safe(async ({ idx, team, requester, role = "reviewer" }) => {
  if (!mailEnabled()) return;
  const ids = team.members.filter((m) => m.role === role && m.userId !== String(requester._id)).map((m) => m.userId).filter((x) => mongoose.isValidObjectId(x));
  const people = await User.find({ _id: { $in: ids }, active: true }).select("email");
  if (!people.length) return;
  const title = (await titleOf(idx)) || "a form";
  const who = requester.name || requester.email;
  for (const p of people) {
    const { text, html } = renderEmail({
      heading: role === "approver" ? "A form is waiting for your approval" : "A form is waiting for your review",
      lines: [`${who} asked the ${team.name} ${role}s to ${role === "approver" ? "approve" : "review"} "${title}".`, "Open the form to approve it or ask for changes."],
      cta: role === "approver" ? "Open the form" : "Review the form", url: link(idx._id),
    });
    await sendMail({ to: p.email, subject: `${role === "approver" ? "Approval" : "Review"} requested: "${title}"`, text, html });
  }
});

/** The person who asked for the review hears the outcome (the reviewer's note stays in the app). */
export const notifyReviewDecision = safe(async ({ idx, requesterId, reviewer, approved }) => {
  if (!mailEnabled() || !mongoose.isValidObjectId(requesterId) || String(requesterId) === String(reviewer._id)) return;
  const person = await User.findById(requesterId).select("email active");
  if (!person?.active) return;
  const title = (await titleOf(idx)) || "a form";
  const who = reviewer.name || reviewer.email;
  const { text, html } = renderEmail({
    heading: approved ? "Your form was approved" : "Changes were requested on your form",
    lines: [approved ? `${who} approved "${title}".` : `${who} asked for changes to "${title}". Open the form to see what to change.`],
    cta: "Open form", url: link(idx._id),
  });
  await sendMail({ to: person.email, subject: approved ? `Approved: "${title}"` : `Changes requested: "${title}"`, text, html });
});
