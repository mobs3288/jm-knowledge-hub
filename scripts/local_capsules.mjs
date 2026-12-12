// Local-only simulation of migration/38_time_capsule.sql and 39_time_capsule_admin.sql.
//
// The production implementation lives in those migrations. This module mirrors
// the same permission, lifecycle, audit and contribution-tracking rules so the
// feature can be exercised against an isolated local server with no Supabase
// credentials. It must never be used by a production build.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const BATCH_ID = "2026-b2";
const BATCH_LABEL = "JETRO ROADSTER 2026 Batch 2";

const DEFAULT_SETTINGS = {
  creation_enabled: true,
  contributions_enabled: true,
  max_image_bytes: 5_242_880,
  max_images_per_contribution: 12,
  allowed_image_types: ["image/jpeg", "image/png", "image/webp"],
  default_contribution_deadline_days: 30,
  default_opening_policy: "scheduled",
  notification_deadline_days: 3,
  reminder_cooldown_hours: 24,
  retention_days: 0,
  auto_archive_after_days: 0,
  notifications_enabled: true,
};

const PERMISSIONS = [
  "view_admin", "manage_capsules", "manage_openings", "moderate_contributions",
  "manage_participants", "manage_batch_capsules", "manage_settings",
  "view_audit_logs", "manage_permissions", "exceptional_access",
];

function ok(data) { return { ok: true, data }; }
function fail(status, error) { return { ok: false, status, error }; }
function uid() { return crypto.randomUUID(); }
function iso(ms) { return new Date(ms).toISOString(); }
function nowIso() { return new Date().toISOString(); }
function arr(value) { return Array.isArray(value) ? value : []; }
function str(value) { return value == null ? "" : String(value); }
function lower(value) { return str(value).trim().toLowerCase(); }
function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}
function approved(user) {
  return !!user && user.status === "approved" && user.active !== false;
}
function isAdmin(user) {
  return approved(user) && ["owner", "admin"].includes(user.role);
}
function isOwner(user) {
  return approved(user) && user.role === "owner";
}
function publicName(user) {
  return user?.display_name || user?.email || "Anggota";
}
function userById(db, id) {
  return arr(db.users).find((u) => u.id === id) || null;
}
function profileById(db, id) {
  return userById(db, id);
}

/* -------------------------------------------------------------------------
   Cohort roster (local seed, same source as Jetro Hub)
   ------------------------------------------------------------------------- */

let rosterCache = null;
function loadRoster() {
  if (rosterCache) return rosterCache;
  try {
    const file = path.join(ROOT, "assets", "angkatan-data.js");
    const source = fs.readFileSync(file, "utf8");
    const sandbox = { window: {} };
    vm.runInNewContext(source, sandbox, { timeout: 2000 });
    const cohorts = arr(sandbox.window?.JETRO_ANGKATAN_DATA?.cohorts);
    const cohort = cohorts.find((c) => c.id === BATCH_ID) || cohorts[0];
    if (!cohort) return (rosterCache = []);
    const divisions = new Map(arr(cohort.divisions).map((d) => [d.id, d.name]));
    rosterCache = arr(cohort.members).map((member) => ({
      member_ref: member.id,
      display_name: member.displayName || member.name || "Anggota",
      roadster_number: member.idJetro || "",
      division_name: divisions.get(member.divisionId) || "",
      photo_path: member.thumbPath || member.photoPath || "",
    }));
  } catch (error) {
    console.warn("Local capsule roster could not be loaded:", error.message);
    rosterCache = [];
  }
  return rosterCache;
}

function rosterForBatch(batchId) {
  return batchId === BATCH_ID ? loadRoster() : [];
}

function rosterEntry(memberRef) {
  return loadRoster().find((m) => m.member_ref === memberRef) || null;
}

/* -------------------------------------------------------------------------
   State + demo seeds
   ------------------------------------------------------------------------- */

export function ensureCapsuleState(db) {
  if (!db || typeof db !== "object") return;
  db.time_capsule_settings ||= {
    id: "main",
    settings: { ...DEFAULT_SETTINGS },
    updated_at: nowIso(),
    updated_by: null,
  };
  if (!Array.isArray(db.event_attendance)) db.event_attendance = [];
  if (!Array.isArray(db.agenda_events)) db.agenda_events = [];
  for (const key of [
    "capsules", "capsule_members", "capsule_eligible_members",
    "capsule_contributions", "capsule_images", "capsule_audit_logs",
    "capsule_reports", "capsule_notifications", "capsule_reminders",
    "capsule_admin_permissions", "capsule_admin_scopes",
    "capsule_access_requests",
  ]) {
    if (!Array.isArray(db[key])) db[key] = [];
  }
  if (!db.capsule_seeded) {
    seedCapsules(db);
    db.capsule_seeded = true;
  }
  processLifecycle(db);
}

function linkLocalUsers(db) {
  const picks = [
    ["owner@local.test", "rafi-kamil-arief"],
    ["admin@local.test", "sekar-wulan-oktavia"],
    ["maintainer@local.test", "aura-fallona-maharani"],
    ["viewer@local.test", "fasa-maulidan-hakim"],
  ];
  for (const [email, memberRef] of picks) {
    const user = arr(db.users).find((u) => lower(u.email) === email);
    const member = rosterEntry(memberRef);
    if (user && member) {
      user.cohort_id = BATCH_ID;
      user.angkatan_member_id = memberRef;
    }
  }
}

function seedEligible(db, capsuleId, source, member, profile = null) {
  const profileId = typeof profile === "string" ? profile : profile?.id || null;
  const profileUser = typeof profile === "string" ? userById(db, profile) : profile;
  const row = {
    id: uid(),
    capsule_id: capsuleId,
    profile_id: profileId,
    member_ref: member?.member_ref || null,
    display_name: member?.display_name || publicName(profileUser),
    roadster_number: member?.roadster_number || null,
    division_name: member?.division_name || null,
    photo_path: member?.photo_path || null,
    source,
    created_at: nowIso(),
  };
  db.capsule_eligible_members.push(row);
  return row;
}

function seedContribution(db, capsuleId, contributor, content, status, submittedAt, displayAnonymously = false) {
  const contribution = {
    id: uid(),
    capsule_id: capsuleId,
    contributor_id: contributor.id,
    content,
    display_anonymously: displayAnonymously,
    status,
    moderated_previous_status: null,
    submitted_at: status === "submitted" ? submittedAt || nowIso() : null,
    withdrawn_at: null,
    moderated_at: null,
    moderated_by: null,
    created_at: submittedAt || nowIso(),
    updated_at: submittedAt || nowIso(),
  };
  db.capsule_contributions.push(contribution);
  return contribution;
}

function seedAudit(db, capsuleId, action, reason, actor = null) {
  db.capsule_audit_logs.push({
    id: uid(),
    capsule_id: capsuleId,
    actor_id: actor?.id || null,
    actor_name: actor ? publicName(actor) : "System",
    actor_role: actor?.role || "system",
    action,
    target_type: "capsule",
    target_id: capsuleId,
    previous_state: null,
    new_state: null,
    reason,
    metadata: { seed: true },
    created_at: nowIso(),
  });
}

function seedCapsules(db) {
  linkLocalUsers(db);
  const owner = arr(db.users).find((u) => lower(u.email) === "owner@local.test");
  const admin = arr(db.users).find((u) => lower(u.email) === "admin@local.test");
  const maintainer = arr(db.users).find((u) => lower(u.email) === "maintainer@local.test");
  const viewer = arr(db.users).find((u) => lower(u.email) === "viewer@local.test");
  if (!owner || !admin) return;

  const now = Date.now();
  const batchCapsuleId = uid();
  const batchCapsule = {
    id: batchCapsuleId,
    title: "Our Beginning — JETRO ROADSTER 2026 Batch 2",
    description: "Satu surat, satu foto, satu kenangan dari awal perjalanan kita. Simpan untuk dibaca bersama saat angkatan ini menutup babak pertamanya.",
    type: "batch",
    category: "Angkatan",
    cover_image_path: null,
    creator_id: admin.id,
    batch_id: BATCH_ID,
    batch_label: BATCH_LABEL,
    event_id: null,
    status: "accepting",
    visibility: "batch",
    opening_type: "scheduled",
    scheduled_opening_at: iso(now + 180 * DAY),
    milestone_name: null,
    milestone_confirmed_at: null,
    milestone_confirmed_by: null,
    contribution_deadline: iso(now + 25 * DAY),
    contributions_enabled: true,
    max_images_per_contribution: 12,
    allow_anonymous: true,
    share_after_opening: false,
    featured: true,
    published_at: iso(now - 6 * DAY),
    sealed_at: null,
    opened_at: null,
    opened_by: null,
    opening_reason: null,
    archived_at: null,
    cancelled_at: null,
    created_at: iso(now - 7 * DAY),
    updated_at: iso(now - 6 * DAY),
  };
  db.capsules.push(batchCapsule);
  db.capsule_members.push({
    id: uid(), capsule_id: batchCapsuleId, member_id: admin.id,
    role: "owner", invitation_status: "accepted", joined_at: batchCapsule.published_at, created_at: batchCapsule.created_at,
  });
  const roster = rosterForBatch(BATCH_ID);
  for (const member of roster) {
    const linked = arr(db.users).find((u) =>
      u.cohort_id === BATCH_ID && u.angkatan_member_id === member.member_ref
    );
    seedEligible(db, batchCapsuleId, "batch", member, linked?.id || null);
  }
  seedContribution(db, batchCapsuleId, admin,
    "Kalau nanti kita membaca ini lagi, semoga kita masih ingat rasa penasaran di hari pertama. Terima kasih sudah berani mulai.",
    "submitted", iso(now - 5 * DAY));
  if (owner) {
    seedContribution(db, batchCapsuleId, owner,
      "Pesan untuk versi diriku yang sudah menyelesaikan program ini: jangan lupa bahwa hari-hari biasa inilah yang nanti paling dirindukan.",
      "submitted", iso(now - 4 * DAY));
  }
  if (maintainer) {
    seedContribution(db, batchCapsuleId, maintainer,
      "Aku sedang menulis ini sambil mendengar suara ruang pelatihan. Nanti, tolong ingat betapa ramainya tempat ini.",
      "draft", null);
  }
  seedAudit(db, batchCapsuleId, "capsule_create", "Seed capsule batch", admin);

  const personalId = uid();
  db.capsules.push({
    id: personalId,
    title: "Surat untuk Diriku di 2027",
    description: "Catatan pribadi tentang harapan, ketakutan, dan janji kecil yang ingin aku jaga.",
    type: "personal",
    category: "Surat pribadi",
    cover_image_path: null,
    creator_id: owner.id,
    batch_id: null,
    batch_label: null,
    event_id: null,
    status: "sealed",
    visibility: "private",
    opening_type: "scheduled",
    scheduled_opening_at: iso(now + 300 * DAY),
    milestone_name: null,
    milestone_confirmed_at: null,
    milestone_confirmed_by: null,
    contribution_deadline: iso(now - 2 * DAY),
    contributions_enabled: false,
    max_images_per_contribution: 12,
    allow_anonymous: false,
    share_after_opening: false,
    featured: false,
    published_at: iso(now - 20 * DAY),
    sealed_at: iso(now - 2 * DAY),
    opened_at: null,
    opened_by: null,
    opening_reason: null,
    archived_at: null,
    cancelled_at: null,
    created_at: iso(now - 21 * DAY),
    updated_at: iso(now - 2 * DAY),
  });
  db.capsule_members.push({
    id: uid(), capsule_id: personalId, member_id: owner.id,
    role: "owner", invitation_status: "accepted", joined_at: iso(now - 21 * DAY), created_at: iso(now - 21 * DAY),
  });
  seedContribution(db, personalId, owner,
    "Hai aku di 2027. Kalau kamu membaca ini, semoga kamu sudah lebih tenang, lebih berani, dan masih menyimpan rasa ingin tahu yang sama.",
    "submitted", iso(now - 3 * DAY));
  seedAudit(db, personalId, "capsule_create", "Seed personal capsule", owner);

  let event = arr(db.agenda_events).find((e) => e.title === "Training Day 1 — JETRO ROADSTER 2026 Batch 2");
  if (!event) {
    event = {
      id: uid(),
      title: "Training Day 1 — JETRO ROADSTER 2026 Batch 2",
      event_date: new Date(now - 12 * DAY).toISOString().slice(0, 10),
      event_time: "08:00",
      category: "Pelatihan",
      location: "JMTC",
      notes: "Hari pertama bersama.",
      recurrence: "none",
      recurrence_until: null,
      availability: "available",
      unavailable_reason: "",
      start_time: "08:00",
      end_time: "16:00",
      meeting_point: "",
      meeting_time: null,
      organizer: "Human Capital",
      status: "completed",
      created_by: admin.id,
      updated_by: admin.id,
      created_at: iso(now - 14 * DAY),
      updated_at: iso(now - 14 * DAY),
    };
    db.agenda_events.push(event);
  }
  for (const attendee of [admin, viewer, maintainer].filter(Boolean)) {
    if (!db.event_attendance.some((a) => a.event_id === event.id && a.member_id === attendee.id)) {
      db.event_attendance.push({
        event_id: event.id,
        member_id: attendee.id,
        response: "attending",
        created_at: iso(now - 13 * DAY),
        updated_at: iso(now - 13 * DAY),
      });
    }
  }
  const eventCapsuleId = uid();
  db.capsules.push({
    id: eventCapsuleId,
    title: "Training Day 1 — First Light",
    description: "Kesan pertama, tawa gugup, dan foto-foto hari ketika semuanya masih terasa baru.",
    type: "event",
    category: "Pelatihan",
    cover_image_path: null,
    creator_id: admin.id,
    batch_id: null,
    batch_label: null,
    event_id: event.id,
    status: "opened",
    visibility: "invited",
    opening_type: "scheduled",
    scheduled_opening_at: iso(now - 2 * DAY),
    milestone_name: null,
    milestone_confirmed_at: null,
    milestone_confirmed_by: null,
    contribution_deadline: iso(now - 5 * DAY),
    contributions_enabled: false,
    max_images_per_contribution: 12,
    allow_anonymous: true,
    share_after_opening: false,
    featured: false,
    published_at: iso(now - 10 * DAY),
    sealed_at: iso(now - 5 * DAY),
    opened_at: iso(now - 2 * DAY),
    opened_by: null,
    opening_reason: "Terbuka otomatis sesuai jadwal",
    archived_at: null,
    cancelled_at: null,
    created_at: iso(now - 11 * DAY),
    updated_at: iso(now - 2 * DAY),
  });
  db.capsule_members.push({
    id: uid(), capsule_id: eventCapsuleId, member_id: admin.id,
    role: "owner", invitation_status: "accepted", joined_at: iso(now - 11 * DAY), created_at: iso(now - 11 * DAY),
  });
  for (const attendee of [admin, viewer, maintainer].filter(Boolean)) {
    seedEligible(db, eventCapsuleId, "event", null, attendee);
    if (attendee.id !== admin.id) {
      db.capsule_members.push({
        id: uid(), capsule_id: eventCapsuleId, member_id: attendee.id,
        role: "contributor", invitation_status: "accepted", joined_at: iso(now - 10 * DAY), created_at: iso(now - 10 * DAY),
      });
    }
  }
  if (viewer) {
    seedContribution(db, eventCapsuleId, viewer,
      "Aku datang dengan gugup karena belum mengenal siapa pun. Pulang dengan beberapa nama baru yang sekarang selalu kucari di ruang pelatihan.",
      "submitted", iso(now - 6 * DAY));
  }
  if (maintainer) {
    seedContribution(db, eventCapsuleId, maintainer,
      "Yang paling kuingat dari hari pertama adalah suara tawa saat perkenalan. Rasanya seperti membuka pintu ke rumah baru.",
      "submitted", iso(now - 6 * DAY));
  }
  seedAudit(db, eventCapsuleId, "scheduled_open", "Seed opened event capsule", null);

  const collaborationId = uid();
  db.capsules.push({
    id: collaborationId,
    title: "Untuk Sahabat Sekamar",
    description: "Pesan-pesan kecil untuk orang-orang yang paling sering menemani hari-hari panjang di pelatihan.",
    type: "collaborative",
    category: "Persahabatan",
    cover_image_path: null,
    creator_id: viewer.id,
    batch_id: null,
    batch_label: null,
    event_id: null,
    status: "accepting",
    visibility: "invited",
    opening_type: "milestone",
    scheduled_opening_at: null,
    milestone_name: "Malam penutupan pelatihan",
    milestone_confirmed_at: null,
    milestone_confirmed_by: null,
    contribution_deadline: iso(now + 12 * DAY),
    contributions_enabled: true,
    max_images_per_contribution: 8,
    allow_anonymous: true,
    share_after_opening: false,
    featured: false,
    published_at: iso(now - 2 * DAY),
    sealed_at: null,
    opened_at: null,
    opened_by: null,
    opening_reason: null,
    archived_at: null,
    cancelled_at: null,
    created_at: iso(now - 3 * DAY),
    updated_at: iso(now - 2 * DAY),
  });
  db.capsule_members.push({
    id: uid(), capsule_id: collaborationId, member_id: viewer.id,
    role: "owner", invitation_status: "accepted", joined_at: iso(now - 3 * DAY), created_at: iso(now - 3 * DAY),
  });
  for (const invited of [owner, maintainer].filter(Boolean)) {
    db.capsule_members.push({
      id: uid(), capsule_id: collaborationId, member_id: invited.id,
      role: "contributor", invitation_status: "invited", created_at: iso(now - 2 * DAY),
    });
    seedEligible(db, collaborationId, "invited", null, invited);
    db.capsule_notifications.push({
      id: uid(), user_id: invited.id, capsule_id: collaborationId,
      kind: "invitation", title: "Undangan Time Capsule",
      body: 'Kamu diundang untuk menyimpan kenangan di "Untuk Sahabat Sekamar".',
      dedupe_key: `seed-invite:${collaborationId}:${invited.id}`,
      read_at: null, created_at: iso(now - 2 * DAY),
    });
  }
  if (owner) {
    seedContribution(db, collaborationId, owner,
      "Terima kasih sudah menjadi orang yang selalu datang lebih awal dan pulang paling akhir.",
      "submitted", iso(now - 1 * DAY));
  }
  seedAudit(db, collaborationId, "capsule_create", "Seed collaborative capsule", viewer);
}

