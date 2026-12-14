/* JETRO RPG — DOM UI, panels, character creator and mobile controls. */
(function () {
  "use strict";
  const NS = window.JetroRPG = window.JetroRPG || {};
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtRp = (v) => NS.api.formatRupiah(v);
  const fmtUsd = (v) => NS.api.formatUsd(v);
  const fmtNum = (v) => NS.api.formatNumber(v);
  const fmtCompact = (v) => NS.api.formatCompact(v);
  const portraitRegistry = new Map();
  let state = null;
  let handlers = {};
  let panel = "";
  let dailyAutoScroll = false;
  let dialog = null;
  let creator = null;
  let chatTab = "room";
  let dmTarget = "";
  let lastChatCount = 0;
  let mounted = false;

  function sessionRole() { return NS.api.readSession()?.role || ""; }
  function isAdmin() { return ["owner", "admin"].includes(sessionRole()); }
  let realtimeOk = true;
  function setRealtimeStatus(ok) {
    realtimeOk = !!ok;
    const el = document.getElementById("hudOnline");
    if (!el) return;
    el.classList.toggle("down", !realtimeOk);
    el.title = realtimeOk
      ? "Lihat daftar Roadster online ? Realtime tersambung"
      : "Lihat daftar Roadster online ? Realtime terputus - mencoba menyambung ulang";
    const label = el.querySelector("b");
    if (label) el.innerHTML = `<i></i><b>${label.textContent}</b> ${realtimeOk ? "online" : "reconnecting"}`;
    const dbg = document.getElementById("debugRealtime");
    if (dbg) { dbg.textContent = ok ? "connected" : "reconnecting"; dbg.style.color = ok ? "#6ee7a8" : "#f08a8a"; }
  }

  function divisionName(key) {
    return state?.divisions?.find((d) => d.key === key)?.name
      || state?.content?.divisions?.find((d) => d.key === key)?.name || key || "Central";
  }
  function positionTitle(rank) {
    return state?.careerLevels?.find((p) => p.rank === rank)?.title || "Intern";
  }
  function itemById(id) { return state?.content?.items?.find((i) => i.id === id) || null; }
  function itemBySheet(sheet) { return state?.content?.items?.find((i) => i.sheet === sheet) || null; }
  function titleName(key) {
    return state?.titleCatalog?.find((t) => t.key === key)?.name || key || "";
  }
  function rarityClass(r) { return "rarity-" + esc(r || "common"); }
  function slotLabel(slot) {
    return ({ face: "Wajah", hair: "Rambut", top: "Atasan", bottom: "Bawahan", shoes: "Sepatu", hat: "Topi", face_acc: "Aksesori", back: "Tas", effect: "Efek" })[slot] || slot;
  }
  function appearanceOf() {
    return NS.avatar.appearanceForCharacter(state.character, state.equipment);
  }
  function xpForLevel(level) {
    const row = state?.content?.levels?.find((l) => l.level === level);
    return row ? row.total_xp : 0;
  }
  function periodKey(period) {
    // The server resets daily/weekly periods on Jakarta time (UTC+7), not the
    // viewer's local timezone. Keep the client key aligned with the SQL.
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
  function paletteForSlot(slot) {
    const a = state?.content?.avatar;
    if (!a) return [];
    if (slot === "hair") return a.hairColors || [];
    if (slot === "shoes") return a.shoeColors || [];
    if (slot === "hat") return a.hatColors || [];
    return a.clothColors || [];
  }
  function hexFor(slot, colorId) {
    const list = slot === "hair" ? state.content.avatar.hairColors
      : slot === "shoes" ? state.content.avatar.shoeColors
        : slot === "hat" ? state.content.avatar.hatColors
          : state.content.avatar.clothColors;
    return list.find((c) => c.id === colorId)?.hex || "#f4f4f0";
  }

  function registerAvatar(key, appearance) {
    portraitRegistry.set(key, appearance);
    return key;
  }
  function avatarCanvas(key, cls = "rpg-avatar") {
    return `<canvas class="${cls}" data-avatar-key="${esc(key)}" width="96" height="144" aria-hidden="true"></canvas>`;
  }
  function hydratePortraits(root = document) {
    for (const canvas of $$("canvas[data-avatar-key]", root)) {
      const appearance = portraitRegistry.get(canvas.dataset.avatarKey);
      if (appearance) NS.avatar.renderPortrait(canvas, appearance, { scale: Math.max(2, Math.floor(canvas.width / 32)) });
    }
  }

  /* ---------------------------------------------------------------------
     HUD
     --------------------------------------------------------------------- */
  function renderHUD() {
    if (!state?.character) return;
    const c = state.character;
    $("#hudRoomName").textContent = state.room?.name || "Jetro Plaza";
    $("#hudRoomSub").textContent = state.room?.subtitle || "JETRO CITY";
    $("#chatRoomLabel").textContent = (state.room?.name || "Plaza").replace(/^Jetro /, "");
    $("#hudRupiah").textContent = fmtNum(c.rupiah);
    $("#hudUsd").textContent = fmtUsd(c.usd);
    $("#hudJet").textContent = fmtNum(c.jet);
    $("#hudCharName").textContent = c.name;
    $("#hudDivision").textContent = divisionName(c.division_key);
    $("#hudRank").textContent = positionTitle(c.career_rank);
    $("#hudTitle").textContent = c.active_title ? titleName(c.active_title) : positionTitle(c.career_rank);
    $("#hudLevel").textContent = c.level;
    const current = xpForLevel(c.level);
    const next = xpForLevel(c.level + 1) || current + 100;
    const pct = Math.max(0, Math.min(100, ((c.xp - current) / Math.max(1, next - current)) * 100));
    $("#hudXpBar").style.width = pct + "%";
    $("#hudPlayerCard").setAttribute("title", `${c.name} · ${divisionName(c.division_key)} · ${positionTitle(c.career_rank)}`);
    const portrait = $("#hudPortrait");
    if (portrait) {
      const key = registerAvatar("me", appearanceOf());
      NS.avatar.renderPortrait(portrait, appearanceOf(), { scale: 2 });
    }
    const canSpin = !!state.dailySpin?.canSpin;
    const dailyRemaining = dailyMissionRows().filter((m) => !m.claimed).length;
    for (const id of ["toolbarDailyBadge", "drawerDailyBadge"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.hidden = dailyRemaining === 0 && !canSpin;
      el.textContent = canSpin ? "!" : (dailyRemaining > 9 ? "9+" : String(dailyRemaining));
      el.title = `${dailyRemaining} misi harian belum selesai${canSpin ? " · spin harian tersedia" : ""}`;
    }
    const completed = questRows().filter((q) => q.completed && !q.claimed).length;
    const badge = $("#toolbarQuestBadge");
    badge.hidden = completed === 0;
    badge.textContent = completed > 9 ? "9+" : String(completed);
    $("#toolbarAdmin").hidden = !isAdmin();
    $("#drawerAdmin").hidden = !isAdmin();
    $("#drawerAdminLink").hidden = !isAdmin();
    const pinned = (state.announcements || []).find((a) => a.active !== false);
    const ticker = $("#rpgTicker");
    if (pinned && !sessionStorage.getItem("jetro-rpg.ticker.closed")) {
      ticker.hidden = false;
      $("#rpgTickerText").textContent = pinned.title + " — " + pinned.body;
    } else {
      ticker.hidden = true;
    }
  }

  function renderDrawerProfile() {
    if (!state?.character) return;
    const c = state.character;
    const key = registerAvatar("drawer", appearanceOf());
    $("#rpgDrawerProfile").innerHTML = `
      ${avatarCanvas(key, "rpg-drawer-avatar")}
      <div>
        <strong>${esc(c.name)}</strong>
        <small>${esc(divisionName(c.division_key))} · ${esc(positionTitle(c.career_rank))}</small>
        <span>Level ${c.level} · ${esc(c.active_title ? titleName(c.active_title) : "Fresh Grad")}</span>
      </div>`;
    hydratePortraits($("#rpgDrawerProfile"));
  }

  /* ---------------------------------------------------------------------
     Toasts, prompts, room intro
     --------------------------------------------------------------------- */
  function toast(message, kind = "info") {
    const stack = $("#rpgToasts");
    if (!stack) return;
    const el = document.createElement("div");
    el.className = "rpg-toast " + kind;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 320); }, 3400);
    if (kind === "success") NS.audio.sfx("quest_complete");
    else if (kind === "error") NS.audio.sfx("ui_click");
  }

  function setOnline(count) {
    const el = $("#hudOnline");
    if (el) el.innerHTML = `<i></i><b>${Math.max(1, count)}</b> ${realtimeOk ? "online" : "reconnecting"}`;
  }

  function showRoomIntro(room, spawn) {
    const el = $("#rpgRoomIntro");
    if (!el || !room) return;
    $("#rpgRoomIntroName").textContent = room.name;
    $("#rpgRoomIntroSub").textContent = room.kind === "executive" ? "EXECUTIVE FLOOR" : "JETRO CITY";
    $("#rpgRoomIntroText").textContent = room.intro || "";
    el.hidden = false;
    el.classList.remove("show");
    void el.offsetWidth;
    el.classList.add("show");
    const ticker = $("#rpgTicker");
    if (ticker) ticker.hidden = true;
    clearTimeout(showRoomIntro.timer);
    showRoomIntro.timer = setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => { el.hidden = true; }, 500);
      renderHUD();
    }, 3000);
  }

  function showPrompt(target) {
    const prompt = $("#rpgActionPrompt");
    if (!prompt) return;
    if (!target) { prompt.hidden = true; prompt.removeAttribute("title"); return; }
    $("#rpgActionLabel").textContent = target.label;
    prompt.title = target.label;
    prompt.setAttribute("aria-label", target.label);
    prompt.hidden = false;
  }

  /* ---------------------------------------------------------------------
     Panel shell
     --------------------------------------------------------------------- */
  function openPanel(name, data = {}) {
    panel = name;
    state.panelData = data;
    $("#rpgPanelScrim").hidden = false;
    $("#rpgPanel").hidden = false;
    document.body.classList.add("rpg-panel-open");
    $("#rpgPanelEyebrow").textContent = data.eyebrow || "JETRO RPG";
    $("#rpgPanelTitle").textContent = data.title || panelTitle(name);
    const tabs = $("#rpgPanelTabs");
    tabs.hidden = true;
    tabs.innerHTML = "";
    $("#rpgPanelBody").innerHTML = `<div class="rpg-loading-inline">Memuat…</div>`;
    $("#rpgPanelBody").scrollTop = 0;
    dailyAutoScroll = name === "daily" && !state.dailySpin?.canSpin;
    renderPanel();
    NS.audio.sfx("ui_click");
  }
  function closePanel() {
    panel = "";
    state.panelData = null;
    $("#rpgPanelScrim").hidden = true;
    $("#rpgPanel").hidden = true;
    document.body.classList.remove("rpg-panel-open");
    $("#rpgPanelBody").innerHTML = "";
  }
  function panelTitle(name) {
    return ({
      character: "Karakter", inventory: "Inventory", shop: "Roadster Boutique", quests: "Quest & Misi",
      daily: "Misi Harian & Spin",
      career: "Karier & Org Chart", guild: "Guild", market: "Jetro Exchange",
      leaderboard: "Leaderboard", achievements: "Achievement & Title", map: "Peta Jetro City",
      chat: "Chat & Private Message", settings: "Pengaturan", admin: "Admin Control Center",
      announcements: "Pengumuman", profile: "Profil Roadster",
    })[name] || "JETRO RPG";
  }

  function renderPanel() {
    const body = $("#rpgPanelBody");
    if (!body) return;
    const keepScroll = body.scrollTop;
    if (panel === "character") body.innerHTML = viewCharacter();
    else if (panel === "inventory") body.innerHTML = viewInventory();
    else if (panel === "shop") body.innerHTML = viewShop();
    else if (panel === "quests") body.innerHTML = viewQuests();
    else if (panel === "daily") body.innerHTML = viewDaily();
    else if (panel === "career") body.innerHTML = viewCareer();
    else if (panel === "guild") body.innerHTML = viewGuild();
    else if (panel === "market") body.innerHTML = viewMarket();
    else if (panel === "leaderboard") body.innerHTML = viewLeaderboard();
    else if (panel === "achievements") body.innerHTML = viewAchievements();
    else if (panel === "map") body.innerHTML = viewMap();
    else if (panel === "chat") body.innerHTML = viewChat();
    else if (panel === "settings") body.innerHTML = viewSettings();
    else if (panel === "admin") body.innerHTML = viewAdmin();
    else if (panel === "announcements") body.innerHTML = viewAnnouncements();
    else if (panel === "profile") body.innerHTML = viewProfile(state.panelData?.character);
    else body.innerHTML = `<div class="rpg-empty">Panel belum tersedia.</div>`;
    hydratePortraits(body);
    if (panel === "shop") hydrateShopPreviews(body);
    if (panel === "market") drawSparklines(body);
    if (panel === "daily") {
      drawDailyWheel(body);
      if (dailyAutoScroll) {
        dailyAutoScroll = false;
        requestAnimationFrame(() => {
          const board = body.querySelector(".rpg-daily-board");
          if (!board) return;
          body.scrollTop = board.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
        });
      }
    }
    if (panel === "chat") scrollChat();
    if (panel === "creator" || panel === "shop") { /* no-op */ }
    bindPanelForms(body);
    if (!dailyAutoScroll) body.scrollTop = keepScroll;
    document.dispatchEvent(new CustomEvent("rpg:panel-rendered", { detail: panel }));
  }

  /* ---------------------------------------------------------------------
     Character
     --------------------------------------------------------------------- */
  function viewCharacter() {
    const c = state.character;
    const key = registerAvatar("character", appearanceOf());
    const nextRank = state.careerLevels?.find((p) => p.rank === c.career_rank + 1);
    const currentRank = state.careerLevels?.find((p) => p.rank === c.career_rank);
    const ownedTitles = (state.titles || []).map((t) => state.titleCatalog?.find((x) => x.key === t.title_key)).filter(Boolean);
    const achievements = (state.achievements || []).map((a) => state.content.achievements.find((x) => x.id === a.achievement_id)).filter(Boolean);
    const equipment = (state.equipment || []).map((e) => {
      const item = itemById(e.item_id);
      return item ? `<li><span>${esc(item.name)}</span><em>${esc(slotLabel(item.slot))}</em></li>` : "";
    }).join("");
    return `
      <div class="rpg-profile-hero">
        <div class="rpg-profile-avatar">${avatarCanvas(key, "rpg-portrait-lg")}</div>
        <div class="rpg-profile-copy">
          <div class="rpg-eyebrow">ROADSTER PROFILE</div>
          <h3>${esc(c.name)} <span class="rpg-chip">Lv ${c.level}</span></h3>
          <p>${esc(divisionName(c.division_key))} · <b>${esc(currentRank?.title || positionTitle(c.career_rank))}</b></p>
          <p class="rpg-muted">${esc(c.active_title ? titleName(c.active_title) : "Fresh Grad")} · ${fmtNum(c.xp)} XP · ${fmtNum(c.career_xp)} Career XP</p>
          <div class="rpg-inline-actions">
            <button type="button" class="rpg-btn" data-act="edit-appearance">Ubah Penampilan</button>
            <button type="button" class="rpg-btn ghost" data-act="open-titles">Ganti Title</button>
          </div>
          ${nextRank ? `<div class="rpg-next-rank">Menuju <b>${esc(nextRank.title)}</b>: ${fmtNum(Math.max(0, nextRank.career_xp - c.career_xp))} Career XP lagi.</div>` : `<div class="rpg-next-rank">Jenjang tertinggi: <b>Direktur Utama</b> (fiktif).</div>`}
        </div>
      </div>
      <div class="rpg-grid-2">
        <section class="rpg-card">
          <h4>Equipment</h4>
          <ul class="rpg-list">${equipment || '<li class="rpg-muted">Belum ada equipment.</li>'}</ul>
        </section>
        <section class="rpg-card">
          <h4>Career</h4>
          <div class="rpg-stat-row"><span>Jabatan fiktif</span><b>${esc(positionTitle(c.career_rank))}</b></div>
          <div class="rpg-stat-row"><span>Career Rank</span><b>${c.career_rank} / ${state.careerLevels?.length || 9}</b></div>
          <div class="rpg-stat-row"><span>Guild</span><b>${esc(state.guild?.name || "Roadster Central")}</b></div>
          <div class="rpg-stat-row"><span>JET Coins</span><b>${fmtNum(c.jet)}</b></div>
        </section>
      </div>
      <section class="rpg-card">
        <h4>Achievement <span class="rpg-chip">${achievements.length}</span></h4>
        <div class="rpg-achievement-strip">
          ${achievements.length ? achievements.map((a) => `<span class="rpg-achievement-pill" title="${esc(a.description)}">${esc(a.title)}</span>`).join("") : '<span class="rpg-muted">Belum ada achievement.</span>'}
        </div>
      </section>
      <p class="rpg-disclaimer">Jabatan, Rupiah, USD, saham, dan laporan di JETRO RPG adalah fiksi permainan. Tidak mengubah jabatan atau data karyawan nyata.</p>`;
  }

  function viewProfile(character) {
    if (!character) return `<div class="rpg-empty">Profil tidak tersedia.</div>`;
    const key = registerAvatar("profile-" + character.id, character.appearance || NS.avatar.defaults());
    return `
      <div class="rpg-profile-hero">
        <div class="rpg-profile-avatar">${avatarCanvas(key, "rpg-portrait-lg")}</div>
        <div class="rpg-profile-copy">
          <div class="rpg-eyebrow">ROADSTER DIRECTORY</div>
          <h3>${esc(character.name)}</h3>
          <p>${esc(divisionName(character.division_key))} · <b>${esc(positionTitle(character.career_rank))}</b></p>
          <p class="rpg-muted">Level ${character.level} · ${esc(character.active_title ? titleName(character.active_title) : "Roadster")}</p>
          <div class="rpg-inline-actions">
            <button type="button" class="rpg-btn" data-act="dm" data-id="${esc(character.character_id || character.id)}">Kirim Pesan</button>
          </div>
        </div>
      </div>`;
  }

  /* ---------------------------------------------------------------------
     Inventory / shop
     --------------------------------------------------------------------- */
  function ownedKey(itemId, color) { return itemId + "|" + (color || ""); }
  function ownedSet() {
    return new Set((state.inventory || []).map((i) => ownedKey(i.item_id, i.color)));
  }
  function equippedBySlot(slot) {
    return (state.equipment || []).find((e) => e.slot === slot);
  }

  function previewAppearance(item, color) {
    const a = { ...appearanceOf() };
    if (!item) return a;
    const slotKey = { face: "face", hair: "hair", top: "top", bottom: "bottom", shoes: "shoes", hat: "hat", face_acc: "faceAcc", back: "back" }[item.slot];
    if (!slotKey) return a;
    a[slotKey] = item.sheet;
    const colorKey = { hair: "hairColor", top: "topColor", bottom: "bottomColor", shoes: "shoesColor", hat: "hatColor" }[item.slot];
    if (colorKey && item.tintable && color) a[colorKey] = color;
    return a;
  }

  function hydrateShopPreviews(root) {
    for (const canvas of $$("canvas[data-shop-preview]", root)) {
      const item = itemById(canvas.dataset.shopPreview);
      if (!item) continue;
      const color = item.tintable ? (item.defaultColor || paletteForSlot(item.slot)[0]?.id || "") : "";
      NS.avatar.renderPortrait(canvas, previewAppearance(item, color), { scale: 3 });
    }
  }

  function itemCard(item, opts = {}) {
    const equipped = equippedBySlot(item.slot)?.item_id === item.id;
    const owned = opts.owned;
    return `
      <button type="button" class="rpg-item-card ${rarityClass(item.rarity)} ${equipped ? "equipped" : ""}" data-act="${opts.action || "item-open"}" data-id="${esc(item.id)}">
        <span class="rpg-item-slot">${esc(slotLabel(item.slot))}</span>
        <strong>${esc(item.name)}</strong>
        <small>${esc(item.rarity)}${item.tintable ? " · warna" : ""}</small>
        <em>${owned ? (equipped ? "Terpasang" : "Dimiliki") : (item.price ? (item.currency === "IDR" ? fmtRp(item.price) : item.currency === "USD" ? fmtUsd(item.price) : item.price + " JET") : "Gratis")}</em>
      </button>`;
  }

  function viewInventory() {
    const owned = state.inventory || [];
    const rows = owned.map((row) => itemById(row.item_id)).filter(Boolean);
    const slots = ["top", "bottom", "shoes", "hair", "face", "hat", "face_acc", "back", "effect"];
    return `
      <div class="rpg-toolbar-line">
        <div class="rpg-tabs" data-tabs="inventory">
          <button type="button" class="active" data-inv-slot="all">Semua</button>
          ${slots.map((s) => `<button type="button" data-inv-slot="${s}">${esc(slotLabel(s))}</button>`).join("")}
        </div>
        <button type="button" class="rpg-btn" data-panel="shop">Buka Butik</button>
      </div>
      <div class="rpg-item-grid" id="inventoryGrid">
        ${rows.length ? rows.map((item) => itemCard(item, { owned: true, action: "equip-open" })).join("") : '<div class="rpg-empty">Belum ada item. Buka butik untuk koleksi pertama.</div>'}
      </div>
      <p class="rpg-muted">Equip item dari inventory, lalu atur warnanya. Item tintable memakai palet JMKH.</p>`;
  }

  function viewShop() {
    const owned = ownedSet();
    const items = (state.content.items || []).filter((i) => i.active !== false);
    const shopItems = items.filter((i) => i.price > 0 || i.id === "top_executive");
    return `
      <div class="rpg-shop-head">
        <div><div class="rpg-eyebrow">ROADSTER BOUTIQUE</div><p>Belanja kosmetik dengan Rupiah, USD, atau JET Coins. Semua harga fiktif.</p></div>
        <div class="rpg-shop-balance">${fmtRp(state.character.rupiah)} · ${fmtUsd(state.character.usd)} · ${fmtNum(state.character.jet)} JET</div>
      </div>
      <div class="rpg-item-grid">
        ${shopItems.map((item) => {
          const isOwned = [...owned].some((k) => k.startsWith(item.id + "|"));
          const locked = state.character.level < item.unlockLevel || state.character.career_rank < item.careerRank;
          return `<button type="button" class="rpg-item-card shop ${rarityClass(item.rarity)} ${isOwned ? "owned" : ""} ${locked ? "locked" : ""}" data-act="${isOwned ? "item-owned" : "buy-open"}" data-id="${esc(item.id)}">
            <canvas class="rpg-shop-preview" data-shop-preview="${esc(item.id)}" width="96" height="144" aria-hidden="true"></canvas>
            <span class="rpg-item-slot">${esc(slotLabel(item.slot))}</span>
            <strong>${esc(item.name)}</strong>
            <small>${esc(item.rarity)} · ${item.currency === "IDR" ? fmtRp(item.price) : item.currency === "USD" ? fmtUsd(item.price) : item.price + " JET"}</small>
            <em>${isOwned ? "Dimiliki" : locked ? `Butuh Lv ${item.unlockLevel} · Rank ${item.careerRank}` : "Beli"}</em>
          </button>`;
        }).join("")}
      </div>`;
  }

  /* ---------------------------------------------------------------------
     Quests
     --------------------------------------------------------------------- */
  function questRows() {
    const rows = [];
    for (const quest of state.content.quests || []) {
      if (quest.active === false) continue;
      const pk = periodKey(quest.period);
      const row = (state.quests || []).find((q) => q.quest_id === quest.id && q.period_key === pk);
      rows.push({
        quest, row,
        progress: row?.progress || 0,
        completed: !!row?.completed_at || (row?.progress || 0) >= quest.goal_target,
        claimed: !!row?.claimed_at,
      });
    }
    return rows;
  }

  function dailyMissionRows() {
    return questRows()
      .filter((r) => r.quest.period === "daily")
      .sort((a, b) => Number(a.claimed) - Number(b.claimed) || a.quest.sort - b.quest.sort);
  }

  function questCard(row) {
    const q = row.quest;
    const pct = Math.min(100, (row.progress / Math.max(1, q.goal_target)) * 100);
    const done = row.completed || row.claimed;
    return `
      <article class="rpg-quest ${done ? "done" : ""}">
        <div class="rpg-quest-main">
          <span class="rpg-chip">${esc(q.category)}</span>
          <strong>${esc(q.title)}</strong>
          <p>${esc(q.description)}</p>
          <div class="rpg-progress"><i style="width:${pct}%"></i><span>${Math.min(row.progress, q.goal_target)} / ${q.goal_target}</span></div>
        </div>
        <div class="rpg-quest-reward">
          <span>+${q.reward_xp} XP</span>
          <span>+${fmtRp(q.reward_rupiah)}</span>
          <span>+${q.reward_jet} JET</span>
          <span>+${q.career_xp} Career</span>
          ${row.claimed ? '<b class="rpg-chip ok">Selesai</b>' : row.completed ? `<button type="button" class="rpg-btn" data-act="claim" data-id="${esc(q.id)}">Ambil Reward</button>` : ""}
        </div>
      </article>`;
  }

  function viewQuests() {
    const rows = questRows();
    const groups = [["daily", "Misi Harian"], ["main", "Utama"], ["side", "Samping"], ["weekly", "Mingguan"], ["group", "Kolaboratif"], ["event", "Event"], ["secret", "Rahasia"]];
    const tabs = groups.map(([key, label], i) => `<button type="button" class="${i === 0 ? "active" : ""}" data-quest-tab="${key}">${label}</button>`).join("");
    return `
      <div class="rpg-tabs" data-tabs="quests">${tabs}</div>
      <div id="questList">
        ${rows.length ? groups.map(([key]) => `<div class="rpg-quest-group" data-quest-group="${key}" ${key === "daily" ? "" : "hidden"}>${rows.filter((r) => r.quest.category === key).map(questCard).join("") || '<div class="rpg-empty">Belum ada quest di kategori ini.</div>'}</div>`).join("") : '<div class="rpg-empty">Quest belum tersedia.</div>'}
      </div>
      <p class="rpg-muted">Quest harian dan mingguan direset otomatis. Reward selalu diberikan server setelah progres terverifikasi.</p>`;
  }

  /* ---------------------------------------------------------------------
     Career + org chart
     --------------------------------------------------------------------- */
  function viewCareer() {
    const c = state.character;
    const levels = [...(state.careerLevels || [])].sort((a, b) => b.rank - a.rank);
    const org = state.org;
    return `
      <div class="rpg-tabs" data-tabs="career">
        <button type="button" class="active" data-career-tab="ladder">Jenjang Karier</button>
        <button type="button" data-career-tab="org">Struktur Organisasi</button>
      </div>
      <div data-career-pane="ladder">
        <div class="rpg-career-current">
          <div>
            <div class="rpg-eyebrow">JABATAN FIKTIF SAAT INI</div>
            <h3>${esc(positionTitle(c.career_rank))}</h3>
            <p>${esc(divisionName(c.division_key))} · Career Rank ${c.career_rank} · ${fmtNum(c.career_xp)} Career XP</p>
          </div>
          <div class="rpg-career-badge">${c.career_rank}</div>
        </div>
        <div class="rpg-ladder">
          ${levels.map((p) => {
            const current = p.rank === c.career_rank;
            const unlocked = p.rank <= c.career_rank;
            return `<div class="rpg-ladder-row ${current ? "current" : ""} ${unlocked ? "unlocked" : ""}">
              <span class="rpg-ladder-rank">${p.rank}</span>
              <div><strong>${esc(p.title)}</strong><small>${fmtNum(p.career_xp)} Career XP${p.perks?.length ? " · " + p.perks.map(esc).join(", ") : ""}</small></div>
              ${current ? '<b class="rpg-chip ok">Kamu</b>' : unlocked ? '<b class="rpg-chip">Terbuka</b>' : '<b class="rpg-chip muted">Terkunci</b>'}
            </div>`;
          }).join("")}
        </div>
        <p class="rpg-disclaimer">Jenjang ini hanya untuk permainan. Admin JMKH dapat mengubah jabatan fiktif; tidak ada kaitannya dengan jabatan asli di PT Jasa Marga.</p>
      </div>
      <div data-career-pane="org" hidden>
        <div class="rpg-toolbar-line">
          <input id="orgSearch" class="rpg-input" type="search" placeholder="Cari nama, divisi, atau jabatan…" aria-label="Cari struktur organisasi">
          <button type="button" class="rpg-btn ghost" data-act="reload-org">Muat ulang</button>
        </div>
        ${org ? orgMarkup(org) : '<div class="rpg-loading-inline">Memuat struktur organisasi…</div>'}
      </div>`;
  }

  function orgMarkup(org) {
    const positions = [...(org.positions || [])].sort((a, b) => b.rank - a.rank);
    const divisions = org.divisions || [];
    const assignments = org.assignments || [];
    return `
      <div class="rpg-org-legend">${divisions.map((d) => `<span style="--dot:${esc(d.color)}">${esc(d.name)}</span>`).join("")}</div>
      <div class="rpg-org">
        ${positions.map((p) => {
          const members = assignments.filter((a) => a.position_key === p.key || (!a.position_key && a.career_rank === p.rank));
          return `<details class="rpg-org-node" ${p.rank === (state.character?.career_rank || 0) ? "open" : ""}>
            <summary><span class="rpg-org-rank">${p.rank}</span><strong>${esc(p.title)}</strong><em>${members.length} Roadster</em></summary>
            <div class="rpg-org-members">
              ${members.length ? members.map((m) => `<button type="button" class="rpg-org-member" data-act="view-profile" data-id="${esc(m.character_id)}" data-name="${esc(m.name)}">
                <span>${esc(m.name)}</span><small>${esc(divisionName(m.division_key))} · Lv ${m.level}</small>
              </button>`).join("") : '<span class="rpg-muted">Belum ada yang menempati jabatan ini.</span>'}
            </div>
          </details>`;
        }).join("")}
      </div>
      <p class="rpg-muted">Struktur dapat diubah admin dari Admin Control Center. Jabatan di sini adalah fiksi roleplay.</p>`;
  }

  /* ---------------------------------------------------------------------
     Guild
     --------------------------------------------------------------------- */
  function guildRoleLabel(role) {
    return role === "leader" ? "Leader" : role === "officer" ? "Officer" : "Member";
  }

  function guildInitials(name) {
    return (name || "G").split(/\s+/).map((x) => x[0]).join("").slice(0, 2).toUpperCase();
  }

  function guildLogoMarkup(guild, cls = "rpg-guild-emblem") {
    if (guild?.logo_data) {
      return `<span class="${cls} has-image"><img src="${esc(guild.logo_data)}" alt="Logo ${esc(guild.name)}"></span>`;
    }
    return `<span class="${cls}">${esc(guildInitials(guild?.name))}</span>`;
  }

  function viewGuild() {
    const detail = state.guildDetail;
    const guild = detail || state.guild;
    const board = state.guildBoard?.length ? state.guildBoard : (state.guilds || []);
    const war = state.guildWar;
    const members = detail?.members || [];
    const role = detail?.member_role || state.guild?.member_role || "member";
    const canManage = ["leader", "officer"].includes(role);
    const canLead = role === "leader";
    const leader = members.find((m) => m.role === "leader");

    if (!guild) {
      return `
        <div class="rpg-guild-hero empty">
          <div class="rpg-guild-emblem">?</div>
          <div><div class="rpg-eyebrow">BELUM ADA GUILD</div><h3>Pilih guild kamu</h3>
          <p>Guild bukan lagi otomatis dari divisi. Bergabunglah ke guild yang kamu mau, atau buat guild pertama dengan menjadi leader.</p></div>
        </div>
        <div class="rpg-grid-2">
          ${board.map((g) => `<article class="rpg-card rpg-guild-join-card">
            ${guildLogoMarkup({ ...g, logo_data: g.logo_data || "" }, "rpg-guild-emblem small")}
            <div><strong>${esc(g.name)}</strong><small>${esc(g.motto || g.description || "Guild Roadster")}</small>
            <span class="rpg-muted">${g.members || 0} anggota${g.leader_name ? " ? Leader " + esc(g.leader_name) : " ? belum ada leader"}</span></div>
            <button type="button" class="rpg-btn sm" data-act="guild-join" data-id="${esc(g.id)}" ${g.members >= 40 ? "disabled" : ""}>Gabung</button>
          </article>`).join("") || '<div class="rpg-empty">Belum ada guild. Hubungi admin.</div>'}
        </div>`;
    }

    const memberRows = members.map((m) => {
      const isMe = m.character_id === state.character?.id;
      const manage = canLead && !isMe && m.role !== "leader";
      const kickable = !isMe && m.role !== "leader" && (canLead || (role === "officer" && m.role === "member"));
      return `<div class="rpg-guild-member ${isMe ? "me" : ""}">
        <div class="rpg-guild-member-main">
          <span class="rpg-guild-member-rank">${m.role === "leader" ? "L" : m.role === "officer" ? "O" : "M"}</span>
          <div><strong>${esc(m.name)}${isMe ? " ? kamu" : ""}</strong>
          <small>${esc(divisionName(m.division_key))} ? Lv ${m.level} ? ${esc(positionTitle(m.career_rank))}</small></div>
        </div>
        <span class="rpg-chip ${m.role === "leader" ? "ok" : ""}">${guildRoleLabel(m.role)}</span>
        <div class="rpg-guild-member-actions">
          ${manage ? `<button type="button" class="rpg-btn ghost sm" data-act="guild-role" data-id="${esc(m.character_id)}" data-role="${m.role === "officer" ? "member" : "officer"}">${m.role === "officer" ? "Turunkan" : "Jadikan Officer"}</button>` : ""}
          ${canLead && !isMe && m.role !== "leader" ? `<button type="button" class="rpg-btn ghost sm" data-act="guild-transfer" data-id="${esc(m.character_id)}">Jadikan Leader</button>` : ""}
          ${kickable ? `<button type="button" class="rpg-btn ghost sm danger" data-act="guild-kick" data-id="${esc(m.character_id)}">Keluarkan</button>` : ""}
        </div>
      </div>`;
    }).join("");

    const warRows = (war?.standings || []).map((row, i) => `<div class="rpg-guild-war-row ${row.guild_id === guild.id ? "mine" : ""}">
      <span class="rpg-leader-rank">${i + 1}</span>
      <div><strong>${esc(row.name)}</strong><small>${row.runs} run - basis ${row.base} - divisi +${row.diversity} - flawless +${row.flawless}</small></div>
      <b>${row.total}</b>
    </div>`).join("");

    const myRun = war?.myRun;
    const warBody = `
      <div class="rpg-guild-war-hero">
        <div><div class="rpg-eyebrow">WEEKLY GUILD WAR</div><h3>Toll Corridor</h3>
        <p>Tiga tahap: hafalkan sinyal, rutekan kendaraan, lalu bagi anggaran krisis. Bukan sekadar kumpulkan poin.</p></div>
        <span class="rpg-chip ${myRun?.submitted ? "ok" : ""}">${myRun?.submitted ? `Skor ${myRun.score}/100` : "1 run / minggu"}</span>
      </div>
      <div class="rpg-grid-2">
        <section class="rpg-card">
          <h4>Aturan Penilaian</h4>
          <ul class="rpg-list">
            <li>5 run terbaik per guild menjadi basis skor.</li>
            <li>+3 per divisi berbeda di 5 run teratas (maks +9).</li>
            <li>+5 jika minimal 3 run sempurna (30/40/30).</li>
            <li>Waktu di atas 45 detik memotong skor dispatch.</li>
          </ul>
          <button type="button" class="rpg-btn" data-act="guild-war-start" ${myRun?.submitted ? "disabled" : ""}>${myRun?.submitted ? "Run minggu ini selesai" : "Mulai Toll Corridor"}</button>
        </section>
        <section class="rpg-card">
          <h4>Klasemen Minggu Ini</h4>
          <div class="rpg-guild-war-list">${warRows || '<div class="rpg-empty">Belum ada run minggu ini. Jadilah yang pertama.</div>'}</div>
          <p class="rpg-muted">Reset: ${esc(nsUntil(war?.endsAt))}.</p>
        </section>
      </div>`;

    return `
      <div class="rpg-guild-hero" style="--guild:${esc(guild.color || "#2d6ba8")}">
        ${guildLogoMarkup(guild)}
        <div class="rpg-guild-hero-copy">
          <div class="rpg-eyebrow">ROADSTER GUILD</div>
          <h3>${esc(guild.name)}</h3>
          <p>${esc(guild.motto || guild.description || "Guild Roadster.")}</p>
          <div class="rpg-guild-meta"><span class="rpg-chip">${guildRoleLabel(role)}</span><span class="rpg-chip">${members.length || guild.members || 0} anggota</span><span class="rpg-chip">${leader ? "Pimpinan: " + esc(leader.name) : "Belum ada leader"}</span></div>
        </div>
      </div>
      <div class="rpg-tabs" data-tabs="guild">
        <button type="button" class="active" data-guild-tab="overview">Ringkasan</button>
        <button type="button" data-guild-tab="members">Anggota</button>
        <button type="button" data-guild-tab="banner">Banner</button>
        <button type="button" data-guild-tab="war">Guild War</button>
        <button type="button" data-guild-tab="board">Papan</button>
      </div>
      <div data-guild-pane="overview">
        <div class="rpg-grid-2">
          <section class="rpg-card">
            <h4>Identitas Guild</h4>
            <div class="rpg-guild-banner-preview">${guild.banner_data ? `<img src="${esc(guild.banner_data)}" alt="Banner ${esc(guild.name)}">` : `<div class="rpg-guild-banner-empty">Banner guild belum diunggah</div>`}</div>
            <p class="rpg-muted">${esc(guild.banner_name || "Banner permanen tampil di pilar Guild Hall.")}</p>
            <div class="rpg-inline-actions">
              ${canManage ? `<button type="button" class="rpg-btn ghost" data-act="guild-banner-place" ${guild.banner_data ? "" : "disabled"}>Pasang Banner 5 Detik</button>` : ""}
              ${role === "leader" ? `<button type="button" class="rpg-btn ghost danger" data-act="guild-leave">Keluar & Pindahkan Leadership</button>` : `<button type="button" class="rpg-btn ghost danger" data-act="guild-leave">Keluar Guild</button>`}
            </div>
          </section>
          <section class="rpg-card">
            <h4>Guild Base</h4>
            <p>Markas guild ada di <b>Guild Hall</b>. Banner besar yang kamu unggah dipasang permanen di pilar utara, dan bisa dipasang dadakan selama 5 detik dari panel ini.</p>
            <p class="rpg-muted">Logo dan banner disimpan sebagai gambar terkompresi di database guild, bukan di bucket publik.</p>
            <button type="button" class="rpg-btn ghost" data-act="guild-open-room">Buka Guild Hall</button>
          </section>
        </div>
        <section class="rpg-card">
          <h4>Activity Feed</h4>
          <div class="rpg-feed">
            ${(state.activity || []).length ? state.activity.slice(0, 10).map((a) => `<div><span>${esc(a.message || a.kind)}</span><small>${NS.api.timeAgo(a.created_at)}</small></div>`).join("") : '<span class="rpg-muted">Belum ada aktivitas guild.</span>'}
          </div>
        </section>
      </div>
      <div data-guild-pane="members" hidden>
        <section class="rpg-card">
          <h4>Anggota Guild <small>${members.length} / 40</small></h4>
          <div class="rpg-guild-members">${memberRows || '<div class="rpg-empty">Belum ada anggota.</div>'}</div>
        </section>
      </div>
      <div data-guild-pane="banner" hidden>
        <div class="rpg-grid-2">
          <section class="rpg-card">
            <h4>Logo Guild</h4>
            <div class="rpg-guild-logo-preview">${guildLogoMarkup(guild, "rpg-guild-emblem large")}</div>
            ${canManage ? `<label class="rpg-field"><span>Upload logo (PNG/JPG/WebP, max 180 KB)</span><input id="guildLogoFile" type="file" accept="image/png,image/jpeg,image/webp"></label>` : '<p class="rpg-muted">Hanya leader/officer yang dapat mengganti logo.</p>'}
          </section>
          <section class="rpg-card">
            <h4>Banner Guild</h4>
            <div class="rpg-guild-banner-preview">${guild.banner_data ? `<img src="${esc(guild.banner_data)}" alt="Banner ${esc(guild.name)}">` : `<div class="rpg-guild-banner-empty">Belum ada banner</div>`}</div>
            ${canManage ? `<label class="rpg-field"><span>Upload banner (PNG/JPG/WebP, max 300 KB)</span><input id="guildBannerFile" type="file" accept="image/png,image/jpeg,image/webp"></label>
            <label class="rpg-field"><span>Nama banner</span><input id="guildBannerName" class="rpg-input" maxlength="60" value="${esc(guild.banner_name || "")}" placeholder="Contoh: Roadster Unity"></label>
            <label class="rpg-field"><span>Motto guild</span><input id="guildMotto" class="rpg-input" maxlength="120" value="${esc(guild.motto || "")}" placeholder="Motto singkat guild"></label>
            <div class="rpg-inline-actions"><button type="button" class="rpg-btn" data-act="guild-save-profile">Simpan Identitas</button><button type="button" class="rpg-btn ghost" data-act="guild-banner-place" ${guild.banner_data ? "" : "disabled"}>Pasang 5 Detik</button></div>` : '<p class="rpg-muted">Hanya leader/officer yang dapat mengganti banner.</p>'}
          </section>
        </div>
      </div>
      <div data-guild-pane="war" hidden>${warBody}</div>
      <div data-guild-pane="board" hidden>
        <section class="rpg-card">
          <h4>Papan Guild</h4>
          ${board.map((g, i) => `<div class="rpg-guild-row ${g.id === guild.id ? "mine" : ""}">
            <span>${i + 1}</span><b>${esc(g.name)}</b><em>${g.members || 0} anggota - ${g.score || 0} poin${g.leader_name ? " - " + esc(g.leader_name) : ""}</em>
          </div>`).join("") || '<span class="rpg-muted">Papan guild belum tersedia.</span>'}
        </section>
      </div>`;
  }

  /* ---------------------------------------------------------------------
     Daily login wheel
     --------------------------------------------------------------------- */
  const WHEEL_COLORS = ["#2d6ba8", "#24527f", "#3f7a5a", "#7a5a2a", "#8a4a5a", "#4a5a8a", "#3a6a7a", "#6b4a8a", "#f5c220"];

  function dailyPrizes() {
    const list = state.dailySpin?.prizes?.length ? state.dailySpin.prizes : (state.dailyPrizes || state.content?.dailyPrizes || []);
    return list.filter((p) => p.active !== false);
  }

  function drawWheelCanvas(canvas, prizes, rotation = 0) {
    if (!canvas || !prizes.length) return;
    const ctx = canvas.getContext("2d");
    const size = canvas.width;
    const c = size / 2;
    const r = c - 14;
    const seg = (Math.PI * 2) / prizes.length;
    ctx.clearRect(0, 0, size, size);
    for (let i = 0; i < prizes.length; i++) {
      const p = prizes[i];
      const start = rotation + i * seg;
      const end = start + seg;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, r, start, end);
      ctx.closePath();
      ctx.fillStyle = p.key === "jackpot" ? "#b8860b" : WHEEL_COLORS[i % WHEEL_COLORS.length];
      ctx.fill();
      ctx.strokeStyle = "rgba(8, 17, 29, 0.65)";
      ctx.lineWidth = 2;
      ctx.stroke();
      const mid = start + seg / 2;
      const lx = c + Math.cos(mid) * r * 0.66;
      const ly = c + Math.sin(mid) * r * 0.66;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 13px Segoe UI, Arial, sans-serif";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(8, 17, 29, 0.8)";
      ctx.shadowColor = "rgba(0,0,0,.4)";
      ctx.shadowBlur = 2;
      ctx.strokeText(p.label, lx, ly);
      ctx.fillStyle = p.key === "jackpot" ? "#fff3b0" : "#ffffff";
      ctx.fillText(p.label, lx, ly);
      ctx.shadowBlur = 0;
    }
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.strokeStyle = "#f5c220";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 38, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1524";
    ctx.fill();
    ctx.strokeStyle = "#f5c220";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ffe37a";
    ctx.font = "bold 11px Silkscreen, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("JETRO", c, c - 5);
    ctx.font = "bold 9px Segoe UI, Arial, sans-serif";
    ctx.fillText("DAILY", c, c + 9);
  }

  function drawDailyWheel(root = document) {
    const canvas = $("#dailyWheel", root);
    const prizes = dailyPrizes();
    if (canvas) drawWheelCanvas(canvas, prizes, 0);
  }

  function animateDailyWheel(key) {
    return new Promise((resolve) => {
      const canvas = $("#dailyWheel");
      const prizes = dailyPrizes();
      if (!canvas || !prizes.length) { resolve(); return; }
      const index = Math.max(0, prizes.findIndex((p) => p.key === key));
      const seg = (Math.PI * 2) / prizes.length;
      const target = -Math.PI / 2 - (index + 0.5) * seg + Math.PI * 2 * 6;
      const start = performance.now();
      const duration = 2800;
      const tick = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        drawWheelCanvas(canvas, prizes, target * eased);
        if (t < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  function dailyMissionMarkup(row) {
    const q = row.quest;
    const pct = Math.min(100, (row.progress / Math.max(1, q.goal_target)) * 100);
    const done = row.completed || row.claimed;
    return `
      <article class="rpg-daily-mission ${done ? "done" : ""}">
        <div class="rpg-daily-mission-main">
          <span class="rpg-daily-mission-mark">${row.claimed ? "OK" : done ? "!" : "✦"}</span>
          <div>
            <strong>${esc(q.title)}</strong>
            <small>${esc(q.description)}</small>
            <div class="rpg-progress"><i style="width:${pct}%"></i><span>${Math.min(row.progress, q.goal_target)} / ${q.goal_target}</span></div>
          </div>
        </div>
        <div class="rpg-daily-mission-rewards">
          <span>+${fmtRp(q.reward_rupiah)}</span>
          <span>+${q.reward_jet} JET</span>
          <span>+${q.reward_xp} XP</span>
          ${row.claimed
            ? '<b class="rpg-chip ok">Selesai</b>'
            : row.completed
              ? `<button type="button" class="rpg-btn sm" data-act="claim" data-id="${esc(q.id)}">Ambil Reward</button>`
              : ""}
        </div>
      </article>`;
  }

  function viewDaily() {
    const status = state.dailySpin || { canSpin: false, prizes: dailyPrizes() };
    const prizes = dailyPrizes();
    const canSpin = !!status.canSpin;
    const last = status.lastSpin;
    const total = prizes.reduce((sum, p) => sum + Number(p.weight || 0), 0) || 10000;
    const missions = dailyMissionRows();
    const openMissions = missions.filter((m) => !m.claimed);
    const closedMissions = missions.filter((m) => m.claimed);
    const missionDone = closedMissions.length;
    const missionReady = missions.filter((m) => m.completed && !m.claimed).length;
    const dailyClaimed = Math.max(missionDone, Number(status.dailyClaimed || 0));
    const bonusClaimed = !!status.bonusClaimed;
    const bonusRewards = status.bonusRewards || { rupiah: 500, jet: 2, xp: 40, career_xp: 30 };
    return `
      <div class="rpg-daily-hero">
        <div>
          <div class="rpg-eyebrow">DAILY LOGIN / ROADSTER WHEEL</div>
          <h3>Hadiah harian</h3>
          <p>Login tiap hari untuk satu putaran. Hadiah acak: Rupiah, USD, JET Coins, XP, atau <b>JACKPOT 1%</b>.</p>
        </div>
        <span class="rpg-chip ${canSpin ? "ok" : "muted"}">${canSpin ? "Siap diputar" : "Sudah diputar"}</span>
      </div>
      <div class="rpg-wheel-wrap"><span class="rpg-wheel-pointer" aria-hidden="true"></span><canvas id="dailyWheel" width="420" height="420" aria-label="Roda hadiah harian"></canvas></div>
      <div class="rpg-daily-actions">
        <button type="button" class="rpg-btn daily" data-act="daily-spin" ${canSpin ? "" : "disabled"}>${canSpin ? "Putar Roda" : "Kembali besok"}</button>
        <small class="rpg-muted">Reset berikutnya: ${esc(nsUntil(status.nextAt))} ? 1 putaran per hari</small>
      </div>
      <section class="rpg-card rpg-daily-board">
        <div class="rpg-daily-board-head">
          <div>
            <div class="rpg-eyebrow">MISI HARIAN</div>
            <h4>${missionDone} / ${missions.length} selesai hari ini</h4>
            <p class="rpg-muted">Misi direset otomatis tengah malam WIB. Selesaikan sekarang untuk reward tambahan.</p>
          </div>
          <span class="rpg-chip ${missionReady ? "ok" : "muted"}">${missionReady ? `${missionReady} reward siap` : `Reset ${esc(nsUntil(status.nextAt))}`}</span>
        </div>
        <div class="rpg-daily-mission-list">
          ${openMissions.map(dailyMissionMarkup).join("") || '<div class="rpg-empty">Semua misi hari ini selesai. Kembali besok untuk misi baru.</div>'}
        </div>
        ${closedMissions.length ? `<details class="rpg-daily-done">
          <summary>${closedMissions.length} misi selesai hari ini</summary>
          <div class="rpg-daily-mission-list">${closedMissions.map(dailyMissionMarkup).join("")}</div>
        </details>` : ""}
        <div class="rpg-daily-bonus ${bonusClaimed ? "done" : ""}">
          <div>
            <span class="rpg-eyebrow">BONUS 3 MISI</span>
            <strong>${fmtRp(bonusRewards.rupiah)} + ${bonusRewards.jet} JET + ${bonusRewards.xp} XP</strong>
            <small>${bonusClaimed ? "Bonus hari ini sudah diklaim. Kembali besok." : `${Math.min(dailyClaimed, 3)} / 3 misi diklaim untuk membuka bonus.`}</small>
          </div>
          <button type="button" class="rpg-btn ${dailyClaimed >= 3 && !bonusClaimed ? "" : "ghost"}" data-act="daily-bonus" ${dailyClaimed >= 3 && !bonusClaimed ? "" : "disabled"}>
            ${bonusClaimed ? "Sudah Diklaim" : dailyClaimed >= 3 ? "Klaim Bonus" : "Butuh 3 Misi"}
          </button>
        </div>
      </section>
      <div class="rpg-grid-2">
        <section class="rpg-card">
          <h4>Daftar Hadiah</h4>
          <div class="rpg-daily-prizes">
            ${prizes.map((p) => `<div class="rpg-prize-row ${p.key === "jackpot" ? "jackpot" : ""}"><span>${esc(p.label)}</span><small>${(Number(p.weight || 0) / total * 100).toFixed(1)}%${p.key === "jackpot" ? " JACKPOT" : ""}</small></div>`).join("")}
          </div>
        </section>
        <section class="rpg-card">
          <h4>Hasil Terakhir</h4>
          ${last ? `<div class="rpg-daily-last"><b>${esc(last.prize?.label || last.prize_key || "Hadiah")}</b><span>${last.jackpot ? "JACKPOT!" : "Hadiah harian"}</span><small>${NS.api.timeAgo(last.created_at)}</small></div>` : '<span class="rpg-muted">Belum pernah spin.</span>'}
          <p class="rpg-muted" style="margin-top:8px">Jackpot: Rp 1.000.000 + 100 JET + 250 Career XP + title <b>Jackpot Roadster</b> + topi emas.</p>
        </section>
      </div>
      <p class="rpg-disclaimer">Hadiah harian adalah konten permainan. Tidak ada uang atau aset nyata yang dibagikan.</p>`;
  }

  /* ---------------------------------------------------------------------
     Market
     --------------------------------------------------------------------- */
  function fxRate() { return Number(state.fx?.rate || state.stocks?.[0]?.rate || 16000); }
  function nsUntil(value) {
    if (!value) return "besok";
    const diff = new Date(value).getTime() - Date.now();
    if (!Number.isFinite(diff) || diff <= 0) return "sekarang";
    if (diff < 3_600_000) return Math.ceil(diff / 60_000) + " menit lagi";
    if (diff < 86_400_000) return Math.ceil(diff / 3_600_000) + " jam lagi";
    return Math.ceil(diff / 86_400_000) + " hari lagi";
  }

  function nsAgo(value) {
    if (!value) return "baru saja";
    const diff = Date.now() - new Date(value).getTime();
    if (!Number.isFinite(diff) || diff < 60_000) return "baru saja";
    if (diff < 3_600_000) return Math.floor(diff / 60_000) + " menit lalu";
    if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + " jam lalu";
    return Math.floor(diff / 86_400_000) + " hari lalu";
  }
  function portfolioRow(p) {
    const stock = state.stocks.find((s) => s.ticker === p.ticker);
    const price = Number(stock?.price || p.price || 0);
    const value = p.shares * price;
    const cost = p.shares * Number(p.avg_cost || 0);
    const pnl = value - cost;
    return `
      <div class="rpg-stock-row">
        <div><strong>${esc(p.ticker)}</strong><small>${p.shares} lembar · avg ${Number(p.avg_cost || 0).toLocaleString("id-ID")}</small></div>
        <div class="rpg-stock-price">${stock?.currency === "USD" ? fmtUsd(price) : fmtRp(price)}<small class="${pnl >= 0 ? "up" : "down"}">${pnl >= 0 ? "+" : ""}${stock?.currency === "USD" ? fmtUsd(pnl) : fmtRp(pnl)}</small></div>
        <button type="button" class="rpg-btn ghost sm" data-act="trade-open" data-id="${esc(p.ticker)}">Trade</button>
      </div>`;
  }
  function viewMarket() {
    const c = state.character;
    const fx = fxRate();
    const stocks = state.stocks || [];
    const portfolio = state.portfolio || [];
    const total = portfolio.reduce((sum, p) => {
      const s = stocks.find((x) => x.ticker === p.ticker);
      return sum + p.shares * Number(s?.price || 0) * (s?.currency === "USD" ? fx : 1);
    }, 0);
    return `
      <div class="rpg-market-hero">
        <div>
          <div class="rpg-eyebrow">JETRO EXCHANGE · FICTIONAL</div>
          <h3>Rupiah ↔ USD</h3>
          <p>Kurs pasar realtime <b>${fmtRp(fx)}</b> / USD &middot; spread ${state.config?.exchange_spread_bps || 150} bps</p>
          <p class="rpg-muted">Sumber: ${esc(state.fx?.source || "server")} &middot; diperbarui ${nsAgo(state.fx?.updated_at)}</p>
        </div>
        <div class="rpg-market-balance">
          <span>${fmtRp(c.rupiah)}</span><span>${fmtUsd(c.usd)}</span><span>${fmtNum(c.jet)} JET</span>
        </div>
      </div>
      <form class="rpg-fx-form" id="fxForm">
        <label>Dari
          <select name="side">
            <option value="to_usd">Rupiah → USD</option>
            <option value="to_idr">USD → Rupiah</option>
          </select>
        </label>
        <label>Nominal
          <input name="amount" type="number" min="1" step="0.01" placeholder="100000" required>
        </label>
        <button type="submit" class="rpg-btn">Tukar</button>
      </form>
      <div class="rpg-grid-2">
        <section class="rpg-card">
          <h4>Portofolio <span class="rpg-chip">${fmtRp(total)}</span></h4>
          <div class="rpg-stock-list">${portfolio.length ? portfolio.map(portfolioRow).join("") : '<span class="rpg-muted">Belum punya saham fiktif.</span>'}</div>
        </section>
        <section class="rpg-card">
          <h4>Pasar Saham</h4>
          <div class="rpg-stock-list">
            ${stocks.map((s) => `<div class="rpg-stock-row">
              <div><strong>${esc(s.ticker)}</strong><small>${esc(s.name)} · ${esc(s.sector)}</small></div>
              <div class="rpg-stock-price">${s.currency === "USD" ? fmtUsd(s.price) : fmtRp(s.price)}<small class="${Number(s.change_pct) >= 0 ? "up" : "down"}">${Number(s.change_pct) >= 0 ? "+" : ""}${Number(s.change_pct || 0).toFixed(2)}%</small></div>
              <canvas class="rpg-spark" width="80" height="28" data-spark="${esc(s.ticker)}" aria-hidden="true"></canvas>
              <button type="button" class="rpg-btn ghost sm" data-act="trade-open" data-id="${esc(s.ticker)}">Trade</button>
            </div>`).join("")}
          </div>
        </section>
      </div>
      <p class="rpg-disclaimer">Rupiah, USD, dan saham di JETRO RPG adalah simulasi. Tidak ada uang sungguhan, investasi nyata, atau judi. Harga bergerak dari ticker server.</p>`;
  }

  function drawSparklines(root) {
    for (const canvas of $$("canvas[data-spark]", root)) {
      const ticker = canvas.dataset.spark;
      const stock = state.stocks.find((s) => s.ticker === ticker);
      const ctx = canvas.getContext("2d");
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const points = stock?.history?.length ? stock.history.slice(-24).map((p) => Number(p.price))
        : [Number(stock?.previous_price || stock?.price || 1), Number(stock?.price || 1)];
      const min = Math.min(...points);
      const max = Math.max(...points);
      ctx.strokeStyle = Number(stock?.change_pct) >= 0 ? "#6ee7a8" : "#f08a8a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((v, i) => {
        const x = points.length === 1 ? w / 2 : (i / (points.length - 1)) * (w - 4) + 2;
        const y = h - 3 - ((v - min) / Math.max(0.0001, max - min)) * (h - 6);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }

  /* ---------------------------------------------------------------------
     Leaderboard / achievements / map / announcements
     --------------------------------------------------------------------- */
  function viewLeaderboard() {
    const rows = state.leaderboard || [];
    const kind = state.leaderboardKind || "level";
    return `
      <div class="rpg-tabs" data-tabs="leaderboard">
        <button type="button" class="${kind === "level" ? "active" : ""}" data-leaderboard="level">Level</button>
        <button type="button" class="${kind === "wealth" ? "active" : ""}" data-leaderboard="wealth">Kekayaan</button>
        <button type="button" class="${kind === "career" ? "active" : ""}" data-leaderboard="career">Karier</button>
      </div>
      <div class="rpg-leaderboard">
        ${rows.length ? rows.map((r) => `<div class="rpg-leader-row ${r.character_id === state.character.id ? "me" : ""}">
          <span class="rpg-leader-rank">${r.rank}</span>
          <div><strong>${esc(r.name)}</strong><small>${esc(divisionName(r.division_key))} · Lv ${r.level} · ${esc(positionTitle(r.career_rank))}</small></div>
          <b>${kind === "wealth" ? fmtRp(r.score) : fmtNum(r.score)}</b>
        </div>`).join("") : '<div class="rpg-empty">Belum ada data leaderboard.</div>'}
      </div>`;
  }

  function viewAchievements() {
    const unlocked = new Set((state.achievements || []).map((a) => a.achievement_id));
    const ownedTitles = new Set((state.titles || []).map((t) => t.title_key));
    return `
      <div class="rpg-grid-2">
        <section class="rpg-card">
          <h4>Achievement</h4>
          <div class="rpg-achievement-grid">
            ${state.content.achievements.map((a) => `<div class="rpg-achievement ${unlocked.has(a.id) ? "unlocked" : "locked"}">
              <span class="rpg-achievement-icon">${unlocked.has(a.id) ? "★" : "☆"}</span>
              <div><b>${esc(a.title)}</b><small>${esc(a.description)}</small></div>
            </div>`).join("")}
          </div>
        </section>
        <section class="rpg-card">
          <h4>Title</h4>
          <div class="rpg-title-list">
            ${(state.titleCatalog || []).map((t) => `<div class="rpg-title-row ${state.character.active_title === t.key ? "active" : ""}">
              <div><b>${esc(t.name)}</b><small>${esc(t.description)}</small></div>
              ${ownedTitles.has(t.key) ? (state.character.active_title === t.key ? '<span class="rpg-chip ok">Aktif</span>' : `<button type="button" class="rpg-btn ghost sm" data-act="set-title" data-id="${esc(t.key)}">Pasang</button>`) : '<span class="rpg-chip muted">Belum</span>'}
            </div>`).join("")}
          </div>
        </section>
      </div>`;
  }

  function viewMap() {
    const current = state.character.room_id;
    return `
      <div class="rpg-map-grid">
        ${state.content.rooms.map((room) => {
          const locked = state.character.career_rank < (room.minRank || 1);
          return `<article class="rpg-map-card ${room.id === current ? "current" : ""} ${locked ? "locked" : ""}">
            <div class="rpg-map-thumb"><span>${esc(room.name.slice(0, 2).toUpperCase())}</span></div>
            <div><strong>${esc(room.name)}</strong><small>${esc(room.subtitle)}</small></div>
            <p>${esc(room.intro || "")}</p>
            ${room.id === current ? '<b class="rpg-chip ok">Kamu di sini</b>' : locked ? `<b class="rpg-chip muted">Butuh Rank ${room.minRank}</b>` : `<button type="button" class="rpg-btn sm" data-act="travel" data-id="${esc(room.id)}">Kunjungi</button>`}
          </article>`;
        }).join("")}
      </div>
      <p class="rpg-muted">Kunjungi ruangan lewat peta untuk mobilitas cepat, atau berjalan ke portal di dunia. Executive Floor butuh Rank 5; kantor Dirut butuh Rank 8.</p>`;
  }

  function viewAnnouncements() {
    return `<div class="rpg-feed">${(state.announcements || []).length ? state.announcements.map((a) => `<div class="rpg-announcement">
      <span class="rpg-chip">${esc(a.kind || "info")}</span>
      <b>${esc(a.title)}</b>
      <p>${esc(a.body)}</p>
      <small>${NS.api.formatTime(a.created_at)}</small>
    </div>`).join("") : '<div class="rpg-empty">Belum ada pengumuman.</div>'}</div>`;
  }

  /* ---------------------------------------------------------------------
     Chat
     --------------------------------------------------------------------- */
  function messageMarkup(m, ownId) {
    const own = m.character_id === ownId || m.sender_id === ownId;
    return `<div class="rpg-chat-message ${own ? "own" : ""}">
      <div class="rpg-chat-meta"><b>${esc(m.name || m.sender_name || "Roadster")}</b><span>${NS.api.formatTime(m.created_at)}</span></div>
      <p>${esc(m.body)}</p>
      ${isAdmin() && m.id && m.character_id ? `<button type="button" class="rpg-chat-del" data-act="delete-message" data-id="${m.id}" title="Hapus pesan (admin)">×</button>` : ""}
    </div>`;
  }

  function viewChat() {
    const ownId = state.character.id;
    const messages = chatTab === "room" ? (state.chat || []) : (state.dms || []);
    return `
      <div class="rpg-tabs" data-tabs="chat">
        <button type="button" class="${chatTab === "room" ? "active" : ""}" data-chat-tab="room">Ruangan</button>
        <button type="button" class="${chatTab === "dm" ? "active" : ""}" data-chat-tab="dm">Private Message</button>
      </div>
      ${chatTab === "dm" ? `<div class="rpg-chat-dm-layout">
        <div class="rpg-dm-list">
          <input id="dmSearch" class="rpg-input" type="search" placeholder="Cari Roadster…" value="${esc(state.dmQuery || "")}">
          <div id="dmDirectory">${(state.directory || []).filter((d) => d.character_id !== ownId).map((d) => `<button type="button" class="rpg-member-row ${dmTarget === d.character_id ? "active" : ""}" data-act="dm-open" data-id="${esc(d.character_id)}"><span>${esc(d.name)}</span><small>${esc(divisionName(d.division_key))} · Lv ${d.level}</small></button>`).join("") || '<span class="rpg-muted">Belum ada Roadster lain.</span>'}</div>
        </div>
        <div class="rpg-dm-thread">
          <div class="rpg-chat-list tall">${messages.length ? messages.map((m) => messageMarkup(m, ownId)).join("") : '<div class="rpg-empty">Pilih Roadster dan mulai percakapan.</div>'}</div>
          <form class="rpg-chat-form" id="dmForm" data-target="${esc(dmTarget)}"><input id="dmInput" type="text" maxlength="300" placeholder="Tulis pesan pribadi…" ${dmTarget ? "" : "disabled"}><button type="submit" ${dmTarget ? "" : "disabled"}>➤</button></form>
        </div>
      </div>` : `<div class="rpg-chat-panel">
        <div class="rpg-chat-list tall" id="chatPanelList">${messages.length ? messages.map((m) => messageMarkup(m, ownId)).join("") : '<div class="rpg-empty">Belum ada pesan di ruangan ini.</div>'}</div>
        <form class="rpg-chat-form" id="chatPanelForm"><input id="chatPanelInput" type="text" maxlength="200" placeholder="Sapa Roadster di ${esc(state.room?.name || "sini")}…"><button type="submit">➤</button></form>
      </div>`}`;
  }

  function renderChatDock() {
    const list = $("#chatList");
    if (!list) return;
    const ownId = state.character?.id;
    const messages = (state.chat || []).slice(-30);
    list.innerHTML = messages.map((m) => messageMarkup(m, ownId)).join("") || '<div class="rpg-chat-empty">Belum ada obrolan. Sapa Roadster lain!</div>';
    if (messages.length !== lastChatCount) {
      lastChatCount = messages.length;
      list.scrollTop = list.scrollHeight;
    }
  }

  function scrollChat() {
    const list = $("#chatPanelList");
    if (list) list.scrollTop = list.scrollHeight;
  }

  /* ---------------------------------------------------------------------
     Settings
     --------------------------------------------------------------------- */
  function viewSettings() {
    const audio = NS.audio.get();
    return `
      <div class="rpg-grid-2">
        <section class="rpg-card">
          <h4>Kontrol</h4>
          <p class="rpg-muted">Keyboard: WASD / panah, Shift lari, E interaksi, klik untuk jalan. Mobile: joystick, tap untuk jalan, tombol aksi besar.</p>
          <label class="rpg-field"><span>Mode kontrol sentuh</span>
            <select id="controlMode">
              <option value="both" ${state.settings.controlMode === "both" ? "selected" : ""}>Joystick + tap</option>
              <option value="joystick" ${state.settings.controlMode === "joystick" ? "selected" : ""}>Joystick saja</option>
              <option value="tap" ${state.settings.controlMode === "tap" ? "selected" : ""}>Tap saja</option>
            </select>
          </label>
          <label class="rpg-field"><span>Mode dunia</span>
            <select id="worldMode">
              <option value="shared" ${state.settings.sharedWorld !== false ? "selected" : ""}>Dunia bersama (semua online)</option>
              <option value="rooms" ${state.settings.sharedWorld === false ? "selected" : ""}>Jelajah ruangan (terpisah)</option>
            </select>
          </label>
          <small class="rpg-muted">Dunia bersama: semua Roadster online berada di satu peta Jetro City. Gate memindahkanmu antar distrik, bukan ke sesi terpisah.</small>
          <label class="rpg-field"><span>Bentuk prompt interaksi</span>
            <select id="promptShape">
              <option value="pill" ${state.settings.promptShape === "pill" ? "selected" : ""}>Kapsul</option>
              <option value="box" ${state.settings.promptShape === "box" ? "selected" : ""}>Kotak</option>
              <option value="circle" ${state.settings.promptShape === "circle" ? "selected" : ""}>Lingkaran</option>
            </select>
          </label>
          <div class="rpg-prompt-preview" aria-hidden="true">
            <span class="rpg-action-prompt"><kbd>E</kbd><span>Interaksi</span></span>
          </div>
          <label class="rpg-check"><input type="checkbox" id="showJoystick" ${state.settings.showJoystick ? "checked" : ""}> Tampilkan joystick di desktop</label>
          <label class="rpg-check"><input type="checkbox" id="reduceMotion" ${state.settings.reduceMotion ? "checked" : ""}> Kurangi animasi</label>
          ${isAdmin() ? `<label class="rpg-check"><input type="checkbox" id="showFps" ${state.settings.showFps ? "checked" : ""}> Tampilkan FPS (admin)</label>
          <label class="rpg-check"><input type="checkbox" id="adminDebug" ${state.settings.debug ? "checked" : ""}> Debug collision + telemetry (admin)</label>` : ""}
          <div class="rpg-inline-actions">
            <button type="button" class="rpg-btn ghost" data-act="reset-zoom">Reset Zoom</button>
            <button type="button" class="rpg-btn ghost" data-act="controls-help">Bantuan Kontrol</button>
          </div>
        </section>
        <section class="rpg-card">
          <h4>Audio</h4>
          <label class="rpg-check"><input type="checkbox" id="bgmToggle" ${audio.bgm ? "checked" : ""}> Musik latar 8-bit (custom)</label>
          <label class="rpg-field"><span>Volume musik</span><input id="musicVolume" type="range" min="0" max="1" step="0.05" value="${audio.music}"></label>
          <label class="rpg-field"><span>Efek suara</span><input id="sfxVolume" type="range" min="0" max="1" step="0.05" value="${audio.sfx}"></label>
          <label class="rpg-check"><input type="checkbox" id="muteAll" ${audio.muted ? "checked" : ""}> Bisukan semua audio</label>
          <hr class="rpg-hr">
          <h4>Akun</h4>
          <div class="rpg-stat-row"><span>Email</span><b>${esc(NS.api.readSession()?.email || "")}</b></div>
          <div class="rpg-stat-row"><span>Role JMKH</span><b>${esc(NS.api.readSession()?.role || "")}</b></div>
          <button type="button" class="rpg-btn danger" data-act="logout">Keluar dari JETRO RPG</button>
        </section>
      </div>
      <p class="rpg-disclaimer">JETRO RPG menyimpan progres di Supabase. Jangan bagikan akun. Semua transaksi ekonomi bersifat fiktif.</p>`;
  }

  /* ---------------------------------------------------------------------
     Admin
     --------------------------------------------------------------------- */
  function viewAdmin() {
    if (!isAdmin()) return '<div class="rpg-empty">Hanya owner/admin JMKH yang dapat membuka panel ini.</div>';
    const overview = state.adminOverview;
    const members = state.adminMembers || [];
    return `
      <div class="rpg-inline-actions" style="margin-bottom:10px">
        <button type="button" class="rpg-btn ghost sm" data-act="admin-debug">Toggle Debug Overlay</button>
        <button type="button" class="rpg-btn ghost sm" data-act="admin-reconnect">Reconnect Realtime</button>
      </div>
      <div class="rpg-admin-stats">
        ${overview ? Object.entries({
          Roadster: overview.characters, "Aktif 7h": overview.active7d, "Pesan 24h": overview.messages24h,
          "Laporan": overview.open_reports, "Guild": overview.guilds,
        }).map(([k, v]) => `<div><span>${esc(k)}</span><b>${fmtNum(v)}</b></div>`).join("") : '<div class="rpg-loading-inline">Memuat statistik…</div>'}
      </div>
      <div class="rpg-admin-grid">
        <section class="rpg-card">
          <h4>Cari Roadster</h4>
          <div class="rpg-toolbar-line"><input id="adminSearch" class="rpg-input" type="search" placeholder="Nama atau email…" value="${esc(state.adminQuery || "")}"><button type="button" class="rpg-btn" data-act="admin-search">Cari</button></div>
          <div class="rpg-admin-members">
            ${members.length ? members.map((m) => `<div class="rpg-admin-member">
              <div><strong>${esc(m.name)}</strong><small>${esc(m.email)} · ${esc(divisionName(m.division_key))} · Lv ${m.level}</small></div>
              <div class="rpg-admin-member-actions">
                <button type="button" class="rpg-btn ghost sm" data-act="admin-currency" data-id="${esc(m.character_id)}">Saldo</button>
                <button type="button" class="rpg-btn ghost sm" data-act="admin-rank" data-id="${esc(m.character_id)}">Rank</button>
                <button type="button" class="rpg-btn ghost sm danger" data-act="admin-ban" data-id="${esc(m.character_id)}">Ban</button>
              </div>
            </div>`).join("") : '<span class="rpg-muted">Cari anggota untuk mengelola.</span>'}
          </div>
        </section>
        <section class="rpg-card">
          <h4>Pengumuman</h4>
          <form id="adminAnnounceForm" class="rpg-form-stack">
            <input name="title" class="rpg-input" placeholder="Judul" required maxlength="80">
            <textarea name="body" class="rpg-input" rows="3" placeholder="Isi pengumuman" required maxlength="500"></textarea>
            <label class="rpg-check"><input type="checkbox" name="pinned"> Pin di ticker</label>
            <button type="submit" class="rpg-btn">Kirim Pengumuman</button>
          </form>
          <h4>Event</h4>
          <div class="rpg-feed">${(state.events || []).map((e) => `<div><b>${esc(e.name)}</b><span>${esc(e.description)}</span></div>`).join("") || '<span class="rpg-muted">Belum ada event.</span>'}</div>
        </section>
      </div>
      <section class="rpg-card">
        <h4>Konfigurasi Ekonomi</h4>
        <form id="adminConfigForm" class="rpg-config-grid">
          ${["starting_rupiah", "starting_usd", "starting_jet", "exchange_spread_bps", "trade_fee_bps", "daily_chat_limit", "max_exchange_rupiah", "max_exchange_usd"].map((key) => `<label><span>${esc(key)}</span><input name="${key}" class="rpg-input" value="${esc(JSON.stringify(state.config?.[key] ?? ""))}" ${typeof state.config?.[key] === "number" ? 'type="number" step="any"' : ""}></label>`).join("")}
          <button type="submit" class="rpg-btn">Simpan Konfigurasi</button>
        </form>
        <p class="rpg-muted">Nilai disimpan sebagai JSON. Perubahan langsung berlaku untuk transaksi berikutnya.</p>
      </section>
      <section class="rpg-card">
        <h4>Audit Log</h4>
        <div class="rpg-feed">${(overview?.recent || []).map((a) => `<div><b>${esc(a.action)}</b><span>${esc(a.target_type)} ${esc(a.target_id)} · ${esc(a.actor || "")}</span><small>${NS.api.timeAgo(a.created_at)}</small></div>`).join("") || '<span class="rpg-muted">Belum ada audit.</span>'}</div>
      </section>
      <div class="rpg-inline-actions"><a class="rpg-btn ghost" href="admin.html">Buka Admin JMKH lengkap</a></div>`;
  }

  /* ---------------------------------------------------------------------
     Panel bindings
     --------------------------------------------------------------------- */
  function bindPanelForms(root) {
    const fxForm = $("#fxForm", root);
    if (fxForm) fxForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const data = new FormData(fxForm);
      handlers.onExchange?.(data.get("side"), Number(data.get("amount")));
    });
    const chatForm = $("#chatPanelForm", root);
    if (chatForm) chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#chatPanelInput", root);
      if (input?.value.trim()) handlers.onChat?.(input.value.trim());
      input.value = "";
    });
    const dmForm = $("#dmForm", root);
    if (dmForm) dmForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#dmInput", root);
      if (input?.value.trim() && dmForm.dataset.target) handlers.onDmSend?.(dmForm.dataset.target, input.value.trim());
      input.value = "";
    });
    const orgSearch = $("#orgSearch", root);
    if (orgSearch) orgSearch.addEventListener("input", () => {
      const q = orgSearch.value.toLowerCase();
      for (const btn of $$(".rpg-org-member", root)) {
        const hit = !q || btn.textContent.toLowerCase().includes(q) || (btn.dataset.name || "").toLowerCase().includes(q);
        btn.hidden = !hit;
      }
      for (const node of $$(".rpg-org-node", root)) {
        node.open = q ? true : node.open;
      }
    });
    const dmSearch = $("#dmSearch", root);
    if (dmSearch) dmSearch.addEventListener("input", () => {
      const q = dmSearch.value.toLowerCase();
      for (const btn of $$("#dmDirectory .rpg-member-row", root)) btn.hidden = q && !btn.textContent.toLowerCase().includes(q);
    });
    const guildLogo = $("#guildLogoFile", root);
    if (guildLogo) guildLogo.addEventListener("change", () => {
      const file = guildLogo.files?.[0];
      if (file) handlers.onGuildUpload?.("logo", file);
    });
    const guildBanner = $("#guildBannerFile", root);
    if (guildBanner) guildBanner.addEventListener("change", () => {
      const file = guildBanner.files?.[0];
      if (file) handlers.onGuildUpload?.("banner", file);
    });
    const adminSearch = $("#adminSearch", root);
    if (adminSearch) adminSearch.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handlers.onAdminSearch?.(adminSearch.value.trim()); }
    });
    const announce = $("#adminAnnounceForm", root);
    if (announce) announce.addEventListener("submit", (e) => {
      e.preventDefault();
      const data = new FormData(announce);
      handlers.onAdminAnnounce?.({
        title: String(data.get("title") || ""), body: String(data.get("body") || ""),
        pinned: data.get("pinned") === "on",
      });
    });
    const config = $("#adminConfigForm", root);
    if (config) config.addEventListener("submit", (e) => {
      e.preventDefault();
      const data = new FormData(config);
      handlers.onAdminConfig?.({ ...Object.fromEntries(data.entries()) });
    });
  }

  /* ---------------------------------------------------------------------
     Global delegated interactions
     --------------------------------------------------------------------- */
  function bindGlobal() {
    document.addEventListener("click", (e) => {
      const panelBtn = e.target.closest("[data-panel]");
      if (panelBtn) {
        e.preventDefault();
        const name = panelBtn.dataset.panel;
        closeDrawer();
        handlers.onPanel?.(name);
        return;
      }
      const actBtn = e.target.closest("[data-act]");
      if (actBtn) {
        const act = actBtn.dataset.act;
        const id = actBtn.dataset.id || "";
        NS.audio.unlock();
        if (act === "edit-appearance") handlers.onEditAppearance?.();
        else if (act === "open-titles") { openPanel("achievements"); }
        else if (act === "item-open" || act === "equip-open") openEquipDialog(itemById(id));
        else if (act === "buy-open") openBuyDialog(itemById(id));
        else if (act === "item-owned") toast("Item ini sudah dimiliki.", "info");
        else if (act === "claim") handlers.onClaim?.(id);
        else if (act === "daily-bonus") handlers.onDailyBonus?.();
        else if (act === "daily-spin") handlers.onDailySpin?.();
        else if (act === "guild-join") handlers.onGuildJoin?.(id);
        else if (act === "guild-leave") handlers.onGuildLeave?.();
        else if (act === "guild-role") handlers.onGuildRole?.(id, actBtn.dataset.role);
        else if (act === "guild-transfer") handlers.onGuildTransfer?.(id);
        else if (act === "guild-kick") handlers.onGuildKick?.(id);
        else if (act === "guild-banner-place") handlers.onGuildBannerPlace?.();
        else if (act === "guild-open-room") handlers.onTravel?.("guild");
        else if (act === "guild-war-start") handlers.onGuildWarStart?.();
        else if (act === "admin-debug") handlers.onAdminDebug?.();
        else if (act === "admin-reconnect") handlers.onAdminReconnect?.();
        else if (act === "guild-save-profile") {
          const motto = $("#guildMotto")?.value || "";
          const bannerName = $("#guildBannerName")?.value || "";
          handlers.onGuildProfile?.({ motto, banner_name: bannerName });
        }
        else if (act === "travel") handlers.onTravel?.(id);
        else if (act === "trade-open") openTradeDialog(id);
        else if (act === "set-title") handlers.onSetTitle?.(id);
        else if (act === "view-profile") {
          const member = state.org?.assignments?.find((a) => a.character_id === id);
          if (member) openPanel("profile", { character: member, title: member.name });
        } else if (act === "dm") { chatTab = "dm"; dmTarget = id; handlers.onOpenDm?.(id); openPanel("chat"); }
        else if (act === "dm-open") { dmTarget = id; handlers.onOpenDm?.(id); }
        else if (act === "reload-org") handlers.onLoadOrg?.();
        else if (act === "delete-message") handlers.onDeleteMessage?.(Number(id));
        else if (act === "logout") handlers.onLogout?.();
        else if (act === "respawn") handlers.onRespawn?.();
        else if (act === "reset-zoom") NS.scene.resetZoom();
        else if (act === "controls-help") openControlsHelp();
        else if (act.startsWith("admin-")) handlers.onAdminAction?.(act, id);
        return;
      }
      const invSlot = e.target.closest("[data-inv-slot]");
      if (invSlot) {
        $$("[data-inv-slot]").forEach((b) => b.classList.toggle("active", b === invSlot));
        const slot = invSlot.dataset.invSlot;
        for (const card of $$("#inventoryGrid .rpg-item-card")) {
          const item = itemById(card.dataset.id);
          card.hidden = slot !== "all" && item?.slot !== slot;
        }
      }
      const questTab = e.target.closest("[data-quest-tab]");
      if (questTab) {
        $$("[data-quest-tab]").forEach((b) => b.classList.toggle("active", b === questTab));
        $$("[data-quest-group]").forEach((g) => { g.hidden = g.dataset.questGroup !== questTab.dataset.questTab; });
      }
      const careerTab = e.target.closest("[data-career-tab]");
      if (careerTab) {
        $$("[data-career-tab]").forEach((b) => b.classList.toggle("active", b === careerTab));
        $$("[data-career-pane]").forEach((p) => { p.hidden = p.dataset.careerPane !== careerTab.dataset.careerTab; });
      }
      const guildTab = e.target.closest("[data-guild-tab]");
      if (guildTab) {
        $$("[data-guild-tab]").forEach((b) => b.classList.toggle("active", b === guildTab));
        $$("[data-guild-pane]").forEach((p) => { p.hidden = p.dataset.guildPane !== guildTab.dataset.guildTab; });
      }
      const chatTabBtn = e.target.closest("[data-chat-tab]");
      if (chatTabBtn) {
        chatTab = chatTabBtn.dataset.chatTab;
        if (chatTab === "dm") handlers.onLoadDirectory?.();
        renderPanel();
      }
      const lb = e.target.closest("[data-leaderboard]");
      if (lb) {
        state.leaderboardKind = lb.dataset.leaderboard;
        handlers.onLeaderboard?.(lb.dataset.leaderboard);
      }
    });

    $("#rpgPanelClose").addEventListener("click", closePanel);
    $("#rpgPanelScrim").addEventListener("click", closePanel);
    $("#rpgDialogClose").addEventListener("click", closeDialog);
    $("#rpgDialogScrim").addEventListener("click", closeDialog);
    $("#rpgMenuBtn").addEventListener("click", openDrawer);
    $("#rpgDrawerClose").addEventListener("click", closeDrawer);
    $("#rpgDrawerScrim").addEventListener("click", closeDrawer);
    $("#drawerLogout").addEventListener("click", () => handlers.onLogout?.());
    $("#hudSettingsBtn").addEventListener("click", () => handlers.onPanel?.("settings"));
    $("#hudOnline")?.addEventListener("click", () => handlers.onOnlineRoster?.());
    $("#hudPlayerCard").addEventListener("click", () => handlers.onPanel?.("character"));
    $("#chatExpandBtn").addEventListener("click", () => handlers.onPanel?.("chat"));
    $("#rpgTickerClose").addEventListener("click", () => {
      sessionStorage.setItem("jetro-rpg.ticker.closed", "1");
      $("#rpgTicker").hidden = true;
    });
    $("#rpgTicker").addEventListener("click", (e) => { if (!e.target.closest("button")) openPanel("announcements"); });
    $("#rpgActionPrompt").addEventListener("click", () => handlers.onInteract?.());
    $("#rpgTouchAction").addEventListener("pointerdown", (e) => { e.preventDefault(); handlers.onInteract?.(); });
    $("#rpgTouchEmote").addEventListener("click", () => toggleEmoteTray());
    $("#rpgTouchChat").addEventListener("click", () => handlers.onPanel?.("chat"));
    $("#rpgTouchMenu").addEventListener("click", openDrawer);
    $("#rpgTouchRun").addEventListener("click", () => {
      const btn = $("#rpgTouchRun");
      const next = btn.getAttribute("aria-pressed") !== "true";
      btn.setAttribute("aria-pressed", String(next));
      NS.scene.setRunning(next);
      toast(next ? "Mode lari aktif." : "Mode jalan aktif.", "info");
    });
    for (const btn of $$("#rpgEmoteTray [data-emote]")) {
      btn.addEventListener("click", () => {
        const emote = btn.dataset.emote;
        $("#rpgEmoteTray").hidden = true;
        handlers.onEmote?.(emote);
      });
    }
    $("#chatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("#chatInput");
      const text = input.value.trim();
      if (text) handlers.onChat?.(text);
      input.value = "";
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("#rpgDialog").hidden) closeDialog();
        else if (!$("#rpgPanel").hidden) closePanel();
        else closeDrawer();
      }
      if (e.key === "Enter" && !$("#rpgPanel").hidden && !e.target.closest("input,textarea,select,button")) {
        const form = $("#chatPanelForm");
        if (form) $("#chatPanelInput").focus();
      }
    });
    $("#rpgPanelTabs").addEventListener("click", (e) => {
      const tab = e.target.closest("[data-tab]");
      if (tab) handlers.onPanelTab?.(tab.dataset.tab);
    });
    bindJoystick();
  }

  function openDrawer() {
    $("#rpgDrawer").hidden = false;
    $("#rpgDrawerScrim").hidden = false;
    $("#rpgMenuBtn").setAttribute("aria-expanded", "true");
    renderDrawerProfile();
  }
  function closeDrawer() {
    $("#rpgDrawer").hidden = true;
    $("#rpgDrawerScrim").hidden = true;
    $("#rpgMenuBtn").setAttribute("aria-expanded", "false");
  }
  function toggleEmoteTray() {
    const tray = $("#rpgEmoteTray");
    tray.hidden = !tray.hidden;
  }

  /* ---------------------------------------------------------------------
     Joystick + tap-to-move hint
     --------------------------------------------------------------------- */
  function bindJoystick() {
    const base = $("#rpgJoystick");
    const knob = $("#rpgJoystickKnob");
    if (!base || !knob) return;
    let active = false;
    let id = null;
    let center = { x: 0, y: 0 };
    const radius = 42;
    const start = (e) => {
      active = true;
      id = e.pointerId;
      const rect = base.getBoundingClientRect();
      center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      base.setPointerCapture?.(id);
      move(e);
      NS.audio.unlock();
      e.preventDefault();
    };
    const move = (e) => {
      if (!active || e.pointerId !== id) return;
      const dx = e.clientX - center.x;
      const dy = e.clientY - center.y;
      const len = Math.hypot(dx, dy) || 1;
      const clamped = Math.min(radius, len);
      const nx = (dx / len) * clamped;
      const ny = (dy / len) * clamped;
      knob.style.transform = `translate(${nx}px, ${ny}px)`;
      NS.scene.setJoystick((dx / len) * (clamped / radius), (dy / len) * (clamped / radius));
      e.preventDefault();
    };
    const end = (e) => {
      if (id != null && e.pointerId !== id) return;
      active = false;
      id = null;
      knob.style.transform = "";
      NS.scene.setJoystick(0, 0);
    };
    base.addEventListener("pointerdown", start);
    base.addEventListener("pointermove", move);
    base.addEventListener("pointerup", end);
    base.addEventListener("pointercancel", end);
    base.addEventListener("pointerleave", (e) => { if (active) end(e); });
  }

  /* ---------------------------------------------------------------------
     Dialogs
     --------------------------------------------------------------------- */
  function openDialog({ title, body, actions = [], wide = false, onOpen }) {
    dialog = { title, body, actions, wide, onOpen };
    $("#rpgDialogTitle").textContent = title || "Konfirmasi";
    $("#rpgDialogBody").innerHTML = body || "";
    const foot = $("#rpgDialogFoot");
    foot.innerHTML = "";
    for (const action of actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rpg-btn " + (action.ghost ? "ghost" : "") + (action.danger ? " danger" : "");
      btn.textContent = action.label;
      btn.disabled = !!action.disabled;
      btn.addEventListener("click", () => action.onClick?.(btn));
      foot.appendChild(btn);
    }
    $("#rpgDialog").classList.toggle("wide", !!wide);
    $("#rpgDialog").hidden = false;
    $("#rpgDialogScrim").hidden = false;
    onOpen?.( $("#rpgDialogBody") );
    NS.audio.sfx("ui_click");
  }
  function closeDialog() {
    dialog = null;
    $("#rpgDialog").hidden = true;
    $("#rpgDialogScrim").hidden = true;
    $("#rpgDialogBody").innerHTML = "";
    $("#rpgDialogFoot").innerHTML = "";
  }

  function colorChoices(item, ownedColors = null) {
    if (!item?.tintable) return "";
    const list = paletteForSlot(item.slot).filter((c) => !ownedColors || ownedColors.includes(c.id));
    return `<div class="rpg-color-row">${list.map((c) => `<button type="button" class="rpg-color ${c.id}" style="--swatch:${esc(c.hex)}" data-color="${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`).join("")}</div>`;
  }

  function openEquipDialog(item) {
    if (!item) return;
    const ownedColors = (state.inventory || []).filter((i) => i.item_id === item.id).map((i) => i.color).filter(Boolean);
    let color = equippedBySlot(item.slot)?.item_id === item.id ? equippedBySlot(item.slot).color : (item.tintable ? (ownedColors[0] || item.defaultColor || paletteForSlot(item.slot)[0]?.id || "") : "");
    openDialog({
      title: item.name,
      body: `<div class="rpg-dialog-item"><span class="rpg-chip">${esc(slotLabel(item.slot))}</span><p>${esc(item.description)}</p>${colorChoices(item, ownedColors)}</div>`,
      actions: [
        { label: "Batal", ghost: true, onClick: closeDialog },
        { label: "Pasang", onClick: () => { closeDialog(); handlers.onEquip?.(item.id, color); } },
      ],
      onOpen: (root) => {
        for (const btn of $$("[data-color]", root)) {
          btn.addEventListener("click", () => {
            color = btn.dataset.color;
            $$("[data-color]", root).forEach((b) => b.classList.toggle("active", b === btn));
            const preview = $("#buyPreview", root);
            if (preview && item) NS.avatar.renderPortrait(preview, previewAppearance(item, color), { scale: 3 });
          });
        }
        const active = root.querySelector(`[data-color="${color}"]`);
        if (active) active.classList.add("active");
      },
    });
  }

  function openBuyDialog(item) {
    if (!item) return;
    let color = item.tintable ? (item.defaultColor || paletteForSlot(item.slot)[0]?.id || "") : "";
    const price = item.currency === "IDR" ? fmtRp(item.price) : item.currency === "USD" ? fmtUsd(item.price) : item.price + " JET";
    openDialog({
      title: "Beli " + item.name,
      body: `<div class="rpg-dialog-item"><span class="rpg-chip">${esc(slotLabel(item.slot))} · ${esc(item.rarity)}</span><p>${esc(item.description)}</p><p class="rpg-price">${price}</p>${colorChoices(item)}</div>`,
      actions: [
        { label: "Batal", ghost: true, onClick: closeDialog },
        { label: "Beli", onClick: () => { closeDialog(); handlers.onBuy?.(item.id, color); } },
      ],
      onOpen: (root) => {
        for (const btn of $$("[data-color]", root)) {
          btn.addEventListener("click", () => {
            color = btn.dataset.color;
            $$("[data-color]", root).forEach((b) => b.classList.toggle("active", b === btn));
            const preview = $("#buyPreview", root);
            if (preview && item) NS.avatar.renderPortrait(preview, previewAppearance(item, color), { scale: 3 });
          });
        }
        const active = root.querySelector(`[data-color="${color}"]`);
        if (active) active.classList.add("active");
        const preview = $("#buyPreview", root);
        if (preview) NS.avatar.renderPortrait(preview, previewAppearance(item, color), { scale: 3 });
      },
    });
  }

  function openTradeDialog(ticker) {
    const stock = state.stocks.find((s) => s.ticker === ticker);
    if (!stock) return;
    let side = "buy";
    const maxShares = side === "buy"
      ? Math.floor((stock.currency === "USD" ? state.character.usd : state.character.rupiah) / Math.max(0.01, Number(stock.price) * 1.003))
      : (state.portfolio.find((p) => p.ticker === ticker)?.shares || 0);
    openDialog({
      title: `${stock.ticker} · ${stock.name}`,
      wide: true,
      body: `<div class="rpg-trade-dialog">
        <div class="rpg-trade-head"><span class="rpg-chip">${esc(stock.sector)}</span><b>${stock.currency === "USD" ? fmtUsd(stock.price) : fmtRp(stock.price)}</b><small class="${Number(stock.change_pct) >= 0 ? "up" : "down"}">${Number(stock.change_pct || 0).toFixed(2)}%</small></div>
        <div class="rpg-tabs" data-trade-side><button type="button" class="active" data-side="buy">Beli</button><button type="button" data-side="sell">Jual</button></div>
        <label class="rpg-field"><span>Jumlah lembar</span><input id="tradeShares" class="rpg-input" type="number" min="1" step="1" value="1"></label>
        <div class="rpg-trade-summary"><span>Estimasi total</span><b id="tradeTotal">-</b><small id="tradeHint">Biaya transaksi ${state.config?.trade_fee_bps || 25} bps. Kepemilikan saat ini: ${maxShares} lembar.</small></div>
      </div>`,
      actions: [
        { label: "Batal", ghost: true, onClick: closeDialog },
        { label: "Konfirmasi", onClick: () => {
          const shares = Math.max(1, Math.floor(Number($("#tradeShares")?.value || 1)));
          closeDialog();
          handlers.onTrade?.(ticker, side, shares);
        } },
      ],
      onOpen: (root) => {
        const input = $("#tradeShares", root);
        const total = $("#tradeTotal", root);
        const hint = $("#tradeHint", root);
        const fee = Number(state.config?.trade_fee_bps || 25) / 10000;
        const update = () => {
          const shares = Math.max(0, Math.floor(Number(input.value || 0)));
          const gross = shares * Number(stock.price);
          const feeValue = gross * fee;
          const value = side === "buy" ? gross + feeValue : gross - feeValue;
          total.textContent = stock.currency === "USD" ? fmtUsd(value) : fmtRp(value);
        };
        input.addEventListener("input", update);
        for (const btn of $$("[data-side]", root)) {
          btn.addEventListener("click", () => {
            side = btn.dataset.side;
            $$("[data-side]", root).forEach((b) => b.classList.toggle("active", b === btn));
            update();
          });
        }
        update();
      },
    });
  }

  function openControlsHelp() {
    openDialog({
      title: "Kontrol JETRO RPG",
      body: `<div class="rpg-help">
        <div><kbd>W A S D</kbd> / <kbd>↑←↓→</kbd><span>Jalan</span></div>
        <div><kbd>Shift</kbd><span>Lari</span></div>
        <div><kbd>E</kbd><span>Interaksi / masuk portal</span></div>
        <div><kbd>Klik / Tap</kbd><span>Jalan otomatis ke titik</span></div>
        <div><kbd>Scroll / Pinch</kbd><span>Zoom kamera</span></div>
        <div><kbd>Esc</kbd><span>Tutup panel</span></div>
        <p>Mobile: joystick kiri bawah, tombol aksi besar di kanan bawah, tap dunia untuk jalan otomatis. Semua tombol minimal 44px.</p>
      </div>`,
      actions: [{ label: "Mengerti", onClick: closeDialog }],
    });
  }

  /* ---------------------------------------------------------------------
     Character creator
     --------------------------------------------------------------------- */
  const creatorDefaults = () => NS.avatar.defaults();

  function starterItems(slot) {
    const starter = new Set(state.content.starterItems || []);
    return (state.content.items || []).filter((i) => i.slot === slot && (starter.has(i.id) || i.collection === "starter"));
  }

  function showCreator(mode = "create", appearance = null) {
    creator = {
      mode,
      tab: "body",
      appearance: { ...creatorDefaults(), ...(appearance || {}) },
      name: state.character?.name || "",
      animate: true,
      dir: "S",
      frame: 0,
      last: performance.now(),
      raf: 0,
    };
    $("#rpgCreator").hidden = false;
    document.body.classList.add("rpg-creator-open");
    $("#creatorClose").hidden = mode !== "edit";
    $("#creatorCreate").textContent = mode === "edit" ? "Simpan Penampilan" : "Masuk Jetro City";
    $("#creatorName").value = creator.name;
    $("#creatorName").disabled = mode === "edit";
    $("#creatorPreviewName").textContent = creator.name || "Roadster Baru";
    const meta = `${positionTitle(state.character?.career_rank || 1)} · ${divisionName(state.character?.division_key)}`;
    $("#creatorPreviewMeta").textContent = meta;
    renderCreatorOptions();
    updateCreatorPreview();
    startCreatorLoop();
  }

  function hideCreator() {
    if (creator?.raf) cancelAnimationFrame(creator.raf);
    creator = null;
    $("#rpgCreator").hidden = true;
    document.body.classList.remove("rpg-creator-open");
  }

  function startCreatorLoop() {
    if (!creator) return;
    const loop = (now) => {
      if (!creator) return;
      const delta = now - creator.last;
      creator.last = now;
      if (creator.animate) {
        creator.frame += delta / 1000;
        if (creator.frame > 2.2) { creator.frame = 0; creator.dir = creator.dir === "S" ? "E" : creator.dir === "E" ? "N" : "S"; }
      }
      updateCreatorPreview();
      creator.raf = requestAnimationFrame(loop);
    };
    creator.raf = requestAnimationFrame(loop);
  }

  function updateCreatorPreview() {
    if (!creator) return;
    const canvas = $("#creatorCanvas");
    if (!canvas) return;
    const anim = creator.animate ? (creator.dir === "S" ? "idle" : "walk") : "idle";
    const local = creator.animate ? Math.floor(creator.frame * 6) : 0;
    NS.avatar.renderPortrait(canvas, creator.appearance, {
      anim, dir: creator.dir, local, scale: 5,
    });
    $("#creatorPreviewName").textContent = $("#creatorName")?.value || "Roadster Baru";
  }

  function creatorOptionButton(label, active, attrs, swatch) {
    return `<button type="button" class="rpg-creator-option ${active ? "active" : ""}" ${attrs}>
      ${swatch ? `<span class="rpg-creator-swatch" style="--swatch:${esc(swatch)}"></span>` : ""}
      <span>${esc(label)}</span>
    </button>`;
  }

  function renderCreatorOptions() {
    if (!creator) return;
    const root = $("#creatorOptions");
    const a = creator.appearance;
    const tabs = $("#creatorTabs");
    for (const btn of $$("button", tabs)) btn.classList.toggle("active", btn.dataset.tab === creator.tab);
    if (creator.tab === "body") {
      root.innerHTML = `<div class="rpg-option-label">Warna kulit</div><div class="rpg-option-grid">${state.content.avatar.skinTones.map((tone) => creatorOptionButton(tone.name, a.skin === tone.id, `data-creator="skin" data-value="${esc(tone.id)}"`, tone.hex)).join("")}</div>`;
    } else if (creator.tab === "face") {
      const faces = state.content.items.filter((i) => i.slot === "face");
      root.innerHTML = `<div class="rpg-option-label">Bentuk wajah</div><div class="rpg-option-grid">${faces.map((item) => creatorOptionButton(item.name, a.face === item.sheet || a.face === item.id, `data-creator="face" data-value="${esc(item.sheet)}"`)).join("")}</div>`;
    } else if (creator.tab === "hair") {
      const hairs = state.content.items.filter((i) => i.slot === "hair");
      root.innerHTML = `<div class="rpg-option-label">Model rambut</div><div class="rpg-option-grid">${hairs.map((item) => creatorOptionButton(item.name, a.hair === item.sheet || a.hair === item.id, `data-creator="hair" data-value="${esc(item.sheet)}"`)).join("")}</div>
        <div class="rpg-option-label">Warna rambut</div><div class="rpg-color-row">${state.content.avatar.hairColors.map((c) => `<button type="button" class="rpg-color ${a.hairColor === c.id ? "active" : ""}" style="--swatch:${esc(c.hex)}" data-creator="hairColor" data-value="${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`).join("")}</div>`;
    } else if (creator.tab === "outfit") {
      const tops = starterItems("top");
      const bottoms = starterItems("bottom");
      const shoes = starterItems("shoes");
      root.innerHTML = `
        <div class="rpg-option-label">Atasan</div><div class="rpg-option-grid">${tops.map((item) => creatorOptionButton(item.name, a.top === item.sheet || a.top === item.id, `data-creator="top" data-value="${esc(item.sheet)}"` )).join("")}</div>
        <div class="rpg-option-label">Warna atasan</div><div class="rpg-color-row">${state.content.avatar.clothColors.map((c) => `<button type="button" class="rpg-color ${a.topColor === c.id ? "active" : ""}" style="--swatch:${esc(c.hex)}" data-creator="topColor" data-value="${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`).join("")}</div>
        <div class="rpg-option-label">Bawahan</div><div class="rpg-option-grid">${bottoms.map((item) => creatorOptionButton(item.name, a.bottom === item.sheet || a.bottom === item.id, `data-creator="bottom" data-value="${esc(item.sheet)}"`)).join("")}</div>
        <div class="rpg-option-label">Warna bawahan</div><div class="rpg-color-row">${state.content.avatar.clothColors.map((c) => `<button type="button" class="rpg-color ${a.bottomColor === c.id ? "active" : ""}" style="--swatch:${esc(c.hex)}" data-creator="bottomColor" data-value="${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`).join("")}</div>
        <div class="rpg-option-label">Sepatu</div><div class="rpg-option-grid">${shoes.map((item) => creatorOptionButton(item.name, a.shoes === item.sheet || a.shoes === item.id, `data-creator="shoes" data-value="${esc(item.sheet)}"`)).join("")}</div>
        <div class="rpg-option-label">Warna sepatu</div><div class="rpg-color-row">${state.content.avatar.shoeColors.map((c) => `<button type="button" class="rpg-color ${a.shoesColor === c.id ? "active" : ""}" style="--swatch:${esc(c.hex)}" data-creator="shoesColor" data-value="${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`).join("")}</div>`;
    } else {
      root.innerHTML = `<div class="rpg-option-label">Aksesori tambahan</div>
        <div class="rpg-option-grid">
          ${creatorOptionButton("Tanpa aksesori", !a.hat && !a.faceAcc && !a.back, `data-creator="none" data-value="1"`)}
          ${creatorOptionButton("Kacamata", a.faceAcc === "face_acc_glasses", `data-creator="faceAcc" data-value="face_acc_glasses"`)}
          ${creatorOptionButton("Topi Roadster", a.hat === "hat_cap", `data-creator="hat" data-value="hat_cap"`)}
          ${creatorOptionButton("Tas", a.back === "back_backpack", `data-creator="back" data-value="back_backpack"`)}
        </div>
        <div class="rpg-option-label">Warna topi</div><div class="rpg-color-row">${state.content.avatar.hatColors.map((c) => `<button type="button" class="rpg-color ${a.hatColor === c.id ? "active" : ""}" style="--swatch:${esc(c.hex)}" data-creator="hatColor" data-value="${esc(c.id)}" title="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`).join("")}</div>`;
    }
  }

  function bindCreator() {
    $("#creatorTabs").addEventListener("click", (e) => {
      const tab = e.target.closest("[data-tab]");
      if (!tab || !creator) return;
      creator.tab = tab.dataset.tab;
      renderCreatorOptions();
    });
    $("#creatorOptions").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-creator]");
      if (!btn || !creator) return;
      const field = btn.dataset.creator;
      const value = btn.dataset.value;
      if (field === "none") { creator.appearance.hat = ""; creator.appearance.faceAcc = ""; creator.appearance.back = ""; }
      else if (["skin", "hairColor", "topColor", "bottomColor", "shoesColor", "hatColor"].includes(field)) creator.appearance[field] = value;
      else if (field === "face") creator.appearance.face = value;
      else if (field === "hair") creator.appearance.hair = value;
      else if (field === "top") creator.appearance.top = value;
      else if (field === "bottom") creator.appearance.bottom = value;
      else if (field === "shoes") creator.appearance.shoes = value;
      else if (field === "hat") creator.appearance.hat = value;
      else if (field === "faceAcc") creator.appearance.faceAcc = value;
      else if (field === "back") creator.appearance.back = value;
      renderCreatorOptions();
      updateCreatorPreview();
      NS.audio.sfx("ui_click");
    });
    $("#creatorName").addEventListener("input", () => {
      if (!creator) return;
      creator.name = $("#creatorName").value;
      $("#creatorPreviewName").textContent = creator.name || "Roadster Baru";
      const hint = $("#creatorNameHint");
      const len = creator.name.trim().length;
      hint.textContent = len < 3 || len > 24 ? "Nama harus 3–24 karakter." : "Nama terlihat bagus.";
      hint.classList.toggle("bad", len < 3 || len > 24);
    });
    $("#creatorRandom").addEventListener("click", () => {
      if (!creator) return;
      const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
      const a = creator.appearance;
      a.skin = pick(state.content.avatar.skinTones).id;
      a.face = pick(state.content.items.filter((i) => i.slot === "face")).sheet;
      a.hair = pick(state.content.items.filter((i) => i.slot === "hair")).sheet;
      a.hairColor = pick(state.content.avatar.hairColors).id;
      a.topColor = pick(state.content.avatar.clothColors).id;
      a.bottomColor = pick(state.content.avatar.clothColors).id;
      a.shoesColor = pick(state.content.avatar.shoeColors).id;
      renderCreatorOptions();
      updateCreatorPreview();
    });
    $("#creatorAnimate").addEventListener("click", () => {
      if (!creator) return;
      creator.animate = !creator.animate;
      $("#creatorAnimate").classList.toggle("active", creator.animate);
    });
    for (const btn of $$("[data-dir]")) {
      btn.addEventListener("click", () => {
        if (!creator) return;
        creator.dir = btn.dataset.dir;
        $$("[data-dir]").forEach((b) => b.classList.toggle("active", b === btn));
      });
    }
    $("#creatorCreate").addEventListener("click", () => {
      if (!creator) return;
      const name = creator.name.trim();
      if (creator.mode === "create" && (name.length < 3 || name.length > 24)) {
        $("#creatorNameHint").textContent = "Nama harus 3–24 karakter.";
        $("#creatorNameHint").classList.add("bad");
        $("#creatorName").focus();
        return;
      }
      const btn = $("#creatorCreate");
      btn.disabled = true;
      if (creator.mode === "edit") handlers.onSaveAppearance?.(creator.appearance).finally(() => { btn.disabled = false; });
      else handlers.onCreate?.(name, creator.appearance).finally(() => { btn.disabled = false; });
    });
    $("#creatorClose").addEventListener("click", hideCreator);
  }

  /* ---------------------------------------------------------------------
     Loading / boot
     --------------------------------------------------------------------- */
  function setLoading(progress, text) {
    $("#rpgLoading").hidden = false;
    $("#rpgLoadingBar").style.width = Math.max(4, Math.min(100, Math.round(progress * 100))) + "%";
    if (text) $("#rpgLoadingText").textContent = text;
  }
  function hideLoading() { $("#rpgLoading").hidden = true; }
  function setGateError(message) {
    const el = $("#rpgGateMsg");
    if (el) el.textContent = message || "";
  }
  function showPending(profile) {
    $("#rpgLoginCard").hidden = true;
    $("#rpgPendingCard").hidden = false;
    const status = profile?.status || NS.api.readSession()?.status || "pending";
    if (status === "rejected") {
      $("#rpgPendingEyebrow").textContent = "AKSES DITOLAK";
      $("#rpgPendingTitle").textContent = "Akun belum aktif";
      $("#rpgPendingText").textContent = "Pendaftaran akun ini ditolak. Hubungi admin JMKH jika menurutmu ini keliru.";
    } else {
      $("#rpgPendingEyebrow").textContent = "AKSES DIBATASI";
      $("#rpgPendingTitle").textContent = "Menunggu persetujuan";
      $("#rpgPendingText").textContent = "Akunmu sudah terdaftar. Admin perlu menyetujui sebelum Jetro City bisa dibuka.";
    }
    $("#rpgGate").classList.remove("hidden");
  }

  function mount(appState, appHandlers) {
    state = appState;
    handlers = appHandlers || {};
    if (!mounted) {
      mounted = true;
      bindGlobal();
      bindCreator();
    }
    renderHUD();
    renderDrawerProfile();
    renderChatDock();
    setOnline(1);
    hydratePortraits();
  }

  function setState(next) {
    state = next;
    renderHUD();
    renderDrawerProfile();
    renderChatDock();
    if (panel) renderPanel();
  }

  function setChat(messages) {
    state.chat = messages;
    renderChatDock();
    if (panel === "chat") renderPanel();
  }

  function appendChat(message) {
    if (!message) return;
    if (!state.chat.some((m) => m.id === message.id)) state.chat.push(message);
    state.chat = state.chat.slice(-80);
    renderChatDock();
    if (panel === "chat") renderPanel();
  }

  function setDms(messages) {
    state.dms = messages;
    if (panel === "chat") renderPanel();
  }

  function setOnlineCount(count) { setOnline(count); }
  function setRoom(room, spawn) { showRoomIntro(room, spawn); renderHUD(); }
  function setPanelData(key, value) { state[key] = value; }
  function refreshPanel() { if (panel) renderPanel(); }

  NS.ui = {
    mount, setState, setChat, appendChat, setDms, setOnlineCount, setRoom,
    openPanel, closePanel, refreshPanel, renderPanel, setPanelData,
    toast, showPrompt, showRoomIntro, setLoading, hideLoading, setGateError, showPending,
    showCreator, hideCreator, updateCreatorPreview,
    openDialog, closeDialog, openControlsHelp, animateDailyWheel,
    renderChatDock, setChatTab: (tab) => { chatTab = tab; }, setDmTarget: (id) => { dmTarget = id; },
    setRealtimeStatus,
    setAdminData: (key, value) => { state[key] = value; if (panel === "admin") renderPanel(); },
    scrollChat,
  };
})();
