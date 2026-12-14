// End-to-end verification of the local simulation server & runtime env safeguards.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createLocalServer } from "../scripts/local_server.mjs";
import { LOCAL_PASSWORD } from "../scripts/local_fixtures.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const DIST = path.join(ROOT, "dist");

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  const buildEnv = { ...process.env, APP_ENV: "local" };
  delete buildEnv.SUPABASE_URL;
  delete buildEnv.SUPABASE_ANON_KEY;
  execFileSync("python", ["build.py", "--env", "local"], { cwd: ROOT, stdio: "ignore", env: buildEnv });
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log("ok  ", name);
  passed++;
}

async function api(base, p, opts = {}, token = "") {
  const headers = { apikey: "local-dev-anon-key", ...(opts.headers || {}) };
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(base + p, { ...opts, headers });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, ok: res.ok, json, text };
}

async function login(base, email, password = LOCAL_PASSWORD) {
  const r = await api(base, "/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  assert.equal(r.status, 200, `Login failed for ${email}: ${r.text}`);
  return r.json.access_token;
}

const tmpDb = path.join(os.tmpdir(), `jmhub-local-test-${Date.now()}.json`);
const { server, store } = createLocalServer({ dbPath: tmpDb, root: DIST });

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  await test("serves static index.html, jh.html, capsule.html, runner.html, admin.html, Whistle pages, env-config.js", async () => {
    for (const p of ["/index.html", "/jh.html", "/capsule.html", "/runner.html", "/runner-share.html", "/admin.html", "/whistle.html", "/whistle-app.html", "/env-config.js"]) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, `${p} should return 200`);
    }
  });

  await test("pending and rejected users are blocked from hub_state and quiz RPCs", async () => {
    const pendingTok = await login(base, "pending@local.test");
    const rejectedTok = await login(base, "rejected@local.test");
    assert.equal((await api(base, "/rest/v1/hub_state?id=eq.main", {}, pendingTok)).status, 403);
    assert.equal((await api(base, "/rest/v1/hub_state?id=eq.main", {}, rejectedTok)).status, 403);
    assert.equal(
      (await api(base, "/rest/v1/rpc/get_quiz_questions", { method: "POST", body: "{}" }, pendingTok)).status,
      403
    );
  });

  await test("viewer can read hub_state and complete quiz + certificate flow, but cannot write or access admin", async () => {
    const tok = await login(base, "viewer@local.test");
    const hub = await api(base, "/rest/v1/hub_state?id=eq.main&select=data,updated_at", {}, tok);
    assert.equal(hub.status, 200);
    assert.ok(hub.json[0].data.sessions.length >= 3);

    // Viewer cannot write hub_state or list users
    assert.equal(
      (await api(base, "/rest/v1/hub_state?on_conflict=id", { method: "POST", body: JSON.stringify([{ id: "main", data: hub.json[0].data }]) }, tok)).status,
      403
    );
    assert.equal((await api(base, "/rest/v1/rpc/admin_list_users", { method: "POST", body: "{}" }, tok)).status, 403);

    // Viewer can take quiz and get certificate
    const qs = await api(base, "/rest/v1/rpc/get_quiz_questions", { method: "POST", body: JSON.stringify({ p_session_id: "s-day1-pengenalan" }) }, tok);
    assert.equal(qs.status, 200);
    assert.ok(qs.json.length >= 2);

    const check = await api(base, "/rest/v1/rpc/check_quiz_answer", {
      method: "POST",
      body: JSON.stringify({ p_question_id: qs.json[0].question_id, p_answer: "PPJT (Perjanjian Pengusahaan Jalan Tol)" }),
    }, tok);
    assert.equal(check.status, 200);
    assert.equal(check.json.is_correct, true);

    const answers = qs.json.map((q) => ({
      question_id: q.question_id,
      selected_answer: q.question_id === "q-local-1" ? "PPJT (Perjanjian Pengusahaan Jalan Tol)" : "BPJT (Badan Pengatur Jalan Tol)",
    }));
    const saved = await api(base, "/rest/v1/rpc/save_quiz_attempt", {
      method: "POST",
      body: JSON.stringify({ p_jet_number: "JET-9999", p_password: "secret", p_session_id: "s-day1-pengenalan", p_answers: answers }),
    }, tok);
    assert.equal(saved.status, 200);
    assert.equal(saved.json.score_percent, 100);

    const cert = await api(base, "/rest/v1/rpc/issue_quiz_certificate", {
      method: "POST",
      body: JSON.stringify({
        p_jet_number: "JET-9999",
        p_password: "secret",
        p_session_id: "s-day1-pengenalan",
        p_full_name: "Dewi Viewer",
        p_employee_number: "NK-2026-9999",
        p_bidang: "Bisnis",
      }),
    }, tok);
    assert.equal(cert.status, 200);
    assert.ok(cert.json.verify_code);

    // Public verification works without token and masks NK
    const verified = await api(base, "/rest/v1/rpc/verify_quiz_certificate", {
      method: "POST",
      body: JSON.stringify({ p_code: cert.json.verify_code }),
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.json.valid, true);
    assert.ok(verified.json.employee_number_masked.includes("****"));
  });

  await test("maintainer can edit quiz bank and hub_state, but cannot call admin RPCs", async () => {
    const tok = await login(base, "maintainer@local.test");
    const saveQ = await api(base, "/rest/v1/rpc/save_quiz_question", {
      method: "POST",
      body: JSON.stringify({
        p_id: null,
        p_session_id: "s-day1-pengenalan",
        p_question: "Pertanyaan uji lokal untuk maintainer?",
        p_correct_answer: "Benar",
        p_distractors: ["Salah 1", "Salah 2", "Salah 3"],
        p_explanation: "Penjelasan uji",
        p_source_ref: "Local Test",
        p_active: true,
      }),
    }, tok);
    assert.equal(saveQ.status, 200);
    assert.equal((await api(base, "/rest/v1/rpc/admin_list_users", { method: "POST", body: "{}" }, tok)).status, 403);
  });

  await test("admin & owner role boundaries + signup approval + app flags", async () => {
    const signup = await api(base, "/auth/v1/signup", {
      method: "POST",
      body: JSON.stringify({ email: "newbie@local.test", password: "password123", data: { full_name: "Newbie Local" } }),
    });
    assert.equal(signup.status, 200);
    const newUid = signup.json.user.id;

    const adminTok = await login(base, "admin@local.test");
    const dashboard = await api(base, "/rest/v1/rpc/admin_get_dashboard", { method: "POST", body: "{}" }, adminTok);
    assert.equal(dashboard.status, 200);
    assert.ok(dashboard.json.users.total >= 6, "dashboard must include user totals");
    assert.equal(dashboard.json.daily.length, 14, "dashboard must include a 14-day visit series");
    assert.equal(dashboard.json.signups.length, 14, "dashboard must include a 14-day signup series");
    assert.ok(Array.isArray(dashboard.json.devices), "dashboard must include device breakdown");
    const viewerTok = await login(base, "viewer@local.test");
    assert.equal((await api(base, "/rest/v1/rpc/admin_get_dashboard", { method: "POST", body: "{}" }, viewerTok)).status, 403);
    // Admin can approve newbie
    const approve = await api(base, "/rest/v1/rpc/admin_update_user", {
      method: "POST",
      body: JSON.stringify({ p_user_id: newUid, p_status: "approved", p_role: "maintainer", p_active: true }),
    }, adminTok);
    assert.equal(approve.status, 200);
    assert.equal(approve.json.status, "approved");

    // Admin CANNOT promote to admin or edit owner
    const promoteFail = await api(base, "/rest/v1/rpc/admin_update_user", {
      method: "POST",
      body: JSON.stringify({ p_user_id: newUid, p_role: "admin" }),
    }, adminTok);
    assert.equal(promoteFail.status, 403);

    // Owner CAN promote to admin
    const ownerTok = await login(base, "owner@local.test");
    const promoteOk = await api(base, "/rest/v1/rpc/admin_update_user", {
      method: "POST",
      body: JSON.stringify({ p_user_id: newUid, p_role: "admin" }),
    }, ownerTok);
    assert.equal(promoteOk.status, 200);
    assert.equal(promoteOk.json.role, "admin");
  });

  await test("bingo points are tied to the logged-in member and time", async () => {
    const ownerTok = await login(base, "owner@local.test");
    const first = await api(base, "/rest/v1/rpc/bingo_award", {
      method: "POST",
      body: JSON.stringify({ p_correct: 1, p_elapsed_ms: 2000, p_bingo: false }),
    }, ownerTok);
    assert.equal(first.status, 200);
    assert.equal(first.json.awarded, 28, "2s answer = 10 base + 18 speed");

    const second = await api(base, "/rest/v1/rpc/bingo_award", {
      method: "POST",
      body: JSON.stringify({ p_correct: 1, p_elapsed_ms: 1000, p_bingo: true, p_finish: true }),
    }, ownerTok);
    assert.equal(second.status, 200);
    assert.equal(second.json.awarded, 79, "1s + bingo = 10 + 19 + 50");

    const board = await api(base, "/rest/v1/rpc/bingo_leaderboard", {
      method: "POST",
      body: JSON.stringify({ p_limit: 10 }),
    }, ownerTok);
    assert.equal(board.status, 200);
    assert.equal(board.json.me.points, 107);
    assert.equal(board.json.me.correct, 2);
    assert.equal(board.json.me.bingos, 1);
    assert.equal(board.json.rows[0].points, 107);

    const viewerTok = await login(base, "viewer@local.test");
    const viewerBoard = await api(base, "/rest/v1/rpc/bingo_leaderboard", {
      method: "POST",
      body: JSON.stringify({ p_limit: 10 }),
    }, viewerTok);
    assert.equal(viewerBoard.status, 200);
    assert.equal(viewerBoard.json.me.points, 0);

    const anon = await api(base, "/rest/v1/rpc/bingo_award", {
      method: "POST",
      body: JSON.stringify({ p_correct: 1, p_elapsed_ms: 1000 }),
    });
    assert.equal(anon.status, 403);
  });

  await test("admin can add, reset, and reset-all game points", async () => {
    const ownerTok = await login(base, "owner@local.test");
    const list = await api(base, "/rest/v1/rpc/admin_list_game_scores", {
      method: "POST",
      body: JSON.stringify({ p_game_key: "bingo_perkenalan" }),
    }, ownerTok);
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.json) && list.json.length >= 6, "admin list must include every profile");
    const target = list.json.find((row) => row.email === "viewer@local.test");
    assert.ok(target, "viewer must be present in the game score list");

    const add = await api(base, "/rest/v1/rpc/admin_adjust_game_points", {
      method: "POST",
      body: JSON.stringify({ p_user_id: target.user_id, p_game_key: "bingo_perkenalan", p_delta: 250000, p_reason: "test bonus" }),
    }, ownerTok);
    assert.equal(add.status, 200);
    assert.equal(add.json.points, 250000);
    assert.equal(add.json.before, 0);

    const big = await api(base, "/rest/v1/rpc/admin_adjust_game_points", {
      method: "POST",
      body: JSON.stringify({ p_user_id: target.user_id, p_game_key: "bingo_perkenalan", p_delta: 1000000000, p_reason: "big bonus" }),
    }, ownerTok);
    assert.equal(big.status, 200);
    assert.equal(big.json.points, 1000250000, "amounts above the old 100k cap must work");

    const reset = await api(base, "/rest/v1/rpc/admin_reset_game_points", {
      method: "POST",
      body: JSON.stringify({ p_user_id: target.user_id, p_game_key: "bingo_perkenalan" }),
    }, ownerTok);
    assert.equal(reset.status, 200);
    assert.equal(reset.json.points, 0);
    assert.equal(reset.json.before, 1000250000);

    const resetAll = await api(base, "/rest/v1/rpc/admin_reset_all_game_points", {
      method: "POST",
      body: JSON.stringify({ p_game_key: "bingo_perkenalan" }),
    }, ownerTok);
    assert.equal(resetAll.status, 200);
    assert.ok(resetAll.json.reset >= 1);

    const viewerTok = await login(base, "viewer@local.test");
    assert.equal((await api(base, "/rest/v1/rpc/admin_adjust_game_points", {
      method: "POST",
      body: JSON.stringify({ p_user_id: target.user_id, p_game_key: "bingo_perkenalan", p_delta: 1 }),
    }, viewerTok)).status, 403);
  });

  await test("app.js runtime safeguards block cross-environment URLs and external calls in local mode", async () => {
    const el = () => ({
      innerHTML: "", textContent: "", value: "", dataset: {}, style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {}, removeAttribute() {}, addEventListener() {}, appendChild() {}, remove() {}, focus() {}, querySelector: () => null,
    });
    const storeMock = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
    const ctx = {
      KNOWLEDGE_DATA: { meta: { env: "local", supabase: { url: "http://127.0.0.1:4173", key: "local-dev-anon-key" } }, categories: [], sessions: [], paths: [], glossary: [], cheatsheets: [], sources: [] },
      URL, URLSearchParams, location: { hash: "", origin: "http://127.0.0.1:4173", pathname: "/index.html" },
      localStorage: storeMock(), sessionStorage: storeMock(),
      document: { querySelector: () => el(), querySelectorAll: () => [], getElementById: () => null, createElement: el, addEventListener() {}, body: el(), documentElement: el() },
      addEventListener() {}, scrollTo() {}, scrollY: 0, innerHeight: 800, innerWidth: 1200,
      setTimeout() {}, clearTimeout() {}, setInterval() {}, requestAnimationFrame() {},
      IntersectionObserver: class { observe() {} disconnect() {} },
      fetch() { throw new Error("network should not be called in local helper check"); },
    };
    ctx.window = ctx;
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, "src", "js", "app.js"), "utf8"), ctx);

    // Local mode rejects production URL
    ctx.JMHub.state.data.meta.env = "local";
    ctx.JMHub.state.remote.cfg = { url: "https://prod.supabase.co", key: "sb_publishable_x" };
    assert.throws(() => ctx.JMHub.validateRuntimeEnv(), /LOCAL/);

    // Production mode rejects local URL
    ctx.JMHub.state.data.meta.env = "production";
    ctx.JMHub.state.remote.cfg = { url: "http://127.0.0.1:4173", key: "local-dev-anon-key" };
    assert.throws(() => ctx.JMHub.validateRuntimeEnv(), /PRODUCTION/);

    // Local publicIP returns 127.0.0.1 without fetch
    ctx.JMHub.state.data.meta.env = "local";
    ctx.JMHub.state.remote.cfg = { url: "http://127.0.0.1:4173", key: "local-dev-anon-key" };
    const ip = await ctx.JMHub.publicIP();
    assert.equal(ip, "127.0.0.1");
  });

  await test("Whistle public wall is readable without login and rejects honeypot spam", async () => {
    const pub = await api(base, "/rest/v1/rpc/get_whistle_public", {
      method: "POST",
      body: JSON.stringify({ p_limit: 300 }),
    });
    assert.equal(pub.status, 200);
    assert.ok(pub.json.campaign && pub.json.campaign.id, "public wall must expose the active campaign");
    assert.ok(pub.json.messages.length >= 5, "public wall must expose published messages");
    assert.equal(pub.json.campaign.recipient_name, "Jemmy Darusman");
    assert.ok(!JSON.stringify(pub.json).includes("sinta@local.test"), "public payload must never expose contact details");

    const spam = await api(base, "/rest/v1/rpc/submit_whistle_message", {
      method: "POST",
      body: JSON.stringify({
        p_campaign_id: pub.json.campaign.id,
        p_message: "Pesan bot yang mengisi honeypot.",
        p_category: "Ide",
        p_anonymous: true,
        p_hp: "bot-filled",
      }),
    });
    assert.equal(spam.status, 400, "honeypot submissions must be rejected");

    const anon = await api(base, "/rest/v1/rpc/submit_whistle_message", {
      method: "POST",
      body: JSON.stringify({
        p_campaign_id: pub.json.campaign.id,
        p_message: "Pesan anonim dari pengujian integrasi Whistle.",
        p_category: "Saran",
        p_anonymous: true,
      }),
    });
    assert.equal(anon.status, 200);
    assert.equal(anon.json.status, "published");

    const after = await api(base, "/rest/v1/rpc/get_whistle_public", {
      method: "POST",
      body: JSON.stringify({ p_limit: 300 }),
    });
    assert.ok(after.json.messages.some((m) => m.body.includes("pengujian integrasi Whistle")));
    assert.ok(after.json.messages.every((m) => !m.contact), "public messages never carry contact fields");
  });

  await test("Whistle inbox requires approval and hides contacts from non-admin members", async () => {
    const pendingTok = await login(base, "pending@local.test");
    const rejectedTok = await login(base, "rejected@local.test");
    assert.equal((await api(base, "/rest/v1/rpc/get_whistle_inbox", { method: "POST", body: "{}" }, pendingTok)).status, 403);
    assert.equal((await api(base, "/rest/v1/rpc/get_whistle_inbox", { method: "POST", body: "{}" }, rejectedTok)).status, 403);

    const viewerTok = await login(base, "viewer@local.test");
    const viewer = await api(base, "/rest/v1/rpc/get_whistle_inbox", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(viewer.status, 200);
    assert.equal(viewer.json.is_admin, false);
    assert.ok(viewer.json.messages.length >= 5);
    assert.ok(viewer.json.messages.every((m) => m.contact === null), "viewer must not receive contact details");

    const ownerTok = await login(base, "owner@local.test");
    const owner = await api(base, "/rest/v1/rpc/get_whistle_inbox", { method: "POST", body: "{}" }, ownerTok);
    assert.equal(owner.status, 200);
    assert.equal(owner.json.is_admin, true);
    assert.ok(owner.json.messages.some((m) => m.contact === "sinta@local.test"), "admin must receive contact details");
  });

  await test("Whistle moderation, campaign activation, and storage policies work", async () => {
    const ownerTok = await login(base, "owner@local.test");
    const inbox = await api(base, "/rest/v1/rpc/get_whistle_inbox", { method: "POST", body: "{}" }, ownerTok);
    const active = inbox.json.active;

    // Turn on moderation and submit a message.
    const save = await api(base, "/rest/v1/rpc/whistle_save_campaign", {
      method: "POST",
      body: JSON.stringify({
        p_id: active.id,
        p_title: active.title,
        p_recipient_name: active.recipient_name,
        p_recipient_title: active.recipient_title,
        p_event_name: active.event_name,
        p_organization: active.organization,
        p_description: active.description,
        p_photo_path: active.photo_path,
        p_public_wall: true,
        p_allow_anonymous: true,
        p_is_open: true,
        p_moderate: true,
        p_closes_at: "2020-01-01T00:00:00.000Z",
      }),
    }, ownerTok);
    assert.equal(save.status, 200);

    const pendingMsg = await api(base, "/rest/v1/rpc/submit_whistle_message", {
      method: "POST",
      body: JSON.stringify({
        p_campaign_id: active.id,
        p_message: "Pesan moderasi dari pengujian integrasi.",
        p_category: "Ide",
        p_anonymous: true,
      }),
    });
    assert.equal(pendingMsg.status, 200);
    assert.equal(pendingMsg.json.status, "pending");

    const wall = await api(base, "/rest/v1/rpc/get_whistle_public", { method: "POST", body: "{}" });
    assert.equal(wall.json.campaign.is_open, true, "a legacy/past deadline must not close an open campaign");
    assert.ok(!wall.json.messages.some((m) => m.body.includes("Pesan moderasi dari pengujian")));

    const publish = await api(base, "/rest/v1/rpc/whistle_set_message_status", {
      method: "POST",
      body: JSON.stringify({ p_id: pendingMsg.json.id, p_status: "published" }),
    }, ownerTok);
    assert.equal(publish.status, 200);
    const wall2 = await api(base, "/rest/v1/rpc/get_whistle_public", { method: "POST", body: "{}" });
    assert.ok(wall2.json.messages.some((m) => m.body.includes("Pesan moderasi dari pengujian")));

    // Create and activate a second campaign.
    const newId = await api(base, "/rest/v1/rpc/whistle_save_campaign", {
      method: "POST",
      body: JSON.stringify({
        p_id: null,
        p_title: "Kampanye uji kedua",
        p_recipient_name: "Penerima Uji",
        p_recipient_title: "Tester",
        p_event_name: "Acara Uji",
        p_organization: "PT Uji",
        p_description: "Deskripsi uji.",
        p_photo_path: null,
        p_public_wall: true,
        p_allow_anonymous: true,
        p_is_open: true,
        p_moderate: false,
        p_closes_at: null,
      }),
    }, ownerTok);
    assert.equal(newId.status, 200);
    const activate = await api(base, "/rest/v1/rpc/whistle_set_active", {
      method: "POST",
      body: JSON.stringify({ p_id: newId.json }),
    }, ownerTok);
    assert.equal(activate.status, 200);
    const wall3 = await api(base, "/rest/v1/rpc/get_whistle_public", { method: "POST", body: "{}" });
    assert.equal(wall3.json.campaign.id, newId.json);
    assert.equal(wall3.json.campaign.recipient_name, "Penerima Uji");

    const viewerTok = await login(base, "viewer@local.test");
    assert.equal((await api(base, "/rest/v1/rpc/whistle_set_active", {
      method: "POST",
      body: JSON.stringify({ p_id: active.id }),
    }, viewerTok)).status, 403);

    // Storage: viewer cannot upload, owner can, public can read.
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082", "hex");
    const denied = await api(base, "/storage/v1/object/jetro-whistle/campaigns/check.png", {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: png,
    }, viewerTok);
    assert.equal(denied.status, 403);
    const uploaded = await api(base, "/storage/v1/object/jetro-whistle/campaigns/check.png", {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: png,
    }, ownerTok);
    assert.equal(uploaded.status, 200);
    const publicImg = await fetch(base + "/storage/v1/object/public/jetro-whistle/campaigns/check.png");
    assert.equal(publicImg.status, 200);
    assert.equal(publicImg.headers.get("content-type"), "image/png");

    const del = await api(base, "/storage/v1/object/jetro-whistle/campaigns/check.png", { method: "DELETE" }, ownerTok);
    assert.equal(del.status, 200);

    await api(base, "/rest/v1/rpc/whistle_set_active", {
      method: "POST",
      body: JSON.stringify({ p_id: active.id }),
    }, ownerTok);

    // A campaign can require a name even though anonymous is normally allowed.
    await api(base, "/rest/v1/rpc/whistle_save_campaign", {
      method: "POST",
      body: JSON.stringify({
        p_id: active.id, p_title: active.title, p_recipient_name: active.recipient_name,
        p_recipient_title: active.recipient_title, p_event_name: active.event_name,
        p_organization: active.organization, p_description: active.description,
        p_photo_path: active.photo_path, p_public_wall: true, p_allow_anonymous: false,
        p_is_open: true, p_moderate: false, p_closes_at: null,
      }),
    }, ownerTok);
    const anonForbidden = await api(base, "/rest/v1/rpc/submit_whistle_message", {
      method: "POST",
      body: JSON.stringify({
        p_campaign_id: active.id, p_message: "Pesan anonim saat nama diwajibkan.",
        p_category: "Ide", p_anonymous: true,
      }),
    });
    assert.equal(anonForbidden.status, 400, "anonymous must be rejected when the campaign requires a name");
    const namedOk = await api(base, "/rest/v1/rpc/submit_whistle_message", {
      method: "POST",
      body: JSON.stringify({
        p_campaign_id: active.id, p_message: "Pesan dengan nama saat nama diwajibkan.",
        p_category: "Ide", p_anonymous: false, p_name: "Peserta Uji",
      }),
    });
    assert.equal(namedOk.status, 200);

    // Restore original active campaign and moderation for later tests.
    await api(base, "/rest/v1/rpc/whistle_save_campaign", {
      method: "POST",
      body: JSON.stringify({
        p_id: active.id, p_title: active.title, p_recipient_name: active.recipient_name,
        p_recipient_title: active.recipient_title, p_event_name: active.event_name,
        p_organization: active.organization, p_description: active.description,
        p_photo_path: active.photo_path, p_public_wall: true, p_allow_anonymous: true,
        p_is_open: true, p_moderate: false, p_closes_at: null,
      }),
    }, ownerTok);
    await api(base, "/rest/v1/rpc/whistle_delete_campaign", {
      method: "POST",
      body: JSON.stringify({ p_id: newId.json }),
    }, ownerTok);
    await api(base, "/rest/v1/rpc/whistle_set_active", {
      method: "POST",
      body: JSON.stringify({ p_id: active.id }),
    }, ownerTok);
  });

  await test("Whistle app flag is exposed, owner is never locked out, and public page is link-only", async () => {
    const tok = await login(base, "viewer@local.test");
    const flags = await api(base, "/rest/v1/rpc/get_app_flags", { method: "POST", body: "{}" }, tok);
    assert.equal(flags.status, 200);
    assert.ok(flags.json.whistle_app, "whistle_app flag must be present");
    assert.ok(Array.isArray(flags.json.whistle_app.roles));

    const ownerTok = await login(base, "owner@local.test");
    const saved = await api(base, "/rest/v1/rpc/set_app_flag", {
      method: "POST",
      body: JSON.stringify({ p_key: "whistle_app", p_value: { enabled: true, wip: false, roles: ["admin"] } }),
    }, ownerTok);
    assert.equal(saved.status, 200);
    assert.ok(saved.json.roles.includes("owner"), "saving Whistle roles must always retain owner");
    assert.ok(saved.json.roles.includes("admin"));

    const template = fs.readFileSync(path.join(ROOT, "src", "pages", "index.html"), "utf8");
    const desktop = fs.readFileSync(path.join(ROOT, "src", "js", "app.js"), "utf8");
    assert.ok(template.includes('id="appChoiceGrid"'), "app picker must render a dynamic catalog grid");
    assert.ok(template.includes('id="appSearch"'), "app picker must include search");
    assert.ok(desktop.includes("whistle-app.html"), "app picker catalog must link the private inbox");
    assert.ok(desktop.includes("runner.html"), "app picker catalog must link Jetro Runner");
    assert.ok(!template.includes('href="whistle.html"'), "app picker must not link the public wall");
    assert.ok(!desktop.includes('"whistle.html"'), "app runtime must not link the public wall");
  });

  await test("agenda is private to approved members and supports recurring birthdays + availability", async () => {
    assert.equal((await api(base, "/rest/v1/agenda_events")).status, 403, "anonymous must not read the private agenda");
    const pendingTok = await login(base, "pending@local.test");
    assert.equal((await api(base, "/rest/v1/agenda_events", {}, pendingTok)).status, 403);
    assert.equal((await api(base, "/rest/v1/agenda_events", {
      method: "POST",
      body: JSON.stringify({ title: "Pending event", event_date: "2026-05-10" }),
    }, pendingTok)).status, 403);

    const viewerTok = await login(base, "viewer@local.test");
    const ownerTok = await login(base, "owner@local.test");
    const maintainerTok = await login(base, "maintainer@local.test");

    const birthday = await api(base, "/rest/v1/agenda_events", {
      method: "POST",
      body: JSON.stringify({
        title: "Ulang tahun Dewi",
        event_date: "2026-05-10",
        category: "Ulang Tahun",
        recurrence: "yearly",
        availability: "available",
        notes: "Private birthday",
      }),
    }, viewerTok);
    assert.equal(birthday.status, 201);
    const birthdayRow = birthday.json[0];
    assert.equal(birthdayRow.recurrence, "yearly");
    assert.equal(birthdayRow.availability, "available");
    assert.ok(birthdayRow.created_by, "creator id must be stored");

    const unavailable = await api(base, "/rest/v1/agenda_events", {
      method: "POST",
      body: JSON.stringify({
        title: "Dinas luar",
        event_date: "2026-05-11",
        availability: "unavailable",
        unavailable_reason: "Cuti tahunan",
        recurrence: "yearly",
      }),
    }, viewerTok);
    assert.equal(unavailable.status, 201);
    assert.equal(unavailable.json[0].unavailable_reason, "Cuti tahunan");

    const ownPatch = await api(base, "/rest/v1/agenda_events?id=eq." + encodeURIComponent(birthdayRow.id), {
      method: "PATCH",
      body: JSON.stringify({ notes: "Diperbarui sendiri", availability: "unavailable", unavailable_reason: "Cuti" }),
    }, viewerTok);
    assert.equal(ownPatch.status, 200);
    assert.equal(ownPatch.json[0].availability, "unavailable");
    assert.equal(ownPatch.json[0].unavailable_reason, "Cuti");

    const ownerEvent = await api(base, "/rest/v1/agenda_events", {
      method: "POST",
      body: JSON.stringify({ title: "Rapat owner", event_date: "2026-06-01", category: "Rapat" }),
    }, ownerTok);
    assert.equal(ownerEvent.status, 201);
    const ownerRow = ownerEvent.json[0];

    const otherViewerPatch = await api(base, "/rest/v1/agenda_events?id=eq." + encodeURIComponent(ownerRow.id), {
      method: "PATCH",
      body: JSON.stringify({ title: "Hijacked" }),
    }, viewerTok);
    assert.equal(otherViewerPatch.status, 403, "a member cannot edit another member's agenda entry");

    const editorPatch = await api(base, "/rest/v1/agenda_events?id=eq." + encodeURIComponent(ownerRow.id), {
      method: "PATCH",
      body: JSON.stringify({ title: "Rapat owner (edited)" }),
    }, maintainerTok);
    assert.equal(editorPatch.status, 200, "editors may edit any agenda entry");

    const otherViewerDelete = await api(base, "/rest/v1/agenda_events?id=eq." + encodeURIComponent(ownerRow.id), {
      method: "DELETE",
    }, viewerTok);
    assert.equal(otherViewerDelete.status, 403);
    const ownDelete = await api(base, "/rest/v1/agenda_events?id=eq." + encodeURIComponent(birthdayRow.id), {
      method: "DELETE",
    }, viewerTok);
    assert.equal(ownDelete.status, 200);
  });

  await test("agenda RSVP and availability RPCs enforce ownership and organizer access", async () => {
    const viewerTok = await login(base, "viewer@local.test");
    const ownerTok = await login(base, "owner@local.test");
    const created = await api(base, "/rest/v1/agenda_events", {
      method: "POST",
      body: JSON.stringify({
        title: "Rapat RSVP",
        event_date: "2026-07-20",
        start_time: "09:00",
        end_time: "11:00",
        category: "Rapat",
        location: "Aula JMTC",
        meeting_point: "Lobi JMTC lantai 1",
        meeting_time: "08:30",
        organizer: "Divisi IT",
        status: "upcoming",
      }),
    }, ownerTok);
    assert.equal(created.status, 201);
    const eventRow = created.json[0];
    assert.equal(eventRow.start_time, "09:00");
    assert.equal(eventRow.end_time, "11:00");
    assert.equal(eventRow.location, "Aula JMTC");
    assert.equal(eventRow.meeting_point, "Lobi JMTC lantai 1");
    assert.equal(eventRow.meeting_time, "08:30");
    assert.equal(eventRow.status, "upcoming");

    const missingPoint = await api(base, "/rest/v1/agenda_events", {
      method: "POST",
      body: JSON.stringify({
        title: "Titik temu tanpa lokasi",
        event_date: "2026-07-21",
        meeting_time: "08:00",
      }),
    }, ownerTok);
    assert.equal(missingPoint.status, 400, "meeting time requires a meeting point");

    const rsvp = await api(base, "/rest/v1/rpc/set_agenda_attendance", {
      method: "POST",
      body: JSON.stringify({ p_event_id: eventRow.id, p_response: "attending" }),
    }, viewerTok);
    assert.equal(rsvp.status, 200);
    const again = await api(base, "/rest/v1/rpc/set_agenda_attendance", {
      method: "POST",
      body: JSON.stringify({ p_event_id: eventRow.id, p_response: "not_attending" }),
    }, viewerTok);
    assert.equal(again.status, 200, "members may change their RSVP");
    assert.equal(again.json.response, "not_attending");

    const summary = await api(base, "/rest/v1/rpc/get_agenda_attendance", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(summary.status, 200);
    assert.equal(summary.json.events[eventRow.id].not_attending, 1);
    assert.equal(summary.json.events[eventRow.id].attending, 0);
    assert.equal(summary.json.events[eventRow.id].mine, "not_attending");

    const spoof = await api(base, "/rest/v1/rpc/set_agenda_attendance", {
      method: "POST",
      body: JSON.stringify({
        p_event_id: eventRow.id,
        p_response: "attending",
        p_member_id: "spoofed-member-id",
      }),
    }, viewerTok);
    assert.equal(spoof.status, 200);
    assert.notEqual(spoof.json.member_id, "spoofed-member-id", "the RPC must ignore a spoofed member id");

    const cancelledEvent = await api(base, "/rest/v1/agenda_events", {
      method: "POST",
      body: JSON.stringify({
        title: "Rapat dibatalkan",
        event_date: "2026-07-22",
        status: "cancelled",
      }),
    }, ownerTok);
    assert.equal(cancelledEvent.status, 201);
    const cancelledRsvp = await api(base, "/rest/v1/rpc/set_agenda_attendance", {
      method: "POST",
      body: JSON.stringify({ p_event_id: cancelledEvent.json[0].id, p_response: "attending" }),
    }, viewerTok);
    assert.equal(cancelledRsvp.status, 400, "cancelled events reject RSVP changes");

    const viewerDetails = await api(base, "/rest/v1/rpc/get_event_attendance_details", {
      method: "POST",
      body: JSON.stringify({ p_event_id: eventRow.id }),
    }, viewerTok);
    assert.equal(viewerDetails.status, 403, "regular members cannot view the full attendance list");

    const ownerDetails = await api(base, "/rest/v1/rpc/get_event_attendance_details", {
      method: "POST",
      body: JSON.stringify({ p_event_id: eventRow.id }),
    }, ownerTok);
    assert.equal(ownerDetails.status, 200);
    const viewerRow = ownerDetails.json.find((row) => row.name === "Dewi Viewer (Local)");
    assert.ok(viewerRow, "the organizer list must contain the actual member name");
    assert.equal(viewerRow.response, "attending");

    const avail = await api(base, "/rest/v1/rpc/set_member_availability", {
      method: "POST",
      body: JSON.stringify({
        p_date: "2026-07-20",
        p_type: "time_range",
        p_start: "09:30",
        p_end: "10:30",
        p_note: "Dinas luar",
      }),
    }, viewerTok);
    assert.equal(avail.status, 200);
    const viewerAvailabilityId = avail.json.id;

    const ownerAvailability = await api(base, "/rest/v1/rpc/get_member_availability", {
      method: "POST",
      body: "{}",
    }, ownerTok);
    assert.equal(ownerAvailability.status, 200);
    assert.ok(ownerAvailability.json.some((row) => row.id === viewerAvailabilityId && row.name === "Dewi Viewer (Local)"));

    const spoofEdit = await api(base, "/rest/v1/rpc/set_member_availability", {
      method: "POST",
      body: JSON.stringify({
        p_id: viewerAvailabilityId,
        p_date: "2026-07-20",
        p_type: "all_day",
        p_note: "Hijacked",
      }),
    }, ownerTok);
    assert.equal(spoofEdit.status, 403, "members cannot edit another member's availability");

    const badRange = await api(base, "/rest/v1/rpc/set_member_availability", {
      method: "POST",
      body: JSON.stringify({
        p_date: "2026-07-21",
        p_type: "time_range",
        p_start: "14:00",
        p_end: "13:00",
      }),
    }, viewerTok);
    assert.equal(badRange.status, 400, "end time must be after start time");

    const viewerDelete = await api(base, "/rest/v1/rpc/delete_member_availability", {
      method: "POST",
      body: JSON.stringify({ p_id: viewerAvailabilityId }),
    }, viewerTok);
    assert.equal(viewerDelete.status, 200);
  });

  await test("announcements are readable by approved members and manageable only by owner/admin", async () => {
    const pendingTok = await login(base, "pending@local.test");
    const viewerTok = await login(base, "viewer@local.test");
    const maintainerTok = await login(base, "maintainer@local.test");
    const adminTok = await login(base, "admin@local.test");
    const ownerTok = await login(base, "owner@local.test");

    assert.equal((await api(base, "/rest/v1/announcements?select=*", {}, pendingTok)).status, 403);

    const viewerRead = await api(base, "/rest/v1/announcements?select=*", {}, viewerTok);
    assert.equal(viewerRead.status, 200);
    assert.ok(viewerRead.json.length >= 3, "approved viewer sees the published announcements");
    assert.ok(viewerRead.json.every((row) => row.active !== false), "viewer must not see drafts");
    assert.ok(!viewerRead.json.some((row) => row.id === "an-local-4"), "draft stays admin-only");
    assert.ok(viewerRead.json.some((row) => row.id === "an-local-3"), "expired announcements stay readable for history");

    const adminRead = await api(base, "/rest/v1/announcements?select=*", {}, adminTok);
    assert.equal(adminRead.status, 200);
    assert.ok(adminRead.json.some((row) => row.id === "an-local-4"), "admin can see drafts");

    assert.equal((await api(base, "/rest/v1/announcements", {
      method: "POST",
      body: JSON.stringify({ title: "Blocked", body: "Viewer cannot post" }),
    }, viewerTok)).status, 403);
    assert.equal((await api(base, "/rest/v1/announcements", {
      method: "POST",
      body: JSON.stringify({ title: "Blocked", body: "Maintainer cannot post" }),
    }, maintainerTok)).status, 403);
    assert.equal((await api(base, "/rest/v1/announcements?id=eq.an-local-1", {
      method: "PATCH",
      body: JSON.stringify({ title: "Hijacked" }),
    }, viewerTok)).status, 403);

    assert.equal((await api(base, "/rest/v1/announcements", {
      method: "POST",
      body: JSON.stringify({ title: "Invalid level", body: "Test", level: "unknown" }),
    }, adminTok)).status, 400);

    const created = await api(base, "/rest/v1/announcements", {
      method: "POST",
      body: JSON.stringify({
        title: "Jadwal Townhall",
        body: "Hadir pukul 09.00 WIB.",
        level: "important",
        pinned: true,
        active: true,
      }),
    }, adminTok);
    assert.equal(created.status, 201);
    const annId = created.json[0].id;
    assert.ok(annId);
    assert.equal(created.json[0].author_name, "Sinta Admin (Local)");

    const viewerAfter = await api(base, "/rest/v1/announcements?select=*", {}, viewerTok);
    assert.ok(viewerAfter.json.some((row) => row.id === annId), "viewer sees the new announcement");

    const hiddenByOwner = await api(base, "/rest/v1/announcements?id=eq." + annId, {
      method: "PATCH",
      body: JSON.stringify({ active: false, level: "urgent" }),
    }, ownerTok);
    assert.equal(hiddenByOwner.status, 200);
    assert.equal(hiddenByOwner.json[0].active, false);

    const viewerHidden = await api(base, "/rest/v1/announcements?select=*", {}, viewerTok);
    assert.ok(!viewerHidden.json.some((row) => row.id === annId), "viewer must not see a pulled announcement");
    const adminSeesDraft = await api(base, "/rest/v1/announcements?select=*", {}, adminTok);
    assert.ok(adminSeesDraft.json.some((row) => row.id === annId), "admin still sees the draft");

    const viewerReads = await api(base, "/rest/v1/announcement_reads?select=*", {}, viewerTok);
    assert.equal(viewerReads.status, 200);
    assert.ok(viewerReads.json.length >= 2, "seeded read state is returned");
    assert.ok(viewerReads.json.every((row) => row.announcement_id !== "an-local-4"), "draft read state is not exposed");

    const markRead = await api(base, "/rest/v1/announcement_reads?on_conflict=user_id,announcement_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify([{
        announcement_id: "an-local-1",
        read_at: new Date().toISOString(),
        dismissed_at: null,
      }]),
    }, viewerTok);
    assert.equal(markRead.status, 201);
    assert.ok(markRead.json[0].read_at, "read timestamp is stored");

    const spoofRead = await api(base, "/rest/v1/announcement_reads", {
      method: "POST",
      body: JSON.stringify([{ user_id: "00000000-0000-4000-8000-000000000001", announcement_id: "an-local-1" }]),
    }, viewerTok);
    assert.equal(spoofRead.status, 403, "members cannot write another member's read state");

    const draftRead = await api(base, "/rest/v1/announcement_reads", {
      method: "POST",
      body: JSON.stringify([{ announcement_id: "an-local-4" }]),
    }, viewerTok);
    assert.equal(draftRead.status, 403, "members cannot mark an unpublished announcement");

    const unread = await api(base, "/rest/v1/announcement_reads?announcement_id=eq.an-local-1", {
      method: "PATCH",
      body: JSON.stringify({ read_at: null }),
    }, viewerTok);
    assert.equal(unread.status, 200);
    assert.equal(unread.json[0].read_at, null);

    const dismiss = await api(base, "/rest/v1/announcement_reads?on_conflict=user_id,announcement_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify([{
        announcement_id: "an-local-1",
        read_at: new Date().toISOString(),
        dismissed_at: new Date().toISOString(),
      }]),
    }, viewerTok);
    assert.equal(dismiss.status, 201);
    assert.ok(dismiss.json[0].dismissed_at, "dismiss timestamp is stored");

    const stats = await api(base, "/rest/v1/rpc/admin_announcement_stats", { method: "POST", body: "{}" }, ownerTok);
    assert.equal(stats.status, 200);
    assert.ok(Array.isArray(stats.json));
    assert.ok(stats.json.some((row) => row.announcement_id === "an-local-1" && row.dismissed_count >= 1));
    assert.equal((await api(base, "/rest/v1/rpc/admin_announcement_stats", { method: "POST", body: "{}" }, viewerTok)).status, 403);

    assert.equal((await api(base, "/rest/v1/announcement_reads?select=*", {}, pendingTok)).status, 403);
    assert.equal((await api(base, "/rest/v1/announcements?id=eq." + annId, { method: "DELETE" }, ownerTok)).status, 200);
    assert.equal((await api(base, "/rest/v1/announcements?id=eq." + annId, { method: "DELETE" }, viewerTok)).status, 403);
  });

  await test("JETRO RPG server-authoritative bootstrap, quests, FX, stocks and admin boundaries", async () => {
    const viewerTok = await login(base, "viewer@local.test");
    const boot = await api(base, "/rest/v1/rpc/rpg_bootstrap", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(boot.status, 200, boot.text);
    assert.equal(boot.json.character, null);

    const charName = "RPG Tester " + String(Date.now()).slice(-6);
    const created = await api(base, "/rest/v1/rpc/rpg_create_character", {
      method: "POST",
      body: JSON.stringify({
        p_name: charName,
        p_appearance: { skin: "warm", face: "face_classic", hair: "hair_short", hairColor: "black", top: "top_uniform", bottom: "bottom_jeans", shoes: "shoes_sneakers" },
      }),
    }, viewerTok);
    assert.equal(created.status, 200, created.text);
    assert.equal(created.json.name, charName);

    const duplicate = await api(base, "/rest/v1/rpc/rpg_create_character", {
      method: "POST", body: JSON.stringify({ p_name: charName + "2" }),
    }, viewerTok);
    assert.notEqual(duplicate.status, 200, "a member can only create one character");

    const after = await api(base, "/rest/v1/rpc/rpg_bootstrap", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(after.status, 200);
    assert.ok(after.json.inventory.length >= 5);
    assert.ok(after.json.character.rupiah >= 200000);

    const visit = await api(base, "/rest/v1/rpc/rpg_track", {
      method: "POST", body: JSON.stringify({ p_action: "visit", p_target: "plaza" }),
    }, viewerTok);
    assert.equal(visit.status, 200, visit.text);
    assert.ok(visit.json.completed.length >= 1, "first visit completes a quest");

    const stamp = await api(base, "/rest/v1/rpc/rpg_stamp_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "academy" }),
    }, viewerTok);
    assert.equal(stamp.status, 200, stamp.text);
    const afterStamp = await api(base, "/rest/v1/rpc/rpg_bootstrap", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(afterStamp.json.character.room_id, "plaza", "stamping another room keeps the character in Plaza");
    const worldEntry = await api(base, "/rest/v1/rpc/rpg_enter_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "world" }),
    }, viewerTok);
    assert.equal(worldEntry.status, 200, worldEntry.text);
    assert.equal(worldEntry.json.character.room_id, "world", "the shared world room is enterable");
    const backPlaza = await api(base, "/rest/v1/rpc/rpg_enter_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "plaza" }),
    }, viewerTok);
    assert.equal(backPlaza.status, 200, backPlaza.text);

    const dailyStatus = await api(base, "/rest/v1/rpc/rpg_daily_status", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(dailyStatus.status, 200, dailyStatus.text);
    assert.equal(dailyStatus.json.canSpin, true);
    assert.ok(dailyStatus.json.prizes.some((p) => p.key === "jackpot" && p.weight === 100), "jackpot is 1%");

    const spin = await api(base, "/rest/v1/rpc/rpg_daily_spin", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(spin.status, 200, spin.text);
    assert.ok(spin.json.prize && spin.json.prize.key, "a prize is selected");
    assert.equal(spin.json.canSpin, false);

    const spinAgain = await api(base, "/rest/v1/rpc/rpg_daily_spin", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(spinAgain.status, 400, "only one daily spin per day");

    const back = await api(base, "/rest/v1/rpc/rpg_bootstrap", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(back.json.dailySpin.canSpin, false);
    assert.ok(Array.isArray(back.json.dailyPrizes));

    const chat = await api(base, "/rest/v1/rpc/rpg_chat_send", {
      method: "POST", body: JSON.stringify({ p_room_id: "plaza", p_body: "Halo dari RPG check" }),
    }, viewerTok);
    assert.equal(chat.status, 200, chat.text);
    assert.equal(chat.json.name, charName);

    const dailyMissions = await api(base, "/rest/v1/rpc/rpg_daily_status", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(dailyMissions.status, 200, dailyMissions.text);
    assert.ok(dailyMissions.json.dailyClaimed >= 3, "visit, spin and chat claim three daily missions");
    assert.equal(dailyMissions.json.bonusRequired, 3);
    const dailyBonus = await api(base, "/rest/v1/rpc/rpg_daily_bonus", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(dailyBonus.status, 200, dailyBonus.text);
    assert.ok(dailyBonus.json.grant && dailyBonus.json.bonus.required === 3);
    const dailyBonusAgain = await api(base, "/rest/v1/rpc/rpg_daily_bonus", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(dailyBonusAgain.status, 400, "daily bonus can only be claimed once per day");

    const fx = await api(base, "/rest/v1/rpc/rpg_sync_fx_rate", {
      method: "POST", body: JSON.stringify({ p_rate: 16250, p_source: "test" }),
    }, viewerTok);
    assert.equal(fx.status, 200, fx.text);
    assert.equal(fx.json.rate, 16250);

    const exchange = await api(base, "/rest/v1/rpc/rpg_exchange", {
      method: "POST", body: JSON.stringify({ p_side: "to_usd", p_amount: 160000 }),
    }, viewerTok);
    assert.equal(exchange.status, 200, exchange.text);
    assert.ok(Number(exchange.json.character.usd) > 0);

    const trade = await api(base, "/rest/v1/rpc/rpg_trade_stock", {
      method: "POST", body: JSON.stringify({ p_ticker: "RDSR", p_side: "buy", p_shares: 1 }),
    }, viewerTok);
    assert.equal(trade.status, 200, trade.text);
    assert.equal(trade.json.order.ticker, "RDSR");

    const deniedRoom = await api(base, "/rest/v1/rpc/rpg_enter_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "executive" }),
    }, viewerTok);
    assert.equal(deniedRoom.status, 403, "ordinary members cannot enter the executive floor");
    const deniedDirut = await api(base, "/rest/v1/rpc/rpg_enter_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "dirut" }),
    }, viewerTok);
    assert.equal(deniedDirut.status, 403, "only the Dirut rank can enter the Dirut office");
    const deniedStampDirut = await api(base, "/rest/v1/rpc/rpg_stamp_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "dirut" }),
    }, viewerTok);
    assert.equal(deniedStampDirut.status, 403, "stamping into Dirut also respects rank 9");

    const emoteOne = await api(base, "/rest/v1/rpc/rpg_track", {
      method: "POST", body: JSON.stringify({ p_action: "emote", p_target: null }),
    }, viewerTok);
    assert.equal(emoteOne.status, 200, emoteOne.text);
    const emoteSpam = await api(base, "/rest/v1/rpc/rpg_track", {
      method: "POST", body: JSON.stringify({ p_action: "emote", p_target: null }),
    }, viewerTok);
    assert.equal(emoteSpam.status, 200, emoteSpam.text);
    const afterEmote = await api(base, "/rest/v1/rpc/rpg_bootstrap", { method: "POST", body: "{}" }, viewerTok);
    const emoteMission = afterEmote.json.quests.find((q) => q.quest_id === "daily_emote");
    assert.ok(emoteMission, "daily emote mission exists");
    assert.equal(emoteMission.progress, 1, "rapid emotes cannot spam mission progress");

    const deniedAdmin = await api(base, "/rest/v1/rpc/rpg_admin_overview", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(deniedAdmin.status, 403, "viewers cannot read the RPG admin centre");

    const adminTok = await login(base, "owner@local.test");
    const rankEight = await api(base, "/rest/v1/rpc/rpg_admin_set_rank", {
      method: "POST", body: JSON.stringify({ p_character: created.json.id, p_rank: 8 }),
    }, adminTok);
    assert.equal(rankEight.status, 200, rankEight.text);
    const dirutAsDirector = await api(base, "/rest/v1/rpc/rpg_enter_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "dirut" }),
    }, viewerTok);
    assert.equal(dirutAsDirector.status, 403, "rank 8 Director still cannot enter the Dirut office");
    const rankNine = await api(base, "/rest/v1/rpc/rpg_admin_set_rank", {
      method: "POST", body: JSON.stringify({ p_character: created.json.id, p_rank: 9 }),
    }, adminTok);
    assert.equal(rankNine.status, 200, rankNine.text);
    const dirutAsDirut = await api(base, "/rest/v1/rpc/rpg_enter_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "dirut" }),
    }, viewerTok);
    assert.equal(dirutAsDirut.status, 200, "rank 9 Dirut can enter the Dirut office");
    const backToPlaza = await api(base, "/rest/v1/rpc/rpg_enter_room", {
      method: "POST", body: JSON.stringify({ p_room_id: "plaza" }),
    }, viewerTok);
    assert.equal(backToPlaza.status, 200, backToPlaza.text);
    const overview = await api(base, "/rest/v1/rpc/rpg_admin_overview", { method: "POST", body: "{}" }, adminTok);
    assert.equal(overview.status, 200, overview.text);
    assert.ok(overview.json.characters >= 1);

    const leaderboard = await api(base, "/rest/v1/rpc/rpg_leaderboard", {
      method: "POST", body: JSON.stringify({ p_kind: "level" }),
    }, viewerTok);
    assert.equal(leaderboard.status, 200);
    assert.ok(Array.isArray(leaderboard.json));

    const hug = await api(base, "/rest/v1/rpc/rpg_chat_send", {
      method: "POST", body: JSON.stringify({ p_room_id: "plaza", p_body: "x".repeat(500) }),
    }, viewerTok);
    assert.equal(hug.status, 400, "chat length is enforced server-side");
  });

  await test("JETRO RPG guilds support join/leave, roles, banner data and the weekly war", async () => {
    const viewerTok = await login(base, "viewer@local.test");
    const before = await api(base, "/rest/v1/rpc/rpg_my_guild", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(before.status, 200, before.text);
    assert.ok(before.json?.id, "a new character starts in a division guild");
    assert.ok(["leader", "member", "officer"].includes(before.json.member_role));

    const leave = await api(base, "/rest/v1/rpc/rpg_guild_leave", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(leave.status, 200, leave.text);
    const empty = await api(base, "/rest/v1/rpc/rpg_my_guild", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(empty.json, null);

    const board = await api(base, "/rest/v1/rpc/rpg_guild_board", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(board.status, 200, board.text);
    const target = board.json.find((g) => g.id !== before.json.id);
    assert.ok(target, "the board lists another joinable guild");
    const join = await api(base, "/rest/v1/rpc/rpg_guild_join", {
      method: "POST", body: JSON.stringify({ p_guild_id: target.id }),
    }, viewerTok);
    assert.equal(join.status, 200, join.text);
    assert.equal(join.json.id, target.id);
    assert.ok(["leader", "officer", "member"].includes(join.json.member_role));

    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lVn7WQAAAABJRU5ErkJggg==";
    const profile = await api(base, "/rest/v1/rpc/rpg_guild_update_profile", {
      method: "POST",
      body: JSON.stringify({ p_motto: "Test motto", p_logo_data: png, p_banner_data: png, p_banner_name: "Test banner" }),
    }, viewerTok);
    assert.equal(profile.status, 200, profile.text);
    assert.equal(profile.json.motto, "Test motto");
    assert.equal(profile.json.banner_name, "Test banner");
    assert.ok(profile.json.logo_data.startsWith("data:image/png;base64,"));

    const warStart = await api(base, "/rest/v1/rpc/rpg_guild_war_start", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(warStart.status, 200, warStart.text);
    assert.ok(warStart.json.runId);
    assert.equal(warStart.json.tasks.phase2.vehicles.length, 8);
    assert.equal(warStart.json.tasks.phase1.sequence.length, 5);
    assert.equal(warStart.json.tasks.phase2.vehicles[0].gate, undefined, "hidden gate answers are not exposed");

    const warSubmit = await api(base, "/rest/v1/rpc/rpg_guild_war_submit", {
      method: "POST",
      body: JSON.stringify({
        p_run_id: warStart.json.runId,
        p_phase1: { sequence: warStart.json.tasks.phase1.sequence },
        p_phase2: { gates: [0, 0, 0, 0, 0, 0, 0, 0] },
        p_phase3: { budget: [2, 4, 3] },
        p_duration_ms: 30000,
      }),
    }, viewerTok);
    assert.equal(warSubmit.status, 200, warSubmit.text);
    assert.ok(warSubmit.json.score >= 0 && warSubmit.json.score <= 100);

    const repeat = await api(base, "/rest/v1/rpc/rpg_guild_war_start", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(repeat.status, 400, "one guild war run per week");

    const warStatus = await api(base, "/rest/v1/rpc/rpg_guild_war_status", { method: "POST", body: "{}" }, viewerTok);
    assert.equal(warStatus.status, 200, warStatus.text);
    assert.ok(Array.isArray(warStatus.json.standings));
    assert.equal(warStatus.json.myRun.submitted, true);
  });

  await test("JETRO RPG collision overrides are readable by members and writable only by admin", async () => {
    const ownerTok = await login(base, "owner@local.test");
    const saved = await api(base, "/rest/v1/rpc/rpg_admin_save_collision", {
      method: "POST",
      body: JSON.stringify({ p_room_id: "plaza", p_add: [[30, 16]], p_remove: [[21, 25]] }),
    }, ownerTok);
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json.add.length, 1);
    assert.equal(saved.json.remove.length, 1);

    const read = await api(base, "/rest/v1/rpc/rpg_collision_overrides", {
      method: "POST", body: JSON.stringify({ p_room_id: "plaza" }),
    }, ownerTok);
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(read.json.add, [[30, 16]]);

    const viewerTok = await login(base, "viewer@local.test");
    const denied = await api(base, "/rest/v1/rpc/rpg_admin_save_collision", {
      method: "POST",
      body: JSON.stringify({ p_room_id: "plaza", p_add: [[1, 1]], p_remove: [] }),
    }, viewerTok);
    assert.equal(denied.status, 403, "only admin can save collision overrides");
  });

  await test("store.reset() restores clean initial fixtures", async () => {
    const resetDb = store.reset();
    assert.equal(resetDb.users.length, 6);
    assert.equal(resetDb.quiz_questions.length, 4);
  });

  console.log(`\nLocal server & runtime safeguards: ${passed} passed.`);
} finally {
  server.close();
  if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
}
