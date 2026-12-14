/* JETRO RPG — environment, auth, content and RPC adapter.
 *
 * The browser never owns game state. Every mutation goes through an RPC that
 * runs the server-authoritative rules from migration/41_jetro_rpg.sql. This
 * file only caches the resulting snapshot for rendering.
 */
(function () {
  "use strict";

  const ENV = window.__JM_ENV__ || {};
  const APP_ENV = ENV.env === "production" ? "production" : ENV.env === "local" ? "local" : "";
  const SB_URL = String(ENV.supabaseUrl || "").replace(/\/+$/, "");
  const SB_KEY = String(ENV.supabaseKey || "");
  const AUTH_KEY = "jmhub.auth";
  const ASSET_BASE = "assets/jetro-rpg/";
  const bus = new EventTarget();

  function isLocalUrl(url) {
    try {
      const u = new URL(String(url || ""), location.origin);
      return ["127.0.0.1", "localhost", "::1"].includes(u.hostname.toLowerCase());
    } catch (e) { return false; }
  }

  function envError() {
    if (!APP_ENV || !SB_URL || !SB_KEY) {
      return "Konfigurasi environment belum dibuat. Jalankan `python build.py` terlebih dahulu.";
    }
    if (APP_ENV === "local" && (!isLocalUrl(SB_URL) || SB_URL.toLowerCase().includes("supabase.co"))) {
      return "Pelanggaran isolasi environment: mode LOCAL tidak boleh terhubung ke URL produksi.";
    }
    if (APP_ENV === "production" && (isLocalUrl(SB_URL) || SB_KEY.toLowerCase().includes("local-dev"))) {
      return "Pelanggaran isolasi environment: mode PRODUCTION tidak boleh memakai konfigurasi local/mock.";
    }
    return "";
  }

  function profileName(user) {
    return user?.display_name || user?.nickname || user?.email || "Anggota";
  }

  function readSession() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); } catch (e) { return null; }
  }
  function saveSession(session) {
    try { localStorage.setItem(AUTH_KEY, JSON.stringify(session)); } catch (e) {}
    bus.dispatchEvent(new CustomEvent("session", { detail: session }));
  }
  function clearSession() {
    try { localStorage.removeItem(AUTH_KEY); } catch (e) {}
    bus.dispatchEvent(new CustomEvent("session", { detail: null }));
  }

  async function http(path, options = {}, token) {
    const headers = { ...(options.headers || {}) };
    if (SB_KEY) headers.apikey = SB_KEY;
    if (token) headers.Authorization = "Bearer " + token;
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    const response = await fetch(SB_URL + path, { ...options, headers });
    return response;
  }

  async function responseMessage(response) {
    const text = await response.text().catch(() => "");
    if (!text) return `Permintaan gagal (${response.status}).`;
    try {
      const data = JSON.parse(text);
      return data.message || data.error_description || data.error || data.msg || data.hint || text;
    } catch (e) { return text; }
  }

  async function refreshSession() {
    const session = readSession();
    if (!session || !session.refresh_token) return null;
    const response = await http("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    if (!response.ok) { clearSession(); return null; }
    const data = await response.json();
    const next = {
      ...session,
      access_token: data.access_token,
      refresh_token: data.refresh_token || session.refresh_token,
      expires_at: Date.now() + Number(data.expires_in || 3600) * 1000,
    };
    saveSession(next);
    return next;
  }

  async function ensureSession() {
    let session = readSession();
    if (!session || !session.access_token) throw new Error("Sesi berakhir. Silakan masuk lagi.");
    if (Number(session.expires_at || 0) <= Date.now() + 45_000) {
      session = await refreshSession();
      if (!session) throw new Error("Sesi berakhir. Silakan masuk lagi.");
    }
    return session;
  }

  async function fetchProfile(session) {
    const response = await http(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(session.uid)}&select=id,email,role,status,active,display_name,nickname,bidang`,
      { method: "GET" },
      session.access_token,
    );
    if (!response.ok) throw new Error(await responseMessage(response));
    const rows = await response.json();
    return Array.isArray(rows) ? rows[0] || null : rows;
  }

  async function login(email, password) {
    const response = await http("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) throw new Error(await responseMessage(response));
    const data = await response.json();
    const user = data.user || {};
    const session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + Number(data.expires_in || 3600) * 1000,
      uid: user.id,
      email: user.email || email,
      role: "",
      status: "",
      name: user.user_metadata?.full_name || "",
      nickname: "",
      bidang: "",
    };
    const profile = await fetchProfile(session);
    if (profile) {
      session.role = profile.role || "";
      session.status = profile.status || "pending";
      session.name = profile.display_name || session.name;
      session.nickname = profile.nickname || "";
      session.bidang = profile.bidang || "";
      session.active = profile.active !== false;
    }
    saveSession(session);
    return { session, profile };
  }

  async function reloadProfile() {
    const session = await ensureSession();
    const profile = await fetchProfile(session);
    if (profile) {
      session.role = profile.role || session.role;
      session.status = profile.status || session.status;
      session.name = profile.display_name || session.name;
      session.nickname = profile.nickname || "";
      session.bidang = profile.bidang || "";
      session.active = profile.active !== false;
      saveSession(session);
    }
    return { session, profile };
  }

  function logout() {
    clearSession();
    location.reload();
  }

  async function rpc(name, payload = {}) {
    const session = await ensureSession();
    const response = await http("/rest/v1/rpc/" + encodeURIComponent(name), {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }, session.access_token);
    if (response.status === 401) {
      const refreshed = await refreshSession();
      if (refreshed) {
        const retry = await http("/rest/v1/rpc/" + encodeURIComponent(name), {
          method: "POST",
          body: JSON.stringify(payload || {}),
        }, refreshed.access_token);
        if (retry.ok) {
          const text = await retry.text();
          return text ? JSON.parse(text) : null;
        }
        throw new Error(await responseMessage(retry));
      }
    }
    if (!response.ok) throw new Error(await responseMessage(response));
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async function loadJson(relative) {
    const response = await fetch(ASSET_BASE + relative, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Gagal memuat ${relative} (${response.status}).`);
    return response.json();
  }

  async function loadContent() {
    const [content, manifest] = await Promise.all([
      loadJson("content.json"),
      loadJson("manifest.json"),
    ]);
    return { content, manifest };
  }

  /* -----------------------------------------------------------------------
     Realtime: Supabase private channels in production, BroadcastChannel in
     local mode. Movement and emotes travel here; durable state stays in RPCs.
     ----------------------------------------------------------------------- */
  function withTimeout(promise, ms) {
    return Promise.race([
      Promise.resolve(promise).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, ms)),
    ]);
  }

  const Realtime = {
    mode: APP_ENV === "local" ? "local" : "supabase",
    room: "",
    uid: "",
    channel: null,
    legacy: null,
    legacyRoom: "",
    online: new Map(),
    bc: null,
    client: null,
    players: new Map(),
    timers: [],
    lastSent: 0,
    self: null,
    desired: null,
    retryCount: 0,
    reconnectTimer: null,
    statusGrace: null,
    connecting: false,
    connectStartedAt: 0,
    lastConnectedAt: 0,
    lastMessageAt: 0,
    lastTrackAt: 0,
    lastOnlineDispatch: 0,
    lastError: "",

    async connect(roomId, self) {
      if (this.mode === "supabase" && this.channel && this.channel.state === "joined" && this.desired) {
        this.desired = { roomId, self };
        this.room = roomId;
        this.uid = self.id;
        this.self = { ...self, room: roomId };
        this.players.clear();
        bus.dispatchEvent(new CustomEvent("realtime:players", { detail: [] }));
        this.lastTrackAt = Date.now();
        this.channel.track(this.self).catch(() => {});
        this.connectLegacy(roomId).catch(() => {});
        this.post({ type: "join", player: this.self });
        this.markConnected();
        this.startHeartbeat();
        return;
      }
      if (this.connecting) return;
      this.connecting = true;
      this.connectStartedAt = Date.now();
      this.lastError = "";
      try {
        await this.disconnect();
        this.connecting = true;
        this.desired = { roomId, self };
        this.room = roomId;
        this.uid = self.id;
        this.self = { ...self, room: roomId };
        if (this.mode === "local") this.connectLocal(roomId, self);
        else await this.connectSupabase(roomId, self);
        this.startHeartbeat();
      } catch (error) {
        this.lastError = String(error?.message || error || "realtime error");
        this.checkAfterGrace();
      } finally {
        this.connecting = false;
      }
    },

    isSettling() {
      return !!this.channel && this.channel.state === "joining";
    },

    isHealthy() {
      if (this.mode === "local") return !!this.bc;
      if (!this.channel) return false;
      if (this.channel.state === "joined") return true;
      if (this.channel.state === "joining" && Date.now() - this.connectStartedAt < 15_000) return true;
      return !!this.lastMessageAt && Date.now() - this.lastMessageAt < 10_000;
    },

    markConnected() {
      this.lastConnectedAt = Date.now();
      this.retryCount = 0;
      this.lastError = "";
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      if (this.statusGrace) { clearTimeout(this.statusGrace); this.statusGrace = null; }
      bus.dispatchEvent(new CustomEvent("realtime:status", { detail: "connected" }));
    },

    checkAfterGrace() {
      if (this.mode !== "supabase" || !this.desired || this.statusGrace) return;
      this.statusGrace = setTimeout(() => {
        this.statusGrace = null;
        if (!this.desired) return;
        if (this.isHealthy()) {
          this.markConnected();
          return;
        }
        bus.dispatchEvent(new CustomEvent("realtime:status", { detail: "error" }));
        this.scheduleReconnect();
      }, 10_000);
    },

    scheduleReconnect() {
      if (this.mode !== "supabase" || !this.desired || this.reconnectTimer || this.connecting) return;
      if (this.channel && this.channel.state === "joining") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const delay = Math.min(20_000, 1500 * Math.pow(2, Math.min(4, this.retryCount++)));
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        const want = this.desired;
        if (!want || this.connecting) return;
        this.connect(want.roomId, want.self).catch(() => this.scheduleReconnect());
      }, delay);
    },

    connectLocal(roomId, self) {
      const name = "jetro-rpg:" + roomId;
      this.bc = new BroadcastChannel(name);
      this.bc.onmessage = (event) => this.receive(event.data);
      this.post({ type: "join", player: this.self });
      this.post({ type: "state", player: this.self });
      bus.dispatchEvent(new CustomEvent("realtime:status", { detail: "connected" }));
    },

    async connectSupabase(roomId, self) {
      const factory = window.supabase?.createClient;
      if (!factory) throw new Error("Supabase Realtime belum termuat.");
      const session = await ensureSession();
      if (!this.client) {
        this.client = factory(SB_URL, SB_KEY, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          realtime: { params: { eventsPerSecond: 20 } },
        });
      }
      // setAuth is async in supabase-js 2.x. Await it before subscribing so the
      // channel join cannot race with an expired/anon token.
      await this.client.realtime.setAuth(session.access_token);
      this.connectStartedAt = Date.now();
      const topic = "rpg:world";
      const channel = this.client.channel(topic, {
        config: {
          private: false,
          broadcast: { self: false, ack: false },
          presence: { key: self.id },
        },
      });
      this.channel = channel;
      const unwrap = (message) => message?.payload || message;
      channel.on("broadcast", { event: "state" }, (message) => {
        const data = unwrap(message);
        if (data?.player) this.upsert(data.player);
      });
      channel.on("broadcast", { event: "leave" }, (message) => {
        const data = unwrap(message);
        if (data?.id) this.remove(data.id);
      });
      channel.on("broadcast", { event: "emote" }, (message) => {
        const data = unwrap(message);
        if (data?.room && data.room !== this.room) return;
        bus.dispatchEvent(new CustomEvent("realtime:emote", { detail: data }));
      });
      channel.on("broadcast", { event: "chat" }, (message) => {
        const data = unwrap(message);
        if (data?.room && data.room !== this.room) return;
        bus.dispatchEvent(new CustomEvent("realtime:chat", { detail: data }));
      });
      channel.on("broadcast", { event: "guild_banner" }, (message) => {
        const data = unwrap(message);
        if (data?.room && data.room !== this.room) return;
        bus.dispatchEvent(new CustomEvent("realtime:guild-banner", { detail: data }));
      });
      channel.on("presence", { event: "sync" }, () => this.syncPresence());
      this.connectLegacy(roomId).catch(() => {});
      channel.subscribe(async (status) => {
        // A replaced channel can still emit CLOSED after the new channel is
        // already subscribed. Ignore stale callbacks so the UI does not flip
        // back to "reconnecting" or tear down a healthy connection.
        if (this.channel !== channel) return;
        if (status === "SUBSCRIBED") {
          this.lastMessageAt = Date.now();
          this.post({ type: "join", player: this.self });
          this.markConnected();
          this.lastTrackAt = Date.now();
          await channel.track(this.self).catch(() => {});
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          this.lastError = status;
          this.checkAfterGrace();
        }
      });
    },

    syncPresence() {
      if (!this.channel) return;
      this.lastMessageAt = Date.now();
      const state = this.channel.presenceState() || {};
      const seen = new Set();
      const onlineSeen = new Set();
      for (const key of Object.keys(state)) {
        for (const meta of state[key] || []) {
          const player = meta?.player;
          if (!player || !player.id) continue;
          this.online.set(player.id, { ...player, lastSeen: Date.now() });
          onlineSeen.add(player.id);
          if (player.room === this.room) { this.upsert(player); seen.add(player.id); }
        }
      }
      for (const [id, player] of [...this.online]) {
        if (!onlineSeen.has(id) && Date.now() - Number(player.lastSeen || 0) > 15_000) this.online.delete(id);
      }
      for (const [id, player] of [...this.players]) {
        if (!seen.has(id) && Date.now() - Number(player.lastSeen || 0) > 15_000) this.remove(id);
      }
      bus.dispatchEvent(new CustomEvent("realtime:online", { detail: [...this.online.values()] }));
    },

    upsert(player) {
      if (!player || !player.id || player.id === this.uid) return;
      this.online.set(player.id, { ...player, lastSeen: Date.now() });
      if (Date.now() - this.lastOnlineDispatch > 250) {
        this.lastOnlineDispatch = Date.now();
        bus.dispatchEvent(new CustomEvent("realtime:online", { detail: [...this.online.values()] }));
      }
      if (player.room && player.room !== this.room) return;
      const existing = this.players.get(player.id);
      this.players.set(player.id, {
        ...existing,
        ...player,
        lastSeen: Date.now(),
        // keep interpolation endpoints for the scene
        prevX: existing?.x ?? player.x,
        prevY: existing?.y ?? player.y,
      });
      this.lastMessageAt = Date.now();
      bus.dispatchEvent(new CustomEvent("realtime:players", { detail: [...this.players.values()] }));
    },

    remove(id) {
      const hadRoomPlayer = this.players.delete(id);
      const hadOnline = this.online.delete(id);
      if (hadRoomPlayer) bus.dispatchEvent(new CustomEvent("realtime:players", { detail: [...this.players.values()] }));
      if (hadOnline) bus.dispatchEvent(new CustomEvent("realtime:online", { detail: [...this.online.values()] }));
    },

    receive(message) {
      if (!message || message.from === this.uid) return;
      if (message.room && message.room !== this.room) return;
      this.lastMessageAt = Date.now();
      if (message.type === "join") {
        this.upsert(message.player);
        this.post({ type: "state", player: this.self });
      } else if (message.type === "state") {
        this.upsert(message.player);
      } else if (message.type === "leave") {
        this.remove(message.id || message.player?.id);
      } else if (message.type === "emote") {
        bus.dispatchEvent(new CustomEvent("realtime:emote", { detail: message }));
      } else if (message.type === "chat") {
        bus.dispatchEvent(new CustomEvent("realtime:chat", { detail: message }));
      } else if (message.type === "guild_banner") {
        bus.dispatchEvent(new CustomEvent("realtime:guild-banner", { detail: message }));
      }
    },

    buildPayload(message) {
      return { ...message, from: this.uid, at: Date.now(), room: this.room };
    },

    post(message) {
      const payload = this.buildPayload(message);
      if (this.bc) this.bc.postMessage(payload);
      if (this.channel) {
        this.channel.send({ type: "broadcast", event: message.type, payload }).catch(() => {});
      }
      if (this.legacy) {
        this.legacy.send({ type: "broadcast", event: message.type, payload }).catch(() => {});
      }
    },

    async connectLegacy(roomId) {
      if (this.mode !== "supabase" || !this.client || !roomId) return;
      if (this.legacyRoom === roomId && this.legacy && this.legacy.state === "joined") return;
      const old = this.legacy;
      this.legacy = null;
      this.legacyRoom = roomId;
      if (old) {
        try { await withTimeout(old.unsubscribe(), 800); } catch (e) {}
        try { await withTimeout(this.client.removeChannel(old), 1000); } catch (e) {}
      }
      if (this.mode !== "supabase" || !this.client || this.legacyRoom !== roomId) return;
      const legacy = this.client.channel("rpg:room:" + roomId, {
        config: { broadcast: { self: false, ack: false } },
      });
      this.legacy = legacy;
      const legacyData = (message) => message?.payload || message;
      legacy.on("broadcast", { event: "state" }, (message) => {
        const data = legacyData(message);
        if (data?.player) this.upsert(data.player);
      });
      legacy.on("broadcast", { event: "join" }, (message) => {
        const data = legacyData(message);
        if (data?.player) this.upsert(data.player);
      });
      legacy.on("broadcast", { event: "leave" }, (message) => {
        const data = legacyData(message);
        if (data?.id) this.remove(data.id);
      });
      legacy.subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        const self = this.self || {};
        const payload = this.buildPayload({ type: "join", player: self });
        legacy.send({ type: "broadcast", event: "join", payload }).catch(() => {});
        legacy.send({ type: "broadcast", event: "state", payload: this.buildPayload({ type: "state", player: self }) }).catch(() => {});
      });
    },

    sendState(player, force = false) {
      const now = Date.now();
      if (!force && now - this.lastSent < 90) return;
      this.lastSent = now;
      this.self = { ...this.self, ...player, room: this.room };
      this.post({ type: "state", player: this.self });
      // Presence is expensive; movement is already sent as broadcast. Tracking
      // on every 90ms movement packet can trip Realtime rate limits.
      if (this.channel && now - this.lastTrackAt > 15_000) {
        this.lastTrackAt = now;
        this.channel.track(this.self).catch(() => {});
      }
    },

    sendEmote(emote) {
      this.post({ type: "emote", id: this.uid, emote });
    },

    forceReconnect() {
      if (this.mode !== "supabase" || !this.desired) return Promise.resolve();
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      this.retryCount = 0;
      const want = this.desired;
      return this.connect(want.roomId, want.self);
    },

    updateProfile(patch) {
      if (!this.self || !patch) return;
      this.self = { ...this.self, ...patch };
      this.sendState({ ...(this.self || {}) }, true);
    },

    sendChat(message) {
      this.post({ type: "chat", message });
    },

    sendGuildBanner(banner) {
      if (!banner?.bannerData) return;
      this.post({
        type: "guild_banner",
        guildId: banner.guildId || "",
        guildName: banner.guildName || "Guild",
        bannerData: banner.bannerData,
        bannerName: banner.bannerName || "",
        duration: Math.max(1000, Math.min(5000, Number(banner.duration) || 5000)),
        x: Number(banner.x) || 0,
        y: Number(banner.y) || 0,
      });
    },

    startHeartbeat() {
      this.stopHeartbeat();
      this.timers.push(setInterval(() => {
        if (this.self) this.sendState({ ...this.self }, true);
      }, 2500));
      this.timers.push(setInterval(() => {
        if (this.mode === "supabase" && this.desired && !this.isHealthy() && !this.connecting) {
          this.scheduleReconnect();
        }
      }, 10_000));
      this.timers.push(setInterval(() => {
        const cutoff = Date.now() - 12_000;
        let changed = false;
        for (const [id, player] of this.players) {
          if (player.lastSeen < cutoff) { this.players.delete(id); changed = true; }
        }
        if (changed) bus.dispatchEvent(new CustomEvent("realtime:players", { detail: [...this.players.values()] }));
      }, 4000));
    },

    stopHeartbeat() {
      for (const timer of this.timers) clearInterval(timer);
      this.timers = [];
    },

    async disconnect() {
      this.stopHeartbeat();
      this.connecting = false;
      this.connectStartedAt = 0;
      this.lastTrackAt = 0;
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      if (this.statusGrace) { clearTimeout(this.statusGrace); this.statusGrace = null; }
      this.desired = null;
      if (this.bc) {
        try { this.post({ type: "leave", id: this.uid }); } catch (e) {}
        try { this.bc.close(); } catch (e) {}
      }
      this.bc = null;
      if (this.legacy) {
        const old = this.legacy;
        this.legacy = null;
        try { await withTimeout(old.unsubscribe(), 800); } catch (e) {}
        try { if (this.client) await withTimeout(this.client.removeChannel(old), 1000); } catch (e) {}
      }
      this.legacyRoom = "";
      if (this.channel) {
        const old = this.channel;
        this.channel = null;
        try { await withTimeout(old.unsubscribe(), 800); } catch (e) {}
        try { if (this.client) await withTimeout(this.client.removeChannel(old), 1500); } catch (e) {}
      }
      this.players.clear();
      this.online.clear();
      this.room = "";
      bus.dispatchEvent(new CustomEvent("realtime:players", { detail: [] }));
      bus.dispatchEvent(new CustomEvent("realtime:online", { detail: [] }));
    },
  };

  function formatRupiah(value) {
    return "Rp " + Math.round(Number(value) || 0).toLocaleString("id-ID");
  }
  function formatUsd(value) {
    return "$" + (Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function formatNumber(value) {
    return (Number(value) || 0).toLocaleString("id-ID");
  }
  function formatCompact(value) {
    const n = Number(value) || 0;
    if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1) + "M";
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "jt";
    if (n >= 1000) return (n / 1000).toFixed(1) + "rb";
    return String(n);
  }
  function formatTime(value) {
    try { return new Date(value).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return ""; }
  }
  function timeAgo(value) {
    const diff = Date.now() - new Date(value).getTime();
    if (!Number.isFinite(diff)) return "";
    if (diff < 60_000) return "baru saja";
    if (diff < 3_600_000) return Math.floor(diff / 60_000) + " mnt";
    if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + " jam";
    return Math.floor(diff / 86_400_000) + " hr";
  }

  window.JetroRPG = window.JetroRPG || {};
  window.JetroRPG.api = {
    env: APP_ENV,
    url: SB_URL,
    key: SB_KEY,
    assetBase: ASSET_BASE,
    bus,
    envError,
    readSession,
    saveSession,
    clearSession,
    ensureSession,
    refreshSession,
    reloadProfile,
    login,
    logout,
    rpc,
    loadContent,
    loadJson,
    profileName,
    isAdmin: () => ["owner", "admin"].includes(String(readSession()?.role || "")),
    formatRupiah,
    formatUsd,
    formatNumber,
    formatCompact,
    formatTime,
    timeAgo,
  };
  window.JetroRPG.realtime = Realtime;
})();