/* -------------------------------------------------------------------------
   Permissions and access predicates
   ------------------------------------------------------------------------- */

function capsuleById(db, id) {
  return arr(db.capsules).find((c) => c.id === id) || null;
}

function settingsOf(db) {
  return {
    ...DEFAULT_SETTINGS,
    ...(db.time_capsule_settings?.settings || {}),
  };
}

function featureFlag(db) {
  return {
    enabled: true,
    wip: false,
    roles: ["owner", "admin", "maintainer", "viewer"],
    ...(db.flags?.time_capsule || {}),
  };
}

function featureEnabled(db, user) {
  if (!approved(user)) return false;
  const flag = featureFlag(db);
  if (flag.enabled === false) return false;
  if (user.role === "owner") return true;
  return arr(flag.roles).includes(user.role);
}

function permissionRows(db, user) {
  return arr(db.capsule_admin_permissions).filter((r) => r.profile_id === user?.id);
}

function scopesFor(db, user) {
  return arr(db.capsule_admin_scopes).filter((s) => s.profile_id === user?.id).map((s) => s.batch_id);
}

function hasPermission(db, user, permission, capsule = null) {
  if (!approved(user)) return false;
  if (user.role === "owner") return true;
  if (capsule && permission === "moderate_contributions" && capsule.creator_id === user.id && capsule.type !== "personal") {
    return true;
  }
  if (capsule && permission === "manage_openings" && capsule.creator_id === user.id && capsule.opening_type === "manual") {
    return true;
  }
  const batch = capsule?.batch_id || "";
  const allRows = permissionRows(db, user).filter((r) => r.permission === permission);
  const rows = allRows.filter((r) => !r.batch_id || r.batch_id === batch);
  if (user.role !== "admin") {
    if (!capsule && ["view_admin", "moderate_contributions", "view_audit_logs"].includes(permission)) {
      return allRows.length > 0;
    }
    return rows.length > 0;
  }
  if (permission === "manage_permissions") return false;
  if (permission === "exceptional_access") return rows.length > 0;
  if (capsule && ["manage_capsules", "manage_openings", "moderate_contributions", "manage_participants", "manage_batch_capsules"].includes(permission)) {
    const scopes = scopesFor(db, user);
    if (scopes.length) return scopes.includes(batch);
  }
  return true;
}

function isMember(db, capsuleId, user) {
  return arr(db.capsule_members).some((m) =>
    m.capsule_id === capsuleId && m.member_id === user?.id &&
    ["invited", "accepted"].includes(m.invitation_status)
  );
}

function isRemovedMember(db, capsuleId, user) {
  return arr(db.capsule_members).some((m) =>
    m.capsule_id === capsuleId && m.member_id === user?.id &&
    m.invitation_status === "removed"
  );
}

function exceptionActive(db, capsuleId, user) {
  const now = Date.now();
  return arr(db.capsule_access_requests).some((r) =>
    r.capsule_id === capsuleId && r.requested_by === user?.id &&
    r.status === "approved" && (!r.expires_at || new Date(r.expires_at).getTime() > now)
  );
}

function canViewMetadata(db, capsule, user) {
  if (!capsule || !user) return false;
  if (capsule.creator_id === user.id) return true;
  if (!approved(user)) return false;
  if (capsule.status === "draft") return false;
  if (capsule.status === "cancelled") return hasPermission(db, user, "manage_capsules", capsule);
  if (isRemovedMember(db, capsule.id, user)) return hasPermission(db, user, "manage_capsules", capsule);
  if (isMember(db, capsule.id, user)) return true;
  if (capsule.type === "batch") {
    if (user.cohort_id === capsule.batch_id) return true;
    if (arr(db.capsule_eligible_members).some((e) => e.capsule_id === capsule.id && e.profile_id === user.id)) return true;
  }
  if (capsule.type === "event" && capsule.event_id) {
    if (arr(db.event_attendance).some((a) =>
      a.event_id === capsule.event_id && a.member_id === user.id && a.response === "attending"
    )) return true;
  }
  if (["opened", "archived"].includes(capsule.status) && capsule.visibility === "members") return true;
  return hasPermission(db, user, "manage_capsules", capsule) || exceptionActive(db, capsule.id, user);
}

function canReadContents(db, capsule, user) {
  if (!capsule || !capsule.opened_at || !["opened", "archived"].includes(capsule.status)) return false;
  if (capsule.creator_id === user?.id && capsule.type === "personal" && capsule.visibility === "private") return true;
  if (!approved(user)) return exceptionActive(db, capsule.id, user);
  if (isRemovedMember(db, capsule.id, user)) {
    return capsule.type !== "personal" && hasPermission(db, user, "manage_capsules", capsule);
  }
  if (capsule.type === "personal") {
    if (capsule.visibility === "members") return true;
    if (capsule.visibility === "batch" && user.cohort_id === capsule.batch_id) return true;
    if (capsule.visibility === "invited" && isMember(db, capsule.id, user)) return true;
    return exceptionActive(db, capsule.id, user);
  }
  if (isMember(db, capsule.id, user)) return true;
  if (capsule.type === "batch") {
    if (user.cohort_id === capsule.batch_id) return true;
    if (arr(db.capsule_eligible_members).some((e) => e.capsule_id === capsule.id && e.profile_id === user.id)) return true;
  }
  if (capsule.type === "event" && capsule.event_id) {
    if (arr(db.event_attendance).some((a) =>
      a.event_id === capsule.event_id && a.member_id === user.id && a.response === "attending"
    )) return true;
  }
  if (capsule.visibility === "members") return true;
  if (capsule.visibility === "batch" && user.cohort_id === capsule.batch_id) return true;
  if (capsule.type !== "personal" && hasPermission(db, user, "manage_capsules", capsule)) return true;
  return exceptionActive(db, capsule.id, user);
}

function canContribute(db, capsule, user) {
  if (!capsule || !featureEnabled(db, user)) return false;
  if (!["draft", "accepting"].includes(capsule.status)) return false;
  if (!capsule.contributions_enabled) return false;
  if (capsule.contribution_deadline && new Date(capsule.contribution_deadline).getTime() <= Date.now()) return false;
  const settings = settingsOf(db);
  if (settings.contributions_enabled === false) return false;
  if (capsule.creator_id === user?.id) return true;
  if (capsule.status === "draft" || !approved(user)) return false;
  if (isRemovedMember(db, capsule.id, user)) return false;
  if (isMember(db, capsule.id, user)) return true;
  if (capsule.type === "batch") {
    return user.cohort_id === capsule.batch_id
      || arr(db.capsule_eligible_members).some((e) => e.capsule_id === capsule.id && e.profile_id === user.id);
  }
  if (capsule.type === "event" && capsule.event_id) {
    return arr(db.event_attendance).some((a) =>
      a.event_id === capsule.event_id && a.member_id === user.id && a.response === "attending"
    );
  }
  return false;
}

function participantIds(db, capsuleId) {
  const capsule = capsuleById(db, capsuleId);
  if (!capsule) return [];
  const ids = new Set([capsule.creator_id]);
  for (const m of arr(db.capsule_members)) {
    if (m.capsule_id === capsuleId && ["invited", "accepted"].includes(m.invitation_status)) ids.add(m.member_id);
  }
  for (const e of arr(db.capsule_eligible_members)) {
    if (e.capsule_id === capsuleId && e.profile_id) ids.add(e.profile_id);
  }
  if (capsule.event_id) {
    for (const a of arr(db.event_attendance)) {
      if (a.event_id === capsule.event_id && a.response === "attending") {
        const removed = arr(db.capsule_members).some((m) =>
          m.capsule_id === capsuleId && m.member_id === a.member_id && m.invitation_status === "removed"
        );
        if (!removed) ids.add(a.member_id);
      }
    }
  }
  return [...ids].filter(Boolean);
}

/* -------------------------------------------------------------------------
   Audit / notifications / lifecycle
   ------------------------------------------------------------------------- */

function audit(db, capsuleId, action, reason, actor, previousState = null, newState = null, metadata = {}) {
  db.capsule_audit_logs.push({
    id: uid(),
    capsule_id: capsuleId || null,
    actor_id: actor?.id || null,
    actor_name: actor ? publicName(actor) : "System",
    actor_role: actor?.role || "system",
    action,
    target_type: metadata.target_type || "capsule",
    target_id: metadata.target_id || capsuleId || null,
    previous_state: previousState,
    new_state: newState,
    reason: reason || null,
    metadata,
    created_at: nowIso(),
  });
}

function notify(db, userId, capsuleId, kind, title, body, dedupeKey) {
  if (settingsOf(db).notifications_enabled === false) return;
  if (!approved(userById(db, userId))) return;
  if (arr(db.capsule_notifications).some((n) => n.dedupe_key === dedupeKey)) return;
  db.capsule_notifications.push({
    id: uid(), user_id: userId, capsule_id: capsuleId || null,
    kind, title, body, dedupe_key: dedupeKey, read_at: null, created_at: nowIso(),
  });
}

function processLifecycle(db) {
  const now = Date.now();
  for (const capsule of arr(db.capsules)) {
    if (capsule.status === "accepting" && capsule.contribution_deadline &&
        new Date(capsule.contribution_deadline).getTime() <= now) {
      const previous = capsule.status;
      capsule.status = "sealed";
      capsule.sealed_at ||= nowIso();
      audit(db, capsule.id, "auto_seal", "Batas waktu kontribusi tercapai", null,
        { status: previous }, { status: "sealed" }, { system: true });
      for (const userId of participantIds(db, capsule.id)) {
        notify(db, userId, capsule.id, "capsule_sealed", "Capsule disegel",
          `Kontribusi untuk "${capsule.title}" telah ditutup.`,
          `sealed:${capsule.id}:${userId}`);
      }
    }
    if (capsule.opening_type === "scheduled" && ["sealed", "ready"].includes(capsule.status) &&
        capsule.scheduled_opening_at && new Date(capsule.scheduled_opening_at).getTime() <= now) {
      const previous = capsule.status;
      capsule.status = "opened";
      capsule.opened_at = nowIso();
      capsule.opened_by = null;
      capsule.opening_reason = "Terbuka otomatis sesuai jadwal";
      capsule.updated_at = nowIso();
      audit(db, capsule.id, "scheduled_open", "Jadwal pembukaan tercapai", null,
        { status: previous, opened_at: null }, { status: "opened", opened_at: capsule.opened_at },
        { system: true, scheduled_opening_at: capsule.scheduled_opening_at });
      for (const userId of participantIds(db, capsule.id)) {
        notify(db, userId, capsule.id, "capsule_opened", "Capsule telah terbuka",
          `Kenangan dari "${capsule.title}" sekarang dapat dibaca.`,
          `opened:${capsule.id}:${userId}`);
      }
    }
    const autoDays = Math.max(0, Math.min(3650, Number(settingsOf(db).auto_archive_after_days) || 0));
    if (autoDays > 0 && capsule.status === "opened" && capsule.opened_at &&
        new Date(capsule.opened_at).getTime() <= now - autoDays * DAY) {
      capsule.status = "archived";
      capsule.archived_at = nowIso();
      capsule.updated_at = nowIso();
      audit(db, capsule.id, "auto_archive", `Kebijakan arsip otomatis setelah ${autoDays} hari`, null,
        { status: "opened" }, { status: "archived" }, { system: true });
    }
  }
}

