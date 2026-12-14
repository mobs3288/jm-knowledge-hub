/* JETRO RPG — page shell: auth gate, boot, state and action handlers. */
(function () {
  "use strict";
  const NS = window.JetroRPG;
  const api = NS.api;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const SETTINGS_KEY = "jetro-rpg.settings";

  const state = {
    content: null,
    manifest: null,
    bootstrap: null,
    profile: null,
    character: null,
    inventory: [],
    equipment: [],
    quests: [],
    achievements: [],
    titles: [],
    titleCatalog: [],
    metrics: {},
    guild: null,
    division: null,
    position: null,
    config: {},
    careerLevels: [],
    divisions: [],
    stocks: [],
    portfolio: [],
    fx: null,
    events: [],
    announcements: [],
    activity: [],
    guilds: [],
    room: null,
    map: null,
    chat: [],
    dms: [],
    directory: [],
    leaderboard: [],
    leaderboardKind: "level",
    org: null,
    guildBoard: [],
    guildDetail: null,
    guildWar: null,
    collisionOverrides: null,
    adminOverview: null,
    adminMembers: [],
    adminQuery: "",
    settings: loadSettings(),
    panel: "",
    dailySpin: null,
    dailyPrizes: [],
    onlinePlayers: [],
    onlineTotal: 0,
  };

  let pollTimer = 0;
  let dmPollTimer = 0;
  let marketTimer = 0;
  let started = false;
  let booted = false;
  let creatorOpen = false;

  function loadSettings() {
    const coarse = window.matchMedia?.("(pointer: coarse)")?.matches || navigator.maxTouchPoints > 0;
    const defaults = {
      controlMode: "both",
      showJoystick: !!coarse,
      reduceMotion: false,
      showFps: false,
      debug: false,
      promptShape: "pill",
      sharedWorld: true,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
      return { ...defaults, ...(saved && typeof saved === "object" ? saved : {}) };
    } catch (e) { return defaults; }
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) {}
  }
  function isTypingInField() {
    const el = document.activeElement;
    if (!el) return false;
    return el.tagName === "INPUT" || el.tagName === "TEXTAREA"
      || el.tagName === "SELECT" || el.isContentEditable === true;
  }

  function applySettings() {
    const coarse = window.matchMedia?.("(pointer: coarse)")?.matches || navigator.maxTouchPoints > 0;
    const showTouch = coarse || state.settings.showJoystick || window.innerWidth < 900;
    document.body.classList.toggle("rpg-coarse", coarse);
    document.body.classList.toggle("rpg-touch-on", showTouch);
    document.body.classList.toggle("rpg-joystick-off", state.settings.controlMode === "tap");
    document.body.classList.toggle("rpg-reduce-motion", !!state.settings.reduceMotion);
    const promptShape = ["pill", "box", "circle"].includes(state.settings.promptShape)
      ? state.settings.promptShape
      : "pill";
    document.body.dataset.promptShape = promptShape;
    const admin = api.isAdmin();
    if (!admin) {
      state.settings.debug = false;
      state.settings.showFps = false;
    }
    document.body.classList.toggle("rpg-debug", admin && !!state.settings.debug);
    const fps = $("#rpgFps");
    if (fps) fps.hidden = !(admin && state.settings.showFps && !state.settings.debug);
    const debugHud = $("#rpgDebugHud");
    if (debugHud) debugHud.hidden = !(admin && state.settings.debug);
    NS.scene?.setDebug(admin && !!state.settings.debug);
    if (!admin || !state.settings.debug) {
      NS.scene?.setCollisionEdit?.(false);
      document.getElementById("debugEditCollision")?.classList.remove("active");
      const stateLabel = document.getElementById("debugEditState");
      if (stateLabel) stateLabel.textContent = "off";
    }
    const audio = NS.audio.get();
    NS.audio.setMusic(audio.music);
    NS.audio.setSfx(audio.sfx);
    NS.audio.setMuted(audio.muted);
  }

  function updateDebugHud(fps) {
    if (!state.settings.debug || !api.isAdmin()) return;
    const info = NS.scene?.getDebugInfo?.();
    if (!info) return;
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
    set("debugFps", `${fps} fps`);
    set("debugRoom", info.room || "-");
    set("debugCoords", `${info.x}, ${info.y} - tile ${info.tileX},${info.tileY}`);
    set("debugCollision", `${info.canStand ? "walkable" : "STUCK"} - ${info.blockedCells} blocked`);
    const edit = document.getElementById("debugEditState");
    if (edit) edit.textContent = info.collisionEdit
      ? `ON - +${info.collisionAdd} / -${info.collisionRemove}${info.collisionDirty ? " *" : ""}`
      : "off";
    const rt = NS.realtime;
    set("debugRealtimeState", `${rt?.channel?.state || "none"}${rt?.connecting ? " / connecting" : ""}${rt?.lastError ? " / " + rt.lastError : ""}`);
    const hud = $("#rpgDebugHud");
    if (hud) hud.classList.toggle("stuck", !info.canStand);
  }

  async function loadCollisionOverrides(roomId) {
    if (!roomId) return;
    if (NS.scene.getCollisionOverrides?.().dirty) return;
    try {
      const data = await api.rpc("rpg_collision_overrides", { p_room_id: roomId });
      if (state.room?.id !== roomId || NS.scene?.world?.roomId !== roomId) return;
      state.collisionOverrides = data;
      NS.scene.setCollisionOverrides(data);
      const info = NS.scene.getDebugInfo?.();
      if (info && !info.canStand) {
        NS.scene.respawn();
        NS.ui.toast("Collision override membuat posisi terblokir. Kamu dipindahkan ke spawn.", "error");
      }
    } catch (error) { console.warn("collision overrides", error.message); }
  }

  function toggleCollisionEdit() {
    if (!api.isAdmin()) return;
    if (!state.settings.debug) {
      state.settings.debug = true;
      saveSettings();
      applySettings();
    }
    const scene = NS.scene;
    const enabled = !(scene.getDebugInfo?.()?.collisionEdit);
    scene.setCollisionEdit?.(enabled);
    document.getElementById("debugEditCollision")?.classList.toggle("active", enabled);
    const label = document.getElementById("debugEditState");
    if (label) label.textContent = enabled ? "ON - klik petak" : "off";
    NS.ui.toast(enabled ? "Mode edit collision aktif. Klik petak untuk toggle." : "Mode edit collision nonaktif.", "info");
  }

  async function saveCollisionEdits() {
    if (!api.isAdmin() || !state.room) return;
    const overrides = NS.scene.getCollisionOverrides?.();
    if (!overrides) return;
    try {
      const saved = await api.rpc("rpg_admin_save_collision", {
        p_room_id: state.room.id,
        p_add: overrides.add,
        p_remove: overrides.remove,
      });
      state.collisionOverrides = saved;
      NS.scene.markCollisionSaved?.();
      NS.audio.sfx("purchase");
      NS.ui.toast(`Collision ${state.room.name} disimpan (${overrides.add.length} diblokir, ${overrides.remove.length} dibuka).`, "success");
      updateDebugHud(NS.scene.getDebugInfo?.()?.fps || 0);
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function reloadCollisionEdits() {
    if (!api.isAdmin() || !state.room) return;
    try {
      const data = await api.rpc("rpg_collision_overrides", { p_room_id: state.room.id });
      state.collisionOverrides = data;
      NS.scene.setCollisionOverrides(data);
      NS.ui.toast("Perubahan collision yang belum disimpan dibatalkan.", "info");
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  function clearCollisionEdits() {
    if (!api.isAdmin() || !state.room) return;
    NS.ui.openDialog({
      title: "Reset Collision Room",
      body: `<p>Semua override collision di <b>${escapeHtml(state.room.name)}</b> akan dihapus dan kembali ke map dasar.</p>`,
      actions: [
        { label: "Batal", ghost: true, onClick: NS.ui.closeDialog },
        { label: "Reset Room", danger: true, onClick: async () => {
          NS.ui.closeDialog();
          try {
            const saved = await api.rpc("rpg_admin_save_collision", { p_room_id: state.room.id, p_add: [], p_remove: [] });
            state.collisionOverrides = saved;
            NS.scene.setCollisionOverrides(saved);
            NS.ui.toast("Override collision room direset.", "info");
          } catch (error) { NS.ui.toast(error.message, "error"); }
        } },
      ],
    });
  }

  function appearanceOf() {
    return NS.avatar.appearanceForCharacter(state.character, state.equipment);
  }
  function currentMeta() {
    return {
      divisionName: state.division?.name || state.divisions?.find((d) => d.key === state.character?.division_key)?.name || "Central",
      rankTitle: state.position?.title || state.careerLevels?.find((p) => p.rank === state.character?.career_rank)?.title || "Intern",
    };
  }

  function applyBootstrap(data) {
    if (!data) return;
    state.bootstrap = data;
    state.profile = data.profile || state.profile;
    state.character = data.character || null;
    state.inventory = data.inventory || [];
    state.equipment = data.equipment || [];
    state.quests = data.quests || [];
    state.achievements = data.achievements || [];
    state.titles = data.titles || [];
    state.titleCatalog = data.titleCatalog || state.content.titles || [];
    state.metrics = data.metrics || {};
    state.guild = data.guild || null;
    state.division = data.division || null;
    state.position = data.position || null;
    state.config = data.config || {};
    state.careerLevels = data.careerLevels || state.content.careerLevels || [];
    state.divisions = data.divisions || state.content.divisions || [];
    state.stocks = data.stocks || [];
    state.portfolio = data.portfolio || [];
    state.fx = data.fx || null;
    state.dailySpin = data.dailySpin
      ? { ...(state.dailySpin || {}), ...data.dailySpin }
      : (state.dailySpin || { canSpin: false, prizes: data.dailyPrizes || [] });
    state.dailyPrizes = data.dailyPrizes || state.content.dailyPrizes || [];
    state.events = data.events || [];
    state.announcements = data.announcements || [];
    state.activity = data.activity || [];
    state.guilds = data.guilds || [];
    if (state.character) {
      const room = state.content.rooms.find((r) => r.id === state.character.room_id);
      if (room) state.room = room;
    }
  }

  async function refresh() {
    const data = await api.rpc("rpg_bootstrap");
    applyBootstrap(data);
    NS.ui.setState(state);
    if (state.character) {
      NS.scene.setAppearance(appearanceOf());
      NS.scene.setPlayerName(state.character.name);
      NS.scene.setPlayerMeta(currentMeta());
      NS.realtime.updateProfile?.({
        appearance: appearanceOf(),
        level: state.character.level,
        division_key: state.character.division_key,
        active_title: state.character.active_title,
        name: state.character.name,
      });
    }
  }

  /* ---------------------------------------------------------------------
     Auth gate
     --------------------------------------------------------------------- */
  function showLogin(message = "") {
    $("#rpgGate").hidden = false;
    $("#rpgLoginCard").hidden = false;
    $("#rpgPendingCard").hidden = true;
    document.body.classList.add("rpg-locked");
    NS.ui.setGateError(message);
  }
  function showPending(profile) {
    NS.ui.showPending(profile);
  }

  async function validateExistingSession() {
    if (!api.readSession()) return false;
    try {
      const { profile } = await api.reloadProfile();
      if (!profile) { showLogin("Profil JMKH tidak ditemukan."); return false; }
      if (profile.status !== "approved" || profile.active === false) {
        showPending(profile);
        return false;
      }
      state.profile = profile;
      return true;
    } catch (error) {
      if (String(error.message || "").toLowerCase().includes("sesi")) {
        api.clearSession();
        showLogin("Sesi berakhir. Silakan masuk lagi.");
      } else {
        showLogin(error.message || "Gagal memeriksa sesi.");
      }
      return false;
    }
  }

  async function enterGame(profile) {
    state.profile = profile || state.profile;
    $("#rpgGate").hidden = true;
    document.body.classList.remove("rpg-locked");
    NS.ui.setLoading(0.08, "Memuat karakter…");
    try {
      const data = await api.rpc("rpg_bootstrap");
      applyBootstrap(data);
      if (!state.character) {
        NS.ui.hideLoading();
        creatorOpen = true;
        NS.ui.mount(state, handlers);
        NS.ui.showCreator("create");
        return;
      }
      await startGame();
    } catch (error) {
      NS.ui.hideLoading();
      $("#rpgGate").hidden = false;
      showLogin(error.message || "Gagal memuat JETRO RPG.");
    }
  }

  async function startGame() {
    if (started) { NS.ui.setState(state); return; }
    started = true;
    $("#rpgApp").hidden = false;
    $("#rpgCreator").hidden = true;
    NS.ui.mount(state, handlers);
    applySettings();
    NS.ui.setLoading(0.12, "Membangun Jetro City…");
    try {
      let roomId = state.character.room_id || "plaza";
      if (state.settings.sharedWorld && roomId !== "world") {
        try {
          const result = await api.rpc("rpg_enter_room", { p_room_id: "world" });
          state.character = { ...state.character, ...result.character };
          roomId = "world";
        } catch (error) {
          NS.ui.toast("Dunia bersama belum siap: " + (error.message || error), "error");
          roomId = state.character.room_id || "plaza";
        }
      }
      const startRoom = state.content.rooms.find((room) => room.id === roomId) || state.room;
      state.room = startRoom;
      state.roomSpawn = startRoom?.spawn || state.roomSpawn;
      NS.scene.init({
        content: state.content,
        manifest: state.manifest,
        appearance: appearanceOf(),
        roomId,
        playerId: state.character.id,
        name: state.character.name,
        meta: currentMeta(),
        sharedWorld: state.settings.sharedWorld !== false,
        callbacks: sceneCallbacks,
      });
    } catch (error) {
      NS.ui.hideLoading();
      NS.ui.toast("Gagal memulai dunia: " + (error.message || error), "error");
      console.error(error);
    }
  }

  /* ---------------------------------------------------------------------
     Scene callbacks and realtime
     --------------------------------------------------------------------- */
  const sceneCallbacks = {
    onLoadProgress(value) {
      NS.ui.setLoading(0.12 + Math.max(0, Math.min(1, value)) * 0.78, "Memuat aset Jetro City…");
    },
    onReady() {
      NS.ui.hideLoading();
      NS.ui.setRoom(state.room, state.character);
      if (state.room) NS.audio.ambient(state.room.ambient || "city");
      startPolling();
      if (state.settings.sharedWorld && state.character?.room_id === "world") {
        stampRoom("plaza").catch(() => {});
      }
      if (state.character) loadGuild();
      syncFxRate(false).catch(() => {});
      if (!marketTimer) marketTimer = setInterval(() => syncFxRate(false), 10 * 60 * 1000);
      setTimeout(() => {
        if (state.dailySpin?.canSpin && !sessionStorage.getItem("jetro-rpg.daily.auto")) {
          sessionStorage.setItem("jetro-rpg.daily.auto", "1");
          openPanel("daily");
        }
      }, 3200);
    },
    onRoom({ room, map, spawn }) {
      if (!room) return;
      state.room = room;
      state.map = map;
      if (state.character) state.character.room_id = room.id;
      state.roomSpawn = spawn;
      NS.ui.setRoom(room, spawn);
      NS.ui.setState(state);
      NS.audio.ambient(room.ambient || "city");
      if (room.id === "guild") loadGuild();
      loadCollisionOverrides(room.id);
      if (started) {
        connectRealtime();
        loadChat(true);
      }
    },
    onPrompt(target) { NS.ui.showPrompt(target); },
    onInteract(target) { handleInteract(target); },
    onInteractKey() { if (!isTypingInField()) NS.scene.interact(); },
    onState(move) {
      NS.realtime.sendState({
        ...move,
        name: state.character?.name,
        level: state.character?.level,
        division_key: state.character?.division_key,
        active_title: state.character?.active_title,
      });
    },
    onLocalEmote(emote) {
      NS.realtime.sendEmote(emote);
      track("emote", null, { quiet: true });
    },
    onEscape() {
      NS.ui.closeDialog();
      NS.ui.closePanel();
    },
    onTapMove() {},
    onUnstuck(message) {
      if (message) NS.ui.toast(message, "info");
    },
    onRespawn() { respawn(); },
    onFps(fps) {
      const el = $("#rpgFps");
      if (el) el.textContent = fps + " fps";
      updateDebugHud(fps);
    },
    onUserGesture() { NS.audio.unlock(); },
  };

  function toggleAdminDebug() {
    if (!api.isAdmin()) return;
    state.settings.debug = !state.settings.debug;
    saveSettings();
    applySettings();
    NS.ui.toast(state.settings.debug ? "Debug overlay aktif. FPS dan collision terlihat." : "Debug overlay dimatikan.", "info");
  }

  let realtimeConnecting = false;
  let lastRealtimeAttempt = 0;
  async function connectRealtime() {
    if (!state.character || !state.room || realtimeConnecting) return;
    if (NS.realtime.isSettling?.()) return;
    realtimeConnecting = true;
    lastRealtimeAttempt = Date.now();
    const pos = NS.scene.getState() || {
      x: state.room.spawn?.x || 1,
      y: state.room.spawn?.y || 1,
      dir: state.room.spawn?.direction || "S",
      anim: "idle",
    };
    const self = {
      id: state.character.id,
      name: state.character.name,
      x: pos.x, y: pos.y, dir: pos.dir, anim: pos.anim || "idle",
      appearance: appearanceOf(),
      level: state.character.level,
      division_key: state.character.division_key,
      career_rank: state.character.career_rank,
      active_title: state.character.active_title,
    };
    try {
      await NS.realtime.connect(state.room.id, self);
    } catch (error) {
      NS.ui.toast("Realtime tidak tersedia: " + (error.message || error), "error");
    } finally {
      realtimeConnecting = false;
    }
  }

  api.bus.addEventListener("realtime:players", (event) => {
    const players = event.detail || [];
    NS.scene.setRemotePlayers(players);
  });
  api.bus.addEventListener("realtime:online", (event) => {
    state.onlinePlayers = Array.isArray(event.detail) ? event.detail : [];
    const myId = state.character?.id;
    const hasMe = state.onlinePlayers.some((player) => player.id === myId);
    const total = state.onlinePlayers.length + (hasMe ? 0 : 1);
    if (state.onlineTotal !== total) {
      state.onlineTotal = total;
      NS.ui.setOnlineCount(total);
    }
  });
  api.bus.addEventListener("realtime:emote", (event) => {
    const detail = event.detail || {};
    const id = detail.id || detail.from;
    if (id) NS.scene.remoteEmote(id, detail.emote);
    NS.audio.sfx("emote");
  });
  api.bus.addEventListener("realtime:guild-banner", (event) => {
    const detail = event.detail || {};
    if (detail.bannerData) NS.scene.showGuildBanner(detail);
  });
  api.bus.addEventListener("realtime:chat", (event) => {
    const message = event.detail?.message;
    if (!message) return;
    NS.ui.appendChat(message);
    NS.scene.bubble(message.character_id, message.body);
    NS.audio.sfx("chat");
  });
  let realtimeDown = false;
  let realtimeErrorSince = 0;
  let lastRealtimeToast = 0;
  api.bus.addEventListener("realtime:status", (event) => {
    const ok = event.detail === "connected";
    if (ok) {
      realtimeErrorSince = 0;
      NS.ui.setRealtimeStatus?.(true);
      if (realtimeDown) NS.ui.toast("Realtime tersambung kembali.", "success");
      realtimeDown = false;
      return;
    }
    if (!realtimeErrorSince) realtimeErrorSince = Date.now();
    // Mobile tabs often lose the socket while backgrounded. Recover quietly
    // instead of flashing "reconnecting" for a short interruption.
    if (document.hidden || Date.now() - realtimeErrorSince < 8000) return;
    const now = Date.now();
    if (!realtimeDown || now - lastRealtimeToast > 30000) {
      lastRealtimeToast = now;
      NS.ui.toast("Koneksi realtime terputus. Menyambung ulang otomatis...", "error");
    }
    realtimeDown = true;
    NS.ui.setRealtimeStatus?.(false);
  });

  function syncRealtimeState() {
    if (!state.character) return;
    if (NS.realtime.connecting || NS.realtime.isSettling?.()) return;
    const healthy = NS.realtime.isHealthy?.() === true;
    if (healthy) {
      if (realtimeDown) {
        realtimeDown = false;
        NS.ui.setRealtimeStatus?.(true);
        NS.ui.toast("Realtime tersambung kembali.", "success");
      }
      return;
    }
    if (!realtimeDown) {
      realtimeDown = true;
      NS.ui.setRealtimeStatus?.(false);
    }
    if (Date.now() - lastRealtimeAttempt < 20_000) return;
    connectRealtime().catch(() => {});
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncRealtimeState();
  });
  window.addEventListener("focus", () => syncRealtimeState());
  setInterval(() => {
    if (!document.hidden) syncRealtimeState();
  }, 30000);

  /* ---------------------------------------------------------------------
     Chat polling
     --------------------------------------------------------------------- */
  function startPolling() {
    stopPolling();
    loadChat(true);
    pollTimer = setInterval(() => {
      if (document.hidden) return;
      loadChat(false);
      if (state.panel === "chat" && $("#rpgDialog")?.hidden !== false) loadDm(false);
    }, 5000);
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    if (dmPollTimer) clearInterval(dmPollTimer);
    pollTimer = 0;
    dmPollTimer = 0;
    if (marketTimer) clearInterval(marketTimer);
    marketTimer = 0;
  }

  async function loadChat(replace = false) {
    if (!state.character || !state.character.room_id) return;
    try {
      const rows = await api.rpc("rpg_chat_history", { p_room_id: state.character.room_id, p_limit: 60 });
      if (!Array.isArray(rows)) return;
      if (replace) state.chat = rows;
      else {
        const known = new Set(state.chat.map((m) => m.id));
        for (const row of rows) if (!known.has(row.id)) state.chat.push(row);
        state.chat.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
        state.chat = state.chat.slice(-100);
      }
      NS.ui.setChat(state.chat);
    } catch (error) {
      // A stale session must not spam the UI every 5 seconds.
      console.warn("chat history:", error.message);
    }
  }

  async function sendChat(text) {
    if (!text || !state.character) return;
    try {
      const message = await api.rpc("rpg_chat_send", { p_room_id: state.character.room_id, p_body: text });
      NS.ui.appendChat(message);
      NS.scene.bubble(state.character.id, text);
      if (NS.realtime.mode === "local") NS.realtime.sendChat(message);
      NS.audio.sfx("chat");
      setTimeout(() => refresh().catch(() => {}), 600);
    } catch (error) {
      NS.ui.toast(error.message, "error");
    }
  }

  async function loadDirectory(query = "") {
    try {
      const rows = await api.rpc("rpg_directory", { p_query: query, p_limit: 60 });
      state.directory = Array.isArray(rows) ? rows : [];
      if (state.panel === "chat") NS.ui.refreshPanel();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function openDm(characterId) {
    if (!characterId) return;
    state.dmTarget = characterId;
    NS.ui.setDmTarget(characterId);
    await loadDm(true);
  }

  async function loadDm(replace = false) {
    if (!state.dmTarget || !state.character) return;
    try {
      const rows = await api.rpc("rpg_dm_history", { p_other: state.dmTarget, p_limit: 60 });
      if (!Array.isArray(rows)) return;
      if (replace) state.dms = rows;
      else {
        const known = new Set(state.dms.map((m) => m.id));
        for (const row of rows) if (!known.has(row.id)) state.dms.push(row);
        state.dms.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      }
      NS.ui.setDms(state.dms);
      api.rpc("rpg_mark_dm_read", { p_other: state.dmTarget }).catch(() => {});
    } catch (error) { console.warn("dm history:", error.message); }
  }

  async function sendDm(characterId, text) {
    if (!characterId || !text) return;
    try {
      const message = await api.rpc("rpg_dm_send", { p_recipient: characterId, p_body: text });
      state.dms.push(message);
      NS.ui.setDms(state.dms);
      NS.ui.toast("Pesan pribadi terkirim.", "success");
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  /* ---------------------------------------------------------------------
     Rooms and interactions
     --------------------------------------------------------------------- */
  async function stampRoom(roomId) {
    try {
      const result = await api.rpc("rpg_stamp_room", { p_room_id: roomId });
      for (const quest of result?.completed || []) NS.ui.toast("Quest selesai: " + quest.title, "success");
      if ((result?.completed || []).length) await refresh();
      return result;
    } catch (error) {
      if (String(error.message || "").includes("karier")) NS.ui.toast(error.message, "error");
      return null;
    }
  }

  async function travel(roomId, spawn) {
    if (!state.character) return;
    const target = state.content.rooms.find((r) => r.id === roomId);
    if (!target) return;
    if (state.settings.sharedWorld && state.character.room_id === "world" && roomId !== "world") {
      if (Number(target.minRank || 1) > Number(state.character.career_rank || 1) && !api.isAdmin()) {
        NS.ui.toast("Jenjang karier belum cukup untuk masuk " + target.name + ".", "error");
        return;
      }
      const dest = Array.isArray(spawn)
        ? spawn
        : state.content.worldSpawns?.[roomId] || [target.spawn?.x, target.spawn?.y];
      if (!dest || dest[0] == null || dest[1] == null) return;
      await stampRoom(roomId);
      NS.ui.closePanel();
      NS.ui.closeDialog();
      NS.scene.teleport(dest[0], dest[1], "S");
      NS.ui.showRoomIntro(target, { x: dest[0], y: dest[1], direction: "S" });
      NS.audio.ambient(target.ambient || "city");
      NS.audio.sfx("footstep");
      return;
    }
    if (roomId === state.character.room_id && !spawn) {
      NS.ui.toast("Kamu sudah berada di " + target.name + ".", "info");
      return;
    }
    try {
      NS.ui.closePanel();
      const result = await api.rpc("rpg_enter_room", { p_room_id: roomId });
      state.character = { ...state.character, ...result.character };
      const spawnPoint = Array.isArray(spawn)
        ? { x: spawn[0], y: spawn[1], direction: "S" }
        : spawn || { ...target.spawn, direction: target.spawn?.direction || "S" };
      state.room = target;
      state.roomSpawn = spawnPoint;
      NS.scene.enterRoom(roomId, spawnPoint);
      if (roomId === "plaza" && state.settings.sharedWorld) stampRoom("plaza").catch(() => {});
      NS.audio.sfx("footstep");
    } catch (error) {
      NS.ui.toast(error.message, "error");
    }
  }

  function talkNpc(npc) {
    if (!npc) return;
    const panels = {
      quests: "Buka Quest",
      career: "Buka Karier",
      guild: "Buka Guild",
      shop: "Buka Butik",
      achievements: "Buka Achievement",
      leaderboard: "Buka Peringkat",
      daily: "Buka Spin Harian",
      announcements: "Buka Pengumuman",
    };
    const npcName = npc.displayName || npc.name?.text || "NPC";
    const npcRole = npc.displayRole || npc.role || "Warga JETRO";
    const action = panels[npc.panel];
    NS.audio.sfx("ui_click");
    NS.ui.openDialog({
      title: `${npcName} - ${npcRole}`,
      body: `<div class="rpg-npc-dialog">
        <span class="rpg-npc-avatar" aria-hidden="true">${escapeHtml(npcName.slice(0, 1))}</span>
        <div><p>${escapeHtml(npc.line || "Halo, Roadster!")}</p>
        <p class="rpg-muted">NPC JETRO CITY - jabatan dan percakapan ini fiktif.</p></div>
      </div>`,
      actions: [
        { label: "Tutup", ghost: true, onClick: NS.ui.closeDialog },
        ...(action ? [{
          label: action,
          onClick: () => { NS.ui.closeDialog(); openPanel(npc.panel); },
        }] : []),
      ],
    });
  }

  const QUIZ_BANK = [
    {
      q: "Apa nama perusahaan yang menginspirasi Jetro Plaza?",
      options: ["Jasa Marga", "Jetro Logistics", "Roadster Bank"],
      answer: 0,
      note: "Jetro Plaza menginterpretasikan Jasa Marga Headquarters sebagai dunia permainan.",
    },
    {
      q: "Apa warna identitas JETRO Roadster?",
      options: ["Merah-Putih", "Biru-Kuning", "Hijau-Emas"],
      answer: 1,
      note: "Biru dan kuning adalah warna utama JETRO Roadster.",
    },
    {
      q: "Apa itu JET Coins?",
      options: ["Uang sungguhan", "Mata uang permainan", "Saham perusahaan nyata"],
      answer: 1,
      note: "JET Coins hanya berlaku di JETRO RPG dan tidak bisa ditukar ke uang nyata.",
    },
    {
      q: "Di mana pintu masuk Hall of Legends?",
      options: ["Di dalam HQ Lobby", "Di Jetro Plaza", "Di Arcade"],
      answer: 1,
      note: "Arch Hall of Memories di sisi timur Jetro Plaza menuju Hall of Legends.",
    },
    {
      q: "Apa yang dilakukan roda harian?",
      options: ["Membagi hadiah acak", "Menukar USD", "Membeli saham"],
      answer: 0,
      note: "Satu putaran per hari. Jackpot 1% memberi hadiah terbesar.",
    },
    {
      q: "Siapa pemegang jabatan fiktif tertinggi?",
      options: ["Intern", "Section Head", "Direktur Utama"],
      answer: 2,
      note: "Dirut adalah puncak jenjang karier fiktif di JETRO RPG.",
    },
  ];

  let knowledgeQuizCache = null;
  let knowledgeQuizCacheAt = 0;
  let quizPending = false;

  async function loadKnowledgeQuiz() {
    if (knowledgeQuizCache && Date.now() - knowledgeQuizCacheAt < 10 * 60 * 1000) {
      return knowledgeQuizCache;
    }
    const rows = await api.rpc("get_quiz_questions", { p_session_id: null });
    const bank = (Array.isArray(rows) ? rows : []).map((row) => ({
      id: row.question_id,
      q: row.question,
      options: Array.isArray(row.options) ? row.options : JSON.parse(row.options || "[]"),
      note: "",
      source: row.source_ref || "",
      session: row.session_title || "",
      dynamic: true,
    })).filter((row) => row.q && row.options.length >= 2);
    if (bank.length) {
      knowledgeQuizCache = bank;
      knowledgeQuizCacheAt = Date.now();
    }
    return bank;
  }

  async function startQuiz(title, text, questAction = "learn") {
    if (quizPending) return;
    quizPending = true;
    let bank = [];
    try {
      bank = await loadKnowledgeQuiz();
    } catch (error) {
      console.warn("Knowledge Hub quiz", error.message);
    }
    quizPending = false;
    if (!bank.length) {
      bank = QUIZ_BANK.map((item) => ({ ...item, dynamic: false, source: "JETRO RPG", session: "Roadster 101" }));
      NS.ui.toast("Bank soal Knowledge Hub belum tersedia. Memakai soal cadangan.", "info");
    }
    const questions = bank.slice().sort(() => Math.random() - 0.5).slice(0, 10);
    const passScore = Math.max(3, Math.ceil(questions.length * 0.6));
    let index = 0;
    let score = 0;
    let answered = false;
    let rewarded = false;
    let host = null;

    const draw = () => {
      if (!host) return;
      if (index >= questions.length) {
        const passed = score >= passScore;
        host.innerHTML = `<div class="rpg-quiz-result">
          <div class="rpg-eyebrow">HASIL ACADEMY - KNOWLEDGE HUB</div>
          <h3>${score} / ${questions.length} benar</h3>
          <p>${passed ? "Materi JMKH sudah kamu kuasai. Progres misi RPG dicatat." : `Butuh minimal ${passScore} benar untuk mencatat progres misi RPG.`}</p>
          <p class="rpg-muted">Reward kuis tetap di JETRO RPG: XP, JET, Career XP, dan misi harian mengikuti aturan server.</p>
          <button type="button" class="rpg-btn" data-quiz-retry>Ulangi</button>
        </div>`;
        if (!rewarded) {
          rewarded = true;
          if (passed) track("interact", questAction);
        }
        host.querySelector("[data-quiz-retry]")?.addEventListener("click", () => {
          index = 0; score = 0; answered = false; rewarded = false; draw();
        });
        NS.audio.sfx(passed ? "quest_complete" : "ui_click");
        return;
      }
      const item = questions[index];
      host.innerHTML = `<div class="rpg-quiz">
        <div class="rpg-quiz-head"><span>Soal ${index + 1} / ${questions.length}</span><b>${score} benar</b></div>
        ${item.session ? `<div class="rpg-quiz-source">${escapeHtml(item.session)}${item.source ? ` - ${escapeHtml(item.source)}` : ""}</div>` : ""}
        <p class="rpg-quiz-question">${escapeHtml(item.q)}</p>
        <div class="rpg-quiz-options">
          ${item.options.map((option, i) => `<button type="button" class="rpg-quiz-option" data-answer="${i}">${escapeHtml(option)}</button>`).join("")}
        </div>
        <div class="rpg-quiz-note"></div>
      </div>`;
      for (const button of host.querySelectorAll("[data-answer]")) {
        button.addEventListener("click", async () => {
          if (answered) return;
          answered = true;
          const pick = Number(button.dataset.answer);
          const picked = item.options[pick];
          for (const option of host.querySelectorAll("[data-answer]")) option.disabled = true;
          let correct = false;
          let correctAnswer = "";
          let explanation = item.note || "";
          if (item.dynamic && item.id) {
            try {
              const result = await api.rpc("check_quiz_answer", { p_question_id: item.id, p_answer: picked });
              correct = !!result?.is_correct;
              correctAnswer = String(result?.correct_answer || "");
              explanation = result?.explanation || explanation;
            } catch (error) {
              NS.ui.toast("Jawaban tidak dapat diperiksa: " + error.message, "error");
            }
          } else {
            correct = pick === item.answer;
            correctAnswer = item.options[item.answer] || "";
          }
          if (correct) score += 1;
          for (const option of host.querySelectorAll("[data-answer]")) {
            const text = option.textContent || "";
            if (correctAnswer && text === correctAnswer) option.classList.add("correct");
            else if (option === button && !correct) option.classList.add("wrong");
          }
          NS.audio.sfx(correct ? "ui_click" : "emote");
          const note = host.querySelector(".rpg-quiz-note");
          if (note) {
            note.innerHTML = `<p>${escapeHtml(explanation || "Jawaban tercatat.")}</p>${item.source ? `<p class="rpg-muted">Sumber: ${escapeHtml(item.source)}</p>` : ""}<button type="button" class="rpg-btn sm" data-quiz-next>${index + 1 === questions.length ? "Lihat Hasil" : "Soal Berikutnya"}</button>`;
            note.querySelector("[data-quiz-next]")?.addEventListener("click", () => {
              index += 1;
              answered = false;
              draw();
            });
          }
        });
      }
    };

    NS.ui.openDialog({
      title: title || "Roadster 101",
      body: `<p class="rpg-muted">${escapeHtml(text || "Sepuluh soal dari Knowledge Hub JMKH. Jawab minimal 60% untuk mencatat progres misi RPG.")}</p><div id="rpgQuiz"></div>`,
      actions: [{ label: "Tutup", ghost: true, onClick: NS.ui.closeDialog }],
      onOpen: (root) => {
        host = root.querySelector("#rpgQuiz");
        draw();
      },
    });
  }

  function startReflex(title, text) {
    const total = 12;
    let hits = 0;
    let active = 0;
    let started = 0;
    let finished = false;
    let host = null;
    let grid = null;
    let status = null;
    const bestKey = "jetro-rpg.reflex.best";
    const best = Number(localStorage.getItem(bestKey) || 0);

    const finish = () => {
      if (finished) return;
      finished = true;
      const ms = Math.max(0, Math.round(performance.now() - started));
      const previous = Number(localStorage.getItem(bestKey) || 0);
      if (!previous || ms < previous) localStorage.setItem(bestKey, String(ms));
      track("interact", "arcade");
      NS.audio.sfx("quest_complete");
      host.innerHTML = `<div class="rpg-reflex-result">
        <div class="rpg-eyebrow">REFLEX RUSH</div>
        <h3>${(ms / 1000).toFixed(2)} detik</h3>
        <p>${!previous || ms < previous ? "Rekor baru!" : `Rekor terbaik: ${(previous / 1000).toFixed(2)} detik.`}</p>
        <button type="button" class="rpg-btn" data-reflex-retry>Main Lagi</button>
      </div>`;
      host.querySelector("[data-reflex-retry]")?.addEventListener("click", () => draw());
    };

    const spawn = () => {
      if (finished) return;
      const cells = grid.querySelectorAll("[data-reflex-cell]");
      cells.forEach((cell) => cell.classList.remove("active"));
      active = Math.floor(Math.random() * total);
      cells[active]?.classList.add("active");
      status.textContent = `${hits} / ${total} target`;
    };

    const draw = () => {
      if (!host) return;
      finished = false;
      hits = 0;
      started = 0;
      host.innerHTML = `<div class="rpg-reflex">
        <div class="rpg-reflex-head"><span>Klik target emas secepat mungkin.</span><b data-reflex-status>0 / ${total} target</b></div>
        <div class="rpg-reflex-grid">${Array.from({ length: total }, (_, i) => `<button type="button" class="rpg-reflex-cell" data-reflex-cell="${i}" aria-label="Target ${i + 1}"></button>`).join("")}</div>
        <p class="rpg-muted">Rekor lokal: ${best ? (best / 1000).toFixed(2) + " detik" : "belum ada"}.</p>
      </div>`;
      grid = host.querySelector(".rpg-reflex-grid");
      status = host.querySelector("[data-reflex-status]");
      for (const cell of grid.querySelectorAll("[data-reflex-cell]")) {
        cell.addEventListener("click", () => {
          if (finished) return;
          if (!started) started = performance.now();
          if (Number(cell.dataset.reflexCell) !== active) {
            cell.classList.add("miss");
            setTimeout(() => cell.classList.remove("miss"), 240);
            return;
          }
          hits += 1;
          NS.audio.sfx("ui_click");
          if (hits >= total) finish();
          else spawn();
        });
      }
      started = 0;
      spawn();
    };

    NS.ui.openDialog({
      title: title || "Reflex Rush",
      body: `<p class="rpg-muted">${escapeHtml(text || "Uji refleksmu di arcade Roadster.")}</p><div id="rpgReflex"></div>`,
      actions: [{ label: "Tutup", ghost: true, onClick: NS.ui.closeDialog }],
      onOpen: (root) => {
        host = root.querySelector("#rpgReflex");
        draw();
      },
    });
  }

  const WAR_LANES = [
    { label: "A", symbol: "1", color: "#3f7a5a" },
    { label: "B", symbol: "2", color: "#2d6ba8" },
    { label: "C", symbol: "3", color: "#d98b1d" },
    { label: "D", symbol: "4", color: "#8a4a5a" },
  ];

  function playGuildWar(run) {
    const tasks = run?.tasks || {};
    const runId = run?.runId;
    const started = performance.now();
    let host = null;
    let phase = 1;
    let seq = [];
    let gates = [];
    let gateIndex = 0;
    let budget = [0, 0, 0];
    let previewTimer = 0;
    let clockTimer = 0;
    const duration = () => Math.max(0, Math.round(performance.now() - started));
    const sequence = Array.isArray(tasks.phase1?.sequence) ? tasks.phase1.sequence : [];
    const vehicles = Array.isArray(tasks.phase2?.vehicles) ? tasks.phase2.vehicles : [];
    const mins = Array.isArray(tasks.phase3?.mins) ? tasks.phase3.mins : [2, 3, 1];

    const clearTimers = () => {
      clearTimeout(previewTimer);
      clearInterval(clockTimer);
    };

    const drawPhase1 = () => {
      phase = 1;
      seq = [];
      let preview = true;
      host.innerHTML = `<div class="rpg-war">
        <div class="rpg-war-head"><span>TAHAP 1 / SIGNAL RELAY</span><b data-war-clock>0.0s</b></div>
        <p class="rpg-muted">Hafalkan lima sinyal. Urutan disembunyikan setelah 3 detik.</p>
        <div class="rpg-war-sequence" id="warSequence">
          ${sequence.map((n, i) => `<span class="rpg-war-signal" data-signal="${n}" style="--lane:${WAR_LANES[n].color}">${WAR_LANES[n].symbol}<small>${i + 1}</small></span>`).join("")}
        </div>
        <div class="rpg-war-lanes" id="warLanes" hidden>
          ${WAR_LANES.map((lane, i) => `<button type="button" class="rpg-war-lane" data-lane="${i}" style="--lane:${lane.color}">${lane.symbol}<small>${lane.label}</small></button>`).join("")}
        </div>
        <p class="rpg-war-progress" id="warSeqProgress">Masukkan 5 sinyal.</p>
      </div>`;
      clockTimer = setInterval(() => {
        const el = host.querySelector("[data-war-clock]");
        if (el) el.textContent = (duration() / 1000).toFixed(1) + "s";
      }, 100);
      previewTimer = setTimeout(() => {
        preview = false;
        const seqEl = host.querySelector("#warSequence");
        const lanesEl = host.querySelector("#warLanes");
        if (seqEl) seqEl.hidden = true;
        if (lanesEl) lanesEl.hidden = false;
        const label = host.querySelector("#warSeqProgress");
        if (label) label.textContent = "Klik sinyal sesuai urutan.";
      }, 3000);
      for (const button of host.querySelectorAll("[data-lane]")) {
        button.addEventListener("click", () => {
          if (preview) return;
          seq.push(Number(button.dataset.lane));
          button.animate?.([{ transform: "scale(.94)" }, { transform: "scale(1)" }], { duration: 120 });
          const label = host.querySelector("#warSeqProgress");
          if (label) label.textContent = `${seq.length} / 5 sinyal.`;
          if (seq.length >= 5) {
            clearTimers();
            drawPhase2();
          }
        });
      }
    };

    const drawPhase2 = () => {
      phase = 2;
      gates = [];
      gateIndex = 0;
      const drawVehicle = () => {
        if (gateIndex >= vehicles.length) { clearTimers(); drawPhase3(); return; }
        const v = vehicles[gateIndex];
        const type = v.type === "ambulance" ? "Ambulans" : v.type === "bus" ? "Bus Kota" : "Truk Logistik";
        host.innerHTML = `<div class="rpg-war">
          <div class="rpg-war-head"><span>TAHAP 2 / TOLL DISPATCH</span><b data-war-clock>${(duration() / 1000).toFixed(1)}s</b></div>
          <p class="rpg-muted">Ambulans ke A. Truk berat (muatan 7+) ke B. Bus dengan escort ke A. Kendaraan lain ke C.</p>
          <div class="rpg-war-vehicle">
            <span class="rpg-chip">Kendaraan ${gateIndex + 1} / ${vehicles.length}</span>
            <h3>${escapeHtml(type)}</h3>
            <p>Muatan ${Number(v.load) || 0}${v.escort ? " - dikawal" : ""}</p>
          </div>
          <div class="rpg-war-gates">
            <button type="button" class="rpg-war-gate a" data-gate="0"><b>A</b><span>Emergency</span></button>
            <button type="button" class="rpg-war-gate b" data-gate="1"><b>B</b><span>Logistics</span></button>
            <button type="button" class="rpg-war-gate c" data-gate="2"><b>C</b><span>Commuter</span></button>
          </div>
          <p class="rpg-war-progress">Pilih gerbang. Tidak ada feedback sampai hasil akhir.</p>
        </div>`;
        for (const button of host.querySelectorAll("[data-gate]")) {
          button.addEventListener("click", () => {
            gates.push(Number(button.dataset.gate));
            gateIndex += 1;
            drawVehicle();
          });
        }
      };
      clockTimer = setInterval(() => {
        const el = host.querySelector("[data-war-clock]");
        if (el) el.textContent = (duration() / 1000).toFixed(1) + "s";
      }, 100);
      drawVehicle();
    };

    const drawPhase3 = () => {
      phase = 3;
      budget = [0, 0, 0];
      const labels = ["Gate", "Patrol", "Command"];
      const render = () => {
        const total = budget.reduce((a, b) => a + b, 0);
        host.innerHTML = `<div class="rpg-war">
          <div class="rpg-war-head"><span>TAHAP 3 / CRISIS BUDGET</span><b data-war-clock>${(duration() / 1000).toFixed(1)}s</b></div>
          <p class="rpg-muted">Bagikan tepat 9 token. Minimum: Gate 2, Patrol 3, Command 1. Salah satu pos harus mendapat 4+ token.</p>
          <div class="rpg-war-budget">
            ${labels.map((label, i) => `<div class="rpg-war-budget-row">
              <div><strong>${label}</strong><small>minimum ${mins[i]}</small></div>
              <div class="rpg-war-stepper">
                <button type="button" data-budget="${i}" data-delta="-1" aria-label="Kurangi ${label}">-</button>
                <b>${budget[i]}</b>
                <button type="button" data-budget="${i}" data-delta="1" aria-label="Tambah ${label}">+</button>
              </div>
            </div>`).join("")}
          </div>
          <div class="rpg-war-total ${total === 9 ? "ok" : ""}">${total} / 9 token terpakai</div>
          <button type="button" class="rpg-btn" data-war-submit ${total === 9 ? "" : "disabled"}>Kirim Operasi</button>
          <p class="rpg-war-progress" id="warSubmitHint">${total === 9 ? "Siap dikirim." : "Total harus tepat 9."}</p>
        </div>`;
        for (const button of host.querySelectorAll("[data-budget]")) {
          button.addEventListener("click", () => {
            const i = Number(button.dataset.budget);
            const delta = Number(button.dataset.delta);
            budget[i] = Math.max(0, Math.min(9, budget[i] + delta));
            render();
          });
        }
        host.querySelector("[data-war-submit]")?.addEventListener("click", async () => {
          const button = host.querySelector("[data-war-submit]");
          if (button) button.disabled = true;
          try {
            const result = await guildWarSubmit(
              runId, { sequence: seq }, { gates }, { budget }, duration()
            );
            clearTimers();
            drawResult(result);
          } catch (error) {
            if (button) button.disabled = false;
          }
        });
      };
      render();
    };

    const drawResult = (result) => {
      const b = result.breakdown || {};
      const bar = (label, value, max) => `<div class="rpg-war-result-row"><span>${label}</span><div class="rpg-progress"><i style="width:${Math.min(100, (value / max) * 100)}%"></i></div><b>${value}/${max}</b></div>`;
      host.innerHTML = `<div class="rpg-war-result">
        <div class="rpg-eyebrow">TOLL CORRIDOR SELESAI</div>
        <h3>${result.score} / 100</h3>
        <p>${result.score >= 80 ? "Operasi bersih. Guild mendapat kontribusi besar." : result.score >= 55 ? "Operasi solid, masih ada ruang untuk memperbaiki rute." : "Operasi berat. Evaluasi sinyal, rute, dan anggaran."}</p>
        ${bar("Signal Relay", Number(b.phase1) || 0, 30)}
        ${bar("Toll Dispatch", Number(b.phase2) || 0, 40)}
        ${bar("Crisis Budget", Number(b.phase3) || 0, 30)}
        ${b.penalty ? `<small class="rpg-muted">Penalti waktu: ${b.penalty} poin.</small>` : ""}
        <div class="rpg-inline-actions">
          <button type="button" class="rpg-btn ghost" data-war-close>Tutup</button>
          <button type="button" class="rpg-btn" data-war-board>Lihat Klasemen</button>
        </div>
      </div>`;
      host.querySelector("[data-war-close]")?.addEventListener("click", NS.ui.closeDialog);
      host.querySelector("[data-war-board]")?.addEventListener("click", () => {
        NS.ui.closeDialog();
        openPanel("guild");
      });
    };

    NS.ui.openDialog({
      title: "Guild War - Toll Corridor",
      wide: true,
      body: `<div class="rpg-muted">Satu run per minggu. Skor terdiri dari tiga tahap; guild terbaik dinilai dari lima run teratas, keragaman divisi, dan run bersih.</div><div id="guildWarHost"></div>`,
      actions: [{ label: "Keluar", ghost: true, onClick: () => { clearTimers(); NS.ui.closeDialog(); } }],
      onOpen: (root) => {
        host = root.querySelector("#guildWarHost");
        drawPhase1();
      },
    });
  }

  function zoneForPosition(x, y) {
    const zones = state.content?.worldZones || {};
    const px = Number(x);
    const py = Number(y);
    if (Number.isFinite(px) && Number.isFinite(py)) {
      for (const [id, zone] of Object.entries(zones)) {
        if (px >= zone.x && px < zone.x + zone.w && py >= zone.y && py < zone.y + zone.h) {
          return { id, name: zone.name || id };
        }
      }
    }
    return { id: "world", name: "Jetro City" };
  }

  function showOnlineRoster() {
    const currentPos = NS.scene.getState?.() || {};
    const currentZone = zoneForPosition(currentPos.x, currentPos.y);
    const people = [...(state.onlinePlayers || [])];
    if (state.character && !people.some((player) => player.id === state.character.id)) {
      people.unshift({
        id: state.character.id,
        name: state.character.name,
        level: state.character.level,
        division_key: state.character.division_key,
        x: currentPos.x,
        y: currentPos.y,
      });
    }
    const groups = new Map();
    for (const person of people) {
      const zone = zoneForPosition(person.x, person.y);
      if (!groups.has(zone.id)) groups.set(zone.id, { name: zone.name, people: [] });
      groups.get(zone.id).people.push(person);
    }
    const zoneIds = [...groups.keys()].sort((a, b) => {
      if (a === currentZone.id) return -1;
      if (b === currentZone.id) return 1;
      return String(groups.get(a).name).localeCompare(String(groups.get(b).name), "id");
    });
    const body = `<p class="rpg-muted">${people.length} Roadster online di Jetro City. Semua berada di peta yang sama; roster menunjukkan distrik masing-masing.</p>
      <div class="rpg-online-roster">
        ${zoneIds.map((zoneId) => `<section class="rpg-card">
          <h4>${escapeHtml(groups.get(zoneId).name)} ${zoneId === currentZone.id ? "? distrikmu" : ""}</h4>
          <div class="rpg-online-list">${groups.get(zoneId).people.map((person) => `
            <div class="rpg-online-row">
              <span><b>${escapeHtml(person.name || "Roadster")}</b><small>Lv ${Number(person.level) || 1} ? ${escapeHtml(person.division_key || "Central")}</small></span>
              ${person.id === state.character?.id ? '<em class="rpg-chip ok">Kamu</em>' : ""}
            </div>`).join("")}</div>
        </section>`).join("")}
      </div>`;
    NS.ui.openDialog({
      title: "Roadster Online",
      body,
      actions: [{ label: "Tutup", ghost: true, onClick: NS.ui.closeDialog }],
    });
  }

  function handleInteract(target) {
    if (!target) {
      NS.ui.toast("Tidak ada yang bisa diinteraksi di dekatmu.", "info");
      return;
    }
    if (target.kind === "npc") { talkNpc(target.npc); return; }
    if (target.kind === "portal") {
      travel(target.portal.to, target.portal.spawn);
      return;
    }
    const data = target.data || {};
    if (data.to) { travel(data.to, data.spawn); return; }
    const type = data.type || "";
    const title = data.title || target.label || "Interaksi";
    const text = data.text || "";
    if (type === "shop") { NS.ui.openPanel("shop"); return; }
    if (type === "guild") { openPanel("guild"); return; }
    if (type === "announcements") { openPanel("announcements"); return; }
    if (type === "learn") {
      startQuiz(title, text, data.quest_action || "learn");
      return;
    }
    if (type === "arcade") {
      startReflex(title, text);
      return;
    }
    if (type === "hq_info" || type === "hq_entrance") {
      track("interact", "hq_info");
      NS.ui.openDialog({
        title,
        body: `<p>${escapeHtml(text || "Kantor Pusat Jasa Marga. Di dalamnya ada lobby, executive floor, dan kantor Dirut.")}</p>`,
        actions: [
          { label: "Tutup", ghost: true, onClick: NS.ui.closeDialog },
          ...(data.to ? [{ label: "Masuk", onClick: () => { NS.ui.closeDialog(); travel(data.to); } }] : []),
        ],
      });
      return;
    }
    if (type === "corporate") {
      const map = { boardroom: "board_meeting", report: "monthly_review", speech: "town_hall", training: "training", dirut_desk: "project_approval" };
      corporate(map[data.quest_action] || data.quest_action || "board_meeting", text);
      return;
    }
    if (type === "dirut_desk") {
      NS.ui.openDialog({
        title,
        body: `<p>${escapeHtml(text || "Meja Direktur Utama.")}</p><div class="rpg-inline-actions">
          <button type="button" class="rpg-btn" data-dialog-act="project_approval">Setujui Proyek Fiktif</button>
          <button type="button" class="rpg-btn ghost" data-dialog-act="report">Review Laporan</button>
          <button type="button" class="rpg-btn ghost" data-dialog-act="sign_documents">Tanda Tangan Dokumen</button>
        </div>`,
        actions: [{ label: "Tutup", ghost: true, onClick: NS.ui.closeDialog }],
        onOpen: (root) => {
          for (const btn of $$("[data-dialog-act]", root)) {
            btn.addEventListener("click", () => {
              NS.ui.closeDialog();
              corporate(btn.dataset.dialogAct, title);
            });
          }
        },
      });
      return;
    }
    if (type === "sit_chair") {
      NS.scene.setSit(true);
      corporate("sit_chair", text);
      return;
    }
    if (type === "sit") {
      NS.scene.setSit(true);
      NS.ui.toast("Duduk santai. Tekan tombol aksi lagi untuk berdiri.", "info");
      NS.ui.openDialog({
        title,
        body: `<p>${escapeHtml(text || "Duduk dan nikmati suasana.")}</p>`,
        actions: [
          { label: "Berdiri", onClick: () => { NS.ui.closeDialog(); NS.scene.setSit(false); } },
          { label: "Tetap duduk", ghost: true, onClick: NS.ui.closeDialog },
        ],
      });
      return;
    }
    if (type === "photo_spot" || data.quest_action === "photo") {
      track("interact", "photo");
      NS.scene.playEmote("wave");
      NS.ui.openDialog({
        title,
        body: `<p>${escapeHtml(text || "Berdiri di bawah arch dan abadikan momen bersama Roadster lain.")}</p><p class="rpg-muted">Gunakan emote Wave atau Dance untuk foto grup.</p>`,
        actions: [{ label: "Siap, foto!", onClick: NS.ui.closeDialog }],
      });
      return;
    }
    if (type === "fountain" || type === "monument" || type === "cafe" || type === "gather" || type === "info") {
      NS.ui.openDialog({
        title,
        body: `<p>${escapeHtml(text || "Sebuah tempat di Jetro City.")}</p>`,
        actions: [{ label: "Tutup", onClick: NS.ui.closeDialog }],
      });
      if (type === "gather") NS.scene.playEmote("wave");
      return;
    }
    if (data.quest_action) track("interact", data.quest_action);
    NS.ui.openDialog({
      title,
      body: `<p>${escapeHtml(text || "Tidak ada yang terjadi.")}</p>`,
      actions: [{ label: "Tutup", onClick: NS.ui.closeDialog }],
    });
  }

  async function dailyBonus() {
    try {
      const result = await api.rpc("rpg_daily_bonus");
      if (result.character) state.character = { ...state.character, ...result.character };
      state.dailySpin = { ...(state.dailySpin || {}), bonusClaimed: true };
      NS.ui.setState(state);
      NS.audio.sfx("level_up");
      NS.ui.toast("Bonus 3 misi harian diterima: Rp 500 + 2 JET + 40 XP.", "success");
      await refresh();
    } catch (error) {
      NS.ui.toast(error.message, "error");
    }
  }

  async function dailySpin() {
    const button = document.querySelector(".rpg-btn.daily");
    if (button) button.disabled = true;
    try {
      const result = await api.rpc("rpg_daily_spin");
      state.character = { ...state.character, ...result.character };
      state.dailySpin = {
        ...(state.dailySpin || {}),
        canSpin: false,
        lastSpin: { prize: result.prize, prize_key: result.prize.key, jackpot: result.jackpot, created_at: new Date().toISOString() },
        nextAt: result.nextAt,
        prizes: result.prizes || state.dailyPrizes,
      };
      NS.ui.setState(state);
      NS.audio.sfx(result.jackpot ? "level_up" : "quest_complete");
      await NS.ui.animateDailyWheel(result.prize.key);
      await refresh();
      const rewards = result.prize.rewards || {};
      const parts = [];
      if (rewards.rupiah) parts.push(api.formatRupiah(rewards.rupiah));
      if (rewards.usd) parts.push(api.formatUsd(rewards.usd));
      if (rewards.jet) parts.push(rewards.jet + " JET");
      if (rewards.xp) parts.push(rewards.xp + " XP");
      if (rewards.career_xp) parts.push(rewards.career_xp + " Career XP");
      if (rewards.item) parts.push("item " + rewards.item);
      if (rewards.title) parts.push("title " + rewards.title);
      NS.ui.openDialog({
        title: result.jackpot ? "?? JACKPOT!" : "Hadiah Harian",
        body: `<div class="rpg-daily-result"><div class="rpg-eyebrow">${result.jackpot ? "1% JACKPOT" : "DAILY SPIN"}</div><h3>${escapeHtml(result.prize.label)}</h3><p>${escapeHtml(parts.join(" ? ") || "Hadiah permainan")}</p><p class="rpg-muted">Hadiah sudah ditambahkan ke karakter. Spin berikutnya tersedia besok.</p></div>`,
        actions: [{ label: "Mantap", onClick: NS.ui.closeDialog }],
      });
    } catch (error) {
      NS.ui.toast(error.message, "error");
      if (button) button.disabled = false;
    }
  }

  async function respawn() {
    if (!state.character) return;
    try { await api.rpc("rpg_enter_room", { p_room_id: state.character.room_id }); } catch (e) {}
    NS.scene.respawn();
    NS.ui.closePanel();
    NS.ui.toast("Kembali ke titik spawn ruangan.", "success");
  }

  async function corporate(action, note = "") {
    try {
      const result = await api.rpc("rpg_corporate_action", { p_action: action, p_note: note || "" });
      if (action === "sit_chair") NS.scene.setSit(true);
      NS.audio.sfx("quest_complete");
      const labels = {
        board_meeting: "Rapat direksi selesai. Notulen fiktif tersimpan.",
        monthly_review: "Performance review fiktif selesai.",
        project_approval: "Proyek fiktif disetujui. Tidak ada proyek nyata yang berubah.",
        emergency: "Simulasi koordinasi darurat selesai.",
        training: "Corporate training selesai.",
        town_hall: "Town hall dimulai. Pengumuman dikirim ke seluruh Roadster.",
        sit_chair: "Kamu duduk di kursi Direktur Utama. The Final Boss.",
        sign_documents: "Dokumen yang sebenarnya tidak perlu ditandatangani telah ditandatangani.",
        motivational_speech: "Pidato motivasi fiktif disampaikan.",
      };
      NS.ui.toast(labels[action] || "Aksi korporat selesai.", "success");
      await refresh();
    } catch (error) {
      NS.ui.toast(error.message, "error");
    }
  }

  const trackRecent = new Map();
  async function track(action, target, options = {}) {
    const key = action + ":" + (target || "");
    const now = Date.now();
    if (!options.force && now - (trackRecent.get(key) || 0) < 1000) return null;
    trackRecent.set(key, now);
    try {
      const result = await api.rpc("rpg_track", { p_action: action, p_target: target || null });
      if (!options.quiet) {
        for (const quest of result?.completed || []) NS.ui.toast("Quest selesai: " + quest.title, "success");
        for (const ach of result?.achievements || []) NS.ui.toast("Achievement: " + ach.title, "success");
      }
      if ((result?.completed || []).length || (result?.achievements || []).length) {
        await refresh();
      }
      return result;
    } catch (error) {
      if (!options.quiet) NS.ui.toast(error.message, "error");
      return null;
    }
  }

  /* ---------------------------------------------------------------------
     Inventory, shop, quests, career
     --------------------------------------------------------------------- */
  async function equip(itemId, color) {
    try {
      await api.rpc("rpg_equip", { p_item_id: itemId, p_color: color || "" });
      const item = state.content.items.find((i) => i.id === itemId);
      const appearance = { ...appearanceOf() };
      if (item) {
        if (item.slot === "face") appearance.face = item.sheet;
        if (item.slot === "hair") { appearance.hair = item.sheet; appearance.hairColor = color || appearance.hairColor; }
        if (item.slot === "top") { appearance.top = item.sheet; appearance.topColor = color || appearance.topColor; }
        if (item.slot === "bottom") { appearance.bottom = item.sheet; appearance.bottomColor = color || appearance.bottomColor; }
        if (item.slot === "shoes") { appearance.shoes = item.sheet; appearance.shoesColor = color || appearance.shoesColor; }
        if (item.slot === "hat") { appearance.hat = item.sheet; appearance.hatColor = color || appearance.hatColor; }
        if (item.slot === "face_acc") appearance.faceAcc = item.sheet;
        if (item.slot === "back") appearance.back = item.sheet;
      }
      await api.rpc("rpg_update_appearance", { p_appearance: appearance });
      state.character.appearance = appearance;
      NS.scene.setAppearance(appearance);
      NS.realtime.updateProfile?.({ appearance });
      NS.audio.sfx("equip");
      NS.ui.toast(item ? item.name + " terpasang." : "Item terpasang.", "success");
      await refresh();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function buy(itemId, color) {
    try {
      await api.rpc("rpg_buy_item", { p_item_id: itemId, p_color: color || "" });
      NS.audio.sfx("purchase");
      NS.ui.toast("Pembelian berhasil.", "success");
      await refresh();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  const claimPending = new Set();
  async function claim(questId) {
    if (!questId || claimPending.has(questId)) return;
    claimPending.add(questId);
    try {
      const result = await api.rpc("rpg_claim_quest", { p_quest_id: questId });
      NS.audio.sfx("level_up");
      NS.ui.toast("Reward quest diterima.", "success");
      await refresh();
    } catch (error) { NS.ui.toast(error.message, "error"); }
    finally { claimPending.delete(questId); }
  }

  async function exchange(side, amount) {
    try {
      if (!(Number(amount) > 0)) { NS.ui.toast("Nominal harus lebih dari nol.", "error"); return; }
      const result = await api.rpc("rpg_exchange", { p_side: side, p_amount: Number(amount) });
      state.character = { ...state.character, ...result.character };
      state.fx = result.fx || state.fx;
      NS.audio.sfx("purchase");
      NS.ui.toast("Penukaran berhasil. Kurs " + api.formatRupiah(result.rate) + "/USD.", "success");
      await refresh();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function trade(ticker, side, shares) {
    try {
      const result = await api.rpc("rpg_trade_stock", { p_ticker: ticker, p_side: side, p_shares: Math.floor(shares) });
      state.character = { ...state.character, ...result.character };
      NS.audio.sfx("purchase");
      NS.ui.toast(`${side === "buy" ? "Beli" : "Jual"} ${shares} ${ticker} berhasil.`, "success");
      await refresh();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function setTitle(key) {
    try {
      const character = await api.rpc("rpg_set_title", { p_title_key: key });
      state.character = { ...state.character, ...character };
      NS.realtime.updateProfile?.({ active_title: character.active_title });
      NS.ui.toast("Title dipasang: " + (state.titleCatalog.find((t) => t.key === key)?.name || key), "success");
      await refresh();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function loadOrg() {
    try {
      state.org = await api.rpc("rpg_org_chart");
      if (state.panel === "career" || state.panel === "guild") NS.ui.refreshPanel();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function loadGuildBoard() {
    try {
      state.guildBoard = await api.rpc("rpg_guild_board");
      if (state.panel === "guild") NS.ui.refreshPanel();
    } catch (error) { console.warn(error.message); }
  }

  async function loadGuild() {
    try {
      const [detail, board, war] = await Promise.all([
        api.rpc("rpg_my_guild"),
        api.rpc("rpg_guild_board"),
        api.rpc("rpg_guild_war_status"),
      ]);
      state.guildDetail = detail || null;
      state.guildBoard = board || [];
      state.guildWar = war || null;
      if (detail) state.guild = { ...(state.guild || {}), ...detail };
      NS.scene.setGuildBanner(detail);
      if (state.panel === "guild") NS.ui.refreshPanel();
    } catch (error) { console.warn(error.message); }
  }

  async function guildJoin(guildId) {
    try {
      await api.rpc("rpg_guild_join", { p_guild_id: guildId });
      NS.audio.sfx("quest_complete");
      NS.ui.toast("Kamu bergabung ke guild.", "success");
      await refresh();
      await loadGuild();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function guildLeave() {
    try {
      await api.rpc("rpg_guild_leave");
      NS.audio.sfx("ui_click");
      NS.ui.toast("Kamu keluar dari guild.", "info");
      await refresh();
      await loadGuild();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function guildRole(characterId, role) {
    try {
      await api.rpc("rpg_guild_set_role", { p_character_id: characterId, p_role: role });
      await loadGuild();
      NS.ui.toast("Role anggota diperbarui.", "success");
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function guildTransfer(characterId) {
    try {
      await api.rpc("rpg_guild_transfer_leader", { p_character_id: characterId });
      await loadGuild();
      NS.ui.toast("Leadership guild dipindahkan.", "success");
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function guildKick(characterId) {
    try {
      await api.rpc("rpg_guild_kick", { p_character_id: characterId });
      await loadGuild();
      NS.ui.toast("Anggota dikeluarkan dari guild.", "info");
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function guildProfile(patch) {
    try {
      const current = state.guildDetail || {};
      await api.rpc("rpg_guild_update_profile", {
        p_motto: patch.motto !== undefined ? patch.motto : (current.motto || ""),
        p_logo_data: patch.logo_data !== undefined ? patch.logo_data : (current.logo_data || ""),
        p_banner_data: patch.banner_data !== undefined ? patch.banner_data : (current.banner_data || ""),
        p_banner_name: patch.banner_name !== undefined ? patch.banner_name : (current.banner_name || ""),
      });
      await loadGuild();
      NS.audio.sfx("purchase");
      NS.ui.toast("Identitas guild disimpan.", "success");
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  function guildPlaceBanner() {
    const guild = state.guildDetail;
    if (!guild?.banner_data) { NS.ui.toast("Upload banner guild dulu.", "error"); return; }
    if (!canManageGuild()) { NS.ui.toast("Hanya leader/officer yang dapat memasang banner.", "error"); return; }
    if (Date.now() - (state.lastGuildBannerAt || 0) < 6000) {
      NS.ui.toast("Banner baru saja dipasang. Tunggu sebentar.", "info");
      return;
    }
    state.lastGuildBannerAt = Date.now();
    const spot = NS.scene.getState() || { x: 0, y: 0 };
    const payload = {
      guildId: guild.id, guildName: guild.name, bannerData: guild.banner_data,
      bannerName: guild.banner_name, duration: 5000, x: spot.x, y: spot.y,
    };
    NS.scene.showGuildBanner(payload);
    NS.realtime.sendGuildBanner(payload);
    NS.audio.sfx("emote");
    NS.ui.toast("Banner guild dipasang selama 5 detik.", "success");
  }

  function canManageGuild() {
    return ["leader", "officer"].includes(state.guildDetail?.member_role || state.guild?.member_role);
  }

  function compressGuildImage(file, maxW, maxH, maxBytes) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
        reject(new Error("File harus PNG, JPEG, atau WebP."));
        return;
      }
      if (file.size > 4 * 1024 * 1024) {
        reject(new Error("Ukuran file maksimal 4 MB."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Gagal membaca file."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Gambar tidak dapat dibaca."));
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = maxW;
          canvas.height = maxH;
          const ctx = canvas.getContext("2d");
          const scale = Math.max(maxW / img.width, maxH / img.height);
          const sw = img.width * scale;
          const sh = img.height * scale;
          ctx.drawImage(img, (maxW - sw) / 2, (maxH - sh) / 2, sw, sh);
          let data = canvas.toDataURL("image/webp", 0.82);
          if (data.length > maxBytes) data = canvas.toDataURL("image/webp", 0.6);
          if (data.length > maxBytes) {
            reject(new Error("Gambar masih terlalu besar setelah dikompres. Pakai file yang lebih kecil."));
            return;
          }
          resolve(data);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function guildUpload(kind, file) {
    try {
      if (!canManageGuild()) throw new Error("Hanya leader/officer yang dapat mengganti identitas guild.");
      const isLogo = kind === "logo";
      const data = await compressGuildImage(file, isLogo ? 160 : 640, isLogo ? 160 : 320, isLogo ? 180000 : 300000);
      await guildProfile(isLogo ? { logo_data: data } : { banner_data: data });
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function guildWarStart() {
    try {
      const run = await api.rpc("rpg_guild_war_start");
      await playGuildWar(run);
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function guildWarSubmit(runId, p1, p2, p3, durationMs) {
    try {
      const result = await api.rpc("rpg_guild_war_submit", {
        p_run_id: runId, p_phase1: p1, p_phase2: p2, p_phase3: p3,
        p_duration_ms: Math.max(15000, Math.round(durationMs)),
      });
      NS.audio.sfx("level_up");
      NS.ui.toast(`Toll Corridor selesai: ${result.score}/100.`, "success");
      await loadGuild();
      return result;
    } catch (error) {
      NS.ui.toast(error.message, "error");
      throw error;
    }
  }

  async function loadLeaderboard(kind = state.leaderboardKind || "level") {
    state.leaderboardKind = kind;
    try {
      state.leaderboard = await api.rpc("rpg_leaderboard", { p_kind: kind, p_limit: 30 });
      if (state.panel === "leaderboard") NS.ui.refreshPanel();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function syncFxRate(showToast = false) {
    try {
      const response = await fetch("https://open.er-api.com/v6/latest/USD", { cache: "no-store" });
      if (!response.ok) throw new Error("API kurs tidak merespons.");
      const data = await response.json();
      const rate = Number(data?.rates?.IDR);
      if (!(rate > 0)) throw new Error("Kurs IDR tidak tersedia.");
      const fx = await api.rpc("rpg_sync_fx_rate", { p_rate: rate, p_source: "open.er-api.com" });
      if (fx) state.fx = fx;
      if (state.panel === "market") NS.ui.refreshPanel();
      if (showToast) NS.ui.toast("Kurs realtime: " + api.formatRupiah(rate) + " / USD.", "success");
      return rate;
    } catch (error) {
      console.warn("fx:", error.message);
      if (showToast) NS.ui.toast("Kurs realtime belum tersedia; memakai kurs server.", "error");
      return null;
    }
  }

  async function marketRefresh() {
    try {
      const snapshot = await api.rpc("rpg_market_refresh");
      if (snapshot?.stocks) state.stocks = snapshot.stocks;
      if (snapshot?.fx) state.fx = snapshot.fx;
      if (state.panel === "market") NS.ui.refreshPanel();
    } catch (error) { console.warn("market:", error.message); }
  }

  function openPanel(name) {
    if (!state.character) return;
    state.panel = name;
    NS.ui.openPanel(name);
    if (name === "career") { loadOrg(); loadGuildBoard(); }
    else if (name === "guild") loadGuild();
    else if (name === "leaderboard") loadLeaderboard(state.leaderboardKind);
    else if (name === "market") { marketRefresh(); syncFxRate(false); }
    else if (name === "chat") { loadChat(true); if (state.dmTarget) loadDm(true); }
    else if (name === "admin") loadAdmin();
    else if (name === "daily") {
      api.rpc("rpg_daily_status").then((status) => {
        state.dailySpin = status;
        state.dailyPrizes = status.prizes || state.dailyPrizes;
        NS.ui.refreshPanel();
      }).catch(() => {});
    }
    else if (name === "achievements" && !state.titleCatalog.length) {
      state.titleCatalog = state.content.titles || [];
    }
  }

  /* ---------------------------------------------------------------------
     Admin
     --------------------------------------------------------------------- */
  async function loadAdmin() {
    if (!api.isAdmin()) return;
    try {
      const [overview, members] = await Promise.all([
        api.rpc("rpg_admin_overview"),
        api.rpc("rpg_admin_search_members", { p_query: state.adminQuery || "" }),
      ]);
      state.adminOverview = overview;
      state.adminMembers = Array.isArray(members) ? members : [];
      if (state.panel === "admin") NS.ui.refreshPanel();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  function adminMember(id) {
    return state.adminMembers.find((m) => m.character_id === id) || { name: "Roadster", character_id: id };
  }

  function openAdminCurrency(id) {
    const member = adminMember(id);
    NS.ui.openDialog({
      title: "Atur Saldo · " + member.name,
      body: `<div class="rpg-form-stack">
        <label class="rpg-field"><span>Mata uang</span><select id="admCurrency"><option value="IDR">Rupiah</option><option value="USD">USD</option><option value="JET">JET</option></select></label>
        <label class="rpg-field"><span>Jumlah baru</span><input id="admAmount" type="number" min="0" step="0.01" value="${member.rupiah ?? 0}"></label>
        <label class="rpg-field"><span>Alasan</span><input id="admReason" type="text" maxlength="200" placeholder="Audit note"></label>
      </div>`,
      actions: [
        { label: "Batal", ghost: true, onClick: NS.ui.closeDialog },
        { label: "Simpan", onClick: async () => {
          try {
            const currency = $("#admCurrency").value;
            const amount = Number($("#admAmount").value);
            const reason = $("#admReason").value;
            await api.rpc("rpg_admin_set_currency", { p_character: id, p_currency: currency, p_amount: amount, p_reason: reason });
            NS.ui.closeDialog();
            NS.ui.toast("Saldo diperbarui.", "success");
            await loadAdmin();
          } catch (error) { NS.ui.toast(error.message, "error"); }
        } },
      ],
    });
  }

  function openAdminRank(id) {
    const member = adminMember(id);
    NS.ui.openDialog({
      title: "Atur Jabatan Fiktif · " + member.name,
      body: `<div class="rpg-form-stack">
        <label class="rpg-field"><span>Rank</span><select id="admRank">${state.careerLevels.map((p) => `<option value="${p.rank}" ${p.rank === member.career_rank ? "selected" : ""}>${p.rank} · ${escapeHtml(p.title)}</option>`).join("")}</select></label>
        <label class="rpg-field"><span>Alasan</span><input id="admReason" type="text" maxlength="200" placeholder="Audit note"></label>
        <p class="rpg-muted">Jabatan hanya untuk roleplay. Tidak mengubah jabatan nyata.</p>
      </div>`,
      actions: [
        { label: "Batal", ghost: true, onClick: NS.ui.closeDialog },
        { label: "Simpan", onClick: async () => {
          try {
            await api.rpc("rpg_admin_set_rank", { p_character: id, p_rank: Number($("#admRank").value), p_reason: $("#admReason").value });
            NS.ui.closeDialog();
            NS.ui.toast("Jabatan fiktif diperbarui.", "success");
            await loadAdmin();
          } catch (error) { NS.ui.toast(error.message, "error"); }
        } },
      ],
    });
  }

  function openAdminBan(id) {
    const member = adminMember(id);
    NS.ui.openDialog({
      title: "Batasi Karakter · " + member.name,
      body: `<div class="rpg-form-stack">
        <label class="rpg-field"><span>Sampai (kosongkan untuk mencabut)</span><input id="admUntil" type="datetime-local"></label>
        <label class="rpg-field"><span>Alasan</span><input id="admReason" type="text" maxlength="200"></label>
      </div>`,
      actions: [
        { label: "Batal", ghost: true, onClick: NS.ui.closeDialog },
        { label: "Simpan", danger: true, onClick: async () => {
          try {
            const value = $("#admUntil").value;
            const until = value ? new Date(value).toISOString() : null;
            await api.rpc("rpg_admin_ban", { p_character: id, p_until: until, p_reason: $("#admReason").value });
            NS.ui.closeDialog();
            NS.ui.toast(until ? "Karakter dibatasi." : "Batasan dicabut.", "success");
            await loadAdmin();
          } catch (error) { NS.ui.toast(error.message, "error"); }
        } },
      ],
    });
  }

  async function adminAnnounce({ title, body, pinned }) {
    try {
      await api.rpc("rpg_admin_announce", { p_title: title, p_body: body, p_kind: "info", p_pinned: !!pinned });
      NS.ui.toast("Pengumuman dikirim.", "success");
      await refresh();
      await loadAdmin();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function adminConfig(values) {
    try {
      for (const [key, raw] of Object.entries(values || {})) {
        let value;
        try { value = JSON.parse(raw); } catch (e) { value = raw; }
        await api.rpc("rpg_admin_set_config", { p_key: key, p_value: value });
      }
      NS.ui.toast("Konfigurasi disimpan.", "success");
      await refresh();
      await loadAdmin();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function adminAction(act, id) {
    if (act === "admin-search") { await adminSearch($("#adminSearch")?.value || ""); return; }
    if (act === "admin-currency") return openAdminCurrency(id);
    if (act === "admin-rank") return openAdminRank(id);
    if (act === "admin-ban") return openAdminBan(id);
  }

  async function adminSearch(query) {
    state.adminQuery = query;
    try {
      const rows = await api.rpc("rpg_admin_search_members", { p_query: query });
      state.adminMembers = Array.isArray(rows) ? rows : [];
      if (state.panel === "admin") NS.ui.refreshPanel();
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  async function deleteMessage(id) {
    try {
      await api.rpc("rpg_moderate_delete_message", { p_message_id: id });
      state.chat = state.chat.filter((m) => m.id !== id);
      NS.ui.setChat(state.chat);
      NS.ui.toast("Pesan dihapus.", "success");
    } catch (error) { NS.ui.toast(error.message, "error"); }
  }

  /* ---------------------------------------------------------------------
     Creator + appearance
     --------------------------------------------------------------------- */
  async function createCharacter(name, appearance) {
    try {
      await api.rpc("rpg_create_character", { p_name: name, p_appearance: appearance });
      creatorOpen = false;
      NS.ui.hideCreator();
      NS.ui.setLoading(0.15, "Menyiapkan karakter…");
      const data = await api.rpc("rpg_bootstrap");
      applyBootstrap(data);
      await startGame();
      NS.audio.sfx("level_up");
      NS.ui.toast("Selamat datang di Jetro City, " + name + "!", "success");
    } catch (error) {
      NS.ui.toast(error.message, "error");
      throw error;
    }
  }

  async function saveAppearance(appearance) {
    try {
      const character = await api.rpc("rpg_update_appearance", { p_appearance: appearance });
      state.character = { ...state.character, ...character };
      NS.ui.hideCreator();
      NS.scene.setAppearance(appearanceOf());
      NS.realtime.updateProfile?.({ appearance: appearanceOf() });
      NS.audio.sfx("equip");
      NS.ui.toast("Penampilan disimpan.", "success");
      await refresh();
    } catch (error) {
      NS.ui.toast(error.message, "error");
      throw error;
    }
  }

  /* ---------------------------------------------------------------------
     Event handlers exposed to the UI
     --------------------------------------------------------------------- */
  const handlers = {
    onPanel: openPanel,
    onCreate: createCharacter,
    onEditAppearance: () => { creatorOpen = true; NS.ui.showCreator("edit", appearanceOf()); },
    onSaveAppearance: saveAppearance,
    onEquip: equip,
    onBuy: buy,
    onClaim: claim,
    onOnlineRoster: showOnlineRoster,
    onExchange: exchange,
    onTrade: trade,
    onSetTitle: setTitle,
    onTravel: travel,
    onChat: sendChat,
    onDmSend: sendDm,
    onOpenDm: openDm,
    onLoadDirectory: () => loadDirectory(),
    onLoadOrg: loadOrg,
    onLeaderboard: loadLeaderboard,
    onEmote: (emote) => NS.scene.playEmote(emote),
    onInteract: () => NS.scene.interact(),
    onRespawn: respawn,
    onDailySpin: dailySpin,
    onDailyBonus: dailyBonus,
    onGuildJoin: guildJoin,
    onGuildLeave: guildLeave,
    onGuildRole: guildRole,
    onGuildTransfer: guildTransfer,
    onGuildKick: guildKick,
    onGuildProfile: guildProfile,
    onGuildUpload: guildUpload,
    onGuildBannerPlace: guildPlaceBanner,
    onGuildWarStart: guildWarStart,
    onDeleteMessage: deleteMessage,
    onAdminDebug: toggleAdminDebug,
    onAdminReconnect: () => { NS.ui.setRealtimeStatus(false); NS.realtime.forceReconnect?.().catch(() => connectRealtime()); },
    onAdminAction: adminAction,
    onAdminSearch: adminSearch,
    onAdminAnnounce: adminAnnounce,
    onAdminConfig: adminConfig,
    onLogout: () => api.logout(),
  };

  /* ---------------------------------------------------------------------
     Panel extras (settings, dialogs)
     --------------------------------------------------------------------- */
  document.addEventListener("rpg:panel-rendered", (event) => {
    if (event.detail !== "settings") return;
    const settings = state.settings;
    $("#musicVolume")?.addEventListener("input", (e) => { NS.audio.setMusic(e.target.value); });
    $("#sfxVolume")?.addEventListener("input", (e) => { NS.audio.setSfx(e.target.value); });
    $("#muteAll")?.addEventListener("change", (e) => { NS.audio.setMuted(e.target.checked); });
    $("#bgmToggle")?.addEventListener("change", (e) => { NS.audio.setBgm(e.target.checked); });
    syncAudioPop();
    $("#controlMode")?.addEventListener("change", (e) => { state.settings.controlMode = e.target.value; saveSettings(); applySettings(); });
    $("#promptShape")?.addEventListener("change", (e) => {
      state.settings.promptShape = ["pill", "box", "circle"].includes(e.target.value) ? e.target.value : "pill";
      saveSettings();
      applySettings();
    });
    $("#worldMode")?.addEventListener("change", (e) => {
      state.settings.sharedWorld = e.target.value !== "rooms";
      saveSettings();
      applySettings();
      if (state.settings.sharedWorld && state.character?.room_id !== "world") {
        travel("world").catch(() => {});
      }
      NS.ui.toast(
        state.settings.sharedWorld ? "Dunia bersama aktif. Semua online di Jetro City." : "Mode jelajah ruangan aktif.",
        "info",
      );
    });
    $("#showJoystick")?.addEventListener("change", (e) => { state.settings.showJoystick = e.target.checked; saveSettings(); applySettings(); });
    $("#reduceMotion")?.addEventListener("change", (e) => { state.settings.reduceMotion = e.target.checked; saveSettings(); applySettings(); });
    $("#showFps")?.addEventListener("change", (e) => { state.settings.showFps = e.target.checked; saveSettings(); applySettings(); });
    $("#adminDebug")?.addEventListener("change", (e) => { state.settings.debug = e.target.checked; saveSettings(); applySettings(); });
  });

  function bindDebugControls() {
    $("#debugUnstick")?.addEventListener("click", () => { NS.scene.respawn(); NS.ui.toast("Karakter dikembalikan ke spawn ruangan.", "info"); });
    $("#debugSpawn")?.addEventListener("click", () => { NS.scene.respawn(); NS.ui.toast("Ke spawn ruangan.", "info"); });
    $("#debugReconnect")?.addEventListener("click", () => { NS.ui.setRealtimeStatus(false); NS.realtime.forceReconnect?.().catch(() => connectRealtime()); });
    $("#debugReloadApp")?.addEventListener("click", () => {
      const url = new URL(location.href);
      url.searchParams.set("v", String(Date.now()));
      location.replace(url.toString());
    });
    $("#debugEditCollision")?.addEventListener("click", toggleCollisionEdit);
    $("#debugSaveCollision")?.addEventListener("click", saveCollisionEdits);
    $("#debugReloadCollision")?.addEventListener("click", reloadCollisionEdits);
    $("#debugClearCollision")?.addEventListener("click", clearCollisionEdits);
    $("#debugClose")?.addEventListener("click", () => { state.settings.debug = false; saveSettings(); applySettings(); });
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /* ---------------------------------------------------------------------
     Boot
     --------------------------------------------------------------------- */
  async function boot() {
    if (booted) return;
    booted = true;
    const envIssue = api.envError();
    if (envIssue) { showLogin(envIssue); return; }
    try {
      NS.ui.setLoading(0.02, "Memuat konten JETRO RPG…");
      const { content, manifest } = await api.loadContent();
      state.content = content;
      state.manifest = manifest;
      NS.avatar.setContent(content);
      await NS.avatar.load(content);
      applySettings();
      bindGate();
      const session = api.readSession();
      if (!session) { NS.ui.hideLoading(); showLogin(); return; }
      const valid = await validateExistingSession();
      if (!valid) { NS.ui.hideLoading(); return; }
      await enterGame(state.profile);
    } catch (error) {
      NS.ui.hideLoading();
      showLogin("Gagal memuat JETRO RPG: " + (error.message || error));
      console.error(error);
    }
  }

  function syncAudioPop() {
    const audio = NS.audio.get();
    const music = $("#audioMusic");
    const sfx = $("#audioSfx");
    if (music) { music.value = Math.round(audio.music * 100); $("#audioMusicOut").textContent = Math.round(audio.music * 100) + "%"; }
    if (sfx) { sfx.value = Math.round(audio.sfx * 100); $("#audioSfxOut").textContent = Math.round(audio.sfx * 100) + "%"; }
    if ($("#audioBgm")) $("#audioBgm").checked = audio.bgm !== false;
    if ($("#audioMute")) $("#audioMute").checked = !!audio.muted;
  }

  function openAudioPop() {
    NS.audio.unlock();
    syncAudioPop();
    $("#rpgAudioPop").hidden = false;
    $("#hudAudioBtn").setAttribute("aria-expanded", "true");
  }
  function closeAudioPop() {
    $("#rpgAudioPop").hidden = true;
    $("#hudAudioBtn").setAttribute("aria-expanded", "false");
  }

  function bindAudioPop() {
    $("#hudAudioBtn")?.addEventListener("click", () => {
      if ($("#rpgAudioPop").hidden) openAudioPop(); else closeAudioPop();
    });
    $("#rpgAudioClose")?.addEventListener("click", closeAudioPop);
    $("#audioMusic")?.addEventListener("input", (e) => {
      NS.audio.setMusic(Number(e.target.value) / 100);
      $("#audioMusicOut").textContent = e.target.value + "%";
    });
    $("#audioSfx")?.addEventListener("input", (e) => {
      NS.audio.setSfx(Number(e.target.value) / 100);
      $("#audioSfxOut").textContent = e.target.value + "%";
    });
    $("#audioSfx")?.addEventListener("change", () => NS.audio.sfx("ui_click"));
    $("#audioBgm")?.addEventListener("change", (e) => NS.audio.setBgm(e.target.checked));
    $("#audioMute")?.addEventListener("change", (e) => NS.audio.setMuted(e.target.checked));
    $("#audioTest")?.addEventListener("click", () => { NS.audio.unlock(); NS.audio.sfx("quest_complete"); });
    $("#audioFullSettings")?.addEventListener("click", () => { closeAudioPop(); openPanel("settings"); });
    document.addEventListener("pointerdown", (event) => {
      if ($("#rpgAudioPop").hidden) return;
      if (event.target.closest("#rpgAudioPop") || event.target.closest("#hudAudioBtn")) return;
      closeAudioPop();
    }, true);
  }

  function bindGate() {
    const form = $("#rpgLoginForm");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const email = $("#rpgEmail").value.trim();
        const password = $("#rpgPass").value;
        const btn = $("#rpgLoginBtn");
        btn.disabled = true;
        NS.ui.setGateError("");
        try {
          const { profile } = await api.login(email, password);
          if (!profile || profile.status !== "approved" || profile.active === false) {
            showPending(profile);
            return;
          }
          state.profile = profile;
          await enterGame(profile);
        } catch (error) {
          NS.ui.setGateError(error.message || "Gagal masuk.");
        } finally {
          btn.disabled = false;
        }
      });
    }
    $("#rpgPendingRetry")?.addEventListener("click", async () => {
      NS.ui.hideLoading();
      const valid = await validateExistingSession();
      if (valid) await enterGame(state.profile);
    });
    $("#rpgPendingLogout")?.addEventListener("click", () => api.logout());
    $("#rpgDrawerClose")?.addEventListener("click", () => {});
    bindAudioPop();
    bindDebugControls();
  }

  window.addEventListener("resize", () => applySettings());
  window.addEventListener("online", () => {
    if (!state.character) return;
    connectRealtime().catch(() => {});
  });
  document.addEventListener("pointerdown", () => NS.audio.unlock(), { once: true, capture: true });
  document.addEventListener("keydown", () => NS.audio.unlock(), { once: true, capture: true });
  document.addEventListener("DOMContentLoaded", boot);
  if (document.readyState !== "loading") boot();
})();
