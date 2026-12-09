(function (global) {
  "use strict";

  const STORAGE_KEY = "jmhub.jh.agenda.events";
  const MIN_YEAR = 2020;
  const MAX_YEAR = 2099;

  const MONTHS_ID = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
  ];
  const DAYS_ID = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const DAYS_FULL_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

  // Sumber resmi:
  // - 2026: SKB 3 Menteri No. 1497/2025, No. 2/2025, No. 5/2025 (17 Libur Nasional + 8 Cuti Bersama)
  // - 2027: SKB 3 Menteri No. 1205/2026, No. 3/2026, No. 2/2026 (18 Libur Nasional + 8 Cuti Bersama)
  const OFFICIAL_HOLIDAYS = {
    // --- 2026: Hari Libur Nasional ---
    "2026-01-01": [{ type: "libur", title: "Tahun Baru 2026 Masehi", source: "SKB 3 Menteri 2026" }],
    "2026-01-16": [{ type: "libur", title: "Isra Mikraj Nabi Muhammad SAW", source: "SKB 3 Menteri 2026" }],
    "2026-02-17": [{ type: "libur", title: "Tahun Baru Imlek 2577 Kongzili", source: "SKB 3 Menteri 2026" }],
    "2026-03-19": [{ type: "libur", title: "Hari Suci Nyepi (Tahun Baru Saka 1948)", source: "SKB 3 Menteri 2026" }],
    "2026-03-21": [{ type: "libur", title: "Hari Raya Idulfitri 1447 Hijriah", source: "SKB 3 Menteri 2026" }],
    "2026-03-22": [{ type: "libur", title: "Hari Raya Idulfitri 1447 Hijriah", source: "SKB 3 Menteri 2026" }],
    "2026-04-03": [{ type: "libur", title: "Wafat Yesus Kristus (Jumat Agung)", source: "SKB 3 Menteri 2026" }],
    "2026-04-05": [{ type: "libur", title: "Kebangkitan Yesus Kristus (Paskah)", source: "SKB 3 Menteri 2026" }],
    "2026-05-01": [{ type: "libur", title: "Hari Buruh Internasional", source: "SKB 3 Menteri 2026" }],
    "2026-05-14": [{ type: "libur", title: "Kenaikan Yesus Kristus", source: "SKB 3 Menteri 2026" }],
    "2026-05-27": [{ type: "libur", title: "Hari Raya Iduladha 1447 Hijriah", source: "SKB 3 Menteri 2026" }],
    "2026-05-31": [{ type: "libur", title: "Hari Raya Waisak 2570 BE", source: "SKB 3 Menteri 2026" }],
    "2026-06-01": [{ type: "libur", title: "Hari Lahir Pancasila", source: "SKB 3 Menteri 2026" }],
    "2026-06-16": [{ type: "libur", title: "1 Muharam Tahun Baru Islam 1448 H", source: "SKB 3 Menteri 2026" }],
    "2026-08-17": [{ type: "libur", title: "Proklamasi Kemerdekaan RI", source: "SKB 3 Menteri 2026" }],
    "2026-08-25": [{ type: "libur", title: "Maulid Nabi Muhammad SAW", source: "SKB 3 Menteri 2026" }],
    "2026-12-25": [{ type: "libur", title: "Kelahiran Yesus Kristus (Natal)", source: "SKB 3 Menteri 2026" }],

    // --- 2026: Cuti Bersama ---
    "2026-02-16": [{ type: "cuti", title: "Cuti Bersama Tahun Baru Imlek 2577", source: "SKB 3 Menteri 2026" }],
    "2026-03-18": [{ type: "cuti", title: "Cuti Bersama Hari Suci Nyepi 1948", source: "SKB 3 Menteri 2026" }],
    "2026-03-20": [{ type: "cuti", title: "Cuti Bersama Idulfitri 1447 H", source: "SKB 3 Menteri 2026" }],
    "2026-03-23": [{ type: "cuti", title: "Cuti Bersama Idulfitri 1447 H", source: "SKB 3 Menteri 2026" }],
    "2026-03-24": [{ type: "cuti", title: "Cuti Bersama Idulfitri 1447 H", source: "SKB 3 Menteri 2026" }],
    "2026-05-15": [{ type: "cuti", title: "Cuti Bersama Kenaikan Yesus Kristus", source: "SKB 3 Menteri 2026" }],
    "2026-05-28": [{ type: "cuti", title: "Cuti Bersama Iduladha 1447 H", source: "SKB 3 Menteri 2026" }],
    "2026-12-24": [{ type: "cuti", title: "Cuti Bersama Natal", source: "SKB 3 Menteri 2026" }],

    // --- 2027: Hari Libur Nasional ---
    "2027-01-01": [{ type: "libur", title: "Tahun Baru 2027 Masehi", source: "SKB 3 Menteri 2027" }],
    "2027-01-05": [{ type: "libur", title: "Isra Mikraj Nabi Muhammad SAW 1448 H", source: "SKB 3 Menteri 2027" }],
    "2027-02-06": [{ type: "libur", title: "Tahun Baru Imlek 2578 Kongzili", source: "SKB 3 Menteri 2027" }],
    "2027-03-08": [{ type: "libur", title: "Hari Suci Nyepi (Tahun Baru Saka 1949)", source: "SKB 3 Menteri 2027" }],
    "2027-03-10": [{ type: "libur", title: "Hari Raya Idulfitri 1448 Hijriah", source: "SKB 3 Menteri 2027" }],
    "2027-03-11": [{ type: "libur", title: "Hari Raya Idulfitri 1448 Hijriah", source: "SKB 3 Menteri 2027" }],
    "2027-03-26": [{ type: "libur", title: "Wafat Yesus Kristus (Jumat Agung)", source: "SKB 3 Menteri 2027" }],
    "2027-03-28": [{ type: "libur", title: "Kebangkitan Yesus Kristus (Paskah)", source: "SKB 3 Menteri 2027" }],
    "2027-05-01": [{ type: "libur", title: "Hari Buruh Internasional", source: "SKB 3 Menteri 2027" }],
    "2027-05-06": [{ type: "libur", title: "Kenaikan Yesus Kristus", source: "SKB 3 Menteri 2027" }],
    "2027-05-17": [{ type: "libur", title: "Hari Raya Iduladha 1448 Hijriah", source: "SKB 3 Menteri 2027" }],
    "2027-05-20": [{ type: "libur", title: "Hari Raya Waisak 2571 BE", source: "SKB 3 Menteri 2027" }],
    "2027-06-01": [{ type: "libur", title: "Hari Lahir Pancasila", source: "SKB 3 Menteri 2027" }],
    "2027-06-06": [{ type: "libur", title: "1 Muharam Tahun Baru Islam 1449 H", source: "SKB 3 Menteri 2027" }],
    "2027-08-15": [{ type: "libur", title: "Maulid Nabi Muhammad SAW 1449 H", source: "SKB 3 Menteri 2027" }],
    "2027-08-17": [{ type: "libur", title: "Proklamasi Kemerdekaan RI", source: "SKB 3 Menteri 2027" }],
    "2027-12-25": [{ type: "libur", title: "Kelahiran Yesus Kristus (Natal)", source: "SKB 3 Menteri 2027" }],
    "2027-12-26": [{ type: "libur", title: "Isra Mikraj Nabi Muhammad SAW 1449 H", source: "SKB 3 Menteri 2027" }],

    // --- 2027: Cuti Bersama ---
    "2027-02-05": [{ type: "cuti", title: "Cuti Bersama Tahun Baru Imlek 2578", source: "SKB 3 Menteri 2027" }],
    "2027-03-09": [{ type: "cuti", title: "Cuti Bersama Idulfitri 1448 H", source: "SKB 3 Menteri 2027" }],
    "2027-03-12": [{ type: "cuti", title: "Cuti Bersama Idulfitri 1448 H", source: "SKB 3 Menteri 2027" }],
    "2027-03-15": [{ type: "cuti", title: "Cuti Bersama Idulfitri 1448 H", source: "SKB 3 Menteri 2027" }],
    "2027-03-25": [{ type: "cuti", title: "Cuti Bersama Wafat Yesus Kristus", source: "SKB 3 Menteri 2027" }],
    "2027-05-18": [{ type: "cuti", title: "Cuti Bersama Iduladha 1448 H", source: "SKB 3 Menteri 2027" }],
    "2027-05-19": [{ type: "cuti", title: "Cuti Bersama Hari Raya Waisak 2571 BE", source: "SKB 3 Menteri 2027" }],
    "2027-12-24": [{ type: "cuti", title: "Cuti Bersama Natal", source: "SKB 3 Menteri 2027" }],
  };

  // Hari libur nasional berulang tetap (tanggal masehi tetap) untuk tahun selain 2026-2027 (s.d. 2099)
  const FIXED_NATIONAL_HOLIDAYS = [
    { mmdd: "01-01", title: "Tahun Baru Masehi" },
    { mmdd: "05-01", title: "Hari Buruh Internasional" },
    { mmdd: "06-01", title: "Hari Lahir Pancasila" },
    { mmdd: "08-17", title: "Proklamasi Kemerdekaan RI" },
    { mmdd: "12-25", title: "Kelahiran Yesus Kristus (Natal)" },
  ];

  const DEFAULT_EVENTS = [
    {
      id: "ev-demo-1",
      date: "2026-12-10",
      time: "09:00 - 11:00",
      title: "Koordinasi Akhir Tahun Angkatan Batch 2",
      category: "Rapat",
      location: "Ruang Rapat Utama / Hybrid",
      notes: "Review agenda penutupan tahun dan persiapan 2027.",
    },
    {
      id: "ev-demo-2",
      date: "2026-12-18",
      time: "13:30 - 15:30",
      title: "Sharing Session & Evaluasi Divisi",
      category: "Pelatihan",
      location: "JMTC / Online",
      notes: "Presentasi capaian tiap divisi angkatan.",
    },
  ];

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toIsoDate(y, mZeroBased, d) {
    return `${y}-${pad2(mZeroBased + 1)}-${pad2(d)}`;
  }

  function clampYear(y) {
    const n = Number(y);
    if (!Number.isFinite(n)) return new Date().getFullYear();
    return Math.max(MIN_YEAR, Math.min(MAX_YEAR, Math.trunc(n)));
  }

  function getHolidaysForDate(isoDate) {
    if (OFFICIAL_HOLIDAYS[isoDate]) {
      return OFFICIAL_HOLIDAYS[isoDate];
    }
    const year = Number(isoDate.slice(0, 4));
    if (year >= MIN_YEAR && year <= MAX_YEAR && year !== 2026 && year !== 2027) {
      const mmdd = isoDate.slice(5);
      const fixed = FIXED_NATIONAL_HOLIDAYS.find((h) => h.mmdd === mmdd);
      if (fixed) {
        return [{ type: "libur", title: fixed.title, source: "Hari Libur Tetap (Menunggu SKB tahunan)" }];
      }
    }
    return [];
  }

  function buildMonthMatrix(year, monthZeroBased) {
    const y = clampYear(year);
    const m = Math.max(0, Math.min(11, Number(monthZeroBased) || 0));
    const firstDay = new Date(y, m, 1);
    const startWeekday = firstDay.getDay(); // 0 = Minggu
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const daysInPrev = new Date(y, m, 0).getDate();
    const cells = [];

    for (let i = startWeekday - 1; i >= 0; i--) {
      const d = daysInPrev - i;
      const pm = m === 0 ? 11 : m - 1;
      const py = m === 0 ? y - 1 : y;
      cells.push({ date: toIsoDate(py, pm, d), day: d, inMonth: false, weekday: (startWeekday - 1 - i) });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const wd = new Date(y, m, d).getDay();
      cells.push({ date: toIsoDate(y, m, d), day: d, inMonth: true, weekday: wd });
    }
    const totalNeeded = cells.length <= 35 ? 35 : 42;
    let nextDay = 1;
    while (cells.length < totalNeeded) {
      const nm = m === 11 ? 0 : m + 1;
      const ny = m === 11 ? y + 1 : y;
      const wd = new Date(ny, nm, nextDay).getDay();
      cells.push({ date: toIsoDate(ny, nm, nextDay), day: nextDay, inMonth: false, weekday: wd });
      nextDay++;
    }
    return cells;
  }

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function formatReadableDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return `${DAYS_FULL_ID[dt.getDay()]}, ${d} ${MONTHS_ID[m - 1]} ${y}`;
  }

  function loadEvents() {
    try {
      const raw = global.localStorage?.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return DEFAULT_EVENTS.map((e) => ({ ...e }));
  }

  function saveEvents(list) {
    try {
      global.localStorage?.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch {}
  }

  function initAgendaCalendar() {
    const root = document.getElementById("agendaSection");
    if (!root) return;

    const now = new Date();
    const todayIso = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
    const state = {
      year: clampYear(now.getFullYear()),
      month: now.getMonth(),
      selectedDate: todayIso,
      events: loadEvents(),
      editingId: null,
    };

    const monthSel = document.getElementById("calMonth");
    const yearInp = document.getElementById("calYear");
    const gridEl = document.getElementById("calGrid");
    const weekdaysEl = document.getElementById("calWeekdays");
    const detailEl = document.getElementById("calDetail");
    const monthListEl = document.getElementById("calMonthList");
    const sourceNoteEl = document.getElementById("calSourceNote");
    const dialog = document.getElementById("agendaDialog");
    const form = document.getElementById("agendaForm");

    if (!monthSel || !yearInp || !gridEl) return;

    monthSel.innerHTML = MONTHS_ID.map((name, idx) => `<option value="${idx}">${name}</option>`).join("");
    weekdaysEl.innerHTML = DAYS_ID.map((d, idx) => `<div class="${idx === 0 ? "sun" : ""}">${d}</div>`).join("");

    function eventsOnDate(iso) {
      return state.events
        .filter((e) => e.date === iso)
        .sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
    }

    function render() {
      monthSel.value = String(state.month);
      yearInp.value = String(state.year);

      const cells = buildMonthMatrix(state.year, state.month);
      gridEl.innerHTML = cells.map((cell) => {
        const holidays = getHolidaysForDate(cell.date);
        const evs = eventsOnDate(cell.date);
        const hasLibur = holidays.some((h) => h.type === "libur");
        const hasCuti = holidays.some((h) => h.type === "cuti");
        const cls = [
          "cal-cell",
          cell.inMonth ? "" : "other",
          cell.weekday === 0 ? "sun" : "",
          cell.date === todayIso ? "today" : "",
          cell.date === state.selectedDate ? "selected" : "",
          hasLibur ? "is-libur" : hasCuti ? "is-cuti" : "",
        ].filter(Boolean).join(" ");

        const pills = [
          ...holidays.map((h) => `<div class="cal-pill ${h.type}" title="${esc(h.title)}">${esc(h.title)}</div>`),
          ...evs.slice(0, 2).map((e) => `<div class="cal-pill event" title="${esc(e.title)}">${e.time ? esc(e.time.split(" ")[0]) + " " : ""}${esc(e.title)}</div>`),
          evs.length > 2 ? `<div class="cal-pill event">+${evs.length - 2} kegiatan lagi</div>` : "",
        ].join("");

        return `<button type="button" class="${cls}" data-cal-date="${cell.date}" aria-label="${esc(formatReadableDate(cell.date))}">
          <div class="cal-day-row"><span class="cal-num">${cell.day}</span>${cell.date === todayIso ? '<span class="cal-today-tag">Hari ini</span>' : ""}</div>
          <div class="cal-pills">${pills}</div>
        </button>`;
      }).join("");

      if (sourceNoteEl) {
        sourceNoteEl.textContent =
          state.year === 2026
            ? "Data resmi SKB 3 Menteri Tahun 2026 (17 Libur Nasional & 8 Cuti Bersama)."
            : state.year === 2027
              ? "Data resmi SKB 3 Menteri Tahun 2027 (18 Libur Nasional & 8 Cuti Bersama)."
              : `Kalender tahun ${state.year} (rentang aktif ${MIN_YEAR}–${MAX_YEAR}). Menampilkan hari libur tetap nasional; hari libur keagamaan & cuti bersama mengikuti SKB tahunan pemerintah.`;
      }

      renderDetail();
      renderMonthSummary();
    }

    function renderDetail() {
      if (!detailEl) return;
      const iso = state.selectedDate;
      const holidays = getHolidaysForDate(iso);
      const evs = eventsOnDate(iso);

      const holidayHtml = holidays.map((h) => `
        <div class="cal-item">
          <div class="cal-item-head">
            <b>${esc(h.title)}</b>
            <span class="cal-pill ${h.type}">${h.type === "cuti" ? "Cuti Bersama" : "Libur Nasional"}</span>
          </div>
          <div class="cal-meta">${esc(h.source)}</div>
        </div>
      `).join("");

      const eventsHtml = evs.map((e) => `
        <div class="cal-item">
          <div class="cal-item-head">
            <div>
              <b>${esc(e.title)}</b>
              <div class="cal-meta">${esc(e.category || "Kegiatan")}${e.time ? " · " + esc(e.time) : ""}${e.location ? " · " + esc(e.location) : ""}</div>
            </div>
            <div class="cal-item-actions">
              <button type="button" class="btn-mini" data-ev-edit="${esc(e.id)}">Edit</button>
              <button type="button" class="btn-mini danger" data-ev-del="${esc(e.id)}">Hapus</button>
            </div>
          </div>
          ${e.notes ? `<div class="cal-meta">${esc(e.notes)}</div>` : ""}
        </div>
      `).join("");

      detailEl.innerHTML = `
        <div class="cal-detail-head">
          <div>
            <div class="eyebrow">Detail Tanggal</div>
            <h3>${esc(formatReadableDate(iso))}</h3>
          </div>
          <button type="button" class="btn-soft primary" id="calAddOnDay">+ Tambah</button>
        </div>
        <div class="cal-list">
          ${holidayHtml}
          ${eventsHtml}
          ${!holidayHtml && !eventsHtml ? '<p class="cal-empty">Belum ada hari libur atau kegiatan di tanggal ini.</p>' : ""}
        </div>
      `;

      document.getElementById("calAddOnDay")?.addEventListener("click", () => openModal(null, iso));
    }

    function renderMonthSummary() {
      if (!monthListEl) return;
      const prefix = `${state.year}-${pad2(state.month + 1)}-`;
      const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
      const items = [];
      for (let d = 1; d <= daysInMonth; d++) {
        const iso = prefix + pad2(d);
        getHolidaysForDate(iso).forEach((h) => items.push({ date: iso, kind: h.type, title: h.title, sub: h.type === "cuti" ? "Cuti Bersama" : "Libur Nasional" }));
        eventsOnDate(iso).forEach((e) => items.push({ date: iso, kind: "event", title: e.title, sub: [e.category, e.time].filter(Boolean).join(" · ") || "Kegiatan" }));
      }
      monthListEl.innerHTML = `
        <div class="eyebrow">Agenda ${MONTHS_ID[state.month]} ${state.year}</div>
        <div class="cal-list">
          ${items.length ? items.map((it) => `
            <button type="button" class="cal-summary-row" data-cal-jump="${it.date}">
              <span class="cal-dot ${it.kind}"></span>
              <span class="cal-summary-date">${Number(it.date.slice(8))} ${MONTHS_ID[state.month].slice(0, 3)}</span>
              <span class="cal-summary-copy"><b>${esc(it.title)}</b><small>${esc(it.sub)}</small></span>
            </button>
          `).join("") : '<p class="cal-empty">Tidak ada hari libur atau kegiatan tercatat di bulan ini.</p>'}
        </div>
      `;
    }

    function openModal(eventObj, defaultDate) {
      if (!dialog || !form) return;
      state.editingId = eventObj ? eventObj.id : null;
      document.getElementById("agendaDialogTitle").textContent = eventObj ? "Edit Data Kegiatan" : "Tambah Data Kegiatan";
      document.getElementById("evTitle").value = eventObj ? eventObj.title : "";
      document.getElementById("evDate").value = eventObj ? eventObj.date : (defaultDate || state.selectedDate);
      document.getElementById("evTime").value = eventObj ? (eventObj.time || "") : "";
      document.getElementById("evCategory").value = eventObj ? (eventObj.category || "Rapat") : "Rapat";
      document.getElementById("evLocation").value = eventObj ? (eventObj.location || "") : "";
      document.getElementById("evNotes").value = eventObj ? (eventObj.notes || "") : "";
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }

    function closeModal() {
      if (!dialog) return;
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }

    document.getElementById("calPrev")?.addEventListener("click", () => {
      if (state.month === 0) {
        if (state.year > MIN_YEAR) { state.year--; state.month = 11; }
      } else {
        state.month--;
      }
      render();
    });

    document.getElementById("calNext")?.addEventListener("click", () => {
      if (state.month === 11) {
        if (state.year < MAX_YEAR) { state.year++; state.month = 0; }
      } else {
        state.month++;
      }
      render();
    });

    document.getElementById("calToday")?.addEventListener("click", () => {
      const t = new Date();
      state.year = clampYear(t.getFullYear());
      state.month = t.getMonth();
      state.selectedDate = toIsoDate(t.getFullYear(), t.getMonth(), t.getDate());
      render();
    });

    monthSel.addEventListener("change", () => {
      state.month = Number(monthSel.value);
      render();
    });

    yearInp.addEventListener("change", () => {
      state.year = clampYear(yearInp.value);
      render();
    });

    document.getElementById("calAddBtn")?.addEventListener("click", () => openModal(null, state.selectedDate));
    document.getElementById("agendaDialogClose")?.addEventListener("click", closeModal);
    document.getElementById("agendaCancelBtn")?.addEventListener("click", closeModal);

    root.addEventListener("click", (e) => {
      const cell = e.target.closest("[data-cal-date]");
      if (cell) {
        state.selectedDate = cell.dataset.calDate;
        const [y, m] = state.selectedDate.split("-").map(Number);
        state.year = clampYear(y);
        state.month = m - 1;
        render();
        return;
      }
      const jump = e.target.closest("[data-cal-jump]");
      if (jump) {
        state.selectedDate = jump.dataset.calJump;
        render();
        return;
      }
      const editBtn = e.target.closest("[data-ev-edit]");
      if (editBtn) {
        const found = state.events.find((ev) => ev.id === editBtn.dataset.evEdit);
        if (found) openModal(found);
        return;
      }
      const delBtn = e.target.closest("[data-ev-del]");
      if (delBtn) {
        state.events = state.events.filter((ev) => ev.id !== delBtn.dataset.evDel);
        saveEvents(state.events);
        render();
        if (typeof global.JHToast === "function") global.JHToast("Kegiatan dihapus.");
      }
    });

    form?.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = document.getElementById("evTitle").value.trim();
      const date = document.getElementById("evDate").value;
      const time = document.getElementById("evTime").value.trim();
      const category = document.getElementById("evCategory").value;
      const location = document.getElementById("evLocation").value.trim();
      const notes = document.getElementById("evNotes").value.trim();
      if (!title || !date) return;

      const y = Number(date.slice(0, 4));
      if (y < MIN_YEAR || y > MAX_YEAR) return;

      if (state.editingId) {
        const idx = state.events.findIndex((ev) => ev.id === state.editingId);
        if (idx >= 0) {
          state.events[idx] = { ...state.events[idx], title, date, time, category, location, notes };
        }
      } else {
        state.events.push({
          id: "ev-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
          title, date, time, category, location, notes,
        });
      }
      saveEvents(state.events);
      state.selectedDate = date;
      state.year = clampYear(y);
      state.month = Number(date.slice(5, 7)) - 1;
      closeModal();
      render();
      if (typeof global.JHToast === "function") global.JHToast(state.editingId ? "Kegiatan diperbarui." : "Kegiatan ditambahkan.");
    });

    render();
  }

  global.JHCalendar = {
    MIN_YEAR,
    MAX_YEAR,
    OFFICIAL_HOLIDAYS,
    getHolidaysForDate,
    buildMonthMatrix,
    clampYear,
  };

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initAgendaCalendar);
  }
})(typeof window !== "undefined" ? window : globalThis);
