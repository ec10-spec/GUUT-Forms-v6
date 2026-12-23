# GUUT Forms: project notes for Claude Code

MERN app: `backend/` (Express, Mongoose, ES modules) and `frontend/` (React, Vite). The Express app is `backend/app.js` (exports `app` and `init()`). Two ways to run it:
- Vercel (primary): `vercel.json`; static frontend from `frontend/dist`; all `/api/*` goes to one function `api/index.js` -> `backend/vercel.js`. No timers on Vercel: fire-and-forget work must go through `utils/background.js` (`waitUntil`), scheduled work through `/api/cron/tick` (`routes/cron.js`, needs `CRON_SECRET`). Request bodies are capped at 4.5 MB by Vercel (uploads 4 MB, imports 3 MB).
- Long-running server: `backend/server.js` (local, Render via `render.yaml`) serves the built frontend and runs the timers.

## Commands
- Run locally: `./run.sh` or `npm --prefix backend start` (no MONGO_URI means a throwaway in-memory DB)
- Tests: `cd backend && npm install && npm test` (set `TEST_MONGO_URI=mongodb://127.0.0.1:27017` to use an existing MongoDB). Results append to `backend/tests/results.json`; `npm run test:report` prints history. Run before every deploy. `npx vercel build` checks the Vercel build locally.
- `npm run test:unit` (backend): pure logic, no database. Vercel runs it before every build (`vercel.json`), so a failing check stops the deploy. The full suite runs on GitHub (`.github/workflows/test.yml`, or `docs/ci-test-workflow.yml` until it is moved there). Set `TEST_NOT_ATOMIC=1` when testing against FerretDB.
- Frontend build: `cd frontend && npm install && npm run build`

