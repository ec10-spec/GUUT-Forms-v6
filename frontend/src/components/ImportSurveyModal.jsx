import React, { useRef, useState } from "react";
import { api } from "../api.js";
import { toBase64, MAX_BYTES } from "./ImportModal.jsx";

const TYPES = [["text", "Text"], ["textarea", "Long text"], ["select", "Single choice"], ["checkbox", "Checkboxes"], ["rating", "Rating (1-5)"], ["number", "Number"], ["date", "Date"], ["email", "Email"], ["skip", "Don't import"]];

/** Turn a survey export (SurveyMonkey, Google Forms, Typeform, any spreadsheet) into a form with its responses. */
export default function ImportSurveyModal({ onClose, onDone }) {
  const [file, setFile] = useState(null); // { name, base64 }
  const [p, setP] = useState(null);
  const [title, setTitle] = useState("");
  const [types, setTypes] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const input = useRef(null);

  async function pick(f) {
    if (!f) return;
    if (f.size > MAX_BYTES) { setError("That file is over 3 MB. Split it into smaller files."); return; }
    setBusy(true); setError(null);
    try {
      const base64 = await toBase64(f);
      const r = await api.surveyPreview({ base64, filename: f.name });
      setFile({ name: f.name, base64 }); setP(r); setTitle(r.title); setTypes({});
    } catch (e) { setError(e.message); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  async function create() {
    setBusy(true); setError(null);
    try { onDone(await api.surveyImport({ base64: file.base64, filename: file.name, title, types })); }
    catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal-card wide" role="dialog" aria-modal="true" aria-label="Import a survey">
        <div className="modal-head"><h2>Import a survey</h2><button className="icon-btn" onClick={onClose} aria-label="Close">✕</button></div>
        {error && <p className="error" role="alert">{error}</p>}
        {!p ? (
          <>
            <p className="settings-hint">Upload the responses from SurveyMonkey, Google Forms, Typeform or a spreadsheet with one row per response. GUUT Forms builds the form, adds the responses and draws the charts.</p>
            <button type="button" className="drop-zone" disabled={busy} onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0]); }}>
              <strong>{busy ? "Reading file..." : "Choose a file or drop it here"}</strong>
              <span>.csv, .xlsx or .xls, up to 3 MB and 5,000 responses</span>
            </button>
            <input ref={input} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => pick(e.target.files?.[0])} />
            <p className="settings-hint small">In SurveyMonkey: Analyze Results, Save As, Export file, then All Responses Data (or Individual responses) as XLS or CSV. Unzip the download first.</p>
          </>
        ) : (
          <>
            <p className="settings-hint"><strong>{p.rowCount}</strong> response{p.rowCount === 1 ? "" : "s"} and <strong>{p.questions.length}</strong> question{p.questions.length === 1 ? "" : "s"} found{p.source === "surveymonkey" ? " in this SurveyMonkey export" : ""}. Check the question types. Respondent IDs and IP addresses are left out.</p>
            <label className="import-title">Form title<input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
            <div className="map-table">
              {p.questions.map((q) => (
                <div key={q.key} className={`map-row ${types[q.key] === "skip" ? "skipped" : ""}`}>
                  <div><strong>{q.label}</strong><span>{q.filled} answer{q.filled === 1 ? "" : "s"}{q.sample.length ? `, for example: ${q.sample.join(" / ")}` : ""}</span></div>
                  <select value={types[q.key] || q.type} aria-label={`Type for ${q.label}`} onChange={(e) => setTypes({ ...types, [q.key]: e.target.value })}>
                    {(q.fixed ? TYPES.filter(([k]) => k === "checkbox" || k === "skip") : TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <div className="api-key-actions">
              <button className="primary" disabled={busy || !title.trim()} onClick={create}>{busy ? "Importing..." : "Create form and charts"}</button>
              <button className="link-btn" disabled={busy} onClick={() => { setP(null); setError(null); }}>Choose another file</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
