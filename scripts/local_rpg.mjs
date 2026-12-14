// Local-only simulation of migration/41_jetro_rpg.sql.
//
// The production rules live in that migration. This module mirrors the same
// economy, career, quest, social, market and moderation behaviour against the
// isolated local JSON store, so the whole game can be played and tested with no
// Supabase credentials. It is never used by a production build.
//
// All mutations are server-side functions here too: the browser only calls
// these RPCs. Movement is never persisted; it travels over BroadcastChannel in
// local mode and Supabase Realtime in production.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const CONTENT = JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "jetro-rpg", "content.json"), "utf8"));
const DAY = 86_400_000;
const HOUR = 3_600_000;

const DEFAULT_CONFIG = {
  ...CONTENT.config,
  stocks_enabled: true,
  career_auto_promote: true,
};

const ROOM_MIN_RANK = Object.fromEntries(CONTENT.rooms.map((r) => [r.id, r.minRank || 1]));

function ok(data) { return { ok: true, data }; }
function fail(status, error) { return { ok: false, status, error }; }
function nowIso() { return new Date().toISOString(); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function arr(value) { return Array.isArray(value) ? value : []; }
function str(value) { return value == null ? "" : String(value); }
function num(value) { const n = Number(value); return Number.isFinite(n) ? n : 0; }
function round2(n) { return Math.round((num(n) + Number.EPSILON) * 100) / 100; }
function round4(n) { return Math.round((num(n) + Number.EPSILON) * 10000) / 10000; }

function isAdmin(user) {
  return !!user && user.status === "approved" && user.active !== false && ["owner", "admin"].includes(user.role);
}
function isMember(user) {
  return !!user && user.status === "approved" && user.active !== false;
}
function profileName(user) {
  return user?.display_name || user?.nickname || user?.email || "Anggota";
}

/* -------------------------------------------------------------------------
   State
   ------------------------------------------------------------------------- */
export function ensureRpgState(db) {
  if (!db.rpg) {
    const guilds = CONTENT.divisions.map((d) => ({
      id: crypto.randomUUID(),
      key: d.key,
      name: d.name,
      division_key: d.key,
      description: d.description,
      emblem: `ui/icons/division_${d.key}.png`,
      color: d.color,
      motto: "",
      logo_data: "",
      banner_data: "",
      banner_name: "",
      leader_id: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    }));
    db.rpg = {
      characters: [],
      inventory: [],
      equipment: [],
      quests: [],
      achievements: [],
      titles: [],
      metrics: {},
      visits: [],
      actionCooldowns: {},
      dailySpins: [],
      dailyBonus: [],
      collisionOverrides: {},
      dailyPrizes: clone(CONTENT.dailyPrizes || []),
      transactions: [],
      fx: [{ pair: "USDIDR", rate: 16000, source: "game-local", updated_at: nowIso() }],
      orders: [],
      portfolios: [],
      messages: [],
      dms: [],
      reports: [],
      audit: [],
      activities: [],
      announcements: [{
        id: crypto.randomUUID(),
        title: "Selamat datang di JETRO RPG",
        body: "Jelajahi Jetro Plaza, masuk ke Kantor Pusat Jasa Marga, dan temui Roadster lain. Semua jabatan, Rupiah, USD, dan saham di sini adalah fiksi permainan.",
        kind: "info",
        active: true,
        pinned: true,
        created_at: nowIso(),
        expires_at: null,
      }],
      divisions: clone(CONTENT.divisions),
      positions: careerPositions(),
      config: clone(DEFAULT_CONFIG),
      stocks: CONTENT.stocks.map((s) => ({
        ticker: s.ticker,
        name: s.name,
        currency: s.currency,
        sector: s.sector,
        base_price: s.base_price,
        volatility: s.volatility,
        price: s.base_price,
        previous_price: s.base_price,
        change_pct: 0,
        updated_at: nowIso(),
        active: true,
      })),
      stockHistory: [],
      marketUpdatedAt: 0,
      guilds,
      guildMembers: [],
      events: CONTENT.corporateEvents.map((e, i) => ({
        id: crypto.randomUUID(),
        key: e.key,
        name: e.name,
        description: e.description,
        room_id: e.room,
        cadence: e.cadence,
        rewards: { xp: e.reward_xp, rupiah: e.reward_rupiah, career_xp: e.career_xp },
        active: true,
        created_at: nowIso(),
        sort: i,
      })),
      seq: 1,
    };
  }
  if (!Array.isArray(db.rpg.divisions) || !db.rpg.divisions.length) db.rpg.divisions = clone(CONTENT.divisions);
  if (!Array.isArray(db.rpg.positions) || !db.rpg.positions.length) db.rpg.positions = careerPositions();
  if (!Array.isArray(db.rpg.stocks) || !db.rpg.stocks.length) {
    db.rpg.stocks = CONTENT.stocks.map((s) => ({
      ticker: s.ticker, name: s.name, currency: s.currency, sector: s.sector,
      base_price: s.base_price, volatility: s.volatility, price: s.base_price,
      previous_price: s.base_price, change_pct: 0, updated_at: nowIso(), active: true,
    }));
  }
  if (!Array.isArray(db.rpg.guilds) || !db.rpg.guilds.length) {
    db.rpg.guilds = db.rpg.divisions.map((d) => ({
      id: crypto.randomUUID(), key: d.key, name: d.name, division_key: d.key,
      description: d.description, emblem: `ui/icons/division_${d.key}.png`,
      color: d.color, motto: "", logo_data: "", banner_data: "", banner_name: "",
      leader_id: null, created_at: nowIso(), updated_at: nowIso(),
    }));
  }
  for (const g of db.rpg.guilds) {
    if (!Array.isArray(db.rpg.guildMembers)) db.rpg.guildMembers = [];
    if (g.motto == null) g.motto = "";
    if (g.logo_data == null) g.logo_data = "";
    if (g.banner_data == null) g.banner_data = "";
    if (g.banner_name == null) g.banner_name = "";
    if (g.updated_at == null) g.updated_at = nowIso();
    if (!g.leader_id) {
      const first = db.rpg.guildMembers.filter((m) => m.guild_id === g.id)
        .sort((a, b) => String(a.joined_at).localeCompare(String(b.joined_at)))[0];
      if (first) {
        first.role = "leader";
        g.leader_id = first.character_id;
      }
    }
  }
  if (!Array.isArray(db.rpg.guildWarRuns)) db.rpg.guildWarRuns = [];
  if (!Array.isArray(db.rpg.dailySpins)) db.rpg.dailySpins = [];
  if (!Array.isArray(db.rpg.dailyBonus)) db.rpg.dailyBonus = [];
  if (!db.rpg.collisionOverrides || typeof db.rpg.collisionOverrides !== "object") db.rpg.collisionOverrides = {};
  if (!Array.isArray(db.rpg.dailyPrizes) || !db.rpg.dailyPrizes.length) db.rpg.dailyPrizes = clone(CONTENT.dailyPrizes || []);
  if (!Array.isArray(db.rpg.events)) db.rpg.events = [];
  if (!Array.isArray(db.rpg.announcements)) db.rpg.announcements = [];
  if (!Array.isArray(db.rpg.audit)) db.rpg.audit = [];
  return db.rpg;
}

function careerPositions() {
  return CONTENT.careerLevels.map((level, index, rows) => ({
    key: level.key,
    title: level.title,
    rank: level.rank,
    parent_key: index > 0 ? rows[index - 1].key : null,
    division_key: null,
    career_xp: level.career_xp,
    perks: level.perks || [],
    sort: level.rank * 10,
    active: true,
  }));
}

function nextSeq(state) { return state.seq++; }
function charByUser(state, userId) { return state.characters.find((c) => c.user_id === userId) || null; }
function charById(state, id) { return state.characters.find((c) => c.id === id) || null; }
function divisionByKey(state, key) { return state.divisions.find((d) => d.key === key) || null; }
function positionByRank(state, rank) { return state.positions.find((p) => p.rank === rank && p.active) || null; }
function guildFor(state, character) {
  if (!character) return null;
  const membership = state.guildMembers.find((m) => m.character_id === character.id);
  if (!membership) return null;
  const guild = state.guilds.find((g) => g.id === membership.guild_id);
  return guild ? { ...guild, member_role: membership.role } : null;
}
function guildMembersFor(state, guildId) {
  return state.guildMembers
    .filter((m) => m.guild_id === guildId)
    .map((m) => {
      const c = charById(state, m.character_id);
      return c ? {
        character_id: c.id, name: c.name, role: m.role, level: c.level,
        career_rank: c.career_rank, division_key: c.division_key, joined_at: m.joined_at,
      } : null;
    })
    .filter(Boolean)
    .sort((a, b) => {
      const order = { leader: 0, officer: 1, member: 2 };
      return (order[a.role] ?? 3) - (order[b.role] ?? 3)
        || String(a.joined_at).localeCompare(String(b.joined_at));
    });
}

function myGuild(state, character) {
  if (!character) return null;
  const membership = state.guildMembers.find((m) => m.character_id === character.id);
  if (!membership) return null;
  const guild = state.guilds.find((g) => g.id === membership.guild_id);
  if (!guild) return null;
  return {
    ...clone(guild),
    member_role: membership.role,
    members: guildMembersFor(state, guild.id),
  };
}

function guildRole(state, character) {
  const membership = state.guildMembers.find((m) => m.character_id === character.id);
  return membership ? { guild_id: membership.guild_id, role: membership.role } : null;
}

function guildWarWeek() { return periodKey("weekly"); }

function guildWarTasks() {
  const sequence = Array.from({ length: 5 }, () => Math.floor(Math.random() * 4));
  const vehicles = Array.from({ length: 8 }, (_, i) => {
    const kind = ["ambulance", "truck", "bus"][Math.floor(Math.random() * 3)];
    const load = 2 + Math.floor(Math.random() * 9);
    const escort = Math.random() < 0.25;
    return {
      id: i + 1, type: kind, load, escort,
      gate: kind === "ambulance" ? 0 : kind === "truck" && load >= 7 ? 1 : kind === "bus" && escort ? 0 : 2,
    };
  });
  return {
    phase1: { sequence },
    phase2: { vehicles },
    phase3: { mins: [2, 3, 1], boost: Math.floor(Math.random() * 3) },
  };
}

function publicWarTasks(tasks) {
  return {
    phase1: clone(tasks.phase1),
    phase2: { vehicles: (tasks.phase2?.vehicles || []).map(({ gate, ...v }) => v) },
    phase3: clone(tasks.phase3),
  };
}

function guildWarStatus(state, character) {
  const week = guildWarWeek();
  const submitted = state.guildWarRuns.filter((r) => r.war_key === week && r.submitted_at);
  const byGuild = new Map();
  for (const run of submitted) {
    if (!byGuild.has(run.guild_id)) byGuild.set(run.guild_id, []);
    byGuild.get(run.guild_id).push(run);
  }
  const standings = [];
  for (const [guildId, runs] of byGuild) {
    const guild = state.guilds.find((g) => g.id === guildId);
    if (!guild) continue;
    const top = runs.slice().sort((a, b) => b.score - a.score).slice(0, 5);
    const base = top.reduce((sum, r) => sum + num(r.score), 0);
    const divisions = new Set(top.map((r) => charById(state, r.character_id)?.division_key).filter(Boolean));
    const flawless = top.filter((r) => r.breakdown?.good_run === 1).length;
    const diversity = Math.min(9, divisions.size * 3);
    const flawlessBonus = flawless >= 3 ? 5 : 0;
    standings.push({
      guild_id: guildId, name: guild.name, color: guild.color, base,
      diversity, flawless: flawlessBonus, total: base + diversity + flawlessBonus,
      runs: runs.length,
      contributors: top.map((r) => ({ name: charById(state, r.character_id)?.name || "Roadster", score: r.score })),
    });
  }
  standings.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const my = state.guildWarRuns.find((r) => r.war_key === week && r.character_id === character.id);
  const end = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const next = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() + (8 - (end.getUTCDay() || 7))) - 7 * 60 * 60 * 1000;
  const membership = guildRole(state, character);
  return {
    weekKey: week,
    endsAt: new Date(next).toISOString(),
    guildId: membership?.guild_id || null,
    myRole: membership?.role || null,
    myRun: my ? {
      runId: my.id, score: my.score, breakdown: my.breakdown,
      submitted: !!my.submitted_at, expiresAt: my.expires_at, createdAt: my.created_at,
    } : null,
    standings,
    rules: {
      topRuns: 5, diversityPerDivision: 3, maxDiversity: 9,
      flawlessBonus: 5, flawlessRunsRequired: 3,
      phases: [
        "Signal Relay: hafalkan 5 sinyal lalu ulangi.",
        "Toll Dispatch: arahkan 8 kendaraan ke gerbang yang tepat dalam 45 detik.",
        "Crisis Budget: bagi 9 token ke 3 pos, penuhi minimum dan satu pos minimal 4.",
      ],
    },
  };
}
function currentRoom(user) { return str(user?.room_id || "plaza"); }

