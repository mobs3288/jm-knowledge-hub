// Unit tests for the repository layout and the generated deployment shell.
// Run with: node --test tests/unit/structure.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const DIST = path.join(ROOT, "dist");
const PAGES = ["index.html", "jh.html", "capsule.html", "runner.html", "runner-share.html", "admin.html", "whistle.html", "whistle-app.html", "rpg.html"];

function ensureDist() {
  if (fs.existsSync(path.join(DIST, "index.html"))) return;
  const env = { ...process.env, APP_ENV: "local" };
  delete env.SUPABASE_URL;
  delete env.SUPABASE_ANON_KEY;
  execFileSync("python", ["build.py", "--env", "local"], { cwd: ROOT, stdio: "ignore", env });
}

function readDist(name) {
  ensureDist();
  return fs.readFileSync(path.join(DIST, name), "utf8");
}

test("app shells and root scripts live under src/", () => {
  for (const name of ["index.html", "template.html", "jh.html", "capsule.html", "runner.html", "runner-share.html", "admin.html", "whistle.html", "whistle-app.html", "rpg.html", "app.js", "admin.js", "app.css", "admin.css", "capsule.css", "capsule.js", "rpg.css", "rpg.js"]) {
    assert.equal(fs.existsSync(path.join(ROOT, name)), false, `${name} must not be in the repository root`);
  }
  for (const name of ["index.html", "jh.html", "capsule.html", "runner.html", "runner-share.html", "admin.html", "whistle.html", "whistle-app.html", "rpg.html"]) {
    assert.ok(fs.existsSync(path.join(ROOT, "src", "pages", name)), `src/pages/${name} must exist`);
  }
  for (const name of ["app.js", "admin.js", "jh.js"]) {
    assert.ok(fs.existsSync(path.join(ROOT, "src", "js", name)), `src/js/${name} must exist`);
  }
  for (const name of ["app.css", "admin.css", "jh.css"]) {
    assert.ok(fs.existsSync(path.join(ROOT, "src", "css", name)), `src/css/${name} must exist`);
  }
});

test("every app shell with a sidebar uses the shared component", () => {
  for (const name of ["index.html", "jh.html", "capsule.html", "runner.html", "admin.html", "whistle-app.html"]) {
    const html = fs.readFileSync(path.join(ROOT, "src", "pages", name), "utf8");
    assert.ok(html.includes("@component components/sidebar.html"), `${name} must use components/sidebar.html`);
    assert.ok(html.includes("@component components/topbar.html"), `${name} must use components/topbar.html`);
  }
  const publicWall = fs.readFileSync(path.join(ROOT, "src", "pages", "whistle.html"), "utf8");
  assert.equal(publicWall.includes("components/sidebar.html"), false, "the public wall must stay standalone");
  assert.equal(publicWall.includes("components/topbar.html"), false, "the public wall must stay standalone");
});

