// Full backend regression suite. Run: npm test (from backend/)
import { check, suite, counts, startServer, testMongo, startSmtpSink, tokenFromMail, decodeQP, account, form } from "./helpers.mjs";
import fs from "fs";
import http from "http";

const stamp = Date.now().toString(36);
const mongo = await testMongo(`guut_test_${stamp}`);
const smtp = await startSmtpSink(2599);
const S = await startServer({ port: 4599, mongoUri: mongo.uri, dbSuffix: stamp, env: { INDIVIDUAL_MAX_STORAGE_MB: "0.01", CORS_ORIGIN: "https://app.example.test" } });
const V = await startServer({ port: 4598, mongoUri: mongo.uri + "v", dbSuffix: stamp + "v", env: {
  REQUIRE_EMAIL_VERIFICATION: "true", SMTP_HOST: "127.0.0.1", SMTP_PORT: "2599", SMTP_SECURE: "false", SMTP_FROM: "GUUT <no-reply@test.local>" } });
// Fake Brevo API: records each JSON body so tests can read the links out of emails.
const brevoMails = [];
const brevo = await new Promise((resolve) => {
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.headers["api-key"] !== "test-brevo-key") { res.writeHead(401); return res.end('{"message":"Key not found"}'); }
      try { brevoMails.push(JSON.parse(body)); } catch {}
      res.writeHead(201, { "Content-Type": "application/json" }); res.end('{"messageId":"<test@brevo>"}');
    });
  });
  srv.listen(2597, "127.0.0.1", () => resolve(srv));
});
const B = await startServer({ port: 4597, mongoUri: mongo.uri + "b", dbSuffix: stamp + "b", env: {
  REQUIRE_EMAIL_VERIFICATION: "", BREVO_API_KEY: "test-brevo-key", BREVO_API_URL: "http://127.0.0.1:2597/v3/smtp/email",
  MAIL_FROM: "GUUT Forms <guutforms.test@gmail.com>" } });
const { api } = S;
const pw = "Passw0rd!x";

