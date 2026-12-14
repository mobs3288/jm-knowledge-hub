/* Global birthday celebration for every Jetro app.
 *
 * Shows the first time an approved member opens an app after login on their
 * birthday (or a member whose birthday is today), plays the owner-supplied
 * birthday song, and never repeats in the next app on the same login.
 * Exposes window.JetroBirthday.preview() for the Admin Hub test button.
 */
(function () {
  "use strict";

  const AUTH_KEY = "jmhub.auth";
  const REMOTE_KEY = "jmhub.remote";
  const SHOWN_KEY = "jmhub.birthday.shown";
  const CHECKED_KEY = "jmhub.birthday.checked";
  const WISHES = [
    "Semoga panjang umur, sehat selalu, dan setiap langkahmu dimudahkan.",
    "Semoga tahun ini penuh tawa, rezeki, dan petualangan seru di Jetro City.",
    "Semoga semua impianmu pelan-pelan terwujud, satu perjalanan dalam satu waktu.",
    "Semoga harimu semanis kue ulang tahun dan seterang lampu kota Jetro.",
    "Semoga dikelilingi orang-orang baik, kabar baik, dan jalan tol yang lancar.",
    "Semoga tahun baru usiamu membawa keberanian, kebahagiaan, dan banyak cerita.",
    "Semoga sehat, bahagia, dan makin bersinar di divisi maupun di Roadster.",
    "Semoga rezekinya lancar, hatinya tenang, dan petualangannya seru.",
  ];
  const STYLE_ID = "jetroBirthdayStyle";
  const OVERLAY_ID = "birthdayCelebration";
  const SONG_ID = "birthdaySong";

  let checking = false;
  let lastSignature = "";
  let pollTimer = 0;

  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { return null; }
  }

  function readAuth() {
    const auth = readJson(AUTH_KEY);
    if (!auth || !auth.access_token || !auth.uid) return null;
    if (auth.status && auth.status !== "approved") return null;
    if (auth.active === false) return null;
    return auth;
  }

  function remoteConfig() {
    const env = window.__JM_ENV__ || {};
    if (env.supabaseUrl && env.supabaseKey) {
      return { url: String(env.supabaseUrl).replace(/\/+$/, ""), key: env.supabaseKey };
    }
    const remote = readJson(REMOTE_KEY);
    if (remote?.url && remote?.key) {
      return { url: String(remote.url).replace(/\/+$/, ""), key: remote.key };
    }
    return null;
  }

  function localToday() {
    const now = new Date();
    return {
      iso: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
      month: now.getMonth() + 1,
      day: now.getDate(),
    };
  }

  function signature(auth, today) {
    return `${today}:${auth.uid}:${auth.started_at || auth.uid || "session"}`;
  }

  function randomWish() {
    return WISHES[Math.floor(Math.random() * WISHES.length)];
  }

  function isBirthdayToday(event, today) {
    const raw = String(event?.event_date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
    const [, month, day] = raw.split("-").map(Number);
    if (month !== today.month || day !== today.day) return false;
    if (String(event.recurrence || "") === "yearly") {
      const until = String(event.recurrence_until || "").slice(0, 10);
      if (until && today.iso > until) return false;
      return true;
    }
    return raw === today.iso;
  }

  function personName(event) {
    return String(event?.organizer || event?.title || "")
      .replace(/^ulang tahun\s*/i, "")
      .trim();
  }

  function ensureDom() {
    if (document.getElementById(OVERLAY_ID)) return;
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `
        .birthday-celebration{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:20px;
          background:radial-gradient(circle at 50% 35%,rgba(255,244,249,.96),rgba(255,214,232,.94) 45%,rgba(94,32,60,.72));
          backdrop-filter:blur(7px);overflow:hidden}
        .birthday-celebration[hidden]{display:none}
        .birthday-celebration-card{position:relative;width:min(520px,94vw);padding:30px 26px 24px;border:1px solid #f0c2d5;
          border-radius:20px;background:linear-gradient(180deg,#fffafd,#ffe9f3);color:#3a1a2a;text-align:center;
          box-shadow:0 30px 90px rgba(80,20,45,.35);overflow:hidden}
        .birthday-celebration-card .eyebrow{color:#b02a63;letter-spacing:1.6px;font:800 10px/1.2 ui-monospace,monospace}
        .birthday-celebration-card h2{margin:7px 0 4px;font:800 clamp(22px,5vw,30px)/1.18 system-ui,sans-serif;color:#a61b5a}
        .birthday-celebration-wish{margin:10px auto 0;max-width:390px;font:14px/1.6 system-ui,sans-serif;color:#633247}
        .birthday-celebration-note{margin:10px 0 0;font:11px/1.5 system-ui,sans-serif;color:#9c6379}
        .birthday-celebration-actions{display:flex;justify-content:center;gap:8px;margin-top:18px;flex-wrap:wrap}
        .birthday-celebration-actions button{padding:8px 14px;border:1px solid #e7a9c1;border-radius:9px;background:#fff;color:#7a2048;font:700 12px system-ui,sans-serif;cursor:pointer}
        .birthday-celebration-actions button.primary{background:#d6337a;border-color:#d6337a;color:#fff}
        .birthday-cake{position:relative;width:96px;height:54px;margin:42px auto 0;border-radius:6px 6px 10px 10px;
          background:linear-gradient(180deg,#f6a8c6,#d6337a);box-shadow:inset 0 -12px 0 rgba(255,255,255,.22)}
        .birthday-cake::before{content:"";position:absolute;left:8px;right:8px;top:-8px;height:14px;border-radius:50%;
          background:#fff0f6;border:1px solid #f0c2d5}
        .birthday-cake span{position:absolute;top:-28px;width:8px;height:22px;border-radius:3px;
          background:repeating-linear-gradient(45deg,#fff,#fff 4px,#d6337a 4px,#d6337a 8px)}
        .birthday-cake span:nth-child(1){left:26px}.birthday-cake span:nth-child(2){left:44px}.birthday-cake span:nth-child(3){left:62px}
        .birthday-cake span::before{content:"";position:absolute;left:1px;top:-7px;width:6px;height:8px;border-radius:50% 50% 40% 40%;
          background:#ffb703;box-shadow:0 0 10px #ffb703}
        .birthday-confetti{position:absolute;inset:0;pointer-events:none}
        .birthday-confetti i{position:absolute;top:-12vh;width:9px;height:18px;border-radius:2px;background:#d6337a;animation:birthday-fall 3.8s linear infinite}
        .birthday-confetti i:nth-child(1){left:8%;background:#ffb703;animation-delay:.1s}
        .birthday-confetti i:nth-child(2){left:20%;background:#2d6ba8;animation-delay:.9s}
        .birthday-confetti i:nth-child(3){left:33%;background:#d6337a;animation-delay:.4s}
        .birthday-confetti i:nth-child(4){left:47%;background:#46a06a;animation-delay:1.2s}
        .birthday-confetti i:nth-child(5){left:61%;background:#ffb703;animation-delay:.6s}
        .birthday-confetti i:nth-child(6){left:74%;background:#d6337a;animation-delay:1.5s}
        .birthday-confetti i:nth-child(7){left:86%;background:#2d6ba8;animation-delay:.2s}
        .birthday-confetti i:nth-child(8){left:94%;background:#46a06a;animation-delay:1s}
        @keyframes birthday-fall{from{transform:translateY(0) rotate(0)}to{transform:translateY(125vh) rotate(540deg)}}
        @media (prefers-reduced-motion:reduce){.birthday-confetti i{animation:none;top:8vh}}
        @media (max-width:640px){.birthday-celebration{padding:12px}.birthday-celebration-card{padding:24px 16px 18px}}
      `;
      document.head.appendChild(style);
    }
    const host = document.createElement("div");
    host.innerHTML = `
      <audio id="${SONG_ID}" preload="auto">
        <source src="assets/jetro-rpg/audio/effects/happy-birthday.m4a" type="audio/mp4">
        <source src="assets/jetro-rpg/audio/effects/birthday.wav" type="audio/wav">
      </audio>
      <div class="birthday-celebration" id="${OVERLAY_ID}" hidden role="dialog" aria-modal="true" aria-labelledby="birthdayCelebrationTitle">
        <div class="birthday-confetti" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="birthday-celebration-card">
          <div class="eyebrow">Hari spesial</div>
          <h2 id="birthdayCelebrationTitle">Selamat Ulang Tahun!</h2>
          <div class="birthday-cake" aria-hidden="true"><span></span><span></span><span></span></div>
          <p class="birthday-celebration-wish" id="birthdayCelebrationWish"></p>
          <p class="birthday-celebration-note">Lagu ulang tahun tetap diputar sampai selesai meskipun kamu masuk lebih dulu.</p>
          <div class="birthday-celebration-actions">
            <button type="button" id="birthdayCelebrationPlay" hidden>Putar lagu</button>
            <button type="button" class="primary" id="birthdayCelebrationClose">Masuk</button>
          </div>
        </div>
      </div>`;
    while (host.firstChild) document.body.appendChild(host.firstChild);
    const overlay = document.getElementById(OVERLAY_ID);
    const close = document.getElementById("birthdayCelebrationClose");
    const play = document.getElementById("birthdayCelebrationPlay");
    const audio = document.getElementById(SONG_ID);
    const note = overlay?.querySelector(".birthday-celebration-note");
    if (close) close.addEventListener("click", () => hideOverlay());
    if (play) play.addEventListener("click", () => {
      playSong(audio, play, note);
    });
    if (audio) {
      audio.addEventListener("ended", () => finishOverlay());
      audio.addEventListener("error", () => {
        if (play) play.hidden = true;
        if (note) note.textContent = "Lagu tidak dapat diputar, tetapi doa ulang tahunnya tetap untukmu.";
      });
    }
  }

  function playSong(audio, play, note) {
    if (!audio) return;
    audio.currentTime = 0;
    audio.volume = 0.75;
    audio.play().then(() => {
      if (play) play.hidden = true;
      if (note) note.textContent = "Lagu ulang tahun tetap diputar sampai selesai meskipun kamu masuk lebih dulu.";
    }).catch(() => {
      if (play) play.hidden = false;
      if (note) note.textContent = "Tekan tombol untuk memutar lagu ulang tahun.";
    });
  }

  function hideOverlay() {
    const overlay = document.getElementById(OVERLAY_ID);
    if (overlay) overlay.hidden = true;
    document.body.classList.remove("birthday-celebration-open");
  }

  function finishOverlay() {
    hideOverlay();
    const audio = document.getElementById(SONG_ID);
    if (audio) { try { audio.pause(); } catch (e) {} }
  }

  function showCelebration(events, noteText) {
    ensureDom();
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    const names = events.map(personName).filter(Boolean);
    const title = document.getElementById("birthdayCelebrationTitle");
    const wish = document.getElementById("birthdayCelebrationWish");
    const note = overlay.querySelector(".birthday-celebration-note");
    const play = document.getElementById("birthdayCelebrationPlay");
    const audio = document.getElementById(SONG_ID);
    if (title) {
      title.textContent = names.length
        ? `Selamat Ulang Tahun, ${names.join(" & ")}!`
        : "Selamat Ulang Tahun!";
    }
    if (wish) wish.textContent = randomWish();
    if (note) note.textContent = noteText || "Lagu ulang tahun tetap diputar sampai selesai meskipun kamu masuk lebih dulu.";
    if (play) play.hidden = true;
    overlay.hidden = false;
    document.body.classList.add("birthday-celebration-open");
    if (audio) playSong(audio, play, note);
  }

  async function checkBirthday(force) {
    if (force) {
      showCelebration([{ title: "Ulang tahun Roadster Test", organizer: "Roadster Test" }],
        "Mode tes Admin Hub. Lagu dan doa ulang tahun berjalan normal.");
      return true;
    }
    if (checking) return false;
    const auth = readAuth();
    if (!auth) return false;
    const cfg = remoteConfig();
    if (!cfg) return false;
    const today = localToday();
    const sig = signature(auth, today.iso);
    if (lastSignature === sig) return false;
    if (localStorage.getItem(`${SHOWN_KEY}.${today.iso}`) === sig) return false;
    if (localStorage.getItem(`${CHECKED_KEY}.${today.iso}`) === sig) return false;
    lastSignature = sig;
    checking = true;
    try {
      const params = new URLSearchParams({
        select: "id,title,event_date,recurrence,recurrence_until,organizer,category",
        order: "event_date.asc",
      });
      const response = await fetch(`${cfg.url}/rest/v1/agenda_events?${params}`, {
        headers: { apikey: cfg.key, Authorization: `Bearer ${auth.access_token}` },
      });
      if (!response.ok) { lastSignature = ""; return false; }
      const rows = await response.json();
      const todays = (Array.isArray(rows) ? rows : []).filter((event) => isBirthdayToday(event, today));
      if (!todays.length) {
        try { localStorage.setItem(`${CHECKED_KEY}.${today.iso}`, sig); } catch (e) {}
        return false;
      }
      try { localStorage.setItem(`${SHOWN_KEY}.${today.iso}`, sig); } catch (e) {}
      showCelebration(todays);
      return true;
    } catch (e) {
      lastSignature = "";
      return false;
    } finally {
      checking = false;
    }
  }

  function start() {
    if (pollTimer) return;
    const tick = () => { checkBirthday(false).catch(() => {}); };
    tick();
    pollTimer = window.setInterval(tick, 1800);
  }

  window.JetroBirthday = {
    check: () => checkBirthday(false),
    preview: () => checkBirthday(true),
    reset: () => {
      const today = localToday().iso;
      try {
        localStorage.removeItem(`${SHOWN_KEY}.${today}`);
        localStorage.removeItem(`${CHECKED_KEY}.${today}`);
      } catch (e) {}
      lastSignature = "";
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
