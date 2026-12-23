import React, { useState } from "react";

const MAX = 5;
/** Under the questions in Build: people who sign, one after another, once a response is submitted. */
export default function SignersEditor({ signers, onChange, fields }) {
  const [open, setOpen] = useState(signers.length > 0);
  const emails = fields.filter((f) => f.type === "email");
  const set = (i, patch) => onChange(signers.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const add = () => { setOpen(true); onChange([...signers, { id: `s_${Date.now().toString(36)}`, label: "", source: "email", email: "", fieldId: null }]); };
  const move = (i, d) => { const n = [...signers]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); onChange(n); };

  if (!open && !signers.length) return <div className="signers-start"><button type="button" className="link-btn" onClick={add}>Add signers after submission</button><span className="field-help">For contracts and approvals: other people sign each response in turn.</span></div>;
  return (
    <section className="signers-editor" aria-label="Signers after submission">
      <h3>Signers after submission</h3>
      <p className="settings-hint small">When someone submits this form, each person below gets a private link by email, in this order, to read the response and sign it. To have the respondent sign too, add a Signature question above.</p>
      {signers.map((s, i) => (
        <div key={s.id} className="signer-row">
          <span className="signer-no" aria-hidden="true">{i + 1}</span>
          <input value={s.label} maxLength={80} placeholder="Name or role, for example Manager" aria-label={`Signer ${i + 1} name or role`} onChange={(e) => set(i, { label: e.target.value })} />
          <select value={s.source === "question" ? s.fieldId || "" : ""} aria-label={`Where signer ${i + 1}'s email comes from`} onChange={(e) => set(i, e.target.value ? { source: "question", fieldId: e.target.value, email: "" } : { source: "email", fieldId: null })}>
            <option value="">Always this address</option>
            {emails.map((f) => <option key={f.id} value={f.id}>From the answer to: {f.label}</option>)}
          </select>
          {s.source !== "question" && <input type="email" value={s.email} placeholder="name@company.com" aria-label={`Signer ${i + 1} email`} onChange={(e) => set(i, { email: e.target.value })} />}
          <span className="signer-tools">
            <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move signer ${i + 1} up`}>↑</button>
            <button type="button" className="icon-btn" disabled={i === signers.length - 1} onClick={() => move(i, 1)} aria-label={`Move signer ${i + 1} down`}>↓</button>
            <button type="button" className="icon-btn" onClick={() => onChange(signers.filter((_, k) => k !== i))} aria-label={`Remove signer ${i + 1}`}>×</button>
          </span>
        </div>
      ))}
      {signers.length < MAX && <button type="button" className="secondary small" onClick={add}>+ Add signer</button>}
    </section>
  );
}