try {
  suite("health and auth basics");
  check("health ok", (await api("GET", "/health")).status === 200);
  check("plans public", Array.isArray((await api("GET", "/plans")).body?.business));
  check("bad signup type rejected", (await api("POST", "/auth/signup", { type: "x", email: "a@b.co", password: pw })).status === 400);
  check("short password rejected", (await api("POST", "/auth/signup", { type: "individual", email: "a@b.co", password: "123" })).status === 400);
  const root = await api("POST", "/auth/login", { email: "root@test.local", password: "RootPass123" });
  check("superadmin can log in", root.status === 200 && root.body.user.role === "superadmin");
  check("wrong password 401", (await api("POST", "/auth/login", { email: "root@test.local", password: "nope" })).status === 401);
  check("me requires auth", (await api("GET", "/auth/me")).status === 401);

  suite("accounts and company isolation");
  const adminA = await account(api, { type: "business", email: "admin@a.co", password: pw, name: "Ann", companyName: "Alpha Co" });
  const adminB = await account(api, { type: "business", email: "admin@b.co", password: pw, name: "Bob", companyName: "Beta Co" });
  check("business signup returns token", !!adminA.token && adminA.body.user.role === "admin");
  check("duplicate email 409", (await api("POST", "/auth/signup", { type: "individual", email: "admin@a.co", password: pw })).status === 409);
  const ind = await account(api, { type: "individual", email: "ind1@x.co", password: pw, name: "Ina" });
  const ind2 = await account(api, { type: "individual", email: "ind2@x.co", password: pw, name: "Ivo" });
  check("individual signup", ind.body?.user?.company?.type === "individual");
  const join = await api("GET", "/company/join", undefined, adminA.token);
  const code = join.body?.code;
  check("admin has join code", !!code, join.body);
  const emp = await account(api, { type: "employee", email: "emp@a.co", password: pw, name: "Eve", joinCode: code });
  check("employee starts pending", emp.body?.user?.membership?.status === "pending");
  check("bad join code 404", (await api("POST", "/auth/signup", { type: "employee", email: "e2@a.co", password: pw, joinCode: "ZZZZZZ" })).status === 404);
  check("pending cannot create forms", (await api("POST", "/forms", form(), emp.token)).status >= 400);
  const reqs = await api("GET", "/company/join", undefined, adminA.token);
  const pend = (reqs.body?.requests || [])[0];
  check("admin sees join request", !!pend, reqs.body);
  const ap = await api("POST", `/company/join/requests/${pend?._id}/approve`, {}, adminA.token);
  check("admin approves employee", ap.status === 200, ap.body);
  const empLogin = await api("POST", "/auth/login", { email: "emp@a.co", password: pw });
  check("employee active after approval", empLogin.body?.user?.membership?.status === "active" && empLogin.body.user.companyId === adminA.body.user.companyId, empLogin.body);
  emp.token = empLogin.body.token; emp.id = empLogin.body.user._id;
  check("non-admin cannot reach company admin routes", (await api("GET", "/company/users", undefined, emp.token)).status === 403);
  check("non-platform cannot create companies via admin", (await api("GET", "/admin/companies", undefined, adminA.token)).status === 403);

  suite("forms and submissions");
  const f = await api("POST", "/forms", form("Alpha form"), emp.token);
  check("employee creates form", f.status === 201, f.body);
  const fid = f.body?._id;
  check("unpublished form rejects responses", (await api("POST", `/submissions/${fid}`, { answers: { f1: "x" } })).status === 403);
  check("publish", (await api("POST", `/forms/${fid}/publish`, {}, emp.token)).status < 300);
  check("public submit ok", (await api("POST", `/submissions/${fid}`, { answers: { f1: "Zed", f2: "A" } })).status === 201);
  check("required field enforced", (await api("POST", `/submissions/${fid}`, { answers: { f2: "A" } })).status === 400);
  const subs = await api("GET", `/submissions/${fid}`, undefined, emp.token);
  check("owner lists responses", subs.status === 200 && JSON.stringify(subs.body).includes("Zed"));
  const draft = await api("POST", "/forms", form("Private draft"), emp.token);
  check("other company cannot see unpublished form", (await api("GET", `/forms/${draft.body._id}`, undefined, adminB.token)).status >= 400);
  const pdf = await fetch(`${S.base}/api/submissions/${fid}/export.pdf`, { headers: { Authorization: `Bearer ${emp.token}` } });
  const pdfBuf = Buffer.from(await pdf.arrayBuffer());
  check("owner exports responses as PDF", pdf.status === 200 && pdf.headers.get("content-type") === "application/pdf" && pdfBuf.slice(0, 4).toString() === "%PDF", pdf.status);
  const pdf2 = await fetch(`${S.base}/api/submissions/${fid}/export.pdf`, { headers: { Authorization: `Bearer ${adminB.token}` } });
  check("other company cannot export PDF", pdf2.status >= 400);
  const csv = await fetch(`${S.base}/api/submissions/${fid}/export.csv`, { headers: { Authorization: `Bearer ${emp.token}` } });
  check("owner exports CSV", csv.status === 200 && (await csv.text()).includes("Zed"));
  check("other company cannot list responses", (await api("GET", `/submissions/${fid}`, undefined, adminB.token)).status >= 400);
  check("other company cannot delete form", (await api("DELETE", `/forms/${fid}`, undefined, adminB.token)).status >= 400);
  check("individual cannot read business responses", (await api("GET", `/submissions/${fid}`, undefined, ind.token)).status >= 400);

  suite("sharing and permissions");
  const colleague = await api("POST", "/company/users", { email: "col@a.co", name: "Cole", password: pw, role: "user" }, adminA.token);
  check("admin creates a user", colleague.status === 201, colleague.body);
  const colLogin = await api("POST", "/auth/login", { email: "col@a.co", password: pw });
  const col = { token: colLogin.body?.token };
  check("stranger has no access to form", (await api("PUT", `/forms/${fid}`, { title: "hack" }, col.token)).status >= 400);
  check("share with same-company viewer", (await api("POST", `/sharing/forms/${fid}/collaborators`, { email: "col@a.co", role: "viewer" }, emp.token)).status === 201);
  check("viewer cannot edit", (await api("PUT", `/forms/${fid}`, { title: "hack" }, col.token)).status >= 400);
  check("upgrade to editor", (await api("POST", `/sharing/forms/${fid}/collaborators`, { email: "col@a.co", role: "editor" }, emp.token)).status === 201);
  check("editor can edit", (await api("PUT", `/forms/${fid}`, { title: "Renamed" }, col.token)).status === 200);
  check("editor cannot delete", (await api("DELETE", `/forms/${fid}`, undefined, col.token)).status >= 400);
  check("cannot share to other company email", (await api("POST", `/sharing/forms/${fid}/collaborators`, { email: "admin@b.co", role: "viewer" }, emp.token)).status === 404);
  const indForm = await api("POST", "/forms", form("Mine"), ind.token);
  check("individual creates form", indForm.status === 201);
  check("individual shares with another individual", (await api("POST", `/sharing/forms/${indForm.body._id}/collaborators`, { email: "ind2@x.co", role: "viewer" }, ind.token)).status === 201);
  check("individual can share with any account", (await api("POST", `/sharing/forms/${indForm.body._id}/collaborators`, { email: "col@a.co", role: "viewer" }, ind.token)).status === 201);
  check("shared individual sees the form", JSON.stringify((await api("GET", "/forms", undefined, ind2.token)).body).includes("Mine"));

  suite("teams");
  const t = await api("POST", "/teams", { name: "Sales" }, emp.token);
  check("any member creates a team", t.status === 201, t.body);
  check("duplicate team name rejected", (await api("POST", "/teams", { name: "sales" }, col.token)).status >= 400);
  check("individual can create an open team", (await api("POST", "/teams", { name: "Friends" }, ind.token)).status === 201);
  check("add member from own company", (await api("POST", `/teams/${t.body._id}/members`, { email: "col@a.co" }, emp.token)).status === 201);
  check("cannot add other company member", (await api("POST", `/teams/${t.body._id}/members`, { email: "admin@b.co" }, emp.token)).status === 404);
  check("non-manager cannot add members", (await api("POST", `/teams/${t.body._id}/members`, { email: "emp@a.co" }, col.token)).status >= 400);
  const f2 = await api("POST", "/forms", form("Team form"), emp.token);
  check("share form with team", (await api("POST", `/sharing/forms/${f2.body._id}/teams`, { teamId: t.body._id, role: "viewer" }, emp.token)).status === 201);
  check("team member sees form", JSON.stringify((await api("GET", "/forms", undefined, col.token)).body).includes("Team form"));
  check("other company cannot see team", (await api("GET", "/teams", undefined, adminB.token)).body?.length === 0);

  suite("storage cap and usage");
  let cap = null;
  for (let i = 0; i < 40 && !cap; i++) {
    const r = await api("POST", "/forms", { title: "Big " + i, description: "x".repeat(900), fields: form().fields }, ind.token);
    if (r.status === 402) cap = r;
  }
  check("individual storage cap enforced (402 STORAGE_LIMIT)", cap?.body?.code === "STORAGE_LIMIT", cap?.body);
  const st = await api("GET", "/usage/storage", undefined, ind.token);
  check("storage usage endpoint", st.status === 200, st.body);
  check("token usage endpoint", (await api("GET", "/usage/me", undefined, emp.token)).status === 200);
  check("team usage admin only", (await api("GET", "/usage/team", undefined, emp.token)).status === 403);
  check("admin sees team usage", (await api("GET", "/usage/team", undefined, adminA.token)).status === 200);

  suite("email verification");
  const v = V.api;
  const before = smtp.mails.length;
  const su = await v("POST", "/auth/signup", { type: "individual", email: "newbie@x.co", password: pw, name: "New" });
  check("signup needs verification", su.status === 201 && su.body.needsVerification === true, su.body);
  check("unverified cannot log in", (await v("POST", "/auth/login", { email: "newbie@x.co", password: pw })).body?.code === "EMAIL_NOT_VERIFIED");
  await new Promise((r) => setTimeout(r, 800));
  const mail = smtp.mails.slice(before).find((m) => m.to.join().includes("newbie@x.co"));
  const tok = mail && tokenFromMail(mail);
  check("verification email sent with link", !!tok);
  check("bad token rejected", (await v("POST", "/auth/verify", { token: "x".repeat(40) })).status === 400);
  const ok = await v("POST", "/auth/verify", { token: tok });
  check("valid token verifies and signs in", ok.status === 200 && !!ok.body.token, ok.body);
  check("token is single use", (await v("POST", "/auth/verify", { token: tok })).status === 400);
  check("verified user can log in", (await v("POST", "/auth/login", { email: "newbie@x.co", password: pw })).status === 200);

  suite("email via Brevo API (auto verification, sign-in, password reset)");
  const b = B.api;
  const mailTo = (addr) => brevoMails.filter((m) => m.to?.[0]?.email === addr);
  const wait = () => new Promise((r) => setTimeout(r, 600));
  const bsu = await b("POST", "/auth/signup", { type: "individual", email: "gmailtest@x.co", password: pw, name: "Gia" });
  check("auto mode: email configured, so sign-up needs confirmation", bsu.status === 201 && bsu.body?.needsVerification === true, bsu.body);
  await wait();
  const conf = mailTo("gmailtest@x.co")[0];
  check("confirmation sent through the Brevo API with the Gmail sender", conf?.sender?.email === "guutforms.test@gmail.com" && conf?.sender?.name === "GUUT Forms" && /Confirm/.test(conf?.subject || ""), conf);
  const btok = conf && (String(conf.htmlContent || "").match(/verify\?token=([A-Za-z0-9_-]+)/) || [])[1];
  check("confirmation email carries a link", !!btok);
  const blocked = await b("POST", "/auth/login", { email: "gmailtest@x.co", password: pw });
  check("sign-in blocked until confirmed", blocked.status === 403 && blocked.body?.code === "EMAIL_NOT_VERIFIED", blocked.body);
  await b("POST", "/auth/resend-verification", { email: "gmailtest@x.co" });
  await wait();
  check("resend from the sign-in screen sends a new link", mailTo("gmailtest@x.co").length === 2);
  const newTok = (String(mailTo("gmailtest@x.co")[1]?.htmlContent || "").match(/verify\?token=([A-Za-z0-9_-]+)/) || [])[1];
  check("older link stops working after a resend", (await b("POST", "/auth/verify", { token: btok })).status === 400);
  check("new link confirms and signs in", (await b("POST", "/auth/verify", { token: newTok })).status === 200);
  check("confirmed account signs in", (await b("POST", "/auth/login", { email: "gmailtest@x.co", password: pw })).status === 200);
  const fg = await b("POST", "/auth/forgot", { email: "gmailtest@x.co" });
  const fgUnknown = await b("POST", "/auth/forgot", { email: "nobody-here@x.co" });
  check("forgot password answers the same for known and unknown emails", fg.status === 200 && fgUnknown.status === 200 && JSON.stringify(fg.body) === JSON.stringify(fgUnknown.body), [fg.body, fgUnknown.body]);
  await wait();
  const bResetMail = mailTo("gmailtest@x.co").find((m) => /Reset/.test(m.subject || ""));
  const bRtok = bResetMail && (String(bResetMail.htmlContent || "").match(/reset\?token=([A-Za-z0-9_-]+)/) || [])[1];
  check("reset email sent with a link", !!bRtok, bResetMail?.subject);
  check("no reset email for an unknown address", mailTo("nobody-here@x.co").length === 0);
  check("reset sets a new password", (await b("POST", "/auth/reset", { token: bRtok, password: "NewPassw0rd!y" })).status === 200);
  check("old password no longer works", (await b("POST", "/auth/login", { email: "gmailtest@x.co", password: pw })).status === 401);
  check("new password works", (await b("POST", "/auth/login", { email: "gmailtest@x.co", password: "NewPassw0rd!y" })).status === 200);
  check("reset link is single use", (await b("POST", "/auth/reset", { token: bRtok, password: "Another1!z" })).status === 400);
  const meB = await b("POST", "/auth/login", { email: "gmailtest@x.co", password: "NewPassw0rd!y" });
  const tst = await b("POST", "/notifications/test", {}, meB.body?.token);
  await wait();
  check("Settings test email goes out", tst.status === 200 && mailTo("gmailtest@x.co").some((m) => /test email/i.test(m.subject || "")), tst.body);
  const mailer = await import("../utils/mailer.js");
  const verif = await import("../utils/emailVerification.js");
  const saved = { ...process.env };
  for (const k of ["BREVO_API_KEY", "RESEND_API_KEY", "SMTP_HOST", "MAIL_FROM", "SMTP_FROM", "REQUIRE_EMAIL_VERIFICATION"]) delete process.env[k];
  check("auto mode without email: no confirmation needed", verif.verificationRequired() === false);
  process.env.SMTP_HOST = "smtp.gmail.com"; process.env.MAIL_FROM = "a@gmail.com";
  check("auto mode with Gmail SMTP: confirmation needed", verif.verificationRequired() === true && mailer.mailProvider() === "smtp");
  process.env.REQUIRE_EMAIL_VERIFICATION = "false";
  check("explicit false switches confirmation off", verif.verificationRequired() === false);
  check("sender parsing", JSON.stringify(mailer.parseAddress('"GUUT Forms" <x@gmail.com>')) === '{"name":"GUUT Forms","email":"x@gmail.com"}' && mailer.parseAddress("x@gmail.com").email === "x@gmail.com");
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);

  suite("v11: open teams, join link, approvals, import, copy rules");
  const own3 = await account(api, { type: "individual", email: "own3@x.co", password: pw, name: "Olu" });
  await api("POST", "/teams", { name: "Friends" }, own3.token);
  const friends = (await api("GET", "/teams", undefined, own3.token)).body.find((x) => x.name === "Friends");
  check("open team is marked open", friends?.open === true, friends);
  check("open team adds any account by email", (await api("POST", `/teams/${friends._id}/members`, { email: "ind2@x.co" }, own3.token)).status === 201);
  check("unknown email rejected for open team", (await api("POST", `/teams/${friends._id}/members`, { email: "nobody@x.co" }, own3.token)).status === 404);
  const indForm2 = await api("POST", "/forms", form("Club form"), own3.token);
  const shT = await api("POST", `/sharing/forms/${indForm2.body._id}/teams`, { teamId: friends._id, role: "viewer" }, own3.token);
  check("individual shares form with open team", shT.status === 201, [indForm2.status, shT.body]);
  check("team member sees the form", JSON.stringify((await api("GET", "/forms", undefined, ind2.token)).body).includes("Club form"));
  check("team viewer cannot edit", (await api("PUT", `/forms/${indForm2.body._id}`, { title: "x" }, ind2.token)).status >= 400);

  const info = await api("GET", `/auth/join-info?code=${code}`);
  check("join link shows company name", info.status === 200 && info.body.companyName === "Alpha Co", info.body);
  check("bad join link 404", (await api("GET", "/auth/join-info?code=ZZZZZZZZ")).status === 404);
  check("request-join needs sign in", (await api("POST", "/auth/request-join", { joinCode: code })).status === 401);
  const joiner = await account(api, { type: "individual", email: "joiner@x.co", password: pw, name: "Jo" });
  const rj = await api("POST", "/auth/request-join", { joinCode: code }, joiner.token);
  check("signed in person requests to join", rj.status === 200 && rj.body.user.membership.status === "pending", rj.body);
  const ap1 = await api("GET", "/company/approvals", undefined, adminA.token);
  const jr = ap1.body.joins.find((j) => j.email === "joiner@x.co");
  check("approvals lists the join request", !!jr, ap1.body);
  check("non-admin cannot see approvals", (await api("GET", "/company/approvals", undefined, emp.token)).status === 403);
  check("admin approves join", (await api("POST", `/company/join/requests/${jr._id}/approve`, {}, adminA.token)).status === 200);
  const jl = await api("POST", "/auth/login", { email: "joiner@x.co", password: pw });
  check("joiner is now in the company", jl.body.user.companyId === adminA.body.user.companyId, jl.body.user);

  const lst = await api("PUT", `/forms/${fid}`, { isPublic: true }, emp.token);
  check("business member listing waits for approval", lst.status === 200 && lst.body.isPublic === false && lst.body.listingStatus === "pending", lst.body);
  check("not listed publicly yet", !JSON.stringify((await api("GET", "/forms/public")).body).includes(fid));
  const ap2 = await api("GET", "/company/approvals", undefined, adminA.token);
  check("approvals lists the form", ap2.body.listings.some((l) => l.formId === fid), ap2.body);
  check("member cannot approve own listing", (await api("POST", `/company/listings/${fid}/approve`, {}, emp.token)).status === 403);
  check("admin approves listing", (await api("POST", `/company/listings/${fid}/approve`, {}, adminA.token)).status === 200);
  check("form now listed publicly", JSON.stringify((await api("GET", "/forms/public")).body).includes(fid));
  const listed = (await api("GET", "/forms/public")).body.find((x) => x._id === fid);
  check("Explore shows the first questions of a listed form", Array.isArray(listed?.preview) && listed.preview[0] === "Name", listed);

  const csvText = "Submitted,Name,Pick\n2024-01-05,Old Ann,A\n2024-02-06,Old Bob,B\n,,\n";
  const b64 = Buffer.from(csvText).toString("base64");
  const prev = await api("POST", `/submissions/${fid}/import/preview`, { base64: b64, filename: "old.csv" }, emp.token);
  check("import preview maps columns", prev.status === 200 && prev.body.mapping.f1 === "Name" && prev.body.mapping.f2 === "Pick" && prev.body.timestampColumn === "Submitted", prev.body);
  const dry = await api("POST", `/submissions/${fid}/import`, { base64: b64, filename: "old.csv", mapping: prev.body.mapping, timestampColumn: "Submitted", dryRun: true }, emp.token);
  check("dry run imports nothing", dry.status === 200 && dry.body.importable === 2, dry.body);
  const nBefore = (await api("GET", `/submissions/${fid}`, undefined, emp.token)).body.length;
  const imp = await api("POST", `/submissions/${fid}/import`, { base64: b64, filename: "old.csv", mapping: prev.body.mapping, timestampColumn: "Submitted" }, emp.token);
  check("import adds responses", imp.status === 201 && imp.body.imported === 2, imp.body);
  check("responses now include imported rows", (await api("GET", `/submissions/${fid}`, undefined, emp.token)).body.length === nBefore + 2 && JSON.stringify((await api("GET", `/submissions/${fid}`, undefined, emp.token)).body).includes("Old Ann"));
  check("stranger cannot import", (await api("POST", `/submissions/${fid}/import`, { base64: b64, filename: "old.csv", mapping: prev.body.mapping }, adminB.token)).status >= 400);

  const x = await api("POST", "/company/users", { email: "x@a.co", name: "Xan", password: pw, role: "user" }, adminA.token);
  const xl = await api("POST", "/auth/login", { email: "x@a.co", password: pw });
  check("same-company member cannot copy a private form", (await api("POST", `/forms/${draft.body._id}/duplicate`, {}, xl.body.token)).status === 403);
  await api("POST", `/sharing/forms/${draft.body._id}/collaborators`, { email: "x@a.co", role: "viewer" }, emp.token);
  check("viewer can copy but not edit", (await api("POST", `/forms/${draft.body._id}/duplicate`, {}, xl.body.token)).status === 201 && (await api("PUT", `/forms/${draft.body._id}`, { title: "no" }, xl.body.token)).status >= 400);
  check("viewer cannot republish", (await api("POST", `/forms/${draft.body._id}/publish`, {}, xl.body.token)).status >= 400);

  check("business public form hides GUUT branding", (await api("GET", `/forms/${fid}`)).body.hideBranding === true);
  const pubInd = await api("POST", "/forms", form("Free form"), own3.token);
  await api("POST", `/forms/${pubInd.body._id}/publish`, {}, own3.token);
  check("free public form keeps GUUT branding", (await api("GET", `/forms/${pubInd.body._id}`)).body.hideBranding === false);

  check("platform team can create a team", (await api("POST", "/teams", { name: "Platform ops" }, root.body.token)).status === 201);

  const gen = await api("POST", "/ai/generate-form", { prompt: "a survey" }, ind.token);
  check("no key and no platform key asks for a key", gen.status === 400 && gen.body.code === "NO_API_KEY", gen.body);
  const bud = await api("GET", "/ai/budget", undefined, ind.token);
  check("budget reports credit unavailable without platform key", bud.status === 200 && bud.body.credit?.available === false, bud.body);

  suite("QA round: answer validation (P0-4)");
  const strip = (t) => t.split("\n").filter((l) => !l.startsWith("// Copy of backend") && !l.startsWith("// server enforces")).join("\n").trim();
  const beRules = fs.readFileSync(new URL("../utils/answers.js", import.meta.url), "utf8");
  const feRulesUrl = new URL("../../frontend/src/lib/answers.js", import.meta.url);
  check("form page uses the same validator as the server", !fs.existsSync(feRulesUrl) || strip(fs.readFileSync(feRulesUrl, "utf8")) === strip(beRules));
  const qa = await account(api, { type: "individual", email: "qa@x.co", password: pw, name: "Quinn" });
  const qaFields = [
    { id: "name", type: "text", label: "Your name", required: true, order: 0 },
    { id: "email", type: "email", label: "Email", required: true, order: 1 },
    { id: "rate", type: "rating", label: "Coffee rating", required: true, order: 2 },
    { id: "freq", type: "select", label: "How often", options: ["Daily", "Weekly"], order: 3 },
    { id: "drinks", type: "checkbox", label: "Drinks", options: ["Latte", "Mocha"], order: 4 },
    { id: "when", type: "date", label: "Visit date", order: 5 },
    { id: "why", type: "textarea", label: "What went wrong", order: 6, showIf: { fieldId: "rate", op: "lte", values: ["2"] } },
    { id: "cups", type: "number", label: "Cups", order: 7 },
  ];
  const qf = await api("POST", "/forms", { title: "QA coffee", fields: qaFields, generationPrompt: "secret prompt", source: "ai_generated" }, qa.token);
  check("form with rating condition saves", qf.status === 201, qf.body);
  const qid = qf.body._id;
  await api("POST", `/forms/${qid}/publish`, {}, qa.token);
  const good = { name: "Priya", email: "p@x.co", rate: 4, freq: "Daily", drinks: ["Latte"], when: "2026-10-27", cups: "2" };
  const sub = (a) => api("POST", `/submissions/${qid}`, { answers: a });
  check("valid submission accepted", (await sub(good)).status === 201);
  for (const [label, patch] of [["rating 9", { rate: 9 }], ["rating -3", { rate: -3 }], ["rating five", { rate: "five" }], ["select not an option", { freq: "Every second Tuesday" }],
    ["checkbox not an option", { drinks: ["Whiskey"] }], ["bad email", { email: "not-an-email" }], ["email of spaces", { email: "   " }], ["name of spaces", { name: "   " }],
    ["10,000 character name", { name: "x".repeat(10000) }], ["bad date", { when: "not a date" }], ["number text", { cups: "lots" }]]) {
    const r = await sub({ ...good, ...patch });
    check(`rejects ${label}`, r.status === 400 && r.body?.code === "INVALID_ANSWERS", r.body);
  }
  const hidden = await sub({ ...good, rate: 5, why: "should be dropped" });
  check("answer to a hidden question accepted but dropped", hidden.status === 201);
  const shown = await sub({ ...good, rate: 1, why: "  lukewarm  " });
  check("conditional question shown by rating <= 2", shown.status === 201);
  const qsubs = (await api("GET", `/submissions/${qid}`, undefined, qa.token)).body;
  check("hidden answer not stored, shown answer trimmed", qsubs.every((x) => x.answers.why !== "should be dropped") && qsubs.some((x) => x.answers.why === "lukewarm"), qsubs.map((x) => x.answers.why));
  check("rating stored as a number", qsubs.every((x) => typeof x.answers.rate === "number"));

  suite("QA round: analytics and dates (P0-5, P1-9, P1-10)");
  const sum = await api("GET", `/analysis/${qid}/summary?tz=America/Los_Angeles`, undefined, qa.token);
  const why = sum.body.fields?.find((x) => x.id === "why");
  check("conditional answer rate counts only responses that showed it", why?.shown === 1 && why?.answerRate === 100, why);
  const rateF = sum.body.fields?.find((x) => x.id === "rate");
  check("rating count matches its bars", rateF.answered === rateF.distribution.reduce((a, b) => a + b.count, 0), rateF);
  check("name field has no word counts", !sum.body.fields.find((x) => x.id === "name").topWords);
  check("timeline is zero-filled with a unit", sum.body.timeline?.unit === "day" && Array.isArray(sum.body.timeline.points));
  const csvTz = Buffer.from("Submitted,Your name,Email,Coffee rating\n2026-10-28T03:10:00Z,Lee,l@x.co,3\n2025-06-01,Sam,s@x.co,4\n").toString("base64");
  const impTz = await api("POST", `/submissions/${qid}/import`, { base64: csvTz, filename: "tz.csv", mapping: { name: "Your name", email: "Email", rate: "Coffee rating" }, timestampColumn: "Submitted" }, qa.token);
  check("import with timestamps", impTz.status === 201 && impTz.body.imported === 2, impTz.body);
  const sum2 = await api("GET", `/analysis/${qid}/summary?tz=America/Los_Angeles`, undefined, qa.token);
  check("8:10 PM Pacific counts on that Pacific day", sum2.body.perDay.some((d) => d.date === "2026-10-27"), sum2.body.perDay);
  check("date-only import keeps its calendar day", sum2.body.firstDay === "2025-06-01", sum2.body.firstDay);
  check("long span groups by month", sum2.body.timeline.unit === "month", sum2.body.timeline.unit);
  const csvRes = await fetch(`${S.base}/api/submissions/${qid}/export.csv?tz=America/Los_Angeles`, { headers: { Authorization: `Bearer ${qa.token}` } });
  check("CSV has a local-time column", (await csvRes.text()).startsWith("Submitted (America/Los_Angeles),Submitted (UTC)"));

  suite("QA round: import checks (P1-12)");
  const badCsv = Buffer.from("Your name,Email,Coffee rating,How often,Submitted\nAna,a@x.co,4,Weekly-ish,not a date\n,,,,\nBo,,,,2026-01-01\nCy,c@x.co,9,Daily,2026-01-02\n").toString("base64");
  const chk = await api("POST", `/submissions/${qid}/import`, { base64: badCsv, filename: "bad.csv", mapping: { name: "Your name", email: "Email", rate: "Coffee rating", freq: "How often" }, timestampColumn: "Submitted", dryRun: true }, qa.token);
  check("invalid option blanked, bad timestamp flagged", chk.body.importable === 1 && chk.body.badTimestamps === 1 && chk.body.issues.some((i) => /not one of the options/.test(i.message)), chk.body);
  check("rows missing required answers are skipped and counted", chk.body.skippedMissing === 2 && chk.body.skippedEmpty === 0, chk.body);

  suite("QA round: public form and design (P1-15, 16, 18)");
  const pub = await api("GET", `/forms/${qid}`);
  check("public form hides prompt, source and owner", pub.status === 200 && pub.body.generationPrompt === undefined && pub.body.source === undefined && pub.body.ownerId === undefined, Object.keys(pub.body));
  check("owner still sees the prompt", (await api("GET", `/forms/${qid}`, undefined, qa.token)).body.generationPrompt === "secret prompt");
  check("colour must be hex", (await api("PUT", `/forms/${qid}`, { theme: { primaryColor: "notacolor" } }, qa.token)).status === 400);
  check("embedded base64 header image rejected", (await api("PUT", `/forms/${qid}`, { theme: { primaryColor: "#001549", headerImage: "data:image/png;base64,AAAA" } }, qa.token)).body?.code === "BAD_HEADER_IMAGE");
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
  const up = await fetch(`${S.base}/api/forms/${qid}/header-image`, { method: "POST", headers: { "Content-Type": "image/png", Authorization: `Bearer ${qa.token}` }, body: png });
  const upB = await up.json();
  check("header image uploads and is stored as a URL", up.status === 201 && /^\/api\/forms\/[a-f\d]{24}\/header-image\/[a-f\d]{24}$/.test(upB.headerImage), upB);
  const img = await fetch(`${S.base}${upB.headerImage}`);
  check("header image served publicly", img.status === 200 && img.headers.get("content-type") === "image/png");
  check("saving the form keeps the uploaded image", (await api("PUT", `/forms/${qid}`, { theme: { primaryColor: "#001549", backgroundColor: "#fff8ee", headerImage: upB.headerImage } }, qa.token)).status === 200);
  const fake = await fetch(`${S.base}/api/forms/${qid}/header-image`, { method: "POST", headers: { "Content-Type": "image/png", Authorization: `Bearer ${qa.token}` }, body: Buffer.from("not an image") });
  check("non-image header rejected", fake.status === 400);
  check("logic on a text question rejected", (await api("PUT", `/forms/${qid}`, { fields: [qaFields[0], { ...qaFields[6], showIf: { fieldId: "name", op: "eq", values: ["x"] } }] }, qa.token)).status === 400);

  suite("QA round: file uploads (P0-1)");
  const ff = await api("POST", "/forms", { title: "Receipts", fields: [{ id: "who", type: "text", label: "Name", order: 0 }, { id: "receipt", type: "file", label: "Receipt", required: true, order: 1, accept: ["image"], maxSizeMb: 2 }] }, qa.token);
  const ffid = ff.body._id;
  await api("POST", `/forms/${ffid}/publish`, {}, qa.token);
  check("fake file path string rejected", (await api("POST", `/submissions/${ffid}`, { answers: { who: "Al", receipt: "C:\\fakepath\\malware.exe" } })).status === 400);
  const upl = (type, body) => fetch(`${S.base}/api/uploads/${ffid}/receipt`, { method: "POST", headers: { "Content-Type": type, "X-Filename": encodeURIComponent("receipt.png") }, body });
  const badType = await upl("text/plain", Buffer.from("hello"));
  check("file type not allowed for the question", badType.status === 400);
  const disguised = await upl("image/png", Buffer.from("MZ not really a png"));
  check("disguised file rejected", disguised.status === 400);
  const fr = await upl("image/png", png);
  const frB = await fr.json();
  check("respondent uploads a file", fr.status === 201 && !!frB.fileId, frB);
  check("submission with the uploaded file", (await api("POST", `/submissions/${ffid}`, { answers: { who: "Al", receipt: frB } })).status === 201);
  check("same file can't be attached twice", (await api("POST", `/submissions/${ffid}`, { answers: { who: "Al", receipt: frB } })).status === 400);
  const fsubs = (await api("GET", `/submissions/${ffid}`, undefined, qa.token)).body;
  const link = fsubs[0]?.answers?.receipt?.url;
  check("responses include a signed file link", !!link && fsubs[0].answers.receipt.name === "receipt.png", fsubs[0]?.answers);
  check("signed link opens the file", (await fetch(`${S.base}${link}`)).status === 200);
  check("file needs access or a signature", (await fetch(`${S.base}/api/uploads/${ffid}/${frB.fileId}`)).status === 401);

  suite("QA round: accounts (P1-6, 19, 21, 47)");
  const bq = await api("GET", "/ai/budget", undefined, qa.token);
  check("budget says AI is not ready without a key", bq.body.aiReady === false && bq.body.source === "none", bq.body);
  check("unsaved key with a bad format rejected", (await api("POST", "/ai/test", { provider: "anthropic", apiKey: "sk-wrong-key-123456" }, qa.token)).body?.code === "BAD_KEY_FORMAT");
  check("saving an OpenAI key as Claude rejected", (await api("PUT", "/auth/settings", { ai: { anthropicKey: "sk-proj-abcdefghijk" } }, qa.token)).status === 400);
  const oldToken = qa.token;
  const pwc = await api("PUT", "/auth/password", { currentPassword: pw, newPassword: "NewPassw0rd!" }, qa.token);
  check("password change returns a fresh token", pwc.status === 200 && !!pwc.body.token);
  check("old sessions are signed out after a password change", (await api("GET", "/auth/me", undefined, oldToken)).status === 401);
  check("new token works", (await api("GET", "/auth/me", undefined, pwc.body.token)).status === 200);
  check("chat list starts empty", (await api("GET", `/analysis/${qid}/chats`, undefined, pwc.body.token)).body?.length === 0);
  check("missing chat 404", (await api("GET", `/analysis/${qid}/chats/${"a".repeat(24)}`, undefined, pwc.body.token)).status === 404);
  check("others cannot list chats", (await api("GET", `/analysis/${qid}/chats`, undefined, adminB.token)).status === 403);

  const vSign = await v("POST", "/auth/signup", { type: "individual", email: "forgot@x.co", password: pw, name: "Fo" });
  await new Promise((r) => setTimeout(r, 600));
  const vtok = tokenFromMail(smtp.mails.find((m) => m.to.join().includes("forgot@x.co")));
  await v("POST", "/auth/verify", { token: vtok });
  const mailsBefore = smtp.mails.length;
  check("forgot password always answers ok", (await v("POST", "/auth/forgot", { email: "nobody-here@x.co" })).body?.ok === true && (await v("POST", "/auth/forgot", { email: "forgot@x.co" })).body?.ok === true, vSign.status);
  await new Promise((r) => setTimeout(r, 800));
  const resetMail = smtp.mails.slice(mailsBefore).find((m) => m.to.join().includes("forgot@x.co"));
  const rtok = resetMail && (decodeQP(resetMail.body).match(/reset\?token=([A-Za-z0-9_-]+)/) || [])[1];
  check("reset email carries a link", !!rtok);
  check("bad reset token rejected", (await v("POST", "/auth/reset", { token: "x".repeat(40), password: "Another1!x" })).status === 400);
  const rs = await v("POST", "/auth/reset", { token: rtok, password: "Another1!x" });
  check("reset sets the password and signs in", rs.status === 200 && !!rs.body.token, rs.body);
  check("reset link is single use", (await v("POST", "/auth/reset", { token: rtok, password: "Another2!x" })).status === 400);
  check("signs in with the new password", (await v("POST", "/auth/login", { email: "forgot@x.co", password: "Another1!x" })).status === 200);

  suite("shareable HTML file (every account)");
  const hi = await account(api, { type: "individual", email: "html@x.co", password: pw, name: "Hal" });
  const hf = await api("POST", "/forms", form("HTML </script> form"), hi.token);
  const hid = hf.body?._id;
  await api("POST", `/forms/${hid}/publish`, {}, hi.token);
  const raw = (method, url, headers = {}, body) => fetch(S.base + "/api" + url, { method, headers, body });
  const pre = await raw("OPTIONS", `/submissions/${hid}`, { Origin: "null", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" });
  check("file:// preflight to submit allowed despite CORS_ORIGIN", pre.headers.get("access-control-allow-origin") === "null" && /content-type/i.test(pre.headers.get("access-control-allow-headers") || ""), pre.status);
  const xs = await raw("POST", `/submissions/${hid}`, { Origin: "https://someone-elses-site.test", "Content-Type": "application/json" }, JSON.stringify({ answers: { f1: "From HTML", f2: "A" } }));
  check("cross-origin submit to an individual's form lands in the hosted DB", xs.status === 201 && xs.headers.get("access-control-allow-origin") === "https://someone-elses-site.test", xs.status);
  check("owner sees the HTML response", JSON.stringify((await api("GET", `/submissions/${hid}`, undefined, hi.token)).body).includes("From HTML"));
  const xf = await raw("GET", `/forms/${hid}`, { Origin: "null" });
  const xfb = await xf.json();
  check("live form readable cross-origin, no owner details", xf.headers.get("access-control-allow-origin") === "null" && !!xfb.publishedAt && !xfb.ownerId && xfb.hideBranding === false, xfb);
  const upPre = await raw("OPTIONS", `/uploads/${hid}/f1`, { Origin: "null", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-filename" });
  check("file upload preflight allowed", upPre.headers.get("access-control-allow-origin") === "null" && /x-filename/i.test(upPre.headers.get("access-control-allow-headers") || ""));
  const lockedPre = await raw("OPTIONS", `/submissions/${hid}`, { Origin: "https://evil.test", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization" });
  check("reading responses cross-origin still follows CORS_ORIGIN", lockedPre.headers.get("access-control-allow-origin") !== "https://evil.test");
  const lockedForms = await raw("OPTIONS", `/forms`, { Origin: "https://evil.test", "Access-Control-Request-Method": "POST" });
  check("app routes still locked to CORS_ORIGIN", lockedForms.headers.get("access-control-allow-origin") !== "https://evil.test");
  const allowedApp = await raw("OPTIONS", `/forms`, { Origin: "https://app.example.test", "Access-Control-Request-Method": "POST" });
  check("configured origin still allowed on app routes", allowedApp.headers.get("access-control-allow-origin") === "https://app.example.test");
  const { generateStandaloneHtml } = await import(new URL("../../frontend/src/lib/standaloneExport.js", import.meta.url));
  const html = generateStandaloneHtml({ ...hf.body, _id: hid }, "https://guut.example.test");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  let parses = false;
  try { new Function(scripts[0][1]); parses = true; } catch {}
  check("generated HTML has one script that parses (title with </script> is escaped)", scripts.length === 1 && parses);
  check("generated HTML posts to the given API base", html.includes('"https://guut.example.test"') && html.includes(hid));
  const parsesAll = (h) => { try { [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach((m) => new Function(m[1])); return true; } catch { return false; } };
  const devHtml = generateStandaloneHtml({ ...hf.body, _id: hid }, "https://guut.example.test", { delivery: { mode: "device" } });
  check("device-only HTML parses and keeps answers in this browser", parsesAll(devHtml) && devHtml.includes('"mode":"device"') && devHtml.includes("localStorage"));
  const hookHtml = generateStandaloneHtml({ ...hf.body, _id: hid }, "https://guut.example.test", { delivery: { mode: "endpoint", url: "https://script.google.com/macros/s/x/exec" } });
  check("endpoint HTML parses and posts to the owner's address", parsesAll(hookHtml) && hookHtml.includes("https://script.google.com/macros/s/x/exec"));
  let badHook = false;
  try { generateStandaloneHtml({ ...hf.body, _id: hid }, "https://guut.example.test", { delivery: { mode: "endpoint", url: "ftp://x" } }); } catch { badHook = true; }
  check("endpoint HTML needs an https address", badHook);

  suite("v12: pricing tiers, upgrade, team reviewers, GUUT AI, sign-in providers");
  const plansNow = (await api("GET", "/plans")).body;
  check("pricing shows Freemium, Teams and Servers", plansNow?.individual?.name === "Freemium" && plansNow.business.map((p) => p.name).join(",") === "Teams,Servers", plansNow);
  check("retired plan is hidden but still known", !plansNow.business.some((p) => p.id === "growth"));
  check("Teams is $29 for up to 10 people", plansNow.business[0].priceLabel === "$29 / month" && plansNow.business[0].maxSeats === 10);
  check("new business cannot pick the retired plan", (await api("POST", "/auth/signup", { type: "business", email: "retired@z.co", password: pw, companyName: "Retired Co", plan: "growth" })).status === 400);

  // Upgrade an individual to Teams without a new account.
  const upg = await account(api, { type: "individual", email: "upgrader@x.co", password: pw, name: "Uma" });
  const upForm = await api("POST", "/forms", form("Before upgrade"), upg.token);
  check("individual creates a form before upgrading", upForm.status === 201, upForm.body);
  check("upgrade needs a team name", (await api("POST", "/auth/upgrade", { companyName: "" }, upg.token)).status === 400);
  check("upgrade to Servers is contact-only", (await api("POST", "/auth/upgrade", { companyName: "Uma Co", plan: "scale" }, upg.token)).status === 400);
  const upgraded = await api("POST", "/auth/upgrade", { companyName: "Uma Co" }, upg.token);
  check("individual upgrades to Teams", upgraded.status === 200 && upgraded.body.user.role === "admin" && upgraded.body.user.company.type === "business" && upgraded.body.user.company.plan === "starter", upgraded.body);
  check("forms stay after upgrade", JSON.stringify((await api("GET", "/forms", undefined, upg.token)).body).includes("Before upgrade"));
  check("upgraded company has a join link", !!(await api("GET", "/company/join", undefined, upg.token)).body?.code);
  check("cannot upgrade twice", (await api("POST", "/auth/upgrade", { companyName: "Again" }, upg.token)).status === 400);

  // Team reviewers: col is in team "Sales" (t) and f2 is shared with that team as viewer.
  check("non-manager cannot set roles", (await api("PUT", `/teams/${t.body._id}/members/${emp.id}`, { role: "reviewer" }, col.token)).status === 403);
  check("bad role rejected", (await api("PUT", `/teams/${t.body._id}/members/${emp.id}`, { role: "boss" }, emp.token)).status === 400);
  const colId = (await api("GET", "/auth/me", undefined, col.token)).body.user._id;
  const noReviewers = await api("POST", `/sharing/forms/${f2.body._id}/review`, { teamId: t.body._id }, emp.token);
  check("review needs a team with reviewers", noReviewers.status === 400, noReviewers.body);
  const setRole = await api("PUT", `/teams/${t.body._id}/members/${colId}`, { role: "reviewer" }, emp.token);
  check("manager makes a member a reviewer", setRole.status === 200 && setRole.body.reviewerCount === 1, setRole.body);
  const teamView = await api("GET", `/teams/${t.body._id}`, undefined, emp.token);
  check("team shows member roles", teamView.body.members.some((m) => m._id === colId && m.role === "reviewer"), teamView.body);
  check("viewer cannot ask for a review", (await api("POST", `/sharing/forms/${f2.body._id}/review`, { teamId: t.body._id }, col.token)).status === 403);
  check("review only from a team the form is shared with", (await api("POST", `/sharing/forms/${f2.body._id}/review`, { teamId: "64b000000000000000000000" }, emp.token)).status === 400);
  const rq = await api("POST", `/sharing/forms/${f2.body._id}/review`, { teamId: t.body._id, note: "Check question 2" }, emp.token);
  check("editor asks the team's reviewers", rq.status === 200 && rq.body.review.status === "requested" && rq.body.review.team?.name === "Sales", rq.body);
  const queue = await api("GET", "/sharing/reviews", undefined, col.token);
  check("reviewer sees the form in their queue", queue.body?.isReviewer && queue.body.forms.some((f) => f._id === f2.body._id && f.requestNote === "Check question 2"), queue.body);
  check("non-reviewer cannot decide", (await api("POST", `/sharing/forms/${f2.body._id}/review/decide`, { decision: "approve" }, emp.token)).status === 403);
  check("asking for changes needs a note", (await api("POST", `/sharing/forms/${f2.body._id}/review/decide`, { decision: "changes" }, col.token)).status === 400);
  const changes = await api("POST", `/sharing/forms/${f2.body._id}/review/decide`, { decision: "changes", note: "Shorter labels" }, col.token);
  check("reviewer requests changes", changes.status === 200 && changes.body.review.status === "changes_requested" && changes.body.review.note === "Shorter labels", changes.body);
  check("no open request after a decision", (await api("POST", `/sharing/forms/${f2.body._id}/review/decide`, { decision: "approve" }, col.token)).status === 400);
  await api("POST", `/sharing/forms/${f2.body._id}/review`, { teamId: t.body._id }, emp.token);
  const approved = await api("POST", `/sharing/forms/${f2.body._id}/review/decide`, { decision: "approve" }, col.token);
  check("reviewer approves", approved.status === 200 && approved.body.review.status === "approved" && approved.body.review.decidedBy?.email === "col@a.co", approved.body);
  const revInfo = await api("GET", `/sharing/forms/${f2.body._id}`, undefined, col.token);
  check("share info carries the review for reviewers", revInfo.body.review?.status === "approved" && revInfo.body.review.amReviewer === true, revInfo.body.review);
  check("other company cannot touch the review", (await api("POST", `/sharing/forms/${f2.body._id}/review`, { teamId: t.body._id }, adminB.token)).status === 404);
  await api("POST", `/sharing/forms/${f2.body._id}/review`, { teamId: t.body._id }, emp.token);
  await api("DELETE", `/sharing/forms/${f2.body._id}/teams/${t.body._id}`, undefined, emp.token);
  check("unsharing the team clears an open review", (await api("GET", `/sharing/forms/${f2.body._id}`, undefined, emp.token)).body.review?.status === "none");

  // GUUT AI without a key: status says not ready, chat explains how to fix it, history endpoints work.
  const aiSt = await api("GET", "/assistant/status", undefined, emp.token);
  check("assistant status without a key", aiSt.status === 200 && aiSt.body.aiReady === false && aiSt.body.saveHistory === true, aiSt.body);
  const noKey = await api("POST", "/assistant/chat", { message: "hello" }, emp.token);
  check("assistant asks for a key", noKey.status === 400 && noKey.body.code === "NO_API_KEY", noKey.body);
  check("assistant needs a message", (await api("POST", "/assistant/chat", { message: " " }, emp.token)).status === 400);
  check("assistant requires sign-in", (await api("GET", "/assistant/status")).status === 401);
  check("assistant chat list starts empty", Array.isArray((await api("GET", "/assistant/chats", undefined, emp.token)).body));
  check("unknown chat is a 404", (await api("GET", "/assistant/chats/64b000000000000000000000", undefined, emp.token)).status === 404);
  const histOff = await api("PUT", "/assistant/settings", { saveHistory: false }, emp.token);
  check("history can be switched off", histOff.status === 200 && (await api("GET", "/assistant/status", undefined, emp.token)).body.saveHistory === false);
  check("history setting must be boolean", (await api("PUT", "/assistant/settings", { saveHistory: "no" }, emp.token)).status === 400);
  await api("PUT", "/assistant/settings", { saveHistory: true }, emp.token);
  check("clear all history", (await api("DELETE", "/assistant/chats", undefined, emp.token)).status === 200);
  const { cleanEditFields } = await import(new URL("../routes/assistant.js", import.meta.url));
  const edited = cleanEditFields([
    { id: "Rate_1", type: "rating", label: "Rate us" },
    { id: "new one", type: "textarea", label: "Why?", showIf: { fieldId: "Rate_1", op: "lte", values: ["2"] } },
    { id: "pick", type: "select", label: "Pick" },
  ], [{ id: "Rate_1", type: "rating", label: "Rate" }, { id: "pick", type: "select", label: "Pick", options: ["A"] }]);
  check("AI edits keep existing question ids", edited[0].id === "Rate_1" && edited[2].id === "pick", edited);
  check("AI edits keep conditions on kept questions", edited[1].showIf?.fieldId === "Rate_1" && edited[1].id === "new_one", edited[1]);
  check("AI edits give choice questions options", edited[2].options.length >= 1);

  // Sign-in providers: none configured in tests, so every start explains that instead of failing.
  const prov = await api("GET", "/auth/oauth/providers");
  check("providers listed (google, microsoft, apple)", prov.status === 200 && prov.body.map((p) => p.id).join(",") === "google,microsoft,apple" && prov.body.every((p) => p.enabled === false), prov.body);
  const startOff = await fetch(S.base + "/api/auth/oauth/google/start", { redirect: "manual" });
  check("unconfigured provider sends the person back with a message", startOff.status === 303 && /#\/oauth\?error=/.test(startOff.headers.get("location") || ""), startOff.headers.get("location"));
  const cbBad = await fetch(S.base + "/api/auth/oauth/apple/callback", { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "state=x&code=y" });
  check("callback without a valid state is refused", cbBad.status === 303 && /error=/.test(cbBad.headers.get("location") || ""));
  check("bad ticket refused", (await api("POST", "/auth/oauth/exchange", { ticket: "nope" })).status === 400);
  const lt = await api("POST", "/auth/oauth/link-ticket", {}, emp.token);
  check("link ticket only for signed-in people", lt.status === 200 && !!lt.body.ticket && (await api("POST", "/auth/oauth/link-ticket", {})).status === 401);
  check("cannot exchange a link ticket for a session", (await api("POST", "/auth/oauth/exchange", { ticket: lt.body.ticket })).status === 400);
  check("disconnect works when a password exists", (await api("DELETE", "/auth/oauth/google", undefined, emp.token)).status === 200);
  check("me lists sign-in methods", Array.isArray((await api("GET", "/auth/me", undefined, emp.token)).body.user.signInMethods));

  suite("v14: funnel, response counts on cards");
  check("browser funnel event accepted", (await api("POST", "/funnel", { event: "landing_view", ref: "form" })).status === 204);
  check("unknown funnel event ignored", (await api("POST", "/funnel", { event: "drop_tables" })).status === 204);
  check("server-only funnel event can't be sent by a browser", (await api("POST", "/funnel", { event: "signup_done" })).status === 204);
  check("funnel summary is for the platform team only", (await api("GET", "/funnel/summary", undefined, emp.token)).status === 403);
  const fun = await api("GET", "/funnel/summary", undefined, root.body.token);
  const ev = (name) => fun.body?.events?.find((e) => e.event === name);
  check("funnel summary counts steps", fun.status === 200 && ev("landing_view")?.days30 >= 1 && ev("signup_done")?.days30 >= 1 && ev("first_form_created")?.days30 >= 1, fun.body);
  check("funnel records first publish and first response", ev("first_publish")?.days30 >= 1 && ev("first_response")?.days30 >= 1, fun.body);
  const cards = await api("GET", "/forms", undefined, emp.token);
  const card = cards.body.find((x) => x._id === fid);
  check("form cards carry response count and last response time", Number.isFinite(card?.responseCount) && card.responseCount >= 1 && !!card.lastResponseAt, card && { responseCount: card.responseCount, lastResponseAt: card.lastResponseAt });

  {
  suite("v15: open and close responses");
  const own = await account(api, { type: "business", companyName: "Fifteen Co", email: "boss@f15.co", password: pw, name: "Bo" });
  const T = own.token;
  const cf = (await api("POST", "/forms", form("Closing"), T)).body._id;
  await api("POST", `/forms/${cf}/publish`, {}, T);
  const send = (id, answers = { f1: "Zed" }) => api("POST", `/submissions/${id}`, { answers });
  check("open form accepts", (await send(cf)).status === 201);
  const closed = await api("PUT", `/forms/${cf}/availability`, { closed: true, closedMessage: "Come back in May." }, T);
  check("close by hand", closed.status === 200 && closed.body.availability.open === false && closed.body.availability.reason === "closed", closed.body);
  const refused = await send(cf);
  check("closed form refuses, with the owner's message", refused.status === 403 && refused.body.code === "FORM_CLOSED" && refused.body.error === "Come back in May.", refused.body);
  const pubClosed = (await api("GET", `/forms/${cf}`)).body;
  check("public sees closed, no questions or limits", pubClosed.accepting === false && pubClosed.fields.length === 0 && pubClosed.maxResponses === undefined && pubClosed.closed === undefined, pubClosed);
  check("reopen", (await api("PUT", `/forms/${cf}/availability`, { closed: false }, T)).body.availability.open === true && (await send(cf)).status === 201);
  check("limit closes the form", (await api("PUT", `/forms/${cf}/availability`, { maxResponses: 3 }, T)).body.availability.open === true && (await send(cf)).status === 201 && (await send(cf)).status === 403);
  check("card shows closed", (await api("GET", "/forms", undefined, T)).body.find((x) => x._id === cf)?.accepting === false);
  check("reopening clears a reached limit", (await api("PUT", `/forms/${cf}/availability`, { closed: false }, T)).body.availability.maxResponses === null);
  check("past closing date refused", (await api("PUT", `/forms/${cf}/availability`, { closeAt: "2020-01-01" }, T)).status === 400);
  check("future closing date kept", !!(await api("PUT", `/forms/${cf}/availability`, { closeAt: new Date(Date.now() + 864e5).toISOString() }, T)).body.availability.closeAt);
  check("strangers can't close a form", (await api("PUT", `/forms/${cf}/availability`, { closed: true }, adminB.token)).status === 403);
  check("take offline", (await api("POST", `/forms/${cf}/unpublish`, {}, T)).body.publishedAt === null && (await api("GET", `/forms/${cf}`)).status === 404 && (await send(cf)).status === 403);
  check("responses survive, publishing again works", (await api("GET", `/submissions/${cf}`, undefined, T)).body.length === 3 && (await api("POST", `/forms/${cf}/publish`, {}, T)).status === 200);

  const b64Early = (x) => Buffer.from(x).toString("base64");
  await api("PUT", `/forms/${cf}/availability`, { closed: true }, T); await api("POST", `/forms/${cf}/unpublish`, {}, T);
  check("publishing again reopens a closed form", (await api("POST", `/forms/${cf}/publish`, {}, T)).body.availability.open === true && (await send(cf)).status === 201);
  await api("PUT", `/forms/${cf}`, { isPublic: true }, T);
  const listed = async () => (await api("GET", "/forms/public?q=Closing")).body.some((x) => x._id === cf);
  const l1 = await listed(); await api("PUT", `/forms/${cf}/availability`, { closed: true }, T); const l2 = await listed();
  check("closed forms leave Explore", l1 === true && l2 === false);

  await api("PUT", `/forms/${cf}/availability`, { closed: false, maxResponses: null, closeAt: null }, T);
  const l3 = await listed();
  const have = (await api("GET", `/submissions/${cf}`, undefined, T)).body.length;
  await api("PUT", `/forms/${cf}/availability`, { maxResponses: have + 1 }, T); const l4 = await listed();
  const last = await send(cf); await new Promise((r) => setTimeout(r, 500)); const l5 = await listed();
  await api("PUT", `/forms/${cf}/availability`, { closed: false }, T); const l6 = await listed();
  await api("PUT", `/forms/${cf}/availability`, { closeAt: new Date(Date.now() + 1200).toISOString() }, T); const l7 = await listed();
  await new Promise((r) => setTimeout(r, 1400)); const l8 = await listed();
  check("full or past-date forms leave Explore, reopening brings them back", last.status === 201 && [l3, l4, l5, l6, l7, l8].join() === "true,true,false,true,true,false", [l3, l4, l5, l6, l7, l8]);

  suite("v15: survey import and KPIs");
  const smTz = await api("POST", "/forms/import-survey", { base64: b64Early("Timestamp,How was it?\n10/27/2026 8:10:00 PM,Good\n10/27/2026 8:30:00 PM,Bad\n"), filename: "Zone.csv", tz: "America/Los_Angeles" }, T);
  const zs = (await api("GET", `/submissions/${smTz.body?.form?._id}`, undefined, T)).body;
  check("imported times are read in the importer's zone", smTz.status === 201 && zs.some((x) => x.createdAt === "2026-10-28T03:10:00.000Z"), zs);
  const b64 = (x) => Buffer.from(x).toString("base64");
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const sm = ["Respondent ID,Collector ID,End Date,IP Address,Which do you use?,,Overall,Plan", ",,,,Email,Phone,Response,Response",
    ...[[5, "Pro", 2], [4, "Pro", 3], [2, "Free", 4], [5, "Free", 5], [1, "Free", 40], [3, "Pro", 41]].map(([r, p, d], i) => `${i + 1},9,${day(d)},9.9.9.9,Email,${i % 2 ? "Phone" : ""},${r},${p}`)].join("\n");
  const pv = await api("POST", "/forms/import-survey/preview", { base64: b64(sm), filename: "Pulse.csv" }, T);
  check("preview recognises SurveyMonkey", pv.status === 200 && pv.body.source === "surveymonkey" && pv.body.rowCount === 6 && pv.body.questions.map((q) => q.type).join() === "checkbox,rating,select", pv.body);
  check("preview needs sign-in", (await api("POST", "/forms/import-survey/preview", { base64: b64(sm) })).status === 401);
  const imp = await api("POST", "/forms/import-survey", { base64: b64(sm), filename: "Pulse.csv", title: "Pulse 2026" }, T);
  const pf = imp.body?.form?._id;
  check("import creates the form with its responses", imp.status === 201 && imp.body.imported === 6 && imp.body.form.title === "Pulse 2026" && !imp.body.form.publishedAt, imp.body);
  check("charts work on the import", (await api("GET", `/analysis/${pf}/summary`, undefined, T)).body.total === 6);
  const k1 = await api("GET", `/analysis/${pf}/kpis?days=30`, undefined, T);
  const kv = (r, m) => r.body.kpis.find((x) => x.metric === m);
  check("suggested KPIs with the previous period", kv(k1, "csat")?.value === 75 && kv(k1, "csat").previous === 0 && kv(k1, "responses").change === 2 && k1.body.custom === false, k1.body);
  const rid = imp.body.form.fields.find((x) => x.type === "rating").id, pid = imp.body.form.fields.find((x) => x.type === "select").id;
  check("save own KPIs with a target", (await api("PUT", `/analysis/${pf}/kpis`, { kpis: [{ metric: "csat", fieldId: rid, target: 70, label: "Happy" }] }, T)).status === 200);
  const k2 = await api("GET", `/analysis/${pf}/kpis?days=30&by=${pid}`, undefined, T);
  check("target met, groups compared", k2.body.kpis.length === 1 && k2.body.kpis[0].met === true && k2.body.segment.groups.map((g) => g.values[0]).join() === "50,100", k2.body);
  check("bad KPI refused", (await api("PUT", `/analysis/${pf}/kpis`, { kpis: [{ metric: "nps", fieldId: rid }] }, T)).status === 400);
  check("KPIs stay private", (await api("GET", `/analysis/${pf}/kpis`, undefined, adminB.token)).status === 403);

  suite("v15: analytics screen");
  const flt = (o) => encodeURIComponent(JSON.stringify(o));
  const a1 = (await api("GET", `/analysis/${pf}/summary?filters=${flt({ [pid]: "Pro" })}&split=${flt({ [rid]: pid })}`, undefined, T)).body;
  check("filtered on the server", a1.total === 3 && a1.totalAll === 6 && a1.avgRating === 4 && a1.fields.find((x) => x.id === rid).split.groups.length === 2, a1);
  check("date filter", (await api("GET", `/analysis/${pf}/summary?days=28`, undefined, T)).body.total === 4);
  check("KPIs follow the filters", (await api("GET", `/analysis/${pf}/kpis?days=0&filters=${flt({ [pid]: "Pro" })}`, undefined, T)).body.total === 3);
  check("unknown filter refused", (await api("GET", `/analysis/${pf}/summary?filters=${flt({ nope: "x" })}`, undefined, T)).body.code === "BAD_FILTER");
  const sv = await api("PUT", `/analysis/${pf}/view`, { palette: "ocean", cards: [{ id: "time", type: "line", full: true }, { id: rid, type: "pie", split: pid }] }, T);
  const back = (await api("GET", `/analysis/${pf}/summary`, undefined, T)).body.view;
  check("screen saved with the form", sv.status === 200 && back.palette === "ocean" && back.cards[0].type === "line" && back.cards[1].split === pid, back);
  check("strangers can't change the screen", (await api("PUT", `/analysis/${pf}/view`, { palette: "soft" }, adminB.token)).status === 403);

  suite("v15: approver role");
  const mk = async (email, role = "user") => { await api("POST", "/company/users", { email, password: pw, name: email.split("@")[0], role }, T); const r = await api("POST", "/auth/login", { email, password: pw }); return { token: r.body.token, id: r.body.user._id }; };
  const ed = await mk("ed@f15.co"), rv = await mk("rv@f15.co"), av = await mk("av@f15.co");
  const tm = (await api("POST", "/teams", { name: "Legal" }, T)).body._id;
  for (const e of ["ed", "rv", "av"]) await api("POST", `/teams/${tm}/members`, { email: `${e}@f15.co` }, T);
  await api("PUT", `/teams/${tm}/members/${rv.id}`, { role: "reviewer" }, T);
  check("approval can't be required without an approver", (await api("PUT", `/teams/${tm}`, { requireApproval: true }, T)).status === 400);
  check("set approver", (await api("PUT", `/teams/${tm}/members/${av.id}`, { role: "approver" }, T)).body.approverCount === 1);
  check("require approval", (await api("PUT", `/teams/${tm}`, { requireApproval: true }, T)).body.requireApproval === true);
  const af = (await api("POST", "/forms", form("Contract"), ed.token)).body._id;
  await api("POST", `/sharing/forms/${af}/teams`, { teamId: tm, role: "editor" }, ed.token);
  const blocked = await api("POST", `/forms/${af}/publish`, {}, ed.token);
  check("publishing waits for approval", blocked.status === 403 && blocked.body.code === "APPROVAL_REQUIRED", blocked.body);
  await api("POST", `/sharing/forms/${af}/review`, { teamId: tm }, ed.token);
  check("approver queue is empty for reviewers' turn only for reviewers", (await api("GET", "/sharing/reviews", undefined, rv.token)).body.forms.length === 1);
  const passed1 = await api("POST", `/sharing/forms/${af}/review/decide`, { decision: "approve" }, rv.token);
  check("reviewer passes it to the approver", passed1.body.review.status === "in_approval", passed1.body);
  check("reviewer can't give the final sign-off", (await api("POST", `/sharing/forms/${af}/review/decide`, { decision: "approve" }, rv.token)).status === 403);
  check("still blocked before the sign-off", (await api("POST", `/forms/${af}/publish`, {}, ed.token)).status === 403);
  const fin = await api("POST", `/sharing/forms/${af}/review/decide`, { decision: "approve" }, av.token);
  check("approver signs off", fin.body.review.status === "approved" && fin.body.review.final === true, fin.body);
  await api("PUT", `/forms/${af}`, { title: "Contract, changed" }, ed.token);
  check("an edit after approval needs a new one", (await api("POST", `/forms/${af}/publish`, {}, ed.token)).status === 403);
  await api("PUT", `/forms/${af}`, { title: "Contract" }, ed.token);
  check("approved version goes live", (await api("POST", `/forms/${af}/publish`, {}, ed.token)).status === 200);
  check("live form can't be changed around the approver", (await api("PUT", `/forms/${af}`, { title: "Sneaky" }, ed.token)).body.code === "APPROVAL_REQUIRED");
  const uf = (await api("POST", "/forms", form("Unshare"), ed.token)).body._id;
  await api("POST", `/sharing/forms/${uf}/teams`, { teamId: tm, role: "editor" }, ed.token);
  check("can't dodge approval by unsharing the team", (await api("DELETE", `/sharing/forms/${uf}/teams/${tm}`, undefined, ed.token)).body?.code === "APPROVAL_REQUIRED" && (await api("POST", `/forms/${uf}/publish`, {}, ed.token)).status === 403);
  check("an admin can still unshare it", (await api("DELETE", `/sharing/forms/${uf}/teams/${tm}`, undefined, T)).status < 300);
  check("an approver can change it directly", (await api("PUT", `/forms/${af}`, { title: "Contract v2" }, av.token)).status === 200);

  suite("v15: e-signature");
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const signForm = { title: "Lease", fields: [{ id: "n", type: "text", label: "Tenant", order: 0 }, { id: "e", type: "email", label: "Guarantor email", order: 1 }, { id: "s", type: "signature", label: "Tenant signature", required: true, order: 2 }],
    signers: [{ id: "a", label: "Guarantor", source: "question", fieldId: "e" }, { id: "b", label: "Landlord", source: "email", email: "land@lord.co" }] };
  const lf = (await api("POST", "/forms", signForm, T)).body._id;
  await api("POST", `/forms/${lf}/publish`, {}, T);
  const lp = (await api("GET", `/forms/${lf}`)).body;
  check("public sees who signs next, not their address", lp.signerLabels.join() === "Guarantor,Landlord" && !JSON.stringify(lp).includes("land@lord.co"), lp);
  const mine = { name: "Tia Tenant", method: "drawn", image: png, consent: true };
  check("signature required", (await send(lf, { n: "Tia", e: "g@x.co" })).status === 400);
  check("signer's email required", (await send(lf, { n: "Tia", s: mine })).body.code === "INVALID_ANSWERS");
  const ls = await send(lf, { n: "Tia", e: "g@x.co", s: mine });
  check("signed response accepted", ls.status === 201 && ls.body.signersNext.length === 2, ls.body);
  const row = (await api("GET", `/submissions/${lf}`, undefined, T)).body[0];
  check("owner sees who is pending, no IP addresses", row.signStatus === "pending" && row.signers[1].email === "land@lord.co" && row.signers[0].ip === undefined && row.signatures === undefined, row);
  const tok = async () => decodeURIComponent((await api("POST", `/submissions/${lf}/${row._id}/remind`, {}, T)).body.link.split("token=")[1]);
  const t1 = await tok();
  const seen1 = await api("GET", `/sign?token=${t1}`);
  check("signer sees the document", seen1.body.myTurn === true && seen1.body.answers[0].value === "Tia" && seen1.body.me.label === "Guarantor", seen1.body);
  check("altered link refused", (await api("GET", `/sign?token=${t1.slice(0, -2)}xx`)).status === 404 && (await api("GET", `/sign?token=${t1.replace(".0.", ".1.")}`)).status === 404);
  check("consent needed", (await api("POST", "/sign", { token: t1, name: "Gus G", method: "typed" })).status === 400);
  const two = await Promise.all([1, 2].map(() => api("POST", "/sign", { token: t1, name: "Gus G", method: "typed", consent: true })));
  // MongoDB updates one document atomically. FerretDB (a local stand-in) doesn't, so there only the repeat is checked.
  if (!process.env.TEST_NOT_ATOMIC) check("two clicks sign exactly once", two.map((x) => x.status).sort().join() === "200,409", two.map((x) => x.status));
  check("can't sign twice", two.some((x) => x.status === 200) && (await api("POST", "/sign", { token: t1, name: "Gus G", method: "typed", consent: true })).status === 409);
  const t2 = await tok();
  check("next signer completes it", (await api("POST", "/sign", { token: t2, name: "Lana Lord", method: "drawn", image: png, consent: true })).body.signStatus === "completed");
  const doneRow = (await api("GET", `/submissions/${lf}`, undefined, T)).body[0], doneView = (await api("GET", `/sign?token=${t1}`)).body;
  check("owner and signers see every signature", doneRow.signers[1].image === png && doneView.signers[1].image === png && doneView.signers[0].name === "Gus G", doneRow);
  check("no IP address or browser with signatures", !/"(ip|userAgent)"/.test(JSON.stringify([doneRow, doneView])));
  check("signed PDFs are gone", (await fetch(`${S.base}/api/sign/pdf?token=${t1}`)).status === 404 && (await fetch(`${S.base}/api/submissions/${lf}/${row._id}/signed.pdf`, { headers: { Authorization: `Bearer ${T}` } })).status === 404);
  const lcsv = await (await fetch(`${S.base}/api/submissions/${lf}/export.csv`, { headers: { Authorization: `Bearer ${T}` } })).text();
  check("CSV names the signer", lcsv.includes("Signed by Tia Tenant") && !lcsv.includes("base64"));
  await send(lf, { n: "Two", e: "g@x.co", s: { ...mine, method: "typed", image: "" } });
  const row2 = (await api("GET", `/submissions/${lf}`, undefined, T)).body.find((x) => x.answers.n === "Two");
  const t3 = decodeURIComponent((await api("POST", `/submissions/${lf}/${row2._id}/remind`, {}, T)).body.link.split("token=")[1]);
  check("declining stops the rest", (await api("POST", "/sign", { token: t3, decline: true, reason: "Wrong rent" })).body.signStatus === "declined" && (await api("POST", `/submissions/${lf}/${row2._id}/remind`, {}, T)).status === 400);
  check("signer without a valid address refused", (await api("POST", "/forms", { ...signForm, signers: [{ label: "X", email: "nope" }] }, T)).status === 400);
  // With email on, the first signer is written to straight away, with no answers in the message.
  const bb = await B.api("POST", "/auth/signup", { type: "business", companyName: "Mail Co", email: "m@mail.co", password: pw });
  await new Promise((r) => setTimeout(r, 400));
  const vt = JSON.stringify(brevoMails).match(/verify\?token=([\w-]+)/g).at(-1).split("=")[1];
  const mt = (await B.api("POST", "/auth/verify", { token: vt })).body.token;
  check("mail account ready", bb.status === 201 && !!mt);
  const mf = (await B.api("POST", "/forms", signForm, mt)).body._id;
  await B.api("POST", `/forms/${mf}/publish`, {}, mt);
  await B.api("POST", `/submissions/${mf}`, { answers: { n: "Secret tenant", e: "first@signer.co", s: mine } });
  await new Promise((r) => setTimeout(r, 800));
  const inv = brevoMails.filter((m) => JSON.stringify(m).includes("first@signer.co"));
  check("first signer gets the private link", inv.length === 1 && /#\/sign\?token=/.test(JSON.stringify(inv[0])) && !JSON.stringify(inv[0]).includes("Secret tenant"), inv);
  check("the second signer waits", !brevoMails.some((m) => JSON.stringify(m.to || "").includes("land@lord.co")));

  suite("v15: one sign-up, AI keys");
  const nu = await account(api, { type: "individual", email: "new@one.co", password: pw });
  check("new account hasn't chosen yet", nu.body.user.onboarded === false);
  check("choice is remembered", (await api("PUT", "/auth/settings", { onboarded: true }, nu.token)).body.user.onboarded === true);
  const nt = await account(api, { type: "individual", email: "newteam@one.co", password: pw });
  check("setting up a team makes them its admin", (await api("POST", "/auth/upgrade", { companyName: "One Team" }, nt.token)).body.user.onboarded === true);
  const gk = await api("PUT", "/auth/settings", { ai: { provider: "gemini", geminiKey: "AIzaSyA1234567890abcdefghij", geminiModel: "gemini-3.8-flash" } }, nu.token);
  check("Gemini key saved, never returned", gk.body.user.ai.hasGeminiKey && gk.body.user.hasAiApiKey && !JSON.stringify(gk.body).includes("AIzaSyA1234567890"), gk.body);
  check("AI ready with a Gemini key", (await api("GET", "/ai/budget", undefined, nu.token)).body.aiReady === true);
  check("wrong key type refused", (await api("PUT", "/auth/settings", { ai: { mistralKey: "sk-abcdefghijklmnopqrstuvwx" } }, nu.token)).body.code === "BAD_KEY_FORMAT");

  suite("v15: deleting accounts and companies");
  const gf = (await api("POST", "/forms", form("Mine"), nu.token)).body._id;
  await api("POST", `/forms/${gf}/publish`, {}, nu.token); await send(gf);
  check("delete needs the password", (await api("POST", "/auth/account/delete", { password: "wrong" }, nu.token)).status === 400);
  const pvw = (await api("GET", "/auth/account/delete-preview", undefined, nu.token)).body;
  check("preview counts what goes", pvw.workspace.forms === 1 && pvw.workspace.responses === 1, pvw);
  const gone = await api("POST", "/auth/account/delete", { password: pw }, nu.token);
  check("individual account deleted with its data", gone.status === 200 && gone.body.forms === 1 && gone.body.responses === 1, gone.body);
  check("session, sign-in and form are gone", (await api("GET", "/auth/me", undefined, nu.token)).status === 401 && (await api("POST", "/auth/login", { email: "new@one.co", password: pw })).status === 401 && (await api("GET", `/forms/${gf}`)).status === 404);
  check("the address can sign up again", (await account(api, { type: "individual", email: "new@one.co", password: pw })).status === 201);
  const left = await api("POST", "/auth/account/delete", { password: pw }, ed.token);
  check("a member's forms move to an admin", left.status === 200 && left.body.transferred === 2 && (await api("GET", `/forms/${af}`, undefined, T)).body.myAccess === "owner", left.body);
  check("the only admin can't just leave", (await api("POST", "/auth/account/delete", { password: pw }, T)).body.code === "SOLE_ADMIN");
  check("company delete needs its name", (await api("POST", "/company/delete", { name: "Nope", password: pw }, T)).status === 400);
  check("members can't delete the company", (await api("POST", "/company/delete", { name: "Fifteen Co", password: pw }, rv.token)).status === 403);
  const others = (await api("GET", "/admin/companies", undefined, root.body.token)).body.length;
  const cd = await api("POST", "/company/delete", { name: "Fifteen Co", password: pw }, T);
  check("company deleted", cd.status === 200 && cd.body.accounts === 3 && cd.body.forms >= 4, cd.body);
  check("its forms, people and links are gone", (await api("GET", `/forms/${lf}`)).status === 404 && (await api("GET", `/sign?token=${t1}`)).status === 404 && (await api("POST", "/auth/login", { email: "rv@f15.co", password: pw })).status === 401);
  const after = (await api("GET", "/admin/companies", undefined, root.body.token)).body;
  check("other companies are untouched", after.length === others - 1 && (await api("GET", `/forms/${fid}`)).status === 200);
  const one = after.find((c) => c.name === "One Team");
  check("platform team can delete a company", (await api("POST", `/admin/companies/${one._id}/delete`, { name: "One Team" }, root.body.token)).status === 200 && (await api("GET", "/auth/me", undefined, nt.token)).status === 401);
  }

  suite("platform admin");
  check("platform lists companies", (await api("GET", "/admin/companies", undefined, root.body.token)).status === 200);
} catch (e) {
  console.log("  FAIL suite crashed:", e.stack);
  counts().failures.push("crash: " + e.message);
} finally {
  S.stop(); V.stop(); B.stop(); brevo.close(); smtp.close(); await mongo.stop();
}

const { passed, failed, failures } = counts();
console.log(`\nResult: ${passed} passed, ${failed} failed`);
const record = { at: new Date().toISOString(), passed, failed, failures, node: process.version, commit: process.env.GITHUB_SHA || process.env.RENDER_GIT_COMMIT || null };
try {
  const file = new URL("./results.json", import.meta.url);
  const hist = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  hist.push(record);
  fs.writeFileSync(file, JSON.stringify(hist.slice(-50), null, 2));
} catch {}
process.exit(failed || !passed ? 1 : 0);
