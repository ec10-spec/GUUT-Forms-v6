import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import Icon from "./Icon.jsx";
import KpiPanel from "./KpiPanel.jsx";
import { ANALYSES, askGuutAi } from "../lib/guutAi.js";
import { PALETTES, paletteColor, textOn } from "../lib/chartColors.js";
import { relTime } from "../lib/relTime.js";

const PERIODS = [[0, "All time"], [7, "Last 7 days"], [14, "Last 2 weeks"], [28, "Last 4 weeks"], [90, "Last 90 days"], [365, "Last 12 months"]];
const TYPE_LABEL = { bars: "Bars", columns: "Columns", stacked: "100% stacked", pie: "Pie", line: "Line" };
// What each kind of question can be drawn as; the first is the default.
const TYPES = { select: ["bars", "columns", "stacked", "pie"], checkbox: ["bars", "columns", "pie"], rating: ["columns", "bars", "stacked", "pie"], number: ["columns", "bars"], date: ["columns", "line"], time: ["columns", "line"] };
const KIND = { select: "Single choice", checkbox: "Checkboxes", rating: "Rating 1 to 5", number: "Number", date: "Date", text: "Text", textarea: "Long text", email: "Email", file: "Files", signature: "Signature" };
const CHOICE = new Set(["select", "checkbox", "rating"]);
const GREY = "#A3A9B8";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-10-27" -> "Oct 27", "2026-10" -> "Oct 26" (dates are already in the viewer's zone). */
const shortDay = (unit) => (key) => { const [y, m, d] = String(key).split("-").map(Number); return unit === "month" || !d ? `${MONTHS[m - 1]} ${String(y).slice(2)}` : `${MONTHS[m - 1]} ${d}`; };
const stars = (n) => `${n} star${String(n) === "1" ? "" : "s"}`;
const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
const count = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

/** One card's data in one shape: { data: [{ key, label, count }], single } (single = one colour for the whole chart). */
function seriesOf(card, d) {
  if (card.id === "time") { const u = d.timeline?.unit || "day"; return { data: (d.timeline?.points || []).map((p) => ({ key: p.date, label: shortDay(u)(p.date), count: p.count })), single: true }; }
  const f = card.field;
  if (f.type === "rating") return { data: (f.distribution || []).map((x) => ({ key: x.label, label: stars(x.label), count: x.count })) };
  if (f.choices) return { data: f.choices.map((x) => ({ key: x.label, label: x.label, count: x.count, invalid: x.invalid })) };
  if (f.histogram) return { data: f.histogram.map((x) => ({ key: x.label, label: x.label, count: x.count })), single: true };
  if (f.series) return { data: f.series.map((x) => ({ key: x.label, label: shortDay(f.seriesUnit)(x.label), count: x.count })), single: true };
  return null;
}

