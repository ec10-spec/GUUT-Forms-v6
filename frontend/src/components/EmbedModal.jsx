import React, { useEffect, useState } from "react";
import { generateStandaloneHtml, standaloneFileName, validEndpoint } from "../lib/standaloneExport.js";

// Google Apps Script that appends each response as a row (new questions become new columns).
export const SHEETS_SCRIPT = `function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var data = JSON.parse(e.postData.contents);
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    var row = { "Submitted at": data.submittedAt };
    Object.keys(data.answers).forEach(function (k) { row[k] = data.answers[k]; });
    var headers = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0] : [];
    Object.keys(row).forEach(function (k) { if (headers.indexOf(k) === -1) headers.push(k); });
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.appendRow(headers.map(function (h) {
      var v = row[h];
      return Array.isArray(v) ? v.join("; ") : v == null ? "" : v;
    }));
    return ContentService.createTextOutput("ok");
  } finally {
    lock.releaseLock();
  }
}`;

const EMBEDS = [
  ["inline", "Inline", "The form sits in the page and grows to fit it. Best for a contact or sign-up page."],
  ["popup", "Pop-up button", "A button on the page opens the form over the page. Best when the form is not the main content."],
  ["floating", "Floating button", "A button in the bottom-right corner on every page that has the code. Best for site-wide feedback."],
  ["iframe", "Plain iframe", "For site builders that block scripts. Fixed height, so it may scroll inside."],
];

const DELIVERY = [
  ["guut", "GUUT (recommended)", "Responses land in Responses with charts, AI insight, notifications and file uploads."],
  ["endpoint", "My Google Sheet or server", "Each response is sent as JSON to an address you own. GUUT never stores it. File questions are left out."],
  ["device", "This device only", "Responses stay in the browser that opens the file; download them as CSV or JSON. For a kiosk or offline event. File questions are left out."],
];

function embedCode(kind, origin, form, shareUrl) {
  const id = form._id;
  const src = `${origin}/embed.js`;
  const title = String(form.title || "Form").replace(/"/g, "&quot;");
  if (kind === "popup") return `<script src="${src}" data-guut-form="${id}" data-mode="popup" data-button="${title}"></script>`;
  if (kind === "floating") return `<script src="${src}" data-guut-form="${id}" data-mode="floating" data-button="Feedback"></script>`;
  if (kind === "iframe") return `<iframe src="${shareUrl}" width="100%" height="900" style="border:0" title="${title}"></iframe>`;
  return `<script src="${src}" data-guut-form="${id}"></script>`;
}

/**
 * Put a published form on another website (embed.js: inline, pop-up or floating; or a plain iframe), or
 * download it as one HTML file and choose where its responses go (GUUT, the owner's own endpoint such as
 * a Google Sheet, or the device it is opened on). docs/EMBEDDING.md explains each option.
 */
export default function EmbedModal({ form, shareUrl, initialTab = "embed", onClose }) {
  const origin = window.location.origin;
  const [tab, setTab] = useState(initialTab);
  const [kind, setKind] = useState("inline");
  const [mode, setMode] = useState("guut");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(null);
  const [error, setError] = useState(null);
  const code = embedCode(kind, origin, form, shareUrl);
  const hasFiles = (form.fields || []).some((f) => f.type === "file");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function copy(what, text) {
    try { navigator.clipboard?.writeText(text); } catch { /* clipboard blocked */ }
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  }
  function download() {
    setError(null);
    let html;
    try { html = generateStandaloneHtml(form, origin, { appUrl: origin, delivery: { mode, url } }); } catch (e) { setError(e.message); return; }
    const href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = standaloneFileName(form);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
    setCopied("html");
    setTimeout(() => setCopied(null), 1500);
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal embed-modal" role="dialog" aria-modal="true" aria-labelledby="embed-title">
        <div className="share-sheet-head">
          <h2 id="embed-title">Put this form on a website</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="seg-row embed-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "embed"} className={`seg ${tab === "embed" ? "active" : ""}`} onClick={() => setTab("embed")}>Embed code</button>
          <button role="tab" aria-selected={tab === "html"} className={`seg ${tab === "html" ? "active" : ""}`} onClick={() => setTab("html")}>HTML file</button>
        </div>

        {tab === "embed" ? (
          <>
            <p className="settings-hint">Paste one line into the other website where the form should appear. The form stays in step with your edits, and responses come here.</p>
            <div className="embed-options" role="radiogroup" aria-label="How the form appears">
              {EMBEDS.map(([k, t, d]) => (
                <label key={k} className={`embed-option ${kind === k ? "on" : ""}`}>
                  <input type="radio" name="embed-kind" checked={kind === k} onChange={() => setKind(k)} />
                  <span><strong>{t}</strong><small>{d}</small></span>
                </label>
              ))}
            </div>
            <textarea className="embed-code" readOnly rows={3} value={code} onFocus={(e) => e.target.select()} aria-label="Embed code" />
            <div className="row-gap">
              <button className="primary" onClick={() => copy("code", code)}>{copied === "code" ? "Copied" : "Copy code"}</button>
              <a className="btn-link secondary" href={`${origin}/embed-preview.html?form=${form._id}&mode=${kind === "iframe" ? "inline" : kind}`} target="_blank" rel="noopener">Preview on a sample site</a>
              {kind !== "iframe" && <span className="settings-hint">Own button instead? Add <code>data-guut-open="{form._id}"</code> to it and load embed.js once.</span>}
            </div>
          </>
        ) : (
          <>
            <p className="settings-hint">One self-contained file you can upload to any website, email or open offline. Choose where its responses go.</p>
            <div className="embed-options" role="radiogroup" aria-label="Where responses go">
              {DELIVERY.map(([k, t, d]) => (
                <label key={k} className={`embed-option ${mode === k ? "on" : ""}`}>
                  <input type="radio" name="delivery" checked={mode === k} onChange={() => { setMode(k); setError(null); }} />
                  <span><strong>{t}</strong><small>{d}</small></span>
                </label>
              ))}
            </div>
            {mode === "endpoint" && (
              <div className="embed-endpoint">
                <label>Address that receives each response (https)
                  <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/.../exec" />
                </label>
                <details className="advanced">
                  <summary>Send responses to a Google Sheet (free, no server)</summary>
                  <ol className="embed-steps">
                    <li>Create a Google Sheet, then open Extensions, Apps Script.</li>
                    <li>Replace the code with the script below and save.</li>
                    <li>Deploy, New deployment, type Web app. Execute as: Me. Who has access: Anyone. Deploy and copy the Web app URL.</li>
                    <li>Paste that URL above and download the file. Each response becomes a row.</li>
                  </ol>
                  <textarea className="embed-code" readOnly rows={6} value={SHEETS_SCRIPT} onFocus={(e) => e.target.select()} aria-label="Apps Script" />
                  <button className="secondary small" onClick={() => copy("script", SHEETS_SCRIPT)}>{copied === "script" ? "Copied" : "Copy script"}</button>
                </details>
              </div>
            )}
            {mode !== "guut" && hasFiles && <p className="error">This form has a file question. It is left out of this file because there is nowhere to keep the upload.</p>}
            {mode !== "guut" && <p className="settings-hint">Charts, AI insight and notifications only work for responses that reach GUUT.</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="row-gap">
              <button className="primary" onClick={download} disabled={mode === "endpoint" && !validEndpoint(url)}>{copied === "html" ? "Downloaded" : "Download HTML file"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
