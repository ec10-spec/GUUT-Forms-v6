# Setup

See `backend/.env.example` for every setting. Hosting: Vercel (`vercel.json`, below) or Render (`render.yaml`).
Local: `bash run.sh` (a dev platform-team login is printed on first start).

---

## Deploying on Vercel (free Hobby plan)

The same code runs on both hosts. On Vercel the frontend is served as static files and the API runs as one
serverless function (`api/index.js`, which loads `backend/vercel.js`). There is no server that sleeps, so no
cold wake-up like Render's free plan; the first request to a new instance takes a second or two.

### One-time setup
1. vercel.com, Add New > Project, import the GitHub repository. Leave Framework Preset as "Other"; build,
   install and output settings come from `vercel.json`, so leave those fields empty. Root Directory: the repo root.
2. Settings > Environment Variables (Production). Copy the values from Render, then add the Vercel ones:

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `MONGO_URI` | same Atlas link as on Render |
   | `PLATFORM_DB_NAME` | `guut_platform` (or `test` if the database move in v12 has not been done yet) |
   | `JWT_SECRET` | copy from Render, otherwise everyone is signed out |
   | `ENCRYPTION_KEY` | copy from Render. Required: linked company databases and saved AI keys are encrypted with it |
   | `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | same as Render |
   | `APP_URL` | the Vercel address, e.g. `https://guut-forms.vercel.app` (used in email links) |
   | `BREVO_API_KEY`, `MAIL_FROM` | same as Render |
   | `SIGNUPS_ENABLED`, `REQUIRE_EMAIL_VERIFICATION`, `FREE_AI_CREDIT_USD`, `PLATFORM_AI_KEY`, `ENFORCE_BILLING` | same as Render |
   | `CRON_SECRET` | new: any long random string |
   | `NODEJS_HELPERS` | `0` (recommended, see below) |

3. Settings > Functions: keep Fluid Compute on (the default). It allows the 120-second limit that AI replies need.
4. MongoDB Atlas > Network Access: keep `0.0.0.0/0`. Vercel has no fixed outbound IPs on the free plan.
5. Deploy. Check `https://<your-app>/api/health` returns `{"ok":true}`, then sign in.
6. When Vercel works, suspend the Render service (do not delete it until you are sure).

### What is different from Render
- **Uploads are capped at 4 MB per file** (was 10 MB). Vercel refuses any request larger than 4.5 MB. Existing
  questions set to 5 or 10 MB now accept up to 4 MB. Response imports (CSV/Excel) and AI attachments: 3 MB.
- **Notification digests ("every N hours").** There is no always-running timer. Due digests are sent whenever the
  app gets traffic (checked at most every 2 minutes) and by Vercel Cron once a day (the free plan allows daily
  only). For digests on time even when nobody is using the app, add a free external scheduler (e.g. cron-job.org)
  calling `https://<your-app>/api/cron/tick` every 15 minutes with header `Authorization: Bearer <CRON_SECRET>`.
  "Every response" and "every N responses" emails are sent straight away, as before.
- **Rate limits** are counted per function instance rather than for the whole app, so they are looser.
- `NODEJS_HELPERS=0` stops Vercel pre-reading request bodies. The app also copes when helpers are on
  (`adoptConsumedBody` in `backend/vercel.js`), so this is a safety setting, not a requirement.
- Render keeps working from the same code (`render.yaml`, `npm start`) if you need to switch back.

### Free plan terms
Vercel's Hobby plan is for personal, non-commercial use. Once GUUT Forms takes payments or is run as a business,
Vercel expects the Pro plan ($20 per user per month). Check Vercel's fair use terms before launch.


---

## v14 changes: first-run experience (UX audit fixes)

- **Landing page.** Signed-out visitors now see a product page at `#/` (live sample form, how it works, Start free).
  Sign in is at `#/signin`, sign up at `#/signup`, and the sample form at `#/example` (nothing is sent from it).
  A description typed on the landing page is carried through sign-up and drafted right after (when AI is ready).