// ---------------------------------------------------------------- charts
function Bars({ data, color }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return <div className="an-rows">{data.map((d, i) => <div key={d.key} className="an-row"><span>{d.label}</span><div className="an-track"><div className="an-fill" style={{ width: `${(d.count / max) * 100}%`, background: color(d, i) }} /></div><b>{d.count.toLocaleString()}</b></div>)}</div>;
}
function Columns({ data, color }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  // Many columns (a long timeline): label only some of them so the text never overlaps.
  const every = Math.ceil(data.length / 10), dense = data.length > 16;
  return (
    <div className={`an-cols ${dense ? "dense" : ""}`}>
      {data.map((d, i) => (
        <div key={d.key} className="an-col" title={`${d.label}: ${d.count}`}>
          <div className="an-space">{!dense && <span className="an-v">{d.count.toLocaleString()}</span>}<div className="an-b" style={{ height: `${(d.count / max) * (dense ? 100 : 86)}%`, background: color(d, i) }} /></div>
          <span className="an-l">{i % every === 0 ? d.label : "\u00a0"}</span>
        </div>
      ))}
    </div>
  );
}
function Stack({ data, color }) {
  const total = data.reduce((a, d) => a + d.count, 0);
  return (
    <div className="an-stack">
      {data.map((d, i) => { const c = color(d, i), p = pct(d.count, total); return d.count > 0 && <div key={d.key} style={{ width: `${(d.count / total) * 100}%`, background: c, color: textOn(c) }} title={`${d.label}: ${d.count} (${p}%)`}>{p >= 8 ? `${p}%` : ""}</div>; })}
    </div>
  );
}
function Legend({ data, color, detail }) {
  return <div className="an-legend">{data.map((d, i) => <span key={d.key}><i style={{ background: color(d, i) }} />{d.label}{detail ? ` ${detail(d)}` : ""}</span>)}</div>;
}
function Pie({ data, color }) {
  const total = data.reduce((a, d) => a + d.count, 0);
  let at = 0;
  const stops = data.filter((d) => d.count).map((d) => { const s = at; at += (d.count / total) * 100; return `${color(d, data.indexOf(d))} ${s}% ${at}%`; });
  return <div className="an-pie"><div className="an-disc" style={{ background: `conic-gradient(${stops.join(", ")})` }} /><Legend data={data} color={color} detail={(d) => `${d.count.toLocaleString()} (${pct(d.count, total)}%)`} /></div>;
}
function Line({ data, color, wide }) {
  const W = wide ? 1080 : 560, H = 190, p = 28, max = Math.max(1, ...data.map((d) => d.count)), c = color(data[0], 0);
  const x = (i) => (data.length === 1 ? W / 2 : p + (i * (W - p * 2)) / (data.length - 1));
  const pts = data.map((d, i) => [x(i), H - p - (d.count / max) * (H - p * 2.2)]);
  const every = Math.ceil(data.length / 9);
  return (
    <svg className="an-line" viewBox={`0 0 ${W} ${H + 4}`} aria-hidden="true">
      <polyline fill="none" stroke={c} strokeWidth="3" strokeLinejoin="round" points={pts.map((q) => q.join(",")).join(" ")} />
      {pts.map((q, i) => (
        <g key={data[i].key}>
          <circle cx={q[0]} cy={q[1]} r={data.length > 30 ? 2 : 4} fill={c}><title>{`${data[i].label}: ${data[i].count}`}</title></circle>
          {data.length <= 14 && <text x={q[0]} y={q[1] - 9} textAnchor="middle" className="v">{data[i].count}</text>}
          {i % every === 0 && <text x={q[0]} y={H - 4} textAnchor="middle" className="l">{data[i].label}</text>}
        </g>
      ))}
    </svg>
  );
}
/** One question across another: a 100% bar per group. */
function Split({ split, rating, color }) {
  const name = (l) => (rating ? stars(l) : l);
  const label = (l) => (split.byType === "rating" ? stars(l) : l);
  const keys = (split.groups[0]?.data || []).map((x) => ({ key: x.label, label: name(x.label), count: 0 }));
  return (
    <>
      <div className="an-rows">
        {split.groups.map((g) => {
          const data = g.data.map((x) => ({ key: x.label, label: name(x.label), count: x.count }));
          return <div key={g.label} className="an-row split"><span>{label(g.label)}</span>{data.some((x) => x.count) ? <Stack data={data} color={color} /> : <span className="an-none">No answers</span>}<b title="Responses in this group">{g.responses.toLocaleString()}</b></div>;
        })}
      </div>
      <Legend data={keys} color={color} />
    </>
  );
}
const CHARTS = { bars: Bars, columns: Columns, pie: Pie, line: Line, stacked: (p) => <><Stack {...p} /><Legend {...p} detail={(d) => `${pct(d.count, p.data.reduce((a, x) => a + x.count, 0))}%`} /></> };

const Facts = ({ items }) => <div className="mini-stats">{items.map(([k, v]) => <div key={k}><strong>{v ?? "-"}</strong><span>{k}</span></div>)}</div>;
const Chips = ({ items }) => <div className="chips">{items.map((w) => <span key={w.label} className="chip">{w.label} <b>{w.count}</b></span>)}</div>;
/** Questions that aren't drawn as a chart. */
function Plain({ f }) {
  if (f.nameLike) return <><Facts items={[["Answers", f.answered]]} /><p className="chart-note">Names and contact details aren't summarised.</p></>;
  if (f.topWords) return <><Facts items={[["Answers", f.answered], ["Avg length", `${f.avgLength} chars`]]} />{f.topWords.length > 0 ? <><p className="chart-note">Most used words</p><Chips items={f.topWords} /></> : <p className="chart-note">Not enough repeated words yet.</p>}</>;
  if (f.topDomains) return <><p className="chart-note">Top email domains</p><Chips items={f.topDomains} /></>;
  return <p className="chart-note">{f.type === "signature" ? `${f.answered.toLocaleString()} signed.` : `${count(f.answered, "file")} provided.`}</p>;
}

