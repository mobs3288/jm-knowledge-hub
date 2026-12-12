// Shared announcement data layer for Knowledge Hub and Jetro Hub.
//
// Rendering stays in each page shell so every app keeps its own design
// language. This module owns the Supabase queries, the read/dismiss state and
// the inbox/history rules so both apps behave the same.
(function (global) {
  "use strict";

  var LEVELS = ["info", "important", "urgent"];
  var LEVEL_LABELS = { info: "Informasi", important: "Penting", urgent: "Mendesak" };
  var READ_FIELDS = "announcement_id,read_at,dismissed_at";

  function timeValue(value) {
    var t = Date.parse(value || "");
    return Number.isFinite(t) ? t : 0;
  }

  function levelOf(row) {
    return LEVELS.indexOf(row && row.level) >= 0 ? row.level : "info";
  }

  function levelLabel(level) {
    return LEVEL_LABELS[levelOf({ level: level })];
  }

  function isPublished(row) {
    return !!row && row.active !== false;
  }

  function isExpired(row, now) {
    return !!(row && row.expires_at && timeValue(row.expires_at) <= (now || Date.now()));
  }

  function isLive(row, now) {
    return isPublished(row) && !isExpired(row, now);
  }

  function sortRows(rows) {
    return (rows || []).slice().sort(function (a, b) {
      return Number(!!b.pinned) - Number(!!a.pinned)
        || timeValue(b.created_at) - timeValue(a.created_at);
    });
  }

  function readMap(reads) {
    if (reads instanceof Map) return new Map(reads);
    var map = new Map();
    if (Array.isArray(reads)) {
      reads.forEach(function (row) {
        if (row && row.announcement_id) map.set(row.announcement_id, row);
      });
    } else if (reads && typeof reads === "object") {
      Object.keys(reads).forEach(function (key) {
        if (reads[key]) map.set(key, reads[key]);
      });
    }
    return map;
  }

  function isRead(row, reads) {
    var state = readMap(reads).get(row && row.id);
    return !!(state && state.read_at);
  }

  function isDismissed(row, reads) {
    var state = readMap(reads).get(row && row.id);
    return !!(state && state.dismissed_at);
  }

  function snapshot(rows, reads, now) {
    var at = now || Date.now();
    var map = readMap(reads);
    var list = sortRows(rows).filter(isPublished);

    function decorate(row) {
      var state = map.get(row.id) || null;
      return Object.assign({}, row, {
        level: levelOf(row),
        read: !!(state && state.read_at),
        dismissed: !!(state && state.dismissed_at),
        read_at: state ? state.read_at : null,
        dismissed_at: state ? state.dismissed_at : null,
        expired: isExpired(row, at)
      });
    }

    var decorated = list.map(decorate);
    var inbox = decorated.filter(function (row) { return !row.expired && !row.dismissed; });
    var history = decorated;
    var unread = inbox.filter(function (row) { return !row.read; }).length;
    return {
      all: decorated,
      inbox: inbox,
      history: history,
      unread: unread,
      counts: {
        inbox: inbox.length,
        history: history.length,
        unread: unread,
        pinned: inbox.filter(function (row) { return !!row.pinned; }).length
      }
    };
  }

  function errorText(response, fallback) {
    return response.text().then(function (text) {
      if (!text) return fallback;
      try {
        var data = JSON.parse(text);
        return data.message || data.error || data.msg || text;
      } catch (e) {
        return text;
      }
    }).catch(function () { return fallback; });
  }

  function createClient(options) {
    var api = options.api;
    var userId = options.userId;
    var rows = [];
    var reads = new Map();
    var loading = null;

    function requireUser() {
      if (!userId) throw new Error("Sesi tidak tersedia. Masuk lagi untuk memuat pengumuman.");
    }

    function currentSnapshot(now) {
      return snapshot(rows, reads, now);
    }

    async function load() {
      requireUser();
      if (loading) return loading;
      loading = Promise.all([
        api("/rest/v1/announcements?select=id,title,body,level,pinned,active,expires_at,author_name,created_at,updated_at&order=pinned.desc,created_at.desc"),
        api("/rest/v1/announcement_reads?select=" + READ_FIELDS)
      ]).then(async function (responses) {
        var annRes = responses[0];
        var readRes = responses[1];
        if (!annRes.ok) throw new Error(await errorText(annRes, "Gagal memuat pengumuman."));
        if (!readRes.ok) throw new Error(await errorText(readRes, "Gagal memuat status baca pengumuman."));
        var annRows = await annRes.json();
        var readRows = await readRes.json();
        rows = Array.isArray(annRows) ? annRows : [];
        reads = readMap(Array.isArray(readRows) ? readRows : []);
        return currentSnapshot();
      }).finally(function () { loading = null; });
      return loading;
    }

    async function upsert(announcementId, patch) {
      requireUser();
      var body = [Object.assign({
        user_id: userId,
        announcement_id: announcementId
      }, patch)];
      var res = await api("/rest/v1/announcement_reads?on_conflict=user_id,announcement_id", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=representation"
        },
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(await errorText(res, "Gagal menyimpan status pengumuman."));
      var saved = await res.json().catch(function () { return null; });
      var current = reads.get(announcementId) || { announcement_id: announcementId };
      var next = Object.assign({}, current, patch, Array.isArray(saved) && saved[0] ? saved[0] : {});
      reads.set(announcementId, next);
      return next;
    }

    function markRead(announcementId, read) {
      return upsert(announcementId, { read_at: read === false ? null : new Date().toISOString() });
    }

    function dismiss(announcementId) {
      var now = new Date().toISOString();
      return upsert(announcementId, { read_at: now, dismissed_at: now });
    }

    function restore(announcementId) {
      return upsert(announcementId, { dismissed_at: null });
    }

    async function markAllRead(now) {
      var targets = currentSnapshot(now).inbox;
      var pending = targets.filter(function (row) { return !row.read; });
      await Promise.all(pending.map(function (row) { return markRead(row.id, true); }));
      return pending.length;
    }

    async function dismissAll(now) {
      var targets = currentSnapshot(now).inbox;
      await Promise.all(targets.map(function (row) { return dismiss(row.id); }));
      return targets.length;
    }

    return {
      userId: userId,
      load: load,
      snapshot: currentSnapshot,
      rows: function () { return rows.slice(); },
      reads: function () { return new Map(reads); },
      markRead: markRead,
      dismiss: dismiss,
      restore: restore,
      markAllRead: markAllRead,
      dismissAll: dismissAll
    };
  }

  global.JetroAnnouncements = {
    LEVELS: LEVELS,
    levelOf: levelOf,
    levelLabel: levelLabel,
    isPublished: isPublished,
    isExpired: isExpired,
    isLive: isLive,
    sortRows: sortRows,
    isRead: isRead,
    isDismissed: isDismissed,
    snapshot: snapshot,
    createClient: createClient
  };
})(typeof window !== "undefined" ? window : globalThis);