function levelForXp(xp) {
  const raw = Math.floor((Math.sqrt(1 + 4 * ((num(xp) + 50) / 25)) - 1) / 2);
  return Math.max(1, Math.min(100, raw || 1));
}
function periodKey(period) {
  // Match the SQL's Jakarta (UTC+7) period keys, independent of the host TZ.
  const d = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  if (period === "daily") return `${y}-${m}-${day}`;
  if (period === "monthly") return `${y}-${m}`;
  if (period === "weekly") {
    const t = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate()));
    const dayNum = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((t - yearStart) / 86400000) + 1) / 7);
    return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
  }
  return "once";
}

function safeCharacter(c) {
  if (!c) return null;
  return {
    id: c.id, name: c.name, appearance: c.appearance, division_key: c.division_key,
    position_key: c.position_key, career_rank: c.career_rank, career_xp: c.career_xp,
    level: c.level, xp: c.xp, active_title: c.active_title, room_id: c.room_id,
    created_at: c.created_at, last_seen_at: c.last_seen_at,
  };
}

function characterFor(user, state) {
  if (!isMember(user)) return { error: "Akun belum disetujui admin." };
  const character = charByUser(state, user.id);
  if (!character) return { error: "Karakter belum dibuat." };
  if (character.banned_until && new Date(character.banned_until) > new Date()) {
    return { error: `Karakter sedang dibatasi sampai ${character.banned_until}.` };
  }
  return { character };
}

function metricsFor(state, characterId) {
  if (!state.metrics[characterId]) state.metrics[characterId] = {};
  return state.metrics[characterId];
}
function setMetric(state, characterId, metric, value) {
  const m = metricsFor(state, characterId);
  m[metric] = Math.max(num(m[metric]), num(value));
}
function bumpMetric(state, characterId, metric, delta) {
  const m = metricsFor(state, characterId);
  m[metric] = Math.max(0, num(m[metric]) + num(delta));
  return m[metric];
}

function titleKeysFor(state, character) {
  return state.titles.filter((t) => t.character_id === character.id).map((t) => t.title_key);
}
function grantTitle(state, character, key) {
  if (!CONTENT.titles.some((t) => t.key === key)) return false;
  if (titleKeysFor(state, character).includes(key)) return false;
  state.titles.push({ character_id: character.id, title_key: key, granted_at: nowIso() });
  return true;
}
function maybeGrantTitles(state, character) {
  const m = metricsFor(state, character.id);
  const granted = [];
  if (character.career_rank >= 1 && grantTitle(state, character, "fresh_grad")) granted.push("fresh_grad");
  if (character.career_rank >= 2 && grantTitle(state, character, "roadster")) granted.push("roadster");
  if (num(m.group_quests) >= 3 && grantTitle(state, character, "team_player")) granted.push("team_player");
  if (num(m.stock_trades) >= 10 && grantTitle(state, character, "market_wolf")) granted.push("market_wolf");
  if (character.career_rank >= 5 && grantTitle(state, character, "career_climber")) granted.push("career_climber");
  if (num(m.sat_dirut_chair) >= 1 && grantTitle(state, character, "the_final_boss")) granted.push("the_final_boss");
  if (character.career_rank >= 9 && grantTitle(state, character, "corporate_legend")) granted.push("corporate_legend");
  return granted;
}

function logActivity(state, character, kind, message, meta = {}) {
  const guild = state.guildMembers.find((m) => m.character_id === character.id);
  state.audit.push({
    id: nextSeq(state), actor_id: character.user_id, action: kind,
    target_type: "activity", target_id: character.id,
    details: { message, ...meta }, created_at: nowIso(),
  });
  state.activities = arr(state.activities);
  state.activities.unshift({
    id: nextSeq(state), character_id: character.id,
    guild_id: guild?.guild_id || null, kind, message, meta, created_at: nowIso(),
  });
  state.activities = state.activities.slice(0, 300);
}

function addTransaction(state, character, kind, currency, amount, meta = {}) {
  const balance = currency === "IDR" ? character.rupiah : currency === "USD" ? character.usd : character.jet;
  state.transactions.push({
    id: nextSeq(state), character_id: character.id, kind, currency,
    amount: round2(amount), balance_after: round2(balance), meta, created_at: nowIso(),
  });
}

function grant(state, character, { xp = 0, rupiah = 0, jet = 0, career = 0, usd = 0, reason = "reward" }) {
  const oldLevel = character.level;
  const oldRank = character.career_rank;
  character.xp = num(character.xp) + Math.max(0, Math.floor(xp));
  character.level = levelForXp(character.xp);
  character.career_xp = num(character.career_xp) + Math.max(0, Math.floor(career));
  character.rupiah = Math.max(0, Math.floor(num(character.rupiah) + Math.max(0, Math.floor(rupiah))));
  character.usd = Math.max(0, round2(num(character.usd) + Math.max(0, num(usd))));
  character.jet = Math.max(0, Math.floor(num(character.jet) + Math.max(0, Math.floor(jet))));
  const auto = state.config.career_auto_promote !== false;
  if (auto) {
    const eligible = state.positions
      .filter((p) => p.active && num(p.career_xp) <= character.career_xp)
      .sort((a, b) => b.rank - a.rank)[0];
    if (eligible) {
      character.career_rank = Math.max(character.career_rank, eligible.rank);
      if (!character.position_locked) character.position_key = eligible.key;
    }
  }
  character.updated_at = nowIso();
  if (rupiah > 0) addTransaction(state, character, reason, "IDR", rupiah, { xp, jet });
  if (usd > 0) addTransaction(state, character, reason, "USD", usd, { xp, rupiah });
  if (jet > 0) addTransaction(state, character, reason, "JET", jet, { xp, rupiah });
  if (character.level > oldLevel) {
    bumpMetric(state, character.id, "level", character.level - oldLevel);
    logActivity(state, character, "level_up", `${character.name} naik ke level ${character.level}.`, { level: character.level });
  }
  if (character.career_rank > oldRank) {
    const pos = positionByRank(state, character.career_rank);
    logActivity(state, character, "promotion", `${character.name} mendapat jabatan fiktif ${pos?.title || "baru"}.`, { rank: character.career_rank });
  }
  return {
    character: clone(character),
    level_up: character.level > oldLevel,
    promoted: character.career_rank > oldRank,
    rank: character.career_rank,
  };
}

