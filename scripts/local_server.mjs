#!/usr/bin/env node
// Local isolated development server & Supabase simulation layer.
// Serves static frontend assets AND simulates Supabase Auth, PostgREST, and RPCs
// backed by a local JSON store (.local-db.json).
//
// Usage:
//   node scripts/local_server.mjs           # build local shell + start on http://127.0.0.1:4173
//   node scripts/local_server.mjs --reset   # reset .local-db.json to initial fixtures
//   node scripts/local_server.mjs --port 4200

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInitialDb, createAnnouncementFixtures } from "./local_fixtures.mjs";
import { createRunnerFixtures } from "./runner_fixtures.mjs";
import { handleRunnerRpc } from "./local_runner.mjs";
import { handleRpgRpc } from "./local_rpg.mjs";
import {
  ensureCapsuleState,
  handleCapsuleRpc,
  capsuleCanReadStoragePath,
  capsuleCanWriteStoragePath,
  capsuleCanDeleteStoragePath,
} from "./local_capsules.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const DEFAULT_DB_PATH = path.join(ROOT, ".local-db.json");
const LOCAL_STORAGE = path.join(ROOT, ".local-storage");
const DIST = path.join(ROOT, "dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function makeToken(userId, kind = "access") {
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, kind, iat: Date.now(), nonce: crypto.randomBytes(6).toString("hex") })
  ).toString("base64url");
  return `local.${kind}.${payload}`;
}

