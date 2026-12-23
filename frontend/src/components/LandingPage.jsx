import React, { useEffect, useRef, useState } from "react";
import { track } from "../lib/funnel.js";
import { api } from "../api.js";

export const PENDING_PROMPT_KEY = "guut_pending_prompt";
export const rememberPrompt = (text) => { try { text ? sessionStorage.setItem(PENDING_PROMPT_KEY, text) : sessionStorage.removeItem(PENDING_PROMPT_KEY); } catch { /* storage blocked */ } };

const EXAMPLES = [
  ["Coffee feedback", "Feedback form for my coffee shop. Ask how often they visit, rate the coffee and what else they would order."],
  ["Volunteer sign-up", "Sign-up form for a weekend volunteer event. Ask for name, email, shift and dietary needs."],
  ["Workshop survey", "Feedback form for the end of a workshop. Ask what was useful, what was not and what to cover next."],
  ["Equipment request", "Office equipment request form. Ask who is requesting, what they need and how urgent it is."],
];

const NUMBERS = [["$0", "to start"], ["10", "free forms"], ["1 to 2¢", "typical AI cost per form"], ["2 min", "to your first form"]];

const STEPS = [
  ["Describe it", "Write what you need in a sentence. The AI drafts the questions, choices and follow-up logic. Keep what you like and change the rest."],
  ["Publish it", "One click gives you a link. Share it, embed it on any website, or download the form as a single HTML file. Respondents need no account."],
  ["Understand it", "Responses turn into charts as they arrive. Ask the AI what the answers mean and what to do next."],
];

const WHO = [
  ["Organizers", "Events, volunteers, sign-ups.", "You need names, dates and answers, and you need them by Friday. Describe the event and send the link.",
    "Registration for an event with 80 guests", ["Name, email and meal choice", "Charts of who is coming", "Export to CSV any time"]],
  ["Teams", "Requests, intake, approvals.", "Your team asks the same things again and again. Share one form with the whole team and ask reviewers to approve it before it goes out.",
    "Office equipment request", ["Shared with the whole team", "Reviewer approval before it goes out", "Answers in one clean list"]],
  ["Researchers", "Surveys and feedback.", "You want honest answers in a clean list, not a messy inbox. Show a follow-up only when it matters, like asking what went wrong after a low rating.",
    "Feedback form for the end of a workshop", ["Questions that adapt to the answer", "Charts for every question", "Plain-language notes on what it means"]],
];

const FEATURES = [
  ["Questions that adapt", "Show a follow-up only when it matters, for example asking what went wrong after a low rating."],
  ["Teams and reviewers", "Share a form with a whole team. Ask reviewers to approve it before it goes out."],
  ["Charts without setup", "Every question gets the right chart. Export to CSV or PDF any time."],
  ["Your data, your database", "Business accounts can keep forms and responses in their own MongoDB database."],
  ["Works anywhere", "Respondents need no account. The form works on phones and inside any website."],
  ["Share or embed", "Send one link, embed the form inline or as a pop-up on your site, or download it as a single HTML file."],
];

const PLANS = [
  ["Free", "For individuals", "All form building and sharing, up to 10 forms, and your own AI key."],
  ["Teams", "For groups", "Team admin and invites, company activity logs, and more forms shared by the team."],
  ["Servers", "On your own servers", "Your own install and your own database. GUUT has no access to your data."],
];

/**
 * The one public page. About is not a separate page any more: #/about opens this page at the
 * "How it works" section (focus="about"), which says what GUUT Forms is.
 */
