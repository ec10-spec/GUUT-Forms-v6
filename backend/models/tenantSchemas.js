import mongoose from "mongoose";

// These two collections live in the CUSTOMER's database (or in ours as a
// fallback for companies that haven't linked one). They are schemas only; the
// models are bound to a connection per company in config/db.js.

const FieldSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    type: {
      type: String,
      enum: ["text", "textarea", "number", "email", "date", "checkbox", "select", "file", "rating", "signature"],
      required: true,
    },
    label: { type: String, required: true, trim: true },
    placeholder: { type: String, default: "" },
    required: { type: Boolean, default: false },
    options: [{ type: String }],
    order: { type: Number, required: true },
    // Conditional logic: show this field only when another field's answer meets a condition.
    // op: eq (equals), in (is one of), lte / gte (for rating, number and date sources).
    // `equals` is the single value used by older forms; `values` holds one or more values.
    showIf: {
      fieldId: { type: String, default: null },
      op: { type: String, enum: ["eq", "in", "lte", "gte"], default: "eq" },
      equals: { type: String, default: null },
      values: { type: [String], default: undefined },
    },
    // File upload questions: allowed kinds (see utils/uploads.js) and a per-question size limit.
    accept: { type: [String], default: undefined },
    maxSizeMb: { type: Number, default: undefined, min: 1, max: 10 },
  },
  { _id: false }
);

// People who sign after the respondent submits, in this order. Each one gets a private link by email.
// source "email": always the same person. source "question": the address given in an Email question.
const SignerSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    source: { type: String, enum: ["email", "question"], default: "email" },
    email: { type: String, default: "" },
    fieldId: { type: String, default: null },
  },
  { _id: false }
);

// A tracked number on the form's Charts tab (utils/kpis.js).
const KpiSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    metric: { type: String, enum: ["responses", "average", "sum", "csat", "nps", "share"], required: true },
    fieldId: { type: String, default: null },
    option: { type: String, default: null },
    target: { type: Number, default: null },
  },
  { _id: false }
);

const OPTION_TYPES = new Set(["checkbox", "select"]);
export const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
FieldSchema.path("label").validate((v) => v.trim().length > 0, "Every field needs a label.");

export const FormSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    ownerId: { type: String, required: true, index: true },
    fields: {
      type: [FieldSchema],
      validate: {
        validator: (fields) =>
          fields.every((f) => !OPTION_TYPES.has(f.type) || (f.options && f.options.filter((o) => o.trim()).length >= 1)),
        message: "Checkbox and single-select fields need at least one option.",
      },
    },
    source: { type: String, enum: ["manual", "ai_generated", "ai_generated_edited"], default: "manual" },
    generationPrompt: { type: String, default: null },
    publishedAt: { type: Date, default: null },
    isPublic: { type: Boolean, default: false },
    // Accepting responses (utils/availability.js). Changes apply at once, separately from edits to the questions.
    closed: { type: Boolean, default: false },
    closeAt: { type: Date, default: null },
    maxResponses: { type: Number, default: null, min: 1 },
    closedMessage: { type: String, default: "", maxlength: 300 },
    signers: { type: [SignerSchema], default: [] },
    analytics: { type: mongoose.Schema.Types.Mixed, default: undefined }, // the Analytics screen: palette and cards (utils/analyticsView.js)
    kpis: { type: [KpiSchema], default: undefined }, // undefined = suggested automatically
    sizeBytes: { type: Number, default: 0 }, // approximate stored size, kept for storage tracking
    theme: {
      primaryColor: { type: String, default: "#001549", match: [HEX, "Colours must be hex values like #001549."] },
      backgroundColor: { type: String, default: "#f6f7fb", match: [HEX, "Colours must be hex values like #f6f7fb."] },
      headerImage: { type: String, default: null }, // URL of an uploaded asset (older forms may hold a data: URL)
    },
  },
  { timestamps: true }
);
FormSchema.path("title").validate((v) => v.trim().length > 0, "Form title is required.");

export const SubmissionSchema = new mongoose.Schema(
  {
    formId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    answers: { type: mongoose.Schema.Types.Mixed, required: true }, // { fieldId: value }
    sizeBytes: { type: Number, default: 0 },
    imported: { type: Boolean, default: false }, // true = uploaded from an older file, not collected through the form
    // E-signature (utils/signing.js). Only set when the form has signature questions or signers.
    signStatus: { type: String, enum: ["pending", "completed", "declined"], default: undefined },
    // The questions exactly as they were signed, so later edits to the form can't change a signed record.
    document: { type: mongoose.Schema.Types.Mixed, default: undefined },
    documentHash: { type: String, default: undefined },
    // Signatures given while filling in the form: [{ fieldId, name, method, at, ip, userAgent }]
    signatures: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // The other signers, in order: [{ id, label, email, status, name, method, image, at, ip, userAgent, sentAt, reason }]
    signers: { type: mongoose.Schema.Types.Mixed, default: undefined },
  },
  { timestamps: true }
);
// Responses are always read per form, newest first.
SubmissionSchema.index({ formId: 1, createdAt: -1 });

// Saved AI assistant conversations, one per chat, per form and person.
export const AnalysisChatSchema = new mongoose.Schema(
  {
    formId: { type: mongoose.Schema.Types.ObjectId, required: true },
    userId: { type: String, required: true },
    title: { type: String, default: "New chat" },
    length: { type: String, enum: ["brief", "standard", "detailed"], default: "standard" },
    messages: [
      {
        _id: false,
        role: { type: String, enum: ["user", "assistant"], required: true },
        content: { type: String, required: true },
        at: { type: Date, default: Date.now },
        inputTokens: { type: Number, default: 0 },
        outputTokens: { type: Number, default: 0 },
        truncated: { type: Boolean, default: false },
        includeRaw: { type: Boolean, default: false },
      },
    ],
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
  },
  { timestamps: true }
);
AnalysisChatSchema.index({ formId: 1, userId: 1, updatedAt: -1 });

// GUUT AI (the app-wide assistant): one document per conversation, per person. Kept in the person's own
// workspace database because it can quote their forms. Only saved when the person keeps history on.
export const AssistantChatSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true },
    title: { type: String, default: "New chat" },
    messages: [
      {
        _id: false,
        role: { type: String, enum: ["user", "assistant"], required: true },
        content: { type: String, required: true },
        at: { type: Date, default: Date.now },
        // Buttons the assistant offered with this reply (open a form, apply edits...). Stored so a reopened chat shows them.
        actions: { type: mongoose.Schema.Types.Mixed, default: undefined },
        formId: { type: String, default: null }, // the form that was open when this was asked
      },
    ],
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
  },
  { timestamps: true }
);
AssistantChatSchema.index({ userId: 1, updatedAt: -1 });
