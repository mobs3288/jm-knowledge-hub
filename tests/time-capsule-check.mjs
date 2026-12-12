// End-to-end verification for Jetro Time Capsule against the local simulation.
// Covers member flows, sealed-content security, private storage, admin opening,
// contribution tracking, reminders, settings, audit and scoped permissions.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createLocalServer } from "../scripts/local_server.mjs";
import { LOCAL_PASSWORD } from "../scripts/local_fixtures.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const DIST = path.join(ROOT, "dist");
const ANON = "local-dev-anon-key";

if (!fs.existsSync(path.join(DIST, "capsule.html"))) {
  const env = { ...process.env, APP_ENV: "local" };
  delete env.SUPABASE_URL;
  delete env.SUPABASE_ANON_KEY;
  execFileSync("python", ["build.py", "--env", "local"], { cwd: ROOT, stdio: "ignore", env });
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log("ok  ", name);
  passed += 1;
}

const tmpDb = path.join(os.tmpdir(), `jmhub-capsule-test-${Date.now()}.json`);
const { server, store } = createLocalServer({ dbPath: tmpDb, root: DIST });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function api(p, opts = {}, token = "") {
  const headers = { apikey: ANON, ...(opts.headers || {}) };
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(base + p, { ...opts, headers });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, ok: res.ok, json, text };
}

