// Verify the Jetro Hub Agenda module: real calendar math through 2099,
// dynamic holiday normalization (no hardcoded yearly list), DB-backed events,
// and jh.html wiring for Realtime + the public holiday API.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);

const ctx = { window: null, globalThis: null };
ctx.window = ctx;
ctx.globalThis = ctx;
vm.runInNewContext(fs.readFileSync(path.join(ROOT, "assets", "agenda-calendar.js"), "utf8"), ctx);

const cal = ctx.JHCalendar;
assert.ok(cal, "JHCalendar should be exported");
assert.equal(cal.MIN_YEAR, 2020);
assert.equal(cal.MAX_YEAR, 2099);
assert.equal(cal.HOLIDAY_API, "https://rust.am/data/libur.json");
assert.equal(cal.normalizeTime24("930"), "09:30");
assert.equal(cal.normalizeTime24("9:30"), "09:30");
assert.equal(cal.normalizeTime24("0930"), "09:30");
assert.equal(cal.normalizeTime24("21:00"), "21:00");
assert.equal(cal.normalizeTime24("09:30:00"), "09:30");
assert.equal(cal.normalizeTime24("24:00"), "");
assert.equal(cal.normalizeTime24("09:60"), "");
assert.equal(cal.normalizeTime24(""), "");

// 1. Holiday payload normalization (the same shape returned by the public API)
const sample = {
  tahun: {
    2026: {
      jumlah: { libur_nasional: 17, cuti_bersama: 8 },
      dasar_hukum: "SKB 3 Menteri 2026",
      diperiksa: "2026-10-03",
      hari: [
        { tanggal: "2026-01-01", jenis: "libur_nasional", nama: "Tahun Baru 2026 Masehi" },
        { tanggal: "2026-02-16", jenis: "cuti_bersama", nama: "Cuti Bersama Tahun Baru Imlek" },
      ],
    },
  },
};
const norm = cal.normalizeHolidayPayload(sample);
assert.equal(norm.index["2026-01-01"][0].type, "libur");
assert.equal(norm.index["2026-01-01"][0].title, "Tahun Baru 2026 Masehi");
assert.equal(norm.index["2026-02-16"][0].type, "cuti");
assert.equal(norm.years["2026"].counts.libur_nasional, 17);
assert.equal(norm.years["2026"].legal, "SKB 3 Menteri 2026");

// 2. Event records coming from Supabase are normalized to the calendar shape
const ev = cal.normalizeEventRow({
  id: "abc",
  title: "Rapat",
  event_date: "2026-12-10",
  event_time: "09:00",
  category: "Rapat",
  location: "JMTC",
  notes: "Test",
  recurrence: "weekly",
  recurrence_until: "2027-01-10",
  availability: "unavailable",
  unavailable_reason: "Dinas luar",
  created_by: "user-1",
});
assert.deepEqual(
  { id: ev.id, date: ev.date, time: ev.time, title: ev.title },
  { id: "abc", date: "2026-12-10", time: "09:00", title: "Rapat" }
);
assert.equal(ev.recurrence, "weekly");
assert.equal(ev.recurrenceUntil, "2027-01-10");
assert.equal(ev.availability, "unavailable");
assert.equal(ev.unavailableReason, "Dinas luar");
assert.equal(ev.createdBy, "user-1");
assert.equal(ev.isBirthday, false);

const structured = cal.normalizeEventRow({
  id: "s1",
  title: "Rapat koordinasi",
  event_date: "2026-12-15",
  event_time: "09:00 - 11:30",
  start_time: "09:00:00",
  end_time: "11:30:00",
  organizer: "Divisi IT",
  status: "cancelled",
});
assert.equal(structured.startTime, "09:00");
assert.equal(structured.endTime, "11:30");
assert.equal(structured.time, "09:00 – 11:30");
assert.equal(structured.organizer, "Divisi IT");
assert.equal(structured.status, "cancelled");
const withMeetingPoint = cal.normalizeEventRow({
  id: "mp1",
  title: "Kumpul",
  event_date: "2026-12-15",
  location: "Aula JMTC",
  meeting_point: "Lobi JMTC lantai 1",
  meeting_time: "08:30:00",
});
assert.equal(withMeetingPoint.location, "Aula JMTC");
assert.equal(withMeetingPoint.meetingPoint, "Lobi JMTC lantai 1");
assert.equal(withMeetingPoint.meetingTime, "08:30");
const legacyStructured = cal.normalizeEventRow({
  id: "s2",
  title: "Legacy",
  event_date: "2026-12-16",
  event_time: "14:00 - 16:00",
});
assert.equal(legacyStructured.startTime, "14:00");
assert.equal(legacyStructured.endTime, "16:00");