- **Sign-up** starts as a free personal account with Google, Microsoft and Apple first; business accounts and
  "join my company" are links under the form. Provider logos: drop each provider's official artwork into
  `frontend/public/brand/google.svg`, `microsoft.svg`, `apple.svg` (missing files are skipped).
- **Forms home.** New accounts get one start screen (describe it, 6 templates, or blank). With forms, the list
  comes first; cards show response counts, "+N new", the last response time and a menu (Open, Copy link, Duplicate, Delete).
- **Builder.** Drafts save automatically (a new form is created once it has a question). One primary button in
  the header: Publish, or Publish changes plus Discard on a live form. After the first publish a sheet shows the
  link, an embed code and the HTML download. Review status is a chip beside Live/Draft. "+ Add question" replaces
  the row of type buttons. When the page is narrow (for example with GUUT AI open), questions are edited in place.
  The embed code works on Vercel; on Render, Express sends `X-Frame-Options: SAMEORIGIN`, so embedding needs a change there.
- **One AI assistant.** The old "AI assistant" tab under Responses is now part of GUUT AI (answer length, "Read sample
  answers", one-click analyses under Charts, old chats in GUUT AI's history). GUUT AI docks from 1024 px wide;
  below that it is a sheet that never opens by itself. Without a key there is only the launcher. Ctrl/Cmd+J toggles it.
  It can be stopped mid-answer, retried, and replies can be copied; proposals from older chats can't be applied blindly.
- **Report a problem** is no longer a floating button: it is in the sidebar, the GUUT AI menu and page footers.
- **Errors** in one part of a page no longer blank the app (error boundaries; crashes are logged as client errors).
- **Explore** cards show a form's first questions and offer "Fill it in" and "Use as template" (signed-out visitors
  sign up first, then the copy is made). Forms listed before v14 show their questions after their next save.
- **Funnel.** Platform admin, Funnel tab: landing views, sign-ups, first form, first publish, first response
  (7 and 30 days). Stored as `funnel` log entries, no form content.
- **Settings.** The AI model and "Longest form draft" (the old token limit) moved under AI, Advanced.

---

## v13 changes: GUUT AI, Google / Microsoft / Apple sign-in, team reviewers, privacy policy, new pricing

### GUUT AI (the assistant beside every page)
- Docked on the right and open by default on wide screens once the person has an AI key; the X closes it and the
  GUUT AI button brings it back. Without a key it shows "Add your AI key to activate GUUT AI".
- It knows the page and the open form: finds forms, drafts new ones (opens them in the builder), proposes edits to
  the open form (the person clicks Apply, then saves; Undo is offered), explains responses (aggregates only) and
  answers how-to questions. Question ids are kept on edits, so existing responses stay linked.
- Chat history: on by default, saved per person in their workspace database (`AssistantChat`). The assistant's
  options menu turns "Save chat history" off (nothing is stored), deletes single chats or all of them.
- Uses the same per-person key, daily token limit and usage tracking as the other AI features (`ai_assistant`).

### Sign in with Google, Microsoft and Apple
Each button appears only when its variables are set. Register this redirect URI with each provider:
`<APP_URL>/api/auth/oauth/<google|microsoft|apple>/callback` (set `OAUTH_REDIRECT_BASE` if the API is on a different address than `APP_URL`).

