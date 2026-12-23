import XLSX from "xlsx";
import { decrypt } from "./crypto.js";
import { httpError } from "./http.js";
import { creditOf, platformKeyConfigured } from "../middleware/tokenLimiter.js";

// Bring-your-own-key AI. Each user picks Claude (Anthropic), ChatGPT (OpenAI), Gemini (Google) or
// Mistral and stores their own key in Settings. Models can be overridden per user so a new model
// name never needs a code change. keyError(key) returns a message for a key that can't be right.
export const PROVIDERS = {
  anthropic: { label: "Claude (Anthropic)", defaultModel: () => process.env.DEFAULT_ANTHROPIC_MODEL || "claude-sonnet-4-6", keyError: (k) => (k.startsWith("sk-ant-") ? null : "Claude keys start with sk-ant-. Check that you copied the whole key.") },
  openai: { label: "ChatGPT (OpenAI)", defaultModel: () => process.env.DEFAULT_OPENAI_MODEL || "gpt-4o", keyError: (k) => (k.startsWith("sk-") && !k.startsWith("sk-ant-") ? null : "OpenAI keys start with sk-. Check that you copied the whole key.") },
  gemini: { label: "Gemini (Google)", defaultModel: () => process.env.DEFAULT_GEMINI_MODEL || "gemini-3.8-flash", keyError: (k) => (k.startsWith("sk-") ? "That is not a Gemini key. Create one in Google AI Studio and paste it here." : k.length < 20 ? "That key looks too short. Check that you copied the whole key." : null) },
  mistral: { label: "Mistral", defaultModel: () => process.env.DEFAULT_MISTRAL_MODEL || "mistral-large-latest", keyError: (k) => (k.startsWith("sk-") || k.startsWith("AIza") ? "That is not a Mistral key. Create one in the Mistral console and paste it here." : k.length < 20 ? "That key looks too short. Check that you copied the whole key." : null) },
};
const keyOf = (user, provider) => user?.ai?.[`${provider}KeyEncrypted`] || (provider === "anthropic" ? user?.settings?.aiApiKeyEncrypted : null) || null;

/** The calling user's active provider, decrypted key and model, or null if none saved. */
export function resolveAiConfig(user) {
  const provider = PROVIDERS[user?.ai?.provider] ? user.ai.provider : "anthropic";
  const enc = keyOf(user, provider);
  if (!enc) return null;
  let apiKey;
  try {
    apiKey = decrypt(enc);
  } catch {
    return null; // e.g. ENCRYPTION_KEY changed: treat as "no key", never fall back to another
  }
  const model = user.ai?.[`${provider}Model`] || PROVIDERS[provider].defaultModel();
  return { provider, apiKey, model };
}

function attachmentText(att) {
  if (att.kind === "spreadsheet") {
    let wb;
    try {
      wb = XLSX.read(Buffer.from(att.base64, "base64"), { type: "buffer" });
    } catch {
      throw httpError(400, "Couldn't read that spreadsheet. Make sure it's a valid .xlsx or .xls file.");
    }
    const sheets = wb.SheetNames.map((n) => `Sheet "${n}":\n${XLSX.utils.sheet_to_csv(wb.Sheets[n])}`);
    return `Attached spreadsheet ("${att.filename || "spreadsheet"}"):\n\n${sheets.join("\n\n")}`;
  }
  const text = Buffer.from(att.base64, "base64").toString("utf8");
  return `Attached file ("${att.filename || "file"}"):\n\n${text}`;
}

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export const noKeyError = (provider) =>
  httpError(400, `No ${PROVIDERS[provider]?.label || "AI"} API key saved. Add one in Settings → AI to use the AI assistant.`, { code: "NO_API_KEY" });

function providerError(provider, status, body) {
  const label = PROVIDERS[provider].label;
  const detail = String(body?.error?.message || body?.message || "").slice(0, 300);
  if (status === 401 || status === 403) return httpError(400, `${label} rejected your API key. Check it in Settings.`, { code: "BAD_API_KEY" });
  if (status === 429) return httpError(429, `${label} says you're out of quota or rate-limited. ${detail}`.trim(), { code: "PROVIDER_LIMIT" });
  return httpError(502, `${label} error (${status}). ${detail}`.trim(), { code: "PROVIDER_ERROR" });
}

async function callAnthropic({ apiKey, model, system, prompt, messages, attachment, maxTokens }) {
  const content = [{ type: "text", text: prompt }];
  if (attachment?.base64) {
    if (attachment.kind === "pdf") {
      content.unshift({ type: "document", source: { type: "base64", media_type: "application/pdf", data: attachment.base64 } });
    } else if (attachment.kind === "image" && IMAGE_TYPES.has(attachment.mediaType)) {
      content.unshift({ type: "image", source: { type: "base64", media_type: attachment.mediaType, data: attachment.base64 } });
    } else if (["spreadsheet", "text"].includes(attachment.kind)) {
      content.unshift({ type: "text", text: attachmentText(attachment) });
    }
  }
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: messages?.length ? messages : [{ role: "user", content }] }),
    signal: AbortSignal.timeout(90_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw providerError("anthropic", res.status, data);
  return {
    text: data.content?.find((b) => b.type === "text")?.text || "",
    inputTokens: data.usage?.input_tokens || 0,
    outputTokens: data.usage?.output_tokens || 0,
    truncated: data.stop_reason === "max_tokens",
  };
}

