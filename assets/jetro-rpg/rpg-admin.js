/* JETRO RPG — admin control center for the JMKH admin page.
 *
 * Rendered into #tab-rpg by src/js/admin.js. All mutations call the same
 * server-authoritative RPCs as the game and are audited in rpg_admin_audit.
 */
(function () {
  "use strict";
  const ENV = window.__JM_ENV__ || {};
  const SB_URL = String(ENV.supabaseUrl || "").replace(/\/+$/, "");
  const SB_KEY = String(ENV.supabaseKey || "");
  const AUTH_KEY = "jmhub.auth";
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v) => Number(v || 0).toLocaleString("id-ID");
  let state = {
    overview: null,
    members: [],
    query: "",
    selected: "",
    busy: false,
    error: "",
    loaded: false,
  };
  let target = null;

  function session() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); } catch (e) { return null; }
  }
  function isAdmin() {
    return ["owner", "admin"].includes(String(session()?.role || ""));
  }
  async function rpc(name, payload = {}) {
    const sess = session();
    if (!sess?.access_token) throw new Error("Sesi admin tidak ditemukan. Muat ulang halaman.");
    const response = await fetch(SB_URL + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: {
        apikey: SB_KEY,
        Authorization: "Bearer " + sess.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        throw new Error(data.message || data.error || data.hint || "RPC gagal.");
      } catch (e) {
        throw new Error(text || "RPC gagal.");
      }
    }
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  function ensureStyle() {
    if (document.getElementById("jetroRpgAdminStyle")) return;
    const style = document.createElement("style");
    style.id = "jetroRpgAdminStyle";
    style.textContent = `
.rpg-adm{display:grid;gap:14px}
.rpg-adm-head{display:flex;justify-content:space-between;gap:14px;align-items:flex-start;flex-wrap:wrap;padding:16px;border:1px solid var(--line,#d8dee8);border-radius:14px;background:linear-gradient(120deg,rgba(24,74,142,.08),rgba(245,194,32,.06))}
.rpg-adm-head h2{margin:0 0 4px;font-size:20px}
.rpg-adm-head p{margin:0;color:var(--muted,#64748b);font-size:12px;line-height:1.5;max-width:680px}
.rpg-adm-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
.rpg-adm-stat{padding:10px 12px;border:1px solid var(--line,#d8dee8);border-radius:10px;background:var(--panel,#fff)}
.rpg-adm-stat span{display:block;font-size:9px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted,#64748b)}
.rpg-adm-stat b{display:block;margin-top:2px;font-size:16px}
.rpg-adm-grid{display:grid;grid-template-columns:1.2fr .8fr;gap:12px;align-items:start}
.rpg-adm-card{padding:13px;border:1px solid var(--line,#d8dee8);border-radius:12px;background:var(--panel,#fff)}
.rpg-adm-card h3{margin:0 0 9px;font-size:13px}
.rpg-adm-card p{margin:0 0 8px;color:var(--muted,#64748b);font-size:11px;line-height:1.5}
.rpg-adm-row{display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin-bottom:7px}
.rpg-adm-row input,.rpg-adm-row select,.rpg-adm-row textarea{min-height:34px;padding:6px 8px;border:1px solid var(--line,#d8dee8);border-radius:7px;background:var(--panel,#fff);color:inherit;font:inherit;font-size:11px;min-width:0;flex:1}
.rpg-adm-row textarea{min-height:64px;resize:vertical}
.rpg-adm-btn{display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:6px 11px;border:1px solid var(--line,#d8dee8);border-radius:7px;background:var(--panel,#fff);color:inherit;font-size:11px;font-weight:700;cursor:pointer;text-decoration:none}
.rpg-adm-btn.primary{background:#f5c220;border-color:#e0ae12;color:#17233a}
.rpg-adm-btn.danger{background:#fde8e8;border-color:#f3b4b4;color:#8d2020}
.rpg-adm-btn.sm{min-height:27px;padding:4px 8px;font-size:10px}
.rpg-adm-list{display:grid;gap:5px;max-height:420px;overflow:auto}
.rpg-adm-member{display:flex;justify-content:space-between;gap:8px;align-items:center;padding:7px 8px;border:1px solid var(--line,#d8dee8);border-radius:8px;flex-wrap:wrap}
.rpg-adm-member.active{border-color:#d9a90e;background:rgba(245,194,32,.08)}
.rpg-adm-member b{display:block;font-size:11px}
.rpg-adm-member small{display:block;color:var(--muted,#64748b);font-size:9px}
.rpg-adm-feed{display:grid;gap:4px;max-height:240px;overflow:auto}
.rpg-adm-feed div{padding:6px 8px;border-radius:6px;background:rgba(0,0,0,.025);font-size:10px}
.rpg-adm-feed b{display:block}
.rpg-adm-feed small{color:var(--muted,#64748b);font-size:9px}
.rpg-adm-msg{padding:8px 10px;border-radius:8px;background:rgba(24,74,142,.08);font-size:11px}
.rpg-adm-msg.error{background:#fde8e8;color:#8d2020}
@media(max-width:900px){.rpg-adm-grid{grid-template-columns:1fr}.rpg-adm-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
    document.head.appendChild(style);
  }

  function view() {
    const o = state.overview;
    const selected = state.members.find((m) => m.character_id === state.selected);
    return `
      <div class="rpg-adm">
        <div class="rpg-adm-head">
          <div>
            <h2>JETRO RPG · Admin Control Center</h2>
            <p>Kelola ekonomi fiktif, jabatan roleplay, event, pengumuman, dan audit. Semua aksi tercatat. Jabatan di game tidak mengubah jabatan nyata.</p>
          </div>
          <div class="rpg-adm-row">
            <a class="rpg-adm-btn primary" href="rpg.html" target="_blank" rel="noopener">Buka game ↗</a>
            <button type="button" class="rpg-adm-btn" data-rpg-admin-act="reload">Muat ulang</button>
          </div>
        </div>
        ${state.error ? `<div class="rpg-adm-msg error">${esc(state.error)}</div>` : ""}
        <div class="rpg-adm-stats">
          ${o ? [
            ["Roadster", o.characters], ["Aktif 7h", o.active7d], ["Pesan 24h", o.messages24h],
            ["Laporan", o.open_reports], ["Guild", o.guilds],
          ].map(([k, v]) => `<div class="rpg-adm-stat"><span>${esc(k)}</span><b>${fmt(v)}</b></div>`).join("") : '<div class="rpg-adm-msg">Memuat statistik…</div>'}
        </div>
        <div class="rpg-adm-grid">
          <section class="rpg-adm-card">
            <h3>Cari & Kelola Roadster</h3>
            <div class="rpg-adm-row">
              <input id="rpgAdmSearch" type="search" placeholder="Nama atau email…" value="${esc(state.query)}">
              <button type="button" class="rpg-adm-btn" data-rpg-admin-act="search">Cari</button>
            </div>
            <div class="rpg-adm-list">
              ${state.members.length ? state.members.map((m) => `<button type="button" class="rpg-adm-member ${m.character_id === state.selected ? "active" : ""}" data-rpg-admin-act="select" data-id="${esc(m.character_id)}">
                <span><b>${esc(m.name)}</b><small>${esc(m.email || "-")} · ${esc(m.division_key || "-")} · Lv ${m.level} · Rank ${m.career_rank}</small></span>
                <span><small>Rp ${fmt(m.rupiah)} · $${Number(m.usd || 0).toFixed(2)} · ${fmt(m.jet)} JET</small></span>
              </button>`).join("") : '<p>Belum ada karakter atau pencarian kosong.</p>'}
            </div>
            ${selected ? `
              <hr style="border:0;border-top:1px solid var(--line,#d8dee8);margin:12px 0">
              <h3>Kelola · ${esc(selected.name)}</h3>
              <div class="rpg-adm-row">
                <select id="rpgAdmCurrency"><option value="IDR">IDR</option><option value="USD">USD</option><option value="JET">JET</option></select>
                <input id="rpgAdmAmount" type="number" min="0" step="0.01" value="${selected.rupiah ?? 0}" aria-label="Jumlah saldo">
                <input id="rpgAdmReason" type="text" maxlength="200" placeholder="Alasan audit">
                <button type="button" class="rpg-adm-btn primary" data-rpg-admin-act="currency">Set Saldo</button>
              </div>
              <div class="rpg-adm-row">
                <select id="rpgAdmRank">${(state.overview?.careerLevels || []).map((p) => `<option value="${p.rank}" ${p.rank === selected.career_rank ? "selected" : ""}>${p.rank} · ${esc(p.title)}</option>`).join("")}</select>
                <button type="button" class="rpg-adm-btn" data-rpg-admin-act="rank">Set Jabatan Fiktif</button>
              </div>
              <div class="rpg-adm-row">
                <input id="rpgAdmUntil" type="datetime-local" aria-label="Batasi sampai">
                <input id="rpgAdmBanReason" type="text" maxlength="200" placeholder="Alasan ban/mute">
                <button type="button" class="rpg-adm-btn danger" data-rpg-admin-act="ban">Batasi</button>
                <button type="button" class="rpg-adm-btn" data-rpg-admin-act="unban">Cabut</button>
              </div>
            ` : ""}
          </section>
          <section class="rpg-adm-card">
            <h3>Pengumuman & Event</h3>
            <div class="rpg-adm-row"><input id="rpgAdmTitle" type="text" maxlength="80" placeholder="Judul pengumuman"></div>
            <div class="rpg-adm-row"><textarea id="rpgAdmBody" maxlength="500" placeholder="Isi pengumuman"></textarea></div>
            <div class="rpg-adm-row"><label style="font-size:10px;color:var(--muted,#64748b)"><input id="rpgAdmPinned" type="checkbox"> Pin di ticker</label><button type="button" class="rpg-adm-btn primary" data-rpg-admin-act="announce">Kirim</button></div>
            <h3 style="margin-top:14px">Event Aktif</h3>
            <div class="rpg-adm-feed">${(o?.events || []).map((e) => `<div><b>${esc(e.name)}</b><span>${esc(e.description)}</span></div>`).join("") || "<div>Belum ada event.</div>"}</div>
            <h3 style="margin-top:14px">Konfigurasi Cepat</h3>
            <div class="rpg-adm-row"><input id="rpgAdmConfigKey" type="text" placeholder="key, mis. exchange_spread_bps"><input id="rpgAdmConfigValue" type="text" placeholder="JSON value, mis. 150"><button type="button" class="rpg-adm-btn" data-rpg-admin-act="config">Simpan</button></div>
            <p>Contoh key: <code>starting_rupiah</code>, <code>trade_fee_bps</code>, <code>daily_chat_limit</code>, <code>career_auto_promote</code>.</p>
          </section>
        </div>
        <div class="rpg-adm-grid">
          <section class="rpg-adm-card">
            <h3>Divisi</h3>
            <div class="rpg-adm-row"><input id="rpgAdmDivKey" type="text" placeholder="key"><input id="rpgAdmDivName" type="text" placeholder="Nama divisi"><input id="rpgAdmDivColor" type="text" placeholder="#2d6ba8"></div>
            <div class="rpg-adm-row"><input id="rpgAdmDivDesc" type="text" placeholder="Deskripsi"><button type="button" class="rpg-adm-btn" data-rpg-admin-act="division">Simpan Divisi</button></div>
            <div class="rpg-adm-feed">${(o?.divisions || []).map((d) => `<div><b>${esc(d.name)}</b><span>${esc(d.key)} · ${esc(d.color)}</span></div>`).join("")}</div>
          </section>
          <section class="rpg-adm-card">
            <h3>Jabatan Fiktif</h3>
            <div class="rpg-adm-row"><input id="rpgAdmPosKey" type="text" placeholder="key"><input id="rpgAdmPosTitle" type="text" placeholder="Title"><input id="rpgAdmPosRank" type="number" min="1" max="99" placeholder="Rank"></div>
            <div class="rpg-adm-row"><input id="rpgAdmPosXp" type="number" min="0" placeholder="Career XP"><input id="rpgAdmPosParent" type="text" placeholder="Parent key (opsional)"><button type="button" class="rpg-adm-btn" data-rpg-admin-act="position">Simpan</button></div>
            <div class="rpg-adm-feed">${(o?.positions || []).map((p) => `<div><b>${p.rank} · ${esc(p.title)}</b><span>${esc(p.key)} · ${fmt(p.career_xp)} XP</span></div>`).join("")}</div>
          </section>
        </div>
        <section class="rpg-adm-card">
          <h3>Audit Log</h3>
          <div class="rpg-adm-feed">${(o?.recent || []).map((a) => `<div><b>${esc(a.action)}</b><span>${esc(a.target_type)} ${esc(a.target_id)} · ${esc(a.actor || a.actor_id || "")}</span><small>${esc(a.created_at || "")}</small></div>`).join("") || "<div>Belum ada audit.</div>"}</div>
        </section>
      </div>`;
  }

  function render() {
    ensureStyle();
    target = document.getElementById("tab-rpg");
    if (!target) return;
    if (!isAdmin()) {
      target.innerHTML = '<div class="rpg-adm-msg error">Hanya owner/admin JMKH yang dapat membuka JETRO RPG Admin.</div>';
      return;
    }
    if (!state.loaded && !state.busy) {
      target.innerHTML = '<div class="rpg-adm-msg">Memuat JETRO RPG Admin…</div>';
      load();
      return;
    }
    target.innerHTML = view();
  }

  async function load() {
    if (state.busy) return;
    state.busy = true;
    state.error = "";
    try {
      const [overview, members] = await Promise.all([
        rpc("rpg_admin_overview"),
        rpc("rpg_admin_search_members", { p_query: state.query || "" }),
      ]);
      state.overview = overview;
      state.members = Array.isArray(members) ? members : [];
      state.loaded = true;
    } catch (error) {
      state.error = error.message || String(error);
      state.loaded = true;
    } finally {
      state.busy = false;
      render();
    }
  }

  function selected() { return state.members.find((m) => m.character_id === state.selected); }

  async function action(act) {
    try {
      if (act === "reload") { state.loaded = false; await load(); return; }
      if (act === "search") {
        state.query = $("#rpgAdmSearch")?.value || "";
        state.loaded = false;
        await load();
        return;
      }
      if (act === "select") {
        state.selected = target.querySelector('[data-id="' + CSS.escape(state.selected || "") + '"]')?.dataset.id || "";
        // The clicked button carries the id; read it from the event target instead.
        return;
      }
      if (act === "currency") {
        const m = selected();
        if (!m) return;
        await rpc("rpg_admin_set_currency", {
          p_character: m.character_id,
          p_currency: $("#rpgAdmCurrency").value,
          p_amount: Number($("#rpgAdmAmount").value),
          p_reason: $("#rpgAdmReason").value,
        });
      } else if (act === "rank") {
        const m = selected();
        if (!m) return;
        await rpc("rpg_admin_set_rank", {
          p_character: m.character_id,
          p_rank: Number($("#rpgAdmRank").value),
          p_reason: $("#rpgAdmReason")?.value || "",
        });
      } else if (act === "ban" || act === "unban") {
        const m = selected();
        if (!m) return;
        const until = act === "unban" ? null : ($("#rpgAdmUntil").value ? new Date($("#rpgAdmUntil").value).toISOString() : null);
        await rpc("rpg_admin_ban", { p_character: m.character_id, p_until: until, p_reason: $("#rpgAdmBanReason")?.value || "" });
      } else if (act === "announce") {
        await rpc("rpg_admin_announce", {
          p_title: $("#rpgAdmTitle").value,
          p_body: $("#rpgAdmBody").value,
          p_kind: "info",
          p_pinned: $("#rpgAdmPinned").checked,
        });
      } else if (act === "config") {
        const key = $("#rpgAdmConfigKey").value.trim();
        if (!key) return;
        let value;
        try { value = JSON.parse($("#rpgAdmConfigValue").value); } catch (e) { value = $("#rpgAdmConfigValue").value; }
        await rpc("rpg_admin_set_config", { p_key: key, p_value: value });
      } else if (act === "division") {
        await rpc("rpg_admin_upsert_division", {
          p_key: $("#rpgAdmDivKey").value.trim(),
          p_name: $("#rpgAdmDivName").value.trim(),
          p_description: $("#rpgAdmDivDesc").value.trim(),
          p_color: $("#rpgAdmDivColor").value.trim() || "#2d6ba8",
          p_active: true,
        });
      } else if (act === "position") {
        await rpc("rpg_admin_upsert_position", {
          p_key: $("#rpgAdmPosKey").value.trim(),
          p_title: $("#rpgAdmPosTitle").value.trim(),
          p_rank: Number($("#rpgAdmPosRank").value),
          p_parent: $("#rpgAdmPosParent").value.trim() || null,
          p_career_xp: Number($("#rpgAdmPosXp").value),
          p_perks: [],
          p_active: true,
        });
      }
      state.loaded = false;
      await load();
    } catch (error) {
      state.error = error.message || String(error);
      render();
    }
  }

  document.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-rpg-admin-act]");
    if (!btn) return;
    const act = btn.dataset.rpgAdminAct;
    if (act === "select") {
      state.selected = btn.dataset.id || "";
      render();
      return;
    }
    action(act);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    if (event.target?.id === "rpgAdmSearch") {
      event.preventDefault();
      action("search");
    }
  });

  window.JetroRpgAdmin = { render, reload: load };
})();
