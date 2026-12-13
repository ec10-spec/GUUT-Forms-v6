# Putting a GUUT form on another company's website

Owners find all of this under Share, "Embed on a website" (`EmbedModal.jsx`), with paste steps per site builder (any website, WordPress, Squarespace, Shopify, Webflow, Wix, Google Sites). "Preview on a sample site" opens `embed-preview.html`: a pretend company page with the form embedded, switchable between styles and desktop or phone, so owners can test without a website. There are two routes: embed code (the form stays hosted by GUUT) and the HTML file (one self-contained file the other site hosts itself).

## 1. Embed code (recommended)

One line, pasted where the form should appear. `embed.js` is served by the GUUT app (`frontend/public/embed.js`).

| Style | Code | Use it for |
|---|---|---|
| Inline | `<script src="https://APP/embed.js" data-guut-form="FORM_ID"></script>` | Contact, sign-up or survey pages. The frame grows to fit the form, so there is no inner scrollbar. |
| Pop-up button | `... data-mode="popup" data-button="Give feedback"></script>` | A button on the page; the form opens in an overlay over the page (Escape, the close button or a click outside closes it). |
| Floating button | `... data-mode="floating" data-button="Feedback"></script>` | A button fixed in the bottom-right corner, for site-wide feedback. |
| Own button | `<button data-guut-open="FORM_ID">Contact us</button>` plus embed.js once on the page, or `GuutForms.open("FORM_ID")` in code | When the site already has a button or link. |
| Iframe (fallback under Inline) | `<iframe src="https://APP/#/f/FORM_ID" width="100%" height="900" style="border:0"></iframe>` | Site builders that run custom code in their own box or strip scripts (Wix, Google Sites). Fixed height. |

Optional attributes: `data-color` (button colour), `data-height` (starting inline height), `data-close-after-submit="3"` (pop-up closes itself N seconds after a response). The host page receives `guut:submitted`, `guut:open` and `guut:close` events on `window` (detail: `formId`, never the answers), for its own analytics.

How it works:
- The script adds an iframe of `https://APP/?embed=1#/f/FORM_ID`. In embed mode the page drops its outer padding, the "Report a problem" link and the template bar, and posts its height and a submitted signal to the parent page with `postMessage`. embed.js accepts those messages only from the GUUT origin and only for frames it created.
- Edits to the form show up on the host site at once, unpublishing stops it, and responses land in GUUT (or the company's own database) with charts, AI insight, notifications and file uploads, exactly like the link.
- Framing is allowed for every page, but the app shows nothing except a public form inside a frame (`FRAMED` in `App.jsx`); sign-in and the workspace show an "Open in a new tab" link instead, so they cannot be clickjacked. On Vercel, static files carry no X-Frame-Options; on Render or a VM, `backend/app.js` removes helmet's X-Frame-Options for non-API paths.
- The host site needs no account, no server and no database. If the host site has a strict Content-Security-Policy, it must allow the GUUT app origin in `script-src` and `frame-src`.

## 2. HTML file, and storing responses without a database

The HTML file is the whole form in one file (`lib/standaloneExport.js`): upload it to any website, attach it to an email or open it offline. The owner chooses where its responses go:

| Option | Where answers are stored | Database needed | Good for | Limits |
|---|---|---|---|---|
| GUUT (default) | GUUT, as with the link | GUUT's | Everything | None |
| My Google Sheet or server | Each response is POSTed as JSON to an https address the owner gives | No | Teams that want answers in a Google Sheet, Zapier, Make, n8n, Formspree, or their own API | GUUT never sees the answers, so no charts, AI insight or notifications; file questions are left out |
| This device only | `localStorage` in the browser that opens the file; downloaded as CSV or JSON, or uploaded to GUUT later with one click | No | A kiosk or tablet at an event, offline collection | Only responses typed on that same browser; clearing browser data deletes them; file questions are left out |

Why there is no "write to a JSON or CSV file on the website" option: a web page cannot write files to the server that hosts it. A static website (HTML, CSS, JS) has no code running on the server, so answers from many visitors must be sent somewhere that runs code: GUUT, a Google Sheet (Apps Script), a form service or the company's own endpoint. The browser can only keep data for the one person using it (the "This device only" option).

Most efficient choice by need:
1. Want charts, AI and alerts: embed code (inline or pop-up). Nothing to host, nothing to store.
2. Answers must never touch GUUT and the company has no server: HTML file to a Google Sheet. Free, one row per response, CSV export from Sheets.
3. Collecting at an event without reliable internet: HTML file on this device, then "Upload to GUUT" or "Download CSV" afterwards.

### Google Sheet setup (about 3 minutes)

1. Create a Google Sheet, then Extensions, Apps Script.
2. Paste the script shown in the Share dialog (also `SHEETS_SCRIPT` in `EmbedModal.jsx`) and save.
3. Deploy, New deployment, type Web app. Execute as: Me. Who has access: Anyone. Copy the Web app URL.
4. In GUUT: Share, Embed on a website, HTML file, "My Google Sheet or server", paste the URL, download.

Each response becomes a row; a new question becomes a new column. Apps Script cannot answer CORS, so the file sends with `no-cors` and cannot confirm delivery; test once after setup.

### Payload sent to an endpoint

`POST` with `Content-Type: text/plain` (keeps it a simple CORS request, no preflight), body:

```json
{
  "formId": "665f...",
  "formTitle": "Coffee shop feedback",
  "submittedAt": "2026-12-01T18:04:50.481Z",
  "answers": { "How often do you visit?": "Weekly", "What else would you order?": ["Pastries"] },
  "answersById": { "a": "Weekly", "c": ["Pastries"] }
}
```

Your endpoint must answer CORS for the site the file is on (any 2xx counts as saved), except Google Apps Script, which is detected and sent without reading the reply. CSV downloads guard against spreadsheet formulas (cells starting with `=`, `+`, `-` or `@` get a leading apostrophe).