async function login(email, password = LOCAL_PASSWORD) {
  const r = await api("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  assert.equal(r.status, 200, `login failed for ${email}: ${r.text}`);
  return r.json.access_token;
}

async function rpc(token, name, body = {}) {
  return api("/rest/v1/rpc/" + name, { method: "POST", body: JSON.stringify(body) }, token);
}

const tokens = {};
const uid = {};
for (const email of ["owner@local.test", "admin@local.test", "maintainer@local.test", "viewer@local.test"]) {
  tokens[email] = await login(email);
  const sess = JSON.parse(Buffer.from(tokens[email].split(".")[2], "base64url").toString("utf8"));
  uid[email] = sess.sub;
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

function storedPath(...parts) {
  return parts.map((part) => encodeURIComponent(part)).join("/");
}

async function uploadImage(token, storagePath, buffer = PNG, mime = "image/png", declared = mime) {
  return api("/storage/v1/object/jetro-capsule/" + storedPath(...storagePath.split("/")), {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": declared },
    body: buffer,
  });
}

try {
  await test("serves the Time Capsule page and admin script", async () => {
    for (const p of ["/capsule.html", "/css/capsule.css", "/js/capsule.js", "/assets/time-capsule.js", "/assets/time-capsule-admin.js"]) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, `${p} should return 200`);
    }
    assert.ok((await (await fetch(base + "/capsule.html")).text()).includes("Jetro Time Capsule"));
    assert.ok((await (await fetch(base + "/admin.html")).text()).includes("assets/time-capsule-admin.js"));
  });

  await test("discovery hides another member's private personal capsule", async () => {
    const list = await rpc(tokens["viewer@local.test"], "capsule_list", { p_scope: "all" });
    assert.equal(list.status, 200);
    const titles = list.json.capsules.map((c) => c.title);
    assert.ok(!titles.some((t) => t.includes("Surat untuk Diriku")), "owner personal capsule must stay private");
    const ownerList = await rpc(tokens["owner@local.test"], "capsule_list", { p_scope: "all" });
    const personal = ownerList.json.capsules.find((c) => c.type === "personal");
    assert.ok(personal, "owner must see their own personal capsule");
    const viewerGet = await rpc(tokens["viewer@local.test"], "capsule_get", { p_id: personal.id });
    assert.equal(viewerGet.status, 403);
    const viewerContents = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: personal.id });
    assert.equal(viewerContents.status, 403);
  });

  await test("batch capsule metadata is visible but sealed contents are blocked", async () => {
    const list = await rpc(tokens["viewer@local.test"], "capsule_list", { p_scope: "batch" });
    assert.equal(list.status, 200);
    const batch = list.json.capsules[0];
    assert.ok(batch, "batch capsule should be discoverable");
    assert.equal(batch.type, "batch");
    const get = await rpc(tokens["viewer@local.test"], "capsule_get", { p_id: batch.id });
    assert.equal(get.status, 200);
    assert.ok(get.json.participation.eligible >= 80, "batch participation must use the full roster");
    assert.equal(get.json.can_contribute, true);
    const contents = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: batch.id });
    assert.equal(contents.status, 403, "sealed contents must be rejected by the backend");
  });

  await test("member can contribute, and draft is tracked separately from submitted", async () => {
    const list = await rpc(tokens["viewer@local.test"], "capsule_list", { p_scope: "batch" });
    const batch = list.json.capsules[0];
    const draft = await rpc(tokens["viewer@local.test"], "capsule_contribute", {
      p_capsule_id: batch.id,
      p_content: "Draft kenangan uji.",
      p_submit: false,
    });
    assert.equal(draft.status, 200);
    assert.equal(draft.json.status, "draft");
    const submitted = await rpc(tokens["viewer@local.test"], "capsule_contribute", {
      p_capsule_id: batch.id,
      p_content: "Kenangan uji yang dikirim.",
      p_submit: true,
    });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.json.status, "submitted");
    const join = await rpc(tokens["admin@local.test"], "capsule_admin_participation", { p_id: batch.id });
    assert.equal(join.status, 200);
    const row = join.json.members.find((m) => m.profile_id === uid["viewer@local.test"]);
    assert.equal(row.status, "submitted");
    assert.ok(row.submitted_at);
    assert.ok(join.json.totals.eligible >= 80);
    assert.ok(join.json.totals.contributed >= 3);
  });

  await test("admin reminders use cooldown and never impersonate a contribution", async () => {
    const list = await rpc(tokens["admin@local.test"], "capsule_admin_list", { p_filters: { type: "batch" } });
    const batch = list.json.items.find((c) => c.status === "accepting");
    const first = await rpc(tokens["admin@local.test"], "capsule_admin_send_reminders", { p_id: batch.id });
    assert.equal(first.status, 200);
    assert.ok(first.json.sent >= 1);
    assert.ok(first.json.skipped_no_account > 0);
    const second = await rpc(tokens["admin@local.test"], "capsule_admin_send_reminders", { p_id: batch.id });
    assert.equal(second.status, 200);
    assert.equal(second.json.sent, 0);
    assert.ok(second.json.skipped_cooldown >= 1);
    const forbidden = await rpc(tokens["viewer@local.test"], "capsule_admin_send_reminders", { p_id: batch.id });
    assert.equal(forbidden.status, 403);
  });

  await test("private image upload validates content, stays private, and seals", async () => {
    const created = await rpc(tokens["viewer@local.test"], "capsule_create", {
      p_payload: {
        title: "Smoke Personal Capsule",
        description: "Private memory for storage tests.",
        type: "personal",
        category: "Surat pribadi",
        visibility: "private",
        opening_type: "milestone",
        milestone_name: "Smoke milestone",
        contribution_deadline: new Date(Date.now() + 86400000).toISOString(),
        contributions_enabled: true,
        max_images_per_contribution: 4,
      },
    });
    assert.equal(created.status, 200, created.text);
    const capsuleId = created.json.id;
    const contribution = await rpc(tokens["viewer@local.test"], "capsule_contribute", {
      p_capsule_id: capsuleId,
      p_content: "Private image and letter.",
      p_submit: false,
    });
    assert.equal(contribution.status, 200);
    const storagePath = `${capsuleId}/${uid["viewer@local.test"]}/${contribution.json.id}/photo.png`;
    const thumbPath = `${capsuleId}/${uid["viewer@local.test"]}/${contribution.json.id}/thumbs/photo.png`;
    const bad = await uploadImage(tokens["viewer@local.test"], storagePath, Buffer.from("not an image"), "image/png");
    assert.equal(bad.status, 400, "fake image bytes must be rejected");
    const upload = await uploadImage(tokens["viewer@local.test"], storagePath);
    assert.equal(upload.status, 200, upload.text);
    const thumb = await uploadImage(tokens["viewer@local.test"], thumbPath);
    assert.equal(thumb.status, 200, thumb.text);
    const register = await rpc(tokens["viewer@local.test"], "capsule_register_image", {
      p_contribution_id: contribution.json.id,
      p_storage_path: storagePath,
      p_thumb_path: thumbPath,
      p_original_filename: "photo.png",
      p_mime_type: "image/png",
      p_file_size: PNG.length,
      p_width: 1,
      p_height: 1,
      p_caption: "Private photo",
      p_display_order: 0,
    });
    assert.equal(register.status, 200, register.text);
    const submitted = await rpc(tokens["viewer@local.test"], "capsule_contribute", {
      p_capsule_id: capsuleId,
      p_content: "Private image and letter.",
      p_submit: true,
    });
    assert.equal(submitted.status, 200);
    const sealed = await rpc(tokens["viewer@local.test"], "capsule_publish", { p_id: capsuleId, p_seal: true });
    assert.equal(sealed.status, 200);
    assert.equal(sealed.json.status, "sealed");

    const direct = await api("/storage/v1/object/jetro-capsule/" + storedPath(...storagePath.split("/")), {}, tokens["viewer@local.test"]);
    assert.equal(direct.status, 403, "private bucket object must not be readable without a signed URL");
    const publicTry = await fetch(base + "/storage/v1/object/public/jetro-capsule/" + storedPath(...storagePath.split("/")));
    assert.equal(publicTry.status, 404, "capsule bucket must not be public");
    const sign = await api("/storage/v1/object/sign/jetro-capsule", {
      method: "POST",
      body: JSON.stringify({ expiresIn: 900, paths: [storagePath] }),
    }, tokens["viewer@local.test"]);
    assert.equal(sign.status, 200);
    assert.ok(sign.json[0].error, "sealed own image must not be signable before opening");
    const guessed = await api("/storage/v1/object/sign/jetro-capsule", {
      method: "POST",
      body: JSON.stringify({ expiresIn: 900, paths: ["00000000-0000-4000-8000-000000000001/cover/guessed.png"] }),
    }, tokens["viewer@local.test"]);
    assert.equal(guessed.status, 200);
    assert.ok(guessed.json[0].error, "guessed storage paths must not be signable");

    store.get().capsule_test_ids = { personal: capsuleId, contribution: contribution.json.id, storagePath };
  });

  await test("personal capsule is locked even for the creator until the milestone opens", async () => {
    const { personal } = store.get().capsule_test_ids;
    const sealedRead = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: personal });
    assert.equal(sealedRead.status, 403);
    const ownerRead = await rpc(tokens["owner@local.test"], "capsule_get_contents", { p_id: personal });
    assert.equal(ownerRead.status, 403, "owner must not bypass a sealed personal capsule");
    const adminRead = await rpc(tokens["admin@local.test"], "capsule_get_contents", { p_id: personal });
    assert.equal(adminRead.status, 403, "admin must not bypass a sealed personal capsule");
    const grant = await rpc(tokens["owner@local.test"], "capsule_admin_set_permission", {
      p_profile_id: uid["admin@local.test"],
      p_permission: "exceptional_access",
      p_batch_id: "",
      p_granted: true,
    });
    assert.equal(grant.status, 200);
    const request = await rpc(tokens["admin@local.test"], "capsule_request_exception", {
      p_capsule_id: personal,
      p_reason: "Recovery review requested for a private capsule.",
    });
    assert.equal(request.status, 200);
    const approve = await rpc(tokens["owner@local.test"], "capsule_admin_decide_access", {
      p_id: request.json.id,
      p_approve: true,
      p_hours: 2,
      p_note: "Approved for smoke recovery review.",
    });
    assert.equal(approve.status, 200);
    const stillSealed = await rpc(tokens["admin@local.test"], "capsule_get_contents", { p_id: personal });
    assert.equal(stillSealed.status, 403, "exceptional access must not bypass the opening gate");
    const preOpenSign = await api("/storage/v1/object/sign/jetro-capsule", {
      method: "POST",
      body: JSON.stringify({ expiresIn: 900, paths: [store.get().capsule_test_ids.storagePath] }),
    }, tokens["admin@local.test"]);
    assert.ok(preOpenSign.json[0].error, "exceptional access must not sign sealed personal images");
    const confirm = await rpc(tokens["admin@local.test"], "capsule_admin_confirm_milestone", {
      p_id: personal,
      p_reason: "Smoke milestone confirmed.",
    });
    assert.equal(confirm.status, 200);
    const open = await rpc(tokens["admin@local.test"], "capsule_admin_open", {
      p_id: personal,
      p_reason: "Smoke milestone opening.",
    });
    assert.equal(open.status, 200);
    const creator = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: personal });
    assert.equal(creator.status, 200);
    assert.equal(creator.json.contributions.length, 1);
    assert.equal(creator.json.contributions[0].images.length, 1);
    const admin = await rpc(tokens["admin@local.test"], "capsule_get_contents", { p_id: personal });
    assert.equal(admin.status, 200, "approved exceptional access should work after opening");
    const owner = await rpc(tokens["owner@local.test"], "capsule_get_contents", { p_id: personal });
    assert.equal(owner.status, 403, "owner does not automatically read another member's personal content");
    const { storagePath } = store.get().capsule_test_ids;
    const sign = await api("/storage/v1/object/sign/jetro-capsule", {
      method: "POST",
      body: JSON.stringify({ expiresIn: 900, paths: [storagePath] }),
    }, tokens["viewer@local.test"]);
    assert.equal(sign.status, 200);
    assert.ok(sign.json[0].signedURL, "creator should receive a signed URL after opening");
    const signedUrl = base + "/storage/v1" + sign.json[0].signedURL;
    const image = await fetch(signedUrl);
    assert.equal(image.status, 200);
    const imageBytes = Buffer.from(await image.arrayBuffer());
    assert.deepEqual(imageBytes, PNG);
    const tampered = await fetch(signedUrl.replace(/token=[^&]+/, "token=tampered"));
    assert.equal(tampered.status, 403);
  });

  await test("admin dashboard, filters, metadata edit, audit and archive/restore work", async () => {
    const overview = await rpc(tokens["admin@local.test"], "capsule_admin_overview");
    assert.equal(overview.status, 200);
    assert.ok(overview.json.counts.total >= 4);
    assert.ok(overview.json.permissions.manage_capsules);
    const batchList = await rpc(tokens["admin@local.test"], "capsule_admin_list", {
      p_filters: { type: "batch" },
    });
    assert.equal(batchList.status, 200);
    const batch = batchList.json.items[0];
    assert.ok(batch);
    const update = await rpc(tokens["admin@local.test"], "capsule_admin_update", {
      p_id: batch.id,
      p_payload: { featured: true, description: "Updated by admin smoke test." },
      p_reason: "Admin metadata update smoke test.",
    });
    assert.equal(update.status, 200);
    assert.equal(update.json.featured, true);

    const personalList = await rpc(tokens["admin@local.test"], "capsule_admin_list", {
      p_filters: { search: "Smoke Personal", type: "personal" },
    });
    assert.equal(personalList.status, 200);
    assert.equal(personalList.json.total, 1);
    const personal = personalList.json.items[0];
    const archive = await rpc(tokens["admin@local.test"], "capsule_admin_set_status", {
      p_id: personal.id,
      p_status: "archived",
      p_reason: "Archive smoke test.",
    });
    assert.equal(archive.status, 200);
    assert.equal(archive.json.status, "archived");
    const restore = await rpc(tokens["admin@local.test"], "capsule_admin_set_status", {
      p_id: personal.id,
      p_status: "opened",
      p_reason: "Restore smoke test.",
    });
    assert.equal(restore.status, 200);
    assert.equal(restore.json.status, "opened");
    const audit = await rpc(tokens["owner@local.test"], "capsule_admin_audit_logs", { p_limit: 100, p_offset: 0 });
    assert.equal(audit.status, 200);
    assert.ok(audit.json.items.some((a) => a.action === "admin_capsule_update"));
    assert.ok(audit.json.items.some((a) => a.action === "admin_status_change"));
    assert.ok(audit.json.items.some((a) => a.action === "exception_approved"));
  });

  await test("viewer cannot call admin RPCs or change opening conditions", async () => {
    for (const name of ["capsule_admin_overview", "capsule_admin_list", "capsule_admin_reports", "capsule_admin_settings_get"]) {
      const r = await rpc(tokens["viewer@local.test"], name, {});
      assert.equal(r.status, 403, `${name} must be admin-only`);
    }
    const { personal } = store.get().capsule_test_ids;
    const reschedule = await rpc(tokens["viewer@local.test"], "capsule_admin_reschedule", {
      p_id: personal,
      p_opening_type: "manual",
      p_scheduled_opening_at: null,
      p_milestone_name: null,
      p_reason: "Trying to bypass.",
    });
    assert.equal(reschedule.status, 403);
  });

  await test("settings, app flag and audit history are protected", async () => {
    const settings = await rpc(tokens["owner@local.test"], "capsule_admin_settings_get");
    assert.equal(settings.status, 200);
    assert.ok(settings.json.settings.max_image_bytes >= 1024);
    const update = await rpc(tokens["owner@local.test"], "capsule_admin_settings_update", {
      p_settings: { max_images_per_contribution: 10, feature_enabled: false },
      p_reason: "Smoke settings update.",
    });
    assert.equal(update.status, 200);
    const disabled = await rpc(tokens["viewer@local.test"], "capsule_list", { p_scope: "all" });
    assert.equal(disabled.status, 403);
    const enable = await rpc(tokens["owner@local.test"], "capsule_admin_settings_update", {
      p_settings: { max_images_per_contribution: 12, feature_enabled: true },
      p_reason: "Re-enable after smoke settings update.",
    });
    assert.equal(enable.status, 200);
    const list = await rpc(tokens["viewer@local.test"], "capsule_list", { p_scope: "all" });
    assert.equal(list.status, 200);
    const audit = await rpc(tokens["owner@local.test"], "capsule_admin_audit_logs", { p_limit: 100, p_offset: 0 });
    assert.ok(audit.json.items.some((a) => a.action === "admin_settings_update"));
  });

  await test("batch, collaborative, and event capsules can be created and joined", async () => {
    const batchCreate = await rpc(tokens["admin@local.test"], "capsule_create", {
      p_payload: {
        title: "Smoke Batch Capsule",
        description: "Batch capsule created by the admin smoke test.",
        type: "batch",
        batch_id: "2026-b2",
        batch_label: "JETRO ROADSTER 2026 Batch 2",
        opening_type: "scheduled",
        scheduled_opening_at: new Date(Date.now() + 90 * 86400000).toISOString(),
        contribution_deadline: new Date(Date.now() + 10 * 86400000).toISOString(),
        contributions_enabled: true,
        visibility: "batch",
      },
    });
    assert.equal(batchCreate.status, 200, batchCreate.text);
    const batchId = batchCreate.json.id;
    const publishBatch = await rpc(tokens["admin@local.test"], "capsule_publish", { p_id: batchId, p_seal: false });
    assert.equal(publishBatch.status, 200);
    assert.equal(publishBatch.json.status, "accepting");
    const viewerBatch = await rpc(tokens["viewer@local.test"], "capsule_get", { p_id: batchId });
    assert.equal(viewerBatch.status, 200);
    assert.ok(viewerBatch.json.participation.eligible >= 80);
    assert.equal(viewerBatch.json.can_contribute, true);

    const collaborative = await rpc(tokens["viewer@local.test"], "capsule_create", {
      p_payload: {
        title: "Smoke Collaborative Capsule",
        description: "A shared capsule for invited members.",
        type: "collaborative",
        member_ids: [uid["maintainer@local.test"]],
        visibility: "invited",
        opening_type: "scheduled",
        scheduled_opening_at: new Date(Date.now() + 60 * 86400000).toISOString(),
        contribution_deadline: new Date(Date.now() + 5 * 86400000).toISOString(),
        contributions_enabled: true,
      },
    });
    assert.equal(collaborative.status, 200, collaborative.text);
    const collabId = collaborative.json.id;
    const publishCollab = await rpc(tokens["viewer@local.test"], "capsule_publish", { p_id: collabId, p_seal: false });
    assert.equal(publishCollab.status, 200);
    const maintainerGet = await rpc(tokens["maintainer@local.test"], "capsule_get", { p_id: collabId });
    assert.equal(maintainerGet.status, 200);
    assert.equal(maintainerGet.json.can_contribute, true);
    const maintainerContribution = await rpc(tokens["maintainer@local.test"], "capsule_contribute", {
      p_capsule_id: collabId,
      p_content: "Collaborative smoke contribution.",
      p_submit: true,
    });
    assert.equal(maintainerContribution.status, 200);
    const addOwner = await rpc(tokens["viewer@local.test"], "capsule_set_participants", {
      p_id: collabId,
      p_member_ids: [uid["maintainer@local.test"], uid["owner@local.test"]],
    });
    assert.equal(addOwner.status, 200);
    assert.ok(addOwner.json.members.some((m) => m.member_id === uid["owner@local.test"]));
    const removeOwner = await rpc(tokens["admin@local.test"], "capsule_set_participants", {
      p_id: collabId,
      p_member_ids: [uid["maintainer@local.test"]],
    });
    assert.equal(removeOwner.status, 200);
    assert.ok(!removeOwner.json.members.some((m) => m.member_id === uid["owner@local.test"] && m.invitation_status !== "removed"));

    const eventId = store.get().agenda_events[0]?.id;
    assert.ok(eventId, "seed event should exist");
    const eventCreate = await rpc(tokens["admin@local.test"], "capsule_create", {
      p_payload: {
        title: "Smoke Event Capsule",
        description: "Event capsule reuses the existing agenda event.",
        type: "event",
        event_id: eventId,
        opening_type: "scheduled",
        scheduled_opening_at: new Date(Date.now() + 30 * 86400000).toISOString(),
        contribution_deadline: new Date(Date.now() + 4 * 86400000).toISOString(),
        contributions_enabled: true,
        visibility: "invited",
      },
    });
    assert.equal(eventCreate.status, 200, eventCreate.text);
    const eventCapsuleId = eventCreate.json.id;
    await rpc(tokens["admin@local.test"], "capsule_publish", { p_id: eventCapsuleId, p_seal: false });
    const viewerEvent = await rpc(tokens["viewer@local.test"], "capsule_get", { p_id: eventCapsuleId });
    assert.equal(viewerEvent.status, 200, "event attendee should see the event capsule");
    assert.equal(viewerEvent.json.event_title, store.get().agenda_events[0].title);
  });

  await test("batch roster can be linked to a new approved account", async () => {
    const signup = await api("/auth/v1/signup", {
      method: "POST",
      body: JSON.stringify({ email: "capsule-new@local.test", password: "password123", data: { full_name: "Capsule New Member" } }),
    });
    assert.equal(signup.status, 200);
    const newUid = signup.json.user.id;
    const approve = await rpc(tokens["admin@local.test"], "admin_update_user", {
      p_user_id: newUid, p_status: "approved", p_role: "viewer", p_active: true,
    });
    assert.equal(approve.status, 200);
    const list = await rpc(tokens["admin@local.test"], "capsule_admin_list", { p_filters: { search: "Smoke Batch Capsule" } });
    const batch = list.json.items[0];
    const participation = await rpc(tokens["admin@local.test"], "capsule_admin_participation", { p_id: batch.id });
    const target = participation.json.members.find((m) => !m.profile_id);
    assert.ok(target, "batch roster should contain an unlinked member");
    const beforeLinked = participation.json.totals.linked;
    const link = await rpc(tokens["admin@local.test"], "capsule_admin_link_member", {
      p_capsule_id: batch.id,
      p_eligible_id: target.eligible_id,
      p_profile_id: newUid,
      p_reason: "Link newly approved member to the batch roster.",
    });
    assert.equal(link.status, 200, link.text);
    assert.equal(link.json.totals.linked, beforeLinked + 1);
    const newToken = await login("capsule-new@local.test", "password123");
    const newList = await rpc(newToken, "capsule_list", { p_scope: "batch" });
    assert.equal(newList.status, 200);
    assert.ok(newList.json.capsules.some((c) => c.id === batch.id), "linked member should see the batch capsule metadata");
  });

  await test("opening schedule can be changed and forced open with an audit trail", async () => {
    const created = await rpc(tokens["viewer@local.test"], "capsule_create", {
      p_payload: {
        title: "Smoke Reschedule Capsule",
        description: "Testing reschedule and manual opening.",
        type: "personal",
        visibility: "private",
        opening_type: "scheduled",
        scheduled_opening_at: new Date(Date.now() + 120 * 86400000).toISOString(),
        contribution_deadline: new Date(Date.now() + 2 * 86400000).toISOString(),
        contributions_enabled: true,
      },
    });
    assert.equal(created.status, 200);
    const capsuleId = created.json.id;
    const contribution = await rpc(tokens["viewer@local.test"], "capsule_contribute", {
      p_capsule_id: capsuleId, p_content: "Reschedule memory.", p_submit: true,
    });
    assert.equal(contribution.status, 200);
    const sealed = await rpc(tokens["viewer@local.test"], "capsule_publish", { p_id: capsuleId, p_seal: true });
    assert.equal(sealed.status, 200);
    assert.equal(sealed.json.status, "sealed");
    const reschedule = await rpc(tokens["admin@local.test"], "capsule_admin_reschedule", {
      p_id: capsuleId,
      p_opening_type: "milestone",
      p_scheduled_opening_at: null,
      p_milestone_name: "Rescheduled milestone",
      p_reason: "Rescheduling for smoke verification.",
    });
    assert.equal(reschedule.status, 200, reschedule.text);
    assert.equal(reschedule.json.opening_type, "milestone");
    assert.equal(reschedule.json.milestone_name, "Rescheduled milestone");
    const forceOpen = await rpc(tokens["admin@local.test"], "capsule_admin_open", {
      p_id: capsuleId,
      p_reason: "Forcing the smoke capsule open for review.",
      p_force: true,
    });
    assert.equal(forceOpen.status, 400, "milestone still needs explicit confirmation");
    const confirm = await rpc(tokens["admin@local.test"], "capsule_admin_confirm_milestone", {
      p_id: capsuleId, p_reason: "Rescheduled smoke milestone met.",
    });
    assert.equal(confirm.status, 200);
    const open = await rpc(tokens["admin@local.test"], "capsule_admin_open", {
      p_id: capsuleId, p_reason: "Open the rescheduled smoke capsule.", p_force: false,
    });
    assert.equal(open.status, 200);
    const audit = await rpc(tokens["owner@local.test"], "capsule_admin_audit_logs", { p_limit: 200, p_offset: 0 });
    assert.ok(audit.json.items.some((a) => a.capsule_id === capsuleId && a.action === "admin_opening_reschedule"));
    assert.ok(audit.json.items.some((a) => a.capsule_id === capsuleId && a.action === "admin_milestone_confirm"));
    assert.ok(audit.json.items.some((a) => a.capsule_id === capsuleId && a.action === "admin_manual_open"));
  });

  await test("scheduled opening is unlocked by server time, not the browser", async () => {
    const created = await rpc(tokens["viewer@local.test"], "capsule_create", {
      p_payload: {
        title: "Smoke Scheduled Opening",
        description: "Scheduled capsule for server-time verification.",
        type: "personal",
        visibility: "private",
        opening_type: "scheduled",
        scheduled_opening_at: new Date(Date.now() + 1200).toISOString(),
        contribution_deadline: new Date(Date.now() + 5000).toISOString(),
        contributions_enabled: true,
      },
    });
    assert.equal(created.status, 200);
    const capsuleId = created.json.id;
    await rpc(tokens["viewer@local.test"], "capsule_contribute", {
      p_capsule_id: capsuleId, p_content: "Scheduled memory.", p_submit: true,
    });
    const sealed = await rpc(tokens["viewer@local.test"], "capsule_publish", { p_id: capsuleId, p_seal: true });
    assert.equal(sealed.status, 200);
    const early = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: capsuleId });
    assert.equal(early.status, 403, "scheduled capsule must reject early reads");
    await new Promise((resolve) => setTimeout(resolve, 1600));
    const opened = await rpc(tokens["viewer@local.test"], "capsule_get", { p_id: capsuleId });
    assert.equal(opened.status, 200);
    assert.equal(opened.json.status, "opened");
    const contents = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: capsuleId });
    assert.equal(contents.status, 200);
  });

  await test("batch-scoped administrator sees only assigned-batch capsules", async () => {
    const otherBatch = await rpc(tokens["admin@local.test"], "capsule_create", {
      p_payload: {
        title: "Other Batch Scope Test",
        description: "A capsule outside the assigned batch scope.",
        type: "batch",
        batch_id: "2099-b1",
        batch_label: "Future Batch 2099",
        roster: [{ member_ref: "future-1", display_name: "Future Member" }],
        opening_type: "scheduled",
        scheduled_opening_at: new Date(Date.now() + 90 * 86400000).toISOString(),
        contribution_deadline: new Date(Date.now() + 10 * 86400000).toISOString(),
        contributions_enabled: true,
      },
    });
    assert.equal(otherBatch.status, 200, otherBatch.text);
    await rpc(tokens["admin@local.test"], "capsule_publish", { p_id: otherBatch.json.id, p_seal: false });
    const scope = await rpc(tokens["owner@local.test"], "capsule_admin_set_scope", {
      p_profile_id: uid["admin@local.test"],
      p_batch_ids: ["2026-b2"],
    });
    assert.equal(scope.status, 200);
    const overview = await rpc(tokens["admin@local.test"], "capsule_admin_overview");
    assert.equal(overview.status, 200);
    assert.deepEqual(overview.json.scopes, ["2026-b2"]);
    const list = await rpc(tokens["admin@local.test"], "capsule_admin_list", { p_filters: {} });
    assert.equal(list.status, 200);
    assert.ok(list.json.items.length >= 1);
    assert.ok(list.json.items.every((c) => c.batch_id === "2026-b2"));
    assert.equal(overview.json.counts.total, list.json.total, "scoped admin overview matches scoped capsule list");
    const { personal } = store.get().capsule_test_ids;
    const personalGet = await rpc(tokens["admin@local.test"], "capsule_admin_get", { p_id: personal });
    assert.equal(personalGet.status, 403);
    const clear = await rpc(tokens["owner@local.test"], "capsule_admin_set_scope", {
      p_profile_id: uid["admin@local.test"],
      p_batch_ids: [],
    });
    assert.equal(clear.status, 200);
  });

  await test("batch-scoped capability grants work for non-admin moderators", async () => {
    const grant = await rpc(tokens["owner@local.test"], "capsule_admin_set_permission", {
      p_profile_id: uid["viewer@local.test"],
      p_permission: "view_admin",
      p_batch_id: "2026-b2",
      p_granted: true,
    });
    assert.equal(grant.status, 200);
    const overview = await rpc(tokens["viewer@local.test"], "capsule_admin_overview");
    assert.equal(overview.status, 200, overview.text);
    assert.deepEqual(overview.json.scopes, ["2026-b2"]);
    const list = await rpc(tokens["viewer@local.test"], "capsule_admin_list", { p_filters: {} });
    assert.equal(list.status, 200);
    assert.ok(list.json.items.length >= 1);
    assert.ok(list.json.items.every((c) => c.batch_id === "2026-b2"));
    const personal = await rpc(tokens["viewer@local.test"], "capsule_admin_get", {
      p_id: store.get().capsule_test_ids.personal,
    });
    assert.equal(personal.status, 403);
    const revoke = await rpc(tokens["owner@local.test"], "capsule_admin_set_permission", {
      p_profile_id: uid["viewer@local.test"],
      p_permission: "view_admin",
      p_batch_id: "2026-b2",
      p_granted: false,
    });
    assert.equal(revoke.status, 200);
  });

  await test("contribution moderation can hide and restore reported content", async () => {
    const list = await rpc(tokens["admin@local.test"], "capsule_admin_list", { p_filters: { type: "event" } });
    const event = list.json.items.find((c) => c.status === "opened");
    assert.ok(event);
    const contents = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: event.id });
    assert.equal(contents.status, 200);
    const target = contents.json.contributions[0];
    const report = await rpc(tokens["viewer@local.test"], "capsule_report", {
      p_capsule_id: event.id,
      p_contribution_id: target.id,
      p_reason: "Smoke report for moderation.",
    });
    assert.equal(report.status, 200);
    const reports = await rpc(tokens["admin@local.test"], "capsule_admin_reports");
    assert.equal(reports.status, 200);
    assert.ok(reports.json.items.some((r) => r.contribution_id === target.id));
    const hide = await rpc(tokens["admin@local.test"], "capsule_admin_moderate", {
      p_contribution_id: target.id,
      p_action: "hide",
      p_reason: "Hiding reported smoke content.",
    });
    assert.equal(hide.status, 200);
    const afterHide = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: event.id });
    assert.ok(!afterHide.json.contributions.some((c) => c.id === target.id));
    const moderated = await rpc(tokens["admin@local.test"], "capsule_admin_moderated");
    assert.equal(moderated.status, 200);
    assert.ok(moderated.json.items.some((c) => c.id === target.id));
    const restore = await rpc(tokens["admin@local.test"], "capsule_admin_moderate", {
      p_contribution_id: target.id,
      p_action: "restore",
      p_reason: "Restoring after smoke review.",
    });
    assert.equal(restore.status, 200);
    const afterRestore = await rpc(tokens["viewer@local.test"], "capsule_get_contents", { p_id: event.id });
    assert.ok(afterRestore.json.contributions.some((c) => c.id === target.id));
  });

  await test("pending users cannot access Time Capsule at all", async () => {
    const pending = await login("pending@local.test");
    const list = await rpc(pending, "capsule_list", { p_scope: "all" });
    assert.equal(list.status, 403);
    const get = await rpc(pending, "capsule_get", { p_id: "00000000-0000-4000-8000-000000000001" });
    assert.equal(get.status, 403);
  });

  await test("partner table endpoints are not exposed by the local API", async () => {
    for (const p of ["/rest/v1/capsules", "/rest/v1/capsule_contributions", "/rest/v1/capsule_audit_logs"]) {
      const r = await api(p, {}, tokens["viewer@local.test"]);
      assert.equal(r.status, 404, `${p} must not be directly exposed`);
    }
  });
} finally {
  console.log(`\nTime Capsule checks: ${passed} passed.`);
  server.close();
  try { fs.unlinkSync(tmpDb); } catch {}
}