/** OpenAI and services that speak the same protocol (Mistral). */
async function callOpenAI({ provider = "openai", apiKey, model, system, prompt, messages, attachment, maxTokens, json }) {
  const parts = [{ type: "text", text: prompt }];
  if (attachment?.base64) {
    if (attachment.kind === "pdf" && provider === "mistral") {
      throw httpError(400, "Mistral can't read PDF attachments here. Attach an image, Excel, CSV or text file, or switch provider in Settings, AI.", { code: "ATTACHMENT_UNSUPPORTED" });
    } else if (attachment.kind === "pdf") {
      parts.unshift({ type: "file", file: { filename: attachment.filename || "document.pdf", file_data: `data:application/pdf;base64,${attachment.base64}` } });
    } else if (attachment.kind === "image" && IMAGE_TYPES.has(attachment.mediaType)) {
      parts.unshift({ type: "image_url", image_url: { url: `data:${attachment.mediaType};base64,${attachment.base64}` } });
    } else if (["spreadsheet", "text"].includes(attachment.kind)) {
      parts.unshift({ type: "text", text: attachmentText(attachment) });
    }
  }
  const body = {
    model,
    [provider === "mistral" ? "max_tokens" : "max_completion_tokens"]: maxTokens,
    messages: [{ role: "system", content: system }, ...(messages?.length ? messages : [{ role: "user", content: parts }])],
  };
  if (json) body.response_format = { type: "json_object" };
  const res = await fetch(provider === "mistral" ? "https://api.mistral.ai/v1/chat/completions" : "https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw providerError(provider, res.status, data);
  const choice = data.choices?.[0];
  const content = choice?.message?.content;
  return {
    text: (Array.isArray(content) ? content.map((p) => p.text || "").join("") : content) || "",
    inputTokens: data.usage?.prompt_tokens || 0,
    outputTokens: data.usage?.completion_tokens || 0,
    truncated: choice?.finish_reason === "length",
  };
}

// Gemini counts its own "thinking" as output, so it gets extra room; otherwise short answers come back empty.
const GEMINI_THINKING_ROOM = 2048;
async function callGemini({ apiKey, model, system, prompt, messages, attachment, maxTokens, json }) {
  const parts = [{ text: prompt }];
  if (attachment?.base64) {
    if (attachment.kind === "pdf") parts.unshift({ inlineData: { mimeType: "application/pdf", data: attachment.base64 } });
    else if (attachment.kind === "image" && IMAGE_TYPES.has(attachment.mediaType)) parts.unshift({ inlineData: { mimeType: attachment.mediaType, data: attachment.base64 } });
    else if (["spreadsheet", "text"].includes(attachment.kind)) parts.unshift({ text: attachmentText(attachment) });
  }
  const contents = messages?.length
    ? messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }))
    : [{ role: "user", parts }];
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.replace(/^models\//, ""))}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] }, contents,
      generationConfig: { maxOutputTokens: maxTokens + GEMINI_THINKING_ROOM, ...(json ? { responseMimeType: "application/json" } : {}) },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Gemini answers a bad key with 400, not 401.
    if (res.status === 400 && /api key/i.test(data?.error?.message || "")) throw providerError("gemini", 401, data);
    throw providerError("gemini", res.status, data);
  }
  const c = data.candidates?.[0];
  const u = data.usageMetadata || {};
  return {
    text: (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join(""),
    inputTokens: u.promptTokenCount || 0,
    outputTokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
    truncated: c?.finishReason === "MAX_TOKENS",
  };
}

/**
 * One call, any provider, same result shape: { text, inputTokens, outputTokens, truncated }.
 * Pass `messages` ([{role, content}]) for a multi-turn chat, `prompt` for a single turn.
 * json defaults to true (form generation); chat passes false for free-text replies.
 */
export async function runModel({ provider, json = true, ...rest }) {
  try {
    return await (provider === "openai" || provider === "mistral" ? callOpenAI({ ...rest, provider, json })
      : provider === "gemini" ? callGemini({ ...rest, json })
      : callAnthropic(rest));
  } catch (err) {
    if (err.status) throw err; // already a friendly provider error
    const timedOut = err.name === "TimeoutError" || err.name === "AbortError";
    throw httpError(502, `Couldn't reach ${PROVIDERS[provider]?.label || "the AI provider"}${timedOut ? " (timed out)" : ""}. Try again in a moment.`, { code: "PROVIDER_UNREACHABLE" });
  }
}

/** Models sometimes wrap JSON in fences or add a sentence; pull out the outermost object. */
export function extractJson(text) {
  const raw = (text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const m = raw.match(/\{[\s\S]*\}/);
  return JSON.parse(m ? m[0] : raw);
}

/**
 * The key a request should use. Order: the person's own key, then the platform's key while their free
 * credit lasts. `viaPlatform` tells the caller to record the spend against the credit.
 * Returns null when neither is available.
 */
export async function resolveAi(user) {
  const own = resolveAiConfig(user);
  if (own) return { ...own, viaPlatform: false };
  if (!platformKeyConfigured()) return null;
  const credit = await creditOf(String(user._id));
  if (credit.remainingUsd <= 0) throw httpError(402, "Your free AI credit is used up. Add your own API key in Settings to keep using AI.", { code: "CREDIT_EXHAUSTED" });
  const provider = PROVIDERS[process.env.PLATFORM_AI_PROVIDER] ? process.env.PLATFORM_AI_PROVIDER : "anthropic";
  return { provider, apiKey: process.env.PLATFORM_AI_KEY, model: process.env.PLATFORM_AI_MODEL || PROVIDERS[provider].defaultModel(), viaPlatform: true };
}