const birthday = cal.normalizeEventRow({
  id: "b1",
  title: "Ulang tahun Rafi",
  event_date: "2026-05-10",
  category: "Ulang Tahun",
  recurrence: "yearly",
});
assert.equal(birthday.isBirthday, true);
assert.equal(birthday.recurrence, "yearly");
assert.equal(cal.eventOccursOn(birthday, "2026-05-10"), true, "birthday occurs on its original date");
assert.equal(cal.eventOccursOn(birthday, "2027-05-10"), true, "birthday repeats every year");
assert.equal(cal.eventOccursOn(birthday, "2027-05-11"), false);
assert.equal(cal.eventOccursOn({ ...birthday, recurrenceUntil: "2026-12-31" }, "2027-05-10"), false);

const weekly = cal.normalizeEventRow({
  id: "w1", title: "Weekly", event_date: "2026-12-10", recurrence: "weekly",
});
assert.equal(cal.eventOccursOn(weekly, "2026-12-17"), true);
assert.equal(cal.eventOccursOn(weekly, "2026-12-18"), false);
const monthly = cal.normalizeEventRow({
  id: "m1", title: "Monthly", event_date: "2027-01-31", recurrence: "monthly",
});
assert.equal(cal.eventOccursOn(monthly, "2027-02-28"), true, "monthly 31st clamps to the short month's last day");
const leap = cal.normalizeEventRow({
  id: "l1", title: "Leap", event_date: "2028-02-29", recurrence: "yearly",
});
assert.equal(cal.eventOccursOn(leap, "2029-02-28"), true, "Feb 29 birthday clamps in a non-leap year");

// 3. Real Gregorian calendar through 2099 (leap years & weekday accuracy)
const feb2028 = cal.buildMonthMatrix(2028, 1).filter((c) => c.inMonth);
assert.equal(feb2028.length, 29, "2028 is a leap year (Feb = 29 days)");
const feb2096 = cal.buildMonthMatrix(2096, 1).filter((c) => c.inMonth);
assert.equal(feb2096.length, 29, "2096 is a leap year (Feb = 29 days)");
const feb2099 = cal.buildMonthMatrix(2099, 1).filter((c) => c.inMonth);
assert.equal(feb2099.length, 28, "2099 is not a leap year (Feb = 28 days)");
const dec2099 = cal.buildMonthMatrix(2099, 11).filter((c) => c.inMonth);
assert.equal(dec2099[dec2099.length - 1].date, "2099-12-31");
assert.equal(dec2099[dec2099.length - 1].weekday, new Date(2099, 11, 31).getDay());
assert.equal(cal.clampYear(2150), 2099);

// 4. No hardcoded holiday fallback: without a loaded API payload there are none
assert.equal(cal.getHolidaysForDate("2099-08-17").length, 0);

