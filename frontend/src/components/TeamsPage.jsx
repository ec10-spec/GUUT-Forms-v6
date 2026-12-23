import React, { useEffect, useState } from "react";
import { api, getUser } from "../api.js";

/**
 * Teams: named groups of people. In a business, anyone can add colleagues. For individuals, a team can be friends,
 * a class or a club: add anyone who has a GUUT Forms account.
 * Share a form with a team from the form's Share menu, and everyone in it gets access.
 */
export default function TeamsPage({ user }) {
  const business = user?.company?.type === "business";
  const [teams, setTeams] = useState(null);
  const [name, setName] = useState("");
  const [open, setOpen] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function load() { try { setTeams(await api.teams()); setError(null); } catch (e) { setError(e.message); } }
  useEffect(() => { load(); }, []);

  async function create(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { const t = await api.teamCreate(name); setName(""); await load(); setOpen(t._id); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="admin-page teams-page">
      <span className="hero-eyebrow"><span className="dot" /> Sharing</span>
      <h1>Teams</h1>
      <p className="settings-hint">
        {business
          ? "A team is a named group in your company, like Marketing. Anyone can create one and add colleagues. "
          : "A team is a group of people, like a study group, a club or friends. Add anyone who has a GUUT Forms account. "}
        Share a form with a team from the form's Share menu and everyone in it gets access, now and as people join or leave.
        Mark members as <strong>Reviewers</strong> to check forms before they go out, and as <strong>Approvers</strong> to give the final sign-off.
      </p>
      <ReviewQueue />
      {error && <p className="error">{error}</p>}
      <form className="inline-form wrap" onSubmit={create}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={business ? "New team name (for example Marketing)" : "New team name (for example Study group)"} maxLength={60} required />
        <button className="primary" disabled={busy} type="submit">Create team</button>
      </form>
      {!teams ? <p className="empty-hint">Loading...</p> : teams.length === 0 ? (
        <p className="empty-hint">No teams yet. Create the first one above.</p>
      ) : (
        <div className="admin-cards">
          {teams.map((t) => (
            <TeamCard key={t._id} t={t} open={open === t._id} onToggle={() => setOpen(open === t._id ? null : t._id)} onChanged={load} />
          ))}
        </div>
      )}
    </div>
  );
}

function TeamCard({ t, open, onToggle, onChanged }) {
  const [d, setD] = useState(null);
  const [eligible, setEligible] = useState([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState(t.name);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const me = getUser()?._id;

  async function load() {
    try {
      const det = await api.team(t._id);
      setD(det);
      if (det.canManage) setEligible(await api.teamEligible(t._id));
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { if (open) load(); /* eslint-disable-next-line */ }, [open]);

  async function run(fn) {
    setBusy(true); setError(null);
    try { await fn(); await load(); onChanged(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="admin-card">
      <div className="admin-card-head" onClick={onToggle} style={{ cursor: "pointer" }}>
        <div>
          <strong>{t.name}</strong>
          <span className="admin-meta">{t.memberCount} member{t.memberCount === 1 ? "" : "s"}{t.reviewerCount ? ` · ${t.reviewerCount} reviewer${t.reviewerCount === 1 ? "" : "s"}` : ""}{t.approverCount ? ` · ${t.approverCount} approver${t.approverCount === 1 ? "" : "s"}` : ""}{t.requireApproval ? " · approval required" : ""}{t.createdBy ? ` · created by ${t.createdBy.name || t.createdBy.email}` : ""}{t.isApprover ? " · you're an approver" : t.isReviewer ? " · you're a reviewer" : t.isMember ? " · you're in this team" : ""}</span>
        </div>
        <span className="share-row-action">{open ? "Hide" : "Open"}</span>
      </div>
      {open && (
        <div className="team-body">
          {error && <p className="error">{error}</p>}
          {!d ? <p className="empty-hint">Loading...</p> : (
            <>
              {d.canManage && (
                <>
                  <form className="inline-form wrap" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.teamAddMember(t._id, email); setEmail(""); }); }}>
                    <input list={`elig-${t._id}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t.open ? "Their account email" : "Colleague's email"} required />
                    <datalist id={`elig-${t._id}`}>{eligible.map((u) => <option key={u._id} value={u.email}>{u.name}</option>)}</datalist>
                    <button className="primary" disabled={busy} type="submit">Add</button>
                  </form>
                  <form className="inline-form wrap" onSubmit={(e) => { e.preventDefault(); run(() => api.teamRename(t._id, name)); }}>
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label="Team name" />
                    <button className="secondary" disabled={busy || name.trim() === t.name} type="submit">Rename</button>
                    <button type="button" className="danger" disabled={busy} onClick={() => { if (confirm(`Delete the team "${t.name}"? Forms shared with it stop being shared with its members.`)) run(() => api.teamDelete(t._id)); }}>Delete team</button>
                  </form>
                </>
              )}
              {d.canManage && (
                <label className="checkbox-option team-approval" title={d.approverCount ? undefined : "Make someone an approver first"}>
                  <input type="checkbox" checked={d.requireApproval} disabled={busy || !d.approverCount} onChange={(e) => run(() => api.teamRequireApproval(t._id, e.target.checked))} />
                  <span>Approval required: forms shared with this team can only go live after an approver signs off.{d.approverCount ? "" : " Make someone an approver to turn this on."}</span>
                </label>
              )}
              {d.members.map((m) => (
                <div key={m._id} className="people-row">
                  <div><strong>{m.name || m.email}</strong><span>{m.email}</span></div>
                  {d.canManage ? (
                    <select className="role-select" value={m.role || "member"} disabled={busy} aria-label={`Role for ${m.name || m.email}`} onChange={(e) => run(() => api.teamSetRole(t._id, m._id, e.target.value))}>
                      <option value="member">Member</option>
                      <option value="reviewer">Reviewer</option>
                      <option value="approver">Approver</option>
                    </select>
                  ) : (m.role === "reviewer" || m.role === "approver") && <span className="access-badge subtle">{m.role === "approver" ? "Approver" : "Reviewer"}</span>}
                  {(d.canManage || m._id === me) && (
                    <button className="small" disabled={busy} onClick={() => run(() => api.teamRemoveMember(t._id, m._id))}>
                      {m._id === me && !d.canManage ? "Leave" : "Remove"}
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Forms waiting for my review (only shown to people who are a reviewer in some team). */
function ReviewQueue() {
  const [q, setQ] = useState(null);
  useEffect(() => { api.reviewsForMe().then(setQ).catch(() => setQ(null)); }, []);
  if (!q?.isReviewer) return null;
  return (
    <div className="review-queue">
      <h2 className="settings-subhead">Waiting for you</h2>
      {!q.forms.length ? <p className="empty-hint">Nothing to review right now.</p> : q.forms.map((f) => (
        <div key={f._id} className="people-row">
          <div><strong>{f.title}</strong><span>{f.team} · asked by {f.requestedBy?.name || f.requestedBy?.email || "a teammate"}{f.requestNote ? `: ${f.requestNote}` : ""}</span></div>
          <a className="secondary small btn-link" href={`#/edit/${f._id}`}>{f.step === "approval" ? "Approve" : "Review"}</a>
        </div>
      ))}
    </div>
  );
}
