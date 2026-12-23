import React, { useState } from "react";
import { api, saveUser } from "../api.js";
import DatabaseLinkForm from "./DatabaseLinkForm.jsx";
import NotificationSettings from "./NotificationSettings.jsx";
import WelcomeChoice from "./WelcomeChoice.jsx";
import { DeleteAccount } from "./DeleteData.jsx";
import { MyUsage } from "./UsageViews.jsx";

const THEME_OPTIONS = [
  { value: "system", label: "Match system", hint: "Follows your OS light/dark setting" },
  { value: "light", label: "Light", hint: "" },
  { value: "dark", label: "Dark", hint: "" },
];

const PROVIDERS = {
  anthropic: {
    label: "Claude (Anthropic)", keyField: "anthropicKey", modelField: "anthropicModel", hasField: "hasAnthropicKey",
    placeholder: "sk-ant-...", modelPlaceholder: "claude-sonnet-4-6", where: "console.anthropic.com",
    check: (k) => (k.startsWith("sk-ant-") ? null : "Claude keys start with sk-ant-. Check that you copied the whole key."),
  },
  openai: {
    label: "ChatGPT (OpenAI)", keyField: "openaiKey", modelField: "openaiModel", hasField: "hasOpenaiKey",
    placeholder: "sk-...", modelPlaceholder: "gpt-4o", where: "platform.openai.com",
    check: (k) => (k.startsWith("sk-ant-") ? "That is a Claude key. Choose Claude (Anthropic) above, or paste an OpenAI key." : k.startsWith("sk-") ? null : "OpenAI keys start with sk-. Check that you copied the whole key."),
  },
  gemini: {
    label: "Gemini (Google)", keyField: "geminiKey", modelField: "geminiModel", hasField: "hasGeminiKey",
    placeholder: "Paste your Gemini key", modelPlaceholder: "gemini-3.8-flash", where: "aistudio.google.com",
    check: (k) => (k.startsWith("sk-") ? "That is not a Gemini key. Choose the matching provider above, or paste a key from Google AI Studio." : k.length < 20 ? "That key looks too short. Check that you copied the whole key." : null),
  },
  mistral: {
    label: "Mistral", keyField: "mistralKey", modelField: "mistralModel", hasField: "hasMistralKey",
    placeholder: "Paste your Mistral key", modelPlaceholder: "mistral-large-latest", where: "console.mistral.ai",
    check: (k) => (k.startsWith("sk-") || k.startsWith("AIza") ? "That is not a Mistral key. Choose the matching provider above, or paste a key from the Mistral console." : k.length < 20 ? "That key looks too short. Check that you copied the whole key." : null),
  },
};

/**
 * Settings for every account: appearance, the user's own AI provider + API key
 * (Claude, ChatGPT, Gemini or Mistral, bring-your-own), and account/password. Company admins also
 * get a Database tab to paste their company's database link.
 */