/* -------------------------------------------------------------------------
   JSON shaping
   ------------------------------------------------------------------------- */

function capsuleImagesFor(db, capsuleId, contributionId) {
  return arr(db.capsule_images)
    .filter((i) => i.capsule_id === capsuleId && i.contribution_id === contributionId)
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0) || str(a.created_at).localeCompare(str(b.created_at)));
}

function myContribution(db, capsule, user) {
  const contribution = arr(db.capsule_contributions).find((c) =>
    c.capsule_id === capsule.id && c.contributor_id === user?.id
  );
  if (!contribution) return null;
  const visible = ["draft", "accepting"].includes(capsule.status) || canReadContents(db, capsule, user);
  return {
    id: contribution.id,
    content: visible ? contribution.content : null,
    display_anonymously: contribution.display_anonymously,
    status: contribution.status,
    submitted_at: contribution.submitted_at,
    created_at: contribution.created_at,
    updated_at: contribution.updated_at,
    images: visible ? capsuleImagesFor(db, capsule.id, contribution.id) : [],
    locked: !visible,
  };
}

function timeline(db, capsule) {
  const rows = [{ label: "Capsule dibuat", at: capsule.created_at, kind: "created", done: true }];
  if (capsule.published_at) rows.push({ label: "Kontribusi dibuka", at: capsule.published_at, kind: "published", done: true });
  if (capsule.contribution_deadline) rows.push({
    label: "Batas kontribusi", at: capsule.contribution_deadline, kind: "deadline",
    done: new Date(capsule.contribution_deadline).getTime() <= Date.now(),
  });
  if (capsule.sealed_at) rows.push({ label: "Capsule disegel", at: capsule.sealed_at, kind: "sealed", done: true });
  if (capsule.scheduled_opening_at) rows.push({
    label: "Jadwal pembukaan", at: capsule.scheduled_opening_at, kind: "scheduled",
    done: !!capsule.opened_at,
  });
  if (capsule.milestone_confirmed_at) rows.push({ label: "Milestone dikonfirmasi", at: capsule.milestone_confirmed_at, kind: "milestone", done: true });
  if (capsule.opened_at) rows.push({ label: "Capsule dibuka", at: capsule.opened_at, kind: "opened", done: true });
  if (capsule.archived_at) rows.push({ label: "Diarsipkan", at: capsule.archived_at, kind: "archived", done: true });
  if (capsule.cancelled_at) rows.push({ label: "Dibatalkan", at: capsule.cancelled_at, kind: "cancelled", done: true });
  return rows;
}

function summary(db, capsule, user) {
  const creator = userById(db, capsule.creator_id);
  const event = capsule.event_id ? arr(db.agenda_events).find((e) => e.id === capsule.event_id) : null;
  const contributionCount = arr(db.capsule_contributions).filter((c) =>
    c.capsule_id === capsule.id && c.status === "submitted"
  ).length;
  const images = arr(db.capsule_images).filter((i) => i.capsule_id === capsule.id).length;
  const eligible = arr(db.capsule_eligible_members).filter((e) => e.capsule_id === capsule.id).length;
  const mine = arr(db.capsule_contributions).find((c) =>
    c.capsule_id === capsule.id && c.contributor_id === user?.id
  );
  const settings = settingsOf(db);
  return {
    id: capsule.id,
    title: capsule.title,
    description: capsule.description,
    type: capsule.type,
    category: capsule.category,
    cover_image_path: capsule.cover_image_path,
    creator_id: capsule.creator_id,
    creator_name: publicName(creator),
    batch_id: capsule.batch_id,
    batch_label: capsule.batch_label,
    event_id: capsule.event_id,
    event_title: event?.title || null,
    event_date: event?.event_date || null,
    status: capsule.status,
    visibility: capsule.visibility,
    opening_type: capsule.opening_type,
    scheduled_opening_at: capsule.scheduled_opening_at,
    milestone_name: capsule.milestone_name,
    milestone_confirmed_at: capsule.milestone_confirmed_at,
    contribution_deadline: capsule.contribution_deadline,
    contributions_enabled: capsule.contributions_enabled,
    max_images_per_contribution: capsule.max_images_per_contribution,
    allow_anonymous: capsule.allow_anonymous,
    share_after_opening: capsule.share_after_opening,
    featured: !!capsule.featured,
    published_at: capsule.published_at,
    sealed_at: capsule.sealed_at,
    opened_at: capsule.opened_at,
    archived_at: capsule.archived_at,
    cancelled_at: capsule.cancelled_at,
    created_at: capsule.created_at,
    updated_at: capsule.updated_at,
    contribution_count: contributionCount,
    image_count: images,
    eligible_count: eligible,
    my_contribution_status: mine?.status || null,
    is_owner: capsule.creator_id === user?.id,
    is_member: capsule.creator_id === user?.id || isMember(db, capsule.id, user),
    can_read_contents: canReadContents(db, capsule, user),
    can_contribute: canContribute(db, capsule, user),
    can_manage: hasPermission(db, user, "manage_capsules", capsule),
    server_now: nowIso(),
    settings: {
      max_images_per_contribution: settings.max_images_per_contribution,
      max_image_bytes: settings.max_image_bytes,
      allowed_image_types: settings.allowed_image_types,
    },
  };
}

function participationSummary(db, capsule) {
  if (capsule.type === "personal") return null;
  const eligible = arr(db.capsule_eligible_members).filter((e) => e.capsule_id === capsule.id);
  let contributed = 0;
  let draft = 0;
  let withdrawn = 0;
  let notStarted = 0;
  let images = 0;
  for (const row of eligible) {
    const c = row.profile_id ? arr(db.capsule_contributions).find((x) =>
      x.capsule_id === capsule.id && x.contributor_id === row.profile_id
    ) : null;
    if (c?.status === "submitted") contributed += 1;
    else if (c?.status === "draft") draft += 1;
    else if (["withdrawn", "hidden", "removed"].includes(c?.status)) withdrawn += 1;
    else notStarted += 1;
    if (c) images += arr(db.capsule_images).filter((i) => i.contribution_id === c.id).length;
  }
  const memories = arr(db.capsule_contributions).filter((c) =>
    c.capsule_id === capsule.id && c.status === "submitted"
  ).length;
  return {
    eligible: eligible.length,
    contributed,
    not_contributed: Math.max(0, eligible.length - contributed),
    not_started: notStarted,
    draft,
    withdrawn,
    percent: eligible.length ? Math.round((contributed / eligible.length) * 1000) / 10 : 0,
    submitted_memories: memories,
    images,
  };
}

function memberRows(db, capsule, user) {
  if (capsule.creator_id !== user.id && !hasPermission(db, user, "manage_participants", capsule)) return [];
  return arr(db.capsule_members)
    .filter((m) => m.capsule_id === capsule.id && m.invitation_status !== "removed")
    .map((m) => {
      const p = userById(db, m.member_id);
      return {
        member_id: m.member_id,
        display_name: publicName(p),
        role: m.role,
        invitation_status: m.invitation_status,
        joined_at: m.joined_at,
      };
    })
    .sort((a, b) => a.role.localeCompare(b.role) || a.display_name.localeCompare(b.display_name));
}

/* -------------------------------------------------------------------------
   Member RPCs
   ------------------------------------------------------------------------- */

function rpcSettings(db, user) {
  if (!approved(user)) return fail(403, "Akun belum disetujui.");
  return ok({ ...settingsOf(db), feature_enabled: featureEnabled(db, user) });
}

function rpcList(db, user, body) {
  if (!approved(user)) return fail(403, "Akun belum disetujui.");
  if (!featureEnabled(db, user)) return fail(403, "Time Capsule sedang dinonaktifkan.");
  processLifecycle(db);
  const scope = lower(body.p_scope || "all");
  const rows = [];
  for (const capsule of arr(db.capsules)) {
    if (capsule.status === "cancelled" && capsule.creator_id !== user.id) continue;
    if (!canViewMetadata(db, capsule, user)) continue;
    const s = summary(db, capsule, user);
    if (scope === "mine") {
      const mine = capsule.creator_id === user.id || isMember(db, capsule.id, user)
        || arr(db.capsule_eligible_members).some((e) => e.capsule_id === capsule.id && e.profile_id === user.id);
      if (!mine) continue;
    } else if (scope === "batch") {
      if (capsule.type !== "batch") continue;
    } else if (scope === "contributed") {
      if (!capsule.my_contribution_status) continue;
    } else if (scope === "opened") {
      if (!["opened", "archived"].includes(capsule.status)) continue;
    }
    rows.push(s);
  }
  rows.sort((a, b) => Number(b.featured) - Number(a.featured) || str(b.created_at).localeCompare(str(a.created_at)));
  const unread = arr(db.capsule_notifications).filter((n) => n.user_id === user.id && !n.read_at).length;
  return ok({
    capsules: rows,
    settings: { ...settingsOf(db), feature_enabled: featureEnabled(db, user) },
    unread_notifications: unread,
    server_now: nowIso(),
  });
}

function rpcGet(db, user, body) {
  if (!approved(user)) return fail(403, "Akun belum disetujui.");
  if (!featureEnabled(db, user)) return fail(403, "Time Capsule sedang dinonaktifkan.");
  processLifecycle(db);
  const capsule = capsuleById(db, body.p_id);
  if (!capsule || !canViewMetadata(db, capsule, user)) {
    return fail(403, "Capsule tidak ditemukan atau kamu tidak punya akses.");
  }
  return ok({
    ...summary(db, capsule, user),
    my_contribution: myContribution(db, capsule, user),
    members: memberRows(db, capsule, user),
    participation: participationSummary(db, capsule),
    timeline: timeline(db, capsule),
    can_seal: (capsule.creator_id === user.id || hasPermission(db, user, "manage_openings", capsule))
      && ["draft", "accepting"].includes(capsule.status),
    can_publish: capsule.creator_id === user.id && capsule.status === "draft",
    can_edit: capsule.creator_id === user.id && capsule.status === "draft",
    can_withdraw: ["draft", "accepting"].includes(capsule.status),
    exception_active: exceptionActive(db, capsule.id, user),
    server_now: nowIso(),
  });
}

function rpcContents(db, user, body) {
  if (!approved(user)) return fail(403, "Akun belum disetujui.");
  if (!featureEnabled(db, user)) return fail(403, "Time Capsule sedang dinonaktifkan.");
  processLifecycle(db);
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (!canReadContents(db, capsule, user)) {
    return fail(403, "Capsule masih tersegel atau kamu tidak punya akses.");
  }
  const contributions = arr(db.capsule_contributions)
    .filter((c) => c.capsule_id === capsule.id && c.status === "submitted")
    .sort((a, b) => str(a.submitted_at).localeCompare(str(b.submitted_at)))
    .map((c) => {
      const contributor = userById(db, c.contributor_id);
      return {
        id: c.id,
        content: c.content,
        display_anonymously: c.display_anonymously,
        contributor_name: c.display_anonymously ? "Anonim" : publicName(contributor),
        submitted_at: c.submitted_at,
        images: capsuleImagesFor(db, capsule.id, c.id).map((i) => ({
          id: i.id,
          storage_path: i.storage_path,
          thumb_path: i.thumb_path,
          caption: i.caption,
          display_order: i.display_order,
          width: i.width,
          height: i.height,
          mime_type: i.mime_type,
        })),
      };
    });
  return ok({
    capsule_id: capsule.id,
    opened_at: capsule.opened_at,
    contributions,
    total_images: arr(db.capsule_images).filter((i) => i.capsule_id === capsule.id).length,
  });
}

function rpcSearchMembers(db, user, body) {
  if (!approved(user)) return fail(403, "Akun belum disetujui.");
  const query = lower(body.p_query || "");
  return ok(arr(db.users)
    .filter((u) => approved(u) && (query === "" || lower(u.display_name).includes(query) || lower(u.email).includes(query)))
    .slice(0, 40)
    .map((u) => ({
      id: u.id,
      display_name: publicName(u),
      role: u.role,
      cohort_id: u.cohort_id || null,
    }))
    .sort((a, b) => a.display_name.localeCompare(b.display_name)));
}

function normalizeEligiblePayload(db, capsule, profile) {
  return {
    id: uid(),
    capsule_id: capsule.id,
    profile_id: profile?.id || null,
    member_ref: profile?.angkatan_member_id || null,
    display_name: publicName(profile),
    roadster_number: null,
    division_name: null,
    photo_path: null,
    source: capsule.type === "batch" ? "batch" : capsule.type === "event" ? "event" : "invited",
    created_at: nowIso(),
  };
}

function ensureEligibleForProfile(db, capsule, user) {
  if (!user || capsule.type === "personal") return;
  const existing = arr(db.capsule_eligible_members).find((e) =>
    e.capsule_id === capsule.id && e.profile_id === user.id
  );
  if (existing) return;
  if (capsule.type === "batch" && user.cohort_id !== capsule.batch_id) return;
  const roster = user.angkatan_member_id ? rosterEntry(user.angkatan_member_id) : null;
  db.capsule_eligible_members.push(roster ? {
    id: uid(), capsule_id: capsule.id, profile_id: user.id,
    member_ref: roster.member_ref, display_name: roster.display_name,
    roadster_number: roster.roadster_number, division_name: roster.division_name,
    photo_path: roster.photo_path, source: "batch", created_at: nowIso(),
  } : normalizeEligiblePayload(db, capsule, user));
}

