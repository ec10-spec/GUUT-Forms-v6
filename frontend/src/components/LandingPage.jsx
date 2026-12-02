import React, { useEffect, useState } from "react";
import FormRenderer from "./FormRenderer.jsx";
import Icon from "./Icon.jsx";
import { SAMPLE_FORM } from "../lib/sampleForm.js";
import { track } from "../lib/funnel.js";
import { api } from "../api.js";

export const PENDING_PROMPT_KEY = "guut_pending_prompt";
export const rememberPrompt = (text) => { try { text ? sessionStorage.setItem(PENDING_PROMPT_KEY, text) : sessionStorage.removeItem(PENDING_PROMPT_KEY); } catch { /* storage blocked */ } };

const OLD_WAYS = [
  ["Manual form builders", "Drag. Drop. Name. Repeat.", "Ten questions, ten fields, ten settings. The thinking is quick. The building is not."],
  ["Generic AI chat", "A list of questions. Nothing else.", "You get text to copy. You still need a form, a link and somewhere for the answers to go."],
  ["GUUT Forms", "One sentence in. A live form out.", "The AI drafts it, you decide what stays, and the responses turn into charts as they arrive."],
];

const STEPS = [
  ["Describe it", "Write what you need in a sentence. GUUT AI drafts the questions, choices and follow-up logic. Keep what you like, change the rest."],
  ["Publish it", "One click gives you a link. Share it, embed it on any website, or download the form as a single HTML file."],
  ["Understand it", "Responses turn into charts as they arrive. Ask GUUT AI what the answers mean and what to do next."],
];

const FEATURES = [
  ["Questions that adapt", "Show a follow-up only when it matters, for example asking what went wrong after a low rating."],
  ["Teams and reviewers", "Share a form with a whole team. Ask reviewers to approve it before it goes out."],
  ["Charts without setup", "Every question gets the right chart. Export to CSV or PDF any time."],
  ["Your data, your database", "Business accounts can keep forms and responses in their own MongoDB database."],
  ["Works on any website", "Respondents need no account. Embed the form inline or as a pop-up on any site, or share one HTML file."],
  ["Bring your own AI", "Connect your Claude or ChatGPT key. A typical form costs about 1 to 2 cents of AI."],
];

const PERSONAS = [
  ["calendar", "The Organizer", "Events, volunteers, sign-ups. You need names, dates and answers, and you need them by Friday.", "Registration for an event with 80 guests"],
  ["list", "The Operator", "Requests, intake, approvals. Your team asks the same things again and again. Give them a form that works.", "Office equipment request"],
  ["search", "The Researcher", "Surveys, studies and feedback. You want honest answers in a clean list, not a messy inbox.", "Feedback form for the end of a workshop"],
];

const PLANS = [
  ["Free", "For individuals", "All form building and sharing, up to 10 forms, and your own AI key."],
  ["Teams", "For groups", "Team admin and invites, company activity logs, and more forms shared by the team."],
  ["Servers", "On your own servers", "Your own install and your own database. GUUT has no access to your data."],
];

const PERSONA_ICONS = {
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  list: <><path d="M4 6h16M4 12h10M4 18h6" /><path d="m16 15 2 2 4-4" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 5 5" /></>,
};

/**
 * The one public page: product, About and a live sample form together (About used to be its own page).
 * focus="about" scrolls to the About section, which is where #/about lands.
 */
