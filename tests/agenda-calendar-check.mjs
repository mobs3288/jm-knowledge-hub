// Verify Jetro Hub Agenda & Calendar module (real calendar up to 2099 + 2026/2027 SKB holidays).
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
assert.equal(cal.MAX_YEAR, 2099);

// 1. Official 2026 holidays: 17 Libur Nasional + 8 Cuti Bersama
const entries2026 = Object.entries(cal.OFFICIAL_HOLIDAYS).filter(([d]) => d.startsWith("2026-"));
const libur2026 = entries2026.flatMap(([, list]) => list).filter((h) => h.type === "libur");
const cuti2026 = entries2026.flatMap(([, list]) => list).filter((h) => h.type === "cuti");
assert.equal(libur2026.length, 17, "2026 should have 17 Libur Nasional");
assert.equal(cuti2026.length, 8, "2026 should have 8 Cuti Bersama");

// 2. Official 2027 holidays: 18 Libur Nasional + 8 Cuti Bersama
const entries2027 = Object.entries(cal.OFFICIAL_HOLIDAYS).filter(([d]) => d.startsWith("2027-"));
const libur2027 = entries2027.flatMap(([, list]) => list).filter((h) => h.type === "libur");
const cuti2027 = entries2027.flatMap(([, list]) => list).filter((h) => h.type === "cuti");
assert.equal(libur2027.length, 18, "2027 should have 18 Libur Nasional");
assert.equal(cuti2027.length, 8, "2027 should have 8 Cuti Bersama");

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

// 4. Fixed national holiday projection in 2099
const aug17_2099 = cal.getHolidaysForDate("2099-08-17");
assert.equal(aug17_2099.length, 1);
assert.equal(aug17_2099[0].type, "libur");

// 5. jh.html wiring (dedicated tab for Agenda & Calendar)
const jh = fs.readFileSync(path.join(ROOT, "jh.html"), "utf8");
assert.ok(jh.includes('id="jhTabAngkatan"'), "jh.html must contain #jhTabAngkatan");
assert.ok(jh.includes('id="jhTabAgenda"'), "jh.html must contain #jhTabAgenda");
assert.ok(jh.includes('id="agendaSection"'), "jh.html must contain #agendaSection");
assert.ok(jh.includes('id="agendaDialog"'), "jh.html must contain #agendaDialog");
assert.ok(jh.includes('assets/agenda-calendar.js'), "jh.html must load assets/agenda-calendar.js");

console.log("Agenda calendar check OK: 2020-2099 real calendar, 2026 (17+8) & 2027 (18+8) official holidays verified.");