function rpcCreate(db, user, body) {
  if (!approved(user)) return fail(403, "Akun belum disetujui.");
  if (!featureEnabled(db, user)) return fail(403, "Time Capsule sedang dinonaktifkan.");
  const settings = settingsOf(db);
  if (settings.creation_enabled === false && !hasPermission(db, user, "manage_capsules", null)) {
    return fail(403, "Pembuatan capsule sedang dinonaktifkan.");
  }
  const payload = body.p_payload || {};
  const type = str(payload.type || "personal");
  const title = str(payload.title).trim();
  if (!title || title.length > 140) return fail(400, "Judul capsule harus 1-140 karakter.");
  if (!["personal", "batch", "collaborative", "event"].includes(type)) return fail(400, "Jenis capsule tidak valid.");
  let batchId = str(payload.batch_id).trim() || null;
  let batchLabel = str(payload.batch_label).trim() || null;
  const eventId = str(payload.event_id).trim() || null;
  let visibility = str(payload.visibility || "").trim();
  if (type === "personal") {
    batchId = null; batchLabel = null;
    visibility = visibility || "private";
    if (visibility === "private" && payload.share_after_opening) visibility = "members";
  } else if (type === "batch") {
    if (!batchId) return fail(400, "Batch wajib dipilih.");
    if (user.cohort_id !== batchId && !hasPermission(db, user, "manage_batch_capsules", null)) {
      return fail(403, "Kamu hanya dapat membuat capsule untuk batch yang terhubung dengan akunmu.");
    }
    const scopes = scopesFor(db, user);
    if (scopes.length && !scopes.includes(batchId)) return fail(403, "Batch ini berada di luar scope admin kamu.");
    batchLabel ||= batchId === BATCH_ID ? BATCH_LABEL : batchId;
    visibility = visibility || "batch";
  } else if (type === "event") {
    const event = arr(db.agenda_events).find((e) => e.id === eventId);
    if (!event) return fail(400, "Event tidak ditemukan.");
    batchId = null; batchLabel = null;
    visibility = visibility || "invited";
  } else {
    batchId = null; batchLabel = null;
    visibility = visibility || "invited";
  }
  if (!["private", "invited", "batch", "members"].includes(visibility)) return fail(400, "Visibilitas tidak valid.");

  const openingType = ["scheduled", "milestone", "manual"].includes(payload.opening_type)
    ? payload.opening_type : (settings.default_opening_policy || "scheduled");
  const scheduled = payload.scheduled_opening_at ? new Date(payload.scheduled_opening_at).toISOString() : null;
  const milestone = str(payload.milestone_name).trim() || null;
  if (openingType === "scheduled" && !scheduled) return fail(400, "Tanggal pembukaan wajib diisi.");
  if (openingType === "milestone" && !milestone) return fail(400, "Nama milestone wajib diisi.");
  const deadline = payload.contribution_deadline ? new Date(payload.contribution_deadline).toISOString() : null;

  const capsule = {
    id: uid(),
    title,
    description: str(payload.description).slice(0, 8000),
    type,
    category: str(payload.category || "Kenangan").slice(0, 60) || "Kenangan",
    cover_image_path: str(payload.cover_image_path).trim() || null,
    creator_id: user.id,
    batch_id: batchId,
    batch_label: batchLabel,
    event_id: eventId,
    status: "draft",
    visibility,
    opening_type: openingType,
    scheduled_opening_at: openingType === "scheduled" ? scheduled : null,
    milestone_name: openingType === "milestone" ? milestone : null,
    milestone_confirmed_at: null,
    milestone_confirmed_by: null,
    contribution_deadline: deadline,
    contributions_enabled: payload.contributions_enabled !== false,
    max_images_per_contribution: clamp(payload.max_images_per_contribution, 1, 30, settings.max_images_per_contribution),
    allow_anonymous: payload.allow_anonymous !== false,
    share_after_opening: !!payload.share_after_opening,
    featured: false,
    published_at: null,
    sealed_at: null,
    opened_at: null,
    opened_by: null,
    opening_reason: null,
    archived_at: null,
    cancelled_at: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  db.capsules.push(capsule);
  db.capsule_members.push({
    id: uid(), capsule_id: capsule.id, member_id: user.id,
    role: "owner", invitation_status: "accepted", joined_at: nowIso(), created_at: nowIso(),
  });

  if (type === "batch") {
    const roster = arr(payload.roster).length ? payload.roster : rosterForBatch(batchId);
    for (const item of roster.slice(0, 500)) {
      const memberRef = str(item.member_ref || item.id).trim() || null;
      const linked = arr(db.users).find((u) =>
        u.cohort_id === batchId && memberRef && u.angkatan_member_id === memberRef
      );
      db.capsule_eligible_members.push({
        id: uid(), capsule_id: capsule.id, profile_id: linked?.id || null,
        member_ref: memberRef,
        display_name: str(item.display_name || item.name || "Anggota").slice(0, 160) || "Anggota",
        roadster_number: str(item.roadster_number || item.idJetro || "") || null,
        division_name: str(item.division_name || "") || null,
        photo_path: str(item.photo_path || item.thumbPath || "") || null,
        source: "batch", created_at: nowIso(),
      });
    }
  }

  if (["collaborative", "event"].includes(type)) {
    for (const memberId of arr(payload.member_ids)) {
      const member = userById(db, memberId);
      if (!approved(member) || member.id === user.id) continue;
      if (!db.capsule_members.some((m) => m.capsule_id === capsule.id && m.member_id === member.id)) {
        db.capsule_members.push({
          id: uid(), capsule_id: capsule.id, member_id: member.id,
          role: "contributor", invitation_status: "invited", created_at: nowIso(),
        });
        db.capsule_eligible_members.push(normalizeEligiblePayload(db, capsule, member));
        notify(db, member.id, capsule.id, "invitation", "Undangan Time Capsule",
          `Kamu diundang untuk menyimpan kenangan di "${capsule.title}".`,
          `invite:${capsule.id}:${member.id}`);
      }
    }
  }
  if (type === "event" && eventId) {
    for (const attendance of arr(db.event_attendance).filter((a) => a.event_id === eventId && a.response === "attending")) {
      const member = userById(db, attendance.member_id);
      if (!approved(member)) continue;
      if (!db.capsule_eligible_members.some((e) => e.capsule_id === capsule.id && e.profile_id === member.id)) {
        db.capsule_eligible_members.push({
          ...normalizeEligiblePayload(db, capsule, member), source: "event",
        });
      }
      if (!db.capsule_members.some((m) => m.capsule_id === capsule.id && m.member_id === member.id)) {
        db.capsule_members.push({
          id: uid(), capsule_id: capsule.id, member_id: member.id,
          role: "contributor", invitation_status: "accepted",
          joined_at: nowIso(), created_at: nowIso(),
        });
      }
    }
  }
  if (type !== "personal") ensureEligibleForProfile(db, capsule, user);

  audit(db, capsule.id, "capsule_create", "Capsule dibuat", user, null, {
    title: capsule.title, type: capsule.type, status: "draft",
  });
  return ok(summary(db, capsule, user));
}

function rpcUpdate(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (capsule.creator_id !== user.id && !hasPermission(db, user, "manage_capsules", capsule)) {
    return fail(403, "Hanya pemilik capsule yang dapat mengubahnya.");
  }
  if (!["draft", "accepting"].includes(capsule.status)) return fail(400, "Capsule sudah disegel.");
  if (capsule.status === "accepting" && capsule.creator_id === user.id) {
    return fail(400, "Setelah kontribusi dibuka, hanya pengaturan terbatas yang dapat diubah.");
  }
  const payload = body.p_payload || {};
  const old = { ...capsule };
  if (payload.title !== undefined) capsule.title = str(payload.title).trim().slice(0, 140) || capsule.title;
  if (payload.description !== undefined) capsule.description = str(payload.description).slice(0, 8000);
  if (payload.category !== undefined) capsule.category = str(payload.category).slice(0, 60) || capsule.category;
  if (payload.cover_image_path !== undefined) capsule.cover_image_path = str(payload.cover_image_path).trim() || null;
  if (payload.contribution_deadline !== undefined) capsule.contribution_deadline = payload.contribution_deadline ? new Date(payload.contribution_deadline).toISOString() : null;
  if (payload.contributions_enabled !== undefined) capsule.contributions_enabled = !!payload.contributions_enabled;
  if (payload.scheduled_opening_at !== undefined) capsule.scheduled_opening_at = payload.scheduled_opening_at ? new Date(payload.scheduled_opening_at).toISOString() : null;
  if (payload.milestone_name !== undefined) capsule.milestone_name = str(payload.milestone_name).trim() || null;
  if (payload.visibility !== undefined && ["private", "invited", "batch", "members"].includes(payload.visibility)) capsule.visibility = payload.visibility;
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "capsule_update", "Pemilik memperbarui draft capsule", user,
    { title: old.title, description: old.description, category: old.category },
    { title: capsule.title, description: capsule.description, category: capsule.category });
  return ok(summary(db, capsule, user));
}

function rpcPublish(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (capsule.creator_id !== user.id && !hasPermission(db, user, "manage_capsules", capsule)) {
    return fail(403, "Hanya pemilik capsule yang dapat mempublikasikannya.");
  }
  if (capsule.status !== "draft") return fail(400, "Capsule ini bukan draft.");
  if (capsule.contribution_deadline && new Date(capsule.contribution_deadline).getTime() <= Date.now()) {
    return fail(400, "Batas kontribusi harus di masa depan.");
  }
  const status = body.p_seal || !capsule.contributions_enabled ? "sealed" : "accepting";
  capsule.status = status;
  capsule.published_at = nowIso();
  capsule.sealed_at = status === "sealed" ? nowIso() : null;
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "capsule_publish", status === "sealed" ? "Pemilik menyegel capsule" : "Pemilik membuka kontribusi", user,
    { status: "draft" }, { status });
  if (status === "accepting") {
    for (const userId of participantIds(db, capsule.id)) {
      notify(db, userId, capsule.id, "contributions_open", "Capsule menerima kenangan",
        `"${capsule.title}" sekarang menerima kontribusi.`, `open:${capsule.id}:${userId}`);
    }
  }
  if (capsule.scheduled_opening_at) {
    for (const userId of participantIds(db, capsule.id)) {
      notify(db, userId, capsule.id, "opening_scheduled", "Jadwal pembukaan ditetapkan",
        `"${capsule.title}" dijadwalkan dibuka pada ${new Date(capsule.scheduled_opening_at).toLocaleString("id-ID")}.`,
        `opening-scheduled:${capsule.id}:${userId}:${capsule.scheduled_opening_at}`);
    }
  }
  return rpcGet(db, user, { p_id: capsule.id });
}

function rpcSeal(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (capsule.creator_id !== user.id
      && !hasPermission(db, user, "manage_openings", capsule)
      && !hasPermission(db, user, "manage_capsules", capsule)) {
    return fail(403, "Kamu tidak berwenang menyegel capsule ini.");
  }
  if (!["draft", "accepting"].includes(capsule.status)) return fail(400, "Capsule sudah disegel.");
  const previous = capsule.status;
  capsule.status = "sealed";
  capsule.sealed_at ||= nowIso();
  capsule.contributions_enabled = false;
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "capsule_seal", "Capsule disegel; kontribusi ditutup", user,
    { status: previous }, { status: "sealed" });
  for (const userId of participantIds(db, capsule.id)) {
    notify(db, userId, capsule.id, "capsule_sealed", "Capsule telah disegel",
      `Kenangan "${capsule.title}" tersimpan sampai waktu pembukaan.`,
      `sealed:${capsule.id}:${userId}`);
  }
  return rpcGet(db, user, { p_id: capsule.id });
}

function rpcSetParticipants(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (!["collaborative", "event"].includes(capsule.type)) return fail(400, "Peserta hanya untuk collaborative/event capsule.");
  if (capsule.creator_id !== user.id && !hasPermission(db, user, "manage_participants", capsule)) {
    return fail(403, "Kamu tidak berwenang mengatur peserta.");
  }
  if (!["draft", "accepting"].includes(capsule.status)) return fail(400, "Capsule sudah disegel.");
  const keep = new Set();
  for (const memberId of arr(body.p_member_ids)) {
    const member = userById(db, memberId);
    if (!approved(member)) continue;
    keep.add(member.id);
    let row = db.capsule_members.find((m) => m.capsule_id === capsule.id && m.member_id === member.id);
    if (!row) {
      row = { id: uid(), capsule_id: capsule.id, member_id: member.id, role: "contributor", invitation_status: "invited", created_at: nowIso() };
      db.capsule_members.push(row);
    }
    if (row.invitation_status === "removed") row.invitation_status = "invited";
    if (!arr(db.capsule_eligible_members).some((e) => e.capsule_id === capsule.id && e.profile_id === member.id)) {
      db.capsule_eligible_members.push(normalizeEligiblePayload(db, capsule, member));
    }
    notify(db, member.id, capsule.id, "invitation", "Undangan Time Capsule",
      `Kamu diundang untuk menyimpan kenangan di "${capsule.title}".`,
      `invite:${capsule.id}:${member.id}`);
  }
  keep.add(capsule.creator_id);
  for (const row of arr(db.capsule_members)) {
    if (row.capsule_id === capsule.id && row.role !== "owner" && !keep.has(row.member_id)) {
      row.invitation_status = "removed";
    }
  }
  db.capsule_eligible_members = arr(db.capsule_eligible_members).filter((row) =>
    !(row.capsule_id === capsule.id && row.profile_id && row.profile_id !== user.id && !keep.has(row.profile_id))
  );
  audit(db, capsule.id, "participants_update", "Pemilik mengatur peserta capsule", user, null,
    { member_ids: [...keep] });
  return rpcGet(db, user, { p_id: capsule.id });
}

function rpcAcceptInvitation(db, user, body) {
  const row = arr(db.capsule_members).find((m) =>
    m.capsule_id === body.p_id && m.member_id === user.id && m.role !== "owner"
  );
  if (!row) return fail(404, "Undangan tidak ditemukan.");
  row.invitation_status = body.p_accept === false ? "declined" : "accepted";
  if (body.p_accept !== false) row.joined_at ||= nowIso();
  audit(db, row.capsule_id, body.p_accept === false ? "invitation_decline" : "invitation_accept",
    body.p_accept === false ? "Undangan ditolak" : "Undangan diterima", user);
  return rpcGet(db, user, { p_id: row.capsule_id });
}

