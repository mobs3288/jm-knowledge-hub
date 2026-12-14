(function (global) {
  "use strict";

  const MIN_YEAR = 2020;
  const MAX_YEAR = 2099;
  const HOLIDAY_API = "https://rust.am/data/libur.json";
  const HOLIDAY_CACHE_KEY = "jmhub.jh.agenda.holidays.v2";
  const HOLIDAY_CACHE_MS = 6 * 60 * 60 * 1000;
  const EVENTS_POLL_MS = 10000;
  const REALTIME_TOPIC = "realtime:public:agenda_events";

  const RECURRENCE_LABELS = {
    none: "",
    daily: "Berulang setiap hari",
    weekly: "Berulang setiap minggu",
    monthly: "Berulang setiap bulan",
    yearly: "Berulang setiap tahun",
  };
  const RECURRENCE_SHORT = {
    none: "Sekali",
    daily: "Harian",
    weekly: "Mingguan",
    monthly: "Bulanan",
    yearly: "Tahunan",
  };
  const RECURRENCE_VALUES = Object.keys(RECURRENCE_LABELS);

  const MONTHS_ID = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
  ];
  const DAYS_ID = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const DAYS_FULL_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

  // Holiday data is loaded from a public API and cached in localStorage. No
  // yearly holiday list is hardcoded here; unavailable years show a note.
  let holidayIndex = null;
  let holidayMeta = null;
  let holidayError = "";
  let holidayLoading = false;
  let holidayPromise = null;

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

  function normalizeHolidayPayload(payload) {
    const index = {};
    const years = {};
    const sourceLabel = "Data Terbuka Libur Nasional Indonesia (rust.am, CC0)";
    const source = payload && payload.tahun && typeof payload.tahun === "object" ? payload.tahun : {};
    for (const [year, info] of Object.entries(source)) {
      if (!info || !Array.isArray(info.hari)) continue;
      const legal = String(info.dasar_hukum || "");
      years[year] = {
        legal,
        checked: String(info.diperiksa || ""),
        counts: info.jumlah || null,
        source: Array.isArray(info.sumber) ? String(info.sumber[0] || "") : "",
      };
      for (const h of info.hari) {
        const date = String((h && h.tanggal) || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const type = h.jenis === "cuti_bersama" ? "cuti" : "libur";
        (index[date] || (index[date] = [])).push({
          type,
          title: String(h.nama || "Hari Libur"),
          source: legal || sourceLabel,
        });
      }
    }
    return { index, years, sourceLabel, fetchedAt: Date.now() };
  }

  function isBirthdayCategory(category) {
    const value = String(category || "").toLowerCase();
    return value.includes("ulang tahun") || value.includes("birthday") || value.includes("lahir");
  }

  function normalizeClock(value) {
    const match = /^([0-2][0-9]):([0-5][0-9])/.exec(String(value || ""));
    return match ? `${match[1]}:${match[2]}` : "";
  }

  function normalizeTime24(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    let hours = "";
    let minutes = "";
    const colon = /^(\d{1,2})\s*[:.]\s*(\d{1,2})(?::\d{1,2})?$/.exec(raw);
    if (colon) {
      hours = colon[1];
      minutes = colon[2];
    } else {
      const digits = raw.replace(/\D/g, "");
      if (digits.length <= 2) {
        hours = digits;
        minutes = "00";
      } else if (digits.length === 3) {
        hours = digits.slice(0, 1);
        minutes = digits.slice(1);
      } else if (digits.length === 4) {
        hours = digits.slice(0, 2);
        minutes = digits.slice(2);
      } else {
        return "";
      }
    }
    const h = Number(hours);
    const m = Number(minutes);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return "";
    return `${pad2(h)}:${pad2(m)}`;
  }

  function normalizeEventRow(row) {
    const recurrence = RECURRENCE_VALUES.includes(String((row && row.recurrence) || ""))
      ? String(row.recurrence)
      : "none";
    const availability = String((row && row.availability) || "") === "unavailable"
      ? "unavailable"
      : "available";
    const category = String((row && row.category) || "Kegiatan");
    const storedStart = normalizeClock(row && row.start_time);
    const storedEnd = normalizeClock(row && row.end_time);
    const legacyTime = String((row && row.event_time) || "");
    const legacyStart = normalizeClock(legacyTime);
    const legacyEndMatch = /[-–]\s*([0-2][0-9]:[0-5][0-9])/.exec(legacyTime);
    const startTime = storedStart || legacyStart;
    const endTime = storedEnd || (legacyEndMatch ? legacyEndMatch[1] : "");
    const status = ["upcoming", "ongoing", "completed", "cancelled"].includes(String(row && row.status))
      ? String(row.status)
      : "upcoming";
    return {
      id: String((row && row.id) || ""),
      title: String((row && row.title) || ""),
      date: String((row && row.event_date) || ""),
      time: startTime ? `${startTime}${endTime ? " – " + endTime : ""}` : legacyTime,
      startTime,
      endTime,
      category,
      location: String((row && row.location) || ""),
      meetingPoint: String((row && row.meeting_point) || ""),
      meetingTime: normalizeClock(row && row.meeting_time),
      notes: String((row && row.notes) || ""),
      organizer: String((row && row.organizer) || ""),
      status,
      recurrence,
      recurrenceUntil: String((row && row.recurrence_until) || "").slice(0, 10),
      availability,
      unavailableReason: String((row && row.unavailable_reason) || ""),
      createdBy: String((row && row.created_by) || ""),
      isBirthday: isBirthdayCategory(category),
      updatedAt: String((row && row.updated_at) || ""),
    };
  }

  // Expands a recurring row virtually for the displayed month. Recurrence is
  // inclusive of the original date and stops at recurrence_until when set.
  function eventOccursOn(event, iso) {
    if (!event || !event.date || !iso) return false;
    if (iso === event.date) return true;
    const recurrence = RECURRENCE_VALUES.includes(event.recurrence) ? event.recurrence : "none";
    if (recurrence === "none" || iso < event.date) return false;
    if (event.recurrenceUntil && iso > event.recurrenceUntil) return false;

    const [startYear, startMonth, startDay] = event.date.split("-").map(Number);
    const [year, month, day] = iso.split("-").map(Number);
    if (!startYear || !startMonth || !startDay || !year || !month || !day) return false;

    if (recurrence === "daily") return true;
    if (recurrence === "weekly") {
      const diff = Math.round(
        (Date.UTC(year, month - 1, day) - Date.UTC(startYear, startMonth - 1, startDay)) / 86400000
      );
      return diff >= 0 && diff % 7 === 0;
    }
    if (recurrence === "monthly") {
      const lastDay = new Date(year, month, 0).getDate();
      return day === Math.min(startDay, lastDay);
    }
    if (recurrence === "yearly") {
      if (month !== startMonth) return false;
      if (startDay === 29 && startMonth === 2) {
        const lastDay = new Date(year, 2, 0).getDate();
        return day === Math.min(29, lastDay);
      }
      return day === startDay;
    }
    return false;
  }

  function recurrenceDescription(event) {
    const label = RECURRENCE_LABELS[event && event.recurrence] || "";
    if (!label) return "";
    const until = event && event.recurrenceUntil
      ? ` · sampai ${formatReadableDate(event.recurrenceUntil)}`
      : "";
    return label + until;
  }

  function readHolidayCache() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(HOLIDAY_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.index || !parsed.meta) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function saveHolidayCache(meta) {
    try {
      if (!global.localStorage) return;
      global.localStorage.setItem(HOLIDAY_CACHE_KEY, JSON.stringify({
        index: holidayIndex,
        meta: { years: meta.years, sourceLabel: meta.sourceLabel, fetchedAt: meta.fetchedAt },
        fetchedAt: meta.fetchedAt || Date.now(),
      }));
    } catch (e) {}
  }

  function loadHolidays(force) {
    if (holidayPromise && !force) return holidayPromise;
    holidayPromise = (async () => {
      const cached = readHolidayCache();
      if (cached && !force) {
        holidayIndex = cached.index;
        holidayMeta = cached.meta;
        holidayError = "";
        if (Date.now() - Number(cached.fetchedAt || cached.meta.fetchedAt || 0) < HOLIDAY_CACHE_MS) {
          return;
        }
      }
      holidayLoading = true;
      try {
        const res = await global.fetch(HOLIDAY_API, { cache: "no-cache" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const payload = await res.json();
        const data = normalizeHolidayPayload(payload);
        holidayIndex = data.index;
        holidayMeta = data;
        holidayError = "";
        saveHolidayCache(data);
      } catch (e) {
        if (!holidayIndex) {
          holidayError = "Data hari libur dari API belum bisa dimuat. Kalender tetap menampilkan kegiatan.";
        }
      } finally {
        holidayLoading = false;
      }
    })();
    return holidayPromise;
  }

  function getHolidaysForDate(isoDate) {
    if (!holidayIndex) return [];
    return holidayIndex[isoDate] || [];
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

  function initAgendaCalendar() {
    const root = document.getElementById("agendaSection");
    if (!root || root.dataset.agendaReady === "1") return;
    const bridge = global.JH_SUPABASE;
    const sess = bridge && typeof bridge.getSession === "function" ? bridge.getSession() : null;
    if (!sess || !sess.access_token) return;
    root.dataset.agendaReady = "1";

    const BIRTHDAY_WISHES = [
      "Semoga panjang umur, sehat selalu, dan setiap langkahmu dimudahkan.",
      "Semoga tahun ini penuh tawa, rezeki, dan petualangan seru di Jetro City.",
      "Semoga semua impianmu pelan-pelan terwujud, satu perjalanan dalam satu waktu.",
      "Semoga harimu semanis kue ulang tahun dan seterang lampu kota Jetro.",
      "Semoga dikelilingi orang-orang baik, kabar baik, dan jalan tol yang lancar.",
      "Semoga tahun baru usiamu membawa keberanian, kebahagiaan, dan banyak cerita.",
      "Semoga sehat, bahagia, dan makin bersinar di divisi maupun di Roadster.",
      "Semoga rezekinya lancar, hatinya tenang, dan petualangannya seru.",
    ];
    const randomBirthdayWish = () => BIRTHDAY_WISHES[Math.floor(Math.random() * BIRTHDAY_WISHES.length)];
    const now = new Date();
    const todayIso = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
    const uid = String(sess.uid || "");
    const state = {
      year: clampYear(now.getFullYear()),
      month: now.getMonth(),
      selectedDate: todayIso,
      events: [],
      attendance: { total_members: 0, events: {} },
      availability: [],
      attendanceDetails: {},
      attendanceOpen: new Set(),
      rsvpSaving: new Set(),
      dismissedConflicts: new Set(),
      editingId: null,
      availabilityEditingId: null,
      canEdit: ["owner", "admin", "maintainer"].includes(String(sess.role || "")),
      canCreate: true,
      uid,
      userName: String(sess.name || sess.email || "Anggota"),
      saving: false,
      eventsLoaded: false,
    };

    const monthSel = document.getElementById("calMonth");
    const yearInp = document.getElementById("calYear");
    const gridEl = document.getElementById("calGrid");
    const weekdaysEl = document.getElementById("calWeekdays");
    const detailEl = document.getElementById("calDetail");
    const monthListEl = document.getElementById("calMonthList");
    const birthdayListEl = document.getElementById("calBirthdayList");
    const birthdaySearchEl = document.getElementById("calBirthdaySearch");
    const birthdayCountEl = document.getElementById("calBirthdayCount");
    const sourceNoteEl = document.getElementById("calSourceNote");
    const liveBadge = document.getElementById("agendaLiveBadge");
    const addBtn = document.getElementById("calAddBtn");
    const dialog = document.getElementById("agendaDialog");
    const form = document.getElementById("agendaForm");
    const availabilityDialog = document.getElementById("availabilityDialog");
    const availabilityForm = document.getElementById("availabilityForm");

    if (!monthSel || !yearInp || !gridEl) return;

    monthSel.innerHTML = MONTHS_ID.map((name, idx) => `<option value="${idx}">${name}</option>`).join("");
    weekdaysEl.innerHTML = DAYS_ID.map((d, idx) => `<div class="${idx === 0 ? "sun" : ""}">${d}</div>`).join("");
    birthdaySearchEl?.addEventListener("input", () => renderBirthdayDirectory());
    birthdayListEl?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-birthday-id]");
      if (!button) return;
      openBirthdayModal(button.dataset.birthdayId);
    });
    document.getElementById("birthdayDialogClose")?.addEventListener("click", closeBirthdayModal);
    document.getElementById("birthdayDialogDone")?.addEventListener("click", closeBirthdayModal);
    document.getElementById("birthdayDialog")?.addEventListener("click", (event) => {
      if (event.target === event.currentTarget) closeBirthdayModal();
    });
    setupTime24Pairs();
    if (addBtn) addBtn.hidden = !state.canCreate;

    function canManageEvent(event) {
      return state.canEdit || !!(event && event.createdBy && event.createdBy === state.uid);
    }

    function eventsOnDate(iso) {
      return state.events
        .filter((e) => e.availability !== "unavailable" && eventOccursOn(e, iso))
        .sort((a, b) => String(a.time || "").localeCompare(String(b.time || ""))
          || String(a.title || "").localeCompare(String(b.title || "")));
    }

    function availabilityOnDate(iso) {
      return state.availability
        .filter((row) => String(row.availability_date || "").slice(0, 10) === iso)
        .sort((a, b) => String(a.start_time || "").localeCompare(String(b.start_time || ""))
          || String(a.name || "").localeCompare(String(b.name || ""), "id"));
    }

    function formatAvailabilityTime(row) {
      if (!row || row.availability_type === "all_day") return "Sepanjang hari";
      const start = normalizeClock(row.start_time);
      const end = normalizeClock(row.end_time);
      return start && end ? `${start} – ${end}` : "Rentang waktu";
    }

    function attendanceFor(event) {
      const total = Number(state.attendance?.total_members || 0);
      const row = state.attendance?.events?.[event.id] || {};
      const attending = Number(row.attending || 0);
      const notAttending = Number(row.not_attending || 0);
      return {
        total,
        attending,
        notAttending,
        unanswered: Math.max(0, total - attending - notAttending),
        mine: row.mine || null,
      };
    }

    function canViewAttendance(event) {
      return state.canEdit || !!(event && event.createdBy && event.createdBy === state.uid);
    }

    function conflictsForEvent(event, iso) {
      const mine = availabilityOnDate(iso || event.date).filter((row) => row.mine);
      if (!mine.length) return [];
      const start = normalizeClock(event.startTime);
      const end = normalizeClock(event.endTime);
      return mine.filter((row) => {
        if (row.availability_type === "all_day") return true;
        if (!start || !end) return false;
        const avStart = normalizeClock(row.start_time);
        const avEnd = normalizeClock(row.end_time);
        return avStart && avEnd && avStart < end && avEnd > start;
      });
    }

    function sortEvents(list) {
      list.sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))
        || String(a.time || "").localeCompare(String(b.time || "")));
    }

    function setLiveBadge(mode) {
      if (!liveBadge) return;
      liveBadge.hidden = false;
      liveBadge.classList.toggle("on", mode === "live");
      if (mode === "live") {
        liveBadge.textContent = "LIVE";
        liveBadge.title = "Terhubung ke Supabase Realtime — perubahan langsung tampil.";
      } else {
        liveBadge.textContent = "AUTO";
        liveBadge.title = "Sinkron otomatis setiap " + (EVENTS_POLL_MS / 1000) + " detik.";
      }
    }

    function sourceNoteText() {
      const yearInfo = holidayMeta && holidayMeta.years ? holidayMeta.years[String(state.year)] : null;
      const sourceName = (holidayMeta && holidayMeta.sourceLabel) || "API hari libur publik";
      if (holidayLoading && !holidayIndex) {
        return "Memuat hari libur nasional & cuti bersama dari API…";
      }
      if (yearInfo) {
        const counts = yearInfo.counts
          ? `${yearInfo.counts.libur_nasional || 0} libur nasional & ${yearInfo.counts.cuti_bersama || 0} cuti bersama`
          : "";
        const checked = yearInfo.checked ? ` · diperiksa ${yearInfo.checked}` : "";
        const legal = yearInfo.legal ? ` — ${yearInfo.legal}` : "";
        return `Sumber: ${sourceName}${legal}. ${counts}${checked}.`;
      }
      if (holidayIndex) {
        return `Data hari libur resmi tahun ${state.year} belum tersedia di ${sourceName}. Kalender tetap menampilkan kegiatan.`;
      }
      return holidayError || "Data hari libur belum tersedia. Kalender tetap menampilkan kegiatan.";
    }

    function render() {
      monthSel.value = String(state.month);
      yearInp.value = String(state.year);

      const cells = buildMonthMatrix(state.year, state.month);
      gridEl.innerHTML = cells.map((cell) => {
        const holidays = getHolidaysForDate(cell.date);
        const evs = eventsOnDate(cell.date);
        const avail = availabilityOnDate(cell.date);
        const unavailableCount = new Set(avail.map((row) => row.member_id)).size;
        const hasLibur = holidays.some((h) => h.type === "libur");
        const hasCuti = holidays.some((h) => h.type === "cuti");
        const hasBirthday = evs.some((e) => e.isBirthday);
        const hasUnavailable = unavailableCount > 0;
        const cls = [
          "cal-cell",
          cell.inMonth ? "" : "other",
          cell.weekday === 0 ? "sun" : "",
          cell.date === todayIso ? "today" : "",
          cell.date === state.selectedDate ? "selected" : "",
          hasLibur ? "is-libur" : hasCuti ? "is-cuti" : "",
          hasBirthday ? "has-birthday" : "",
          hasUnavailable ? "has-unavailable" : "",
        ].filter(Boolean).join(" ");

        const unavailableNameList = [...new Set(avail.map((row) => row.name))].join(", ");
        const pills = [
          ...holidays.map((h) => `<div class="cal-pill ${h.type}" title="${esc(h.title)}">${esc(h.title)}</div>`),
          ...evs.slice(0, 2).map((e) => {
            if (e.isBirthday) {
              return `<div class="cal-pill birthday" title="${esc(e.title)}">🎂 ${esc(e.title)}</div>`;
            }
            const eventLabel = e.status === "cancelled" ? `⊘ ${e.title}` : e.title;
            return `<div class="cal-pill event${e.status === "cancelled" ? " cancelled" : ""}" title="${esc(e.title)}">${e.time ? esc(e.time.split(" ")[0]) + " " : ""}${esc(eventLabel)}</div>`;
          }),
          hasUnavailable ? `<div class="cal-pill unavailable" title="${esc(unavailableNameList)}">⊘ ${unavailableCount} tidak tersedia</div>` : "",
          evs.length > 2 ? `<div class="cal-pill event">+${evs.length - 2} agenda lagi</div>` : "",
        ].join("");

        const cake = hasBirthday ? '<span class="cal-cake" aria-label="Ada ulang tahun">🎂</span>' : "";
        const marks = `<div class="cal-mobile-marks" aria-hidden="true">
          ${evs.length ? `<span class="cal-mark event">${evs.length}</span>` : ""}
          ${hasUnavailable ? `<span class="cal-mark unavailable">${unavailableCount}</span>` : ""}
        </div>`;
        return `<button type="button" class="${cls}" data-cal-date="${cell.date}" aria-label="${cell.date === todayIso ? "Hari ini, " : ""}${esc(formatReadableDate(cell.date))}${hasUnavailable ? `, ${unavailableCount} anggota tidak tersedia` : ""}">
          <div class="cal-day-row"><span class="cal-num">${cell.day}</span>${cell.date === todayIso ? '<span class="cal-today-tag">Hari ini</span>' : ""}${cake}</div>
          <div class="cal-pills">${pills}</div>
          ${marks}
        </button>`;
      }).join("");

      if (sourceNoteEl) sourceNoteEl.textContent = sourceNoteText();

      renderDetail();
      renderMonthSummary();
      renderBirthdayDirectory();
    }

    function attendanceDetailsHtml(rows) {
      const groups = [
        { key: "attending", label: "Hadir" },
        { key: "not_attending", label: "Tidak hadir" },
        { key: null, label: "Belum menjawab" },
      ];
      return groups.map((group) => {
        const list = rows.filter((row) => (row.response || null) === group.key);
        if (!list.length) return "";
        return `<div class="cal-att-group"><b>${group.label} <span>${list.length}</span></b><ul>${list.map((row) =>
          `<li>${esc(row.name)}</li>`).join("")}</ul></div>`;
      }).join("");
    }

    function eventAttendanceHtml(event, iso) {
      const attendance = attendanceFor(event);
      const cancelled = event.status === "cancelled";
      const conflictKey = `${event.id}:${iso || event.date}`;
      const conflict = attendance.mine === "attending"
        && conflictsForEvent(event, iso).length > 0
        && !state.dismissedConflicts.has(conflictKey);
      const details = state.attendanceDetails[event.id];
      const detailsOpen = state.attendanceOpen.has(event.id);
      const detailHtml = details
        ? `<div class="cal-att-details" id="attendance-list-${esc(event.id)}"${detailsOpen ? "" : " hidden"}>${attendanceDetailsHtml(details)}</div>`
        : `<div class="cal-att-details" id="attendance-list-${esc(event.id)}" hidden></div>`;
      if (cancelled) {
        return `<div class="cal-rsvp"><div class="cal-rsvp-summary"><b>Kegiatan dibatalkan</b></div></div>`;
      }
      const saving = state.rsvpSaving.has(event.id);
      const detailLabel = detailsOpen ? "Sembunyikan daftar" : details ? "Tampilkan daftar" : "Daftar kehadiran";
      const away = canViewAttendance(event) ? availabilityOnDate(iso || event.date) : [];
      const awayNames = [...new Set(away.map((row) => row.name))];
      const insightHtml = awayNames.length
        ? `<div class="cal-event-insight">
            <b>Tidak tersedia di tanggal ini · ${awayNames.length}</b>
            <span>${esc(awayNames.join(", "))}</span>
          </div>`
        : "";
      return `<div class="cal-rsvp">
        <div class="cal-rsvp-head">
          <b>Apakah kamu hadir?</b>
          <span class="cal-rsvp-summary">${attendance.attending} hadir · ${attendance.notAttending} tidak hadir · ${attendance.unanswered} belum jawab</span>
        </div>
        <div class="cal-rsvp-actions">
          <button type="button" class="cal-rsvp-btn${attendance.mine === "attending" ? " is-on attending" : ""}" data-rsvp="attending" data-event="${esc(event.id)}"${saving ? " disabled" : ""}>Hadir</button>
          <button type="button" class="cal-rsvp-btn${attendance.mine === "not_attending" ? " is-on not-attending" : ""}" data-rsvp="not_attending" data-event="${esc(event.id)}"${saving ? " disabled" : ""}>Tidak hadir</button>
          ${canViewAttendance(event) ? `<button type="button" class="btn-mini" data-att-details="${esc(event.id)}">${detailLabel}</button>` : ""}
        </div>
        ${insightHtml}
        ${conflict ? `<div class="cal-conflict">
          <b>Kamu sudah menandai hadir, tetapi ada jadwal tidak tersedia yang bertabrakan.</b>
          <div>
            <button type="button" class="btn-mini" data-conflict-dismiss="${esc(conflictKey)}">Tetap hadir</button>
            <button type="button" class="btn-mini" data-rsvp="not_attending" data-event="${esc(event.id)}">Ubah ke tidak hadir</button>
            <button type="button" class="btn-mini" data-av-date="${esc(iso || event.date)}">Lihat ketersediaan</button>
          </div>
        </div>` : ""}
        ${detailHtml}
      </div>`;
    }

    function renderDetail() {
      if (!detailEl) return;
      const iso = state.selectedDate;
      const holidays = getHolidaysForDate(iso);
      const evs = eventsOnDate(iso);
      const avail = availabilityOnDate(iso);
      const unavailableMembers = new Set(avail.map((row) => row.member_id)).size;

      const holidayHtml = holidays.map((h) => `
        <div class="cal-item">
          <div class="cal-item-head">
            <b>${esc(h.title)}</b>
            <span class="cal-pill ${h.type}">${h.type === "cuti" ? "Cuti Bersama" : "Libur Nasional"}</span>
          </div>
          <div class="cal-meta">${esc(h.source)}</div>
        </div>
      `).join("");

      const eventsHtml = evs.map((e) => {
        const birthday = e.isBirthday;
        const unavailable = e.availability === "unavailable";
        const manage = canManageEvent(e);
        const badges = [];
        if (birthday) badges.push('<span class="cal-badge birthday">🎂 Ulang Tahun</span>');
        if (e.recurrence && e.recurrence !== "none") badges.push(`<span class="cal-badge">${esc(RECURRENCE_SHORT[e.recurrence] || "Berulang")}</span>`);
        const statusLabel = { upcoming: "Akan datang", ongoing: "Berlangsung", completed: "Selesai", cancelled: "Dibatalkan" }[e.status] || "Akan datang";
        badges.push(`<span class="cal-badge status-${esc(e.status)}">${esc(statusLabel)}</span>`);
        const recurrence = recurrenceDescription(e);
        return `<div class="cal-item${birthday ? " birthday" : ""}${unavailable ? " unavailable" : ""}${e.status === "cancelled" ? " is-cancelled" : ""}">
          <div class="cal-item-head">
            <div>
              <b>${birthday ? "🎂 " : ""}${esc(e.title)}</b>
              <div class="cal-meta">${esc(e.category || "Kegiatan")}</div>
              ${(e.time || e.location || e.meetingPoint || e.meetingTime || e.organizer) ? `<div class="cal-event-where">
                ${e.time ? `<span><b>Waktu agenda</b>${esc(e.time)}</span>` : ""}
                ${e.location ? `<span><b>Lokasi agenda</b>${esc(e.location)}</span>` : ""}
                ${e.meetingPoint ? `<span><b>Titik temu</b>${esc(e.meetingPoint)}</span>` : ""}
                ${e.meetingTime ? `<span><b>Jam titik temu</b>${esc(e.meetingTime)}</span>` : ""}
                ${e.organizer ? `<span><b>Penyelenggara</b>${esc(e.organizer)}</span>` : ""}
              </div>` : ""}
              ${badges.length ? `<div class="cal-badges">${badges.join("")}</div>` : ""}
              ${recurrence ? `<div class="cal-meta">${esc(recurrence)}${e.date !== iso ? ` · mulai ${esc(formatReadableDate(e.date))}` : ""}</div>` : ""}
            </div>
            ${manage ? `<div class="cal-item-actions">
              <button type="button" class="btn-mini" data-ev-edit="${esc(e.id)}">Edit</button>
              <button type="button" class="btn-mini danger" data-ev-del="${esc(e.id)}">Hapus</button>
            </div>` : ""}
          </div>
          ${e.notes ? `<div class="cal-meta">${esc(e.notes)}</div>` : ""}
          ${eventAttendanceHtml(e, iso)}
        </div>`;
      }).join("");

      const availabilityHtml = avail.length ? avail.map((row) => `
        <div class="cal-avail-item${row.mine ? " is-mine" : ""}">
          <div class="cal-avail-main">
            <b>${esc(row.name)}${row.mine ? " (kamu)" : ""}</b>
            <span>${esc(formatAvailabilityTime(row))}</span>
          </div>
          ${row.note ? `<div class="cal-meta">${esc(row.note)}</div>` : ""}
          ${row.mine ? `<div class="cal-avail-actions">
            <button type="button" class="btn-mini" data-av-edit="${esc(row.id)}">Edit</button>
            <button type="button" class="btn-mini danger" data-av-delete="${esc(row.id)}">Hapus</button>
          </div>` : ""}
        </div>
      `).join("") : '<p class="cal-empty">Belum ada anggota yang menandai tidak tersedia.</p>';

      detailEl.innerHTML = `
        <div class="cal-detail-head">
          <div>
            <div class="eyebrow">Detail Tanggal</div>
            <h3>${esc(formatReadableDate(iso))}</h3>
          </div>
          ${state.canCreate ? '<button type="button" class="btn-soft primary" id="calAddOnDay">+ Tambah</button>' : ""}
        </div>
        <div class="cal-list">
          ${holidayHtml}
          ${eventsHtml}
          ${!holidayHtml && !eventsHtml ? '<p class="cal-empty">Belum ada hari libur atau kegiatan di tanggal ini.</p>' : ""}
        </div>
        <div class="cal-avail-head">
          <div>
            <div class="eyebrow">Ketersediaan Anggota</div>
            <b>${unavailableMembers} anggota tidak tersedia</b>
          </div>
          <button type="button" class="btn-soft" id="calAddAvailability">⊘ Tandai tidak tersedia</button>
        </div>
        <div class="cal-avail-list">${availabilityHtml}</div>
      `;

      document.getElementById("calAddOnDay")?.addEventListener("click", () => openModal(null, iso));
      document.getElementById("calAddAvailability")?.addEventListener("click", () => openAvailabilityModal(null, iso));
    }

    function renderMonthSummary() {
      if (!monthListEl) return;
      const prefix = `${state.year}-${pad2(state.month + 1)}-`;
      const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
      const items = [];
      for (let d = 1; d <= daysInMonth; d++) {
        const iso = prefix + pad2(d);
        getHolidaysForDate(iso).forEach((h) => items.push({ date: iso, kind: h.type, title: h.title, sub: h.type === "cuti" ? "Cuti Bersama" : "Libur Nasional" }));
        eventsOnDate(iso).forEach((e) => {
          const kind = e.isBirthday ? "birthday" : e.availability === "unavailable" ? "unavailable" : "event";
          const sub = e.availability === "unavailable"
            ? ["Tidak tersedia", e.unavailableReason, e.time].filter(Boolean).join(" · ")
            : [e.category, e.time, e.location, e.meetingPoint ? `Titik temu: ${e.meetingPoint}${e.meetingTime ? " " + e.meetingTime : ""}` : "", e.recurrence && e.recurrence !== "none" ? RECURRENCE_SHORT[e.recurrence] : ""].filter(Boolean).join(" · ") || "Kegiatan";
          items.push({
            date: iso,
            kind,
            title: `${e.isBirthday ? "🎂 " : e.availability === "unavailable" ? "⊘ " : ""}${e.title}`,
            sub,
          });
        });
        const avail = availabilityOnDate(iso);
        if (avail.length) {
          const names = [...new Set(avail.map((row) => row.name))];
          items.push({
            date: iso,
            kind: "unavailable",
            title: `⊘ ${names.length} anggota tidak tersedia`,
            sub: names.slice(0, 4).join(", ") + (names.length > 4 ? `, +${names.length - 4} lagi` : ""),
          });
        }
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

    function daysInMonth(year, monthIndex) {
      return new Date(year, monthIndex + 1, 0).getDate();
    }

    function nextBirthdayIso(event) {
      if (!event || !/^\d{4}-\d{2}-\d{2}$/.test(event.date)) return "";
      const [, month, day] = event.date.split("-").map(Number);
      const today = new Date();
      const todayIso = toIsoDate(today.getFullYear(), today.getMonth(), today.getDate());
      let year = today.getFullYear();
      let safeDay = Math.min(day, daysInMonth(year, month - 1));
      let iso = toIsoDate(year, month - 1, safeDay);
      if (iso < todayIso) {
        year += 1;
        safeDay = Math.min(day, daysInMonth(year, month - 1));
        iso = toIsoDate(year, month - 1, safeDay);
      }
      return iso;
    }

    function birthdayLabel(iso) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
      const [, month, day] = iso.split("-").map(Number);
      return `${day} ${MONTHS_ID[month - 1]}`;
    }

    function renderBirthdayDirectory() {
      if (!birthdayListEl) return;
      const query = String(birthdaySearchEl?.value || "").trim().toLowerCase();
      const allRows = state.events
        .filter((event) => event.isBirthday && event.date)
        .map((event) => ({ event, next: nextBirthdayIso(event) }))
        .filter((row) => row.next)
        .sort((a, b) => a.next.localeCompare(b.next) || a.event.title.localeCompare(b.event.title, "id"));
      if (birthdayCountEl) birthdayCountEl.textContent = String(allRows.length);
      if (!query) {
        birthdayListEl.innerHTML = "";
        birthdayListEl.hidden = true;
        return;
      }
      const rows = allRows.filter(({ event }) => [event.title, event.notes, event.organizer, event.category]
        .join(" ").toLowerCase().includes(query));
      birthdayListEl.hidden = false;
      if (!rows.length) {
        birthdayListEl.innerHTML = '<p class="cal-empty">Belum ada data ulang tahun yang cocok.</p>';
        return;
      }
      birthdayListEl.innerHTML = rows.map(({ event, next }) => `
        <button type="button" class="birthday-item" data-birthday-id="${esc(event.id)}" title="Buka ulang tahun">
          <span class="birthday-date">${esc(birthdayLabel(next))}</span>
          <span class="birthday-copy">
            <b>${esc(event.title)}</b>
            <small>${event.recurrence && event.recurrence !== "none" ? "Berulang setiap tahun" : "Sekali"}</small>
          </span>
          <span class="birthday-arrow" aria-hidden="true">&gt;</span>
        </button>`).join("");
    }

    function openBirthdayModal(eventId) {
      const event = state.events.find((item) => item.id === eventId);
      if (!event) return;
      const dialog = document.getElementById("birthdayDialog");
      if (!dialog) return;
      const next = nextBirthdayIso(event);
      const title = document.getElementById("birthdayDialogTitle");
      const date = document.getElementById("birthdayDialogDate");
      const meta = document.getElementById("birthdayDialogMeta");
      const notes = document.getElementById("birthdayDialogNotes");
      if (title) title.textContent = event.title || "Ulang Tahun";
      if (date) date.textContent = next ? formatReadableDate(next) : "Tanggal belum diisi";
      if (meta) {
        meta.textContent = [
          event.recurrence && event.recurrence !== "none" ? "Berulang setiap tahun" : "Sekali",
          event.organizer ? `Anggota: ${event.organizer}` : "",
          event.category || "",
        ].filter(Boolean).join(" | ");
      }
      if (notes) {
        notes.hidden = !event.notes;
        notes.textContent = event.notes || "";
      }
      const wish = document.getElementById("birthdayDialogWish");
      if (wish) wish.textContent = randomBirthdayWish();
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.hidden = false;
    }

    function closeBirthdayModal() {
      const dialog = document.getElementById("birthdayDialog");
      if (!dialog) return;
      if (typeof dialog.close === "function") dialog.close();
      else dialog.hidden = true;
    }

    function readTime24(id, label) {
      const input = document.getElementById(id);
      const raw = input ? input.value.trim() : "";
      if (!raw) return { value: "" };
      const value = normalizeTime24(raw);
      if (!value) return { value: "", invalid: true, label };
      input.value = value;
      return { value };
    }

    function setTime24Value(base, value) {
      const pair = document.querySelector(`[data-time24-base="${base}"]`);
      const hidden = document.getElementById(base);
      const normalized = normalizeTime24(value);
      if (pair) {
        const [hours, minutes] = normalized ? normalized.split(":") : ["", ""];
        const hour = pair.querySelector("[data-time24-hour]");
        const minute = pair.querySelector("[data-time24-minute]");
        if (hour) hour.value = hours;
        if (minute) minute.value = minutes;
      }
      if (hidden) hidden.value = normalized;
    }

    function setupTime24Pairs() {
      document.querySelectorAll("[data-time24-base]").forEach((pair) => {
        const base = pair.dataset.time24Base;
        const hour = pair.querySelector("[data-time24-hour]");
        const minute = pair.querySelector("[data-time24-minute]");
        if (!hour || !minute || !base) return;
        if (hour.options.length < 2) {
          hour.innerHTML = '<option value="">--</option>' +
            Array.from({ length: 24 }, (_, i) => `<option value="${pad2(i)}">${pad2(i)}</option>`).join("");
        }
        if (minute.options.length < 2) {
          minute.innerHTML = '<option value="">--</option>' +
            Array.from({ length: 60 }, (_, i) => `<option value="${pad2(i)}">${pad2(i)}</option>`).join("");
        }
        const sync = (changed) => {
          if (changed === "hour") {
            if (!hour.value) {
              minute.value = "";
            } else if (!minute.value) {
              minute.value = "00";
            }
          } else if (changed === "minute") {
            if (!minute.value) {
              // Keep the hour visible but clear the stored time.
            } else if (!hour.value) {
              hour.value = "00";
            }
          }
          const hidden = document.getElementById(base);
          if (hidden) hidden.value = hour.value && minute.value ? `${hour.value}:${minute.value}` : "";
        };
        hour.addEventListener("change", () => sync("hour"));
        minute.addEventListener("change", () => sync("minute"));
      });
    }

    function syncRecurrenceUi() {
      const recurrence = document.getElementById("evRecurrence")?.value || "none";
      const untilWrap = document.getElementById("evUntilWrap");
      if (untilWrap) untilWrap.hidden = recurrence === "none";
      const date = document.getElementById("evDate")?.value || "";
      const until = document.getElementById("evRecurrenceUntil");
      if (until && date) until.min = date;
    }

    function syncAvailabilityTypeUi() {
      const type = document.getElementById("avType")?.value || "all_day";
      const timeRow = document.getElementById("avTimeRow");
      if (timeRow) timeRow.hidden = type !== "time_range";
    }

    let birthdayPeople = [];
    let birthdayPeopleCohortId = "";
    let birthdayActiveIndex = -1;

    function getBirthdayPeople() {
      const cohort = global.JetroAngkatan && global.JetroAngkatan.cohort;
      if (!cohort || !Array.isArray(cohort.members)) {
        birthdayPeople = [];
        birthdayPeopleCohortId = "";
        return birthdayPeople;
      }
      const cohortId = String(cohort.id || "");
      if (birthdayPeopleCohortId === cohortId) return birthdayPeople;
      const divisionNames = new Map(
        (Array.isArray(cohort.divisions) ? cohort.divisions : []).map((d) => [d.id, d.name || "Anggota"])
      );
      birthdayPeople = cohort.members
        .map((member) => ({
          name: String(member.name || "").trim(),
          division: divisionNames.get(member.divisionId) || "Anggota",
          roadster: String(member.idJetro || ""),
        }))
        .filter((member) => member.name)
        .sort((a, b) => a.name.localeCompare(b.name, "id"));
      birthdayPeopleCohortId = cohortId;
      return birthdayPeople;
    }

    function closeBirthdayResults() {
      const results = document.getElementById("evBirthdayPersonResults");
      const input = document.getElementById("evBirthdayPersonSearch");
      if (results) results.hidden = true;
      if (input) input.setAttribute("aria-expanded", "false");
      birthdayActiveIndex = -1;
    }

    function renderBirthdayResults(query) {
      const results = document.getElementById("evBirthdayPersonResults");
      const input = document.getElementById("evBirthdayPersonSearch");
      if (!results) return;
      const q = String(query || "").trim().toLowerCase();
      const people = getBirthdayPeople().filter((person) =>
        !q || person.name.toLowerCase().includes(q) ||
        person.division.toLowerCase().includes(q) ||
        person.roadster.toLowerCase().includes(q)
      );
      birthdayActiveIndex = -1;
      if (!people.length) {
        results.innerHTML = '<div class="agenda-person-empty">Tidak ada anggota yang cocok.</div>';
      } else {
        const groups = new Map();
        people.forEach((person) => {
          if (!groups.has(person.division)) groups.set(person.division, []);
          groups.get(person.division).push(person);
        });
        results.innerHTML = [...groups.entries()]
          .sort((a, b) => a[0].localeCompare(b[0], "id"))
          .map(([division, list]) => `<div class="agenda-person-group">${esc(division)}</div>${list.map((person) =>
            `<button type="button" class="agenda-person-option" role="option" data-person-name="${esc(person.name)}">
              <b>${esc(person.name)}</b><small>${esc(person.roadster || "Anggota angkatan")}</small>
            </button>`).join("")}`)
          .join("");
      }
      results.hidden = false;
      if (input) input.setAttribute("aria-expanded", "true");
    }

    function selectBirthdayPerson(name) {
      const person = getBirthdayPeople().find((item) => item.name.toLowerCase() === String(name || "").toLowerCase());
      if (!person) return;
      const hidden = document.getElementById("evBirthdayPerson");
      const search = document.getElementById("evBirthdayPersonSearch");
      const clear = document.getElementById("evBirthdayPersonClear");
      const title = document.getElementById("evTitle");
      if (hidden) hidden.value = person.name;
      if (search) search.value = person.name;
      if (clear) clear.hidden = false;
      if (title) title.value = `Ulang tahun ${person.name}`;
      closeBirthdayResults();
    }

    function clearBirthdayPerson() {
      const hidden = document.getElementById("evBirthdayPerson");
      const search = document.getElementById("evBirthdayPersonSearch");
      const clear = document.getElementById("evBirthdayPersonClear");
      const title = document.getElementById("evTitle");
      if (hidden) hidden.value = "";
      if (search) search.value = "";
      if (clear) clear.hidden = true;
      if (title && /^Ulang tahun\s+/i.test(title.value)) title.value = "";
      search?.focus();
      renderBirthdayResults("");
    }

    function syncBirthdayPersonFromTitle() {
      const hidden = document.getElementById("evBirthdayPerson");
      const search = document.getElementById("evBirthdayPersonSearch");
      const clear = document.getElementById("evBirthdayPersonClear");
      if (!hidden || !search || !isBirthdayCategory(document.getElementById("evCategory")?.value)) return;
      const title = document.getElementById("evTitle")?.value.trim() || "";
      const match = title.match(/^Ulang tahun\s+(.+)$/i);
      if (!match) {
        hidden.value = "";
        search.value = "";
        if (clear) clear.hidden = true;
        return;
      }
      const name = match[1].trim().toLowerCase();
      const person = getBirthdayPeople().find((item) => item.name.toLowerCase() === name);
      if (!person) {
        hidden.value = "";
        search.value = "";
        if (clear) clear.hidden = true;
        return;
      }
      hidden.value = person.name;
      search.value = person.name;
      if (clear) clear.hidden = false;
    }

    function syncBirthdayUi() {
      const birthday = isBirthdayCategory(document.getElementById("evCategory")?.value);
      const hint = document.getElementById("evBirthdayHint");
      const personWrap = document.getElementById("evBirthdayPersonWrap");
      if (hint) hint.hidden = !birthday;
      if (birthday) {
        const people = getBirthdayPeople();
        if (personWrap) personWrap.hidden = !people.length;
        const recurrence = document.getElementById("evRecurrence");
        if (recurrence && recurrence.value === "none") recurrence.value = "yearly";
        syncRecurrenceUi();
        syncBirthdayPersonFromTitle();
      } else {
        if (personWrap) personWrap.hidden = true;
        closeBirthdayResults();
      }
    }

    function openModal(eventObj, defaultDate) {
      if (!dialog || !form) return;
      if (eventObj && !canManageEvent(eventObj)) return;
      if (!eventObj && !state.canCreate) return;
      state.editingId = eventObj ? eventObj.id : null;
      document.getElementById("agendaDialogTitle").textContent = eventObj ? "Edit Data Kegiatan" : "Tambah Data Kegiatan";
      document.getElementById("evTitle").value = eventObj ? eventObj.title : "";
      document.getElementById("evDate").value = eventObj ? eventObj.date : (defaultDate || state.selectedDate);
      setTime24Value("evStart", eventObj ? (eventObj.startTime || "") : "");
      setTime24Value("evEnd", eventObj ? (eventObj.endTime || "") : "");
      document.getElementById("evStatus").value = eventObj ? (eventObj.status || "upcoming") : "upcoming";
      document.getElementById("evCategory").value = eventObj ? (eventObj.category || "Rapat") : "Rapat";
      document.getElementById("evLocation").value = eventObj ? (eventObj.location || "") : "";
      document.getElementById("evMeetingPoint").value = eventObj ? (eventObj.meetingPoint || "") : "";
      setTime24Value("evMeetingTime", eventObj ? (eventObj.meetingTime || "") : "");
      document.getElementById("evOrganizer").value = eventObj ? (eventObj.organizer || "") : state.userName;
      document.getElementById("evNotes").value = eventObj ? (eventObj.notes || "") : "";
      document.getElementById("evRecurrence").value = eventObj ? (eventObj.recurrence || "none") : "none";
      document.getElementById("evRecurrenceUntil").value = eventObj ? (eventObj.recurrenceUntil || "") : "";
      const birthdaySearch = document.getElementById("evBirthdayPersonSearch");
      const birthdayHidden = document.getElementById("evBirthdayPerson");
      const birthdayClear = document.getElementById("evBirthdayPersonClear");
      if (birthdaySearch) birthdaySearch.value = "";
      if (birthdayHidden) birthdayHidden.value = "";
      if (birthdayClear) birthdayClear.hidden = true;
      closeBirthdayResults();
      syncRecurrenceUi();
      syncBirthdayUi();
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }

    function closeModal() {
      if (!dialog) return;
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }

    function setAvailabilityError(message) {
      const error = document.getElementById("availabilityError");
      if (error) error.textContent = message || "";
    }

    function openAvailabilityModal(row, defaultDate) {
      if (!availabilityDialog || !availabilityForm) return;
      state.availabilityEditingId = row ? String(row.id || "") : "";
      document.getElementById("availabilityDialogTitle").textContent = row
        ? "Edit jadwal tidak tersedia"
        : "Tandai tidak tersedia";
      document.getElementById("avId").value = row ? String(row.id || "") : "";
      document.getElementById("avDate").value = row
        ? String(row.availability_date || "").slice(0, 10)
        : (defaultDate || state.selectedDate);
      document.getElementById("avType").value = row && row.availability_type === "time_range"
        ? "time_range"
        : "all_day";
      setTime24Value("avStart", row ? normalizeClock(row.start_time) : "");
      setTime24Value("avEnd", row ? normalizeClock(row.end_time) : "");
      document.getElementById("avNote").value = row ? String(row.note || "") : "";
      setAvailabilityError("");
      syncAvailabilityTypeUi();
      if (typeof availabilityDialog.showModal === "function") availabilityDialog.showModal();
      else availabilityDialog.setAttribute("open", "");
    }

    function closeAvailabilityModal() {
      if (!availabilityDialog) return;
      if (typeof availabilityDialog.close === "function") availabilityDialog.close();
      else availabilityDialog.removeAttribute("open");
      state.availabilityEditingId = "";
      setAvailabilityError("");
    }

    function toast(msg) {
      if (typeof global.JHToast === "function") global.JHToast(msg);
    }

    function friendlyError(text) {
      try {
        const j = JSON.parse(text);
        return j.message || j.error_description || j.msg || text;
      } catch (e) {
        return String(text || "").slice(0, 240);
      }
    }

    async function request(path, opts) {
      if (!bridge || typeof bridge.authFetch !== "function") {
        throw new Error("Sesi Supabase tidak tersedia.");
      }
      return bridge.authFetch(path, opts);
    }

    async function fetchEvents() {
      const res = await request("/rest/v1/agenda_events?select=*&order=event_date.asc,event_time.asc", { method: "GET" });
      if (!res.ok) throw new Error(friendlyError(await res.text()));
      const rows = await res.json();
      return Array.isArray(rows) ? rows.map(normalizeEventRow) : [];
    }

    async function fetchAttendance() {
      const res = await request("/rest/v1/rpc/get_agenda_attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(friendlyError(await res.text()));
      const data = await res.json();
      return {
        total_members: Number(data && data.total_members ? data.total_members : 0),
        events: data && data.events && typeof data.events === "object" ? data.events : {},
      };
    }

    async function fetchAvailability() {
      const res = await request("/rest/v1/rpc/get_member_availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(friendlyError(await res.text()));
      const rows = await res.json();
      return Array.isArray(rows)
        ? rows.map((row) => ({
          ...row,
          availability_date: String(row.availability_date || "").slice(0, 10),
          start_time: normalizeClock(row.start_time),
          end_time: normalizeClock(row.end_time),
          mine: row.mine === true,
        }))
        : [];
    }

    let fetchBusy = false;
    async function refreshEvents(showError) {
      if (fetchBusy) return false;
      fetchBusy = true;
      try {
        const [events, attendance, availability] = await Promise.all([
          fetchEvents(),
          fetchAttendance().catch(() => null),
          fetchAvailability().catch(() => null),
        ]);
        state.events = events;
        if (attendance && !state.rsvpSaving.size) state.attendance = attendance;
        if (availability) state.availability = availability;
        sortEvents(state.events);
        state.eventsLoaded = true;
        render();
        return true;
      } catch (e) {
        if (showError) toast("Gagal memuat agenda: " + e.message);
        return false;
      } finally {
        fetchBusy = false;
      }
    }

    function applyRealtimeChange(payload) {
      const data = payload && payload.data ? payload.data : (payload || {});
      const type = String(data.type || data.eventType || "").toUpperCase();
      const record = data.record || data.new || null;
      const old = data.old_record || data.old || null;
      if ((type === "INSERT" || type === "UPDATE") && record) {
        const ev = normalizeEventRow(record);
        if (!ev.id) return;
        const idx = state.events.findIndex((x) => x.id === ev.id);
        if (idx >= 0) state.events[idx] = ev;
        else state.events.push(ev);
        sortEvents(state.events);
        render();
      } else if (type === "DELETE" && old && old.id) {
        state.events = state.events.filter((x) => x.id !== old.id);
        render();
      }
    }

    // --- Supabase Realtime (Phoenix) with polling fallback --------------------
    let ws = null;
    let wsJoined = false;
    let wsGen = 0;
    let refSeq = 0;
    let hbTimer = 0;
    let retryTimer = 0;
    let retryCount = 0;

    function wsEndpoint() {
      const url = new URL(bridge.url);
      const proto = url.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${url.host}/realtime/v1/websocket?apikey=${encodeURIComponent(bridge.key || "")}&vsn=1.0.0`;
    }

    function rtSend(msg) {
      try {
        if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
      } catch (e) {}
    }

    function rtRef() {
      return String(++refSeq);
    }

    function clearRealtimeTimers() {
      clearInterval(hbTimer);
      hbTimer = 0;
      clearTimeout(retryTimer);
      retryTimer = 0;
    }

    function scheduleReconnect() {
      clearTimeout(retryTimer);
      const delay = Math.min(30000, 2000 * Math.pow(2, Math.min(retryCount++, 4)));
      retryTimer = setTimeout(connectRealtime, delay + Math.floor(Math.random() * 800));
    }

    function connectRealtime() {
      if (!global.WebSocket || typeof bridge.url !== "string" || !bridge.url) return;
      const gen = ++wsGen;
      if (ws) {
        try { ws.close(); } catch (e) {}
        ws = null;
      }
      wsJoined = false;
      let socket;
      try { socket = new WebSocket(wsEndpoint()); } catch (e) { setLiveBadge("auto"); scheduleReconnect(); return; }
      ws = socket;

      socket.addEventListener("open", () => {
        if (gen !== wsGen) return;
        const current = (typeof bridge.getSession === "function" && bridge.getSession()) || {};
        rtSend({
          topic: REALTIME_TOPIC,
          event: "phx_join",
          payload: {
            config: {
              broadcast: { ack: false, self: false },
              presence: { key: "" },
              postgres_changes: [{ event: "*", schema: "public", table: "agenda_events" }],
            },
            access_token: current.access_token || "",
          },
          ref: rtRef(),
        });
        clearInterval(hbTimer);
        hbTimer = setInterval(() => {
          rtSend({ topic: "phoenix", event: "heartbeat", payload: {}, ref: rtRef() });
          const s = (typeof bridge.getSession === "function" && bridge.getSession()) || {};
          if (wsJoined && s.access_token) {
            rtSend({ topic: REALTIME_TOPIC, event: "access_token", payload: { access_token: s.access_token }, ref: rtRef() });
          }
        }, 25000);
      });

      socket.addEventListener("message", (ev) => {
        if (gen !== wsGen) return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.event === "phx_reply" && msg.topic === REALTIME_TOPIC) {
          if (msg.payload && msg.payload.status === "ok") {
            wsJoined = true;
            retryCount = 0;
            setLiveBadge("live");
            const s = (typeof bridge.getSession === "function" && bridge.getSession()) || {};
            if (s.access_token) {
              rtSend({ topic: REALTIME_TOPIC, event: "access_token", payload: { access_token: s.access_token }, ref: rtRef() });
            }
            refreshEvents(false);
          } else {
            wsJoined = false;
            setLiveBadge("auto");
            scheduleReconnect();
          }
          return;
        }
        if (msg.event === "postgres_changes") {
          applyRealtimeChange(msg.payload);
        }
      });

      socket.addEventListener("close", () => {
        if (gen !== wsGen) return;
        clearInterval(hbTimer);
        hbTimer = 0;
        wsJoined = false;
        setLiveBadge("auto");
        scheduleReconnect();
      });

      socket.addEventListener("error", () => {
        try { socket.close(); } catch (e) {}
      });
    }

    function startPolling() {
      setInterval(() => {
        if (!document.hidden) refreshEvents(false);
      }, EVENTS_POLL_MS);
    }

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshEvents(false);
    });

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

    addBtn?.addEventListener("click", () => openModal(null, state.selectedDate));
    document.getElementById("calBirthdayBtn")?.addEventListener("click", () => {
      openModal(null, state.selectedDate);
      const category = document.getElementById("evCategory");
      if (category) category.value = "Ulang Tahun";
      syncBirthdayUi();
      setTimeout(() => document.getElementById("evBirthdayPersonSearch")?.focus(), 80);
    });
    document.getElementById("agendaDialogClose")?.addEventListener("click", closeModal);
    document.getElementById("agendaCancelBtn")?.addEventListener("click", closeModal);
    document.getElementById("availabilityDialogClose")?.addEventListener("click", closeAvailabilityModal);
    document.getElementById("availabilityCancelBtn")?.addEventListener("click", closeAvailabilityModal);
    document.getElementById("avType")?.addEventListener("change", syncAvailabilityTypeUi);
    document.getElementById("calAddAvailabilityBtn")?.addEventListener("click", () => openAvailabilityModal(null, state.selectedDate));
    document.getElementById("evRecurrence")?.addEventListener("change", syncRecurrenceUi);
    document.getElementById("evCategory")?.addEventListener("change", syncBirthdayUi);
    document.getElementById("evDate")?.addEventListener("change", syncRecurrenceUi);


    const birthdaySearch = document.getElementById("evBirthdayPersonSearch");
    const birthdayResults = document.getElementById("evBirthdayPersonResults");
    const birthdayHidden = document.getElementById("evBirthdayPerson");
    const birthdayClear = document.getElementById("evBirthdayPersonClear");
    birthdaySearch?.addEventListener("focus", () => renderBirthdayResults(""));
    birthdaySearch?.addEventListener("input", () => {
      const value = birthdaySearch.value;
      if (birthdayHidden && birthdayHidden.value && value !== birthdayHidden.value) {
        birthdayHidden.value = "";
        if (birthdayClear) birthdayClear.hidden = true;
        const title = document.getElementById("evTitle");
        if (title && /^Ulang tahun\s+/i.test(title.value)) title.value = "";
      } else if (birthdayClear) {
        birthdayClear.hidden = !value;
      }
      renderBirthdayResults(value);
    });
    birthdaySearch?.addEventListener("keydown", (event) => {
      if (!birthdayResults || birthdayResults.hidden) return;
      const options = [...birthdayResults.querySelectorAll(".agenda-person-option")];
      if (!options.length) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        birthdayActiveIndex = (birthdayActiveIndex + delta + options.length) % options.length;
        options.forEach((option, index) => option.classList.toggle("is-active", index === birthdayActiveIndex));
        options[birthdayActiveIndex].scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter") {
        event.preventDefault();
        const target = options[birthdayActiveIndex] || options[0];
        if (target) target.click();
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeBirthdayResults();
      }
    });
    birthdayResults?.addEventListener("click", (event) => {
      const option = event.target.closest("[data-person-name]");
      if (option) selectBirthdayPerson(option.dataset.personName);
    });
    birthdayClear?.addEventListener("click", clearBirthdayPerson);
    document.addEventListener("click", (event) => {
      if (!event.target.closest || !event.target.closest(".agenda-person-picker")) closeBirthdayResults();
    });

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
        deleteEvent(delBtn.dataset.evDel);
        return;
      }
      const rsvpBtn = e.target.closest("[data-rsvp]");
      if (rsvpBtn) {
        setRsvp(rsvpBtn.dataset.event, rsvpBtn.dataset.rsvp);
        return;
      }
      const detailsBtn = e.target.closest("[data-att-details]");
      if (detailsBtn) {
        loadAttendanceDetails(detailsBtn.dataset.attDetails);
        return;
      }
      const avEdit = e.target.closest("[data-av-edit]");
      if (avEdit) {
        const row = state.availability.find((item) => String(item.id) === String(avEdit.dataset.avEdit));
        if (row && row.mine) openAvailabilityModal(row);
        return;
      }
      const avDelete = e.target.closest("[data-av-delete]");
      if (avDelete) {
        deleteAvailability(avDelete.dataset.avDelete);
        return;
      }
      const dismiss = e.target.closest("[data-conflict-dismiss]");
      if (dismiss) {
        state.dismissedConflicts.add(dismiss.dataset.conflictDismiss);
        render();
        return;
      }
      const avDate = e.target.closest("[data-av-date]");
      if (avDate) {
        const date = avDate.dataset.avDate;
        const own = availabilityOnDate(date).find((row) => row.mine);
        openAvailabilityModal(own || null, date);
      }
    });

    async function deleteEvent(id) {
      const event = state.events.find((ev) => ev.id === id);
      if (!event || !canManageEvent(event)) return;
      const message = event.recurrence && event.recurrence !== "none"
        ? "Hapus seluruh rangkaian agenda berulang ini untuk semua pengguna?"
        : "Hapus kegiatan ini untuk semua pengguna?";
      if (!global.confirm(message)) return;
      try {
        const res = await request("/rest/v1/agenda_events?id=eq." + encodeURIComponent(id), { method: "DELETE" });
        if (!res.ok) throw new Error(friendlyError(await res.text()));
        state.events = state.events.filter((ev) => ev.id !== id);
        render();
        toast("Kegiatan dihapus.");
        refreshEvents(false);
      } catch (e) {
        toast("Gagal menghapus: " + e.message);
      }
    }

    async function setRsvp(eventId, response) {
      if (!["attending", "not_attending"].includes(response)) return;
      const event = state.events.find((ev) => ev.id === eventId);
      if (!event || event.status === "cancelled") return;
      if (state.rsvpSaving.has(eventId)) return;
      const current = state.attendance.events[eventId] || { attending: 0, not_attending: 0, mine: null };
      if (current.mine === response) return;
      const previous = { ...current };
      const next = {
        attending: Math.max(0, Number(current.attending || 0)),
        not_attending: Math.max(0, Number(current.not_attending || 0)),
        mine: response,
      };
      if (previous.mine === "attending") next.attending = Math.max(0, next.attending - 1);
      if (previous.mine === "not_attending") next.not_attending = Math.max(0, next.not_attending - 1);
      if (response === "attending") next.attending += 1;
      else next.not_attending += 1;
      state.attendance.events[eventId] = next;
      state.rsvpSaving.add(eventId);
      render();
      try {
        const res = await request("/rest/v1/rpc/set_agenda_attendance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ p_event_id: eventId, p_response: response }),
        });
        if (!res.ok) throw new Error(friendlyError(await res.text()));
        const fresh = await fetchAttendance().catch(() => null);
        if (fresh) state.attendance = fresh;
        delete state.attendanceDetails[eventId];
        toast("Kehadiran diperbarui.");
      } catch (e) {
        state.attendance.events[eventId] = previous;
        toast("Gagal menyimpan kehadiran: " + e.message);
        refreshEvents(false);
      } finally {
        state.rsvpSaving.delete(eventId);
        render();
      }
    }

    async function loadAttendanceDetails(eventId) {
      if (state.attendanceDetails[eventId]) {
        if (state.attendanceOpen.has(eventId)) state.attendanceOpen.delete(eventId);
        else state.attendanceOpen.add(eventId);
        render();
        return;
      }
      try {
        const res = await request("/rest/v1/rpc/get_event_attendance_details", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ p_event_id: eventId }),
        });
        if (!res.ok) throw new Error(friendlyError(await res.text()));
        const rows = await res.json();
        state.attendanceDetails[eventId] = Array.isArray(rows) ? rows : [];
        state.attendanceOpen.add(eventId);
        render();
      } catch (e) {
        toast("Gagal memuat daftar kehadiran: " + e.message);
      }
    }

    async function deleteAvailability(id) {
      const row = state.availability.find((item) => String(item.id) === String(id));
      if (!row || !row.mine) return;
      if (!global.confirm("Hapus tanggal tidak tersedia ini?")) return;
      try {
        const res = await request("/rest/v1/rpc/delete_member_availability", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ p_id: id }),
        });
        if (!res.ok) throw new Error(friendlyError(await res.text()));
        state.availability = state.availability.filter((item) => String(item.id) !== String(id));
        render();
        toast("Ketersediaan dihapus.");
        refreshEvents(false);
      } catch (e) {
        toast("Gagal menghapus ketersediaan: " + e.message);
      }
    }

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (state.saving) return;
      const editingId = state.editingId;
      const editingEvent = editingId ? state.events.find((ev) => ev.id === editingId) : null;
      if (editingId && !editingEvent) return;
      if (editingEvent && !canManageEvent(editingEvent)) return;
      if (!editingId && !state.canCreate) return;

      let title = document.getElementById("evTitle").value.trim();
      const date = document.getElementById("evDate").value;
      const startRead = readTime24("evStart", "jam mulai");
      if (startRead.invalid) { toast("Jam mulai harus format 24 jam (HH:MM)."); return; }
      const endRead = readTime24("evEnd", "jam selesai");
      if (endRead.invalid) { toast("Jam selesai harus format 24 jam (HH:MM)."); return; }
      const start = startRead.value;
      const end = endRead.value;
      const status = document.getElementById("evStatus").value;
      const category = document.getElementById("evCategory").value;
      const location = document.getElementById("evLocation").value.trim();
      const organizer = document.getElementById("evOrganizer").value.trim();
      const notes = document.getElementById("evNotes").value.trim();
      let recurrence = document.getElementById("evRecurrence").value;
      let recurrenceUntil = document.getElementById("evRecurrenceUntil").value;
      if (!title) { toast("Isi judul kegiatan."); return; }
      if (!date) return;
      if (end && !start) { toast("Isi jam mulai sebelum jam selesai."); return; }
      if (start && end && end <= start) { toast("Jam selesai harus setelah jam mulai."); return; }

      const y = Number(date.slice(0, 4));
      if (y < MIN_YEAR || y > MAX_YEAR) return;

      if (isBirthdayCategory(category) && recurrence === "none") recurrence = "yearly";
      if (!RECURRENCE_VALUES.includes(recurrence)) recurrence = "none";
      if (recurrence === "none") recurrenceUntil = "";
      if (recurrenceUntil && recurrenceUntil < date) {
        toast("Tanggal akhir pengulangan harus setelah tanggal mulai.");
        return;
      }

      const meetingPoint = document.getElementById("evMeetingPoint").value.trim();
      const meetingRead = readTime24("evMeetingTime", "jam titik temu");
      if (meetingRead.invalid) { toast("Jam titik temu harus format 24 jam (HH:MM)."); return; }
      const meetingTime = meetingRead.value;
      if (meetingTime && !meetingPoint) {
        toast("Isi titik temu atau kosongkan jam titik temu.");
        return;
      }
      const submitBtn = form.querySelector('button[type="submit"]');
      state.saving = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Menyimpan…";
      }

      const payload = {
        title,
        event_date: date,
        event_time: start ? `${start}${end ? " – " + end : ""}` : "",
        start_time: start || null,
        end_time: end || null,
        category,
        location,
        meeting_point: meetingPoint,
        meeting_time: meetingTime || null,
        organizer,
        status: ["upcoming", "ongoing", "completed", "cancelled"].includes(status) ? status : "upcoming",
        notes,
        recurrence,
        recurrence_until: recurrenceUntil || null,
      };
      const path = editingId
        ? "/rest/v1/agenda_events?id=eq." + encodeURIComponent(editingId)
        : "/rest/v1/agenda_events";
      try {
        const res = await request(path, {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(friendlyError(await res.text()));
        const rows = await res.json().catch(() => []);
        const saved = Array.isArray(rows) && rows.length ? normalizeEventRow(rows[0]) : null;
        if (saved) {
          const idx = state.events.findIndex((ev) => ev.id === saved.id);
          if (idx >= 0) state.events[idx] = saved;
          else state.events.push(saved);
          sortEvents(state.events);
        }
        state.selectedDate = date;
        state.year = clampYear(y);
        state.month = Number(date.slice(5, 7)) - 1;
        closeModal();
        render();
        toast(editingId ? "Kegiatan diperbarui untuk semua pengguna." : "Kegiatan ditambahkan untuk semua pengguna.");
        refreshEvents(false);
      } catch (err) {
        toast("Gagal menyimpan: " + err.message);
      } finally {
        state.saving = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Simpan kegiatan";
        }
      }
    });

    availabilityForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!availabilityForm) return;
      const id = state.availabilityEditingId || document.getElementById("avId")?.value || "";
      const date = document.getElementById("avDate")?.value || "";
      const type = document.getElementById("avType")?.value || "all_day";
      const startRead = readTime24("avStart", "jam mulai");
      if (startRead.invalid) {
        setAvailabilityError("Jam mulai harus format 24 jam (HH:MM).");
        return;
      }
      const endRead = readTime24("avEnd", "jam selesai");
      if (endRead.invalid) {
        setAvailabilityError("Jam selesai harus format 24 jam (HH:MM).");
        return;
      }
      let start = startRead.value;
      let end = endRead.value;
      const note = String(document.getElementById("avNote")?.value || "").trim();
      if (!date) {
        setAvailabilityError("Tanggal wajib diisi.");
        return;
      }
      if (type === "time_range") {
        if (!start || !end || end <= start) {
          setAvailabilityError("Jam selesai harus setelah jam mulai.");
          return;
        }
      } else {
        start = "";
        end = "";
      }
      if (note.length > 300) {
        setAvailabilityError("Catatan maksimal 300 karakter.");
        return;
      }
      setAvailabilityError("");
      const submitBtn = availabilityForm.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await request("/rest/v1/rpc/set_member_availability", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            p_id: id || null,
            p_date: date,
            p_type: type,
            p_start: type === "time_range" ? start : null,
            p_end: type === "time_range" ? end : null,
            p_note: note,
          }),
        });
        if (!res.ok) throw new Error(friendlyError(await res.text()));
        const saved = await res.json().catch(() => null);
        if (saved && saved.id) {
          const existing = state.availability.find((row) => String(row.id) === String(saved.id));
          const row = {
            ...saved,
            availability_date: String(saved.availability_date || date).slice(0, 10),
            start_time: normalizeClock(saved.start_time),
            end_time: normalizeClock(saved.end_time),
            note: String(saved.note || ""),
            mine: true,
            name: existing?.name || state.userName,
          };
          const idx = state.availability.findIndex((item) => String(item.id) === String(row.id));
          if (idx >= 0) state.availability[idx] = row;
          else state.availability.push(row);
        }
        state.selectedDate = date;
        state.year = clampYear(Number(date.slice(0, 4)));
        state.month = Number(date.slice(5, 7)) - 1;
        closeAvailabilityModal();
        render();
        toast(id ? "Ketersediaan diperbarui." : "Tanggal ditandai tidak tersedia.");
        refreshEvents(false);
      } catch (err) {
        setAvailabilityError(err.message);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    setLiveBadge("auto");
    loadHolidays().then(render);
    render();
    refreshEvents(true);
    startPolling();
    const env = (global.__JM_ENV__ && global.__JM_ENV__.env) || "";
    if (env !== "local") connectRealtime();
  }

  global.JHCalendar = {
    MIN_YEAR,
    MAX_YEAR,
    HOLIDAY_API,
    RECURRENCE_LABELS,
    RECURRENCE_SHORT,
    buildMonthMatrix,
    clampYear,
    normalizeHolidayPayload,
    normalizeTime24,
    normalizeEventRow,
    eventOccursOn,
    recurrenceDescription,
    isBirthdayCategory,
    getHolidaysForDate,
  };

  if (typeof document !== "undefined") {
    const start = () => initAgendaCalendar();
    // The session object in localStorage can exist before jh.html validates it
    // and adds the profile role. Only initialize after the app is unlocked.
    document.addEventListener("DOMContentLoaded", () => {
      if (document.body && document.body.classList.contains("jh-ready")) start();
    });
    document.addEventListener("jh:unlocked", start);
    if (document.body && document.body.classList.contains("jh-ready")) start();
  }
})(typeof window !== "undefined" ? window : globalThis);