## Architecture
- Platform DB: accounts, companies, teams, FormIndex (directory and access), logs, token usage. Tenant DB (hosted `guut_hosted` or a company's own): Form and Submission.
- Roles: superadmin, admin, user. Company types: individual, business. Membership: active, pending, declined.
- Open teams: `Team.open` (individuals, any account by email); share entries carry `external`. Listing approval: `FormIndex.listing`. Importer: `backend/utils/importer.js`. AI key order: own key, then `PLATFORM_AI_KEY` while free credit lasts (`resolveAi`).
- Access: `backend/utils/access.js` (owner, admin, editor, viewer; collaborators and team shares; highest role wins).
- Email verification is off unless `REQUIRE_EMAIL_VERIFICATION=true`.
- Billing: `backend/utils/plans.js`, placeholder prices; `ENFORCE_BILLING` off by default.
- Answers: one validator, `backend/utils/answers.js` (copied to `frontend/src/lib/answers.js`; a test keeps them identical). Used by submissions, the importer and analytics. Conditional logic (`showIf: { fieldId, op: eq|in|lte|gte, values }`) lives there too.
- Files: respondents' uploads and header images are GridFS files in the tenant DB (`utils/uploads.js`, buckets `uploads` and `assets`), never inside documents. Saved AI chats: `AnalysisChat` in the tenant DB.
- Dates: group by the viewer's IANA zone (`utils/time.js`); the client sends `tz`.
- Sessions: JWTs carry `tokenVersion`; `User.setPasswordHash()` bumps it. Platform DB name: `PLATFORM_DB_NAME` (see `choosePlatformDbName`). AI cost: `utils/pricing.js`.
- GUUT AI: `routes/assistant.js` + `components/GuutAssistant.jsx`. Replies are JSON `{ reply, actions }`; actions are re-checked on the server (`cleanActions`, `cleanEditFields` keeps question ids). The builder reports its state with the `guut:builder-state` event and applies edits on `guut:assistant-apply`. History: `AssistantChat` (tenant DB), off when `settings.assistantSaveHistory` is false.
- Sign-in providers: `routes/oauth.js` (Google, Microsoft, Apple; OIDC code flow, state + cookie nonce, 2-minute ticket swapped at `/exchange`). `User.oauth.<provider>` holds the provider's id; `User.passwordSet` false = no password yet.
- Team review: `Team.members[].role` (member, reviewer, approver); `FormIndex.review` (none, requested, in_approval, approved, changes_requested; `final` + `contentHash` when an approver signed off); routes in `routes/sharing.js`. `Team.requireApproval` makes publishing and live edits wait for an approver (`utils/approval.js`).
- Open and close: `Form.closed`, `closeAt`, `maxResponses`, `closedMessage` (`utils/availability.js`, `PUT /forms/:id/availability`, `POST /forms/:id/unpublish`). UI: `AvailabilityMenu.jsx`.
- E-signature: question type `signature`; `Form.signers` sign in order through `#/sign?token=` (`utils/signing.js`, `routes/sign.js`, `utils/signedPdf.js`). The token is an HMAC over form, response, position and email; it never goes in a URL path (paths are logged). Signed responses keep `document`, `documentHash`, `signatures`, `signers`.
- Survey import: `utils/surveyImport.js` builds a form from a SurveyMonkey, Google Forms or Typeform export (`POST /forms/import-survey`). Different from `utils/importer.js`, which adds rows to an existing form.
- Analytics tab: `AnalyticsView.jsx` (own chart drawing, no chart library), `utils/analyticsView.js` (filters, split, saved screen in `Form.analytics`), `utils/kpis.js` (`Form.kpis`, undefined = suggested), colours in `lib/chartColors.js`.
- Deleting data: `utils/erase.js` (account, company). Anything new that stores personal data must be added there.
- Sign-up: one screen; `User.onboarded` false shows `WelcomeChoice.jsx` (alone, team, join).
- AI providers: `utils/aiProviders.js` (anthropic, openai, gemini, mistral); a new one needs `<id>KeyEncrypted` and `<id>Model` on `User.ai` and an entry in `SettingsPage.jsx`.
- Pricing: Freemium, Teams (`starter`), Servers (`scale`); `growth` retired. `POST /api/auth/upgrade` turns an individual workspace into a business.
- Public page: signed-out `#/` and `#/about` (any user) are `LandingPage.jsx` (About is a section of it, `focus="about"`); `#/who` and `#/plans` open it at those sections. The floating top bar is `PublicBar.jsx`. There is no AboutPage.
- Embedding: `frontend/public/embed.js` (inline, popup, floating, `data-guut-open`), embed mode `?embed=1` in `PublicFormPage` (height and submitted via postMessage). In a frame the app only shows public forms (`FRAMED`). HTML file delivery modes guut, endpoint, device (`standaloneExport.js`). UI: `EmbedModal.jsx`. Guide: `docs/EMBEDDING.md`.
- First run (v14): signed-out `#/` is `LandingPage.jsx`; `#/signin`, `#/signup`, `#/example` (sample form, `FormRenderer demo`). Funnel events: `utils/funnel.js`, `routes/funnel.js` (browser events allow-listed), summary in Platform admin.
- Builder (v14): one header action (Publish / Publish changes + Discard), drafts autosave, new forms are created once they have a question and keep the same builder when their address becomes `#/edit/<id>` (App.jsx `promoted`). Review is `ReviewBar.jsx` (exports the chip). `ShareSheet.jsx` after the first publish. Report a problem opens with `openReport()`; there is no floating button.
- Frontend: hash routing in `App.jsx`, sidebar in `components/Sidebar.jsx`, logo in `components/Logo.jsx` (CSS variables `--logo-ink`, `--logo-sub`, `--logo-dot`).

## Rules
- Portability: avoid `$pull`, `$dateToString`, `$max` and grouped `$sum:1` in Mongo queries; aggregate in JS.
- Never store form answers in notification emails (counts and links only).
- No emojis or em dashes in UI text or docs.
- Wrap new page areas in `ErrorBoundary` when they load data or are lazy-loaded.

## Deferred
Dynamic routing, submission status tracking, workflow automation, Stripe, two-factor sign-in. Real SMTP and real AI key paths are untested against live services (see SETUP.md go-live checklist).