function rpcContribute(db, user, body) {
  processLifecycle(db);
  const capsule = capsuleById(db, body.p_capsule_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (!canContribute(db, capsule, user)) return fail(403, "Capsule ini tidak sedang menerima kontribusi.");
  if (settingsOf(db).contributions_enabled === false) return fail(403, "Kontribusi sedang dinonaktifkan admin.");
  const content = str(body.p_content).slice(0, 12000);
  let contribution = arr(db.capsule_contributions).find((c) =>
    c.capsule_id === capsule.id && c.contributor_id === user.id
  );
  const imageCount = contribution ? arr(db.capsule_images).filter((i) => i.contribution_id === contribution.id).length : 0;
  const submit = body.p_submit !== false;
  if (submit && !content.trim() && imageCount === 0) {
    return fail(400, "Tulis kenangan atau tambahkan minimal satu foto sebelum menyimpan.");
  }
  if (!contribution) {
    contribution = {
      id: uid(), capsule_id: capsule.id, contributor_id: user.id,
      content, display_anonymously: !!body.p_display_anonymously, status: submit ? "submitted" : "draft",
      moderated_previous_status: null,
      submitted_at: submit ? nowIso() : null, withdrawn_at: null,
      moderated_at: null, moderated_by: null,
      created_at: nowIso(), updated_at: nowIso(),
    };
    db.capsule_contributions.push(contribution);
  } else {
    contribution.content = content;
    contribution.display_anonymously = !!body.p_display_anonymously;
    contribution.status = submit ? "submitted" : "draft";
    contribution.submitted_at = submit ? (contribution.submitted_at || nowIso()) : contribution.submitted_at;
    contribution.withdrawn_at = null;
    contribution.moderated_previous_status = null;
    contribution.moderated_at = null;
    contribution.moderated_by = null;
    contribution.updated_at = nowIso();
  }
  ensureEligibleForProfile(db, capsule, user);
  return ok(myContribution(db, capsule, user));
}

function rpcWithdraw(db, user, body) {
  const capsule = capsuleById(db, body.p_capsule_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (!["draft", "accepting"].includes(capsule.status)) return fail(400, "Kontribusi tidak dapat ditarik setelah capsule disegel.");
  const contribution = arr(db.capsule_contributions).find((c) =>
    c.capsule_id === capsule.id && c.contributor_id === user.id
  );
  if (!contribution) return fail(404, "Kontribusi tidak ditemukan.");
  db.capsule_images = arr(db.capsule_images).filter((i) => i.contribution_id !== contribution.id);
  contribution.content = "";
  contribution.status = "withdrawn";
  contribution.withdrawn_at = nowIso();
  contribution.updated_at = nowIso();
  audit(db, capsule.id, "contribution_withdraw", "Kontributor menghapus kontribusinya sebelum sealing", user);
  return ok(myContribution(db, capsule, user));
}

function rpcRegisterImage(db, user, body) {
  const contribution = arr(db.capsule_contributions).find((c) =>
    c.id === body.p_contribution_id && c.contributor_id === user.id
  );
  if (!contribution) return fail(403, "Kontribusi tidak ditemukan.");
  const capsule = capsuleById(db, contribution.capsule_id);
  if (!canContribute(db, capsule, user)) return fail(403, "Capsule sudah tidak menerima kontribusi.");
  const settings = settingsOf(db);
  const maxBytes = Math.max(1024, Math.min(10485760, Number(settings.max_image_bytes) || DEFAULT_SETTINGS.max_image_bytes));
  const mime = str(body.p_mime_type);
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) return fail(400, "Format foto harus JPEG, PNG, atau WebP.");
  const allowedMimes = Array.isArray(settings.allowed_image_types) ? settings.allowed_image_types : ["image/jpeg", "image/png", "image/webp"];
  if (!allowedMimes.includes(mime)) return fail(400, "Format foto ini sedang tidak diizinkan admin.");
  const size = Number(body.p_file_size) || 0;
  if (size <= 0 || size > maxBytes) return fail(400, `Ukuran foto melebihi batas ${Math.round(maxBytes / 1048576 * 10) / 10} MB.`);
  const prefix = `${capsule.id}/${user.id}/${contribution.id}/`;
  if (!str(body.p_storage_path).startsWith(prefix) || str(body.p_storage_path).includes("..")) {
    return fail(400, "Path foto tidak valid.");
  }
  if (body.p_thumb_path && (!str(body.p_thumb_path).startsWith(prefix) || str(body.p_thumb_path).includes(".."))) {
    return fail(400, "Path thumbnail tidak valid.");
  }
  const count = arr(db.capsule_images).filter((i) => i.contribution_id === contribution.id).length;
  if (count >= capsule.max_images_per_contribution) {
    return fail(400, `Maksimal ${capsule.max_images_per_contribution} foto per kontribusi.`);
  }
  const image = {
    id: uid(), capsule_id: capsule.id, contribution_id: contribution.id,
    storage_path: str(body.p_storage_path), thumb_path: str(body.p_thumb_path) || null,
    original_filename: str(body.p_original_filename).slice(0, 240),
    mime_type: mime, file_size: size,
    width: body.p_width ? Number(body.p_width) : null,
    height: body.p_height ? Number(body.p_height) : null,
    caption: str(body.p_caption).slice(0, 500),
    display_order: Number(body.p_display_order) || count,
    created_at: nowIso(),
  };
  db.capsule_images.push(image);
  return ok(image);
}

function rpcUpdateImage(db, user, body) {
  const image = arr(db.capsule_images).find((i) => i.id === body.p_image_id);
  const contribution = image && arr(db.capsule_contributions).find((c) => c.id === image.contribution_id);
  if (!image || contribution?.contributor_id !== user.id) return fail(403, "Foto tidak ditemukan.");
  const capsule = capsuleById(db, image.capsule_id);
  if (!canContribute(db, capsule, user)) return fail(403, "Foto tidak dapat diubah setelah capsule disegel.");
  if (body.p_caption !== undefined && body.p_caption !== null) image.caption = str(body.p_caption).slice(0, 500);
  if (body.p_display_order !== undefined && body.p_display_order !== null) image.display_order = Number(body.p_display_order) || 0;
  return ok(image);
}

function rpcDeleteImage(db, user, body) {
  const image = arr(db.capsule_images).find((i) => i.id === body.p_image_id);
  const contribution = image && arr(db.capsule_contributions).find((c) => c.id === image.contribution_id);
  if (!image || contribution?.contributor_id !== user.id) return fail(403, "Foto tidak ditemukan.");
  const capsule = capsuleById(db, image.capsule_id);
  if (!canContribute(db, capsule, user)) return fail(403, "Foto tidak dapat dihapus setelah capsule disegel.");
  db.capsule_images = db.capsule_images.filter((i) => i.id !== image.id);
  return ok({ deleted: true, storage_path: image.storage_path, thumb_path: image.thumb_path });
}

function rpcReport(db, user, body) {
  const capsule = capsuleById(db, body.p_capsule_id);
  if (!capsule) return fail(403, "Capsule tidak ditemukan.");
  if (!canReadContents(db, capsule, user)) return fail(403, "Kamu tidak dapat melaporkan isi capsule yang belum terbuka.");
  const reason = str(body.p_reason).trim();
  if (reason.length < 3) return fail(400, "Alasan laporan minimal 3 karakter.");
  if (!arr(db.capsule_contributions).some((c) => c.id === body.p_contribution_id && c.capsule_id === capsule.id && c.status === "submitted")) {
    return fail(404, "Kontribusi tidak ditemukan.");
  }
  const report = {
    id: uid(), capsule_id: capsule.id, contribution_id: body.p_contribution_id,
    reporter_id: user.id, reason: reason.slice(0, 1200), status: "open",
    reviewed_by: null, reviewed_at: null, resolution: null, created_at: nowIso(),
  };
  db.capsule_reports.push(report);
  return ok(report);
}

function rpcNotifications(db, user) {
  const items = arr(db.capsule_notifications)
    .filter((n) => n.user_id === user.id)
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
    .slice(0, 60)
    .map((n) => {
      const capsule = n.capsule_id ? capsuleById(db, n.capsule_id) : null;
      return { ...n, capsule_title: capsule?.title || null, capsule_type: capsule?.type || null };
    });
  return ok({
    unread: items.filter((n) => !n.read_at).length,
    items,
  });
}

function rpcMarkNotifications(db, user, body) {
  const ids = Array.isArray(body.p_ids) ? body.p_ids : null;
  for (const n of arr(db.capsule_notifications)) {
    if (n.user_id === user.id && !n.read_at && (!ids || ids.includes(n.id))) n.read_at = nowIso();
  }
  return ok({ ok: true });
}

function rpcRequestException(db, user, body) {
  const capsule = capsuleById(db, body.p_capsule_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_capsules", capsule)) return fail(403, "Kamu tidak berwenang meminta akses khusus.");
  if (!hasPermission(db, user, "exceptional_access", capsule) && !isOwner(user)) {
    return fail(403, "Izin exceptional access belum diberikan.");
  }
  const reason = str(body.p_reason).trim();
  if (reason.length < 5) return fail(400, "Alasan permintaan minimal 5 karakter.");
  const request = {
    id: uid(), capsule_id: capsule.id, requested_by: user.id, reason: reason.slice(0, 1200),
    status: "pending", decided_by: null, decided_at: null, expires_at: null,
    decision_note: null, created_at: nowIso(),
  };
  db.capsule_access_requests.push(request);
  audit(db, capsule.id, "exception_request", reason, user, null, { status: "pending" },
    { target_type: "access_request", target_id: request.id });
  return ok(request);
}

/* -------------------------------------------------------------------------
   Admin RPCs
   ------------------------------------------------------------------------- */

function adminScope(db, user) {
  if (isOwner(user)) return null;
  if (user.role === "admin") {
    const scopes = scopesFor(db, user);
    return scopes.length ? scopes : null;
  }
  const rows = permissionRows(db, user).filter((r) => r.permission === "view_admin");
  if (!rows.length) return [];
  if (rows.some((r) => !r.batch_id)) return null;
  return [...new Set(rows.map((r) => r.batch_id))];
}

function inAdminScope(db, user, capsule) {
  const scope = adminScope(db, user);
  if (scope === null) return true;
  return scope.includes(capsule?.batch_id || "");
}

function adminPermissionMap(db, user, capsule = null) {
  const out = {};
  for (const p of PERMISSIONS) out[p] = hasPermission(db, user, p, capsule);
  return out;
}

function canUseAdmin(db, user) {
  return approved(user) && hasPermission(db, user, "view_admin", null);
}

function adminOverview(db, user) {
  if (!canUseAdmin(db, user)) return fail(403, "Akses admin Time Capsule ditolak.");
  const scope = adminScope(db, user);
  const capsules = arr(db.capsules).filter((c) => scope === null || scope.includes(c.batch_id || ""));
  const counts = {
    total: capsules.length,
    draft: 0, accepting: 0, sealed: 0, ready: 0, opened: 0, archived: 0, cancelled: 0,
  };
  for (const c of capsules) counts[c.status] = (counts[c.status] || 0) + 1;
  const capsuleIds = new Set(capsules.map((c) => c.id));
  const contributions = arr(db.capsule_contributions).filter((c) => capsuleIds.has(c.capsule_id) && c.status === "submitted").length;
  const images = arr(db.capsule_images).filter((i) => capsuleIds.has(i.capsule_id)).length;
  const openReports = arr(db.capsule_reports).filter((r) => capsuleIds.has(r.capsule_id) && r.status === "open").length;
  const recent = arr(db.capsule_audit_logs)
    .filter((a) => (a.capsule_id && capsuleIds.has(a.capsule_id)) || (!a.capsule_id && (isOwner(user) || scope === null)))
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
    .slice(0, 10)
    .map((a) => ({
      id: a.id, capsule_id: a.capsule_id, action: a.action,
      actor_name: a.actor_name || "System", reason: a.reason, created_at: a.created_at,
    }));
  const upcoming = capsules.filter((c) =>
    ["sealed", "ready"].includes(c.status) && c.opening_type === "scheduled" && c.scheduled_opening_at &&
    new Date(c.scheduled_opening_at).getTime() >= Date.now() &&
    new Date(c.scheduled_opening_at).getTime() <= Date.now() + 60 * DAY
  ).sort((a, b) => str(a.scheduled_opening_at).localeCompare(str(b.scheduled_opening_at)))
    .slice(0, 12).map((c) => summary(db, c, user));
  const attention = capsules.filter((c) => {
    if (["opened", "archived", "cancelled"].includes(c.status)) return false;
    if (c.status === "accepting" && c.contribution_deadline &&
        new Date(c.contribution_deadline).getTime() <= Date.now() + 3 * DAY) return true;
    if (c.status === "sealed" && c.opening_type === "milestone" && !c.milestone_confirmed_at) return true;
    if (c.status === "sealed" && c.opening_type === "manual") return true;
    if (c.status === "accepting" && !c.contributions_enabled) return true;
    return false;
  }).slice(0, 12).map((c) => {
    let reason = "Perlu perhatian";
    if (c.status === "accepting" && c.contribution_deadline &&
        new Date(c.contribution_deadline).getTime() <= Date.now() + 3 * DAY) reason = "Batas kontribusi mendekat";
    else if (c.status === "sealed" && c.opening_type === "milestone" && !c.milestone_confirmed_at) reason = "Milestone belum dikonfirmasi";
    else if (c.status === "sealed" && c.opening_type === "manual") reason = "Menunggu pembukaan manual";
    else reason = "Kontribusi ditutup tetapi capsule belum disegel";
    return { ...summary(db, c, user), attention_reason: reason };
  });
  return ok({
    counts, contributions, images, open_reports: openReports,
    recent_actions: recent, upcoming_openings: upcoming, attention,
    scopes: scope || [],
    permissions: adminPermissionMap(db, user),
    is_owner: isOwner(user),
    is_admin: isAdmin(user),
    server_now: nowIso(),
  });
}

function adminList(db, user, body) {
  if (!canUseAdmin(db, user)) return fail(403, "Akses admin Time Capsule ditolak.");
  const filters = body.p_filters || {};
  const scope = adminScope(db, user);
  const search = lower(filters.search);
  const status = lower(filters.status);
  const type = lower(filters.type);
  const batch = str(filters.batch_id).trim();
  const creator = lower(filters.creator);
  const from = filters.opening_from ? new Date(filters.opening_from).getTime() : null;
  const to = filters.opening_to ? new Date(filters.opening_to).getTime() : null;
  const limit = clamp(filters.limit, 1, 200, 50);
  const offset = Math.max(0, Number(filters.offset) || 0);
  const rows = [];
  for (const capsule of arr(db.capsules)) {
    if (scope !== null && !scope.includes(capsule.batch_id || "")) continue;
    const creatorUser = userById(db, capsule.creator_id);
    const event = capsule.event_id ? arr(db.agenda_events).find((e) => e.id === capsule.event_id) : null;
    const haystack = [capsule.title, capsule.description, capsule.category, publicName(creatorUser), capsule.batch_label, capsule.batch_id, event?.title].join(" ").toLowerCase();
    if (search && !haystack.includes(search)) continue;
    if (status && capsule.status !== status) continue;
    if (type && capsule.type !== type) continue;
    if (batch && (capsule.batch_id || "") !== batch) continue;
    if (creator && !lower(publicName(creatorUser)).includes(creator)) continue;
    if (from !== null && (!capsule.scheduled_opening_at || new Date(capsule.scheduled_opening_at).getTime() < from)) continue;
    if (to !== null && (!capsule.scheduled_opening_at || new Date(capsule.scheduled_opening_at).getTime() > to)) continue;
    rows.push({
      ...summary(db, capsule, user),
      creator_name: publicName(creatorUser),
      event_title: event?.title || null,
      scope_ok: hasPermission(db, user, "manage_capsules", capsule),
      exception_active: exceptionActive(db, capsule.id, user),
    });
  }
  rows.sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)));
  return ok({
    items: rows.slice(offset, offset + limit),
    total: rows.length, limit, offset,
    scopes: scope || [],
    permissions: adminPermissionMap(db, user),
    is_owner: isOwner(user),
    is_admin: isAdmin(user),
    server_now: nowIso(),
  });
}