| Provider | Variables | Where to get them |
| --- | --- | --- |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud Console, APIs and Services, Credentials, OAuth client ID (Web application) |
| Microsoft | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, optional `MICROSOFT_TENANT` (default `common`) | Microsoft Entra admin center, App registrations; add the redirect URI under Web; create a client secret |
| Apple | `APPLE_CLIENT_ID` (Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (contents of the .p8 key; `\n` for line breaks is fine) | Apple Developer, Certificates, Identifiers and Profiles: a Services ID with Sign in with Apple, and a key with Sign in with Apple. Needs a paid Apple Developer account and an HTTPS domain |

- New people get an account of the type they picked (individual by default; business and "join my company" work too).
- An existing account is linked automatically when the provider has verified the same email. Otherwise the person
  signs in with their password once and uses Settings, Account, Sign-in methods, Connect.
- Accounts made this way have no password; they can set one in Settings, Account, or with Forgot password.
- The buttons are text only. Add each provider's official button artwork if you want it (their brand guidelines apply).

### Team reviewers
- On the Teams page a team manager sets each member to Member or Reviewer.
- In the builder an editor chooses Request review and picks a team the form is shared with that has reviewers.
  Reviewers get an email (title and link only), see the form under Teams, Waiting for your review, and approve or
  request changes with a note. Review never blocks publishing.

### Privacy policy and pricing
- `#/privacy` page, linked from the sign-up form, the sidebar and the footer of signed-out pages. It is a draft
  written to match what the app does; have it reviewed before launch, and update it when a new service handles data.
- Pricing follows the agreed format: Freemium ($0, up to 10 forms), Teams ($29 a month, up to 10 people), Servers
  (contact us). Plan ids are unchanged (`starter` = Teams, `scale` = Servers); the old $59 tier (`growth`) is
  hidden but still valid for anyone on it. "Up to 10 forms" is shown; set `INDIVIDUAL_MAX_FORMS=10` to enforce it.
- Individuals upgrade to Teams from the Pricing page without a new account: their workspace becomes a company,
  they become its admin, and forms, responses and shares stay where they are.

---

## v12 changes: QA round fixes

The full list, item by item, is in `CHANGES-QA-ROUND.md`. What changes for whoever runs the app:

- **New environment variables (all optional).** `PLATFORM_DB_NAME` (see below) and `AI_PRICES_JSON` (override per-model prices; `COST_PER_1K_TOKENS_USD` is no longer used).
- **Files are stored in the database.** Respondents' uploads and form header images are kept with GridFS in the same database as the form's responses (`uploads.*` and `assets.*` collections), and count toward storage.
- **Saved AI chats** live in a new `analysischats` collection next to the responses.
- **Sessions end when a password changes.** Everyone stays signed in after this deploy; from then on, changing or resetting a password signs out other devices.
- **Forgot password** works today; the email only goes out once SMTP is set (same as sign-up confirmation).

### Database: moving off `test` (do this once)
The Render `MONGO_URI` has no database name, so accounts ended up in a database called `test`. The app keeps using `test` until you move it, and logs a warning on start.
1. From your computer, in `backend/`: `MONGO_URI="<your Atlas link>" npm run migrate:platform-db -- --dry-run`, then the same without `--dry-run`. It copies the 7 platform collections into `guut_platform` and checks the counts. Nothing is deleted.
2. In Render, add `PLATFORM_DB_NAME=guut_platform` and redeploy. Sign in and check your forms and users.
3. After a few days, drop the `test` database in Atlas (Browse Collections, then the bin icon next to `test`).

### Database: backups (Atlas M0 has none)
- `MONGO_URI="..." npm run backup` writes gzipped exports of the platform and hosted databases to `backend/backups/<time>/` and keeps the newest 14. `npm run restore -- backups/<time>` restores into new `*_restore` databases, so nothing live is overwritten.
- Daily and automatic: copy `docs/backup-workflow.yml` to `.github/workflows/backup.yml` and add a repository secret `MONGO_URI` (the app-only user's link, see below). GitHub keeps each day's backup as a private artifact for 14 days.
- Moving to a paid Atlas tier (M10 and up) turns on Atlas's own continuous backups; keep the script as a second copy.

### Database: settings to change in Atlas (not code)
- Create an app-only database user: Database Access, Add New Database User, password auth, Built-in Role: none, Specific Privileges: `readWrite` on `guut_platform` and `readWrite` on `guut_hosted` (and on `test` until step 3 above). Put its link in Render's `MONGO_URI`. Keep `EkasChadha` for yourself and remove `atlasAdmin` from any user the app uses.
- Network Access: `0.0.0.0/0` has to stay while Render's free plan has no fixed outbound IPs. On a paid Render plan, replace it with Render's outbound IP ranges.
- Optional: run `npm run migrate:header-images` once to move header images that older forms embedded as base64 into the file store (the Coffee Shop test form is about 845 KB of that).

## v4 changes: accounts, sharing, notifications, analytics, AI chat

**Accounts.** See the v5 section below: anyone can sign up, and everyone uses one login page.

**Per-form sharing.** Owner or company admin: open a form, Share > Share with people. Access is by email and only for
people on the same team. Roles: Viewer (open form read-only, see responses and charts) and Editor (edit and publish).
Only the owner or a company admin can delete a form, change who has access, or list it publicly. Teammates can ask for
access from Home (Team forms), and the owner or any company admin approves.

**Email notifications (optional).** Set up email as in "Email: confirmation and password reset" below. With no
email settings, emails are simply off. Each person chooses in
Settings > Notifications: every response, one summary every N hours, or one email every N responses. Company admins are
also told when a form is created. Emails carry counts and a link only, never response content. The hours-based digest
uses an in-process timer, so the backend must stay running (not sleeping).

**Charts and AI assistant.** Form > Responses has three views: the table, Charts and analysis, and the AI assistant. The
assistant uses the signed-in user's own API key, sees aggregates only by default, and can optionally also see a sample of
recent answers (emails and files are never sent). Reply length is user-adjustable up to `MAX_TOKENS_PER_ANALYSIS`.
`DAILY_TOKEN_LIMIT` now defaults to 100000 because each chat message resends the data summary.

**Token tracking.** Users see their own usage under Settings > Usage, company admins see their team under Admin > AI
usage, and the platform team sees every user and company under Admin > AI usage.


---

## v5 changes: account types, single login, hosted storage, pricing

**One login page for everyone.** Platform team, company admins and members all sign in on the same form. What each
person sees is decided by their role on the server (the old "User login / Admin login" tabs are gone). The platform team
still signs in with `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD`.

**Anyone can create an account (Create account tab):**
- **Individual**: a personal workspace hosted by us. Free and unlimited for now. To start charging later, set
  `INDIVIDUAL_MAX_FORMS` and/or `INDIVIDUAL_MAX_RESPONSES_PER_MONTH` (empty = unlimited).
- **Business**: creates a company and makes the signer its admin, on the chosen plan (starts as "trial").
- **Join my company**: an employee enters their company's code (Admin > Team shows it, with a copy button, a switch to stop
  accepting requests, and "New code"). They wait on an approval screen until a company admin approves or declines.
  Declined or waiting people can switch to a personal individual account. There is deliberately no company search,
  so nobody can browse which companies use the platform.

**Storage.** Individuals, and businesses that haven't connected their own database, are stored in a separate hosted
database on your cluster (`HOSTED_DB_NAME`, default `guut_hosted`; or point `HOSTED_DB_URI` at its own cluster).
Accounts stay in the platform database (`MONGO_URI`). A business can connect its own MongoDB under Settings > Database; with
"move my existing forms" ticked, its data is copied over and removed from hosted storage once the copy is verified.

**Pricing and billing.** Tiers live in `backend/utils/plans.js` and are shown on the login page. The business prices and
seat limits there are PLACEHOLDERS: edit them. There is no payment processor yet: a business sees its plan and can request
a change, and the platform team sets plan and status (trial / active / overdue / canceled) per company in Admin > Companies.
Set `ENFORCE_BILLING=true` to block inactive businesses from creating forms and to enforce each plan's seat limit; it is
off by default.

Other new settings: `SIGNUPS_ENABLED` (set to `false` to close sign-ups), `SIGNUP_RATE_LIMIT` (per IP per hour, default 30).


---

## v6 changes: individual sharing, required email confirmation

**Individuals can share forms.** An individual opens Share > Share with people and types the email of another
individual account (they need a free account first). Roles are the same (Viewer, Editor). Business members and the platform
team cannot be added this way, and business forms still only share inside the company. The person removes themselves or
the owner removes them at any time.

**Email confirmation is required at sign-up.** After creating an account, people get a link by email (valid 24 hours,
single use) and can't sign in until they open it; the link signs them in. Employees joining a company: the company admin is
emailed about the request only after the employee confirms their address. An unconfirmed sign-up never reserves an email
(the real owner can sign up again), and unconfirmed accounts are deleted after 7 days. `REQUIRE_EMAIL_VERIFICATION=auto` (the default)
turns this on whenever email is set up and off when it is not; `true` always requires it (sign-up is refused without
email); `false` switches it off. Accounts created by an admin, and accounts that existed before this version, count as
confirmed.


---

## v7 changes: storage tracking and the free storage cap

Every form and response records its approximate stored size, and each company keeps a running total. The total is updated
on every write and can be re-measured from scratch (Admin > Companies > "Recalculate storage" for the platform team,
`POST /api/company/storage/recalculate` for a company admin). Older data without recorded sizes is measured automatically
the first time storage is looked at.

- **Individuals:** set `INDIVIDUAL_MAX_STORAGE_MB` (empty = unlimited, the default). Once full, saving a form that grows
  storage and creating forms are refused with "Storage is full"; respondents see a neutral "can't accept responses right
  now" message and never the owner's billing details. Shrinking (deleting, removing an image) is always allowed. The
  pricing card on the login page follows this setting.
- **Businesses:** each plan has a storage allowance in `backend/utils/plans.js` (placeholders), enforced only when
  `ENFORCE_BILLING=true`. A business that linked its OWN database is never capped (it is their storage), but usage is still shown.
- **Who sees what:** Settings > Usage shows storage for individuals and company admins (whole workspace) and for members
  (only the forms they own), with the largest forms. Admin > Billing shows it against the plan. The platform console shows each
  company's storage against its limit, which is the raw data for pricing benchmarks.
- The big storage consumer is a form's header image (stored inside the form). Responses are capped at 10,000 characters per answer.

## Go-live test checklist (email and AI have only been tested against stand-ins)

1. Set up email (see "Email: confirmation and password reset") and `APP_URL`. Create a test individual account with a real inbox: the confirmation email should arrive
   (check spam; set up SPF/DKIM for your sending domain), and the link should open the app signed in.
2. Settings > Notifications > "Send test email".
3. Publish a form, answer it in a private window, and confirm the notification arrives for each mode (every response,
   every N responses; for "every N hours" use a small number first).
4. Settings > AI: paste a real Claude or OpenAI key and run the connection test. On a form with about 10 responses, open
   Responses > AI assistant, run the quick analyses, then try the "share a sample of answers" option.
5. Settings > Usage: confirm tokens and storage move after the steps above.


---

## v8 changes: Teams, and a fix to the email-confirmation link

**Teams (business accounts).** A team is a named group inside one company (for example Marketing). Any member of the business can
create a team (Teams in the top bar) and add anyone from their own company by email. The creator and company admins manage
a team (add and remove people, rename, delete); everyone in the company can see which teams exist and who is in them; any member can
leave. To share a form with a team, open the form's Share menu > Share with people > Share with a team and choose Viewer or Editor. Access
follows the team: people added later get it straight away, people removed lose it straight away. If someone has access both personally and
through a team, the higher role wins. Only the owner or a company admin can share a form with a team, and deleting a form or changing
who has access stays with them. Deleting a team ends the access it gave. Moving a person to another company removes them from the old
company's teams. Teams don't exist for individual accounts.

**Fix: confirmation link.** In v6/v7 the link in the confirmation email opened the sign-in page instead of confirming the address, because the
app treated that page as login-only. It now works for someone who isn't signed in yet.


## v9 changes: automated tests with tracking

- `backend/tests/main.test.mjs`: 63 checks covering auth, company isolation, join approval, forms and responses, sharing roles, individual sharing, teams, the storage cap, usage endpoints, email confirmation (against a built-in SMTP capture) and platform admin. It boots the real server.
- Run it before each deploy: `cd backend && npm install && npm test`. Without `TEST_MONGO_URI` it downloads a throwaway MongoDB; with it (for example `mongodb://127.0.0.1:27017`) it uses that server and creates its own uniquely named databases.
- Tracking: every run appends to `backend/tests/results.json` (time, passed, failed, failing check names, commit). `npm run test:report` prints the history as a table.
- CI: `.github/workflows/test.yml` runs the suite and a frontend build on every push and pull request, and uploads the results file. To block bad deploys, keep Render's auto-deploy on "After CI checks pass" (Render service Settings, Build and Deploy).
- Not covered yet: real SMTP delivery and real AI keys (see the go-live checklist above).


## v10 changes: logo, navigation, design, exports

- Logo: the supplied artwork is in `frontend/public` (SVG lockups, favicon, PNGs) and as the `Logo` component. It is used in the sidebar, sign-in, verification and pending pages, About, public form footer, favicon and every email.
- Navigation: sidebar with New form, Forms, Teams, Explore, Admin, Settings, About; breadcrumbs inside a form; Ctrl or Cmd + K quick switcher for pages and forms; slide-over menu on phones.
- Responses: field filter (pick a field, type text), CSV and PDF export. PDF uses the `pdfkit` dependency (installed by `npm run build`).
- Design tab: controls beside a live preview of the actual form.
- Dark mode uses a light logo automatically.

## v11 changes: public site, sharing for everyone, join link, approvals, import, free AI credit

- **Signed-out layout.** A top bar (logo, About, Pricing, Explore, Sign in) replaces the sidebar. There is a Pricing page; prices are placeholders in `backend/utils/plans.js`.
- **Email confirmation** follows `REQUIRE_EMAIL_VERIFICATION` (now `auto`: on whenever email is set up). See "Email: confirmation and password reset".
- **Sharing and teams for everyone.** Any account can share a form with any other account by email. Individuals can create open teams (friends, a class, a club) and add anyone who has an account. Team members get an email when added. A person can opt in to emails about new responses on forms shared with them (Settings, Notifications).
- **Everything except database hosting is available to everyone.** Linking your own database and sending a downloaded HTML form's responses to your own server are for business accounts and the platform team only. Every account can download a form as an HTML file (see "Shareable HTML file" below).
- **Company join link.** A company admin copies the link under Admin (Invite people). People sign in or sign up through it and ask to join; an admin approves under Approvals. Someone whose personal account already has forms is asked to use another email.
- **Approvals tab** (company admins). People asking to join, and forms waiting to be listed in the public repository. In a business, a member's "List in public repository" waits for admin approval; an admin's own listing is approved immediately.
- **Import older responses.** Responses tab, Import. Upload CSV or Excel, check the column matching, run Check rows, then Import. Values are converted to each field's type; the original date column can be kept. Imported rows are marked.
- **AI.** Each person uses their own key; nothing is shared across an organisation. Without a key, an account can use free AI credit: set `PLATFORM_AI_KEY` (and optionally `PLATFORM_AI_PROVIDER`, `FREE_AI_CREDIT_USD` default 5; spend is estimated with per-model prices, see v12). With no `PLATFORM_AI_KEY` there is no credit. The AI assistant tab has an Answer length control (Brief, Standard, Detailed) instead of a token slider. Form generation retries once with more room if the model was cut off.
- **Templates and first-run guide.** Home has an All templates gallery (13 starters in five categories, defined in `frontend/src/lib/templates.js`), and people with no forms see a three-step guide.
- **Branding.** Public forms from business accounts do not show the "Made with GUUT Forms" footer; free accounts do.
- **Free AI credit is marketing only for now.** Pricing says "coming soon". Leave `PLATFORM_AI_KEY` unset and no credit is given; the mechanism is built and switches on when you set it.
- **Access reminder.** Nobody in a company can open, edit or republish a form unless it is theirs or shared with them. Anyone who can view a form can copy it into their own workspace; copying never changes the original.

---

## Replacing your existing Git repo with this version

1. Make sure everything in the old repo is pushed (or clone it somewhere as a backup).
2. Unzip GUUT-Forms-v11.zip somewhere else. It contains one folder, `GUUT-Forms-2-main`.
3. In a terminal, in your existing repo folder, create a branch: `git checkout -b v11`.
4. Remove the old files but keep history: `git rm -r -q .` then `git clean -fdx -e .git` (this deletes untracked files, including a local `.env`, so copy it out first if you have one).
5. Copy everything from the unzipped `GUUT-Forms-2-main` folder into the repo root, including hidden files (`.gitignore`, `.github`). In Finder or Explorer, enable hidden files. Or on Mac and Linux: `cp -a /path/to/GUUT-Forms-2-main/. .`
6. Check the result: `git status` should show changes, no `node_modules`, no `.env`.
7. Commit and push: `git add -A && git commit -m "v11: public site, sharing, approvals, import" && git push -u origin v11`.
8. Open a pull request on GitHub, wait for the "tests" check to pass, then merge into your main branch.
9. Render redeploys automatically from the main branch. Before the first deploy of v11, confirm these environment variables in Render: `MONGO_URI`, `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `APP_URL` (your Render URL). `JWT_SECRET` and `ENCRYPTION_KEY` must stay the same as today, otherwise saved AI keys and company database links stop decrypting.
10. After deploy: open `/api/health`, sign in as the superadmin, create a test individual account and confirm the email arrives with the logo.

### Updating the repo you already pushed (GUUT-Forms-v4 on GitHub)

1. Unzip GUUT-Forms-v11.zip somewhere outside your repo folder.
2. In your repo folder: `git rm -r -q .` then `git clean -fdx -e .git`, then copy the unzipped contents in: `cp -a /path/to/GUUT-Forms-2-main/. .`
3. `git add -A && git commit -m "v11" && git push` (to `main`). The test workflow is saved as `docs/ci-test-workflow.yml`; to activate it later, move it to `.github/workflows/test.yml` and push with a token that has the `workflow` scope.
4. In Render, Environment: set `REQUIRE_EMAIL_VERIFICATION` to `false`, optionally add `PLATFORM_AI_KEY`. Render redeploys on push.

## Shareable HTML file (every account)

- **Where.** Share menu, Download as HTML file (published forms only). Individuals, business members, admins and the platform team all get it.
- **What it is.** One self-contained `.html` file. Send it as an attachment, put it on Google Drive or Dropbox, upload it to any website, or open it from a computer. No GUUT sign-in is needed to fill it in.
- **Where responses go.** To this deployment's `/api/submissions/:id`, so they are stored like any other response: GUUT's hosted database (`guut_hosted`) for individuals and businesses on hosted storage, the company's own database for businesses that linked one. Notifications, storage caps, validation and file uploads work the same.
- **Stays current.** On open, the file loads the live form. Edits made after the download show up; an unpublished or deleted form shows "not accepting responses". Offline, it falls back to the copy inside the file.
- **Branding.** Free accounts show "Made with GUUT Forms"; business forms do not.
- **CORS.** The respondent endpoints (submit, upload, form, header image) accept any origin, including a file opened from disk, even when `CORS_ORIGIN` is set. The rest of the API still follows `CORS_ORIGIN`.
- **Own server (business and platform team).** "Send responses to a different server" writes another API base URL into the file. That backend must run this codebase.

## Email: confirmation and password reset

Sign-up confirmation, "Forgot password" and notifications all use the same email settings. With
`REQUIRE_EMAIL_VERIFICATION=auto`, confirmation switches on as soon as email works.

**Render's free plan blocks SMTP ports 25, 465 and 587** (since September 2025), so Gmail SMTP cannot be used there. Use
the Brevo API on the free plan. Gmail SMTP works on a paid Render plan or a VPS.

**Test setup with a Gmail account and Brevo (free, works on Render's free plan)**
1. Create a Gmail account for testing, e.g. guutforms.test@gmail.com.
2. Sign up at brevo.com (free plan, 300 emails a day). Senders, Domains & Dedicated IPs > Senders > Add a sender: enter
   the Gmail address and click the confirmation link Brevo sends to it.
3. Brevo: SMTP & API > API keys > Generate a new API key.
4. Render > Environment: `BREVO_API_KEY` = the key, `MAIL_FROM` = `GUUT Forms <guutforms.test@gmail.com>`,
   `APP_URL` = the live address (e.g. https://guut-forms-ovf6.onrender.com), `REQUIRE_EMAIL_VERIFICATION` = `auto`.
   Save; Render redeploys.
5. Test: sign up with a different real inbox. The confirmation email arrives (check spam), the link signs you in. Sign
   out, use "Forgot password?", follow the email, set a new password, sign in. Settings > Notifications >
   "Send test email" also works.

Emails sent from a @gmail.com address through another service may land in spam. Fine for testing; for launch, verify
your own domain in Brevo and change `MAIL_FROM` to it.

**Gmail SMTP instead (paid Render plan, VPS, or local)**
1. In the Gmail account: turn on 2-Step Verification, then Google Account > Security > App passwords > create one.
2. Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER` = the Gmail address, `SMTP_PASS` = the 16-character app
   password, `MAIL_FROM` = `GUUT Forms <the Gmail address>`. Leave `BREVO_API_KEY` empty.
3. Gmail allows about 500 emails a day from one account.

**Check from the command line:** `cd backend && npm run email:test -- you@example.com` prints which method is active and
sends one test email. If a host blocks SMTP, the error says so.

Accounts that already exist are not affected: only new sign-ups need to confirm.

---

## v15 changes: closing forms, e-signature, survey import, analytics, approvals, deletion

- **Close a form.** Click "Live" beside the form's name: stop or restart responses, set a closing date or a maximum, write the closed message, or take the form offline (back to a draft, responses kept).
- **E-signature.** Add a Signature question for the respondent. "Signers after submission" (Build tab) adds up to 5 people who sign in order by private email link. Responses shows who has signed, with each signature and the time. IP addresses and browsers are not recorded with signatures. Without email set up, "Remind" copies the private link instead. Have a lawyer confirm it fits your use before relying on it for contracts.
- **Import a survey.** Forms, Import survey: a SurveyMonkey, Google Forms or Typeform export becomes a form with its responses.
- **Analytics tab.** Filters (applied on the server), chart types, palettes and colors per answer, split by another question, layout editing, and KPIs with targets. Saved with the form.
- **Approvers.** On the Teams page give a member the Approver role. "Approval required" stops the team's forms going live without an approver's sign-off of that exact version.
- **One sign-up screen.** Everyone signs up the same way, then chooses: alone, set up a team, or join a company with its code.
- **AI providers.** Gemini and Mistral keys in Settings, AI. Optional: `DEFAULT_GEMINI_MODEL` (gemini-3.8-flash), `DEFAULT_MISTRAL_MODEL` (mistral-large-latest).
- **Deleting data.** Settings, Account deletes an account. Admin, Billing cancels the plan and deletes the whole company, member accounts included. The platform team can do the same under Admin, Companies. Permanent: only a database backup brings it back, and old backups still contain deleted data until you remove them.
- **Tests before deploy.** Vercel runs `npm run test:unit` before each build and stops if it fails. The full suite needs a database, so it runs on GitHub (`.github/workflows/test.yml`).
- Optional: `SUBMIT_RATE_LIMIT` (responses per minute per connection, default 30).