function parseToken(token) {
  if (!token || !token.startsWith("local.")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[2], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function maskEmployeeNumber(nk) {
  const s = String(nk || "").trim();
  if (s.length <= 4) return "****";
  return s.slice(0, Math.min(3, s.length - 4)) + "****" + s.slice(-4);
}

function predicateForScore(pct) {
  if (pct >= 90) return "Sangat Baik";
  if (pct >= 80) return "Baik";
  if (pct >= 75) return "Lulus";
  return "Belum Lulus";
}

function deterministicShuffle(items, seed) {
  const arr = [...items];
  let h = crypto.createHash("sha256").update(String(seed)).digest();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = h[i % h.length] % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createLocalStore(dbPath = DEFAULT_DB_PATH) {
  let db;
  function load() {
    if (fs.existsSync(dbPath)) {
      db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    } else {
      db = createInitialDb();
      save();
    }
    return db;
  }
  function save() {
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), "utf8");
  }
  function reset() {
    db = createInitialDb();
    save();
    return db;
  }
  load();
  return {
    get: () => db,
    save,
    reset,
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBodyBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function safeStorageParts(encodedPath) {
  const raw = decodeURIComponent(encodedPath);
  if (!raw || raw.includes("\\") || raw.split("/").some((p) => p === "..")) return null;
  return raw.split("/").filter(Boolean);
}

const LOCAL_STORAGE_SIGN_SECRET = "jetro-local-storage-signing-key";
function storageSignToken(bucket, name, expiresAt) {
  const payload = Buffer.from(JSON.stringify({ bucket, name, exp: expiresAt })).toString("base64url");
  const sig = crypto.createHmac("sha256", LOCAL_STORAGE_SIGN_SECRET).update(payload).digest("base64url");
  return payload + "." + sig;
}
function verifyStorageToken(token, bucket, name) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return false;
  const expected = crypto.createHmac("sha256", LOCAL_STORAGE_SIGN_SECRET).update(parts[0]).digest("base64url");
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    return payload.bucket === bucket && payload.name === name && Number(payload.exp) > Date.now();
  } catch {
    return false;
  }
}
function detectImageMime(buffer) {
  if (!buffer || buffer.length < 12) return "";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
      buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return "image/png";
  if (buffer.slice(0, 4).toString("ascii") === "RIFF" && buffer.slice(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "";
}

function maskWhistleName(name) {
  const s = String(name || "").trim();
  if (!s) return null;
  const parts = s.split(/\s+/);
  if (parts.length === 1) return parts[0];
  return parts[0] + " " + parts[1].charAt(0) + ".";
}

function campaignOpen(c) {
  // Whistle campaigns are open-ended; closing is controlled only by is_open.
  return !!(c && c.is_open);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message, message, msg: message });
}

export function createLocalServer(options = {}) {
  const dbPath = options.dbPath || DEFAULT_DB_PATH;
  const staticRoot = options.root || DIST;
  const store = createLocalStore(dbPath);
  fs.mkdirSync(LOCAL_STORAGE, { recursive: true });
  const db0 = store.get();
  if (!Array.isArray(db0.whistle_campaigns)) db0.whistle_campaigns = [];
  // Existing local databases get Runner fixtures without wiping user work.
  if (!db0.runner_seed_meta) {
    const runnerSeed = createRunnerFixtures(db0.users);
    for (const key of Object.keys(runnerSeed)) {
      if (Array.isArray(runnerSeed[key]) && (!Array.isArray(db0[key]) || db0[key].length === 0)) {
        db0[key] = runnerSeed[key];
      }
    }
    db0.runner_seed_meta = runnerSeed.runner_seed_meta;
    store.save();
  }
  if (!Array.isArray(db0.whistle_messages)) db0.whistle_messages = [];
  if (!db0.announcement_seed_meta) {
    const announcementSeed = createAnnouncementFixtures(db0.users);
    if (!Array.isArray(db0.announcements) || db0.announcements.length === 0) {
      db0.announcements = announcementSeed.announcements;
    }
    if (!Array.isArray(db0.announcement_reads) || db0.announcement_reads.length === 0) {
      db0.announcement_reads = announcementSeed.announcement_reads;
    }
    db0.announcement_seed_meta = announcementSeed.announcement_seed_meta;
  }
  if (!Array.isArray(db0.announcements)) db0.announcements = [];
  if (!Array.isArray(db0.announcement_reads)) db0.announcement_reads = [];
  if (!Array.isArray(db0.agenda_events)) db0.agenda_events = [];
  if (!Array.isArray(db0.agenda_attendance)) db0.agenda_attendance = [];
  if (!Array.isArray(db0.member_availability)) db0.member_availability = [];
  if (!db0.flags) db0.flags = {};
  if (!db0.flags.whistle_app) {
    db0.flags.whistle_app = { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"] };
  }
  if (!db0.flags.time_capsule) {
    db0.flags.time_capsule = { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"] };
  }
  ensureCapsuleState(db0);
  store.save();

  function authUserFromReq(req) {
    const auth = req.headers["authorization"] || "";
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    if (!m) return null;
    const parsed = parseToken(m[1]);
    if (!parsed || parsed.kind !== "access") return null;
    return store.get().users.find((u) => u.id === parsed.sub) || null;
  }

  function isApprovedMember(user) {
    return !!(user && user.status === "approved" && user.active !== false);
  }

  function isEditor(user) {
    return isApprovedMember(user) && ["owner", "admin", "maintainer"].includes(user.role);
  }

  function isAdmin(user) {
    return isApprovedMember(user) && ["owner", "admin"].includes(user.role);
  }

  function sanitizeProfile(u) {
    return {
      id: u.id,
      email: u.email,
      role: u.role,
      status: u.status,
      active: u.active !== false,
      display_name: u.display_name || "",
      nickname: u.nickname || "",
      bidang: u.bidang || "",
      created_at: u.created_at,
    };
  }

  function browserLabel(ua) {
    const s = String(ua || "");
    const browser = /Edg(e)?\//.test(s) ? "Edge" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : "Lainnya";
    const os = /Windows/.test(s) ? "Windows" : /Android/.test(s) ? "Android" : /iPhone|iPad/.test(s) ? "iOS" : /Mac OS X/.test(s) ? "macOS" : /Linux/.test(s) ? "Linux" : "?";
    return browser + " · " + os;
  }

  function buildAdminDashboard(db) {
    const DAY = 86_400_000;
    const now = Date.now();
    const users = Array.isArray(db.users) ? db.users : [];
    const visits = Array.isArray(db.visits) ? db.visits : [];
    const presence = Object.values(db.presence || {});
    const roles = {};
    for (const u of users) roles[u.role] = (roles[u.role] || 0) + 1;

    const startOfDay = (offset) => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + offset);
      return d;
    };
    const dayKey = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    const daily = [];
    const signups = [];
    for (let i = -13; i <= 0; i++) {
      const start = startOfDay(i);
      const end = startOfDay(i + 1);
      const from = start.getTime();
      const to = end.getTime();
      const dayVisits = visits.filter((v) => {
        const t = new Date(v.created_at).getTime();
        return t >= from && t < to;
      });
      daily.push({
        date: dayKey(start),
        visits: dayVisits.length,
        visitors: new Set(dayVisits.map((v) => v.visitor_id)).size,
      });
      signups.push({
        date: dayKey(start),
        count: users.filter((u) => {
          const t = new Date(u.created_at).getTime();
          return t >= from && t < to;
        }).length,
      });
    }

    const devices = {};
    const pages = {};
    for (const v of visits) {
      const label = browserLabel(v.ua);
      devices[label] = (devices[label] || 0) + 1;
      const page = v.path || "(tidak diketahui)";
      pages[page] = (pages[page] || 0) + 1;
    }
    const top = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, count]) => ({ label, count }));
    const live = presence.filter((p) => new Date(p.last_seen).getTime() > now - 120_000);

    return {
      users: {
        total: users.length,
        approved: users.filter((u) => u.status === "approved").length,
        pending: users.filter((u) => u.status === "pending").length,
        rejected: users.filter((u) => u.status === "rejected").length,
        active: users.filter((u) => u.active !== false).length,
        inactive: users.filter((u) => u.active === false).length,
        new_7d: users.filter((u) => new Date(u.created_at).getTime() > now - 7 * DAY).length,
        new_30d: users.filter((u) => new Date(u.created_at).getTime() > now - 30 * DAY).length,
      },
      roles,
      traffic: {
        total_visits: visits.length,
        unique_visitors: new Set(visits.map((v) => v.visitor_id)).size,
        unique_ips: new Set(visits.map((v) => v.ip_masked || "unknown")).size,
        visits_24h: visits.filter((v) => new Date(v.created_at).getTime() > now - DAY).length,
        visits_7d: visits.filter((v) => new Date(v.created_at).getTime() > now - 7 * DAY).length,
        visits_30d: visits.filter((v) => new Date(v.created_at).getTime() > now - 30 * DAY).length,
        active_now: live.length,
      },
      daily,
      signups,
      devices: top(devices),
      pages: top(pages),
    };
  }

  async function handleAuth(req, res, urlObj) {
    const subPath = urlObj.pathname.slice("/auth/v1".length);
    const body = req.method === "GET" ? {} : await readJsonBody(req);
    const db = store.get();

    if (req.method === "POST" && subPath === "/token") {
      const grantType = urlObj.searchParams.get("grant_type");
      if (grantType === "password") {
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const user = db.users.find((u) => u.email.toLowerCase() === email && u.password === password);
        if (!user) return sendError(res, 400, "Invalid login credentials (local simulation)");
        return sendJson(res, 200, {
          access_token: makeToken(user.id, "access"),
          refresh_token: makeToken(user.id, "refresh"),
          expires_in: 3600,
          token_type: "bearer",
          user: { id: user.id, email: user.email, user_metadata: { full_name: user.display_name } },
        });
      }
      if (grantType === "refresh_token") {
        const parsed = parseToken(body.refresh_token);
        const user = parsed && parsed.kind === "refresh" ? db.users.find((u) => u.id === parsed.sub) : null;
        if (!user) return sendError(res, 401, "Invalid refresh token");
        return sendJson(res, 200, {
          access_token: makeToken(user.id, "access"),
          refresh_token: makeToken(user.id, "refresh"),
          expires_in: 3600,
          token_type: "bearer",
          user: { id: user.id, email: user.email },
        });
      }
      return sendError(res, 400, "Unsupported grant_type");
    }

    if (req.method === "GET" && subPath === "/user") {
      const user = authUserFromReq(req);
      if (!user) return sendError(res, 401, "Invalid or expired local token");
      return sendJson(res, 200, { id: user.id, email: user.email, user_metadata: { full_name: user.display_name } });
    }

    if (req.method === "PUT" && subPath === "/user") {
      const user = authUserFromReq(req);
      if (!user) return sendError(res, 401, "Unauthorized");
      if (body.password) {
        user.password = String(body.password);
        store.save();
      }
      return sendJson(res, 200, { id: user.id, email: user.email });
    }

    if (req.method === "POST" && subPath === "/signup") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const fullName = String(body.data?.full_name || email.split("@")[0] || "User").trim();
      if (!email || password.length < 8) {
        return sendError(res, 400, "Email valid dan password minimal 8 karakter wajib diisi.");
      }
      if (db.users.some((u) => u.email.toLowerCase() === email)) {
        return sendError(res, 400, "User already registered");
      }
      const newUser = {
        id: crypto.randomUUID(),
        email,
        password,
        role: "viewer",
        status: "pending",
        active: true,
        display_name: fullName,
        nickname: fullName.split(/\s+/)[0] || "",
        bidang: "",
        created_at: new Date().toISOString(),
      };
      db.users.push(newUser);
      store.save();
      return sendJson(res, 200, {
        access_token: makeToken(newUser.id, "access"),
        refresh_token: makeToken(newUser.id, "refresh"),
        expires_in: 3600,
        user: { id: newUser.id, email: newUser.email, user_metadata: { full_name: fullName } },
      });
    }

    if (req.method === "POST" && (subPath === "/recover" || subPath === "/otp")) {
      return sendJson(res, 200, { ok: true, simulated: true });
    }

    return sendError(res, 404, "Unknown local auth endpoint: " + subPath);
  }

  async function handleRpc(req, res, rpcName) {
    const db = store.get();
    const user = authUserFromReq(req);
    const body = await readJsonBody(req);

    if (rpcName === "verify_quiz_certificate") {
      const code = String(body.p_code || "").trim().toUpperCase();
      const cert = db.quiz_certificates.find((c) => c.verify_code.toUpperCase() === code);
      if (!cert) return sendJson(res, 200, { valid: false, status: "not_found" });
      if (cert.status === "revoked") return sendJson(res, 200, { valid: false, status: "revoked" });
      return sendJson(res, 200, {
        valid: true,
        status: cert.status,
        certificate_no: cert.certificate_no,
        participant_name: cert.participant_name,
        employee_number_masked: cert.employee_number_masked || maskEmployeeNumber(cert.employee_number),
        bidang: cert.bidang,
        exam_name: cert.exam_name,
        score_percent: cert.score_percent,
        predicate: cert.predicate,
        issued_at: cert.issued_at,
      });
    }

    if (rpcName === "get_app_flags") {
      return sendJson(res, 200, db.flags || {});
    }

    if (rpcName === "log_visit") {
      if (user) {
        db.visits.unshift({
          id: crypto.randomUUID(),
          visitor_id: body.p_visitor_id || "",
          session_id: body.p_session_id || "",
          user_id: user.id,
          email: user.email,
          display_name: user.display_name,
          nickname: user.nickname,
          role: user.role,
          path: body.p_path || "#/dashboard",
          ua: body.p_ua || "",
          ip_masked: "127.0.0.x",
          created_at: new Date().toISOString(),
        });
        db.visits = db.visits.slice(0, 200);
        store.save();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (rpcName === "touch_presence") {
      if (user && body.p_session_id) {
        db.presence[body.p_session_id] = {
          visitor_id: body.p_visitor_id || "",
          session_id: body.p_session_id,
          user_id: user.id,
          email: user.email,
          display_name: user.display_name,
          nickname: user.nickname,
          role: user.role,
          path: body.p_path || "#/dashboard",
          ua: body.p_ua || "",
          ip_masked: "127.0.0.x",
          last_seen: new Date().toISOString(),
        };
        store.save();
      }
      return sendJson(res, 200, { ok: true });
    }

    // Whistle public RPCs (no login)
    if (rpcName === "get_whistle_public") {
      if (!Array.isArray(db.whistle_campaigns)) db.whistle_campaigns = [];
      if (!Array.isArray(db.whistle_messages)) db.whistle_messages = [];
      const campaign = db.whistle_campaigns.find((c) => c.active) || null;
      if (!campaign) {
        return sendJson(res, 200, {
          campaign: null,
          messages: [],
          stats: { total: 0, anonymous: 0, last24h: 0, categories: {} },
        });
      }
      const limit = Math.max(1, Math.min(500, Number(body.p_limit) || 300));
      const published = db.whistle_messages
        .filter((m) => m.campaign_id === campaign.id && m.status === "published")
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      const categories = {};
      for (const m of published) categories[m.category] = (categories[m.category] || 0) + 1;
      const rows = published.slice(0, limit).map((m) => ({
        id: m.id,
        category: m.category,
        body: m.message,
        anonymous: m.anonymous !== false,
        display_name: m.anonymous !== false ? null : maskWhistleName(m.submitter_name),
        created_at: m.created_at,
      }));
      return sendJson(res, 200, {
        campaign: {
          id: campaign.id,
          title: campaign.title,
          recipient_name: campaign.recipient_name,
          recipient_title: campaign.recipient_title || null,
          event_name: campaign.event_name || null,
          organization: campaign.organization || null,
          description: campaign.description || null,
          photo_path: campaign.photo_path || null,
          public_wall: campaign.public_wall !== false,
          allow_anonymous: campaign.allow_anonymous !== false,
          is_open: campaignOpen(campaign),
          closes_at: campaign.closes_at || null,
          moderate: !!campaign.moderate,
        },
        messages: campaign.public_wall !== false ? rows : [],
        stats: {
          total: published.length,
          anonymous: published.filter((m) => m.anonymous !== false).length,
          last24h: published.filter((m) => Date.now() - new Date(m.created_at).getTime() <= 86_400_000).length,
          categories,
        },
      });
    }

    if (rpcName === "submit_whistle_message") {
      if (!Array.isArray(db.whistle_campaigns)) db.whistle_campaigns = [];
      if (!Array.isArray(db.whistle_messages)) db.whistle_messages = [];
      const campaign = db.whistle_campaigns.find((c) => c.id === body.p_campaign_id && c.active);
      if (!campaign) return sendError(res, 400, "Kampanye tidak aktif. Muat ulang halaman.");
      if (!campaignOpen(campaign)) return sendError(res, 400, "Periode pengiriman pesan sudah ditutup.");
      if (String(body.p_hp || "").trim()) return sendError(res, 400, "Pesan tidak dapat dikirim.");
      const message = String(body.p_message || "").trim();
      if (message.length < 3) return sendError(res, 400, "Pesan terlalu pendek.");
      if (message.length > 4000) return sendError(res, 400, "Pesan maksimal 4.000 karakter.");
      const allowed = ["Apresiasi", "Saran", "Pertanyaan", "Keluhan", "Ide", "Lainnya"];
      const category = allowed.includes(body.p_category) ? body.p_category : "Lainnya";
      const anonymous = body.p_anonymous !== false;
      const name = String(body.p_name || "").trim();
      if (name.length > 120) return sendError(res, 400, "Nama maksimal 120 karakter.");
      if (!anonymous && !name) return sendError(res, 400, "Isi nama atau pilih anonim.");
      if (anonymous && campaign.allow_anonymous === false) {
        return sendError(res, 400, "Kampanye ini mewajibkan nama pengirim.");
      }
      const contact = String(body.p_contact || "").trim();
      if (contact.length > 200) return sendError(res, 400, "Kontak maksimal 200 karakter.");
      const nowIso = new Date().toISOString();
      const status = campaign.moderate ? "pending" : "published";
      const rec = {
        id: "wm-local-" + crypto.randomUUID().slice(0, 8),
        campaign_id: campaign.id,
        message,
        category,
        submitter_name: anonymous ? null : name,
        anonymous,
        contact: contact || null,
        status,
        ip_hash: "local",
        user_agent: String(body.p_ua || "").slice(0, 300),
        created_at: nowIso,
      };
      db.whistle_messages.unshift(rec);
      store.save();
      return sendJson(res, 200, {
        ok: true,
        id: rec.id,
        status,
        moderated: !!campaign.moderate,
        public_wall: campaign.public_wall !== false,
      });
    }

    if (rpcName === "runner_public_activity") {
      const publicBody = { ...(body || {}) };
      if (body && body.p_token != null) publicBody.token = body.p_token;
      const result = handleRunnerRpc(rpcName, publicBody, db, user);
      if (!result) return sendError(res, 404, "Unknown local runner RPC: " + rpcName);
      if (!result.ok) return sendError(res, result.status || 400, result.error || "Runner request gagal.");
      return sendJson(res, 200, result.data);
    }

    // All remaining RPCs require an approved, active member
    if (!isApprovedMember(user)) {
      return sendError(res, 403, "Akses ditolak: akun belum disetujui atau belum login.");
    }

    // JETRO RPG RPCs (local simulation of migration/41_jetro_rpg.sql)
    if (rpcName.startsWith("rpg_")) {
      const result = handleRpgRpc(rpcName, body, db, user);
      if (!result) return sendError(res, 404, "Unknown local RPG RPC: " + rpcName);
      if (!result.ok) return sendError(res, result.status || 400, result.error || "RPG request gagal.");
      store.save();
      return sendJson(res, 200, result.data);
    }

    // Jetro Time Capsule RPCs (local simulation of migrations 38-39)
    if (rpcName === "get_time_capsule_settings" || rpcName.startsWith("capsule_")) {
      const result = handleCapsuleRpc(rpcName, body, db, user);
      if (!result) return sendError(res, 404, "Unknown local Time Capsule RPC: " + rpcName);
      if (!result.ok) return sendError(res, result.status || 400, result.error || "Time Capsule request gagal.");
      store.save();
      return sendJson(res, 200, result.data);
    }

    // Jetro Runner RPCs (local simulation of migration/35_runner.sql)
    if (rpcName.startsWith("runner_")) {
      const runnerBody = {
        ...(body || {}),
        ...((body && body.p_payload && typeof body.p_payload === "object") ? body.p_payload : {}),
      };
      if (body) {
        if (body.p_action != null) runnerBody.action = body.p_action;
        if (body.p_activity != null) runnerBody.activity = body.p_activity;
        if (body.p_points != null) runnerBody.points = body.p_points;
        if (body.p_id != null) runnerBody.id = body.p_id;
        if (body.p_limit != null) runnerBody.limit = body.p_limit;
        if (body.p_before !== undefined) runnerBody.before = body.p_before;
        if (body.p_type !== undefined) runnerBody.type = body.p_type;
        if (body.p_metric != null) runnerBody.metric = body.p_metric;
        if (body.p_period != null) runnerBody.period = body.p_period;
      }
      const result = handleRunnerRpc(rpcName, runnerBody, db, user);
      if (!result) return sendError(res, 404, "Unknown local runner RPC: " + rpcName);
      if (!result.ok) return sendError(res, result.status || 400, result.error || "Runner request gagal.");
      store.save();
      return sendJson(res, 200, result.data);
    }

    // Agenda RSVP + member availability
    if (rpcName === "get_agenda_attendance") {
      if (!Array.isArray(db.agenda_attendance)) db.agenda_attendance = [];
      const members = db.users.filter((u) => u.status === "approved" && u.active !== false);
      const activeIds = new Set(members.map((u) => u.id));
      const events = {};
      for (const row of db.agenda_attendance) {
        if (!activeIds.has(row.member_id)) continue;
        if (!events[row.event_id]) events[row.event_id] = { attending: 0, not_attending: 0, mine: null };
        if (row.response === "attending") events[row.event_id].attending += 1;
        if (row.response === "not_attending") events[row.event_id].not_attending += 1;
        if (row.member_id === user.id) events[row.event_id].mine = row.response;
      }
      return sendJson(res, 200, { total_members: members.length, events });
    }

    if (rpcName === "set_agenda_attendance") {
      if (!Array.isArray(db.agenda_attendance)) db.agenda_attendance = [];
      const event = db.agenda_events.find((row) => row.id === body.p_event_id);
      if (!event) return sendError(res, 400, "Kegiatan tidak ditemukan.");
      if (event.status === "cancelled") return sendError(res, 400, "Kegiatan ini sudah dibatalkan.");
      if (!["attending", "not_attending"].includes(body.p_response)) {
        return sendError(res, 400, "Respons kehadiran tidak valid.");
      }
      let row = db.agenda_attendance.find((item) => item.event_id === event.id && item.member_id === user.id);
      if (row) {
        row.response = body.p_response;
        row.responded_at = new Date().toISOString();
        row.updated_at = row.responded_at;
      } else {
        row = {
          id: crypto.randomUUID(),
          event_id: event.id,
          member_id: user.id,
          response: body.p_response,
          responded_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        db.agenda_attendance.push(row);
      }
      store.save();
      return sendJson(res, 200, row);
    }

    if (rpcName === "get_event_attendance_details") {
      const event = db.agenda_events.find((row) => row.id === body.p_event_id);
      if (!event) return sendError(res, 404, "Kegiatan tidak ditemukan.");
      if (!isEditor(user) && event.created_by !== user.id) {
        return sendError(res, 403, "Hanya penyelenggara atau editor yang dapat melihat daftar kehadiran.");
      }
      const responses = new Map(
        (db.agenda_attendance || [])
          .filter((row) => row.event_id === event.id)
          .map((row) => [row.member_id, row.response])
      );
      const rows = db.users
        .filter((u) => u.status === "approved" && u.active !== false)
        .map((u) => ({
          member_id: u.id,
          name: u.display_name || u.nickname || u.email,
          response: responses.get(u.id) || null,
        }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name), "id"));
      return sendJson(res, 200, rows);
    }

    if (rpcName === "get_member_availability") {
      if (!Array.isArray(db.member_availability)) db.member_availability = [];
      const active = new Map(
        db.users
          .filter((u) => u.status === "approved" && u.active !== false)
          .map((u) => [u.id, u.display_name || u.nickname || u.email])
      );
      const rows = db.member_availability
        .filter((row) => active.has(row.member_id))
        .map((row) => ({
          ...row,
          name: active.get(row.member_id),
          mine: row.member_id === user.id,
        }))
        .sort((a, b) => String(a.availability_date).localeCompare(String(b.availability_date)));
      return sendJson(res, 200, rows);
    }

    if (rpcName === "set_member_availability") {
      if (!Array.isArray(db.member_availability)) db.member_availability = [];
      const date = String(body.p_date || "").slice(0, 10);
      const type = body.p_type === "time_range" ? "time_range" : "all_day";
      let start = body.p_start || null;
      let end = body.p_end || null;
      const note = String(body.p_note || "").trim().slice(0, 300);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendError(res, 400, "Tanggal wajib diisi.");
      if (type === "time_range") {
        if (!start || !end || end <= start) {
          return sendError(res, 400, "Jam selesai harus setelah jam mulai.");
        }
      } else {
        start = null;
        end = null;
      }
      let row = body.p_id ? db.member_availability.find((item) => item.id === body.p_id) : null;
      if (body.p_id && (!row || row.member_id !== user.id)) {
        return sendError(res, 403, "Entri ketersediaan bukan milikmu.");
      }
      if (row) {
        Object.assign(row, {
          availability_date: date,
          availability_type: type,
          start_time: start,
          end_time: end,
          note,
          updated_at: new Date().toISOString(),
        });
      } else {
        row = {
          id: crypto.randomUUID(),
          member_id: user.id,
          availability_date: date,
          availability_type: type,
          start_time: start,
          end_time: end,
          note,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        db.member_availability.push(row);
      }
      store.save();
      return sendJson(res, 200, row);
    }

    if (rpcName === "delete_member_availability") {
      if (!Array.isArray(db.member_availability)) db.member_availability = [];
      const row = db.member_availability.find((item) => item.id === body.p_id);
      if (!row || row.member_id !== user.id) {
        return sendError(res, 403, "Entri ketersediaan bukan milikmu.");
      }
      db.member_availability = db.member_availability.filter((item) => item.id !== body.p_id);
      store.save();
      return sendJson(res, 200, { ok: true });
    }

    // Whistle member inbox + admin management
    if (rpcName === "get_whistle_inbox") {
      if (!Array.isArray(db.whistle_campaigns)) db.whistle_campaigns = [];
      if (!Array.isArray(db.whistle_messages)) db.whistle_messages = [];
      const admin = isAdmin(user);
      const campaigns = [...db.whistle_campaigns]
        .sort((a, b) => Number(b.active) - Number(a.active) || String(b.updated_at).localeCompare(String(a.updated_at)))
        .map((c) => ({
          ...c,
          message_count: db.whistle_messages.filter((m) => m.campaign_id === c.id).length,
          pending_count: db.whistle_messages.filter((m) => m.campaign_id === c.id && m.status === "pending").length,
        }));
      const active = campaigns.find((c) => c.active) || null;
      const messages = [...db.whistle_messages]
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, 1000)
        .map((m) => {
          const cp = db.whistle_campaigns.find((c) => c.id === m.campaign_id);
          return {
            id: m.id,
            campaign_id: m.campaign_id,
            campaign_title: cp ? cp.title : "",
            body: m.message,
            category: m.category,
            submitter_name: m.submitter_name || null,
            anonymous: m.anonymous !== false,
            contact: admin ? (m.contact || null) : null,
            status: m.status,
            created_at: m.created_at,
          };
        });
      return sendJson(res, 200, {
        campaigns,
        messages,
        active,
        is_admin: admin,
        stats: {
          total: db.whistle_messages.length,
          pending: db.whistle_messages.filter((m) => m.status === "pending").length,
          last24h: db.whistle_messages.filter((m) => Date.now() - new Date(m.created_at).getTime() <= 86_400_000).length,
        },
      });
    }

    if (rpcName === "whistle_save_campaign") {
      if (!isAdmin(user)) return sendError(res, 403, "Hanya admin yang dapat mengelola kampanye Whistle.");
      if (!Array.isArray(db.whistle_campaigns)) db.whistle_campaigns = [];
      const title = String(body.p_title || "").trim();
      const recipient = String(body.p_recipient_name || "").trim();
      if (!title) return sendError(res, 400, "Judul kampanye wajib diisi.");
      if (!recipient) return sendError(res, 400, "Nama penerima wajib diisi.");
      const photo = String(body.p_photo_path || "").trim() || null;
      if (photo && (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,220}$/.test(photo) || photo.includes(".."))) {
        return sendError(res, 400, "Path foto tidak valid.");
      }
      const nowIso = new Date().toISOString();
      let target = body.p_id ? db.whistle_campaigns.find((c) => c.id === body.p_id) : null;
      if (body.p_id && !target) return sendError(res, 404, "Kampanye tidak ditemukan.");
      if (!target) {
        target = {
          id: "wc-local-" + crypto.randomUUID().slice(0, 8),
          active: db.whistle_campaigns.length === 0,
          created_at: nowIso,
          updated_at: nowIso,
        };
        db.whistle_campaigns.push(target);
      }
      Object.assign(target, {
        title,
        recipient_name: recipient,
        recipient_title: String(body.p_recipient_title || "").trim() || null,
        event_name: String(body.p_event_name || "").trim() || null,
        organization: String(body.p_organization || "").trim() || null,
        description: String(body.p_description || "").trim() || null,
        photo_path: photo,
        public_wall: body.p_public_wall !== false,
        allow_anonymous: body.p_allow_anonymous !== false,
        is_open: body.p_is_open !== false,
        moderate: !!body.p_moderate,
        closes_at: null,
        updated_at: nowIso,
      });
      store.save();
      return sendJson(res, 200, target.id);
    }

    if (rpcName === "whistle_set_active") {
      if (!isAdmin(user)) return sendError(res, 403, "Hanya admin yang dapat mengaktifkan kampanye.");
      const target = db.whistle_campaigns.find((c) => c.id === body.p_id);
      if (!target) return sendError(res, 404, "Kampanye tidak ditemukan.");
      db.whistle_campaigns.forEach((c) => { c.active = c.id === target.id; });
      target.updated_at = new Date().toISOString();
      store.save();
      return sendJson(res, 200, { ok: true, active_id: target.id });
    }

    if (rpcName === "whistle_delete_campaign") {
      if (!isAdmin(user)) return sendError(res, 403, "Hanya admin yang dapat menghapus kampanye.");
      const before = db.whistle_campaigns.length;
      db.whistle_campaigns = db.whistle_campaigns.filter((c) => c.id !== body.p_id);
      db.whistle_messages = db.whistle_messages.filter((m) => m.campaign_id !== body.p_id);
      if (db.whistle_campaigns.length === before) return sendError(res, 404, "Kampanye tidak ditemukan.");
      if (!db.whistle_campaigns.some((c) => c.active) && db.whistle_campaigns.length) {
        db.whistle_campaigns[db.whistle_campaigns.length - 1].active = true;
      }
      store.save();
      return sendJson(res, 200, { ok: true });
    }

    if (rpcName === "whistle_set_message_status") {
      if (!isAdmin(user)) return sendError(res, 403, "Hanya admin yang dapat memoderasi pesan.");
      if (!["pending", "published", "hidden"].includes(body.p_status)) {
        return sendError(res, 400, "Status tidak valid.");
      }
      const msg = db.whistle_messages.find((m) => m.id === body.p_id);
      if (!msg) return sendError(res, 404, "Pesan tidak ditemukan.");
      msg.status = body.p_status;
      store.save();
      return sendJson(res, 200, { ok: true, status: msg.status });
    }

    if (rpcName === "whistle_delete_message") {
      if (!isAdmin(user)) return sendError(res, 403, "Hanya admin yang dapat menghapus pesan.");
      const before = db.whistle_messages.length;
      db.whistle_messages = db.whistle_messages.filter((m) => m.id !== body.p_id);
      if (db.whistle_messages.length === before) return sendError(res, 404, "Pesan tidak ditemukan.");
      store.save();
      return sendJson(res, 200, { ok: true });
    }

    // Admin RPCs
    if (rpcName === "get_hub_stats") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      const cutoff = Date.now() - 120_000;
      const liveList = Object.values(db.presence || {}).filter((p) => new Date(p.last_seen).getTime() >= cutoff);
      const dayAgo = Date.now() - 86_400_000;
      return sendJson(res, 200, {
        active_now: liveList.length,
        unique_visitors: new Set(db.visits.map((v) => v.visitor_id)).size,
        unique_ips: 1,
        visits_24h: db.visits.filter((v) => new Date(v.created_at).getTime() >= dayAgo).length,
        total_visits: db.visits.length,
      });
    }

    if (rpcName === "admin_get_dashboard") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      return sendJson(res, 200, buildAdminDashboard(db));
    }

    if (rpcName === "admin_list_game_scores") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      const gameKey = String(body.p_game_key || "bingo_perkenalan");
      if (gameKey !== "bingo_perkenalan") return sendError(res, 400, "Game tidak dikenal.");
      const bucket = (db.game_scores && db.game_scores[gameKey]) || {};
      const rows = db.users.map((u) => {
        const score = bucket[u.id] || {};
        return {
          user_id: u.id,
          display_name: u.display_name || u.nickname || String(u.email || "").split("@")[0] || "Anggota",
          email: u.email,
          role: u.role,
          status: u.status,
          active: u.active !== false,
          points: Number(score.points || 0),
          correct: Number(score.correct || 0),
          bingos: Number(score.bingos || 0),
          games: Number(score.games || 0),
          updated_at: score.updated_at || null,
        };
      }).sort((a, b) => b.points - a.points || String(a.display_name).localeCompare(String(b.display_name)));
      return sendJson(res, 200, rows);
    }

    if (rpcName === "admin_adjust_game_points") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      const gameKey = String(body.p_game_key || "bingo_perkenalan");
      if (gameKey !== "bingo_perkenalan") return sendError(res, 400, "Game tidak dikenal.");
      const target = db.users.find((u) => u.id === body.p_user_id);
      if (!target) return sendError(res, 404, "Pengguna tidak ditemukan.");
      const delta = Math.trunc(Number(body.p_delta));
      if (!Number.isFinite(delta) || !Number.isSafeInteger(delta) || delta === 0) {
        return sendError(res, 400, "Jumlah poin harus bilangan bulat selain 0.");
      }
      if (!db.game_scores) db.game_scores = {};
      if (!db.game_scores[gameKey]) db.game_scores[gameKey] = {};
      const bucket = db.game_scores[gameKey];
      const row = bucket[target.id] || { points: 0, correct: 0, bingos: 0, games: 0 };
      const before = Number(row.points || 0);
      const after = Math.max(0, before + delta);
      bucket[target.id] = {
        points: after,
        correct: Number(row.correct || 0),
        bingos: Number(row.bingos || 0),
        games: Number(row.games || 0),
        updated_at: new Date().toISOString(),
      };
      if (!Array.isArray(db.game_point_adjustments)) db.game_point_adjustments = [];
      db.game_point_adjustments.push({
        id: crypto.randomUUID(),
        admin_id: user.id,
        user_id: target.id,
        game_key: gameKey,
        delta,
        points_after: after,
        reason: String(body.p_reason || "").slice(0, 200),
        created_at: new Date().toISOString(),
      });
      store.save();
      return sendJson(res, 200, { points: after, before, delta });
    }

    if (rpcName === "admin_reset_game_points") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      const gameKey = String(body.p_game_key || "bingo_perkenalan");
      if (gameKey !== "bingo_perkenalan") return sendError(res, 400, "Game tidak dikenal.");
      const target = db.users.find((u) => u.id === body.p_user_id);
      if (!target) return sendError(res, 404, "Pengguna tidak ditemukan.");
      if (!db.game_scores) db.game_scores = {};
      if (!db.game_scores[gameKey]) db.game_scores[gameKey] = {};
      const bucket = db.game_scores[gameKey];
      const before = Number((bucket[target.id] || {}).points || 0);
      bucket[target.id] = { points: 0, correct: 0, bingos: 0, games: 0, updated_at: new Date().toISOString() };
      if (!Array.isArray(db.game_point_adjustments)) db.game_point_adjustments = [];
      db.game_point_adjustments.push({
        id: crypto.randomUUID(),
        admin_id: user.id,
        user_id: target.id,
        game_key: gameKey,
        delta: -before,
        points_after: 0,
        reason: "reset oleh admin",
        created_at: new Date().toISOString(),
      });
      store.save();
      return sendJson(res, 200, { points: 0, before });
    }

    if (rpcName === "admin_reset_all_game_points") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      const gameKey = String(body.p_game_key || "bingo_perkenalan");
      if (gameKey !== "bingo_perkenalan") return sendError(res, 400, "Game tidak dikenal.");
      if (!db.game_scores) db.game_scores = {};
      if (!db.game_scores[gameKey]) db.game_scores[gameKey] = {};
      const bucket = db.game_scores[gameKey];
      if (!Array.isArray(db.game_point_adjustments)) db.game_point_adjustments = [];
      let reset = 0;
      for (const [uid, row] of Object.entries(bucket)) {
        const before = Number(row.points || 0);
        if (before !== 0) {
          db.game_point_adjustments.push({
            id: crypto.randomUUID(),
            admin_id: user.id,
            user_id: uid,
            game_key: gameKey,
            delta: -before,
            points_after: 0,
            reason: "reset semua oleh admin",
            created_at: new Date().toISOString(),
          });
          reset++;
        }
        bucket[uid] = { points: 0, correct: 0, bingos: 0, games: 0, updated_at: new Date().toISOString() };
      }
      store.save();
      return sendJson(res, 200, { reset });
    }

    if (rpcName === "get_hub_live_users") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      const cutoff = Date.now() - 120_000;
      const liveList = Object.values(db.presence || {}).filter((p) => new Date(p.last_seen).getTime() >= cutoff);
      return sendJson(res, 200, liveList);
    }

    if (rpcName === "get_hub_recent_users") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      return sendJson(res, 200, db.visits.slice(0, 50));
    }

    if (rpcName === "admin_list_users") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      return sendJson(res, 200, db.users.map(sanitizeProfile));
    }

    if (rpcName === "admin_update_user") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      const target = db.users.find((u) => u.id === body.p_user_id);
      if (!target) return sendError(res, 404, "User not found");
      if (target.id === user.id) return sendError(res, 403, "Tidak dapat mengubah akun sendiri.");
      if ((target.role === "owner" || target.role === "admin") && user.role !== "owner") {
        return sendError(res, 403, "Hanya owner yang dapat mengubah owner/admin.");
      }
      if (body.p_role !== undefined) {
        if ((body.p_role === "owner" || body.p_role === "admin") && user.role !== "owner") {
          return sendError(res, 403, "Hanya owner yang dapat mengangkat admin/owner.");
        }
        target.role = body.p_role;
      }
      if (body.p_status !== undefined) target.status = body.p_status;
      if (body.p_active !== undefined) target.active = !!body.p_active;
      store.save();
      return sendJson(res, 200, sanitizeProfile(target));
    }

    if (rpcName === "set_app_flag") {
      if (!isAdmin(user)) return sendError(res, 403, "Admin only");
      if (!body.p_key || !body.p_value) return sendError(res, 400, "Missing flag key/value");
      const value = { ...body.p_value };
      let roles = Array.isArray(value.roles) ? [...value.roles] : [];
      if (body.p_key === "admin_app") {
        value.enabled = true;
        if (!roles.includes("owner")) roles.push("owner");
      }
      if (body.p_key === "whistle_app" && !roles.includes("owner")) roles.push("owner");
      value.roles = [...new Set(roles)];
      db.flags[body.p_key] = value;
      store.save();
      return sendJson(res, 200, db.flags[body.p_key]);
    }

    if (rpcName === "bingo_award") {
      const correct = Number(body.p_correct) > 0 ? 1 : 0;
      const elapsed = Math.max(0, Math.min(60000, Number(body.p_elapsed_ms) || 0));
      const speed = correct ? Math.max(0, 20 - Math.floor(elapsed / 1000)) : 0;
      const bingo = !!body.p_bingo;
      const finish = !!body.p_finish;
      const awarded = correct * (10 + speed) + (bingo ? 50 : 0);
      if (!db.game_scores) db.game_scores = {};
      if (!db.game_scores.bingo_perkenalan) db.game_scores.bingo_perkenalan = {};
      const bucket = db.game_scores.bingo_perkenalan;
      const row = bucket[user.id] || { points: 0, correct: 0, bingos: 0, games: 0, updated_at: new Date().toISOString() };
      row.points = Number(row.points || 0) + awarded;
      row.correct = Number(row.correct || 0) + correct;
      row.bingos = Number(row.bingos || 0) + (bingo ? 1 : 0);
      row.games = Number(row.games || 0) + (finish ? 1 : 0);
      row.updated_at = new Date().toISOString();
      bucket[user.id] = row;
      store.save();
      return sendJson(res, 200, {
        awarded,
        speed_bonus: speed,
        points: row.points,
        correct: row.correct,
        bingos: row.bingos,
        games: row.games,
      });
    }

    if (rpcName === "bingo_leaderboard") {
      const limit = Math.max(1, Math.min(50, Number(body.p_limit) || 10));
      const bucket = (db.game_scores && db.game_scores.bingo_perkenalan) || {};
      const ranked = Object.entries(bucket).map(([uid, row]) => {
        const profile = db.users.find((u) => u.id === uid);
        const name = profile
          ? (profile.display_name || profile.nickname || String(profile.email || "").split("@")[0] || "Anggota")
          : "Anggota";
        return {
          user_id: uid,
          name,
          points: Number(row.points || 0),
          correct: Number(row.correct || 0),
          bingos: Number(row.bingos || 0),
          games: Number(row.games || 0),
          updated_at: row.updated_at || "",
        };
      }).sort((a, b) => b.points - a.points || String(a.updated_at).localeCompare(String(b.updated_at)));
      ranked.forEach((row, index) => { row.rank = index + 1; });
      const rows = ranked.slice(0, limit).map(({ user_id, updated_at, ...row }) => row);
      const mine = ranked.find((row) => row.user_id === user.id);
      const me = mine
        ? { rank: mine.rank, name: mine.name, points: mine.points, correct: mine.correct, bingos: mine.bingos, games: mine.games }
        : { rank: null, name: user.display_name || user.nickname || String(user.email || "").split("@")[0] || "Anggota", points: 0, correct: 0, bingos: 0, games: 0 };
      return sendJson(res, 200, { rows, me, players: ranked.length });
    }

    // Quiz RPCs (member)
    if (rpcName === "get_quiz_questions") {
      const sid = body.p_session_id || null;
      const list = db.quiz_questions.filter((q) => q.active && (!sid || q.session_id === sid));
      return sendJson(
        res,
        200,
        list.map((q) => ({
          question_id: q.id,
          session_id: q.session_id,
          session_title: q.session_title,
          question: q.question,
          options: deterministicShuffle([q.correct_answer, ...(q.distractors || []).slice(0, 3)], q.id),
          source_ref: q.source_ref,
        }))
      );
    }

    if (rpcName === "check_quiz_answer") {
      const q = db.quiz_questions.find((item) => item.id === body.p_question_id);
      if (!q) return sendError(res, 404, "Soal tidak ditemukan");
      return sendJson(res, 200, {
        question_id: q.id,
        is_correct: body.p_answer === q.correct_answer,
        correct_answer: q.correct_answer,
        explanation: q.explanation,
      });
    }

    if (rpcName === "save_quiz_attempt") {
      const jet = String(body.p_jet_number || "").trim();
      const pass = String(body.p_password || "");
      const sid = body.p_session_id || null;
      const answers = Array.isArray(body.p_answers) ? body.p_answers : [];
      const details = answers.map((a) => {
        const q = db.quiz_questions.find((item) => item.id === a.question_id);
        const sel = String(a.selected_answer || "");
        const ok = !!(q && sel === q.correct_answer);
        return {
          question_id: a.question_id,
          question: q ? q.question : "",
          selected_answer: sel,
          correct_answer: q ? q.correct_answer : "",
          is_correct: ok,
          explanation: q ? q.explanation : "",
        };
      });
      const correctCount = details.filter((d) => d.is_correct).length;
      const totalCount = details.length;
      const pct = totalCount ? Math.round((correctCount * 100) / totalCount) : 0;
      const attempt = {
        id: "att-" + crypto.randomUUID().slice(0, 8),
        jet_number: jet,
        password: pass,
        session_id: sid,
        session_title: sid
          ? db.quiz_questions.find((q) => q.session_id === sid)?.session_title || sid
          : "Semua Sesi",
        correct_count: correctCount,
        total_count: totalCount,
        score_percent: pct,
        details,
        created_at: new Date().toISOString(),
      };
      db.quiz_attempts.unshift(attempt);
      store.save();
      return sendJson(res, 200, {
        attempt_id: attempt.id,
        correct_count: correctCount,
        total_count: totalCount,
        score_percent: pct,
        details,
      });
    }

    if (rpcName === "issue_quiz_certificate") {
      const jet = String(body.p_jet_number || "").trim();
      const pass = String(body.p_password || "");
      const sid = body.p_session_id || null;
      const attempt = db.quiz_attempts.find(
        (a) => a.jet_number === jet && a.password === pass && (a.session_id || null) === sid && a.score_percent >= 75
      );
      if (!attempt) return sendError(res, 400, "Belum ada ujian lulus KKM 75 untuk nomor JET dan sesi ini.");
      const verifyCode = crypto.randomBytes(8).toString("hex").toUpperCase();
      const cert = {
        id: "cert-" + crypto.randomUUID().slice(0, 8),
        verify_code: verifyCode,
        certificate_no: `JMH/LOCAL/${new Date().getFullYear()}/${String(db.quiz_certificates.length + 1).padStart(4, "0")}`,
        participant_name: body.p_full_name,
        employee_number: body.p_employee_number,
        employee_number_masked: maskEmployeeNumber(body.p_employee_number),
        bidang: body.p_bidang,
        exam_name: body.p_exam_name || attempt.session_title,
        session_id: sid,
        score_percent: attempt.score_percent,
        predicate: predicateForScore(attempt.score_percent),
        issued_at: new Date().toISOString(),
        status: "valid",
        jet_number: jet,
      };
      db.quiz_certificates.unshift(cert);
      store.save();
      return sendJson(res, 200, cert);
    }

    if (rpcName === "get_quiz_certificates") {
      const jet = String(body.p_jet_number || "").trim();
      const pass = String(body.p_password || "");
      const validPass = db.quiz_attempts.some((a) => a.jet_number === jet && a.password === pass);
      const rows = db.quiz_certificates.filter((c) => c.jet_number === jet && (validPass || jet === "JET-0004"));
      return sendJson(res, 200, rows);
    }

    if (rpcName === "get_quiz_certificate_candidates") {
      const jet = String(body.p_jet_number || "").trim();
      const pass = String(body.p_password || "");
      const passed = db.quiz_attempts.filter((a) => a.jet_number === jet && a.password === pass && a.score_percent >= 75);
      const issuedSids = new Set(db.quiz_certificates.filter((c) => c.jet_number === jet).map((c) => c.session_id || null));
      const cands = passed
        .filter((a) => !issuedSids.has(a.session_id || null))
        .map((a) => ({
          session_id: a.session_id,
          exam_name: a.session_title,
          score_percent: a.score_percent,
          predicate: predicateForScore(a.score_percent),
        }));
      return sendJson(res, 200, cands);
    }

    if (rpcName === "get_quiz_results") {
      const jet = String(body.p_jet_number || "").trim();
      const pass = String(body.p_password || "");
      const rows = db.quiz_attempts.filter((a) => a.jet_number === jet && a.password === pass);
      return sendJson(res, 200, rows);
    }

    // Quiz editor RPCs (editor+)
    if (rpcName === "list_quiz_editor_questions") {
      if (!isEditor(user)) return sendError(res, 403, "Editor only");
      const sid = body.p_session_id || null;
      const rows = db.quiz_questions.filter((q) => !sid || q.session_id === sid);
      return sendJson(res, 200, rows);
    }

    if (rpcName === "list_quiz_distractors") {
      if (!isEditor(user)) return sendError(res, 403, "Editor only");
      const sid = body.p_session_id || null;
      const rows = db.quiz_questions
        .filter((q) => !sid || q.session_id === sid)
        .map((q) => ({ id: q.id, distractors: q.distractors || [] }));
      return sendJson(res, 200, rows);
    }

    if (rpcName === "save_quiz_question") {
      if (!isEditor(user)) return sendError(res, 403, "Editor only");
      const sessionObj = db.hub_state.data.sessions.find((s) => s.id === body.p_session_id);
      const sessionTitle = sessionObj ? sessionObj.title : body.p_session_id;
      if (body.p_id) {
        const existing = db.quiz_questions.find((q) => q.id === body.p_id);
        if (!existing) return sendError(res, 404, "Soal tidak ditemukan");
        existing.session_id = body.p_session_id;
        existing.session_title = sessionTitle;
        existing.question = body.p_question;
        existing.correct_answer = body.p_correct_answer;
        existing.explanation = body.p_explanation;
        existing.source_ref = body.p_source_ref;
        existing.active = body.p_active !== false;
        if (body.p_distractors !== undefined) existing.distractors = body.p_distractors || [];
      } else {
        db.quiz_questions.push({
          id: "q-local-" + crypto.randomUUID().slice(0, 6),
          session_id: body.p_session_id,
          session_title: sessionTitle,
          question: body.p_question,
          correct_answer: body.p_correct_answer,
          distractors: body.p_distractors || [],
          explanation: body.p_explanation,
          source_ref: body.p_source_ref,
          active: body.p_active !== false,
        });
      }
      store.save();
      return sendJson(res, 200, { ok: true });
    }

    if (rpcName === "delete_quiz_question") {
      if (!isEditor(user)) return sendError(res, 403, "Editor only");
      db.quiz_questions = db.quiz_questions.filter((q) => q.id !== body.p_id);
      store.save();
      return sendJson(res, 200, { ok: true });
    }

    if (rpcName === "admin_announcement_stats") {
      if (!isAdmin(user)) {
        return sendError(res, 403, "Hanya owner atau admin yang dapat melihat statistik pengumuman.");
      }
      if (!Array.isArray(db.announcements)) db.announcements = [];
      if (!Array.isArray(db.announcement_reads)) db.announcement_reads = [];
      const stats = db.announcements.map((announcement) => {
        const rows = db.announcement_reads.filter((read) => read.announcement_id === announcement.id);
        return {
          announcement_id: announcement.id,
          read_count: rows.filter((read) => read.read_at).length,
          dismissed_count: rows.filter((read) => read.dismissed_at).length,
        };
      });
      return sendJson(res, 200, stats);
    }

    return sendError(res, 404, "Unknown local RPC: " + rpcName);
  }

  async function handleRest(req, res, urlObj) {
    const subPath = urlObj.pathname.slice("/rest/v1".length);
    if (subPath.startsWith("/rpc/")) {
      return handleRpc(req, res, subPath.slice("/rpc/".length));
    }

    const db = store.get();
    const user = authUserFromReq(req);

    if (subPath === "/profiles") {
      if (!user) return sendError(res, 401, "Unauthorized");
      const idFilter = urlObj.searchParams.get("id") || "";
      const targetId = idFilter.startsWith("eq.") ? idFilter.slice(3) : user.id;
      if (targetId !== user.id && !isAdmin(user)) return sendError(res, 403, "Forbidden");
      const target = db.users.find((u) => u.id === targetId);
      if (req.method === "GET") {
        return sendJson(res, 200, target ? [sanitizeProfile(target)] : []);
      }
      if (req.method === "PATCH") {
        if (!target) return sendError(res, 404, "Profile not found");
        const body = await readJsonBody(req);
        if (body.display_name !== undefined) target.display_name = String(body.display_name || "");
        if (body.nickname !== undefined) target.nickname = body.nickname ? String(body.nickname) : "";
        if (body.bidang !== undefined) target.bidang = body.bidang ? String(body.bidang) : "";
        store.save();
        return sendJson(res, 200, [sanitizeProfile(target)]);
      }
    }

    if (subPath === "/announcements") {
      if (!isApprovedMember(user)) {
        return sendError(res, 403, "Akses pengumuman ditolak (RLS simulation): akun belum disetujui.");
      }
      if (!Array.isArray(db.announcements)) db.announcements = [];
      if (!Array.isArray(db.announcement_reads)) db.announcement_reads = [];
      const idFilter = urlObj.searchParams.get("id") || "";
      const id = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
      const activeFilter = urlObj.searchParams.get("active") || "";

      if (req.method === "GET") {
        const rows = [...db.announcements]
          .filter((row) => !id || row.id === id)
          .filter((row) => {
            if (!isAdmin(user)) return row.active !== false;
            if (activeFilter === "eq.true") return row.active !== false;
            if (activeFilter === "eq.false") return row.active === false;
            return true;
          })
          .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)
            || String(b.created_at || "").localeCompare(String(a.created_at || "")));
        return sendJson(res, 200, rows);
      }

      if (!isAdmin(user)) {
        return sendError(res, 403, "Hanya owner atau admin yang dapat mengelola pengumuman (RLS simulation).");
      }

      const validLevels = new Set(["info", "important", "urgent"]);
      function announcementExpiry(value) {
        if (value === null || value === undefined || value === "") return { value: null };
        const parsed = Date.parse(String(value));
        if (!Number.isFinite(parsed)) return { error: "Format tanggal kedaluwarsa tidak valid." };
        return { value: new Date(parsed).toISOString() };
      }

      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const rows = Array.isArray(body) ? body : [body];
        const created = [];
        for (const row of rows) {
          const title = String(row.title || "").trim();
          const content = String(row.body || "").trim();
          const level = String(row.level || "info").trim();
          if (!title || title.length > 200) {
            return sendError(res, 400, "Judul pengumuman wajib diisi (1–200 karakter).");
          }
          if (!content || content.length > 4000) {
            return sendError(res, 400, "Isi pengumuman wajib diisi (1–4000 karakter).");
          }
          if (!validLevels.has(level)) return sendError(res, 400, "Level pengumuman tidak valid.");
          const expiry = announcementExpiry(row.expires_at);
          if (expiry.error) return sendError(res, 400, expiry.error);
          const author = String(row.author_name || "").trim()
            || user.display_name || user.nickname || user.email || "Admin";
          const timestamp = new Date().toISOString();
          const rec = {
            id: crypto.randomUUID(),
            title,
            body: content,
            level,
            pinned: !!row.pinned,
            active: row.active !== false,
            expires_at: expiry.value,
            author_name: author,
            created_by: user.id,
            updated_by: user.id,
            created_at: timestamp,
            updated_at: timestamp,
          };
          db.announcements.unshift(rec);
          created.push(rec);
        }
        store.save();
        return sendJson(res, 201, created);
      }

      if (req.method === "PATCH") {
        if (!id) return sendError(res, 400, "Filter id wajib untuk PATCH pengumuman.");
        const row = db.announcements.find((x) => x.id === id);
        if (!row) return sendError(res, 404, "Pengumuman tidak ditemukan.");
        const body = await readJsonBody(req);
        if (body.title !== undefined) {
          const title = String(body.title || "").trim();
          if (!title || title.length > 200) {
            return sendError(res, 400, "Judul pengumuman wajib diisi (1–200 karakter).");
          }
          row.title = title;
        }
        if (body.body !== undefined) {
          const content = String(body.body || "").trim();
          if (!content || content.length > 4000) {
            return sendError(res, 400, "Isi pengumuman wajib diisi (1–4000 karakter).");
          }
          row.body = content;
        }
        if (body.level !== undefined) {
          const level = String(body.level || "").trim();
          if (!validLevels.has(level)) return sendError(res, 400, "Level pengumuman tidak valid.");
          row.level = level;
        }
        if (body.pinned !== undefined) row.pinned = !!body.pinned;
        if (body.active !== undefined) row.active = !!body.active;
        if (body.expires_at !== undefined) {
          const expiry = announcementExpiry(body.expires_at);
          if (expiry.error) return sendError(res, 400, expiry.error);
          row.expires_at = expiry.value;
        }
        if (body.author_name !== undefined) {
          row.author_name = String(body.author_name || "").trim() || row.author_name;
        }
        row.updated_by = user.id;
        row.updated_at = new Date().toISOString();
        store.save();
        return sendJson(res, 200, [row]);
      }

      if (req.method === "DELETE") {
        if (!id) return sendError(res, 400, "Filter id wajib untuk DELETE pengumuman.");
        const before = db.announcements.length;
        db.announcements = db.announcements.filter((x) => x.id !== id);
        if (db.announcements.length === before) return sendError(res, 404, "Pengumuman tidak ditemukan.");
        db.announcement_reads = db.announcement_reads.filter((x) => x.announcement_id !== id);
        store.save();
        return sendJson(res, 200, []);
      }

      return sendError(res, 405, "Method not allowed");
    }

    if (subPath === "/announcement_reads") {
      if (!isApprovedMember(user)) {
        return sendError(res, 403, "Akses status pengumuman ditolak (RLS simulation): akun belum disetujui.");
      }
      if (!Array.isArray(db.announcements)) db.announcements = [];
      if (!Array.isArray(db.announcement_reads)) db.announcement_reads = [];
      const userFilter = urlObj.searchParams.get("user_id") || "";
      const announcementFilter = urlObj.searchParams.get("announcement_id") || "";
      const filteredId = announcementFilter.startsWith("eq.") ? announcementFilter.slice(3) : "";
      const requestedUser = userFilter.startsWith("eq.") ? userFilter.slice(3) : "";
      if (requestedUser && requestedUser !== user.id) {
        return sendError(res, 403, "Tidak dapat membaca status pengumuman pengguna lain.");
      }
      const ownRows = () => db.announcement_reads.filter((row) =>
        row.user_id === user.id && (!filteredId || row.announcement_id === filteredId));

      function readTimestamp(value, label) {
        if (value === null || value === undefined || value === "") return { value: null };
        const parsed = Date.parse(String(value));
        if (!Number.isFinite(parsed)) return { error: `Format ${label} tidak valid.` };
        return { value: new Date(parsed).toISOString() };
      }

      if (req.method === "GET") {
        return sendJson(res, 200, ownRows());
      }

      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const rows = Array.isArray(body) ? body : [body];
        const saved = [];
        for (const row of rows) {
          const announcementId = String(row.announcement_id || "");
          if (!announcementId) return sendError(res, 400, "announcement_id wajib diisi.");
          const target = db.announcements.find((x) => x.id === announcementId);
          if (!target) return sendError(res, 404, "Pengumuman tidak ditemukan.");
          if (!isAdmin(user) && target.active === false) {
            return sendError(res, 403, "Pengumuman ini belum diterbitkan.");
          }
          if (row.user_id && String(row.user_id) !== user.id) {
            return sendError(res, 403, "Tidak dapat menyimpan status pengumuman pengguna lain.");
          }
          const readAt = readTimestamp(row.read_at, "waktu baca");
          if (readAt.error) return sendError(res, 400, readAt.error);
          const dismissedAt = readTimestamp(row.dismissed_at, "waktu hapus");
          if (dismissedAt.error) return sendError(res, 400, dismissedAt.error);
          const timestamp = new Date().toISOString();
          let rec = db.announcement_reads.find((x) =>
            x.user_id === user.id && x.announcement_id === announcementId);
          if (!rec) {
            rec = {
              user_id: user.id,
              announcement_id: announcementId,
              read_at: null,
              dismissed_at: null,
              updated_at: timestamp,
            };
            db.announcement_reads.push(rec);
          }
          if (row.read_at !== undefined) rec.read_at = readAt.value;
          if (row.dismissed_at !== undefined) rec.dismissed_at = dismissedAt.value;
          rec.updated_at = timestamp;
          saved.push(rec);
        }
        store.save();
        return sendJson(res, 201, saved);
      }

      if (req.method === "PATCH") {
        if (!filteredId) return sendError(res, 400, "Filter announcement_id wajib untuk PATCH status pengumuman.");
        const rows = ownRows();
        if (!rows.length) return sendError(res, 404, "Status pengumuman tidak ditemukan.");
        const body = await readJsonBody(req);
        const readAt = readTimestamp(body.read_at, "waktu baca");
        if (readAt.error) return sendError(res, 400, readAt.error);
        const dismissedAt = readTimestamp(body.dismissed_at, "waktu hapus");
        if (dismissedAt.error) return sendError(res, 400, dismissedAt.error);
        for (const rec of rows) {
          if (body.read_at !== undefined) rec.read_at = readAt.value;
          if (body.dismissed_at !== undefined) rec.dismissed_at = dismissedAt.value;
          rec.updated_at = new Date().toISOString();
        }
        store.save();
        return sendJson(res, 200, rows);
      }

      if (req.method === "DELETE") {
        const rows = ownRows();
        db.announcement_reads = db.announcement_reads.filter((row) => !rows.includes(row));
        store.save();
        return sendJson(res, 200, []);
      }

      return sendError(res, 405, "Method not allowed");
    }

    if (subPath === "/agenda_events") {
      if (!isApprovedMember(user)) {
        return sendError(res, 403, "Akses agenda ditolak (RLS simulation): akun belum disetujui.");
      }
      if (!Array.isArray(db.agenda_events)) db.agenda_events = [];
      const idFilter = urlObj.searchParams.get("id") || "";
      const id = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
      if (req.method === "GET") {
        const rows = [...db.agenda_events]
          .filter((row) => !id || row.id === id)
          .sort((a, b) => String(a.event_date).localeCompare(String(b.event_date))
            || String(a.event_time || "").localeCompare(String(b.event_time || "")));
        return sendJson(res, 200, rows);
      }
      const recurrenceValues = ["none", "daily", "weekly", "monthly", "yearly"];
      function agendaFields(row) {
        const recurrence = recurrenceValues.includes(String(row.recurrence || "none"))
          ? String(row.recurrence || "none")
          : "none";
        const availability = String(row.availability || "available") === "unavailable"
          ? "unavailable"
          : "available";
        const eventDate = String(row.event_date || "").slice(0, 10);
        const recurrenceUntil = recurrence === "none"
          ? null
          : (String(row.recurrence_until || "").slice(0, 10) || null);
        return {
          event_date: eventDate,
          recurrence,
          recurrence_until: recurrenceUntil,
          availability,
          unavailable_reason: availability === "unavailable"
            ? String(row.unavailable_reason || "").slice(0, 300)
            : "",
        };
      }

      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const rows = Array.isArray(body) ? body : [body];
        const created = [];
        for (const row of rows) {
          const extra = agendaFields(row);
          const rec = {
            id: crypto.randomUUID(),
            title: String(row.title || "").trim(),
            event_date: extra.event_date,
            event_time: String(row.event_time || ""),
            category: String(row.category || "Kegiatan"),
            location: String(row.location || ""),
            notes: String(row.notes || ""),
            recurrence: extra.recurrence,
            recurrence_until: extra.recurrence_until,
            availability: extra.availability,
            unavailable_reason: extra.unavailable_reason,
            start_time: row.start_time || null,
            end_time: row.end_time || null,
            meeting_point: String(row.meeting_point || ""),
            meeting_time: row.meeting_time || null,
            organizer: String(row.organizer || ""),
            status: ["upcoming", "ongoing", "completed", "cancelled"].includes(row.status)
              ? row.status
              : "upcoming",
            created_by: user.id,
            updated_by: user.id,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          if (!rec.title || !rec.event_date) {
            return sendError(res, 400, "title dan event_date wajib diisi.");
          }
          if (rec.title.length > 200) return sendError(res, 400, "Judul agenda maksimal 200 karakter.");
          if (rec.recurrence_until && rec.recurrence_until < rec.event_date) {
            return sendError(res, 400, "Tanggal akhir pengulangan harus setelah tanggal mulai.");
          }
          if (rec.start_time && rec.end_time && String(rec.end_time) <= String(rec.start_time)) {
            return sendError(res, 400, "Jam selesai harus setelah jam mulai.");
          }
          if (rec.meeting_time && !String(rec.meeting_point || "").trim()) {
            return sendError(res, 400, "Titik temu wajib diisi bila jam titik temu diisi.");
          }
          db.agenda_events.push(rec);
          created.push(rec);
        }
        store.save();
        return sendJson(res, 201, created);
      }
      if (req.method === "PATCH") {
        if (!id) return sendError(res, 400, "Filter id wajib untuk PATCH agenda.");
        const row = db.agenda_events.find((x) => x.id === id);
        if (!row) return sendError(res, 404, "Agenda tidak ditemukan.");
        if (!isEditor(user) && row.created_by !== user.id) {
          return sendError(res, 403, "Hanya pembuat agenda atau editor yang dapat mengubah entri ini (RLS simulation).");
        }
        const body = await readJsonBody(req);
        if (body.availability !== undefined || body.recurrence !== undefined ||
            body.recurrence_until !== undefined || body.unavailable_reason !== undefined ||
            body.event_date !== undefined) {
          const extra = agendaFields({ ...row, ...body });
          row.event_date = extra.event_date;
          row.recurrence = extra.recurrence;
          row.recurrence_until = extra.recurrence_until;
          row.availability = extra.availability;
          row.unavailable_reason = extra.unavailable_reason;
        }
        for (const key of ["title", "event_time", "category", "location", "notes", "start_time", "end_time", "meeting_point", "meeting_time", "organizer"]) {
          if (body[key] !== undefined) row[key] = body[key] === null ? null : String(body[key]);
        }
        if (body.status !== undefined) {
          row.status = ["upcoming", "ongoing", "completed", "cancelled"].includes(body.status)
            ? body.status
            : "upcoming";
        }
        if (String(row.title || "").trim().length > 200) {
          return sendError(res, 400, "Judul agenda maksimal 200 karakter.");
        }
        if (row.recurrence_until && row.recurrence_until < row.event_date) {
          return sendError(res, 400, "Tanggal akhir pengulangan harus setelah tanggal mulai.");
        }
        if (row.start_time && row.end_time && String(row.end_time) <= String(row.start_time)) {
          return sendError(res, 400, "Jam selesai harus setelah jam mulai.");
        }
        if (row.meeting_time && !String(row.meeting_point || "").trim()) {
          return sendError(res, 400, "Titik temu wajib diisi bila jam titik temu diisi.");
        }
        row.updated_by = user.id;
        row.updated_at = new Date().toISOString();
        store.save();
        return sendJson(res, 200, [row]);
      }
      if (req.method === "DELETE") {
        if (!id) return sendError(res, 400, "Filter id wajib untuk DELETE agenda.");
        const row = db.agenda_events.find((x) => x.id === id);
        if (!row) return sendError(res, 404, "Agenda tidak ditemukan.");
        if (!isEditor(user) && row.created_by !== user.id) {
          return sendError(res, 403, "Hanya pembuat agenda atau editor yang dapat menghapus entri ini (RLS simulation).");
        }
        db.agenda_events = db.agenda_events.filter((x) => x.id !== id);
        store.save();
        return sendJson(res, 200, []);
      }
      return sendError(res, 405, "Method not allowed");
    }

    if (subPath === "/angkatan_state") {
      if (!isApprovedMember(user)) {
        return sendError(res, 403, "Akses angkatan_state ditolak (RLS simulation).");
      }
      if (req.method === "GET") {
        if (!db.angkatan_state) return sendJson(res, 200, []);
        return sendJson(res, 200, [db.angkatan_state]);
      }
      if (!isEditor(user)) {
        return sendError(res, 403, "Hanya owner/admin/maintainer yang dapat menyimpan data angkatan.");
      }
      if (req.method === "POST" || req.method === "PATCH") {
        const body = await readJsonBody(req);
        const row = Array.isArray(body) ? body[0] : body;
        db.angkatan_state = {
          id: "main",
          data: row.data,
          updated_at: row.updated_at || new Date().toISOString(),
          updated_by: user.id,
        };
        store.save();
        return sendJson(res, 200, [{ id: "main", updated_at: db.angkatan_state.updated_at }]);
      }
      return sendError(res, 405, "Method not allowed");
    }

    if (subPath === "/devices") {
      if (!user) return sendError(res, 401, "Unauthorized");
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const idx = db.devices.findIndex((d) => d.id === body.id);
        const rec = { ...body, user_id: user.id, last_seen: new Date().toISOString() };
        if (idx >= 0) db.devices[idx] = rec;
        else db.devices.push(rec);
        store.save();
        return sendJson(res, 200, []);
      }
    }

    if (subPath === "/hub_state") {
      if (!isApprovedMember(user)) {
        return sendError(res, 403, "Akses hub_state ditolak (RLS simulation): akun belum disetujui.");
      }
      if (req.method === "GET") {
        return sendJson(res, 200, [
          { id: db.hub_state.id, data: db.hub_state.data, updated_at: db.hub_state.updated_at },
        ]);
      }
      if (req.method === "POST" || req.method === "PATCH") {
        if (!isEditor(user)) {
          return sendError(res, 403, "Viewer tidak diizinkan mengubah hub_state (RLS simulation).");
        }
        const body = await readJsonBody(req);
        const row = Array.isArray(body) ? body[0] : body;
        const revFilter = urlObj.searchParams.get("updated_at");
        if (revFilter && revFilter.startsWith("eq.")) {
          const expected = revFilter.slice(3);
          if (db.hub_state.updated_at !== expected) {
            return sendJson(res, 200, []);
          }
        }
        db.hub_state = {
          id: "main",
          data: row.data,
          updated_at: row.updated_at || new Date().toISOString(),
        };
        store.save();
        return sendJson(res, 200, [{ id: "main", updated_at: db.hub_state.updated_at }]);
      }
    }

    return sendError(res, 404, "Unknown local REST endpoint: " + subPath);
  }

  async function handleStorage(req, res, urlObj) {
    const signPrefix = "/storage/v1/object/sign/";
    const pubPrefix = "/storage/v1/object/public/";
    const objPrefix = "/storage/v1/object/";

    // Supabase-compatible batch signed URL creation.
    if (req.method === "POST" && urlObj.pathname.startsWith(signPrefix)) {
      const bucket = decodeURIComponent(urlObj.pathname.slice(signPrefix.length));
      if (!bucket) return sendError(res, 400, "Bucket wajib diisi.");
      const user = authUserFromReq(req);
      if (!isApprovedMember(user)) return sendError(res, 403, "Akses storage ditolak.");
      if (!["jetro-capsule", "jetro-angkatan"].includes(bucket)) {
        return sendError(res, 404, "Bucket lokal tidak dikenal.");
      }
      const body = await readJsonBody(req);
      const expiresIn = Math.max(60, Math.min(3600, Number(body.expiresIn) || 900));
      const paths = Array.isArray(body.paths) ? body.paths : [];
      const expiresAt = Date.now() + expiresIn * 1000;
      const rows = [];
      for (const rawPath of paths) {
        const name = String(rawPath || "");
        const parts = safeStorageParts(name);
        if (!parts || !parts.length) {
          rows.push({ error: "invalid_path", path: name });
          continue;
        }
        const allowed = bucket === "jetro-capsule"
          ? capsuleCanReadStoragePath(store.get(), user, name)
          : true;
        if (!allowed) {
          rows.push({ error: "not_authorized", path: name });
          continue;
        }
        const encodedPath = parts.map((part) => encodeURIComponent(part)).join("/");
        rows.push({
          path: name,
          signedURL: `/object/sign/${encodeURIComponent(bucket)}/${encodedPath}?token=${encodeURIComponent(storageSignToken(bucket, name, expiresAt))}`,
        });
      }
      return sendJson(res, 200, rows);
    }

    // Serve a signed storage URL. This endpoint intentionally requires no
    // Authorization header: the unguessable short-lived token is the grant.
    if ((req.method === "GET" || req.method === "HEAD") && urlObj.pathname.startsWith(signPrefix)) {
      const rest = urlObj.pathname.slice(signPrefix.length);
      const slash = rest.indexOf("/");
      if (slash < 0) return sendError(res, 400, "Bucket dan path wajib diisi.");
      const bucket = decodeURIComponent(rest.slice(0, slash));
      const parts = safeStorageParts(rest.slice(slash + 1));
      if (!bucket || !parts || !parts.length) return sendError(res, 400, "Path storage tidak valid.");
      const name = parts.join("/");
      if (!verifyStorageToken(urlObj.searchParams.get("token"), bucket, name)) {
        return sendError(res, 403, "Tautan foto tidak valid atau sudah kedaluwarsa.");
      }
      const target = path.resolve(LOCAL_STORAGE, bucket, ...parts);
      const root = path.resolve(LOCAL_STORAGE, bucket);
      if (!target.startsWith(root + path.sep)) return sendError(res, 403, "Path storage tidak valid.");
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return sendError(res, 404, "Objek tidak ditemukan.");
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "private, max-age=60",
      });
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(target).pipe(res);
    }

    const isPublic = urlObj.pathname.startsWith(pubPrefix);
    const prefix = isPublic ? pubPrefix : objPrefix;
    if (!urlObj.pathname.startsWith(prefix)) return sendError(res, 404, "Unknown storage endpoint");

    const rest = urlObj.pathname.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) return sendError(res, 400, "Bucket dan path wajib diisi.");
    const bucket = decodeURIComponent(rest.slice(0, slash));
    const parts = safeStorageParts(rest.slice(slash + 1));
    if (!bucket || !parts || !parts.length) return sendError(res, 400, "Path storage tidak valid.");
    if (!["jetro-whistle", "jetro-angkatan", "jetro-capsule"].includes(bucket)) {
      return sendError(res, 404, "Bucket lokal tidak dikenal.");
    }

    const target = path.resolve(LOCAL_STORAGE, bucket, ...parts);
    const root = path.resolve(LOCAL_STORAGE, bucket);
    if (!target.startsWith(root + path.sep)) return sendError(res, 403, "Path storage tidak valid.");

    if (isPublic) {
      if (bucket === "jetro-capsule") return sendError(res, 404, "Bucket Time Capsule bersifat privat.");
      if (req.method !== "GET" && req.method !== "HEAD") return sendError(res, 405, "Method not allowed");
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return sendError(res, 404, "Objek tidak ditemukan.");
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "public, max-age=60",
      });
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(target).pipe(res);
    }

    // Private objects are write/delete-only through this endpoint. Reads must
    // go through a short-lived signed URL, including Time Capsule images.
    if (req.method === "GET" || req.method === "HEAD") {
      return sendError(res, 403, "Gunakan signed URL untuk membaca objek privat.");
    }

    const user = authUserFromReq(req);
    if (!isApprovedMember(user)) return sendError(res, 403, "Akses storage ditolak.");
    if (bucket === "jetro-whistle" && !isAdmin(user)) {
      return sendError(res, 403, "Upload foto Whistle hanya untuk owner/admin (RLS simulation).");
    }
    if (bucket === "jetro-angkatan" && !isEditor(user)) {
      return sendError(res, 403, "Upload foto angkatan hanya untuk owner/admin/maintainer (RLS simulation).");
    }
    const storageName = parts.join("/");
    if (bucket === "jetro-capsule") {
      if (req.method === "DELETE") {
        if (!capsuleCanDeleteStoragePath(store.get(), user, storageName)) {
          return sendError(res, 403, "Kamu tidak berwenang menghapus foto ini.");
        }
      } else if (!capsuleCanWriteStoragePath(store.get(), user, storageName)) {
        return sendError(res, 403, "Kamu tidak berwenang mengunggah foto ini.");
      }
    }

    if (req.method === "POST" || req.method === "PUT") {
      const buffer = await readBodyBuffer(req);
      if (bucket === "jetro-capsule") {
        if (buffer.length > 10 * 1024 * 1024) return sendError(res, 413, "Ukuran foto maksimal 10 MB.");
        const declared = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        const detected = detectImageMime(buffer);
        if (!detected || declared !== detected) {
          return sendError(res, 400, "Isi file bukan foto JPEG/PNG/WebP yang valid.");
        }
      } else if (buffer.length > 5 * 1024 * 1024) {
        return sendError(res, 413, "Ukuran foto maksimal 5 MB.");
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buffer);
      return sendJson(res, 200, {
        Key: bucket + "/" + parts.join("/"),
        Id: crypto.randomUUID(),
      });
    }
    if (req.method === "DELETE") {
      if (fs.existsSync(target)) fs.rmSync(target);
      return sendJson(res, 200, { ok: true });
    }
    return sendError(res, 405, "Method not allowed");
  }

  function serveStatic(req, res, urlObj) {
    let relPath = decodeURIComponent(urlObj.pathname);
    if (relPath === "/") relPath = "/index.html";
    if (relPath.split("/").filter(Boolean).some((part) => part.startsWith("."))) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const resolved = path.resolve(staticRoot, "." + relPath);
    if (!resolved.startsWith(path.resolve(staticRoot))) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    fs.createReadStream(resolved).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, "http://127.0.0.1");
      if (urlObj.pathname.startsWith("/auth/v1")) {
        return await handleAuth(req, res, urlObj);
      }
      if (urlObj.pathname.startsWith("/rest/v1")) {
        return await handleRest(req, res, urlObj);
      }
      if (urlObj.pathname.startsWith("/storage/v1/")) {
        return await handleStorage(req, res, urlObj);
      }
      return serveStatic(req, res, urlObj);
    } catch (err) {
      sendError(res, 500, err.message || "Internal local server error");
    }
  });

  return { server, store };
}