function adminGet(db, user, body) {
  if (!canUseAdmin(db, user)) return fail(403, "Akses admin Time Capsule ditolak.");
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!inAdminScope(db, user, capsule) && !isOwner(user)) return fail(403, "Capsule berada di luar scope admin kamu.");
  const auditRows = arr(db.capsule_audit_logs)
    .filter((a) => a.capsule_id === capsule.id)
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
    .slice(0, 20)
    .map((a) => ({
      id: a.id, action: a.action, actor_name: a.actor_name || "System", actor_role: a.actor_role,
      reason: a.reason, previous_state: a.previous_state, new_state: a.new_state, created_at: a.created_at,
    }));
  const reports = arr(db.capsule_reports)
    .filter((r) => r.capsule_id === capsule.id && r.status === "open")
    .map((r) => ({
      id: r.id, status: r.status, reason: r.reason, created_at: r.created_at,
      reporter_name: publicName(userById(db, r.reporter_id)),
    }));
  return ok({
    ...summary(db, capsule, user),
    members: memberRows(db, capsule, user),
    recent_audit: auditRows,
    open_reports: reports,
    permissions: adminPermissionMap(db, user, capsule),
    scopes: adminScope(db, user) || [],
    server_now: nowIso(),
  });
}

function adminUpdate(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_capsules", capsule)) return fail(403, "Kamu tidak berwenang mengelola capsule ini.");
  if (["opened", "archived", "cancelled"].includes(capsule.status)) return fail(400, "Capsule yang sudah dibuka/diarsipkan tidak dapat diubah metadatanya.");
  const payload = body.p_payload || {};
  const old = { ...capsule };
  if (payload.title !== undefined) capsule.title = str(payload.title).trim().slice(0, 140) || capsule.title;
  if (payload.description !== undefined) capsule.description = str(payload.description).slice(0, 8000);
  if (payload.category !== undefined) capsule.category = str(payload.category).slice(0, 60) || capsule.category;
  if (payload.cover_image_path !== undefined) capsule.cover_image_path = str(payload.cover_image_path).trim() || null;
  if (payload.featured !== undefined) capsule.featured = !!payload.featured;
  if (payload.allow_anonymous !== undefined) capsule.allow_anonymous = !!payload.allow_anonymous;
  if (payload.share_after_opening !== undefined) capsule.share_after_opening = !!payload.share_after_opening;
  if (payload.visibility && ["private", "invited", "batch", "members"].includes(payload.visibility)) capsule.visibility = payload.visibility;
  if (payload.max_images_per_contribution !== undefined) capsule.max_images_per_contribution = clamp(payload.max_images_per_contribution, 1, 30, capsule.max_images_per_contribution);
  if (payload.contributions_enabled !== undefined) capsule.contributions_enabled = !!payload.contributions_enabled;
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "admin_capsule_update",
    str(body.p_reason).trim() || "Admin memperbarui metadata capsule", user, old, { ...capsule });
  return adminGet(db, user, { p_id: capsule.id });
}

function adminSetStatus(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_capsules", capsule)) return fail(403, "Kamu tidak berwenang mengelola capsule ini.");
  const status = lower(body.p_status);
  const reason = str(body.p_reason).trim();
  if (!["archived", "cancelled", "opened"].includes(status)) return fail(400, "Status tidak valid untuk aksi ini.");
  if (reason.length < 5) return fail(400, "Alasan perubahan status wajib diisi (minimal 5 karakter).");
  if (status === "archived" && capsule.status !== "opened") return fail(400, "Hanya capsule yang sudah dibuka yang dapat diarsipkan.");
  if (status === "opened" && capsule.status !== "archived") return fail(400, "Hanya capsule terarsip yang dapat dipulihkan.");
  if (status === "cancelled" && !["draft", "accepting", "sealed"].includes(capsule.status)) return fail(400, "Capsule ini tidak dapat dibatalkan pada status sekarang.");
  const previous = capsule.status;
  capsule.status = status;
  if (status === "archived") capsule.archived_at = nowIso();
  if (status === "cancelled") capsule.cancelled_at = nowIso();
  if (status === "opened" && !capsule.opened_at) capsule.opened_at = nowIso();
  if (status === "cancelled") capsule.opening_reason = reason;
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "admin_status_change", reason, user, { status: previous }, { status });
  if (status === "cancelled") {
    for (const userId of participantIds(db, capsule.id)) {
      notify(db, userId, capsule.id, "capsule_cancelled", "Capsule dibatalkan",
        `"${capsule.title}" dibatalkan oleh admin.`, `cancelled:${capsule.id}:${userId}`);
    }
  }
  return adminGet(db, user, { p_id: capsule.id });
}

function adminReschedule(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_openings", capsule)) return fail(403, "Kamu tidak berwenang mengubah jadwal pembukaan.");
  if (["opened", "archived", "cancelled"].includes(capsule.status)) return fail(400, "Capsule ini tidak dapat dijadwalkan ulang.");
  const type = lower(body.p_opening_type);
  if (!["scheduled", "milestone", "manual"].includes(type)) return fail(400, "Kondisi pembukaan tidak valid.");
  const scheduled = body.p_scheduled_opening_at ? new Date(body.p_scheduled_opening_at) : null;
  const milestone = str(body.p_milestone_name).trim() || null;
  const reason = str(body.p_reason).trim();
  if (type === "scheduled" && (!scheduled || scheduled.getTime() <= Date.now())) return fail(400, "Jadwal pembukaan harus di masa depan.");
  if (type === "milestone" && !milestone) return fail(400, "Nama milestone wajib diisi.");
  if (reason.length < 5) return fail(400, "Alasan perubahan jadwal wajib diisi.");
  const old = {
    opening_type: capsule.opening_type, scheduled_opening_at: capsule.scheduled_opening_at,
    milestone_name: capsule.milestone_name, status: capsule.status,
  };
  capsule.opening_type = type;
  capsule.scheduled_opening_at = type === "scheduled" ? scheduled.toISOString() : null;
  capsule.milestone_name = type === "milestone" ? milestone : null;
  capsule.milestone_confirmed_at = type === "milestone" ? capsule.milestone_confirmed_at : null;
  capsule.milestone_confirmed_by = type === "milestone" ? capsule.milestone_confirmed_by : null;
  if (capsule.status === "ready" && type !== "manual") capsule.status = "sealed";
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "admin_opening_reschedule", reason, user, old, {
    opening_type: type, scheduled_opening_at: capsule.scheduled_opening_at, milestone_name: milestone, status: capsule.status,
  });
  if (capsule.scheduled_opening_at) {
    for (const userId of participantIds(db, capsule.id)) {
      notify(db, userId, capsule.id, "opening_scheduled", "Jadwal pembukaan diperbarui",
        `"${capsule.title}" dijadwalkan ulang ke ${new Date(capsule.scheduled_opening_at).toLocaleString("id-ID")}.`,
        `opening-scheduled:${capsule.id}:${userId}:${capsule.scheduled_opening_at}`);
    }
  }
  return adminGet(db, user, { p_id: capsule.id });
}

function adminConfirmMilestone(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_openings", capsule)) return fail(403, "Kamu tidak berwenang mengonfirmasi milestone.");
  if (capsule.opening_type !== "milestone") return fail(400, "Capsule ini bukan capsule berbasis milestone.");
  if (!["sealed", "ready"].includes(capsule.status)) return fail(400, "Milestone hanya dapat dikonfirmasi setelah capsule disegel.");
  const reason = str(body.p_reason).trim();
  if (reason.length < 5) return fail(400, "Alasan konfirmasi wajib diisi.");
  const previous = capsule.status;
  capsule.milestone_confirmed_at = nowIso();
  capsule.milestone_confirmed_by = user.id;
  capsule.status = "ready";
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "admin_milestone_confirm", reason, user, { status: previous }, { status: "ready" });
  for (const userId of participantIds(db, capsule.id)) {
    notify(db, userId, capsule.id, "capsule_ready", "Capsule siap dibuka",
      `Milestone "${capsule.milestone_name || ""}" telah dikonfirmasi.`, `ready:${capsule.id}:${userId}`);
  }
  return adminGet(db, user, { p_id: capsule.id });
}

function adminOpen(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_openings", capsule)) return fail(403, "Kamu tidak berwenang membuka capsule ini.");
  if (!["sealed", "ready"].includes(capsule.status) || capsule.opened_at) return fail(400, "Capsule tidak dalam kondisi dapat dibuka.");
  const reason = str(body.p_reason).trim();
  if (reason.length < 5) return fail(400, "Alasan pembukaan wajib diisi.");
  if (capsule.opening_type === "milestone" && !capsule.milestone_confirmed_at) return fail(400, "Milestone belum dikonfirmasi.");
  if (capsule.opening_type === "scheduled"
      && (!capsule.scheduled_opening_at || new Date(capsule.scheduled_opening_at).getTime() > Date.now())
      && !body.p_force) {
    return fail(400, "Jadwal pembukaan belum tiba. Gunakan override eksplisit untuk membuka lebih awal.");
  }
  const previous = { status: capsule.status, opened_at: capsule.opened_at };
  capsule.status = "opened";
  capsule.opened_at = nowIso();
  capsule.opened_by = user.id;
  capsule.opening_reason = reason;
  capsule.updated_at = nowIso();
  audit(db, capsule.id, "admin_manual_open", reason, user, previous, { status: "opened", opened_at: capsule.opened_at }, { forced: !!body.p_force });
  for (const userId of participantIds(db, capsule.id)) {
    notify(db, userId, capsule.id, "capsule_opened", "Capsule telah dibuka",
      `"${capsule.title}" dibuka oleh admin.`, `opened:${capsule.id}:${userId}`);
  }
  return adminGet(db, user, { p_id: capsule.id });
}

function adminParticipation(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_participants", capsule) && !hasPermission(db, user, "manage_capsules", capsule)) {
    return fail(403, "Kamu tidak berwenang melihat partisipasi capsule ini.");
  }
  if (capsule.type === "personal") return fail(400, "Personal capsule tidak memiliki pelacakan partisipasi grup.");
  if (!inAdminScope(db, user, capsule) && !isOwner(user)) return fail(403, "Capsule berada di luar scope admin kamu.");
  const settings = settingsOf(db);
  const cooldown = clamp(settings.reminder_cooldown_hours, 1, 720, 24);
  const rows = [];
  let contributed = 0, draft = 0, withdrawn = 0, notStarted = 0, images = 0;
  for (const eligible of arr(db.capsule_eligible_members).filter((e) => e.capsule_id === capsule.id)) {
    const c = eligible.profile_id ? arr(db.capsule_contributions).find((x) =>
      x.capsule_id === capsule.id && x.contributor_id === eligible.profile_id
    ) : null;
    const status = c?.status === "submitted" ? "submitted"
      : c?.status === "draft" ? "draft"
      : ["withdrawn", "hidden", "removed"].includes(c?.status) ? "withdrawn"
      : "not_started";
    if (status === "submitted") contributed += 1;
    else if (status === "draft") draft += 1;
    else if (status === "withdrawn") withdrawn += 1;
    else notStarted += 1;
    const imageCount = c ? arr(db.capsule_images).filter((i) => i.contribution_id === c.id).length : 0;
    images += imageCount;
    const reminders = arr(db.capsule_reminders)
      .filter((r) => r.capsule_id === capsule.id && r.member_id === eligible.profile_id)
      .sort((a, b) => str(b.sent_at).localeCompare(str(a.sent_at)));
    const lastReminder = reminders[0]?.sent_at || null;
    rows.push({
      eligible_id: eligible.id,
      profile_id: eligible.profile_id,
      member_ref: eligible.member_ref,
      display_name: eligible.display_name,
      roadster_number: eligible.roadster_number,
      division_name: eligible.division_name,
      photo_path: eligible.photo_path,
      source: eligible.source,
      account_status: eligible.profile_id ? "linked" : "unlinked",
      status,
      raw_status: c?.status || null,
      submitted_at: status === "submitted" ? c.submitted_at : null,
      image_count: imageCount,
      contribution_id: c?.id || null,
      last_reminder_at: lastReminder,
      can_remind: !!eligible.profile_id && status !== "submitted" &&
        (!lastReminder || new Date(lastReminder).getTime() <= Date.now() - cooldown * HOUR),
    });
  }
  rows.sort((a, b) => a.display_name.localeCompare(b.display_name));
  const memories = arr(db.capsule_contributions).filter((c) => c.capsule_id === capsule.id && c.status === "submitted").length;
  return ok({
    capsule: {
      id: capsule.id, title: capsule.title, type: capsule.type, status: capsule.status,
      batch_id: capsule.batch_id, batch_label: capsule.batch_label,
    },
    totals: {
      eligible: rows.length,
      linked: rows.filter((r) => r.profile_id).length,
      contributed,
      not_contributed: Math.max(0, rows.length - contributed),
      not_started: notStarted,
      draft,
      withdrawn,
      percent: rows.length ? Math.round((contributed / rows.length) * 1000) / 10 : 0,
      submitted_memories: memories,
      images,
      reminder_cooldown_hours: cooldown,
    },
    members: rows,
    server_now: nowIso(),
  });
}

