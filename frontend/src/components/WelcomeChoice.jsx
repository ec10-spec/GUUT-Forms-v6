import React, { useState } from "react";
import { api, saveUser } from "../api.js";

const takeIntent = () => { try { const v = sessionStorage.getItem("guut_intent"); sessionStorage.removeItem("guut_intent"); return v; } catch { return null; } };

/**
 * After the one sign-up screen: use GUUT Forms alone, set up a team (and become its admin), or join a company
 * with its code. compact: the same team options under Settings, Account.
 */
export default function WelcomeChoice({ user, onUser, compact = false }) {
  const [mode, setMode] = useState(() => (!compact && takeIntent() === "team" ? "team" : null)); // null | "team" | "join"
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function run(fn) {
    setBusy(true); setError(null);
    try { const { user: u } = await fn(); saveUser(u); onUser(u); } catch (e) { setError(e.message); setBusy(false); }
  }
  const toggle = (m) => { setMode(mode === m ? null : m); setError(null); };
  const options = (
    <div className="welcome-options">
      {!compact && <button className="welcome-card" disabled={busy} onClick={() => run(() => api.updateSettings({ onboarded: true }))}><strong>Just me</strong><span>Free. You can set up or join a team later.</span></button>}
      <button className={`welcome-card ${mode === "team" ? "active" : ""}`} disabled={busy} aria-expanded={mode === "team"} onClick={() => toggle("team")}><strong>Set up a team</strong><span>You become the admin and get a link to invite people.</span></button>
      <button className={`welcome-card ${mode === "join" ? "active" : ""}`} disabled={busy} aria-expanded={mode === "join"} onClick={() => toggle("join")}><strong>Join my company</strong><span>Enter the code from your company admin.</span></button>
    </div>
  );
  const forms = (
    <>
      {mode === "team" && (
        <form className="welcome-form" onSubmit={(e) => { e.preventDefault(); run(() => api.upgrade({ companyName: name })); }}>
          <label>Team or company name<input value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} placeholder="Acme Inc." autoComplete="organization" autoFocus required /></label>
          <p className="settings-hint small">This puts you on the Teams plan. Nothing is charged during the beta. See <a href="#/pricing">Pricing</a>.</p>
          <button className="primary" disabled={busy}>{busy ? "Please wait..." : "Set up the team"}</button>
        </form>
      )}
      {mode === "join" && (
        <form className="welcome-form" onSubmit={(e) => { e.preventDefault(); run(() => api.requestJoin(code)); }}>
          <label>Company code<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-EFGH" autoComplete="off" autoFocus required /></label>
          <p className="settings-hint small">A company admin approves your request. You can use your own forms while you wait.</p>
          <button className="primary" disabled={busy}>{busy ? "Please wait..." : "Request to join"}</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
  if (compact) return <>{options}{forms}</>;
  return (
    <div className="welcome">
      <h1>Welcome{user.name ? `, ${user.name.split(" ")[0]}` : ""}</h1>
      <p className="start-sub">How will you use GUUT Forms?</p>
      {options}{forms}
    </div>
  );
}
