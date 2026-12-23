import mongoose from "mongoose";

// Lightweight directory in the PLATFORM db: which company (and therefore which
// database) a form lives in, so public links, /explore and submissions can find
// the right database without scanning every customer's. Holds only listing
// metadata; the form itself and all responses stay in the company's database.
// Title/description are kept here ONLY for forms the owner chose to list on
// Explore; private forms are indexed by id alone.
const FormIndexSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    ownerId: { type: String, required: true },
    title: { type: String, default: "" },
    description: { type: String, default: "" },
    fieldCount: { type: Number, default: 0 },
    // Listed forms only: the first few question labels, so Explore can show what a form asks.
    preview: { type: [String], default: undefined },
    isPublic: { type: Boolean, default: false },
    publishedAt: { type: Date, default: null },
    // Left out of Explore: closed by hand, past its closing date, or at its maximum number of responses.
    closed: { type: Boolean, default: false },
    closeAt: { type: Date, default: null },
    full: { type: Boolean, default: false },
    // Per-form sharing. Only people in the same company can ever appear here
    // (enforced on every write and re-checked on every read, see utils/access.js).
    // Stores user ids and roles only, never form content.
    collaborators: {
      type: [new mongoose.Schema(
        {
          userId: { type: String, required: true },
          role: { type: String, enum: ["viewer", "editor"], required: true },
          addedBy: { type: String, default: null },
          // true = a person from ANOTHER individual workspace (individuals have no team, so they
          // share across accounts). Only ever set between two individual accounts.
          external: { type: Boolean, default: false },
          addedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      )],
      default: [],
    },
    // Forms shared with a whole team (see models/Team.js). Access = the team's role for its current members.
    teamShares: {
      type: [new mongoose.Schema(
        {
          teamId: { type: String, required: true },
          role: { type: String, enum: ["viewer", "editor"], required: true },
          addedBy: { type: String, default: null },
          // true = an open team (created by an individual): its members may come from other accounts.
          external: { type: Boolean, default: false },
          addedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      )],
      default: [],
    },
    // Business forms: listing in the public repository needs a company admin's approval.
    // status: "none" | "pending" | "approved" | "denied". Individuals list instantly (status stays "none").
    listing: {
      status: { type: String, enum: ["none", "pending", "approved", "denied"], default: "none" },
      requestedBy: { type: String, default: null },
      requestedAt: { type: Date, default: null },
      decidedBy: { type: String, default: null },
    },
    // Review before publishing: an editor asks a team's reviewers to look at the form, then the
    // team's approver (if it has one) signs it off. status: "none" | "requested" (waiting for a reviewer) |
    // "in_approval" (waiting for an approver) | "approved" | "changes_requested". Stores ids and a short note only.
    review: {
      status: { type: String, enum: ["none", "requested", "in_approval", "approved", "changes_requested"], default: "none" },
      teamId: { type: String, default: null },
      requestedBy: { type: String, default: null },
      requestedAt: { type: Date, default: null },
      requestNote: { type: String, default: "", maxlength: 500 },
      decidedBy: { type: String, default: null },
      decidedAt: { type: Date, default: null },
      note: { type: String, default: "", maxlength: 1000 },
      final: { type: Boolean, default: false },            // approved by an approver, not only a reviewer
      contentHash: { type: String, default: null },        // the version that was approved
      reviewedBy: { type: String, default: null },         // the reviewer who passed it on to the approver
    },
    // Pending "can I get access?" requests from teammates.
    accessRequests: {
      type: [new mongoose.Schema(
        {
          userId: { type: String, required: true },
          role: { type: String, enum: ["viewer", "editor"], default: "viewer" },
          message: { type: String, default: "", maxlength: 300 },
          createdAt: { type: Date, default: Date.now },
        },
        { _id: false }
      )],
      default: [],
    },
  },
  { timestamps: true }
);
FormIndexSchema.index({ isPublic: 1, publishedAt: -1 });
FormIndexSchema.index({ "collaborators.userId": 1 });
FormIndexSchema.index({ "teamShares.teamId": 1 });
FormIndexSchema.index({ "listing.status": 1, companyId: 1 });
FormIndexSchema.index({ "review.status": 1, "review.teamId": 1 });

const FormIndex = mongoose.model("FormIndex", FormIndexSchema);
export default FormIndex;

/** Upserts the directory entry for a form (same _id as the form). */
export function syncIndex(form, companyId) {
  return FormIndex.findByIdAndUpdate(
    form._id,
    {
      companyId,
      ownerId: form.ownerId,
      title: form.isPublic ? form.title : "",
      description: form.isPublic ? form.description || "" : "",
      fieldCount: form.isPublic ? form.fields?.length || 0 : 0,
      preview: form.isPublic ? [...(form.fields || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).slice(0, 3).map((f) => String(f.label || "").slice(0, 120)) : [],
      isPublic: !!form.isPublic,
      publishedAt: form.publishedAt || null,
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}