// ---------------------------------------------------------------- one card
function Card({ card, d, view, edit, canSplit, first, last, onChange, onMove }) {
  const [showColors, setShowColors] = useState(false);
  const isTime = card.id === "time", f = card.field;
  const s = seriesOf(card, d);
  const types = TYPES[isTime ? "time" : f.type] || [];
  const type = types.includes(card.type) ? card.type : types[0];
  const over = new Map((card.colors || []).map((c) => [c.label, c.color]));
  const color = (x, i) => (x.invalid ? GREY : s?.single ? over.get("*") || paletteColor(view.palette, 0) : over.get(x.key) || paletteColor(view.palette, i));
  const setColor = (key, value) => onChange({ colors: [...(card.colors || []).filter((c) => c.label !== key), { label: key, color: value }] });
  const some = s?.data.some((x) => x.count > 0);
  const Chart = CHARTS[type];
  const title = isTime ? "Responses over time" : f.label;
  const splitOn = !isTime && f.split;

  return (
    <section className={`an-card ${card.full ? "full" : ""} ${edit ? "edit" : ""}`} aria-label={title}>
      <div className="an-head">
        <div>
          <h3>{title}</h3>
          <div className="an-meta">{isTime ? `Per ${d.timeline?.unit || "day"}, ${d.timeZone?.replace(/_/g, " ")} time` : `${KIND[f.type] || f.type} · answered ${f.answered.toLocaleString()} of ${f.shown.toLocaleString()}${f.conditional ? " who were shown it" : ""}`}</div>
        </div>
        {edit && (
          <div className="an-tools flush">
            <button className="an-mini" disabled={first} onClick={() => onMove(-1)} aria-label={`Move ${title} earlier`}>↑</button>
            <button className="an-mini" disabled={last} onClick={() => onMove(1)} aria-label={`Move ${title} later`}>↓</button>
            <button className="an-mini an-width" onClick={() => onChange({ full: !card.full })}>{card.full ? "Half width" : "Full width"}</button>
          </div>
        )}
      </div>
      {s && (
        <div className="an-tools">
          {!splitOn && <div className="an-seg" role="group" aria-label={`Chart type for ${title}`}>{types.map((t) => <button key={t} className={type === t ? "on" : ""} aria-pressed={type === t} onClick={() => onChange({ type: t })}>{TYPE_LABEL[t]}</button>)}</div>}
          <button className="an-mini" aria-expanded={showColors} onClick={() => setShowColors((o) => !o)}>{showColors ? "Hide colors" : "Colors"}</button>
          {!isTime && CHOICE.has(f.type) && canSplit.length > 1 && (
            <select className={`an-split ${card.split ? "set" : ""}`} value={card.split || ""} aria-label={`Split ${title} by`} onChange={(e) => onChange({ split: e.target.value || null })}>
              <option value="">Split by...</option>
              {canSplit.filter((x) => x.id !== f.id).map((x) => <option key={x.id} value={x.id}>Split by: {x.label}</option>)}
            </select>
          )}
        </div>
      )}
      {s && showColors && (
        <div className="an-colors">
          {(s.single ? [{ key: "*", label: "Chart color" }] : s.data.filter((x) => !x.invalid)).map((x, i) => <label key={x.key}>{x.label}<input type="color" value={over.get(x.key) || paletteColor(view.palette, i)} onChange={(e) => setColor(x.key, e.target.value)} /></label>)}
          {over.size > 0 && <button className="link-btn" onClick={() => onChange({ colors: [] })}>Reset</button>}
        </div>
      )}
      {!isTime && !f.answered ? <p className="an-empty">{f.shown ? "No answers yet." : "Not shown to anyone yet."}</p>
        : !s ? <Plain f={f} />
        : !some ? <p className="an-empty">No answers to draw.</p>
        : splitOn ? <Split split={f.split} rating={f.type === "rating"} color={color} />
        : (
          <>
            <Chart data={s.data} color={color} wide={card.full} />
            {!isTime && f.average !== undefined && <p className="chart-note">Average {f.average ?? "-"} of 5</p>}
            {!isTime && f.histogram && <Facts items={[["Min", f.min], ["Median", f.median], ["Mean", f.mean], ["Max", f.max]]} />}
          </>
        )}
      {!isTime && f.invalid > 0 && <p className="chart-note warn">{f.invalid === 1 ? "1 stored value is invalid and left" : `${f.invalid} stored values are invalid and left`} out.</p>}
    </section>
  );
}