function adminSendReminders(db, user, body) {
  const capsule = capsuleById(db, body.p_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_participants", capsule)) return fail(403, "Kamu tidak berwenang mengirim pengingat.");
  if (capsule.status !== "accepting") return fail(400, "Pengingat hanya dapat dikirim saat kontribusi masih dibuka.");
  const selected = Array.isArray(body.p_member_ids) ? new Set(body.p_member_ids) : null;
  const cooldown = clamp(settingsOf(db).reminder_cooldown_hours, 1, 720, 24);
  let sent = 0, skipped = 0, noAccount = 0, submitted = 0;
  for (const eligible of arr(db.capsule_eligible_members).filter((e) => e.capsule_id === capsule.id)) {
    if (selected && !selected.has(eligible.profile_id)) continue;
    if (!eligible.profile_id) { noAccount += 1; continue; }
    const c = arr(db.capsule_contributions).find((x) => x.capsule_id === capsule.id && x.contributor_id === eligible.profile_id);
    if (c?.status === "submitted") { submitted += 1; continue; }
    const last = arr(db.capsule_reminders)
      .filter((r) => r.capsule_id === capsule.id && r.member_id === eligible.profile_id)
      .sort((a, b) => str(b.sent_at).localeCompare(str(a.sent_at)))[0];
    if (last && new Date(last.sent_at).getTime() > Date.now() - cooldown * HOUR) {
      skipped += 1;
      continue;
    }
    db.capsule_reminders.push({
      id: uid(), capsule_id: capsule.id, member_id: eligible.profile_id,
      sent_by: user.id, channel: "in_app", note: "Pengingat kontribusi Time Capsule",
      sent_at: nowIso(),
    });
    notify(db, eligible.profile_id, capsule.id, "contribution_reminder", "Pengingat kontribusi",
      `Luangkan waktu untuk menulis kenangan di "${capsule.title}".`,
      `reminder:${capsule.id}:${eligible.profile_id}:${new Date().toISOString().slice(0, 13)}`);
    sent += 1;
  }
  audit(db, capsule.id, "admin_send_reminders", "Admin mengirim pengingat kontribusi", user, null,
    { sent, skipped, no_account: noAccount, submitted }, { cooldown_hours: cooldown });
  return ok({ sent, skipped_cooldown: skipped, skipped_no_account: noAccount, skipped_submitted: submitted });
}

function canModerateAnywhere(db, user) {
  return hasPermission(db, user, "moderate_contributions", null)
    || permissionRows(db, user).some((r) => r.permission === "moderate_contributions");
}

function adminReports(db, user) {
  if (!canModerateAnywhere(db, user)) return fail(403, "Akses moderasi ditolak.");
  const scope = adminScope(db, user);
  const items = [];
  for (const report of arr(db.capsule_reports).filter((r) => r.status === "open")) {
    const capsule = capsuleById(db, report.capsule_id);
    if (!capsule || (scope !== null && !scope.includes(capsule.batch_id || ""))) continue;
    const contribution = arr(db.capsule_contributions).find((c) => c.id === report.contribution_id);
    const unlocked = capsule.type !== "personal" || exceptionActive(db, capsule.id, user);
    const reporter = userById(db, report.reporter_id);
    items.push({
      id: report.id,
      capsule_id: capsule.id,
      capsule_title: capsule.title,
      capsule_type: capsule.type,
      contribution_id: report.contribution_id,
      contribution_status: contribution?.status || null,
      contribution_content: unlocked ? contribution?.content ?? null : null,
      display_anonymously: contribution?.display_anonymously || false,
      private_locked: !unlocked,
      images: unlocked && contribution ? capsuleImagesFor(db, capsule.id, contribution.id) : [],
      reporter_name: publicName(reporter),
      reason: report.reason,
      status: report.status,
      created_at: report.created_at,
    });
  }
  return ok({ items, server_now: nowIso() });
}

function adminModerated(db, user) {
  if (!canModerateAnywhere(db, user)) return fail(403, "Akses moderasi ditolak.");
  const scope = adminScope(db, user);
  const items = [];
  for (const contribution of arr(db.capsule_contributions).filter((c) => ["hidden", "removed"].includes(c.status))) {
    const capsule = capsuleById(db, contribution.capsule_id);
    if (!capsule || (scope !== null && !scope.includes(capsule.batch_id || ""))) continue;
    const unlocked = capsule.type !== "personal" || exceptionActive(db, capsule.id, user);
    items.push({
      id: contribution.id,
      capsule_id: capsule.id,
      capsule_title: capsule.title,
      capsule_type: capsule.type,
      contribution_status: contribution.status,
      moderated_previous_status: contribution.moderated_previous_status,
      moderated_at: contribution.moderated_at,
      contributor_name: publicName(userById(db, contribution.contributor_id)),
      contribution_content: unlocked ? contribution.content : null,
      private_locked: !unlocked,
      images: unlocked ? capsuleImagesFor(db, capsule.id, contribution.id) : [],
    });
  }
  items.sort((a, b) => str(b.moderated_at).localeCompare(str(a.moderated_at)));
  return ok({ items, server_now: nowIso() });
}

function adminModerate(db, user, body) {
  const contribution = arr(db.capsule_contributions).find((c) => c.id === body.p_contribution_id);
  if (!contribution) return fail(404, "Kontribusi tidak ditemukan.");
  const capsule = capsuleById(db, contribution.capsule_id);
  if (!hasPermission(db, user, "moderate_contributions", capsule)) return fail(403, "Kamu tidak berwenang memoderasi kontribusi ini.");
  if (capsule.type === "personal" && !exceptionActive(db, capsule.id, user)) {
    return fail(403, "Personal capsule memerlukan exceptional access yang disetujui untuk moderasi.");
  }
  const action = lower(body.p_action);
  const reason = str(body.p_reason).trim();
  if (!["hide", "restore", "remove"].includes(action)) return fail(400, "Aksi moderasi tidak valid.");
  if (reason.length < 5) return fail(400, "Alasan moderasi wajib diisi.");
  const previous = contribution.status;
  const next = action === "hide" ? "hidden"
    : action === "remove" ? "removed"
    : ["draft", "submitted", "withdrawn"].includes(contribution.moderated_previous_status)
      ? contribution.moderated_previous_status : "submitted";
  contribution.status = next;
  contribution.moderated_previous_status = action === "restore" ? null : previous;
  contribution.moderated_at = action === "restore" ? null : nowIso();
  contribution.moderated_by = action === "restore" ? null : user.id;
  contribution.updated_at = nowIso();
  for (const report of arr(db.capsule_reports)) {
    if (report.contribution_id === contribution.id && report.status === "open") {
      report.status = action === "restore" ? "reviewed" : "actioned";
      report.reviewed_by = user.id;
      report.reviewed_at = nowIso();
      report.resolution = reason;
    }
  }
  audit(db, capsule.id, "admin_moderate_contribution", reason, user,
    { status: previous }, { status: next }, { action, target_type: "contribution", target_id: contribution.id });
  notify(db, contribution.contributor_id, capsule.id, "moderation", "Kontribusi ditinjau",
    `Kontribusi kamu di "${capsule.title}" telah ditinjau moderator.`,
    `moderation:${contribution.id}:${action}:${Date.now()}`);
  return ok({ ok: true, status: next });
}

function adminSettingsGet(db, user) {
  if (!hasPermission(db, user, "manage_settings", null)) return fail(403, "Akses pengaturan ditolak.");
  return ok({
    settings: settingsOf(db),
    app_flag: featureFlag(db),
    updated_at: db.time_capsule_settings?.updated_at || null,
  });
}

function adminSettingsUpdate(db, user, body) {
  if (!hasPermission(db, user, "manage_settings", null)) return fail(403, "Akses pengaturan ditolak.");
  const payload = body.p_settings || {};
  const reason = str(body.p_reason).trim();
  if (reason.length < 5) return fail(400, "Alasan perubahan pengaturan wajib diisi.");
  const settings = settingsOf(db);
  const allowed = [
    "creation_enabled", "contributions_enabled", "max_image_bytes", "max_images_per_contribution",
    "allowed_image_types", "default_contribution_deadline_days", "default_opening_policy",
    "notification_deadline_days", "reminder_cooldown_hours", "retention_days",
    "auto_archive_after_days", "notifications_enabled",
  ];
  const merged = { ...settings };
  for (const key of allowed) if (Object.prototype.hasOwnProperty.call(payload, key)) merged[key] = payload[key];
  if (![true, false].includes(merged.creation_enabled) || ![true, false].includes(merged.contributions_enabled) || ![true, false].includes(merged.notifications_enabled)) {
    return fail(400, "Pengaturan enabled harus boolean.");
  }
  merged.max_image_bytes = Number(merged.max_image_bytes);
  if (merged.max_image_bytes < 1024 || merged.max_image_bytes > 10485760) return fail(400, "Batas ukuran foto harus antara 1 KB dan 10 MB.");
  merged.max_images_per_contribution = Number(merged.max_images_per_contribution);
  if (merged.max_images_per_contribution < 1 || merged.max_images_per_contribution > 30) return fail(400, "Jumlah foto harus 1-30.");
  merged.default_contribution_deadline_days = Number(merged.default_contribution_deadline_days);
  if (merged.default_contribution_deadline_days < 1 || merged.default_contribution_deadline_days > 365) return fail(400, "Batas kontribusi default harus 1-365 hari.");
  merged.notification_deadline_days = Number(merged.notification_deadline_days);
  if (merged.notification_deadline_days < 1 || merged.notification_deadline_days > 30) return fail(400, "Notifikasi batas kontribusi harus 1-30 hari.");
  merged.reminder_cooldown_hours = Number(merged.reminder_cooldown_hours);
  if (merged.reminder_cooldown_hours < 1 || merged.reminder_cooldown_hours > 720) return fail(400, "Cooldown pengingat harus 1-720 jam.");
  merged.retention_days = Number(merged.retention_days) || 0;
  merged.auto_archive_after_days = Number(merged.auto_archive_after_days) || 0;
  if (merged.retention_days < 0 || merged.retention_days > 3650 || merged.auto_archive_after_days < 0 || merged.auto_archive_after_days > 3650) {
    return fail(400, "Kebijakan retensi/arsip harus 0-3650 hari.");
  }
  if (!["scheduled", "milestone", "manual"].includes(merged.default_opening_policy)) return fail(400, "Kebijakan pembukaan default tidak valid.");
  if (!Array.isArray(merged.allowed_image_types) || !merged.allowed_image_types.length ||
      merged.allowed_image_types.some((t) => !["image/jpeg", "image/png", "image/webp"].includes(t))) {
    return fail(400, "Format foto tidak valid.");
  }
  const old = { ...settings };
  db.time_capsule_settings.settings = merged;
  db.time_capsule_settings.updated_at = nowIso();
  db.time_capsule_settings.updated_by = user.id;
  if (Object.prototype.hasOwnProperty.call(payload, "feature_enabled")) {
    if (![true, false].includes(payload.feature_enabled)) return fail(400, "feature_enabled harus boolean.");
    db.flags ||= {};
    db.flags.time_capsule = { ...featureFlag(db), enabled: payload.feature_enabled };
  }
  audit(db, null, "admin_settings_update", reason, user, old, merged,
    { feature_enabled: payload.feature_enabled });
  return adminSettingsGet(db, user);
}

function adminAuditLogs(db, user, body) {
  if (!hasPermission(db, user, "view_audit_logs", null)) return fail(403, "Akses audit log ditolak.");
  const scope = adminScope(db, user);
  const limit = clamp(body.p_limit, 1, 200, 50);
  const offset = Math.max(0, Number(body.p_offset) || 0);
  const rows = arr(db.capsule_audit_logs)
    .filter((a) => (a.capsule_id ? (scope === null || scope.includes(capsuleById(db, a.capsule_id)?.batch_id || "")) : (isOwner(user) || scope === null)))
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)));
  return ok({
    items: rows.slice(offset, offset + limit).map((a) => ({
      ...a,
      capsule_title: a.capsule_id ? capsuleById(db, a.capsule_id)?.title || null : null,
    })),
    total: rows.length, limit, offset,
  });
}

function adminPermissionsList(db, user) {
  if (!canUseAdmin(db, user)) return fail(403, "Akses admin Time Capsule ditolak.");
  const all = hasPermission(db, user, "manage_permissions", null);
  const grants = arr(db.capsule_admin_permissions)
    .filter((g) => all || g.profile_id === user.id)
    .map((g) => ({
      ...g,
      display_name: publicName(userById(db, g.profile_id)),
      role: userById(db, g.profile_id)?.role || "",
    }));
  const scopes = arr(db.capsule_admin_scopes)
    .filter((s) => all || s.profile_id === user.id)
    .map((s) => ({
      ...s,
      display_name: publicName(userById(db, s.profile_id)),
    }));
  return ok({
    grants, scopes, can_manage_permissions: all,
    available_permissions: PERMISSIONS,
  });
}

function adminSetPermission(db, user, body) {
  if (!hasPermission(db, user, "manage_permissions", null)) return fail(403, "Hanya owner yang dapat mengatur permission Time Capsule.");
  const permission = str(body.p_permission);
  if (!PERMISSIONS.includes(permission)) return fail(400, "Permission tidak valid.");
  const target = userById(db, body.p_profile_id);
  if (!approved(target)) return fail(404, "Anggota tidak ditemukan atau belum disetujui.");
  const batch = str(body.p_batch_id || "").trim();
  if (body.p_granted === false) {
    db.capsule_admin_permissions = arr(db.capsule_admin_permissions).filter((g) =>
      !(g.profile_id === target.id && g.permission === permission && (g.batch_id || "") === batch)
    );
  } else if (!db.capsule_admin_permissions.some((g) =>
    g.profile_id === target.id && g.permission === permission && (g.batch_id || "") === batch
  )) {
    db.capsule_admin_permissions.push({
      id: uid(), profile_id: target.id, permission, batch_id: batch,
      granted_by: user.id, created_at: nowIso(),
    });
  }
  audit(db, null, "admin_permission_change", "Owner mengubah permission Time Capsule", user, null,
    { permission, batch_id: batch, granted: body.p_granted !== false },
    { target_type: "member", target_id: target.id, target_name: publicName(target) });
  return adminPermissionsList(db, user);
}