export default function LandingPage({ onStart, onExample, focus }) {
  const [prompt, setPrompt] = useState("");
  const [providers, setProviders] = useState([]);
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

  return (
    <div className="lp">
      <section className="lp-hero">
        <div>
          <p className="lp-eyebrow">Free for individuals</p>
          <h1>Describe a form. Publish it. <mark>Understand the answers.</mark></h1>
          <p className="lp-sub">Build a form in minutes, share one link, and get charts and plain-language insight from every response.</p>
          <form className="lp-try" onSubmit={start}>
            <label className="sr-only" htmlFor="landing-prompt">Describe the form you need</label>
            <input id="landing-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={500} placeholder="For example: a feedback form for my coffee shop" />
            <button className="primary" type="submit">Start free</button>
          </form>
          <p className="lp-fine">
            No credit card. Sign up with {providers.length ? `${providers.join(", ")} or email` : "your email"}.{" "}
            <button type="button" className="lp-textlink" onClick={onExample}>See an example form</button>
          </p>
        </div>
        <div className="lp-frame" aria-label="A sample form you can try">
          <div className="lp-frame-bar"><i /><i /><i /><em>Sample form: try it</em></div>
          <div className="lp-frame-body">
            <FormRenderer form={SAMPLE_FORM} demo hideBranding demoNote={<button className="primary" onClick={() => start()}>Make one like this, free</button>} />
          </div>
        </div>
      </section>

      <div className="lp-strip" aria-label="How it works in four words">
        <span>Describe it.</span><span>Review it.</span><span>Share it.</span><span>Read the answers.</span>
      </div>

      <section className="lp-section" id="lp-about" aria-labelledby="lp-about-h">
        <p className="lp-eyebrow">About GUUT Forms</p>
        <h2 id="lp-about-h" className="lp-narrow">You know what to ask. Getting it into a form takes the afternoon.</h2>
        <p className="lp-lead">GUUT Forms lets AI do the first draft so you spend your time on the questions, not the building. Nothing is generated blind and nothing goes live without your say.</p>
        <div className="lp-three">
          {OLD_WAYS.map(([k, t, b], i) => (
            <div key={k} className={`lp-card ${i === 2 ? "win" : ""}`}><p className="lp-k">{k}</p><h3>{t}</h3><p>{b}</p></div>
          ))}
        </div>
        <p className="lp-pull">A form is a few good questions. Do not spend an afternoon on the rest.</p>
      </section>

      <section className="lp-section lp-tight" id="lp-how" aria-labelledby="lp-how-h">
        <p className="lp-eyebrow">How it works</p>
        <h2 id="lp-how-h">From a sentence to a decision.</h2>
        <ol className="lp-steps">
          {STEPS.map(([title, body], i) => (
            <li key={title}><span className="lp-k">Step {i + 1}</span><h3>{title}</h3><p>{body}</p><StepVisual step={i} /></li>
          ))}
        </ol>
      </section>

      <section className="lp-section lp-tight lp-key" aria-labelledby="lp-key-h">
        <div>
          <p className="lp-eyebrow">The key</p>
          <h2 id="lp-key-h">You hold the key.</h2>
        </div>
        <div>
          <p>Many AI tools make you pay for a bundle you never asked for. GUUT Forms asks for your own AI key instead. Use Claude or ChatGPT, and pay your AI provider only for what you use.</p>
          <p>You choose the AI. You see the bill. The form builder just does the work.</p>
          <div className="lp-facts">
            <div><b>$0</b><span>to start, with up to 10 forms.</span></div>
            <div><b>1 to 2 cents</b><span>typical AI cost for one form.</span></div>
            <div><b>Your key</b><span>Claude or ChatGPT, your choice.</span></div>
          </div>
          <button type="button" className="lp-textlink lp-arrow" onClick={() => start()}>Start free &rarr;</button>
        </div>
      </section>

      <section className="lp-section lp-tight" aria-labelledby="lp-features-h">
        <p className="lp-eyebrow">What is inside</p>
        <h2 id="lp-features-h" className="lp-narrow">Everything a small team needs, nothing it does not.</h2>
        <div className="lp-three lp-six">
          {FEATURES.map(([t, b]) => <div key={t} className="lp-card"><h3>{t}</h3><p>{b}</p></div>)}
        </div>
      </section>

      <section className="lp-section lp-tight" aria-labelledby="lp-who-h">
        <p className="lp-eyebrow">Who it is for</p>
        <h2 id="lp-who-h" className="lp-narrow">Built for people who ask questions for a living.</h2>
        <div className="lp-three">
          {PERSONAS.map(([icon, t, b, eg]) => (
            <div key={t} className="lp-card lp-persona">
              <span className="lp-ic" aria-hidden="true"><svg viewBox="0 0 24 24">{PERSONA_ICONS[icon]}</svg></span>
              <h3>{t}</h3><p>{b}</p><p className="lp-eg">"{eg}"</p>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-section lp-tight" aria-labelledby="lp-plans-h">
        <p className="lp-eyebrow">Plans</p>
        <h2 id="lp-plans-h">Three ways in. One sign-up.</h2>
        <p className="lp-lead">Start free. Add your team when you are ready, from inside the app, with no new account.</p>
        <div className="lp-three">
          {PLANS.map(([k, t, b], i) => <div key={k} className={`lp-card ${i === 1 ? "win" : ""}`}><p className="lp-k">{k}</p><h3>{t}</h3><p>{b}</p></div>)}
        </div>
        <a className="lp-textlink lp-arrow" href="#/pricing">See pricing &rarr;</a>
      </section>

      <section className="lp-band">
        <h2>Your first form is <mark>two minutes away.</mark></h2>
        <p>Start free. Add your team when you are ready.</p>
        <div className="lp-actions">
          <button className="lp-btn-amber" onClick={() => start()}>Start free</button>
          <a className="lp-btn-ghost" href="#/pricing">See pricing</a>
        </div>
      </section>
    </div>
  );
}

/** Small product illustrations built from the app's own styles (no stock art). */
function StepVisual({ step }) {
  if (step === 0) {
    return (
      <div className="sv" aria-hidden="true">
        <div className="sv-input"><Icon name="spark" size={14} /> Feedback form for my coffee shop</div>
        <div className="sv-q">How often do you visit?</div>
        <div className="sv-q">How was your coffee today? <span className="sv-stars">★★★★★</span></div>
        <div className="sv-q sv-logic">If 3 or lower: What should we improve?</div>
      </div>
    );
  }
  if (step === 1) {
    return (
      <div className="sv" aria-hidden="true">
        <span className="sv-live">Live</span>
        <div className="sv-link">{window.location.host}/#/f/coffee-feedback<span>Copy</span></div>
        <div className="sv-row"><span>Embed on a site</span><span>Download HTML</span></div>
      </div>
    );
  }
  const bars = [["Most days", 46], ["Weekly", 32], ["First time", 22]];
  return (
    <div className="sv" aria-hidden="true">
      {bars.map(([l, v]) => <div key={l} className="sv-bar"><span>{l}</span><i style={{ width: `${v * 2}%` }} /><b>{v}%</b></div>)}
      <div className="sv-insight"><Icon name="spark" size={12} /> Regulars rate you 4.6. First-timers mention wait times: try a faster line at 8 am.</div>
    </div>
  );
}
