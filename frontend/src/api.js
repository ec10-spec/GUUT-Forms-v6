// API base. Same-origin by default (single-service deploy or local proxy).
// For a split deploy (e.g. frontend on Cloudflare Pages, backend on Render),
// set VITE_API_BASE to the backend URL at build time and everything retargets.
const ORIGIN = (import.meta.env?.VITE_API_BASE || "").replace(/\/$/, "");
const BASE = `${ORIGIN}/api`;

// --- session (token kept in localStorage) ---------------------------------
const TOKEN_KEY = "guut_token";
const USER_KEY = "guut_user";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function getUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}
export function saveSession({ token, user }) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
}
export function saveUser(user) {
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
}
export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export async function request(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(BASE + path, { ...options, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // A rejected token means the session is over (expired, or account disabled).
    if (res.status === 401 && token) window.dispatchEvent(new Event("guut:session-expired"));
    const err = new Error(body.error || (res.status === 413 ? "That is too large to send. Try a smaller file." : `Request failed: ${res.status}`));
    err.status = res.status;
    err.code = body.code;
    err.fields = body.fields;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

export const json = (method, body) => ({ method, body: JSON.stringify(body) });

/** The viewer's IANA time zone, so charts and exports group by their own day. */
export const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

/** Sends raw bytes (files, images) with the auth header. */
async function upload(path, file, { contentType, filename } = {}) {
  const headers = { "Content-Type": contentType || file.type || "application/octet-stream" };
  if (filename) headers["X-Filename"] = encodeURIComponent(filename);
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method: "POST", headers, body: file });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const err = new Error(body.error || (res.status === 413 ? "That file is too large to upload." : `Upload failed: ${res.status}`)); err.status = res.status; err.code = body.code; throw err; }
  return body;
}