function adminSetScope(db, user, body) {
  if (!hasPermission(db, user, "manage_permissions", null)) return fail(403, "Hanya owner yang dapat mengatur batch scope.");
  const target = userById(db, body.p_profile_id);
  if (!approved(target)) return fail(404, "Anggota tidak ditemukan atau belum disetujui.");
  const batches = arr(body.p_batch_ids).map((b) => str(b).trim()).filter(Boolean).slice(0, 20);
  const before = arr(db.capsule_admin_scopes).filter((s) => s.profile_id === target.id).map((s) => s.batch_id);
  db.capsule_admin_scopes = arr(db.capsule_admin_scopes).filter((s) => s.profile_id !== target.id);
  for (const batch of [...new Set(batches)]) {
    db.capsule_admin_scopes.push({
      id: uid(), profile_id: target.id, batch_id: batch,
      created_by: user.id, created_at: nowIso(),
    });
  }
  audit(db, null, "admin_scope_change", "Owner mengubah batch scope administrator", user,
    { batch_ids: before }, { batch_ids: batches },
    { target_type: "member", target_id: target.id, target_name: publicName(target) });
  return adminPermissionsList(db, user);
}

function adminAccessRequests(db, user) {
  if (!canUseAdmin(db, user)) return fail(403, "Akses admin Time Capsule ditolak.");
  const all = isOwner(user);
  const items = arr(db.capsule_access_requests)
    .filter((r) => all || r.requested_by === user.id)
    .sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
    .map((r) => {
      const capsule = capsuleById(db, r.capsule_id);
      return {
        ...r,
        capsule_title: capsule?.title || null,
        capsule_type: capsule?.type || null,
        requester_name: publicName(userById(db, r.requested_by)),
      };
    });
  return ok({ items, can_decide: all });
}

function adminDecideAccess(db, user, body) {
  if (!isOwner(user)) return fail(403, "Hanya owner yang dapat menyetujui exceptional access.");
  const request = arr(db.capsule_access_requests).find((r) => r.id === body.p_id);
  if (!request) return fail(404, "Permintaan tidak ditemukan.");
  if (request.status !== "pending") return fail(400, "Permintaan ini sudah diputuskan.");
  const note = str(body.p_note).trim();
  if (note.length < 5) return fail(400, "Catatan keputusan wajib diisi (minimal 5 karakter).");
  const hours = clamp(body.p_hours, 1, 168, 24);
  request.status = body.p_approve === false ? "rejected" : "approved";
  request.decided_by = user.id;
  request.decided_at = nowIso();
  request.expires_at = request.status === "approved" ? iso(Date.now() + hours * HOUR) : null;
  request.decision_note = note.slice(0, 1200);
  audit(db, request.capsule_id, request.status === "approved" ? "exception_approved" : "exception_rejected",
    request.decision_note, user,
    { status: "pending" }, { status: request.status, expires_at: request.expires_at });
  notify(db, request.requested_by, request.capsule_id,
    request.status === "approved" ? "exception_approved" : "exception_rejected",
    request.status === "approved" ? "Akses khusus disetujui" : "Akses khusus ditolak",
    request.status === "approved" ? `Akses terbatas diberikan selama ${hours} jam.` : "Permintaan akses khusus ditolak.",
    `exception:${request.id}:${request.status}`);
  return adminAccessRequests(db, user);
}

function adminAutolinkRoster(db, user, body) {
  const capsule = capsuleById(db, body.p_capsule_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_participants", capsule)) return fail(403, "Kamu tidak berwenang menautkan anggota.");
  if (capsule.type !== "batch") return fail(400, "Penautan otomatis hanya tersedia untuk batch capsule.");
  let linked = 0, skipped = 0;
  for (const eligible of arr(db.capsule_eligible_members).filter((e) => e.capsule_id === capsule.id && !e.profile_id)) {
    const normalize = (v) => lower(str(v).replace(/\s+/g, " "));
    const candidates = arr(db.users).filter((u) =>
      approved(u)
      && (!u.cohort_id || u.cohort_id === capsule.batch_id)
      && normalize(u.display_name) === normalize(eligible.display_name)
      && !arr(db.capsule_eligible_members).some((e) => e.capsule_id === capsule.id && e.profile_id === u.id)
    );
    if (candidates.length === 1) {
      const target = candidates[0];
      eligible.profile_id = target.id;
      target.cohort_id = capsule.batch_id;
      target.angkatan_member_id = eligible.member_ref || target.angkatan_member_id;
      let member = arr(db.capsule_members).find((m) => m.capsule_id === capsule.id && m.member_id === target.id);
      if (!member) {
        db.capsule_members.push({
          id: uid(), capsule_id: capsule.id, member_id: target.id,
          role: "contributor", invitation_status: "accepted",
          joined_at: nowIso(), created_at: nowIso(),
        });
      } else {
        member.invitation_status = "accepted";
        member.joined_at ||= nowIso();
      }
      linked += 1;
    } else {
      skipped += 1;
    }
  }
  audit(db, capsule.id, "admin_autolink_roster", "Admin menautkan akun ke roster berdasarkan nama unik", user, null,
    { linked, skipped }, { target_type: "capsule", target_id: capsule.id });
  return adminParticipation(db, user, { p_id: capsule.id });
}

function adminLinkMember(db, user, body) {
  const capsule = capsuleById(db, body.p_capsule_id);
  if (!capsule) return fail(404, "Capsule tidak ditemukan.");
  if (!hasPermission(db, user, "manage_participants", capsule)) return fail(403, "Kamu tidak berwenang menautkan anggota.");
  if (capsule.type !== "batch") return fail(400, "Penautan roster hanya tersedia untuk batch capsule.");
  const eligible = arr(db.capsule_eligible_members).find((e) => e.id === body.p_eligible_id && e.capsule_id === capsule.id);
  if (!eligible) return fail(404, "Roster tidak ditemukan.");
  const target = body.p_profile_id ? userById(db, body.p_profile_id) : null;
  if (body.p_profile_id && !approved(target)) return fail(404, "Akun anggota tidak ditemukan atau belum disetujui.");
  if (target && arr(db.capsule_eligible_members).some((e) =>
    e.capsule_id === capsule.id && e.profile_id === target.id && e.id !== eligible.id
  )) return fail(400, "Akun ini sudah tertaut ke roster lain di capsule yang sama.");
  const old = { profile_id: eligible.profile_id, member_ref: eligible.member_ref };
  eligible.profile_id = target?.id || null;
  if (target) {
    target.cohort_id = capsule.batch_id;
    target.angkatan_member_id = eligible.member_ref || target.angkatan_member_id;
    let member = arr(db.capsule_members).find((m) => m.capsule_id === capsule.id && m.member_id === target.id);
    if (!member) {
      db.capsule_members.push({
        id: uid(), capsule_id: capsule.id, member_id: target.id,
        role: "contributor", invitation_status: "accepted", joined_at: nowIso(), created_at: nowIso(),
      });
    } else {
      member.invitation_status = "accepted";
      member.joined_at ||= nowIso();
    }
    notify(db, target.id, capsule.id, "roster_linked", "Akun terhubung ke roster batch",
      `Akunmu kini terhubung dengan roster "${eligible.display_name}".`,
      `roster-linked:${capsule.id}:${target.id}`);
  }
  audit(db, capsule.id, "admin_link_member",
    str(body.p_reason).trim() || "Admin menautkan akun ke roster", user,
    old, { profile_id: target?.id || null, member_ref: eligible.member_ref },
    { target_type: "eligible_member", target_id: eligible.id });
  return adminParticipation(db, user, { p_id: capsule.id });
}

/* -------------------------------------------------------------------------
   Storage authorization (used by local_server storage handler)
   ------------------------------------------------------------------------- */

export function capsuleStorageCapsuleId(name) {
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\//i.exec(str(name));
  return match ? match[1] : null;
}

export function capsuleCanReadStoragePath(db, user, name) {
  ensureCapsuleState(db);
  const capsuleId = capsuleStorageCapsuleId(name);
  const capsule = capsuleId ? capsuleById(db, capsuleId) : null;
  if (!capsule) return false;
  if (isRemovedMember(db, capsule.id, user)) return false;
  const second = str(name).split("/")[1] || "";
  if (second === "cover") return canViewMetadata(db, capsule, user);
  const image = arr(db.capsule_images).find((i) => i.storage_path === name || i.thumb_path === name);
  if (!image) {
    return second === user?.id && canContribute(db, capsule, user);
  }
  const contribution = arr(db.capsule_contributions).find((c) => c.id === image.contribution_id);
  if (canReadContents(db, capsule, user)) return true;
  if (contribution?.contributor_id === user?.id) {
    return ["draft", "accepting"].includes(capsule.status);
  }
  if (capsule.type !== "personal" && hasPermission(db, user, "moderate_contributions", capsule)
      && arr(db.capsule_reports).some((r) => r.contribution_id === image.contribution_id && r.status === "open")) {
    return true;
  }
  return capsule.type === "personal" && !!capsule.opened_at
    && ["opened", "archived"].includes(capsule.status)
    && exceptionActive(db, capsule.id, user);
}

export function capsuleCanWriteStoragePath(db, user, name) {
  ensureCapsuleState(db);
  const capsuleId = capsuleStorageCapsuleId(name);
  const capsule = capsuleId ? capsuleById(db, capsuleId) : null;
  if (!capsule) return false;
  const parts = str(name).split("/");
  if (parts[1] === "cover") {
    return ["draft", "accepting"].includes(capsule.status)
      && (capsule.creator_id === user?.id || hasPermission(db, user, "manage_capsules", capsule));
  }
  if (parts[1] !== user?.id || !parts[2]) return false;
  const contribution = arr(db.capsule_contributions).find((c) =>
    c.id === parts[2] && c.capsule_id === capsule.id && c.contributor_id === user.id
  );
  return !!contribution && canContribute(db, capsule, user);
}

export function capsuleCanDeleteStoragePath(db, user, name) {
  ensureCapsuleState(db);
  const capsuleId = capsuleStorageCapsuleId(name);
  const capsule = capsuleId ? capsuleById(db, capsuleId) : null;
  if (!capsule || !["draft", "accepting"].includes(capsule.status)) return false;
  if (capsuleCanWriteStoragePath(db, user, name)) return true;
  return str(name).split("/")[1] === "cover"
    && hasPermission(db, user, "manage_capsules", capsule);
}

/* -------------------------------------------------------------------------
   Dispatch
   ------------------------------------------------------------------------- */

const HANDLERS = {
  get_time_capsule_settings: (db, user, body) => rpcSettings(db, user, body),
  capsule_list: (db, user, body) => rpcList(db, user, body),
  capsule_get: (db, user, body) => rpcGet(db, user, body),
  capsule_get_contents: (db, user, body) => rpcContents(db, user, body),
  capsule_search_members: (db, user, body) => rpcSearchMembers(db, user, body),
  capsule_create: (db, user, body) => rpcCreate(db, user, body),
  capsule_update: (db, user, body) => rpcUpdate(db, user, body),
  capsule_publish: (db, user, body) => rpcPublish(db, user, body),
  capsule_seal: (db, user, body) => rpcSeal(db, user, body),
  capsule_set_participants: (db, user, body) => rpcSetParticipants(db, user, body),
  capsule_accept_invitation: (db, user, body) => rpcAcceptInvitation(db, user, body),
  capsule_contribute: (db, user, body) => rpcContribute(db, user, body),
  capsule_withdraw_contribution: (db, user, body) => rpcWithdraw(db, user, body),
  capsule_register_image: (db, user, body) => rpcRegisterImage(db, user, body),
  capsule_update_image: (db, user, body) => rpcUpdateImage(db, user, body),
  capsule_delete_image: (db, user, body) => rpcDeleteImage(db, user, body),
  capsule_report: (db, user, body) => rpcReport(db, user, body),
  capsule_notifications: (db, user, body) => rpcNotifications(db, user, body),
  capsule_mark_notifications_read: (db, user, body) => rpcMarkNotifications(db, user, body),
  capsule_request_exception: (db, user, body) => rpcRequestException(db, user, body),
  capsule_has_admin_access: (db, user) => approved(user) ? ok(canUseAdmin(db, user)) : ok(false),
  capsule_has_permission: (db, user, body) => ok(hasPermission(db, user, str(body.p_permission), body.p_capsule_id ? capsuleById(db, body.p_capsule_id) : null)),
  capsule_admin_overview: (db, user) => adminOverview(db, user),
  capsule_admin_list: (db, user, body) => adminList(db, user, body),
  capsule_admin_get: (db, user, body) => adminGet(db, user, body),
  capsule_admin_update: (db, user, body) => adminUpdate(db, user, body),
  capsule_admin_set_status: (db, user, body) => adminSetStatus(db, user, body),
  capsule_admin_reschedule: (db, user, body) => adminReschedule(db, user, body),
  capsule_admin_confirm_milestone: (db, user, body) => adminConfirmMilestone(db, user, body),
  capsule_admin_open: (db, user, body) => adminOpen(db, user, body),
  capsule_admin_participation: (db, user, body) => adminParticipation(db, user, body),
  capsule_admin_send_reminders: (db, user, body) => adminSendReminders(db, user, body),
  capsule_admin_reports: (db, user) => adminReports(db, user),
  capsule_admin_moderated: (db, user) => adminModerated(db, user),
  capsule_admin_moderate: (db, user, body) => adminModerate(db, user, body),
  capsule_admin_settings_get: (db, user) => adminSettingsGet(db, user),
  capsule_admin_settings_update: (db, user, body) => adminSettingsUpdate(db, user, body),
  capsule_admin_audit_logs: (db, user, body) => adminAuditLogs(db, user, body),
  capsule_admin_permissions_list: (db, user) => adminPermissionsList(db, user),
  capsule_admin_set_permission: (db, user, body) => adminSetPermission(db, user, body),
  capsule_admin_set_scope: (db, user, body) => adminSetScope(db, user, body),
  capsule_admin_access_requests: (db, user) => adminAccessRequests(db, user),
  capsule_admin_decide_access: (db, user, body) => adminDecideAccess(db, user, body),
  capsule_admin_autolink_roster: (db, user, body) => adminAutolinkRoster(db, user, body),
  capsule_admin_link_member: (db, user, body) => adminLinkMember(db, user, body),
};

export function handleCapsuleRpc(name, body, db, user) {
  ensureCapsuleState(db);
  const handler = HANDLERS[name];
  if (!handler) return null;
  if (!approved(user)) return fail(403, "Akses Time Capsule ditolak: akun belum disetujui.");
  if (!featureEnabled(db, user) && !name.startsWith("capsule_admin") && name !== "capsule_has_admin_access") {
    return fail(403, "Time Capsule sedang dinonaktifkan.");
  }
  try {
    return handler(db, user, body || {});
  } catch (error) {
    return fail(400, error.message || "Permintaan Time Capsule gagal.");
  }
}

export function capsuleSeedUsers(db) {
  ensureCapsuleState(db);
  return arr(db.users).filter((u) => u.cohort_id === BATCH_ID).length;
}
