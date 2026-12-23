import React, { useEffect, useRef, useState } from "react";

const W = 600, H = 160;

/**
 * Sign by drawing (mouse, finger or pen) or by typing your name. Reports { name, method, image, consent },
 * or "" while nothing has been entered. The server adds the time, IP address and browser.
 */
export default function SignaturePad({ id, value, onChange, describedBy, invalid }) {
  const v = value && typeof value === "object" ? value : { name: "", method: "drawn", image: "", consent: false };
  const canvas = useRef(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(!!v.image);
  const latest = useRef(v);
  latest.current = v;

  function emit(patch) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    onChange(!next.name.trim() && !next.image && !next.consent && next.method === "drawn" ? "" : next);
  }

  // Put the drawing back when the canvas appears again (switching between Draw and Type, or a re-render).
  useEffect(() => {
    if (v.method !== "drawn" || !canvas.current || !latest.current.image) return;
    const img = new Image();
    img.onload = () => canvas.current?.getContext("2d").drawImage(img, 0, 0);
    img.src = latest.current.image;
    setInked(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.method]);

  const at = (e) => { const r = canvas.current.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
  function down(e) {
    e.preventDefault();
    drawing.current = true;
    try { canvas.current.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
    const c = canvas.current.getContext("2d");
    c.lineWidth = 3; c.lineCap = "round"; c.lineJoin = "round"; c.strokeStyle = "#101828";
    const [x, y] = at(e);
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + 0.1, y); c.stroke();
    setInked(true);
  }
  function moveTo(e) {
    if (!drawing.current) return;
    const c = canvas.current.getContext("2d");
    const [x, y] = at(e);
    c.lineTo(x, y); c.stroke();
  }
  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    emit({ image: canvas.current.toDataURL("image/png") });
  }
  function clear() {
    canvas.current?.getContext("2d").clearRect(0, 0, W, H);
    setInked(false);
    emit({ image: "" });
  }

  return (
    <div className="sig" aria-describedby={describedBy}>
      <label className="sig-name">Full name
        <input id={id} value={v.name} maxLength={120} autoComplete="name" aria-invalid={invalid || undefined} onChange={(e) => emit({ name: e.target.value })} />
      </label>
      <div className="sig-tabs" role="group" aria-label="How to sign">
        <button type="button" className={v.method === "drawn" ? "active" : ""} aria-pressed={v.method === "drawn"} onClick={() => emit({ method: "drawn" })}>Draw</button>
        <button type="button" className={v.method === "typed" ? "active" : ""} aria-pressed={v.method === "typed"} onClick={() => emit({ method: "typed" })}>Type</button>
      </div>
      {v.method === "drawn" ? (
        <div className="sig-box">
          <canvas ref={canvas} width={W} height={H} role="img" aria-label="Signature drawing area. Choose Type if you can't draw." onPointerDown={down} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={up} />
          {!inked && <span className="sig-hint">Sign here</span>}
          {inked && <button type="button" className="link-btn sig-clear" onClick={clear}>Clear</button>}
        </div>
      ) : (
        <div className="sig-box typed"><span className="sig-typed">{v.name || "Your name"}</span></div>
      )}
      <label className="checkbox-option sig-consent">
        <input type="checkbox" checked={!!v.consent} onChange={(e) => emit({ consent: e.target.checked })} />
        <span>I agree that this is my electronic signature.</span>
      </label>
    </div>
  );
}

/** A stored signature, read-only. */
export function SignatureView({ value }) {
  if (!value?.name) return null;
  return value.method === "drawn" && value.image
    ? <span className="sig-view"><img src={value.image} alt={`Signature of ${value.name}`} /><span>{value.name}</span></span>
    : <span className="sig-view"><span className="sig-typed small">{value.name}</span></span>;
}