/** Fetches a PDF (with the auth header when signed in) and saves it. */
async function savePdf(path, name) {
  const token = getToken();
  const res = await fetch(BASE + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The download failed. Try again.");
  const url = URL.createObjectURL(await res.blob());
  const el = document.createElement("a");
  el.href = url; el.download = `${String(name || "form").replace(/[^\w-]+/g, "_")}.pdf`;
  el.click();
  URL.revokeObjectURL(url);
}

/** Turns a server path like /api/forms/... into a full URL (needed for split deploys). */
export const assetUrl = (p) => (p && p.startsWith("/api/") ? `${ORIGIN}${p}` : p);

export const api = {
  // auth
  login: (email, password) => request("/auth/login", json("POST", { email, password })),
  signup: (payload) => request("/auth/signup", json("POST", payload)),
  teams: () => request("/teams"),
  teamCreate: (name) => request("/teams", json("POST", { name })),
  team: (id) => request(`/teams/${id}`),
  teamRename: (id, name) => request(`/teams/${id}`, json("PUT", { name })),
  teamDelete: (id) => request(`/teams/${id}`, { method: "DELETE" }),
  teamEligible: (id) => request(`/teams/${id}/eligible`),
  teamAddMember: (id, email) => request(`/teams/${id}/members`, json("POST", { email })),
  teamRemoveMember: (id, userId) => request(`/teams/${id}/members/${userId}`, { method: "DELETE" }),
  teamRequireApproval: (id, on) => request(`/teams/${id}`, json("PUT", { requireApproval: on })),
  teamSetRole: (id, userId, role) => request(`/teams/${id}/members/${userId}`, json("PUT", { role })),
  reviewRequest: (formId, teamId, note) => request(`/sharing/forms/${formId}/review`, json("POST", { teamId, note })),
  reviewDecide: (formId, decision, note) => request(`/sharing/forms/${formId}/review/decide`, json("POST", { decision, note })),
  reviewClear: (formId) => request(`/sharing/forms/${formId}/review`, { method: "DELETE" }),
  reviewsForMe: () => request("/sharing/reviews"),
  upgrade: (payload) => request("/auth/upgrade", json("POST", payload)),

  // sign in with Google / Microsoft / Apple
  oauthProviders: () => request("/auth/oauth/providers"),
  oauthExchange: (ticket) => request("/auth/oauth/exchange", json("POST", { ticket })),
  oauthLinkTicket: () => request("/auth/oauth/link-ticket", { method: "POST" }),
  oauthUnlink: (provider) => request(`/auth/oauth/${provider}`, { method: "DELETE" }),
  /** Full-page navigation to the provider. extra: { type, companyName, plan, joinCode, link } */
  oauthStartUrl: (provider, extra = {}) => {
    const q = new URLSearchParams(Object.entries(extra).filter(([, v]) => v)).toString();
    return `${BASE}/auth/oauth/${provider}/start${q ? `?${q}` : ""}`;
  },

  funnelSummary: () => request("/funnel/summary"),

  // GUUT AI assistant
  assistantStatus: () => request("/assistant/status"),
  assistantChat: (payload, signal) => request("/assistant/chat", { ...json("POST", { tz: tz(), ...payload }), signal }),
  assistantChats: () => request("/assistant/chats"),
  assistantChatGet: (id) => request(`/assistant/chats/${id}`),
  assistantChatRename: (id, title) => request(`/assistant/chats/${id}`, json("PATCH", { title })),
  assistantChatDelete: (id) => request(`/assistant/chats/${id}`, { method: "DELETE" }),
  assistantClearHistory: () => request("/assistant/chats", { method: "DELETE" }),
  assistantSettings: (saveHistory) => request("/assistant/settings", json("PUT", { saveHistory })),
  shareTeamAdd: (id, teamId, role) => request(`/sharing/forms/${id}/teams`, json("POST", { teamId, role })),
  shareTeamRole: (id, teamId, role) => request(`/sharing/forms/${id}/teams/${teamId}`, json("PUT", { role })),
  shareTeamRemove: (id, teamId) => request(`/sharing/forms/${id}/teams/${teamId}`, { method: "DELETE" }),
  verifyEmail: (token) => request("/auth/verify", json("POST", { token })),
  resendVerification: (email) => request("/auth/resend-verification", json("POST", { email })),
  continueIndividual: () => request("/auth/continue-individual", { method: "POST" }),
  plans: () => request("/plans"),
  joinInfo: (code) => request(`/auth/join-info?code=${encodeURIComponent(code)}`),
  requestJoin: (joinCode) => request("/auth/request-join", json("POST", { joinCode })),
  cancelJoin: () => request("/auth/cancel-join", { method: "POST" }),
  approvals: () => request("/company/approvals"),
  listingApprove: (formId) => request(`/company/listings/${formId}/approve`, { method: "POST" }),
  listingDeny: (formId) => request(`/company/listings/${formId}/deny`, { method: "POST" }),
  importPreview: (formId, payload) => request(`/submissions/${formId}/import/preview`, json("POST", payload)),
  importResponses: (formId, payload) => request(`/submissions/${formId}/import`, json("POST", { tz: tz(), ...payload })),
  me: () => request("/auth/me"),
  deleteAccountPreview: () => request("/auth/account/delete-preview"),
  deleteAccount: (payload) => request("/auth/account/delete", json("POST", payload)),
  updateSettings: (payload) => request("/auth/settings", json("PUT", payload)),
  async changePassword(currentPassword, newPassword) {
    const r = await request("/auth/password", json("PUT", { currentPassword, newPassword }));
    if (r?.token) localStorage.setItem(TOKEN_KEY, r.token); // other devices are signed out; this one stays in
    return r;
  },
  forgotPassword: (email) => request("/auth/forgot", json("POST", { email })),
  resetPassword: (token, password) => request("/auth/reset", json("POST", { token, password })),

  // forms
  listForms: (q = "") => request(`/forms?q=${encodeURIComponent(q)}`),
  listPublicForms: (q = "") => request(`/forms/public?q=${encodeURIComponent(q)}`),
  getForm: (id) => request(`/forms/${id}`),
  createForm: (form) => request("/forms", json("POST", form)),
  updateForm: (id, form) => request(`/forms/${id}`, json("PUT", form)),
  publishForm: (id) => request(`/forms/${id}/publish`, { method: "POST" }),
  unpublishForm: (id) => request(`/forms/${id}/unpublish`, { method: "POST" }),
  setAvailability: (id, payload) => request(`/forms/${id}/availability`, json("PUT", payload)),
  surveyPreview: (payload) => request("/forms/import-survey/preview", json("POST", payload)),
  surveyImport: (payload) => request("/forms/import-survey", json("POST", { tz: tz(), ...payload })),
  uploadHeaderImage: (id, blob) => upload(`/forms/${id}/header-image`, blob, { contentType: blob.type }),
  removeHeaderImage: (id) => request(`/forms/${id}/header-image`, { method: "DELETE" }),
  uploadFile: (formId, fieldId, file) => upload(`/uploads/${formId}/${fieldId}`, file, { filename: file.name }),
  duplicateForm: (id) => request(`/forms/${id}/duplicate`, { method: "POST" }),
  deleteForm: (id) => request(`/forms/${id}`, { method: "DELETE" }),

  // submissions
  submit: (formId, answers) => request(`/submissions/${formId}`, json("POST", { answers })),
  listSubmissions: (formId, q = "") => request(`/submissions/${formId}?q=${encodeURIComponent(q)}`),
  // CSV needs the auth header, so it's fetched and saved as a file (a bare link can't send it).
  async downloadCsv(formId, title = "form") {
    const res = await fetch(`${BASE}/submissions/${formId}/export.csv?tz=${encodeURIComponent(tz())}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Export failed");
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w-]+/g, "_")}_submissions.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  // signing after submission
  signGet: (token) => request(`/sign?token=${encodeURIComponent(token)}`),
  signSend: (payload) => request("/sign", json("POST", payload)),
  signPdf: (token, title) => savePdf(`/sign/pdf?token=${encodeURIComponent(token)}&tz=${encodeURIComponent(tz())}`, `${title}_signed`),
  signedPdf: (formId, subId, title) => savePdf(`/submissions/${formId}/${subId}/signed.pdf?tz=${encodeURIComponent(tz())}`, `${title}_signed`),
  signRemind: (formId, subId) => request(`/submissions/${formId}/${subId}/remind`, { method: "POST" }),

  async downloadPdf(formId, title = "form") {
    const res = await fetch(`${BASE}/submissions/${formId}/export.pdf?tz=${encodeURIComponent(tz())}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Export failed");
    const url = URL.createObjectURL(await res.blob());
    const el = document.createElement("a");
    el.href = url;
    el.download = `${title.replace(/[^\w-]+/g, "_")}_responses.pdf`;
    el.click();
    URL.revokeObjectURL(url);
  },

  // ai
  generateForm: (prompt, { maxTokens, attachment } = {}) =>
    request("/ai/generate-form", json("POST", { prompt, maxTokens, attachment })),
  testAi: (unsaved) => request("/ai/test", json("POST", unsaved || {})),
  getAiBudget: () => request("/ai/budget"),

  // problem reports + automatic front-end error logging (stored by the backend)
  submitReport: (payload) => request("/reports", json("POST", payload)),
  logClientError: (payload) =>
    fetch(`${BASE}/reports/client`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), keepalive: true }).catch(() => {}),

  // company admin (always scoped to the caller's own company on the server)
  companyInfo: () => request("/company"),
  companyTestDb: (uri) => request("/company/database/test", json("POST", { uri })),
  companyLinkDb: (uri, migrate) => request("/company/database", json("PUT", { uri, migrate })),
  companyCheckDb: () => request("/company/database/check", { method: "POST" }),
  companyUsers: () => request("/company/users"),
  companyAddUser: (payload) => request("/company/users", json("POST", payload)),
  companyUpdateUser: (id, payload) => request(`/company/users/${id}`, json("PUT", payload)),
  companyJoin: () => request("/company/join"),
  companyJoinEnabled: (enabled) => request("/company/join", json("PUT", { enabled })),
  companyJoinRegenerate: () => request("/company/join/regenerate", { method: "POST" }),
  companyJoinDecide: (id, approve) => request(`/company/join/requests/${id}/${approve ? "approve" : "deny"}`, { method: "POST" }),
  companyBilling: () => request("/company/billing"),
  companyPlanRequest: (plan) => request("/company/billing/plan-request", json("PUT", { plan })),
  companyDeletePreview: () => request("/company/delete-preview"),
  companyDelete: (payload) => request("/company/delete", json("POST", payload)),
  companyProblems: (before = "") => request(`/company/problems${before ? `?before=${encodeURIComponent(before)}` : ""}`),

  // per-form sharing (same company only, enforced on the server)
  shareInfo: (id) => request(`/sharing/forms/${id}`),
  shareEligible: (id) => request(`/sharing/forms/${id}/eligible`),
  shareAdd: (id, email, role) => request(`/sharing/forms/${id}/collaborators`, json("POST", { email, role })),
  shareSetRole: (id, userId, role) => request(`/sharing/forms/${id}/collaborators/${userId}`, json("PUT", { role })),
  shareRemove: (id, userId) => request(`/sharing/forms/${id}/collaborators/${userId}`, { method: "DELETE" }),
  shareRequest: (id, role, message) => request(`/sharing/forms/${id}/request`, json("POST", { role, message })),
  shareRequests: () => request("/sharing/requests"),
  shareApprove: (id, userId, role) => request(`/sharing/forms/${id}/requests/${userId}/approve`, json("POST", { role })),
  shareDeny: (id, userId) => request(`/sharing/forms/${id}/requests/${userId}/deny`, json("POST", {})),
  teamForms: () => request("/sharing/team-forms"),

  // notifications
  testEmail: () => request("/notifications/test", { method: "POST" }),

  // response analytics + AI assistant
  analysisSummary: (formId, { days = 0, filters = {}, split = {} } = {}) => {
    const q = new URLSearchParams({ tz: tz() });
    const set = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    if (days) q.set("days", days);
    if (Object.keys(set).length) q.set("filters", JSON.stringify(set));
    if (Object.keys(split).length) q.set("split", JSON.stringify(split));
    return request(`/analysis/${formId}/summary?${q}`);
  },
  saveAnalyticsView: (formId, view) => request(`/analysis/${formId}/view`, { ...json("PUT", view), keepalive: true }),
  kpis: (formId, days, by = "", filters = {}) => {
    const set = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    return request(`/analysis/${formId}/kpis?${new URLSearchParams({ days, ...(by ? { by } : {}), ...(Object.keys(set).length ? { filters: JSON.stringify(set) } : {}) })}`);
  },
  saveKpis: (formId, kpis) => request(`/analysis/${formId}/kpis`, json("PUT", { kpis })),
  analysisChat: (formId, payload) => request(`/analysis/${formId}/chat`, json("POST", { tz: tz(), ...payload })),
  analysisChats: (formId) => request(`/analysis/${formId}/chats`),
  analysisChatGet: (formId, chatId) => request(`/analysis/${formId}/chats/${chatId}`),
  analysisChatDelete: (formId, chatId) => request(`/analysis/${formId}/chats/${chatId}`, { method: "DELETE" }),

  // AI token tracking
  usageMe: (days = 30) => request(`/usage/me?days=${days}&tz=${encodeURIComponent(tz())}`),
  usageStorage: () => request("/usage/storage"),
  companyStorageRecalc: () => request("/company/storage/recalculate", { method: "POST" }),
  usageTeam: (days = 30) => request(`/usage/team?days=${days}&tz=${encodeURIComponent(tz())}`),

  shareUrl: (formId) => `${window.location.origin}${window.location.pathname}#/f/${formId}`,
};