function isMain() {
  return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  if (String(process.env.APP_ENV || "").toLowerCase() === "production") {
    console.error("ERROR: local_server.mjs tidak boleh dijalankan saat APP_ENV=production.");
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const resetFlag = args.includes("--reset");
  const noBuildFlag = args.includes("--no-build");
  const portIdx = args.indexOf("--port");
  const port = portIdx >= 0 ? Number(args[portIdx + 1]) : Number(process.env.PORT || 4173);

  if (resetFlag) {
    const store = createLocalStore(DEFAULT_DB_PATH);
    store.reset();
    console.log("Local database reset to initial fixtures:", DEFAULT_DB_PATH);
    if (args.includes("--only")) process.exit(0);
  }

  if (!noBuildFlag) {
    const buildEnv = { ...process.env, APP_ENV: "local", LOCAL_SUPABASE_URL: `http://127.0.0.1:${port}` };
    delete buildEnv.SUPABASE_URL;
    delete buildEnv.SUPABASE_ANON_KEY;
    execFileSync("python", ["build.py", "--env", "local"], { cwd: ROOT, stdio: "inherit", env: buildEnv });
  }

  const { server } = createLocalServer({ dbPath: DEFAULT_DB_PATH, root: DIST });
  server.listen(port, "127.0.0.1", () => {
    console.log(`\n[LOCAL] Jetro Knowledge Hub simulation running at http://127.0.0.1:${port}`);
    console.log(`[LOCAL] Apps:`);
    console.log(`        Knowledge Hub : http://127.0.0.1:${port}/index.html`);
    console.log(`        Jetro Hub     : http://127.0.0.1:${port}/jh.html`);
    console.log(`        Admin         : http://127.0.0.1:${port}/admin.html`);
    console.log(`[LOCAL] Seeded demo accounts (see scripts/local_fixtures.mjs or LOCAL_DEV_PASS env):`);
    console.log(`        owner@local.test      (owner, approved)`);
    console.log(`        admin@local.test      (admin, approved)`);
    console.log(`        maintainer@local.test (maintainer, approved)`);
    console.log(`        viewer@local.test     (viewer, approved)`);
    console.log(`        pending@local.test    (viewer, pending)`);
    console.log(`        rejected@local.test   (viewer, rejected)\n`);
  });
}
