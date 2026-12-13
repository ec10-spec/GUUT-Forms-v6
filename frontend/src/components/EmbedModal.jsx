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
  ["inline", "Inline", "Sits in the page and grows to fit. For a contact or sign-up page."],
  ["popup", "Pop-up button", "A button that opens the form over the page."],
  ["floating", "Floating button", "A corner button on every page, for site-wide feedback."],
];

// Where to paste the code on common website builders. "frame" marks builders that run custom code inside
// their own box, where the iframe version (fixed height) behaves better than the script.
const PLATFORMS = [
  ["Any website", "Paste the code into the page's HTML where the form should appear. For the floating button, paste it once before </body> in the site template."],
  ["WordPress", "Edit the page, add a Custom HTML block, paste the code and update. Floating button: add it to the footer with a header and footer code plugin."],
  ["Squarespace", "Edit the page, add a Code block, paste the code and save. Floating button: paste it in the Footer box of the site's Code Injection settings. Custom code needs a Squarespace plan that allows it."],
  ["Shopify", "Online Store, Pages, edit the page, click Show HTML (<>), paste the code and save. Floating button: Edit code, theme.liquid, paste just before </body>."],
  ["Webflow", "Drag an Embed element onto the page, paste the code and publish. Floating button: Site settings, Custom code, Footer code."],
  ["Wix", "Add, Embed code, Embed HTML, choose Code, and paste the iframe version below. Set the box height to fit the form.", "frame"],
  ["Google Sites", "Insert, Embed, Embed code, paste the iframe version below, then drag the box taller to fit the form.", "frame"],
];

const HTML_STEPS = [
  ["Put it on a website", "Upload the file with your site's file manager or hosting (any host that serves plain files, such as Netlify Drop or GitHub Pages) and share its address, or link to it from a page."],
  ["Send it", "Attach it to an email or put it in a shared drive. People open it in any browser; no account needed."],
  ["Use it offline", "With \"This device only\", open it on a tablet or laptop at an event. Download the CSV afterwards, or upload the answers to GUUT when you are back online."],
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
  return `<script src="${src}" data-guut-form="${id}"></script>`;
}

/**
 * Put a published form on another website (embed.js: inline, pop-up or floating; or a plain iframe), or
 * download it as one HTML file and choose where its responses go (GUUT, the owner's own endpoint such as
 * a Google Sheet, or the device it is opened on). docs/EMBEDDING.md explains each option.
 */
function iframeCode(form, shareUrl) {
  const title = String(form.title || "Form").replace(/"/g, "&quot;");
  return `<iframe src="${shareUrl}" width="100%" height="900" style="border:0" title="${title}"></iframe>`;
}

export default function EmbedModal({ form, shareUrl, initialTab = "embed", onClose }) {
  const origin = window.location.origin;
  const [tab, setTab] = useState(initialTab);
  const [kind, setKind] = useState("inline");
  const [mode, setMode] = useState("guut");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(null);
  const [platform, setPlatform] = useState(0);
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
            <div className="embed-kinds" role="radiogroup" aria-label="How the form appears">
              {EMBEDS.map(([k, t, d]) => (
                <label key={k} className={`embed-kind ${kind === k ? "on" : ""}`}>
                  <input type="radio" name="embed-kind" checked={kind === k} onChange={() => setKind(k)} />
                  <strong>{t}</strong><small>{d}</small>
                </label>
              ))}
            </div>
            <div className="embed-cols">
              <div className="embed-codecol">
                <span className="embed-label">1. Copy the code</span>
                <textarea className="embed-code" readOnly rows={3} value={code} onFocus={(e) => e.target.select()} aria-label="Embed code" />
                <div className="row-gap">
                  <button className="primary" onClick={() => copy("code", code)}>{copied === "code" ? "Copied" : "Copy code"}</button>
                  <a className="btn-link" href={`${origin}/embed-preview.html?form=${form._id}&mode=${kind}`} target="_blank" rel="noopener">Preview on a sample site</a>
                </div>
                {(kind === "inline" || PLATFORMS[platform][2]) && (
                  <details className="advanced embed-alt" open={!!PLATFORMS[platform][2]}>
                    <summary>Site builder blocks scripts? Use the iframe version</summary>
                    <p className="settings-hint">Same form at a fixed height, so it may scroll inside. Use it where scripts are not allowed (Wix, Google Sites, some email and intranet tools).</p>
                    <textarea className="embed-code" readOnly rows={2} value={iframeCode(form, shareUrl)} onFocus={(e) => e.target.select()} aria-label="Iframe code" />
                    <button className="secondary small" onClick={() => copy("iframe", iframeCode(form, shareUrl))}>{copied === "iframe" ? "Copied" : "Copy iframe code"}</button>
                  </details>
                )}
              </div>
              <div className="embed-howto">
                <span className="embed-label">2. Paste it into the website</span>
                <select value={platform} onChange={(e) => setPlatform(Number(e.target.value))} aria-label="Website builder">
                  {PLATFORMS.map(([name], i) => <option key={name} value={i}>{name}</option>)}
                </select>
                <p>{PLATFORMS[platform][1]}</p>
                <p className="settings-hint">The form updates on that site when you publish changes here, and responses arrive in Responses.</p>
              </div>
            </div>
          </>
        ) : (
          <>
            <p className="settings-hint">One self-contained file. Choose where its responses go, download it, then put it wherever you need it.</p>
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
            <div className="embed-howto">
              <span className="embed-label">Then use the file</span>
              <ol className="embed-steps">{HTML_STEPS.map(([t, d]) => <li key={t}><strong>{t}.</strong> {d}</li>)}</ol>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
