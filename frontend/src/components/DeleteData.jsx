import React, { useEffect, useState } from "react";
import { api, clearSession } from "../api.js";

const n = (c, one, many = `${one}s`) => `${c.toLocaleString()} ${c === 1 ? one : many}`;

/** Password, or the email address for accounts that only sign in with Google, Microsoft or Apple. */
function Confirm({ user, value, onChange }) {
  return user.passwordSet === false
    ? <label>Type your email address ({user.email}) to confirm<input value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" required /></label>
    : <label>Your password<input type="password" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="current-password" required /></label>;
}
const proof = (user, v) => (user.passwordSet === false ? { email: v } : { password: v });
function signedOut() { clearSession(); window.location.hash = "/"; window.location.reload(); }

/** Settings, Account: delete my own account. */
export function DeleteAccount({ user }) {
  const [p, setP] = useState(null);
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function start() { setError(null); try { setP(await api.deleteAccountPreview()); } catch (e) { setError(e.message); } }
  async function go(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api.deleteAccount(proof(user, v)); signedOut(); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <section className="danger-zone">
      <h2 className="settings-subhead">Delete account</h2>
      {!p ? <><p className="settings-hint">Permanently delete your account and your data.</p><button className="danger" onClick={start}>Delete account...</button></>
        : p.soleAdmin && user.role === "admin" ? <p className="settings-hint">You are the only admin of {user.company?.name}. Make someone else an admin under Admin, Team, or delete the whole company under <a href="#/admin">Admin, Billing</a>.</p>
        : (
          <form className="api-key-form" onSubmit={go}>
            <p className="danger-text"><strong>This can't be undone.</strong>{" "}
              {p.business ? `Your account is deleted. Your ${n(p.myForms, "form")} and their responses belong to ${user.company?.name}, so they move to a company admin.`
                : p.workspace ? `This deletes your account, ${n(p.workspace.forms, "form")} and ${n(p.workspace.responses || 0, "response")}, with their files. Links to your forms stop working.` : "This deletes your account."}
            </p>
            {!p.business && p.workspace?.responses > 0 && <p className="settings-hint">Need the responses? Export them first from each form's Responses tab.</p>}
            <Confirm user={user} value={v} onChange={setV} />
            {error && <p className="error" role="alert">{error}</p>}
            <div className="api-key-actions"><button className="danger" type="submit" disabled={busy || !v}>{busy ? "Deleting..." : "Delete my account"}</button><button type="button" disabled={busy} onClick={() => { setP(null); setV(""); }}>Cancel</button></div>
          </form>
        )}
      {!p && error && <p className="error">{error}</p>}
    </section>
  );
}

/**
 * Cancel the plan and delete a whole company. Company admins confirm with their password; the platform team
 * (user = null) confirms with the name only.
 */
export function DeleteCompany({ user, load, remove, onDone, label = "Cancel plan and delete all data" }) {
  const [p, setP] = useState(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [v, setV] = useState("");
  const [ownDb, setOwnDb] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (open && !p) load().then(setP).catch((e) => setError(e.message)); /* eslint-disable-next-line */ }, [open]);
  async function go(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await remove({ name, includeOwnDatabase: ownDb, ...(user ? proof(user, v) : {}) }); (onDone || signedOut)(); } catch (err) { setError(err.message); setBusy(false); }
  }
  if (!open) return <button className="danger small" onClick={() => setOpen(true)}>{label}...</button>;
  return (
    <form className="api-key-form danger-zone" onSubmit={go}>
      {!p ? <p className="empty-hint">{error || "Loading..."}</p> : (
        <>
          <p className="danger-text"><strong>This can't be undone.</strong> It deletes {p.name}: {n(p.accounts, "account")}{user ? " (yours and every member's)" : ""}, {n(p.forms, "form")}{p.responses === null ? " and their responses" : ` and ${n(p.responses, "response")}`}, with files, teams and AI chats.</p>
          {p.ownDatabase && <label className="checkbox-option"><input type="checkbox" checked={ownDb} onChange={(e) => setOwnDb(e.target.checked)} /><span>Also delete the forms and responses in the company's own database. Unticked, they stay there.</span></label>}
          <label><span>Type <strong>{p.name}</strong> to confirm</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" required /></label>
          {user && <Confirm user={user} value={v} onChange={setV} />}
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
      <div className="api-key-actions">
        {p && <button className="danger" type="submit" disabled={busy || name.trim() !== p.name || (user && !v)}>{busy ? "Deleting..." : "Delete everything"}</button>}
        <button type="button" disabled={busy} onClick={() => { setOpen(false); setP(null); setError(null); setName(""); setV(""); }}>Keep it</button>
      </div>
    </form>
  );
}
