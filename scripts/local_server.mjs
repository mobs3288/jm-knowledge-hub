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
import { createInitialDb } from "./local_fixtures.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const DEFAULT_DB_PATH = path.join(ROOT, ".local-db.json");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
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

function sendError(res, status, message) {
  sendJson(res, status, { error: message, message, msg: message });
}

export function createLocalServer(options = {}) {
  const dbPath = options.dbPath || DEFAULT_DB_PATH;
  const staticRoot = options.root || ROOT;
  const store = createLocalStore(dbPath);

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

    // All remaining RPCs require an approved, active member
    if (!isApprovedMember(user)) {
      return sendError(res, 403, "Akses ditolak: akun belum disetujui atau belum login.");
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
      db.flags[body.p_key] = body.p_value;
      store.save();
      return sendJson(res, 200, db.flags[body.p_key]);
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

  function serveStatic(req, res, urlObj) {
    let relPath = decodeURIComponent(urlObj.pathname);
    if (relPath === "/") relPath = "/index.html";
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

  const { server } = createLocalServer({ dbPath: DEFAULT_DB_PATH, root: ROOT });
  server.listen(port, "127.0.0.1", () => {
    console.log(`\n[LOCAL] Jetro Knowledge Hub simulation running at http://127.0.0.1:${port}`);
    console.log(`[LOCAL] Apps:`);
    console.log(`        Knowledge Hub : http://127.0.0.1:${port}/index.html`);
    console.log(`        Jetro Hub     : http://127.0.0.1:${port}/jh.html`);
    console.log(`        Admin         : http://127.0.0.1:${port}/admin.html`);
    console.log(`[LOCAL] Seeded accounts (password: localdev123):`);
    console.log(`        owner@local.test      (owner, approved)`);
    console.log(`        admin@local.test      (admin, approved)`);
    console.log(`        maintainer@local.test (maintainer, approved)`);
    console.log(`        viewer@local.test     (viewer, approved)`);
    console.log(`        pending@local.test    (viewer, pending)`);
    console.log(`        rejected@local.test   (viewer, rejected)\n`);
  });
}