export default function LandingPage({ onStart, onExample, focus }) {
  const [prompt, setPrompt] = useState("");
  const [who, setWho] = useState(0);
  const [providers, setProviders] = useState([]);
  const ideaRef = useRef(null);
  const tabRefs = useRef([]);

  useEffect(() => { api.oauthProviders().then((p) => setProviders(p.filter((x) => x.enabled).map((x) => x.label))).catch(() => {}); }, []);
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    track("landing_view", ref ? { ref } : undefined);
  }, []);
  useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => document.getElementById(`lp-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    return () => clearTimeout(t);
  }, [focus]);

  function start(e) {
    e?.preventDefault?.();
    rememberPrompt(prompt.trim());
    onStart();
  }
  function pickExample(text) {
    setPrompt(text);
    ideaRef.current?.focus();
  }
  function onIdeaKey(e) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) start(e);
  }
  // Arrow keys move between the Who tabs (WAI-ARIA tabs pattern).
  function onTabKey(e) {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (who + dir + WHO.length) % WHO.length;
    setWho(next);
    tabRefs.current[next]?.focus();
  }
  const signUpWith = providers.length ? `${providers.join(", ")} or email` : "your email";

  return (
    <div className="lo">
      <section className="lo-hero">
        <span className="lo-pill">Free for individuals</span>
        <h1>Turn your question into <mark>a form</mark></h1>
        <p className="lo-sub">Tell GUUT Forms what you need to know. It builds the form, you share one link, and the answers turn into charts.</p>
        <form className="lo-prompt" onSubmit={start}>
          <label htmlFor="landing-prompt" className="lo-mono">What do you want to ask?</label>
          <textarea id="landing-prompt" ref={ideaRef} rows={3} maxLength={500} value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={onIdeaKey}
            placeholder="For example: a feedback form for my coffee shop..." />
          <div className="lo-prompt-row">
            <span className="lo-hint">Plain words are enough.</span>
            <button className="lo-btn" type="submit">Create my form</button>
          </div>
        </form>
        <div className="lo-chips" aria-label="Try an example">
          {EXAMPLES.map(([label, text]) => <button key={label} type="button" className="lo-chip" onClick={() => pickExample(text)}>{label}</button>)}
        </div>
        <p className="lo-fine">
          No credit card. Sign up with {signUpWith}.{" "}
          <button type="button" className="lo-link" onClick={onExample}>See an example form</button>
        </p>
      </section>

      <div className="lo-nums">
        {NUMBERS.map(([n, l]) => <div key={l}><b>{n}</b><span>{l}</span></div>)}
      </div>

      <section className="lo-section" id="lp-about" aria-labelledby="lo-how-h">
        <div className="lo-head">
          <p className="lo-mono">How it works</p>
          <h2 id="lo-how-h">You say it. We build it.</h2>
          <p>GUUT Forms is an AI form builder. You describe the form in a sentence, review what the AI drafted, and share a link. Then you read the answers as charts and plain-language notes.</p>
        </div>
        <div className="lo-chatcard">
          <div className="lo-chat" aria-label="Example conversation">
            <span className="lo-tag r">You</span>
            <div className="lo-bubble you">Feedback form for my coffee shop.</div>
            <span className="lo-tag">GUUT AI</span>
            <div className="lo-bubble ai">Done. I added five questions, and a follow-up that only shows if the rating is 3 or lower. Want to change anything?</div>
            <span className="lo-tag r">You</span>
            <div className="lo-bubble you">Add a question about oat milk.</div>
            <span className="lo-tag">GUUT AI</span>
            <div className="lo-bubble ai">Added. Your form is ready to share.</div>
          </div>
          <div className="lo-form" aria-label="The form it built">
            <h3>Coffee shop feedback</h3>
            <div><span className="lo-label">How often do you visit?</span><div className="lo-inp"><span>Select...</span><span aria-hidden="true">&#9662;</span></div></div>
            <div><span className="lo-label">How was your coffee today?</span><div className="lo-stars" aria-hidden="true">&#9733;&#9733;&#9733;&#9733;&#9733;</div></div>
            <div className="lo-if">If 3 or lower: What should we improve?</div>
            <button type="button" className="lo-go" onClick={onExample}>Try the real form</button>
          </div>
        </div>
        <ol className="lo-steps">
          {STEPS.map(([t, b], i) => <li key={t}><span className="lo-num" aria-hidden="true">{i + 1}</span><h3>{t}</h3><p>{b}</p></li>)}
        </ol>
      </section>

      <section className="lo-section lo-tight" id="lp-who" aria-labelledby="lo-who-h">
        <div className="lo-head">
          <p className="lo-mono">Who it is for</p>
          <h2 id="lo-who-h">Whatever you need to ask, start here.</h2>
        </div>
        <div className="lo-tabs" role="tablist" aria-label="Who it is for">
          {WHO.map(([tab], i) => (
            <button key={tab} ref={(el) => { tabRefs.current[i] = el; }} id={`lo-t${i}`} className="lo-tab" role="tab" type="button"
              aria-selected={who === i} aria-controls={`lo-p${i}`} tabIndex={who === i ? 0 : -1} onClick={() => setWho(i)} onKeyDown={onTabKey}>{tab}</button>
          ))}
        </div>
        {WHO.map(([tab, h, b, q, items], i) => (
          <div key={tab} className="lo-panel" id={`lo-p${i}`} role="tabpanel" aria-labelledby={`lo-t${i}`} hidden={who !== i}>
            <div><h3>{h}</h3><p>{b}</p></div>
            <div className="lo-ex"><p className="lo-q">"{q}"</p><ul>{items.map((x) => <li key={x}>{x}</li>)}</ul></div>
          </div>
        ))}
      </section>

      <section className="lo-section lo-tight" aria-labelledby="lo-key-h">
        <div className="lo-key">
          <p className="lo-mono">Bring your own AI</p>
          <h2 id="lo-key-h">You hold the key.</h2>
          <p>Many AI tools make you pay for a bundle you never asked for. GUUT Forms asks for your own AI key instead. Use Claude, ChatGPT, Gemini or Mistral, and pay your AI provider only for what you use. You choose the AI. You see the bill.</p>
          <button type="button" className="lo-btn amber" onClick={() => start()}>Start free</button>
        </div>
      </section>

      <section className="lo-section lo-tight" aria-labelledby="lo-features-h">
        <div className="lo-head">
          <p className="lo-mono">What is inside</p>
          <h2 id="lo-features-h">Everything a small team needs. Nothing it does not.</h2>
        </div>
        <div className="lo-six">{FEATURES.map(([t, b]) => <div key={t}><h3>{t}</h3><p>{b}</p></div>)}</div>
      </section>

      <section className="lo-section lo-tight" id="lp-plans" aria-labelledby="lo-plans-h">
        <div className="lo-head">
          <p className="lo-mono">Plans</p>
          <h2 id="lo-plans-h">Start free. Grow when you are ready.</h2>
          <p>One sign-up. Upgrade from inside the app, with no new account.</p>
        </div>
        <div className="lo-plans">
          {PLANS.map(([k, t, b], i) => <div key={k} className={`lo-plan ${i === 1 ? "win" : ""}`}><span className="lo-mono">{k}</span><h3>{t}</h3><p>{b}</p></div>)}
        </div>
        <p className="lo-center"><a className="lo-link" href="#/pricing">See pricing &rarr;</a></p>
      </section>

      <section className="lo-close">
        <h2>Your first form can be live <mark>today.</mark></h2>
        <p>Start free. Add your team when you are ready.</p>
        <div className="lo-actions">
          <button type="button" className="lo-btn amber" onClick={() => start()}>Start free</button>
          <a className="lo-btn line" href="#/pricing">See pricing</a>
        </div>
      </section>
    </div>
  );
}