function completesAggregate(state, character, goalKey, period) {
  const metrics = metricsFor(state, character.id);
  if (goalKey === "visit_rooms") {
    const cutoff = period === "daily" ? Date.now() - DAY : period === "weekly" ? Date.now() - 7 * DAY : 0;
    return state.visits.filter((v) => v.character_id === character.id && new Date(v.last_visit_at).getTime() >= cutoff).length;
  }
  if (goalKey === "outfit") {
    const cutoff = period === "weekly" ? Date.now() - 7 * DAY : 0;
    return state.inventory.filter((i) => i.character_id === character.id && new Date(i.acquired_at).getTime() >= cutoff).length;
  }
  if (goalKey === "quest_complete") {
    const cutoff = period === "weekly" ? Date.now() - 7 * DAY : 0;
    return state.quests.filter((q) => q.character_id === character.id && q.claimed_at && new Date(q.claimed_at).getTime() >= cutoff).length;
  }
  return num(metrics[goalKey]);
}

function trackInternal(state, character, action, target) {
  const completed = [];
  const rewarded = [];
  const achievements = [];
  state.actionCooldowns = state.actionCooldowns || {};
  const cooldownMs = action === "chat" ? 10000
    : action === "emote" ? 5000
    : action === "visit" ? 3000
    : action === "interact" ? 4000
    : (action === "exchange" || action === "stock_trade") ? 1000
    : 2000;
  const cooldownKey = `${character.id}|${action}|${target || ""}`;
  const nowMs = Date.now();
  const lastTrack = Number(state.actionCooldowns[cooldownKey] || 0);
  const skipProgress = nowMs - lastTrack < cooldownMs;
  if (!skipProgress) state.actionCooldowns[cooldownKey] = nowMs;
  if (action === "visit") {
    const room = target || character.room_id;
    character.room_id = room;
    character.last_seen_at = nowIso();
    const visit = state.visits.find((v) => v.character_id === character.id && v.room_id === room);
    if (visit) { visit.visits += 1; visit.last_visit_at = nowIso(); }
    else state.visits.push({ character_id: character.id, room_id: room, visits: 1, first_visit_at: nowIso(), last_visit_at: nowIso() });
    bumpMetric(state, character.id, "visit_count", 1);
  } else if (action === "chat") {
    bumpMetric(state, character.id, "chat_count", 1);
  } else if (action === "emote") {
    bumpMetric(state, character.id, "emote_count", 1);
  } else if (action === "exchange") {
    bumpMetric(state, character.id, "exchange_count", 1);
  } else if (action === "stock_trade") {
    bumpMetric(state, character.id, "stock_trades", 1);
  } else if (action === "sit_chair") {
    setMetric(state, character.id, "sat_dirut_chair", 1);
  }

  // Derived metrics.
  setMetric(state, character.id, "rooms_visited", state.visits.filter((v) => v.character_id === character.id).length);
  setMetric(state, character.id, "items_owned", state.inventory.filter((i) => i.character_id === character.id).length);
  setMetric(state, character.id, "quests_completed", state.quests.filter((q) => q.character_id === character.id && q.claimed_at).length);
  setMetric(state, character.id, "level", character.level);
  setMetric(state, character.id, "career_rank", character.career_rank);
  const fx = state.fx.find((f) => f.pair === "USDIDR")?.rate || 16000;
  const portfolioValue = state.portfolios
    .filter((p) => p.character_id === character.id)
    .reduce((sum, p) => {
      const stock = state.stocks.find((s) => s.ticker === p.ticker);
      return sum + p.shares * num(stock?.price) * (stock?.currency === "USD" ? fx : 1);
    }, 0);
  setMetric(state, character.id, "portfolio_value", Math.floor(portfolioValue));

  if (!skipProgress) for (const q of CONTENT.quests) {
    if (q.active === false) continue;
    const matches = q.goal_key === action || q.goal_key === `${action}:${target || ""}`;
    if (!matches) continue;
    const key = `${q.id}|${periodKey(q.period)}`;
    let row = state.quests.find((x) => x.character_id === character.id && x.quest_id === q.id && x.period_key === key.split("|")[1]);
    if (!row) {
      row = {
        character_id: character.id, quest_id: q.id, period_key: key.split("|")[1],
        progress: 0, completed_at: null, claimed_at: null, updated_at: nowIso(),
      };
      state.quests.push(row);
    }
    if (q.goal_key === "visit_rooms" || q.goal_key === "outfit" || q.goal_key === "quest_complete") {
      row.progress = Math.max(row.progress, Math.min(q.goal_target, completesAggregate(state, character, q.goal_key, q.period)));
    } else {
      row.progress = Math.min(q.goal_target, row.progress + 1);
    }
    row.updated_at = nowIso();
    if (row.progress >= q.goal_target) {
      row.completed_at = row.completed_at || nowIso();
      completed.push({ quest_id: q.id, title: q.title });
      if (q.auto_approve && !row.claimed_at) {
        row.claimed_at = nowIso();
        const result = grant(state, character, {
          xp: q.reward_xp, rupiah: q.reward_rupiah, jet: q.reward_jet,
          career: q.career_xp, reason: `quest:${q.id}`,
        });
        rewarded.push({ quest_id: q.id, grant: result });
        bumpMetric(state, character.id, "quests_completed", 1);
        if (q.category === "group" || q.category === "corporate") bumpMetric(state, character.id, "group_quests", 1);
      }
    }
  }

  for (const a of CONTENT.achievements) {
    if (a.active === false) continue;
    if (num(metricsFor(state, character.id)[a.metric]) >= a.threshold
      && !state.achievements.some((x) => x.character_id === character.id && x.achievement_id === a.id)) {
      state.achievements.push({ character_id: character.id, achievement_id: a.id, unlocked_at: nowIso() });
      const result = grant(state, character, {
        xp: a.reward_xp, rupiah: a.reward_rupiah, jet: a.reward_jet,
        reason: `achievement:${a.id}`,
      });
      achievements.push({ achievement_id: a.id, title: a.title, grant: result });
      logActivity(state, character, "achievement", `${character.name} membuka achievement ${a.title}.`, { achievement: a.id });
    }
  }

  const titles = maybeGrantTitles(state, character);
  return { completed, rewarded, achievements, titles };
}

