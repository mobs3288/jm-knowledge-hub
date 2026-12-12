// Static security guardrails for Jetro Time Capsule.
// These checks complement the local end-to-end simulation. They protect the
// production SQL contract: RLS, private storage, server-side opening gates,
// immutable audit rows, and no video/audio scope creep.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const schema = read("migration/38_time_capsule.sql");
const admin = read("migration/39_time_capsule_admin.sql");
const page = read("src/pages/capsule.html");
const member = read("assets/time-capsule.js");
const adminUi = read("assets/time-capsule-admin.js");
const server = read("scripts/local_server.mjs");
const local = read("scripts/local_capsules.mjs");
const allSql = schema + "\n" + admin;
const allClient = [page, member, adminUi].join("\n");

let passed = 0;
function test(name, fn) {
  fn();
  console.log("ok  ", name);
  passed += 1;
}

test("all Time Capsule tables have RLS enabled and direct grants revoked", () => {
  const tables = [
    "time_capsule_settings", "capsules", "capsule_members",
    "capsule_eligible_members", "capsule_contributions", "capsule_images",
    "capsule_audit_logs", "capsule_reports", "capsule_notifications",
    "capsule_reminders", "capsule_admin_permissions",
    "capsule_admin_scopes", "capsule_access_requests",
  ];
  for (const table of tables) {
    assert.ok(schema.includes(`create table if not exists public.${table}`), `${table} must exist`);
    assert.ok(schema.includes(`alter table public.${table} enable row level security`), `${table} must enable RLS`);
    assert.ok(schema.includes(`revoke all on public.${table} from public, anon, authenticated`), `${table} direct access must be revoked`);
    assert.equal(
      new RegExp(`grant\\s+(select|insert|update|delete)[^;]*\\s+on\\s+public\\.${table}\\s+to`).test(schema),
      false,
      `${table} must not be granted directly to clients`
    );
  }
});

test("sealed content is gated by opened_at on the backend", () => {
  assert.match(schema, /create or replace function public\.capsule_can_read_contents/);
  assert.match(schema, /if v_capsule\.opened_at is null or v_capsule\.status not in \('opened','archived'\) then\s+return false/);
  assert.match(schema, /create or replace function public\.capsule_get_contents/);
  assert.match(schema, /if not public\.capsule_can_read_contents\(p_id, auth\.uid\(\)\) then/);
  assert.match(schema, /raise exception 'Capsule masih tersegel/);
});

test("scheduled opening uses trusted server time and a scheduled job", () => {
  assert.match(schema, /scheduled_opening_at <= now\(\)/);
  assert.match(schema, /opening_reason = 'Terbuka otomatis sesuai jadwal'/);
  assert.match(admin, /cron\.schedule\('capsule-lifecycle', '\* \* \* \* \*'/);
  assert.match(admin, /cron\.schedule\('capsule-notifications', '15 \* \* \* \*'/);
  assert.match(admin, /capsule_process_lifecycle/);
});

test("manual opening and rescheduling require a reason and an audit record", () => {
  assert.match(admin, /create or replace function public\.capsule_admin_open/);
  assert.match(admin, /Alasan pembukaan wajib diisi/);
  assert.match(admin, /admin_manual_open/);
  assert.match(admin, /create or replace function public\.capsule_admin_reschedule/);
  assert.match(admin, /Alasan perubahan jadwal wajib diisi/);
  assert.match(admin, /admin_opening_reschedule/);
  assert.match(admin, /admin_milestone_confirm/);
});

test("audit logs are append-only", () => {
  assert.match(schema, /create or replace function public\.capsule_audit_immutable/);
  assert.match(schema, /raise exception 'Audit log Time Capsule bersifat append-only\.'/);
  assert.match(schema, /before update or delete on public\.capsule_audit_logs/);
  assert.match(admin, /create or replace function public\.capsule_admin_audit_logs/);
});

test("capsule storage bucket is private and path-authorized", () => {
  assert.match(schema, /'jetro-capsule',\s*'jetro-capsule',\s*false,/);
  assert.match(schema, /create policy "jetro_capsule_read"/);
  assert.match(schema, /create policy "jetro_capsule_insert"/);
  assert.match(schema, /create policy "jetro_capsule_update"/);
  assert.match(schema, /create policy "jetro_capsule_delete"/);
  assert.match(schema, /public\.capsule_can_read_storage\(name\)/);
  assert.match(schema, /public\.capsule_can_write_storage\(name\)/);
  assert.match(schema, /public\.capsule_can_delete_storage\(name\)/);
  assert.match(local, /capsuleCanReadStoragePath/);
  assert.match(local, /capsuleCanWriteStoragePath/);
  assert.match(server, /detectImageMime/);
  assert.match(server, /bucket === "jetro-capsule"/);
});

test("personal capsule content requires approved exceptional access", () => {
  assert.match(schema, /create or replace function public\.capsule_exception_active/);
  assert.match(schema, /create or replace function public\.capsule_request_exception/);
  assert.match(admin, /create or replace function public\.capsule_admin_decide_access/);
  assert.match(admin, /Hanya owner yang dapat menyetujui exceptional access/);
  assert.match(schema, /capsule\.type = 'personal'[\s\S]{0,400}capsule_exception_active/);
  assert.match(admin, /personal capsule memerlukan exceptional access yang disetujui untuk moderasi/i);
});

test("batch-scoped admin permissions are enforced in SQL", () => {
  assert.match(schema, /create table if not exists public\.capsule_admin_scopes/);
  assert.match(schema, /create or replace function public\.capsule_has_permission/);
  assert.match(schema, /s\.batch_id = coalesce\(v_batch, ''\)/);
  assert.match(admin, /Capsule berada di luar scope admin kamu/);
  assert.match(admin, /create or replace function public\.capsule_admin_set_scope/);
});

test("server-side reminder cooldown exists", () => {
  assert.match(schema, /create table if not exists public\.capsule_reminders/);
  assert.match(admin, /reminder_cooldown_hours/);
  assert.match(admin, /last_reminder_at > now\(\) - \(v_cooldown \|\| ' hours'\)::interval/);
  assert.match(local, /skipped_cooldown/);
});

test("video and audio are outside the implementation", () => {
  assert.equal(/\b(video|audio)\b/i.test(allSql), false, "schema must not add video/audio fields");
  assert.equal(/\b(video|audio)\b/i.test(allClient), false, "client must not implement video/audio");
});

test("no service-role key or hardcoded production URL reaches the client", () => {
  for (const source of [page, member, adminUi, server, local]) {
    assert.equal(/SUPABASE_SERVICE_ROLE_KEY/.test(source), false);
    assert.equal(/service_role\s*[:=]/.test(source), false);
    assert.equal(/https:\/\/[a-z0-9-]+\.supabase\.co/i.test(source), false);
  }
});

test("the page is integrated into the existing shell, auth and navigation", () => {
  assert.match(page, /@component components\/sidebar\.html/);
  assert.match(page, /@component components\/topbar\.html/);
  assert.match(read("src/js/capsule.js"), /jmhub\.auth/);
  assert.match(page, /assets\/time-capsule\.js/);
  assert.match(page, /js\/capsule\.js/);
  const jh = read("src/pages/jh.html");
  assert.match(jh, /href="capsule\.html"/);
  const app = read("src/js/app.js");
  assert.match(app, /key:"time_capsule"/);
  const adminPage = read("src/pages/admin.html");
  assert.match(adminPage, /data-tab="capsule"/);
  assert.match(adminPage, /assets\/time-capsule-admin\.js/);
});

console.log(`\nTime Capsule security checks: ${passed} passed.`);
