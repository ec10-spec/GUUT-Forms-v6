import React, { useEffect, useState } from "react";
import { api, assetUrl } from "../api.js";
import { SignatureView } from "./SignaturePad.jsx";
import Icon from "./Icon.jsx";
import ImportModal from "./ImportModal.jsx";

const isFile = (v) => v && typeof v === "object" && !Array.isArray(v) && v.fileId;
const isSig = (v) => v && typeof v === "object" && !Array.isArray(v) && typeof v.method === "string";
/** Plain text of an answer, as shown in the table and searched by filters. */
export const answerText = (v) => (isFile(v) || isSig(v) ? v.name : Array.isArray(v) ? v.join(", ") : v === undefined || v === null ? "" : String(v));

function Cell({ field, value, expanded }) {
  if (isFile(value)) {
    const url = value.url ? assetUrl(value.url) : null;
    const isImage = /^image\//.test(value.type || "");
    return (
      <span className="file-cell">
        {isImage && url && <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" className="file-thumb" loading="lazy" /></a>}
        {url ? <a href={url} target="_blank" rel="noreferrer">{value.name}</a> : value.name}
      </span>
    );
  }
  if (isSig(value)) return <SignatureView value={value} />;
  const text = answerText(value);
  return <span className={`cell-text ${expanded ? "" : "clamp"}`} title={text.length > 80 ? text : undefined}>{text}</span>;
}

export default function SubmissionsView({ form, closed = false }) {
  const [submissions, setSubmissions] = useState([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [filterField, setFilterField] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [expanded, setExpanded] = useState(null);
  const [error, setError] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const hasSigning = submissions.some((s) => s.signed);
  const canImport = ["owner", "admin", "editor"].includes(form.myAccess);

  const fields = [...form.fields].sort((a, b) => a.order - b.order);
  const filterF = fields.find((f) => f.id === filterField);
  const choiceFilter = filterF && ["select", "checkbox", "rating"].includes(filterF.type);
  const choiceOptions = filterF?.type === "rating" ? ["1", "2", "3", "4", "5"] : filterF?.options || [];

  async function load(query = "") {
    setLoading(true);
    try {
      setSubmissions(await api.listSubmissions(form._id, query));
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function exportCsv() {
    setExporting(true);
    try { await api.downloadCsv(form._id, form.title); } catch (err) { setError(err.message); } finally { setExporting(false); }
  }

  async function exportPdf() {
    setExportingPdf(true);
    try { await api.downloadPdf(form._id, form.title); } catch (err) { setError(err.message); } finally { setExportingPdf(false); }
  }

  // Field filter. Choice questions match an exact option (so "Not sure" doesn't match "Definitely not");
  // text questions match "contains".
  const shown = submissions.filter((s) => {
    if (!filterField || !String(filterValue).trim()) return true;
    const v = s.answers?.[filterField];
    if (choiceFilter) return Array.isArray(v) ? v.includes(filterValue) : String(v ?? "") === filterValue;
    return answerText(v).toLowerCase().includes(filterValue.trim().toLowerCase());
  });
  const filtering = !!(filterField && String(filterValue).trim());

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form._id]);

  return (
    <div className="submissions-view">
      <>
          <div className="resp-toolbar">
            <div className="resp-search">
              <input className="grow" placeholder="Search all answers" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load(q)} aria-label="Search all answers" />
              <button onClick={() => load(q)}>Search</button>
            </div>
            <div className="resp-filter">
              <select value={filterField} onChange={(e) => { setFilterField(e.target.value); setFilterValue(""); }} aria-label="Filter by question">
                <option value="">Filter by question</option>
                {fields.filter((f) => f.type !== "file").map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
              {filterField && (choiceFilter ? (
                <select value={filterValue} onChange={(e) => setFilterValue(e.target.value)} aria-label="Answer">
                  <option value="">Any answer</option>
                  {choiceOptions.map((o) => <option key={o} value={o}>{filterF.type === "rating" ? `${o} of 5` : o}</option>)}
                </select>
              ) : (
                <input placeholder="contains..." value={filterValue} onChange={(e) => setFilterValue(e.target.value)} aria-label="Answer contains" />
              ))}
            </div>
            <div className="resp-actions">
              {canImport && <button className="secondary btn-icon" onClick={() => setImportOpen(true)}><Icon name="upload" size={16} />Import</button>}
              <button className="secondary btn-icon" disabled={exporting} onClick={exportCsv}><Icon name="csv" size={16} />{exporting ? "Exporting..." : "CSV"}</button>
              <button className="secondary btn-icon" disabled={exportingPdf} onClick={exportPdf}><Icon name="pdf" size={16} />{exportingPdf ? "Preparing..." : "PDF"}</button>
            </div>
          </div>
          <p className="resp-count">
            {filtering ? `${shown.length} of ${submissions.length} responses` : `${submissions.length} response${submissions.length === 1 ? "" : "s"}`}
            {filtering && <> <span className="filter-chip">{filterF?.label}: {filterValue}<button onClick={() => { setFilterValue(""); setFilterField(""); }} aria-label="Clear filter">x</button></span></>}
          </p>

          {error && <p className="error">{error}</p>}
          {loading ? (
            <p>Loading...</p>
          ) : submissions.length === 0 ? (
            q.trim() ? <p className="empty-hint">No responses match that search.</p> : <NoResponses form={form} closed={closed} />
          ) : (
            <div className="table-scroll">
              <table className="resp-table">
                <thead>
                  <tr>
                    <th>Submitted</th>
                    {hasSigning && <th>Signing</th>}
                    {fields.map((f) => <th key={f.id} title={f.label}><span className="th-text">{f.label}</span></th>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s._id} className={expanded === s._id ? "expanded" : ""} onClick={() => setExpanded(expanded === s._id ? null : s._id)} title={expanded === s._id ? "Click to collapse" : "Click to show full answers"}>
                      <td className="nowrap">{new Date(s.createdAt).toLocaleString()}{s.imported && <span className="imported-tag">Imported</span>}</td>
                      {hasSigning && <td onClick={(e) => e.stopPropagation()}><SigningCell form={form} s={s} canRemind={canImport} /></td>}
                      {fields.map((f) => <td key={f.id}><Cell field={f} value={s.answers?.[f.id]} expanded={expanded === s._id} /></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </>
      {importOpen && <ImportModal form={form} onClose={() => setImportOpen(false)} onImported={() => load()} />}
    </div>
  );
}

/** Who has signed this response, the signed PDF, and a nudge for whoever is next. */
function SigningCell({ form, s, canRemind }) {
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!s.signed) return <span className="form-meta">-</span>;
  const signers = s.signers || [];
  const next = s.signStatus === "pending" ? signers.find((x) => x.status === "pending") : null;
  async function run(fn) { setBusy(true); setMsg(null); try { await fn(); } catch (e) { setMsg(e.message); } finally { setBusy(false); } }
  const remind = () => run(async () => {
    const r = await api.signRemind(form._id, s._id);
    if (r.sent) { setMsg(`Emailed ${r.to}.`); return; }
    try { await navigator.clipboard.writeText(r.link); setMsg(`Email isn't set up. ${r.to}'s private link was copied: send it to them.`); } catch { setMsg(`Email isn't set up. Send ${r.to} this private link: ${r.link}`); }
  });
  return (
    <div className="signing-cell">
      <span className={`sign-state ${s.signStatus}`}>{{ completed: "Signed", pending: `${signers.filter((x) => x.status === "signed").length} of ${signers.length} signed`, declined: "Declined" }[s.signStatus]}</span>
      {signers.map((x) => <span key={x.id} className="form-meta" title={x.email}>{x.label}: {{ signed: x.name, declined: `declined${x.reason ? ` (${x.reason})` : ""}`, pending: "waiting" }[x.status]}</span>)}
      <span className="signing-actions">
        <button className="link-btn" disabled={busy} onClick={() => run(() => api.signedPdf(form._id, s._id, form.title))}>PDF</button>
        {next && canRemind && <button className="link-btn" disabled={busy} onClick={remind}>Remind {next.label}</button>}
      </span>
      {msg && <span className="form-meta" role="status">{msg}</span>}
    </div>
  );
}

/** Empty responses: what to do next, right here (copy the link, or open the form to send a test response). */
function NoResponses({ form, closed }) {
  const [copied, setCopied] = useState(false);
  const live = !!form.publishedAt;
  const url = api.shareUrl(form._id);
  return (
    <div className="empty-state compact">
      <h3>No responses yet</h3>
      {live && closed ? (
        <p>This form is closed, so nobody can answer it. Click "Closed" beside the form's name to reopen it.</p>
      ) : live ? (
        <>
          <p>Send the link to people, or open the form and send a test response yourself.</p>
          <div className="copy-row">
            <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Form link" />
            <button className="primary" onClick={() => { try { navigator.clipboard?.writeText(url); } catch { /* blocked */ } setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied" : "Copy link"}</button>
          </div>
          <a className="btn-link" href={url} target="_blank" rel="noreferrer">Open the form in a new tab</a>
        </>
      ) : (
        <p>Publish the form (top right) to get a link people can answer.</p>
      )}
    </div>
  );
}
