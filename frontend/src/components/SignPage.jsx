import React, { useEffect, useState } from "react";
import { api, assetUrl } from "../api.js";
import Logo from "./Logo.jsx";
import SignaturePad, { SignatureView } from "./SignaturePad.jsx";

const when = (d) => (d ? new Date(d).toLocaleString() : "");
const STATUS = { pending: "Waiting", signed: "Signed", declined: "Declined" };

function Answer({ a }) {
  const v = a.value;
  if (a.type === "signature") return v?.name ? <SignatureView value={v} /> : <span>-</span>;
  if (v && typeof v === "object" && !Array.isArray(v)) return v.url ? <a href={assetUrl(v.url)} target="_blank" rel="noreferrer">{v.name}</a> : <span>{v.name}</span>;
  return <span>{Array.isArray(v) ? v.join(", ") || "-" : v === "" || v == null ? "-" : String(v)}</span>;
}

/** #/sign?token=...: a signer reads a submitted response and signs it. No account needed. */
export default function SignPage({ token }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [sig, setSig] = useState("");
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState(null);

  useEffect(() => { api.signGet(token).then(setD).catch((e) => setError(e.message)); }, [token]);
  useEffect(() => { document.title = d?.title ? `Sign: ${d.title}` : "GUUT Forms"; return () => { document.title = "GUUT Forms"; }; }, [d?.title]);

  async function send(payload) {
    setBusy(true); setFormError(null);
    try { setD(await api.signSend({ token, ...payload })); window.scrollTo({ top: 0, behavior: "smooth" }); }
    catch (e) { setFormError(e.message); }
    finally { setBusy(false); }
  }
  function sign(e) {
    e.preventDefault();
    if (!sig || sig.name.trim().length < 2) { setFormError("Enter your full name."); return; }
    if (sig.method === "drawn" && !sig.image) { setFormError("Draw your signature, or choose Type."); return; }
    if (!sig.consent) { setFormError("Tick the box to agree to sign electronically."); return; }
    send(sig);
  }
  async function pdf() { setFormError(null); try { await api.signPdf(token, d.title); } catch (e) { setFormError(e.message); } }

  if (error) return <div className="public-page"><div className="not-found"><Logo variant="horizontal" height={30} /><h1>This link can't be opened</h1><p>{error}</p></div></div>;
  if (!d) return <div className="public-page"><p className="public-loading">Loading...</p></div>;

  const status = d.signStatus === "completed" ? "Everyone has signed. You can download the signed copy."
    : d.signStatus === "declined" ? (d.me.status === "declined" ? "You declined to sign. The sender has been told." : "Another signer declined, so this can't be signed any more.")
    : d.me.status === "signed" ? "Thanks, you have signed. Open this link again for your copy once everyone has signed."
    : !d.myTurn ? "It isn't your turn yet. The signers before you go first." : null;

  return (
    <div className="public-page sign-page">
      <div className="app-shell public-form-shell">
        <div className="form-renderer form-light sign-card">
          <Logo variant="horizontal" height={24} />
          <h1>{d.title}</h1>
          <p className="form-desc">{d.from} asked you to sign as <strong>{d.me.label}</strong>. Submitted {when(d.submittedAt)}.</p>
          {status && <div className={`sign-status ${d.signStatus}`} role="status">{status}{d.signStatus === "completed" && <button className="primary" onClick={pdf}>Download signed PDF</button>}</div>}
          {d.description && <p className="sign-desc">{d.description}</p>}
          <dl className="sign-answers">
            {d.answers.map((a) => <div key={a.id}><dt>{a.label}</dt><dd><Answer a={a} /></dd></div>)}
          </dl>
          <h2>Signers</h2>
          <ol className="sign-list">
            {d.signers.map((s, i) => <li key={i}><span>{s.label}{s.name ? `: ${s.name}` : ""}</span><span className={`sign-state ${s.status}`}>{STATUS[s.status]}{s.at ? ` ${when(s.at)}` : ""}</span></li>)}
          </ol>
          {d.myTurn && !declining && (
            <form onSubmit={sign}>
              <h2>Your signature</h2>
              <SignaturePad id="my_signature" value={sig} onChange={(v) => { setSig(v); setFormError(null); }} />
              <p className="sign-note">Your name, the time, your IP address and your browser are recorded with your signature.</p>
              {formError && <p className="error" role="alert">{formError}</p>}
              <button className="primary submit-btn" type="submit" disabled={busy}>{busy ? "Signing..." : "Sign"}</button>
              <button className="link-btn" type="button" disabled={busy} onClick={() => { setDeclining(true); setFormError(null); }}>Decline to sign</button>
            </form>
          )}
          {d.myTurn && declining && (
            <form onSubmit={(e) => { e.preventDefault(); send({ decline: true, reason }); }}>
              <h2>Decline to sign</h2>
              <label>Reason (optional, the sender sees it)<textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              {formError && <p className="error" role="alert">{formError}</p>}
              <div className="row-gap"><button className="danger" type="submit" disabled={busy}>Decline</button><button type="button" disabled={busy} onClick={() => setDeclining(false)}>Back</button></div>
            </form>
          )}
          {!d.myTurn && formError && <p className="error" role="alert">{formError}</p>}
        </div>
      </div>
    </div>
  );
}