test("shared fragments and the build engine stay present", () => {
  for (const file of ["src/components/sidebar.html", "src/components/topbar.html", "src/components/env-badge.html", "src/components/app-switcher.html", "scripts/site_build.py"]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} must exist`);
  }
  const sidebar = fs.readFileSync(path.join(ROOT, "src", "components", "sidebar.html"), "utf8");
  for (const token of ["{{asideClass}}", "{{brandName}}", "{{nav}}", "{{foot}}"]) {
    assert.ok(sidebar.includes(token), `sidebar component must render ${token}`);
  }
  const topbar = fs.readFileSync(path.join(ROOT, "src", "components", "topbar.html"), "utf8");
  for (const token of ["{{class}}", "{{menu}}", "{{main}}", "{{actions}}", "{{after}}"]) {
    assert.ok(topbar.includes(token), `topbar component must render ${token}`);
  }
});

test("dist contains every app without unexpanded build directives", () => {
  for (const name of PAGES) {
    const html = readDist(name);
    assert.ok(html.startsWith("<!DOCTYPE html>"), `${name} must be complete HTML`);
    for (const marker of ["@component", "@include", "@inline", "{{"]) {
      assert.equal(html.includes(marker), false, `${name} still contains ${marker}`);
    }
  }
});

test("built pages keep their critical ids and navigation", () => {
  const index = readDist("index.html");
  const jh = readDist("jh.html");
  const capsule = readDist("capsule.html");
  const runner = readDist("runner.html");
  const runnerShare = readDist("runner-share.html");
  const admin = readDist("admin.html");
  const whistleApp = readDist("whistle-app.html");
  const whistle = readDist("whistle.html");

  assert.ok(index.includes('id="sidebar"') && index.includes('id="nav"'));
  assert.ok(index.includes('<header class="topbar">'));
  assert.ok(index.includes('id="menuBtn"'));
  assert.ok(index.includes('id="envBadge"') && index.includes('id="appsBtn"'));
  assert.ok(index.includes('data-nav="quiz-editor"'));
  assert.ok(index.includes('id="appSearch"'));
  assert.ok(index.includes('id="appChoiceGrid"'));
  assert.ok(index.includes('data-nav="announcements"'));
  assert.ok(index.includes('assets/announcements-core.js'));
  const appRuntime = fs.readFileSync(path.join(ROOT, "src", "js", "app.js"), "utf8");
  assert.ok(appRuntime.includes("APP_CATALOG"));
  assert.ok(appRuntime.includes("runner.html"));
  assert.ok(appRuntime.includes("whistle-app.html"));
  assert.ok(appRuntime.includes("rpg.html"));

  assert.ok(jh.includes('id="jhLoginForm"'));
  assert.ok(jh.includes('<header class="topbar">'));
  assert.ok(jh.includes('class="topbar-main"'));
  assert.ok(jh.includes('class="section-tabs"'));
  assert.ok(jh.includes('id="jhTabAgenda"'));
  assert.ok(jh.includes('data-jh-tab="agenda"'));
  assert.ok(jh.includes('id="jhAnnBell"'));
  assert.ok(jh.includes('id="jhAnnDialog"'));
  assert.ok(jh.includes('assets/announcements-core.js'));
  assert.ok(jh.includes("window.JH_SUPABASE.authFetch=memberApi"));
  assert.ok(jh.includes("https://rust.am"), "hog-days API must stay allowed by CSP");
  assert.ok(jh.includes("wss://*.supabase.co"), "Realtime must stay allowed by CSP");
  assert.ok(jh.includes('href="capsule.html"'), "Jetro Hub navigation must link Time Capsule");

  assert.ok(capsule.includes('id="tcLoginForm"'));
  assert.ok(capsule.includes('id="tcCreateDialog"'));
  assert.ok(capsule.includes('id="tcDetail"'));
  assert.ok(capsule.includes('href="css/capsule.css"'));
  assert.ok(capsule.includes('src="js/capsule.js"'));
  assert.ok(capsule.includes('assets/time-capsule.js'));
  assert.ok(capsule.includes("assets/angkatan-data.js"));

  assert.ok(runner.includes('id="rnLoginForm"'));
  assert.ok(runner.includes('id="rnView"'));
  assert.ok(runner.includes('id="rnLiveBar"'));
  assert.ok(runner.includes('id="rnDialog"'));
  assert.ok(runner.includes('data-route="record"'));
  assert.ok(runner.includes("assets/runner/runner-core.js"));
  assert.ok(runner.includes("assets/runner/tracking-contract.js"));
  assert.ok(runner.includes("assets/runner/browser-provider.js"));
  assert.ok(runner.includes("assets/runner/mock-provider.js"));
  assert.ok(runner.includes("assets/runner/native-provider.js"));
  assert.ok(runner.includes("assets/runner/tracking-session.js"));
  assert.ok(runner.includes("assets/runner/runner-app.js"));
  assert.ok(runner.includes("assets/runner/runner-map.js"));
  assert.ok(runner.includes("assets/runner/runner-realtime.js"));
  assert.ok(runner.includes("assets/runner/runner-share-card.js"));
  assert.ok(runner.includes('id="rnAnnBell"'));
  assert.ok(runner.includes("assets/announcements-core.js"));
  assert.ok(fs.readFileSync(path.join(ROOT, "assets", "runner", "runner-app.js"), "utf8").includes("rnStartForm"));
  assert.equal(/window\.JetroNativeTracking\s*=/.test(runner), false, "the shell must not assign a fake native bridge");
  assert.ok(runner.includes("color-scheme: only light") || runner.includes('content="only light"'));

  assert.ok(runnerShare.includes('id="rsMap"'));
  assert.ok(runnerShare.includes('id="rsReplayToggle"'));
  assert.ok(runnerShare.includes("assets/runner/runner-data.js"));
  assert.ok(runnerShare.includes("assets/runner/runner-map.js"));
  assert.equal(runnerShare.includes("jmhub.auth"), false, "public share page must not read app auth");
  assert.equal(runnerShare.includes("components/sidebar.html"), false, "public share page is standalone");
  assert.ok(runnerShare.includes("noindex"), "tokenized share links stay unlisted");

  assert.ok(admin.includes('id="adminNav"'));
  assert.ok(admin.includes('<header class="admin-top">'));
  assert.ok(admin.includes('data-tab="whistle"'));
  assert.ok(admin.includes('data-tab="announcements"'));
  assert.ok(admin.includes('id="tab-announcements"'));
  assert.ok(admin.includes('id="annDialog"'));
  assert.ok(admin.includes('data-tab="capsule"'));
  assert.ok(admin.includes('assets/time-capsule-admin.js'));
  assert.ok(admin.includes('data-tab="rpg"'));
  assert.ok(admin.includes('id="tab-rpg"'));
  assert.ok(admin.includes('assets/jetro-rpg/rpg-admin.js'));
  assert.ok(admin.includes('href="css/admin.css"'));
  assert.ok(admin.includes('src="js/admin.js"'));

  assert.ok(whistleApp.includes('class="wa-nav"'));
  assert.ok(whistleApp.includes('<header class="wa-top">'));
  assert.ok(whistleApp.includes('data-view="campaigns"'));
  assert.ok(whistleApp.includes('id="waAnnBell"'));
  assert.ok(whistleApp.includes('id="waAnnDialog"'));
  assert.ok(whistleApp.includes("assets/announcements-core.js"));
  assert.ok(whistle.includes("assets/whistle-public.js"));
  assert.equal(whistle.includes("jmhub.auth"), false, "public wall must stay anonymous");

  const rpg = readDist("rpg.html");
  assert.ok(rpg.includes('id="rpgLoginForm"'));
  assert.ok(rpg.includes('id="rpgCanvas"'));
  assert.ok(rpg.includes('id="rpgCreator"'));
  assert.ok(rpg.includes('id="rpgActionPrompt"'));
  assert.ok(rpg.includes('id="rpgJoystick"'));
  assert.ok(rpg.includes('href="css/rpg.css?v='));
  assert.match(rpg, /href="css\/rpg\.css\?v=\d+\.\d+\.\d+"/);
  assert.ok(rpg.includes('src="js/rpg.js?v='));
  assert.match(rpg, /src="js\/rpg\.js\?v=\d+\.\d+\.\d+"/);
  assert.ok(!rpg.includes('.js?v="'), "asset version token must not be empty");
  assert.ok(rpg.includes('id="debugReloadApp"'));
  assert.ok(rpg.includes("assets/jetro-rpg/js/rpg-scene.js"));
  assert.ok(rpg.includes("assets/jetro-rpg/vendor/phaser.min.js"));
  assert.ok(rpg.includes('id="rpgAudioPop"'));
  assert.ok(rpg.includes('id="hudAudioBtn"'));
  assert.ok(rpg.includes('id="toolbarDailyBadge"'));
  assert.ok(rpg.includes('data-panel="daily"'));
  assert.equal(rpg.includes("components/sidebar.html"), false, "JETRO RPG is a full-screen game shell");

  for (const page of ["index.html", "jh.html", "capsule.html", "runner.html", "runner-share.html", "whistle.html", "whistle-app.html", "rpg.html", "admin.html"]) {
    assert.ok(readDist(page).includes("assets/birthday-celebration.js"), `${page} must load the global birthday celebration`);
  }
  assert.ok(admin.includes('id="testBirthdayBtn"'), "Admin Hub needs the birthday test button");
  const adminRuntime = fs.readFileSync(path.join(ROOT, "src", "js", "admin.js"), "utf8");
  assert.ok(adminRuntime.includes("JetroBirthday.preview"), "Admin Hub must invoke the birthday preview");
});

test("build output has deployable admin assets and env config", () => {
  ensureDist();
  for (const file of ["css/admin.css", "js/admin.js", "css/capsule.css", "js/capsule.js", "assets/time-capsule.js", "assets/time-capsule-admin.js", "env-config.js", "assets/whistle-core.js", "assets/angkatan.js", "assets/agenda-calendar.js", "assets/birthday-celebration.js", "assets/jetro-rpg/audio/effects/happy-birthday.m4a", "assets/runner/runner-core.js", "assets/runner/tracking-contract.js", "assets/runner/native-provider.js", "assets/runner/runner-map.js", "assets/runner/runner-realtime.js", "assets/runner/runner-share-card.js", "assets/announcements-core.js", "css/rpg.css", "js/rpg.js", "assets/jetro-rpg/audio/music/roadster_theme.wav", "assets/jetro-rpg/audio/source/roadster_custom.midi", "assets/jetro-rpg/js/rpg-api.js", "assets/jetro-rpg/js/rpg-avatar.js", "assets/jetro-rpg/js/rpg-scene.js", "assets/jetro-rpg/js/rpg-ui.js", "assets/jetro-rpg/js/rpg-audio.js", "assets/jetro-rpg/rpg-admin.js", "assets/jetro-rpg/content.json", "assets/jetro-rpg/manifest.json", "assets/jetro-rpg/brand/jasa-marga-emblem.png", "assets/jetro-rpg/vendor/phaser.min.js", "assets/jetro-rpg/vendor/supabase.js"]) {
    assert.ok(fs.existsSync(path.join(DIST, file)), `dist/${file} must be built`);
  }
  const envConfig = fs.readFileSync(path.join(DIST, "env-config.js"), "utf8");
  assert.ok(envConfig.includes("window.__JM_ENV__"));
  assert.match(envConfig, /"env": "(local|production)"/, "env-config must declare a known environment");
  assert.ok(envConfig.includes("supabaseUrl") && envConfig.includes("supabaseKey"));
});

test("local-only and private data folders are never deployed", () => {
  ensureDist();
  for (const rel of ["assets/angkatan", "assets/games/participants", "assets/games/participants.json", "assets/games/participants.local.json"]) {
    assert.equal(fs.existsSync(path.join(DIST, rel)), false, `dist/${rel} must not be published`);
  }
});