function localDayKey() {
  const d = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function nextDailyReset() {
  const jakarta = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const next = Date.UTC(jakarta.getUTCFullYear(), jakarta.getUTCMonth(), jakarta.getUTCDate() + 1) - 7 * 60 * 60 * 1000;
  return new Date(next).toISOString();
}
function dailyClaimedCount(state, character) {
  if (!character) return 0;
  const key = periodKey("daily");
  return state.quests.filter((q) => {
    if (q.character_id !== character.id || q.period_key !== key || !q.claimed_at) return false;
    const quest = CONTENT.quests.find((x) => x.id === q.quest_id);
    return quest?.period === "daily";
  }).length;
}

function dailyStatus(state, character) {
  const today = localDayKey();
  const last = character
    ? state.dailySpins.filter((s) => s.character_id === character.id).sort((a, b) => String(b.spin_date).localeCompare(String(a.spin_date)))[0] || null
    : null;
  const bonusClaimed = !!character && state.dailyBonus.some(
    (b) => b.character_id === character.id && b.claim_date === today
  );
  return {
    canSpin: !!character && !state.dailySpins.some((s) => s.character_id === character.id && s.spin_date === today),
    today,
    lastSpin: last ? clone(last) : null,
    nextAt: nextDailyReset(),
    dailyClaimed: dailyClaimedCount(state, character),
    bonusClaimed,
    bonusRequired: 3,
    bonusRewards: { rupiah: 500, jet: 2, xp: 40, career_xp: 30 },
    prizes: clone(state.dailyPrizes.filter((p) => p.active !== false)),
  };
}

/* -------------------------------------------------------------------------
   Bootstrap
   ------------------------------------------------------------------------- */
function bootstrap(state, user) {
  const character = charByUser(state, user.id);
  const guild = guildFor(state, character);
  const division = character ? divisionByKey(state, character.division_key) : null;
  const position = character ? state.positions.find((p) => p.key === character.position_key) : null;
  const inventory = character ? state.inventory.filter((i) => i.character_id === character.id) : [];
  const equipment = character ? state.equipment.filter((i) => i.character_id === character.id) : [];
  const quests = character ? state.quests.filter((q) => q.character_id === character.id) : [];
  const achievements = character ? state.achievements.filter((a) => a.character_id === character.id) : [];
  const titles = character ? state.titles.filter((t) => t.character_id === character.id) : [];
  const portfolio = character ? state.portfolios.filter((p) => p.character_id === character.id && p.shares > 0) : [];
  const fx = state.fx.find((f) => f.pair === "USDIDR");
  return {
    profile: {
      id: user.id, email: user.email, role: user.role, status: user.status,
      display_name: user.display_name, nickname: user.nickname, bidang: user.bidang,
    },
    character: character ? clone(character) : null,
    inventory: clone(inventory),
    equipment: clone(equipment),
    quests: clone(quests),
    achievements: clone(achievements),
    titles: clone(titles),
    titleCatalog: clone(CONTENT.titles),
    metrics: character ? { ...metricsFor(state, character.id) } : {},
    guild: guild ? clone({
      id: guild.id, key: guild.key, name: guild.name, color: guild.color,
      emblem: guild.emblem, description: guild.description, division_key: guild.division_key,
      motto: guild.motto, banner_name: guild.banner_name, leader_id: guild.leader_id,
      member_role: guild.member_role,
      has_custom_logo: !!guild.logo_data, has_custom_banner: !!guild.banner_data,
    }) : null,
    division: division ? clone(division) : null,
    position: position ? clone(position) : null,
    config: clone(state.config),
    careerLevels: clone(state.positions.filter((p) => p.active).sort((a, b) => a.rank - b.rank)),
    divisions: clone(state.divisions.filter((d) => d.active !== false)),
    stocks: clone(state.stocks.filter((s) => s.active).map((s) => ({
      ticker: s.ticker, name: s.name, currency: s.currency, sector: s.sector,
      price: s.price, previous_price: s.previous_price, change_pct: s.change_pct,
      updated_at: s.updated_at,
      history: state.stockHistory.filter((h) => h.ticker === s.ticker).slice(-24).map((h) => h.price),
    }))),
    portfolio: clone(portfolio.map((p) => {
      const s = state.stocks.find((x) => x.ticker === p.ticker);
      return { ...p, price: s?.price || 0, currency: s?.currency || "IDR" };
    })),
    fx: fx ? clone(fx) : null,
    dailySpin: dailyStatus(state, character),
    dailyPrizes: clone(state.dailyPrizes.filter((p) => p.active !== false)),
    events: clone(state.events.filter((e) => e.active)),
    announcements: clone(state.announcements.filter((a) => a.active)),
    activity: clone(arr(state.activities).filter((a) => !guild || a.guild_id === guild.id).slice(0, 20)),
    guilds: clone(state.guilds.map((g) => ({
      id: g.id, key: g.key, name: g.name, color: g.color, emblem: g.emblem,
      motto: g.motto, leader_id: g.leader_id,
      leader_name: charById(state, g.leader_id)?.name || null,
      has_custom_logo: !!g.logo_data,
      members: state.guildMembers.filter((m) => m.guild_id === g.id).length,
      score: state.guildMembers.filter((m) => m.guild_id === g.id)
        .reduce((sum, m) => sum + num(charById(state, m.character_id)?.level), 0),
    }))),
    serverTime: nowIso(),
  };
}

/* -------------------------------------------------------------------------
   RPC handler
   ------------------------------------------------------------------------- */
export function handleRpgRpc(name, body = {}, db, user) {
  if (!name.startsWith("rpg_")) return null;
  const state = ensureRpgState(db);

  if (!isMember(user)) return fail(403, "Akses ditolak: akun belum disetujui atau belum login.");

  if (name === "rpg_bootstrap") {
    return ok(bootstrap(state, user));
  }

  if (name === "rpg_create_character") {
    if (charByUser(state, user.id)) return fail(400, "Karakter sudah ada.");
    const charName = str(body.p_name).trim();
    if (charName.length < 3 || charName.length > 24) return fail(400, "Nama karakter harus 3-24 karakter.");
    if (/[\u0000-\u001f\u007f]/.test(charName)) return fail(400, "Nama karakter mengandung karakter tidak valid.");
    const appearance = body.p_appearance && typeof body.p_appearance === "object" ? body.p_appearance : {};
    const divKey = divisionByKey(state, user.bidang) ? user.bidang : "central";
    const start = state.config;
    const character = {
      id: crypto.randomUUID(),
      user_id: user.id,
      name: charName,
      appearance: clone(appearance),
      division_key: divKey,
      position_key: positionByRank(state, 1)?.key || null,
      position_locked: false,
      career_rank: 1,
      career_xp: 0,
      level: 1,
      xp: 0,
      rupiah: Math.max(0, Math.floor(num(start.starting_rupiah ?? 200000))),
      usd: round2(start.starting_usd ?? 0),
      jet: Math.max(0, Math.floor(num(start.starting_jet ?? 25))),
      active_title: "fresh_grad",
      room_id: "plaza",
      created_at: nowIso(),
      updated_at: nowIso(),
      last_seen_at: nowIso(),
      banned_until: null,
      ban_reason: "",
      muted_until: null,
    };
    state.characters.push(character);
    const starter = ["face_classic", "hair_short", "top_tshirt", "top_uniform", "bottom_jeans", "shoes_sneakers"];
    for (const itemId of starter) {
      const item = CONTENT.items.find((i) => i.id === itemId);
      if (!item) continue;
      state.inventory.push({
        id: nextSeq(state), character_id: character.id, item_id: item.id,
        color: "", acquired_at: nowIso(),
      });
      if (itemId !== "top_tshirt") {
        state.equipment.push({
          character_id: character.id, slot: item.slot, item_id: item.id,
          color: "", updated_at: nowIso(),
        });
      }
    }
    const guild = state.guilds.find((g) => g.division_key === divKey) || state.guilds.find((g) => g.key === "central");
    if (guild) {
      const hasLeader = state.guildMembers.some((m) => m.guild_id === guild.id && m.role === "leader");
      const role = hasLeader ? "member" : "leader";
      if (!hasLeader) { guild.leader_id = character.id; guild.updated_at = nowIso(); }
      state.guildMembers.push({ guild_id: guild.id, character_id: character.id, role, joined_at: nowIso() });
    }
    state.titles.push({ character_id: character.id, title_key: "fresh_grad", granted_at: nowIso() });
    addTransaction(state, character, "starting_balance", "IDR", character.rupiah, {});
    state.metrics[character.id] = { level: 1, career_rank: 1 };
    state.visits.push({
      character_id: character.id, room_id: "plaza", visits: 1,
      first_visit_at: nowIso(), last_visit_at: nowIso(),
    });
    logActivity(state, character, "join", `${character.name} bergabung ke JETRO CITY.`, { division: divKey });
    return ok(clone(character));
  }

  const needsCharacter = !name.startsWith("rpg_admin_")
    && name !== "rpg_moderate_delete_message"
    && name !== "rpg_collision_overrides"
    && name !== "rpg_market_snapshot"
    && name !== "rpg_market_refresh";
  let character = null;
  if (needsCharacter) {
    const auth = characterFor(user, state);
    if (auth.error) return fail(403, auth.error);
    character = auth.character;
  }

  switch (name) {
    case "rpg_update_appearance": {
      const appearance = body.p_appearance;
      if (!appearance || typeof appearance !== "object" || Array.isArray(appearance)) return fail(400, "Appearance tidak valid.");
      if (JSON.stringify(appearance).length > 20000) return fail(400, "Appearance terlalu besar.");
      character.appearance = clone(appearance);
      character.updated_at = nowIso();
      return ok(clone(character));
    }

    case "rpg_enter_room": {
      const roomId = str(body.p_room_id);
      const room = CONTENT.rooms.find((r) => r.id === roomId);
      if (!room) return fail(400, "Ruangan tidak ditemukan.");
      if (character.career_rank < (room.minRank || 1) && !isAdmin(user)) {
        return fail(403, `Jenjang karier belum cukup untuk masuk ${room.name}.`);
      }
      character.room_id = room.id;
      character.last_seen_at = nowIso();
      const visit = state.visits.find((v) => v.character_id === character.id && v.room_id === room.id);
      if (visit) { visit.visits += 1; visit.last_visit_at = nowIso(); }
      else state.visits.push({ character_id: character.id, room_id: room.id, visits: 1, first_visit_at: nowIso(), last_visit_at: nowIso() });
      return ok({ character: clone(character), room });
    }

    case "rpg_stamp_room": {
      const roomId = str(body.p_room_id);
      const room = CONTENT.rooms.find((r) => r.id === roomId);
      if (!room) return fail(400, "Ruangan tidak ditemukan.");
      if (character.career_rank < (room.minRank || 1) && !isAdmin(user)) {
        return fail(403, `Jenjang karier belum cukup untuk masuk ${room.name}.`);
      }
      const original = character.room_id;
      const result = trackInternal(state, character, "visit", roomId);
      character.room_id = original;
      return ok(result);
    }

    case "rpg_track": {
      const action = str(body.p_action).trim().toLowerCase();
      const target = body.p_target == null ? null : str(body.p_target);
      const allowed = ["visit", "chat", "emote", "interact", "exchange", "stock_trade", "sit_chair", "guild", "event", "learn", "boardroom", "report", "hq_info", "photo", "quest_complete"];
      if (!allowed.includes(action)) return fail(400, "Aksi tidak dikenal.");
      return ok(trackInternal(state, character, action, target));
    }

    case "rpg_claim_quest": {
      const quest = CONTENT.quests.find((q) => q.id === body.p_quest_id && q.active);
      if (!quest) return fail(400, "Quest tidak ditemukan.");
      const row = state.quests.find((q) => q.character_id === character.id && q.quest_id === quest.id && q.period_key === periodKey(quest.period));
      if (!row || !row.completed_at) return fail(400, "Quest belum selesai.");
      if (row.claimed_at) return fail(400, "Reward quest sudah diambil.");
      row.claimed_at = nowIso();
      const result = grant(state, character, {
        xp: quest.reward_xp, rupiah: quest.reward_rupiah, jet: quest.reward_jet,
        career: quest.career_xp, reason: `quest:${quest.id}`,
      });
      return ok(result);
    }

    case "rpg_equip": {
      const item = CONTENT.items.find((i) => i.id === body.p_item_id && i.active);
      if (!item) return fail(400, "Item tidak ditemukan.");
      if (item.slot === "effect") return fail(400, "Effect tidak dapat dipasang sebagai layer.");
      const color = item.tintable ? str(body.p_color) : "";
      const owned = state.inventory.find((i) => i.character_id === character.id && i.item_id === item.id && i.color === color);
      if (!owned) return fail(400, "Item belum dimiliki.");
      const existing = state.equipment.find((e) => e.character_id === character.id && e.slot === item.slot);
      if (existing) {
        existing.item_id = item.id; existing.color = color; existing.updated_at = nowIso();
      } else {
        state.equipment.push({ character_id: character.id, slot: item.slot, item_id: item.id, color, updated_at: nowIso() });
      }
      return ok({ slot: item.slot, item_id: item.id, color });
    }

    case "rpg_buy_item": {
      const item = CONTENT.items.find((i) => i.id === body.p_item_id && i.active);
      if (!item) return fail(400, "Item tidak ditemukan.");
      if (character.level < item.unlockLevel) return fail(400, `Level ${item.unlockLevel} dibutuhkan.`);
      if (character.career_rank < item.careerRank) return fail(400, "Jenjang karier belum cukup.");
      const color = item.tintable ? str(body.p_color) : "";
      if (state.inventory.some((i) => i.character_id === character.id && i.item_id === item.id && i.color === color)) {
        return fail(400, "Item ini sudah dimiliki.");
      }
      const price = num(item.price);
      if (price > 0) {
        if (item.currency === "IDR") {
          if (character.rupiah < price) return fail(400, "Rupiah tidak cukup.");
          character.rupiah -= price;
          addTransaction(state, character, "purchase", "IDR", -price, { item_id: item.id, color });
        } else if (item.currency === "USD") {
          if (character.usd < price) return fail(400, "USD tidak cukup.");
          character.usd = round2(character.usd - price);
          addTransaction(state, character, "purchase", "USD", -price, { item_id: item.id, color });
        } else if (item.currency === "JET") {
          if (character.jet < price) return fail(400, "JET Coins tidak cukup.");
          character.jet -= price;
          addTransaction(state, character, "purchase", "JET", -price, { item_id: item.id, color });
        } else {
          return fail(400, "Mata uang item tidak dikenal.");
        }
      }
      state.inventory.push({
        id: nextSeq(state), character_id: character.id, item_id: item.id,
        color, acquired_at: nowIso(),
      });
      trackInternal(state, character, "buy_item", item.id);
      return ok({ item: clone(item), color, character: clone(character) });
    }

    case "rpg_exchange": {
      const side = str(body.p_side).toLowerCase();
      const amount = round2(body.p_amount);
      if (!(amount > 0)) return fail(400, "Nominal harus lebih dari nol.");
      const fx = state.fx.find((f) => f.pair === "USDIDR");
      if (!fx) return fail(400, "Kurs belum tersedia.");
      const spread = num(state.config.exchange_spread_bps ?? 150);
      const rate = num(fx.rate);
      const maxIdr = num(state.config.max_exchange_rupiah ?? 10000000);
      const maxUsd = num(state.config.max_exchange_usd ?? 1000);
      let out = 0;
      if (["to_usd", "buy_usd", "idr_to_usd"].includes(side)) {
        if (amount > maxIdr) return fail(400, "Nominal melebihi batas transaksi.");
        if (character.rupiah < amount) return fail(400, "Rupiah tidak cukup.");
        out = round2(amount / (rate * (1 + spread / 10000)));
        character.rupiah -= amount;
        character.usd = round2(character.usd + out);
        addTransaction(state, character, "exchange_out", "IDR", -amount, { to: "USD", rate });
        addTransaction(state, character, "exchange_in", "USD", out, { from: "IDR", rate });
      } else if (["to_idr", "sell_usd", "usd_to_idr"].includes(side)) {
        if (amount > maxUsd) return fail(400, "Nominal melebihi batas transaksi.");
        if (character.usd < amount) return fail(400, "USD tidak cukup.");
        out = round2(amount * rate * (1 - spread / 10000));
        character.usd = round2(character.usd - amount);
        character.rupiah += out;
        addTransaction(state, character, "exchange_out", "USD", -amount, { to: "IDR", rate });
        addTransaction(state, character, "exchange_in", "IDR", out, { from: "USD", rate });
      } else {
        return fail(400, "Arah penukaran tidak valid.");
      }
      trackInternal(state, character, "exchange", null);
      return ok({ character: clone(character), rate, spread_bps: spread, fx: clone(fx) });
    }

    case "rpg_trade_stock": {
      const ticker = str(body.p_ticker).toUpperCase();
      const side = str(body.p_side).toLowerCase();
      const shares = Math.floor(num(body.p_shares));
      if (!["buy", "sell"].includes(side)) return fail(400, "Aksi saham tidak valid.");
      if (shares <= 0 || shares > 100000) return fail(400, "Jumlah saham tidak valid.");
      const stock = state.stocks.find((s) => s.ticker === ticker && s.active);
      if (!stock) return fail(400, "Saham tidak ditemukan.");
      const price = num(stock.price);
      const total = round2(price * shares);
      const feeBps = num(state.config.trade_fee_bps ?? 25);
      const fee = round2(total * feeBps / 10000);
      let position = state.portfolios.find((p) => p.character_id === character.id && p.ticker === ticker);
      if (side === "buy") {
        if (stock.currency === "IDR") {
          if (character.rupiah < total + fee) return fail(400, "Rupiah tidak cukup.");
          character.rupiah = Math.floor(character.rupiah - total - fee);
          addTransaction(state, character, "stock_buy", "IDR", -(total + fee), { ticker, shares, price, fee });
        } else {
          if (character.usd < total + fee) return fail(400, "USD tidak cukup.");
          character.usd = round2(character.usd - total - fee);
          addTransaction(state, character, "stock_buy", "USD", -(total + fee), { ticker, shares, price, fee });
        }
        if (!position) {
          position = { character_id: character.id, ticker, shares, avg_cost: round4((total + fee) / shares), updated_at: nowIso() };
          state.portfolios.push(position);
        } else {
          const newShares = position.shares + shares;
          position.avg_cost = round4(((position.shares * position.avg_cost) + total + fee) / newShares);
          position.shares = newShares;
          position.updated_at = nowIso();
        }
      } else {
        if (!position || position.shares < shares) return fail(400, "Saham yang dimiliki tidak cukup.");
        if (stock.currency === "IDR") {
          character.rupiah += Math.floor(total - fee);
          addTransaction(state, character, "stock_sell", "IDR", total - fee, { ticker, shares, price, fee });
        } else {
          character.usd = round2(character.usd + total - fee);
          addTransaction(state, character, "stock_sell", "USD", total - fee, { ticker, shares, price, fee });
        }
        position.shares -= shares;
        if (position.shares <= 0) state.portfolios = state.portfolios.filter((p) => p !== position);
        else { position.updated_at = nowIso(); }
      }
      state.orders.push({
        id: nextSeq(state), character_id: character.id, ticker, side, shares,
        price, fee, total, currency: stock.currency, created_at: nowIso(),
      });
      trackInternal(state, character, "stock_trade", ticker);
      return ok({
        character: clone(character),
        order: { ticker, side, shares, price, fee, total, currency: stock.currency },
        portfolio: clone(state.portfolios.filter((p) => p.character_id === character.id && p.shares > 0)),
      });
    }

    case "rpg_chat_send": {
      if (character.muted_until && new Date(character.muted_until) > new Date()) return fail(403, "Kamu sedang dibisukan.");
      const roomId = str(body.p_room_id);
      if (character.room_id !== roomId && !isAdmin(user)) return fail(403, "Kamu tidak berada di ruangan ini.");
      const maxLen = num(state.config.max_chat_length ?? 200);
      const limit = num(state.config.daily_chat_limit ?? 30);
      const bodyText = str(body.p_body).trim();
      if (bodyText.length < 1 || bodyText.length > maxLen) return fail(400, `Pesan harus 1-${maxLen} karakter.`);
      const count = state.messages.filter((m) => m.character_id === character.id && new Date(m.created_at).getTime() > Date.now() - DAY).length;
      if (count >= limit) return fail(429, "Batas pesan harian tercapai.");
      const message = {
        id: nextSeq(state), room_id: character.room_id, character_id: character.id,
        name: character.name, division_key: character.division_key, body: bodyText,
        kind: "chat", created_at: nowIso(),
      };
      state.messages.push(message);
      trackInternal(state, character, "chat", null);
      return ok(message);
    }

    case "rpg_chat_history": {
      const roomId = str(body.p_room_id);
      if (!isAdmin(user) && character.room_id !== roomId) return fail(403, "Kamu tidak berada di ruangan ini.");
      const limit = Math.max(1, Math.min(100, num(body.p_limit) || 40));
      const rows = state.messages
        .filter((m) => m.room_id === roomId && !m.deleted_at)
        .slice(-limit);
      return ok(rows);
    }

    case "rpg_dm_send": {
      if (character.muted_until && new Date(character.muted_until) > new Date()) return fail(403, "Kamu sedang dibisukan.");
      const recipient = charById(state, str(body.p_recipient));
      if (!recipient) return fail(400, "Penerima tidak ditemukan.");
      if (recipient.id === character.id) return fail(400, "Tidak dapat mengirim pesan ke diri sendiri.");
      const text = str(body.p_body).trim();
      if (text.length < 1 || text.length > 300) return fail(400, "Pesan harus 1-300 karakter.");
      const message = {
        id: nextSeq(state), sender_id: character.id, recipient_id: recipient.id,
        body: text, sender_name: character.name, recipient_name: recipient.name,
        read_at: null, created_at: nowIso(),
      };
      state.dms.push(message);
      return ok(message);
    }

    case "rpg_dm_history": {
      const other = str(body.p_other);
      const limit = Math.max(1, Math.min(100, num(body.p_limit) || 60));
      const rows = state.dms
        .filter((m) => (m.sender_id === character.id && m.recipient_id === other) || (m.recipient_id === character.id && m.sender_id === other))
        .filter((m) => !m.deleted_at)
        .slice(-limit);
      return ok(rows);
    }

    case "rpg_set_title": {
      const key = str(body.p_title_key);
      if (!state.titles.some((t) => t.character_id === character.id && t.title_key === key)) {
        return fail(400, "Title belum dimiliki.");
      }
      character.active_title = key;
      return ok(clone(character));
    }

    case "rpg_mark_dm_read": {
      const other = str(body.p_other);
      for (const m of state.dms) {
        if (m.recipient_id === character.id && m.sender_id === other && !m.read_at) m.read_at = nowIso();
      }
      return ok({ ok: true });
    }

    case "rpg_org_chart": {
      return ok({
        positions: clone(state.positions.filter((p) => p.active)),
        divisions: clone(state.divisions.filter((d) => d.active !== false)),
        assignments: clone(state.characters.map((c) => ({
          character_id: c.id, name: c.name, division_key: c.division_key,
          position_key: c.position_key, level: c.level, career_rank: c.career_rank,
          appearance: c.appearance, active_title: c.active_title,
        })).sort((a, b) => b.career_rank - a.career_rank || b.level - a.level)),
      });
    }

    case "rpg_leaderboard": {
      const kind = str(body.p_kind || "level").toLowerCase();
      const limit = Math.max(1, Math.min(100, num(body.p_limit) || 20));
      const fx = state.fx.find((f) => f.pair === "USDIDR")?.rate || 16000;
      const rows = state.characters
        .filter((c) => !c.banned_until || new Date(c.banned_until) < new Date())
        .map((c) => ({
          character_id: c.id, name: c.name, division_key: c.division_key,
          appearance: c.appearance, level: c.level, career_rank: c.career_rank,
          active_title: c.active_title, rupiah: c.rupiah,
          score: kind === "wealth" ? Math.floor(c.rupiah + num(c.usd) * fx) : kind === "career" ? c.career_xp : c.xp,
        }))
        .sort((a, b) => (kind === "career" ? b.career_rank - a.career_rank : 0) || b.score - a.score || b.level - a.level)
        .slice(0, limit)
        .map((row, i) => ({ ...row, rank: i + 1 }));
      return ok(rows);
    }

    case "rpg_collision_overrides": {
      const roomId = str(body.p_room_id);
      const row = state.collisionOverrides[roomId] || {};
      return ok({
        room_id: roomId,
        add: clone(arr(row.add)),
        remove: clone(arr(row.remove)),
        updated_at: row.updated_at || null,
      });
    }

    case "rpg_admin_save_collision": {
      if (!isAdmin(user)) return fail(403, "Hanya owner/admin yang dapat mengubah collision.");
      const roomId = str(body.p_room_id);
      const add = arr(body.p_add);
      const remove = arr(body.p_remove);
      if (!state.characters.some((c) => c.room_id === roomId) && !["plaza", "academy", "guild", "shopping", "arcade", "legends", "hq_lobby", "executive", "dirut"].includes(roomId)) {
        return fail(404, "Room tidak ditemukan.");
      }
      const valid = (cells) => cells.length <= 2000 && cells.every((cell) => Array.isArray(cell)
        && cell.length === 2
        && Number.isInteger(Number(cell[0])) && Number.isInteger(Number(cell[1]))
        && Number(cell[0]) >= 0 && Number(cell[0]) <= 256
        && Number(cell[1]) >= 0 && Number(cell[1]) <= 256);
      if (!valid(add) || !valid(remove)) return fail(400, "Format collision tidak valid.");
      state.collisionOverrides[roomId] = {
        add: add.map(([x, y]) => [Number(x), Number(y)]),
        remove: remove.map(([x, y]) => [Number(x), Number(y)]),
        updated_at: nowIso(),
      };
      if (character) logActivity(state, character, "collision_edit", `${character.name} memperbarui collision room ${roomId}.`, { room_id: roomId, add: add.length, remove: remove.length });
      return ok(clone(state.collisionOverrides[roomId]));
    }

    case "rpg_guild_board": {
      const rows = state.guilds.map((g) => {
        const members = state.guildMembers.filter((m) => m.guild_id === g.id);
        const score = members.reduce((sum, m) => sum + num(charById(state, m.character_id)?.level), 0);
        return {
          id: g.id, key: g.key, name: g.name, color: g.color, emblem: g.emblem,
          description: g.description, division_key: g.division_key, motto: g.motto,
          leader_id: g.leader_id, leader_name: charById(state, g.leader_id)?.name || null,
          has_custom_logo: !!g.logo_data, members: members.length, score,
        };
      }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      return ok(rows);
    }

    case "rpg_my_guild": {
      return ok(myGuild(state, character));
    }

    case "rpg_guild_join": {
      const guildId = str(body.p_guild_id);
      const guild = state.guilds.find((g) => g.id === guildId);
      if (!guild) return fail(404, "Guild tidak ditemukan.");
      const existing = guildRole(state, character);
      if (existing) {
        if (existing.guild_id === guildId) return ok(myGuild(state, character));
        return fail(400, "Keluar dari guild sekarang sebelum bergabung dengan guild lain.");
      }
      const count = state.guildMembers.filter((m) => m.guild_id === guildId).length;
      if (count >= 40) return fail(400, "Guild ini sudah penuh (maksimal 40 anggota).");
      const role = guild.leader_id ? "member" : "leader";
      if (!guild.leader_id) {
        guild.leader_id = character.id;
        guild.updated_at = nowIso();
      }
      state.guildMembers.push({ guild_id: guildId, character_id: character.id, role, joined_at: nowIso() });
      logActivity(state, character, "guild_join", `${character.name} bergabung ke guild ${guild.name}.`, { role });
      return ok(myGuild(state, character));
    }

    case "rpg_guild_leave": {
      const membership = guildRole(state, character);
      if (!membership) return fail(400, "Kamu belum tergabung di guild.");
      const guild = state.guilds.find((g) => g.id === membership.guild_id);
      if (guild && membership.role === "leader") {
        const next = state.guildMembers
          .filter((m) => m.guild_id === guild.id && m.character_id !== character.id)
          .sort((a, b) => (a.role === "officer" ? 0 : 1) - (b.role === "officer" ? 0 : 1)
            || String(a.joined_at).localeCompare(String(b.joined_at)))[0];
        if (next) {
          next.role = "leader";
          guild.leader_id = next.character_id;
        } else {
          guild.leader_id = null;
        }
        guild.updated_at = nowIso();
      }
      logActivity(state, character, "guild_leave", `${character.name} keluar dari guild.`, { role: membership.role });
      state.guildMembers = state.guildMembers.filter((m) => m.character_id !== character.id);
      return ok({ ok: true });
    }

    case "rpg_guild_set_role": {
      const targetId = str(body.p_character_id);
      const role = str(body.p_role);
      if (!["officer", "member"].includes(role)) return fail(400, "Role tidak valid.");
      const mine = guildRole(state, character);
      if (!mine || mine.role !== "leader") return fail(403, "Hanya leader guild yang dapat mengubah role.");
      const target = state.guildMembers.find((m) => m.guild_id === mine.guild_id && m.character_id === targetId);
      if (!target) return fail(404, "Anggota tidak ditemukan.");
      if (target.role === "leader") return fail(400, "Gunakan transfer leadership untuk memindahkan leader.");
      target.role = role;
      logActivity(state, character, "guild_role", `${charById(state, targetId)?.name || "Anggota"} menjadi ${role}.`, { character_id: targetId, role });
      return ok(myGuild(state, character));
    }

    case "rpg_guild_transfer_leader": {
      const targetId = str(body.p_character_id);
      const mine = guildRole(state, character);
      if (!mine || mine.role !== "leader") return fail(403, "Hanya leader guild yang dapat memindahkan leadership.");
      const target = state.guildMembers.find((m) => m.guild_id === mine.guild_id && m.character_id === targetId);
      if (!target) return fail(404, "Anggota tidak ditemukan.");
      if (target.character_id === character.id) return ok(myGuild(state, character));
      const old = state.guildMembers.find((m) => m.character_id === character.id);
      if (old) old.role = "officer";
      target.role = "leader";
      const guild = state.guilds.find((g) => g.id === mine.guild_id);
      if (guild) { guild.leader_id = targetId; guild.updated_at = nowIso(); }
      logActivity(state, character, "guild_leader", `${charById(state, targetId)?.name || "Anggota"} menjadi leader guild.`, { character_id: targetId });
      return ok(myGuild(state, character));
    }

    case "rpg_guild_kick": {
      const targetId = str(body.p_character_id);
      const mine = guildRole(state, character);
      if (!mine || !["leader", "officer"].includes(mine.role)) return fail(403, "Hanya leader atau officer yang dapat mengeluarkan anggota.");
      const target = state.guildMembers.find((m) => m.guild_id === mine.guild_id && m.character_id === targetId);
      if (!target) return fail(404, "Anggota tidak ditemukan.");
      if (target.role === "leader") return fail(400, "Leader tidak dapat dikeluarkan.");
      if (mine.role === "officer" && target.role === "officer") return fail(400, "Officer tidak dapat mengeluarkan officer lain.");
      logActivity(state, character, "guild_kick", `${charById(state, targetId)?.name || "Anggota"} dikeluarkan dari guild.`, { character_id: targetId });
      state.guildMembers = state.guildMembers.filter((m) => !(m.guild_id === mine.guild_id && m.character_id === targetId));
      return ok(myGuild(state, character));
    }

    case "rpg_guild_update_profile": {
      const mine = guildRole(state, character);
      if (!mine || !["leader", "officer"].includes(mine.role)) return fail(403, "Hanya leader atau officer yang dapat mengubah identitas guild.");
      const motto = str(body.p_motto);
      const logo = str(body.p_logo_data);
      const banner = str(body.p_banner_data);
      const bannerName = str(body.p_banner_name);
      if (motto.length > 120) return fail(400, "Motto guild maksimal 120 karakter.");
      if (bannerName.length > 60) return fail(400, "Nama banner maksimal 60 karakter.");
      const dataUrl = /^data:image\/(png|jpeg|webp);base64,/;
      if (logo && (!dataUrl.test(logo) || logo.length > 180000)) return fail(400, "Logo harus PNG/JPEG/WebP dan maksimal 180 KB.");
      if (banner && (!dataUrl.test(banner) || banner.length > 300000)) return fail(400, "Banner harus PNG/JPEG/WebP dan maksimal 300 KB.");
      const guild = state.guilds.find((g) => g.id === mine.guild_id);
      if (!guild) return fail(404, "Guild tidak ditemukan.");
      guild.motto = motto;
      guild.logo_data = logo;
      guild.banner_data = banner;
      guild.banner_name = bannerName;
      guild.updated_at = nowIso();
      logActivity(state, character, "guild_profile", `${character.name} memperbarui identitas guild.`, { has_logo: !!logo, has_banner: !!banner });
      return ok(myGuild(state, character));
    }

    case "rpg_guild_war_start": {
      const mine = guildRole(state, character);
      if (!mine) return fail(400, "Gabung guild dulu untuk mengikuti Guild War.");
      const week = guildWarWeek();
      let run = state.guildWarRuns.find((r) => r.war_key === week && r.character_id === character.id);
      if (run) {
        if (run.submitted_at) return fail(400, "Run Guild War minggu ini sudah diselesaikan.");
        if (new Date(run.expires_at).getTime() < Date.now()) {
          state.guildWarRuns = state.guildWarRuns.filter((r) => r !== run);
          run = null;
        } else {
          return ok({ runId: run.id, tasks: publicWarTasks(run.tasks), expiresAt: run.expires_at, already: true });
        }
      }
      const tasks = guildWarTasks();
      run = {
        id: crypto.randomUUID(), war_key: week, guild_id: mine.guild_id,
        character_id: character.id, tasks, phase1: {}, phase2: {}, phase3: {},
        breakdown: {}, score: 0, duration_ms: 0,
        expires_at: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
        submitted_at: null, created_at: nowIso(),
      };
      state.guildWarRuns.push(run);
      logActivity(state, character, "guild_war_start", `${character.name} memulai Toll Corridor.`, { war: week });
      return ok({ runId: run.id, tasks: publicWarTasks(tasks), expiresAt: run.expires_at, already: false });
    }

    case "rpg_guild_war_submit": {
      const run = state.guildWarRuns.find((r) => r.id === str(body.p_run_id) && r.character_id === character.id);
      if (!run) return fail(404, "Run Guild War tidak ditemukan.");
      if (run.submitted_at) return fail(400, "Run ini sudah disubmit.");
      if (new Date(run.expires_at).getTime() < Date.now()) return fail(400, "Waktu run sudah habis.");
      const mine = guildRole(state, character);
      if (!mine || mine.guild_id !== run.guild_id) return fail(403, "Kamu bukan anggota guild run ini.");
      const duration = num(body.p_duration_ms);
      if (duration < 15000 || duration > 180000) return fail(400, "Durasi run tidak valid.");
      const p1 = body.p_phase1?.sequence;
      const p2 = body.p_phase2?.gates;
      const budget = body.p_phase3?.budget;
      if (!Array.isArray(p1) || p1.length !== 5 || p1.some((v) => !Number.isInteger(v) || v < 0 || v > 3)) return fail(400, "Jawaban sinyal harus 5 langkah.");
      if (!Array.isArray(p2) || p2.length !== 8 || p2.some((v) => !Number.isInteger(v) || v < 0 || v > 2)) return fail(400, "Jawaban gerbang harus 8 kendaraan.");
      if (!Array.isArray(budget) || budget.length !== 3 || budget.some((v) => !Number.isInteger(v) || v < 0 || v > 9)) return fail(400, "Anggaran tidak valid.");
      if (budget.reduce((a, b) => a + b, 0) !== 9) return fail(400, "Anggaran harus tepat 9 token.");
      const seq = run.tasks.phase1.sequence;
      let correct1 = 0;
      for (let i = 0; i < 5; i++) if (p1[i] === seq[i]) correct1 += 1;
      let correct2 = 0;
      for (let i = 0; i < 8; i++) if (p2[i] === run.tasks.phase2.vehicles[i].gate) correct2 += 1;
      let s1 = correct1 * 6;
      let s2 = correct2 * 5;
      const penalty = duration > 45000 ? Math.min(s2, Math.floor((duration - 45000) / 5000)) : 0;
      s2 = Math.max(0, s2 - penalty);
      const mins = run.tasks.phase3.mins;
      const boost = run.tasks.phase3.boost;
      const minOk = budget[0] >= mins[0] && budget[1] >= mins[1] && budget[2] >= mins[2];
      const boostOk = Math.max(...budget) >= 4;
      const s3 = minOk && boostOk ? 30 : minOk ? 15 : 0;
      const good = s1 === 30 && s2 === 40 && s3 === 30 ? 1 : 0;
      const total = Math.min(100, s1 + s2 + s3);
      run.phase1 = { sequence: p1 };
      run.phase2 = { gates: p2 };
      run.phase3 = { budget };
      run.breakdown = { phase1: s1, phase2: s2, phase3: s3, penalty, good_run: good };
      run.score = total;
      run.duration_ms = duration;
      run.submitted_at = nowIso();
      logActivity(state, character, "guild_war_finish", `${character.name} menyelesaikan Toll Corridor dengan skor ${total}.`, { score: total, phase1: s1, phase2: s2, phase3: s3 });
      return ok({ ok: true, runId: run.id, score: total, breakdown: run.breakdown });
    }

    case "rpg_guild_war_status": {
      return ok(guildWarStatus(state, character));
    }

    case "rpg_directory": {
      const q = str(body.p_query).toLowerCase();
      const limit = Math.max(1, Math.min(100, num(body.p_limit) || 40));
      const rows = state.characters
        .filter((c) => !q
          || c.name.toLowerCase().includes(q)
          || str(c.division_key).toLowerCase().includes(q)
          || str(state.positions.find((p) => p.key === c.position_key)?.title).toLowerCase().includes(q))
        .slice(0, limit)
        .map(safeCharacter);
      return ok(rows);
    }

    case "rpg_corporate_action": {
      const action = str(body.p_action).toLowerCase();
      const note = str(body.p_note).trim();
      const allowed = ["board_meeting", "monthly_review", "project_approval", "emergency", "training", "town_hall", "sit_chair", "sign_documents", "motivational_speech"];
      if (!allowed.includes(action)) return fail(400, "Aksi korporat tidak dikenal.");
      if (["town_hall", "motivational_speech"].includes(action) && character.career_rank < 9 && !isAdmin(user)) {
        return fail(403, "Hanya Dirut (fiktif) atau admin yang dapat memulai town hall.");
      }
      if (note.length > 500) return fail(400, "Catatan maksimal 500 karakter.");
      if (action === "town_hall" && !isAdmin(user)) {
        const cooldown = num(state.config.town_hall_cooldown_seconds ?? 900) * 1000;
        const recent = state.announcements.find((a) => a.title === "Town Hall Roadster" && Date.now() - new Date(a.created_at).getTime() < cooldown);
        if (recent) return fail(429, "Town hall masih dalam jeda.");
      }
      logActivity(state, character, "corporate", `${character.name} melakukan ${action}.`, { action, note });
      if (action === "sit_chair") trackInternal(state, character, "sit_chair", null);
      else if (["board_meeting", "monthly_review"].includes(action)) trackInternal(state, character, "interact", "boardroom");
      else if (["project_approval", "emergency"].includes(action)) trackInternal(state, character, "interact", "report");
      else if (action === "training") trackInternal(state, character, "interact", "learn");
      if (action === "town_hall") {
        state.announcements.unshift({
          id: crypto.randomUUID(), title: "Town Hall Roadster",
          body: note || "Town hall fiktif dimulai.", kind: "event",
          active: true, pinned: true, created_by: user.id, created_at: nowIso(), expires_at: null,
        });
      }
      return ok({ ok: true, action });
    }

    case "rpg_report": {
      const reason = str(body.p_reason).trim();
      if (reason.length < 3) return fail(400, "Alasan laporan terlalu pendek.");
      if (reason.length > 500) return fail(400, "Alasan maksimal 500 karakter.");
      const report = {
        id: nextSeq(state), reporter_id: character.id,
        target_type: str(body.p_target_type || "message"), target_id: str(body.p_target_id),
        reason, status: "open", created_at: nowIso(),
      };
      state.reports.push(report);
      return ok({ ok: true, id: report.id });
    }

    case "rpg_daily_status": {
      return ok(dailyStatus(state, character));
    }

    case "rpg_daily_spin": {
      const today = localDayKey();
      if (state.dailySpins.some((s) => s.character_id === character.id && s.spin_date === today)) {
        return fail(400, "Spin harian hari ini sudah dipakai.");
      }
      const prizes = state.dailyPrizes.filter((p) => p.active !== false);
      const total = prizes.reduce((sum, p) => sum + num(p.weight), 0);
      if (total <= 0) return fail(400, "Hadiah harian belum tersedia.");
      let roll = Math.random() * total;
      let prize = prizes[prizes.length - 1];
      for (const row of prizes) {
        roll -= num(row.weight);
        if (roll <= 0) { prize = row; break; }
      }
      const rewards = prize.rewards || {};
      const result = grant(state, character, {
        xp: num(rewards.xp), rupiah: num(rewards.rupiah), usd: num(rewards.usd),
        jet: num(rewards.jet), career: num(rewards.career_xp),
        reason: "daily_spin:" + prize.key,
      });
      if (rewards.item) {
        const item = CONTENT.items.find((i) => i.id === rewards.item);
        if (item && !state.inventory.some((i) => i.character_id === character.id && i.item_id === item.id && i.color === str(rewards.color))) {
          state.inventory.push({
            id: nextSeq(state), character_id: character.id, item_id: item.id,
            color: str(rewards.color), acquired_at: nowIso(),
          });
        }
      }
      if (rewards.title) grantTitle(state, character, rewards.title);
      const jackpot = prize.key === "jackpot";
      if (jackpot) {
        setMetric(state, character.id, "daily_jackpot", 1);
        character.active_title = "jackpot_roadster";
      }
      const record = {
        id: nextSeq(state), character_id: character.id, spin_date: today,
        prize_key: prize.key, prize: clone(prize), jackpot, created_at: nowIso(),
      };
      state.dailySpins.push(record);
      trackInternal(state, character, "daily_spin", null);
      const status = dailyStatus(state, character);
      return ok({
        ok: true, prize: clone(prize), jackpot, grant: result,
        character: clone(character), canSpin: false,
        nextAt: status.nextAt, prizes: status.prizes,
      });
    }

    case "rpg_daily_bonus": {
      const today = localDayKey();
      const claimed = dailyClaimedCount(state, character);
      if (claimed < 3) return fail(400, "Selesaikan minimal 3 misi harian dulu.");
      if (state.dailyBonus.some((b) => b.character_id === character.id && b.claim_date === today)) {
        return fail(400, "Bonus harian hari ini sudah diambil.");
      }
      const result = grant(state, character, {
        xp: 40, rupiah: 500, jet: 2, career: 30, reason: `daily_bonus:${today}`,
      });
      const record = {
        character_id: character.id, claim_date: today,
        grant: clone(result), created_at: nowIso(),
      };
      state.dailyBonus.push(record);
      return ok({
        ok: true,
        grant: result,
        character: clone(character),
        bonus: { required: 3, rupiah: 500, jet: 2, xp: 40, career_xp: 30 },
      });
    }

    case "rpg_market_snapshot": {
      return ok(marketSnapshot(state));
    }

    case "rpg_sync_fx_rate": {
      const rate = Math.round(Number(body.p_rate) * 100) / 100;
      const source = String(body.p_source || "open.er-api.com").slice(0, 80);
      if (!(rate >= 10000 && rate <= 25000)) return fail(400, "Kurs di luar batas wajar.");
      let fx = state.fx.find((f) => f.pair === "USDIDR");
      if (!fx) { fx = { pair: "USDIDR", rate, source, updated_at: nowIso() }; state.fx.push(fx); return ok(clone(fx)); }
      const age = Date.now() - new Date(fx.updated_at).getTime();
      if (age < 5 * 60 * 1000 && fx.source !== "game-local" && !isAdmin(user)) return ok(clone(fx));
      fx.rate = rate;
      fx.source = source;
      fx.updated_at = nowIso();
      return ok(clone(fx));
    }

    case "rpg_market_refresh": {
      if (Date.now() - num(state.marketUpdatedAt) > 45000) tickMarket(state);
      return ok(marketSnapshot(state));
    }

    case "rpg_moderate_delete_message": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      const id = num(body.p_message_id);
      const message = state.messages.find((m) => m.id === id);
      if (message) message.deleted_at = nowIso();
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "chat.delete", target_type: "message", target_id: String(id), details: {}, created_at: nowIso() });
      return ok({ ok: true });
    }

    // ---- Admin control centre ----
    case "rpg_admin_overview": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      return ok({
        characters: state.characters.length,
        active7d: state.characters.filter((c) => Date.now() - new Date(c.last_seen_at).getTime() < 7 * DAY).length,
        total_rupiah: state.characters.reduce((s, c) => s + num(c.rupiah), 0),
        total_usd: round2(state.characters.reduce((s, c) => s + num(c.usd), 0)),
        total_jet: state.characters.reduce((s, c) => s + num(c.jet), 0),
        messages24h: state.messages.filter((m) => Date.now() - new Date(m.created_at).getTime() < DAY).length,
        open_reports: state.reports.filter((r) => r.status === "open").length,
        guilds: state.guilds.length,
        recent: clone(state.audit.slice(-30).reverse()),
        top: clone(state.characters.slice().sort((a, b) => b.level - a.level).slice(0, 8).map((c) => ({ name: c.name, level: c.level, rupiah: c.rupiah }))),
        divisions: clone(state.divisions),
        positions: clone(state.positions),
        careerLevels: clone(state.positions.filter((p) => p.active).sort((a, b) => a.rank - b.rank)),
        events: clone(state.events),
      });
    }

    case "rpg_admin_search_members": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      const q = str(body.p_query).toLowerCase();
      const rows = state.characters
        .filter((c) => !q || c.name.toLowerCase().includes(q) || str(c.user_id).includes(q))
        .slice(0, 100)
        .map((c) => ({
          ...safeCharacter(c), user_id: c.user_id,
          email: arr(db.users).find((u) => u.id === c.user_id)?.email || "",
          rupiah: c.rupiah, usd: c.usd, jet: c.jet, banned_until: c.banned_until,
          muted_until: c.muted_until,
        }));
      return ok(rows);
    }

    case "rpg_admin_set_currency": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      const target = charById(state, str(body.p_character));
      if (!target) return fail(400, "Karakter tidak ditemukan.");
      const currency = str(body.p_currency).toUpperCase();
      const amount = num(body.p_amount);
      if (!["IDR", "USD", "JET"].includes(currency)) return fail(400, "Mata uang tidak valid.");
      if (amount < 0) return fail(400, "Nominal tidak valid.");
      if (currency === "IDR") target.rupiah = Math.floor(amount);
      else if (currency === "USD") target.usd = round2(amount);
      else target.jet = Math.floor(amount);
      addTransaction(state, target, "admin_adjustment", currency, amount, { by: user.id, reason: body.p_reason || "" });
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "economy.set", target_type: "character", target_id: target.id, details: { currency, amount, reason: body.p_reason || "" }, created_at: nowIso() });
      return ok(clone(target));
    }

    case "rpg_admin_set_rank": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      const target = charById(state, str(body.p_character));
      if (!target) return fail(400, "Karakter tidak ditemukan.");
      const rank = Math.floor(num(body.p_rank));
      const position = positionByRank(state, rank);
      if (!position) return fail(400, "Rank tidak valid.");
      target.career_rank = rank;
      target.position_key = position.key;
      target.position_locked = true;
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "career.set_rank", target_type: "character", target_id: target.id, details: { rank, position: position.key, reason: body.p_reason || "" }, created_at: nowIso() });
      return ok(clone(target));
    }

    case "rpg_admin_ban": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      const target = charById(state, str(body.p_character));
      if (!target) return fail(400, "Karakter tidak ditemukan.");
      target.banned_until = body.p_until || null;
      target.ban_reason = str(body.p_reason);
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "moderation.ban", target_type: "character", target_id: target.id, details: { until: target.banned_until, reason: target.ban_reason }, created_at: nowIso() });
      return ok(clone(target));
    }

    case "rpg_admin_set_config": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      const key = str(body.p_key);
      if (!key) return fail(400, "Key konfigurasi kosong.");
      state.config[key] = body.p_value;
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "config.set", target_type: "config", target_id: key, details: { value: body.p_value }, created_at: nowIso() });
      return ok({ ok: true, key, value: body.p_value });
    }

    case "rpg_admin_upsert_division": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMHK.");
      const key = str(body.p_key);
      if (!key) return fail(400, "Key divisi kosong.");
      let division = divisionByKey(state, key);
      if (!division) { division = { key }; state.divisions.push(division); }
      division.name = str(body.p_name) || division.name || key;
      division.description = str(body.p_description);
      division.color = str(body.p_color) || "#2d6ba8";
      division.active = body.p_active !== false;
      if (!state.guilds.some((g) => g.key === key)) {
        state.guilds.push({ id: crypto.randomUUID(), key, name: division.name, division_key: key, description: division.description, emblem: `ui/icons/division_${key}.png`, color: division.color, leader_id: null, created_at: nowIso() });
      }
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "division.upsert", target_type: "division", target_id: key, details: clone(division), created_at: nowIso() });
      return ok(clone(division));
    }

    case "rpg_admin_upsert_position": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMKH.");
      const key = str(body.p_key);
      if (!key) return fail(400, "Key posisi kosong.");
      let position = state.positions.find((p) => p.key === key);
      if (!position) { position = { key }; state.positions.push(position); }
      position.title = str(body.p_title) || position.title || key;
      position.rank = Math.floor(num(body.p_rank)) || position.rank || 1;
      position.parent_key = body.p_parent || null;
      position.career_xp = Math.floor(num(body.p_career_xp));
      position.perks = Array.isArray(body.p_perks) ? body.p_perks : [];
      position.active = body.p_active !== false;
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "position.upsert", target_type: "position", target_id: key, details: clone(position), created_at: nowIso() });
      return ok(clone(position));
    }

    case "rpg_admin_announce": {
      if (!isAdmin(user)) return fail(403, "Aksi ini hanya untuk admin JMHK.");
      const announcement = {
        id: crypto.randomUUID(), title: str(body.p_title), body: str(body.p_body),
        kind: str(body.p_kind || "info"), active: true,
        pinned: body.p_pinned === true, created_by: user.id, created_at: nowIso(), expires_at: null,
      };
      state.announcements.unshift(announcement);
      state.audit.push({ id: nextSeq(state), actor_id: user.id, action: "announcement.create", target_type: "announcement", target_id: announcement.id, details: clone(announcement), created_at: nowIso() });
      return ok(announcement);
    }

    default:
      return fail(404, "Unknown local RPG RPC: " + name);
  }
}

/* -------------------------------------------------------------------------
   Market
   ------------------------------------------------------------------------- */
function tickMarket(state) {
  for (const stock of state.stocks) {
    if (!stock.active) continue;
    const old = num(stock.price);
    const next = Math.max(0.01, round4(old * (1 + num(stock.volatility) * (Math.random() * 2 - 1))));
    stock.previous_price = old;
    stock.price = next;
    stock.change_pct = round4(((next - old) / old) * 100);
    stock.updated_at = nowIso();
    state.stockHistory.push({ ticker: stock.ticker, price: next, recorded_at: nowIso() });
  }
  state.stockHistory = state.stockHistory.slice(-400);
  state.marketUpdatedAt = Date.now();
}

function marketSnapshot(state) {
  const fx = state.fx.find((f) => f.pair === "USDIDR");
  return {
    stocks: clone(state.stocks.filter((s) => s.active).map((s) => ({
      ...s,
      history: state.stockHistory.filter((h) => h.ticker === s.ticker).slice(-24).map((h) => h.price),
    }))),
    fx: fx ? clone(fx) : null,
    serverTime: nowIso(),
  };
}