// 5. jh.html wiring: agenda tab, DB events, Realtime and holiday API
const jh = fs.readFileSync(path.join(ROOT, "src", "pages", "jh.html"), "utf8");
const jhJs = fs.readFileSync(path.join(ROOT, "src", "js", "jh.js"), "utf8");
const jhBundle = jh + "\n" + jhJs;
assert.ok(jh.includes('id="jhTabAngkatan"'), "jh.html must contain #jhTabAngkatan");
assert.ok(jh.includes('id="jhTabAgenda"'), "jh.html must contain #jhTabAgenda");
assert.ok(jh.includes('id="agendaSection"'), "jh.html must contain #agendaSection");
assert.ok(jh.includes('id="agendaDialog"'), "jh.html must contain #agendaDialog");
assert.ok(jh.includes('id="agendaLiveBadge"'), "jh.html must contain the live badge");
assert.ok(jh.includes("assets/agenda-calendar.js"), "jh.html must load assets/agenda-calendar.js");
assert.ok(jhBundle.includes("JH_SUPABASE.authFetch"), "jh.html must expose an authenticated fetch helper");
assert.ok(jh.includes("https://rust.am"), "jh.html CSP must allow the holiday API");
assert.ok(jh.includes("wss://*.supabase.co"), "jh.html CSP must allow Supabase Realtime");
assert.ok(jh.includes('id="evRecurrence"'), "the agenda form needs a recurrence field");
assert.ok(jh.includes('id="evStart"'), "events need a structured start time");
assert.ok(jh.includes('id="evEnd"'), "events need a structured end time");
assert.ok(jh.includes('id="evStatus"'), "events need an upcoming/ongoing/completed/cancelled status");
assert.ok(jh.includes('id="evOrganizer"'), "events need an organizer field");
assert.ok(jh.includes('id="evMeetingPoint"'), "events need a separate meeting point");
assert.ok(jh.includes('id="evMeetingTime"'), "the meeting point needs its own time");
assert.ok(jh.includes("Lokasi agenda"), "the event venue must stay separate from the meeting point");
assert.ok(jh.includes("Jam titik temu"), "the meeting-point time must be labeled clearly");
assert.ok(!jh.includes('type="time"'), "native time inputs must be replaced to guarantee 24-hour dropdowns");
assert.equal((jh.match(/data-time24-base/g) || []).length, 5, "all five time fields need hour/minute dropdowns");
assert.ok((jh.match(/data-time24-hour/g) || []).length >= 5, "every time field needs a 24-hour dropdown");
assert.ok((jh.match(/data-time24-minute/g) || []).length >= 5, "every time field needs a minute dropdown");
assert.ok(jh.includes("format 24 jam"), "the form must explain the 24-hour format");
assert.ok(!jh.includes('id="evImage"'), "the rejected event photo feature must stay out of the form");
assert.ok(jh.includes('id="availabilityDialog"'), "members need a mark-unavailable dialog");
assert.ok(jh.includes('id="availabilityForm"'), "the availability dialog needs its form");
assert.ok(jh.includes('id="calAddAvailabilityBtn"'), "agenda needs a direct mark-unavailable action");
const agendaJs = fs.readFileSync(path.join(ROOT, "assets", "agenda-calendar.js"), "utf8");
assert.ok(agendaJs.includes("get_agenda_attendance"), "the agenda must load RSVP summaries from the secure RPC");
assert.ok(agendaJs.includes("get_member_availability"), "the agenda must load member availability from the secure RPC");
assert.ok(agendaJs.includes("set_agenda_attendance"), "the agenda must save RSVPs through the secure RPC");
assert.ok(agendaJs.includes("set_member_availability"), "the agenda must save availability through the secure RPC");
assert.ok(agendaJs.includes("cal-rsvp"), "event details need RSVP controls");
assert.ok(agendaJs.includes("cal-avail-list"), "the date detail needs an unavailable-member list");
assert.ok(agendaJs.includes("conflictsForEvent"), "the agenda must detect RSVP/availability conflicts");
assert.ok(agendaJs.includes("meetingPoint"), "the agenda must render the separate meeting point");
assert.ok(agendaJs.includes("meetingTime"), "the agenda must render the meeting-point time");
assert.ok(jh.includes('id="calBirthdayBtn"'), "agenda needs a quick birthday action");
assert.ok(jh.includes('id="evBirthdayPerson"'), "birthday creation needs a member picker");
assert.ok(jh.includes('id="evBirthdayPersonSearch"'), "birthday creation needs a searchable member input");
assert.ok(jh.includes('id="evBirthdayPersonWrap"'), "the birthday member picker needs its wrapper");
assert.ok(jh.includes("🎂 Ulang Tahun"), "birthday category must be available");
assert.ok(jh.includes("Agenda privat"), "agenda must explain that it is private to authenticated members");
assert.ok(jh.includes('id="calBirthdaySearch"'), "agenda needs a birthday name search");
assert.ok(jh.includes('id="calBirthdayList"'), "agenda needs a birthday result list");
assert.ok(jh.includes('id="birthdayDialog"'), "birthday results need a detail modal");
const birthdayGlobal = fs.readFileSync(path.join(ROOT, "assets", "birthday-celebration.js"), "utf8");
const adminHtml = fs.readFileSync(path.join(ROOT, "src", "pages", "admin.html"), "utf8");
const adminJs = fs.readFileSync(path.join(ROOT, "src", "js", "admin.js"), "utf8");
assert.ok(birthdayGlobal.includes("happy-birthday.m4a"), "the global celebration must use the owner-provided birthday song");
assert.ok(fs.existsSync(path.join(ROOT, "assets/jetro-rpg/audio/effects/happy-birthday.m4a")), "the birthday song file must exist");
assert.ok(birthdayGlobal.includes("window.JetroBirthday"), "the global celebration must expose a browser API");
assert.ok(birthdayGlobal.includes("preview:"), "the global celebration needs an admin preview trigger");
assert.ok(birthdayGlobal.includes("SHOWN_KEY") && birthdayGlobal.includes("started_at"), "the celebration must be shown only once per login");
assert.ok(agendaJs.includes("openBirthdayModal"), "birthday results must open the modal");
assert.ok(agendaJs.includes("randomBirthdayWish"), "birthday wishes must be random");
assert.ok(agendaJs.includes("birthdayListEl.hidden = true"), "the birthday list must stay hidden until searched");
assert.ok(adminHtml.includes('id="testBirthdayBtn"'), "Admin Hub needs an admin-only birthday test trigger");
assert.ok(adminJs.includes("JetroBirthday.preview"), "Admin Hub must call the birthday preview");
assert.ok(!jh.includes("Cari cepat"), "the Roadster quick-search section must be removed");
assert.ok(!jh.includes("roadsterLookup"), "the Roadster quick-search wiring must be removed");

