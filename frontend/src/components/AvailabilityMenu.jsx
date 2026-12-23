import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";

const pad = (n) => String(n).padStart(2, "0");
/** ISO date to the value a datetime-local input wants, in the viewer's own time zone. */
const toLocal = (d) => { if (!d) return ""; const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`; };
const WHY = { closed: "You closed it.", date: "The closing date has passed.", limit: "It reached its maximum number of responses." };

/** The Live / Closed status beside a form's name. Clicking it opens and closes responses. */
export default function AvailabilityMenu({ formId, value, onChange, onUnpublish, readOnly }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ref = useRef(null);
  const a = value || { open: true };

  useEffect(() => {
    if (!open) return;
    setF({ closeAt: toLocal(a.closeAt), maxResponses: a.maxResponses || "", closedMessage: a.closedMessage || "" });
    setError(null);
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function run(payload, close) {
    setBusy(true); setError(null);
    try {
      const { availability } = await api.setAvailability(formId, payload);
      onChange(availability);
      setF({ closeAt: toLocal(availability.closeAt), maxResponses: availability.maxResponses || "", closedMessage: availability.closedMessage });
      if (close) setOpen(false);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  function save(e) {
    e.preventDefault();
    const p = { closedMessage: f.closedMessage };
    if (f.closeAt !== toLocal(a.closeAt)) p.closeAt = f.closeAt ? new Date(f.closeAt).toISOString() : null;
    if (String(f.maxResponses) !== String(a.maxResponses || "")) p.maxResponses = f.maxResponses === "" ? null : Number(f.maxResponses);
    run(p, true);
  }
  async function offline() {
    if (!confirm("Take this form offline? Its link stops working until you publish again. Responses are kept.")) return;
    setBusy(true); setError(null);
    try { await onUnpublish(); setOpen(false); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  const pill = `status-pill ${a.open ? "published" : "closed"}`;
  if (readOnly) return <span className={pill}>{a.open ? "Live" : "Closed"}</span>;
  return (
    <span className="review-chip-wrap" ref={ref}>
      <button type="button" className={`${pill} as-button`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{a.open ? "Live" : "Closed"} <span aria-hidden="true">▾</span></button>
      {open && f && (
        <div className="review-pop avail-pop" role="dialog" aria-label="Responses">
          <div className="avail-switch">
            <div><strong>Accepting responses</strong><span>{a.open ? "Anyone with the link can answer." : WHY[a.reason]}</span></div>
            <label className="switch"><input type="checkbox" checked={a.open} disabled={busy} aria-label="Accepting responses" onChange={(e) => run({ closed: !e.target.checked })} /><span className="switch-slider" /></label>
          </div>
          <form className="review-form" onSubmit={save}>
            <label>Close automatically on
              <input type="datetime-local" value={f.closeAt} onChange={(e) => setF({ ...f, closeAt: e.target.value })} />
            </label>
            <label>Maximum responses
              <input type="number" min="1" step="1" placeholder="No limit" value={f.maxResponses} onChange={(e) => setF({ ...f, maxResponses: e.target.value })} />
            </label>
            <label>Message when closed
              <input value={f.closedMessage} maxLength={300} placeholder="This form is closed and no longer accepts responses." onChange={(e) => setF({ ...f, closedMessage: e.target.value })} />
            </label>
            {error && <p className="error">{error}</p>}
            <div className="row-gap">
              <button className="primary small" type="submit" disabled={busy}>Save</button>
              <button className="link-btn" type="button" disabled={busy} onClick={offline}>Take offline</button>
            </div>
          </form>
        </div>
      )}
    </span>
  );
}
