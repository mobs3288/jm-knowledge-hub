// Verify announcement wiring across migration, Admin, Knowledge Hub, Jetro Hub,
// the shared data module, and the local simulation server.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

const migration = read("migration/40_announcements.sql");
for (const marker of [
  "create table if not exists public.announcements",
  "create table if not exists public.announcement_reads",
  "public.is_hub_admin()",
  "public.can_access_hub()",
  "admin_announcement_stats",
  "announcement_reads_own",
  "supabase_realtime",
]) {
  assert.ok(migration.includes(marker), `migration/40_announcements.sql must contain ${marker}`);
}

const core = read("assets/announcements-core.js");
for (const marker of [
  "JetroAnnouncements",
  "createClient",
  "markAllRead",
  "dismissAll",
  "snapshot",
  "/rest/v1/announcement_reads",
]) {
  assert.ok(core.includes(marker), `assets/announcements-core.js must contain ${marker}`);
}

const adminHtml = read("src/pages/admin.html");
assert.ok(adminHtml.includes('data-tab="announcements"'), "admin.html must contain the announcements tab");
assert.ok(adminHtml.includes('id="tab-announcements"'), "admin.html must contain tab-announcements");
assert.ok(adminHtml.includes('id="annDialog"'), "admin.html must contain the announcement editor dialog");
assert.ok(adminHtml.includes('id="annTitle"') && adminHtml.includes('id="annBody"'), "admin editor must have title and body fields");

const adminJs = read("src/js/admin.js");
for (const marker of [
  "renderAnnouncements",
  "openAnnEditor",
  "saveAnnouncement",
  "deleteAnnouncement",
  "refreshAnnouncements",
  "admin_announcement_stats",
  "/rest/v1/announcements",
]) {
  assert.ok(adminJs.includes(marker), `admin.js must contain ${marker}`);
}

const index = read("src/pages/index.html");
assert.ok(index.includes('data-nav="announcements"'), "index.html must contain the announcements nav item");
assert.ok(index.includes('id="annCount"'), "index.html must contain the unread counter");
assert.ok(index.includes("assets/announcements-core.js"), "index.html must load the announcements data module");

const appJs = read("src/js/app.js");
for (const marker of [
  "viewAnnouncements",
  "loadAnnouncements",
  "announcementStrip",
  "markAllRead",
  "dismissAll",
  "JetroAnnouncements",
  "esc(a.title)",
  "esc(a.body)",
]) {
  assert.ok(appJs.includes(marker), `app.js must contain ${marker}`);
}

const jh = read("src/pages/jh.html");
for (const marker of [
  'id="jhAnnBell"',
  'id="jhAnnDot"',
  'id="jhAnnBoard"',
  'id="jhAnnDialog"',
  'id="jhAnnTabHistory"',
  "assets/announcements-core.js",
]) {
  assert.ok(jh.includes(marker), `jh.html must contain ${marker}`);
}

const jhJs = read("src/js/jh.js");
for (const marker of [
  "annLoad",
  "annRender",
  "markAllRead",
  "dismissAll",
  "escAnn(a.title)",
  "escAnn(a.body)",
  "memberApi(path,opts)",
]) {
  assert.ok(jhJs.includes(marker), `jh.js must contain ${marker}`);
}

const runner = read("src/pages/runner.html");
for (const marker of ['id="rnAnnBell"', 'id="rnAnnDot"', "assets/announcements-core.js"]) {
  assert.ok(runner.includes(marker), `runner.html must contain ${marker}`);
}
const runnerJs = read("src/js/runner.js");
for (const marker of ["openAnnouncements", "annRenderPanel", "annCard", "requestFull", "markAllRead", "dismissAll"]) {
  assert.ok(runnerJs.includes(marker), `runner.js must contain ${marker}`);
}

const whistleApp = read("src/pages/whistle-app.html");
for (const marker of ['id="waAnnBell"', 'id="waAnnDot"', 'id="waAnnDialog"', "assets/announcements-core.js"]) {
  assert.ok(whistleApp.includes(marker), `whistle-app.html must contain ${marker}`);
}
const whistleJs = read("assets/whistle-app.js");
for (const marker of ["openAnnDialog", "annRenderPanel", "annCard", "markAllRead", "dismissAll", "memberFetch(path, opts)"]) {
  assert.ok(whistleJs.includes(marker), `assets/whistle-app.js must contain ${marker}`);
}

const localServer = read("scripts/local_server.mjs");
for (const marker of [
  'subPath === "/announcements"',
  'subPath === "/announcement_reads"',
  "admin_announcement_stats",
]) {
  assert.ok(localServer.includes(marker), `local_server.mjs must contain ${marker}`);
}

console.log("Announcements check OK: migration, Admin, Knowledge Hub, Jetro Hub, and local server wiring verified.");