// 6. Migration: shared agenda table with RLS + Realtime publication
const sql = fs.readFileSync(path.join(ROOT, "migration", "22_agenda_events.sql"), "utf8");
assert.ok(sql.includes("create table if not exists public.agenda_events"), "migration must create agenda_events");
assert.ok(sql.includes("enable row level security"), "agenda_events must use RLS");
assert.ok(sql.includes("supabase_realtime"), "agenda_events must be published to Realtime");
assert.ok(sql.includes("public.is_hub_editor()"), "legacy agenda migration must require editors");

const recurrenceSql = fs.readFileSync(path.join(ROOT, "migration", "28_agenda_recurrence.sql"), "utf8");
assert.ok(recurrenceSql.includes("recurrence"), "migration must add recurrence columns");
assert.ok(recurrenceSql.includes("availability"), "migration must add availability columns");
assert.ok(recurrenceSql.includes("unavailable_reason"), "migration must add the optional reason");
assert.ok(recurrenceSql.includes("public.can_access_hub()"), "approved members may create agenda entries");
assert.ok(recurrenceSql.includes("created_by = auth.uid()"), "members may manage their own agenda entries");
assert.ok(recurrenceSql.includes("public.is_hub_editor()"), "editors may manage every agenda entry");
assert.ok(recurrenceSql.includes("to authenticated"), "agenda remains authenticated-only");

// 7. RSVP + availability migration: secure RPCs, uniqueness and ownership
const rsvpSql = fs.readFileSync(path.join(ROOT, "migration", "32_agenda_rsvp_availability.sql"), "utf8");
assert.ok(rsvpSql.includes("create table if not exists public.event_attendance"), "migration must create event_attendance");
assert.ok(rsvpSql.includes("create table if not exists public.member_availability"), "migration must create member_availability");
assert.ok(rsvpSql.includes("event_attendance_unique unique (event_id, member_id)"), "RSVP must be unique per member and event");
assert.ok(rsvpSql.includes("on delete cascade"), "attendance must cascade when events/members are removed");
assert.ok(rsvpSql.includes("revoke all on public.event_attendance"), "attendance must not be writable through PostgREST");
assert.ok(rsvpSql.includes("revoke all on public.member_availability"), "availability must not be writable through PostgREST");
assert.ok(rsvpSql.includes("auth.uid()"), "ownership must be enforced with auth.uid()");
assert.ok(rsvpSql.includes("perform public.assert_hub_member()"), "RSVP/availability RPCs must require an approved member");
assert.ok(rsvpSql.includes("public.is_hub_editor()"), "organizer/editor attendance details must be authorized");
assert.ok(rsvpSql.includes("where ma.id = p_id"), "availability edits must be scoped to the owner");
assert.ok(rsvpSql.includes("member_id = auth.uid()"), "availability deletes must be scoped to the owner");
assert.ok(rsvpSql.includes("event_attendance"), "migration must wire RSVP storage");

const meetingSql = fs.readFileSync(path.join(ROOT, "migration", "34_agenda_meeting_point.sql"), "utf8");
assert.ok(meetingSql.includes("meeting_point"), "migration must add a separate meeting point");
assert.ok(meetingSql.includes("meeting_time"), "migration must add a separate meeting-point time");

// 8. The local simulator serves the agenda table and RPCs so local mode keeps working
const server = fs.readFileSync(path.join(ROOT, "scripts", "local_server.mjs"), "utf8");
assert.ok(server.includes('subPath === "/agenda_events"'), "local server must simulate /rest/v1/agenda_events");
assert.ok(server.includes("agendaFields"), "local server must handle recurrence/availability fields");
assert.ok(server.includes("row.created_by !== user.id"), "local server must enforce creator-or-editor writes");
assert.ok(server.includes('rpcName === "get_agenda_attendance"'), "local server must simulate RSVP summaries");
assert.ok(server.includes('rpcName === "set_agenda_attendance"'), "local server must simulate RSVP writes");
assert.ok(server.includes('rpcName === "get_member_availability"'), "local server must simulate availability reads");
assert.ok(server.includes('rpcName === "set_member_availability"'), "local server must simulate availability writes");
assert.ok(server.includes('rpcName === "delete_member_availability"'), "local server must simulate availability deletes");
assert.ok(server.includes('rpcName === "get_event_attendance_details"'), "local server must simulate organizer attendance lists");
assert.ok(server.includes("meeting_point"), "local server must store the separate meeting point");

console.log("Agenda check OK: calendar math, RSVP, availability, conflicts, separate meeting point/time, secure RPCs, dynamic holidays, and Realtime wiring verified.");