export default function SettingsPage({ user, onUserUpdated, initialTab }) {
  const [tab, setTab] = useState(initialTab || "appearance");
  // Other pages can open a specific tab (for example "Go to Settings, AI").
  React.useEffect(() => {
    const on = (e) => setTab(e.detail);
    window.addEventListener("guut:settings-tab", on);
    return () => window.removeEventListener("guut:settings-tab", on);
  }, []);
  const ai = user.ai || { provider: "anthropic" };

  const [theme, setTheme] = useState(user.settings?.theme || "system");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(ai[PROVIDERS[ai.provider]?.modelField] || "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const [pw, setPw] = useState({ current: "", next: "" });

  const noPassword = user.passwordSet === false; // created with Google, Microsoft or Apple
  const provider = PROVIDERS[ai.provider] ? ai.provider : "anthropic";
  const P = PROVIDERS[provider];

  async function save(payload, okText) {
    setBusy(true);
    setMsg(null);
    try {
      const { user: updated } = await api.updateSettings(payload);
      saveUser(updated);
      onUserUpdated(updated);
      if (okText) setMsg({ ok: true, text: okText });
      return updated;
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function chooseProvider(next) {
    setApiKey("");
    setModel(user.ai?.[PROVIDERS[next].modelField] || "");
    await save({ ai: { provider: next } });
  }

  const keyProblem = apiKey.trim() ? P.check(apiKey.trim()) : null;

  async function saveKey(e) {
    e.preventDefault();
    if (keyProblem) { setMsg({ ok: false, text: keyProblem }); return; }
    const ai = { [P.modelField]: model };
    if (apiKey.trim()) ai[P.keyField] = apiKey;
    const updated = await save({ ai }, apiKey.trim() ? "Saved." : "Model saved.");
    if (updated) setApiKey("");
  }

  async function removeKey() {
    await save({ ai: { [P.keyField]: "" } }, "Key removed.");
  }

  async function testKey() {
    setBusy(true);
    setMsg(null);
    try {
      // A key typed in the box is tested before it is saved; otherwise the saved key is tested.
      const unsaved = apiKey.trim() ? { provider, apiKey: apiKey.trim(), model } : null;
      if (unsaved && keyProblem) { setMsg({ ok: false, text: keyProblem }); return; }
      const r = await api.testAi(unsaved);
      setMsg({ ok: true, text: `Connected. ${PROVIDERS[r.provider].label} answered using ${r.model}.${unsaved ? " Press Save to keep this key." : ""}` });
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api.changePassword(pw.current, pw.next);
      setPw({ current: "", next: "" });
      setMsg({ ok: true, text: noPassword ? "Password set. You can now also sign in with your email and password." : "Password changed. You were signed out on your other devices." });
      if (noPassword) { const { user: u } = await api.me(); saveUser(u); onUserUpdated(u); }
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const switchTab = (t) => { setTab(t); setMsg(null); };
  const msgEl = msg && <p className={msg.ok ? "key-saved-msg" : "error"}>{msg.text}</p>;

  return (
    <div className="settings-page">
      <h1>Settings</h1>

      <div className="settings-tabs">
        <button className={tab === "appearance" ? "active" : ""} onClick={() => switchTab("appearance")}>Appearance</button>
        <button className={tab === "ai" ? "active" : ""} onClick={() => switchTab("ai")}>AI</button>
        <button className={tab === "usage" ? "active" : ""} onClick={() => switchTab("usage")}>Usage</button>
        <button className={tab === "notifications" ? "active" : ""} onClick={() => switchTab("notifications")}>Notifications</button>
        {user.role === "admin" && (
          <button className={tab === "database" ? "active" : ""} onClick={() => switchTab("database")}>Database</button>
        )}
        <button className={tab === "account" ? "active" : ""} onClick={() => switchTab("account")}>Account</button>
      </div>

      {tab === "appearance" && (
        <div className="settings-panel">
          <h2>Appearance</h2>
          <p className="settings-hint">Choose how GUUT Forms looks on this account.</p>
          <div className="theme-options">
            {THEME_OPTIONS.map((opt) => (
              <label key={opt.value} className={`theme-option ${theme === opt.value ? "selected" : ""}`}>
                <input
                  type="radio" name="theme" checked={theme === opt.value} disabled={busy}
                  onChange={() => { setTheme(opt.value); save({ theme: opt.value }); }}
                />
                <span>
                  <strong>{opt.label}</strong>
                  {opt.hint && <span className="theme-option-hint">{opt.hint}</span>}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {tab === "ai" && (
        <div className="settings-panel">
          <h2>AI provider</h2>
          <p className="settings-hint">
            GUUT AI and form drafting run on your own Claude, ChatGPT, Gemini or Mistral key, billed by your provider. Choose a provider, paste a key,
            press Test connection, then Save. You can save a key for each and switch any time. Keys are personal: nobody else uses yours.
          </p>

          <div className="theme-options provider-options">
            {Object.entries(PROVIDERS).map(([id, p]) => (
              <label key={id} className={`theme-option ${provider === id ? "selected" : ""}`}>
                <input type="radio" name="provider" checked={provider === id} disabled={busy} onChange={() => chooseProvider(id)} />
                <span>
                  <strong>{p.label}</strong>
                  <span className="theme-option-hint">
                    <span className={`key-dot ${ai[p.hasField] ? "key-dot-on" : ""}`} />{" "}
                    {ai[p.hasField] ? `Key saved (ends in ${ai[`${id}Hint`] || "..."})` : "No key yet"}
                  </span>
                </span>
              </label>
            ))}
          </div>

          <form onSubmit={saveKey} className="api-key-form">
            <label>
              {P.label} API key
              <input
                type="password" value={apiKey} onChange={(e) => { setApiKey(e.target.value); setMsg(null); }} aria-invalid={!!keyProblem || undefined}
                placeholder={ai[P.hasField] ? "•••••••• (saved, paste a new one to replace)" : P.placeholder} autoComplete="off"
              />
            </label>
            <p className="settings-hint small">
              Get a key at <strong>{P.where}</strong>. It's encrypted before it's stored and is never shown again.
            </p>
            <details className="advanced" open={!!model || undefined}>
              <summary>Advanced</summary>
              <label>
                Model (optional)
                <input value={model} onChange={(e) => setModel(e.target.value)} placeholder={`Default: ${P.modelPlaceholder}`} autoComplete="off" />
                <span className="field-help">Leave blank for the default. Type any model name your account can use to override it.</span>
              </label>
              <GenerationLimit />
            </details>
            {keyProblem && !msg && <p className="error">{keyProblem}</p>}
            {msgEl}
            <div className="api-key-actions">
              <button className="primary" type="submit" disabled={busy || !!keyProblem || (!apiKey.trim() && model === (user.ai?.[P.modelField] || ""))}>
                {busy ? "Working..." : "Save"}
              </button>
              <button type="button" className="secondary" disabled={busy || !!keyProblem || (!ai[P.hasField] && !apiKey.trim())} onClick={testKey}>Test connection</button>
              {ai[P.hasField] && <button type="button" className="danger" disabled={busy} onClick={removeKey}>Remove key</button>}
            </div>
          </form>
        </div>
      )}

      {tab === "usage" && <MyUsage />}

      {tab === "notifications" && <NotificationSettings user={user} onUserUpdated={onUserUpdated} />}

      {tab === "database" && user.role === "admin" && <DatabaseLinkForm onUserUpdated={onUserUpdated} />}

      {tab === "account" && (
        <div className="settings-panel">
          <h2>Your account</h2>
          <dl className="account-facts">
            <dt>Email</dt><dd>{user.email}</dd>
            <dt>Account type</dt><dd>{user.role === "superadmin" ? "Platform team" : user.company?.type === "individual" ? "Individual" : user.role === "admin" ? "Business admin" : "Business member"}</dd>
            <dt>{user.company?.type === "individual" ? "Workspace" : "Company"}</dt><dd>{user.company?.name || "-"}</dd>
            <dt>Form data stored in</dt>
            <dd>
              {user.company?.dbMode === "custom"
                ? "Your company's own database"
                : "Hosted by GUUT"}
            </dd>
          </dl>

          {user.company?.type === "individual" && user.role !== "superadmin" && user.membership?.status !== "pending" && (
            <>
              <h2 className="settings-section-title">Work with a team</h2>
              <WelcomeChoice user={user} onUser={onUserUpdated} compact />
            </>
          )}

          <h2 className="settings-section-title">Sign-in and security</h2>
          <SignInMethods user={user} onUserUpdated={onUserUpdated} />

          <h2 className="settings-subhead">{noPassword ? "Set a password" : "Change password"}</h2>
          <p className="settings-hint">{noPassword ? "Your account signs in with Google, Microsoft or Apple. Add a password to also sign in with your email." : "Changing your password signs you out on every other device."}</p>
          <form onSubmit={changePassword} className="api-key-form">
            {!noPassword && (
              <label>Current password
                <input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" required />
              </label>
            )}
            <label>New password (8+ characters)
              <input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" minLength={8} required />
            </label>
            {msgEl}
            <div className="api-key-actions">
              <button className="primary" type="submit" disabled={busy}>{noPassword ? "Set password" : "Update password"}</button>
            </div>
          </form>
          {user.role !== "superadmin" && <DeleteAccount user={user} />}
        </div>
      )}
    </div>
  );
}

const PROVIDER_LABEL = { google: "Google", microsoft: "Microsoft", apple: "Apple" };

/** Connected Google / Microsoft / Apple sign-ins: connect another one, or disconnect. */
function SignInMethods({ user, onUserUpdated }) {
  const [providers, setProviders] = useState(null);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(() => {
    try { const m = sessionStorage.getItem("guut_oauth_msg"); sessionStorage.removeItem("guut_oauth_msg"); return m ? JSON.parse(m) : null; } catch { return null; }
  });
  React.useEffect(() => { api.oauthProviders().then(setProviders).catch(() => setProviders([])); }, []);
  const linked = new Set(user.signInMethods || []);
  const shown = (providers || []).filter((p) => p.enabled || linked.has(p.id));
  if (!shown.length) return null;

  async function connect(id) {
    setBusy(id); setMsg(null);
    try { const { ticket } = await api.oauthLinkTicket(); window.location.href = api.oauthStartUrl(id, { link: ticket }); }
    catch (err) { setMsg({ ok: false, text: err.message }); setBusy(null); }
  }
  async function disconnect(id) {
    setBusy(id); setMsg(null);
    try { const { user: u } = await api.oauthUnlink(id); saveUser(u); onUserUpdated(u); setMsg({ ok: true, text: `${PROVIDER_LABEL[id]} sign-in disconnected.` }); }
    catch (err) { setMsg({ ok: false, text: err.message }); }
    finally { setBusy(null); }
  }
  return (
    <>
      <h3 className="settings-minor">Google, Microsoft and Apple</h3>
      <p className="settings-hint">Sign in with one of these instead of typing a password.</p>
      <div className="signin-methods">
        {shown.map((p) => (
          <div key={p.id} className="people-row">
            <div><strong>{p.label}</strong><span>{linked.has(p.id) ? "Connected" : "Not connected"}</span></div>
            {linked.has(p.id)
              ? <button className="small" disabled={!!busy} onClick={() => disconnect(p.id)}>Disconnect</button>
              : p.enabled && <button className="small secondary" disabled={!!busy} onClick={() => connect(p.id)}>{busy === p.id ? "Opening..." : "Connect"}</button>}
          </div>
        ))}
      </div>
      {msg && <p className={msg.ok ? "key-saved-msg" : "error"}>{msg.text}</p>}
    </>
  );
}

/** How long a drafted form may be: the most AI output one "Draft it" may use (stored in this browser). */
function GenerationLimit() {
  const KEY = "guut_gen_max_tokens";
  const [v, setV] = useState(() => { try { return Number(localStorage.getItem(KEY)) || 1000; } catch { return 1000; } });
  const save = (n) => { setV(n); try { localStorage.setItem(KEY, String(n)); } catch { /* ignore */ } };
  return (
    <label>
      Longest form draft
      <select value={v} onChange={(e) => save(Number(e.target.value))}>
        <option value={600}>Short (fewer questions, cheapest)</option>
        <option value={1000}>Standard</option>
        <option value={1500}>Long (bigger forms)</option>
      </select>
      <span className="field-help">Limits how much the AI may write for one draft, which also limits cost.</span>
    </label>
  );
}
