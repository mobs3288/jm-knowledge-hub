// Static verification of the Whistle feature: public link-only wall, private
// inbox, RPC-only data access, Supabase Storage bucket, and admin link directory.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");

for (const file of [
  "src/pages/whistle.html",
  "src/pages/whistle-app.html",
  "assets/whistle-core.js",
  "assets/whistle-public.js",
  "assets/whistle-public.css",
  "assets/whistle-app.js",
  "assets/whistle-app.css",
  "migration/27_whistle.sql",
]) {
  assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} must exist`);
}

const publicHtml = read("src", "pages", "whistle.html");
const publicJs = read("assets", "whistle-public.js");
const publicCss = read("assets", "whistle-public.css");
const appHtml = read("src", "pages", "whistle-app.html");
const appJs = read("assets", "whistle-app.js");
const appCss = read("assets", "whistle-app.css");
const core = read("assets", "whistle-core.js");
const sql = read("migration", "27_whistle.sql");
const adminHtml = read("src", "pages", "admin.html");
const adminJs = read("src", "js", "admin.js");
const template = read("src", "pages", "index.html");
const appShell = read("src", "js", "app.js");
const pages = read(".github", "workflows", "pages.yml");

// Public page is anonymous and reads only the public RPC.
assert.ok(publicHtml.includes("assets/whistle-public.js"));
assert.ok(publicHtml.includes("assets/whistle-core.js"));
assert.ok(!publicHtml.includes("jmhub.auth"), "public page must not read the private auth session");
assert.ok(publicJs.includes("get_whistle_public"));
assert.ok(publicJs.includes("submit_whistle_message"));
assert.ok(!publicJs.includes("get_whistle_inbox"), "public page must not call the private inbox RPC");
assert.ok(publicJs.includes("whistle_campaign_id") || publicJs.includes("p_campaign_id"));
assert.ok(publicCss.includes(".w-wall-grid"), "public wall layout must exist");

// Private app requires the shared hub session and the member RPC.
assert.ok(appHtml.includes("assets/whistle-app.js"));
assert.ok(appJs.includes("get_whistle_inbox"));
assert.ok(appJs.includes("whistle_save_campaign"));
assert.ok(appJs.includes("whistle_set_active"));
assert.ok(appJs.includes("whistle_set_message_status"));
assert.ok(appJs.includes("uploadObject"), "campaign photo must use the Supabase Storage upload helper");
assert.ok(core.includes("/storage/v1/object/"));
assert.ok(core.includes("jetro-whistle"));
assert.ok(appCss.includes(".wa-gate"), "private app needs a login gate");

// Link-only rule: the public page is surfaced only in the admin link directory.
assert.ok(!template.includes('href="whistle.html"'), "app picker must not link the public wall");
assert.ok(!appShell.includes('"whistle.html"'), "hub runtime must not link the public wall");
assert.ok(template.includes('id="appChoiceGrid"'), "app picker must render a dynamic catalog grid");
assert.ok(appShell.includes("whistle-app.html"), "app picker catalog must link the private inbox");
assert.ok(appShell.includes("Jetro Whistle"), "app picker must use the Jetro Whistle brand");
assert.ok(adminJs.includes("Whistle — Dinding publik"));
assert.ok(adminJs.includes("whistle.html"));
assert.ok(adminJs.includes("data-act=\"qr-link\""));
assert.ok(adminJs.includes("Verifikasi sertifikat"), "admin links must include existing public links");

// Settings live in the Admin Module, not only in the Whistle inbox.
assert.ok(adminHtml.includes('data-tab="whistle"'), "Admin Module must have a Whistle tab");
assert.ok(adminHtml.includes('id="tab-whistle"'));
assert.ok(adminHtml.includes('id="whistleDialog"'));
assert.ok(adminJs.includes("function renderWhistle"));
assert.ok(adminJs.includes("function openWhistleEditor"));
assert.ok(adminJs.includes("whistle_save_campaign"));
assert.ok(adminJs.includes("whistle_set_active"));
assert.ok(adminJs.includes("function uploadWhistlePhoto"));
assert.ok(adminJs.includes("ownerLocked"), "Admin UI must lock owner into Whistle app access");
assert.ok(adminJs.includes('key === "whistle_app" && !roles.includes("owner")'), "saving Whistle access must keep owner");
assert.ok(!adminJs.includes("whCloses"), "Admin campaign editor must not expose a deadline input");
assert.ok(!appJs.includes("wcCloses"), "Whistle inbox campaign editor must not expose a deadline input");
assert.ok(publicJs.includes("tanpa batas"), "public campaign must show that submissions are open-ended");
assert.ok(appShell.includes('if(role==="owner")return true'), "owner must bypass app-picker role restrictions");
assert.ok(appJs.includes('profile.role !== "owner"'), "owner must bypass Whistle Inbox role restrictions");

const ownerSql = read("migration", "29_whistle_owner_access.sql");
assert.ok(ownerSql.includes("update public.app_flags"), "migration must repair existing Whistle roles");
assert.ok(ownerSql.includes("'whistle_app'"));
assert.ok(ownerSql.includes("'owner'"));

const noDeadlineSql = read("migration", "30_whistle_no_deadline.sql");
assert.ok(noDeadlineSql.includes("set closes_at = null"), "migration must clear legacy Whistle deadlines");
assert.ok(noDeadlineSql.includes("trg_whistle_no_deadline"), "migration must prevent new Whistle deadlines");

const reopenSql = read("migration", "31_whistle_reopen_active.sql");
assert.ok(reopenSql.includes("set is_open = true"), "migration must reopen the active campaign after removing the deadline");

// Database + storage security.
assert.ok(sql.includes("create table if not exists public.whistle_campaigns"));
assert.ok(sql.includes("create table if not exists public.whistle_messages"));
assert.ok(sql.includes("alter table public.whistle_campaigns enable row level security"));
assert.ok(sql.includes("alter table public.whistle_messages enable row level security"));
assert.ok(sql.includes("revoke all on public.whistle_campaigns from public, anon, authenticated"));
assert.ok(sql.includes("revoke all on public.whistle_messages from public, anon, authenticated"));
assert.ok(sql.includes("status = 'published'"), "public RPC must filter published messages");
assert.ok(sql.includes("grant execute on function public.get_whistle_public(integer) to anon, authenticated"));
assert.ok(sql.includes("grant execute on function public.submit_whistle_message"));
assert.ok(sql.includes("grant execute on function public.get_whistle_inbox() to authenticated"));
assert.ok(sql.includes("whistle_one_active"), "only one campaign may be active");
assert.ok(sql.includes("'jetro-whistle'"));
assert.ok(sql.includes("public.is_hub_admin()"), "storage writes must require admin");
assert.ok(sql.includes("'whistle_app'"), "Whistle app flag must be seeded");

// No privileged keys in any browser asset.
for (const text of [publicJs, appJs, core, adminJs, publicHtml, appHtml]) {
  assert.ok(!/service_role/i.test(text), "frontend must never contain a service_role key");
  assert.ok(!/SUPABASE_SERVICE_ROLE_KEY/.test(text));
}

// Deployment publishes the two shells and their assets from dist/.
assert.ok(pages.includes("test -f dist/whistle.html"));
assert.ok(pages.includes("test -f dist/whistle-app.html"));
assert.ok(pages.includes("path: dist"));

console.log("Whistle check OK: public link-only wall, private inbox, RPC-only tables, bucket, and admin link directory verified.");
