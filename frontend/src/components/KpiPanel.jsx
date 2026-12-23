import React, { useEffect, useState } from "react";
import { api } from "../api.js";

const METRICS = {
  responses: { label: "Number of responses", types: null },
  average: { label: "Average", types: ["rating", "number"] },
  csat: { label: "Satisfaction score (% who chose 4 or 5)", types: ["rating"] },
  nps: { label: "Net Promoter Score (0 to 10 question)", types: ["number", "select"] },
  share: { label: "Share choosing an answer", types: ["select", "checkbox"] },
  sum: { label: "Total", types: ["number"] },
};
const show = (v, unit) => (v === null || v === undefined ? "-" : `${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}${unit === "percent" ? "%" : ""}`);
const change = (c, unit) => `${c > 0 ? "+" : ""}${c.toLocaleString(undefined, { maximumFractionDigits: 2 })}${unit === "percent" ? " points" : ""}`;

function Trend({ values }) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v !== null);
  if (pts.length < 2) return <div className="kpi-trend" />;
  const ys = pts.map(([, v]) => v), min = Math.min(...ys), max = Math.max(...ys);
  const xy = pts.map(([i, v]) => [(i / (values.length - 1)) * 116 + 2, max === min ? 14 : 26 - ((v - min) / (max - min)) * 24]);
  return <svg className="kpi-trend" viewBox="0 0 120 28" aria-hidden="true"><polyline points={xy.map((p) => p.join(",")).join(" ")} /><circle cx={xy.at(-1)[0]} cy={xy.at(-1)[1]} r="2.5" /></svg>;
}

/** KPI cards above the charts, for the dates and filters chosen on the screen: value, change from the period before, target, and a comparison between groups. */
export default function KpiPanel({ form, days, filters }) {
  const [by, setBy] = useState("");
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);

  async function load() { try { setD(await api.kpis(form._id, days, by, filters)); setError(null); } catch (e) { setError(e.message); } }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [form._id, days, by, JSON.stringify(filters)]);

  if (error) return <p className="error">{error}</p>;
  if (!d) return <p className="empty-hint">Loading KPIs...</p>;
  return (
    <section className="kpis" aria-label="KPIs">
      <div className="kpi-head">
        <h3>KPIs</h3>
        {d.segments.length > 0 && (
          <select value={by} onChange={(e) => setBy(e.target.value)} aria-label="Compare groups">
            <option value="">Compare groups by...</option>
            {d.segments.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        )}
        {d.canEdit && <button className="secondary small" onClick={() => setEditing(true)}>Edit KPIs</button>}
      </div>
      <div className="kpi-grid">
        {d.kpis.map((k) => (
          <div key={k.id} className="kpi-card">
            <span className="kpi-label" title={k.question || undefined}>{k.label}</span>
            <strong className="kpi-value">{show(k.value, k.unit)}</strong>
            <Trend values={k.trend} />
            <span className="kpi-meta">
              {k.missing ? "Its question was removed." : k.change !== null ? <>{change(k.change, k.unit)} vs previous {days} days</> : days ? "No earlier period to compare" : `${k.n} answer${k.n === 1 ? "" : "s"}`}
            </span>
            {k.target !== null && <span className={`kpi-target ${k.met === null ? "" : k.met ? "met" : "missed"}`}>Target {show(k.target, k.unit)}{k.met === null ? "" : k.met ? ": met" : ": not met"}</span>}
          </div>
        ))}
      </div>
      {d.kpis.length === 0 && <p className="settings-hint">No KPIs yet. Choose Edit KPIs to add one.</p>}
      {d.segment && (
        <div className="table-scroll">
          <table className="kpi-table">
            <thead><tr><th>{d.segment.label}</th><th>Responses</th>{d.kpis.map((k) => k.metric !== "responses" && <th key={k.id}>{k.label}</th>)}</tr></thead>
            <tbody>{d.segment.groups.map((g) => <tr key={g.label}><td>{g.label}</td><td>{g.responses}</td>{d.kpis.map((k, i) => k.metric !== "responses" && <td key={k.id}>{show(g.values[i], k.unit)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      {editing && <KpiEditor form={form} current={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
    </section>
  );
}

function KpiEditor({ form, current, onClose, onSaved }) {
  const [list, setList] = useState(() => current.kpis.filter((k) => !k.missing).map(({ id, label, metric, fieldId, option, target }) => ({ id, label, metric, fieldId, option, target: target ?? "" })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const fields = [...form.fields].sort((a, b) => a.order - b.order);
  const usable = (m) => (METRICS[m].types ? fields.filter((f) => METRICS[m].types.includes(f.type)) : []);
  const set = (i, patch) => setList(list.map((k, n) => (n === i ? { ...k, ...patch } : k)));
  function setMetric(i, metric) { const f = usable(metric)[0]; set(i, { metric, fieldId: f?.id || null, option: metric === "share" ? f?.options?.[0] || null : null }); }

  async function save(kpis) {
    setBusy(true); setError(null);
    try { await api.saveKpis(form._id, kpis); onSaved(); } catch (e) { setError(e.message); setBusy(false); }
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-card wide" role="dialog" aria-modal="true" aria-label="Edit KPIs">
        <div className="modal-head"><h2>Edit KPIs</h2><button className="icon-btn" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="settings-hint">Choose the numbers that matter for this form. A target is met when the KPI is at or above it.</p>
        {list.map((k, i) => {
          const qs = usable(k.metric);
          const f = fields.find((x) => x.id === k.fieldId);
          return (
            <div key={k.id} className="kpi-edit">
              <label>Measure<select value={k.metric} onChange={(e) => setMetric(i, e.target.value)}>{Object.entries(METRICS).map(([id, m]) => <option key={id} value={id} disabled={!!m.types && !usable(id).length}>{m.label}</option>)}</select></label>
              {METRICS[k.metric].types && <label>Question<select value={k.fieldId || ""} onChange={(e) => { const q = fields.find((x) => x.id === e.target.value); set(i, { fieldId: q.id, option: k.metric === "share" ? q.options?.[0] || null : null }); }}>{qs.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}</select></label>}
              {k.metric === "share" && <label>Answer<select value={k.option || ""} onChange={(e) => set(i, { option: e.target.value })}>{(f?.options || []).map((o) => <option key={o}>{o}</option>)}</select></label>}
              <label>Name<input value={k.label} maxLength={80} placeholder="Automatic" onChange={(e) => set(i, { label: e.target.value })} /></label>
              <label className="kpi-t">Target<input type="number" step="any" value={k.target} placeholder="None" onChange={(e) => set(i, { target: e.target.value })} /></label>
              <button type="button" className="icon-btn" aria-label={`Remove ${k.label || "KPI"}`} onClick={() => setList(list.filter((_, n) => n !== i))}>×</button>
            </div>
          );
        })}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="api-key-actions">
          <button className="secondary" disabled={busy || list.length >= 12} onClick={() => setList([...list, { id: `k${Date.now().toString(36)}`, label: "", metric: "responses", fieldId: null, option: null, target: "" }])}>+ Add KPI</button>
          <button className="primary" disabled={busy} onClick={() => save(list)}>{busy ? "Saving..." : "Save"}</button>
          {current.custom && <button className="link-btn" disabled={busy} onClick={() => save(null)}>Use the suggested KPIs</button>}
        </div>
      </div>
    </div>
  );
}