// ---------------------------------------------------------------- the screen
/** Saved cards first, in their order; questions added since come after them. */
function mergeCards(saved, fields) {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const known = (saved || []).filter((c) => c.id === "time" || byId.has(c.id));
  const have = new Set(known.map((c) => c.id));
  const fresh = [...fields.map((f) => f.id), "time"].filter((id) => !have.has(id)).map((id) => ({ id, type: null, full: id === "time", split: null, colors: [] }));
  return [...known, ...fresh].map((c) => ({ ...c, field: byId.get(c.id) || null }));
}

export default function AnalyticsView({ form }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [days, setDays] = useState(0);
  const [filters, setFilters] = useState({}); // { questionId: answer }
  const [added, setAdded] = useState([]); // filter questions the person added to the bar
  const [view, setView] = useState(null); // { palette, cards }
  const [edit, setEdit] = useState(false);
  const [saved, setSaved] = useState(null); // null | "saving" | "saved" | an error message
  const seq = useRef(0);
  const timer = useRef(null);
  const pending = useRef(null);

  const fields = useMemo(() => [...form.fields].sort((a, b) => a.order - b.order), [form.fields]);
  const filterable = fields.filter((f) => CHOICE.has(f.type));
  const splits = useMemo(() => Object.fromEntries((view?.cards || []).filter((c) => c.split).map((c) => [c.id, c.split])), [view]);
  const splitKey = JSON.stringify(splits);
  const filterKey = JSON.stringify(filters);

  async function load() {
    const n = ++seq.current;
    setLoading(true);
    try {
      let r = await api.analysisSummary(form._id, { days, filters, split: splits });
      // First load: the saved screen may split questions, which needs those counts too.
      const want = Object.fromEntries((r.view?.cards || []).filter((c) => c.split).map((c) => [c.id, c.split]));
      if (!view && Object.keys(want).length) r = await api.analysisSummary(form._id, { days, filters, split: want });
      if (n !== seq.current) return; // a newer choice is already loading
      setD(r); setError(null);
      if (!view) setView({ palette: r.view?.palette || "guut", cards: r.view?.cards || [] });
    } catch (e) { if (n === seq.current) setError(e.message); } finally { if (n === seq.current) setLoading(false); }
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [form._id, days, filterKey, splitKey]);

  // Save the screen shortly after the last change, and straight away when leaving it.
  const flush = useRef(() => {});
  flush.current = async () => {
    clearTimeout(timer.current);
    const v = pending.current;
    if (!v) return;
    pending.current = null;
    setSaved("saving");
    try { await api.saveAnalyticsView(form._id, v); setSaved("saved"); } catch (e) { setSaved(e.message); }
  };
  useEffect(() => () => { flush.current(); }, []);
  function change(next) {
    setView(next);
    if (!d?.canEdit) return;
    pending.current = { palette: next.palette, cards: next.cards.map(({ id, type, full, split, colors }) => ({ id, type, full, split, colors })) };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush.current(), 700);
  }

  if (error && !d) return <p className="error">{error}</p>;
  if (!d || !view) return <p className="empty-hint">Loading...</p>;
  if (!d.totalAll) return <div className="empty-state compact"><h3>No responses yet</h3><p>Charts and KPIs appear here as soon as people start answering.</p></div>;

  const cards = mergeCards(view.cards, d.fields);
  const setCards = (list) => change({ ...view, cards: list });
  const patch = (id, p) => setCards(cards.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const move = (i, by) => { const n = [...cards]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x); setCards(n); };
  const bar = [...new Set([...filterable.slice(0, 2).map((f) => f.id), ...added])].map((id) => filterable.find((f) => f.id === id)).filter(Boolean);
  const more = filterable.filter((f) => !bar.includes(f));
  const on = days > 0 || Object.values(filters).some(Boolean);
  const clear = () => { setDays(0); setFilters({}); setAdded([]); };
  const stats = [[d.total.toLocaleString(), "Responses shown"], d.avgRating !== null ? [d.avgRating, "Average rating"] : [d.fields.length, "Questions"], [`${d.avgAnswerRate}%`, "Avg. answer rate"], [d.lastAt ? relTime(d.lastAt) : "-", "Latest response"]];

  return (
    <div className={`an ${loading ? "busy" : ""}`} aria-busy={loading}>
      <h2 className="an-title">Analytics</h2>
      <p className="an-sub">Filter the answers, pick how each question is drawn, and arrange the page. {d.canEdit ? "Your choices are saved with the form." : "You have view access, so your choices are not saved."}</p>

      <div className="an-stats">{stats.map(([v, l]) => <div key={l} className="an-stat"><b>{v}</b><span>{l}</span></div>)}</div>

      <div className="an-bar">
        <label>Dates<select value={days} onChange={(e) => setDays(Number(e.target.value))}>{PERIODS.map(([n, l]) => <option key={n} value={n}>{l}</option>)}</select></label>
        {bar.map((f) => (
          <label key={f.id}><span title={f.label}>{f.label}</span>
            <select value={filters[f.id] || ""} onChange={(e) => setFilters({ ...filters, [f.id]: e.target.value })}>
              <option value="">{f.type === "rating" ? "All ratings" : "All answers"}</option>
              {(f.type === "rating" ? ["5", "4", "3", "2", "1"] : f.options).map((o) => <option key={o} value={o}>{f.type === "rating" ? stars(o) : o}</option>)}
            </select>
          </label>
        ))}
        {more.length > 0 && <label>More filters<select value="" onChange={(e) => setAdded([...added, e.target.value])}><option value="">Add a question...</option>{more.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>}
        <button className="an-pill" disabled={!on} onClick={clear}>Clear filters</button>
        <span className="an-showing" role="status">Showing {d.total.toLocaleString()} of {count(d.totalAll, "response")}</span>
        <span className="an-grow" />
        <div className="an-palettes" role="group" aria-label="Color palette"><span className="an-meta">Colors</span>{PALETTES.map((p) => <button key={p.id} className={view.palette === p.id ? "on" : ""} aria-pressed={view.palette === p.id} aria-label={`${p.name} palette`} title={p.name} onClick={() => change({ palette: p.id, cards: cards.map((c) => ({ ...c, colors: [] })) })}>{p.colors.slice(0, 4).map((c) => <i key={c} style={{ background: c }} />)}</button>)}</div>
        <button className={`an-pill ${edit ? "on" : ""}`} aria-pressed={edit} onClick={() => setEdit((o) => !o)}>{edit ? "Done arranging" : "Edit layout"}</button>
        {saved && <span className={saved === "saving" || saved === "saved" ? "an-showing" : "error"} aria-live="polite">{saved === "saving" ? "Saving..." : saved === "saved" ? "Saved" : saved}</span>}
      </div>
      {error && <p className="error">{error}</p>}

      <div className="ask-ai-bar">
        <span className="ask-ai-label"><Icon name="spark" /> Ask GUUT AI</span>
        {ANALYSES.map(([label, prompt]) => <button key={label} className="chip ask-chip" onClick={() => askGuutAi(prompt, { send: true })}>{label}</button>)}
        {on && <span className="an-meta">GUUT AI reads all responses, not only the filtered ones.</span>}
      </div>

      <KpiPanel form={form} days={days} filters={filters} />

      {!d.total ? <p className="an-empty">No responses match these filters. <button className="link-btn" onClick={clear}>Clear filters</button></p> : (
        <div className="an-grid">
          {cards.map((c, i) => <Card key={c.id} card={c} d={d} view={view} edit={edit} canSplit={filterable} first={i === 0} last={i === cards.length - 1} onChange={(p) => patch(c.id, p)} onMove={(by) => move(i, by)} />)}
        </div>
      )}
    </div>
  );
}
