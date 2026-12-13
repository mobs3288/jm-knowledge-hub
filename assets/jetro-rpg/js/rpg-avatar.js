/* JETRO RPG — layered pixel avatar renderer for DOM portraits and previews.
 *
 * Every clothing layer is a 32x48 frame in the same 16-column atlas, so a
 * single frame index drives all layers. Grayscale layers are multiplied by a
 * palette colour at draw time; the ink outline stays dark because it is close
 * to black.
 */
(function () {
  "use strict";
  const NS = window.JetroRPG = window.JetroRPG || {};
  const BASE = "assets/jetro-rpg/characters/atlases/";
  const FRAME_W = 32;
  const FRAME_H = 48;
  const COLS = 16;
  const cache = new Map();
  const images = new Map();
  let content = null;
  let readyPromise = null;

  const DEFAULTS = {
    skin: "warm",
    face: "face_classic",
    hair: "hair_short",
    hairColor: "black",
    top: "top_uniform",
    topColor: "navy",
    bottom: "bottom_jeans",
    bottomColor: "navy",
    shoes: "shoes_sneakers",
    shoesColor: "white",
    hat: "",
    hatColor: "blue",
    faceAcc: "",
    back: "",
    effect: "",
  };

  function paletteMap(list) {
    const out = {};
    for (const row of list || []) out[row.id] = row.hex;
    return out;
  }
  let P = {};

  function loadImage(src) {
    if (images.has(src)) return images.get(src);
    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Gagal memuat " + src));
      img.src = src;
    });
    images.set(src, promise);
    return promise;
  }

  async function load(loadedContent) {
    content = loadedContent || content;
    if (!content) throw new Error("Konten avatar belum dimuat.");
    P = {
      skin: paletteMap(content.avatar.skinTones),
      hair: paletteMap(content.avatar.hairColors),
      cloth: paletteMap(content.avatar.clothColors),
      shoes: paletteMap(content.avatar.shoeColors),
      hat: paletteMap(content.avatar.hatColors),
    };
    const sheets = new Set(["base"]);
    for (const item of content.items || []) if (item.sheet) sheets.add(item.sheet);
    readyPromise = Promise.all([...sheets].map((sheet) => loadImage(BASE + sheet + ".png")));
    await readyPromise;
    return true;
  }

  function colorOf(kind, id, fallback) {
    if (typeof id === "string" && /^#[0-9a-f]{6}$/i.test(id)) return id;
    return P[kind]?.[id] || P[kind]?.[fallback] || "#f4f4f0";
  }

  function itemBySheet(sheet) {
    return (content?.items || []).find((item) => item.sheet === sheet) || null;
  }

  function sheetFor(slot, value) {
    if (!value) return "";
    if (value.startsWith(slot + "_")) return value;
    return slot + "_" + value;
  }

  function normalizeAppearance(appearance, equipment) {
    const out = { ...DEFAULTS, ...(appearance || {}) };
    for (const eq of equipment || []) {
      const item = (content?.items || []).find((i) => i.id === eq.item_id);
      if (!item) continue;
      if (item.slot === "face") out.face = item.sheet;
      else if (item.slot === "hair") { out.hair = item.sheet; if (eq.color) out.hairColor = eq.color; }
      else if (item.slot === "top") { out.top = item.sheet; if (eq.color) out.topColor = eq.color; }
      else if (item.slot === "bottom") { out.bottom = item.sheet; if (eq.color) out.bottomColor = eq.color; }
      else if (item.slot === "shoes") { out.shoes = item.sheet; if (eq.color) out.shoesColor = eq.color; }
      else if (item.slot === "hat") { out.hat = item.sheet; if (eq.color) out.hatColor = eq.color; }
      else if (item.slot === "face_acc") out.faceAcc = item.sheet;
      else if (item.slot === "back") out.back = item.sheet;
      else if (item.slot === "effect") out.effect = item.sheet || item.id;
    }
    return out;
  }

  function frameIndex(anim, direction, local) {
    const a = content.avatar;
    const dirs = a.directions || ["S", "N", "E", "W"];
    const dir = Math.max(0, dirs.indexOf(direction));
    const entry = a.animations[anim] || a.animations.idle;
    const count = entry.frames || 1;
    const localFrame = ((local % count) + count) % count;
    return dir * (a.directionStride || 0) + entry.offset + localFrame;
  }

  function layerList(appearance) {
    const a = normalizeAppearance(appearance);
    const fixed = (sheet) => {
      const item = itemBySheet(sheet);
      return item && !item.tintable;
    };
    const topColor = colorOf("cloth", a.topColor, "navy");
    const bottomColor = colorOf("cloth", a.bottomColor, "navy");
    const shoeColor = colorOf("shoes", a.shoesColor, "white");
    return [
      a.back ? { sheet: a.back, color: colorOf("cloth", a.backColor || "black", "black") } : null,
      { sheet: "base", color: colorOf("skin", a.skin, "warm") },
      { sheet: a.bottom, color: fixed(a.bottom) ? "" : bottomColor },
      { sheet: a.shoes, color: fixed(a.shoes) ? "" : shoeColor },
      { sheet: a.top, color: fixed(a.top) ? "" : topColor },
      { sheet: a.face, color: "" },
      { sheet: a.hair, color: colorOf("hair", a.hairColor, "black") },
      a.hat ? { sheet: a.hat, color: fixed(a.hat) ? "" : colorOf("hat", a.hatColor, "blue") } : null,
      a.faceAcc ? { sheet: a.faceAcc, color: "" } : null,
    ].filter((row) => row && row.sheet);
  }

  function tintedFrame(image, sx, sy, hex) {
    const key = image.src + "|" + sx + "|" + sy + "|" + hex;
    const hit = cache.get(key);
    if (hit) return hit;
    const c = document.createElement("canvas");
    c.width = FRAME_W;
    c.height = FRAME_H;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, sx, sy, FRAME_W, FRAME_H, 0, 0, FRAME_W, FRAME_H);
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, FRAME_W, FRAME_H);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(image, sx, sy, FRAME_W, FRAME_H, 0, 0, FRAME_W, FRAME_H);
    if (cache.size > 900) cache.clear();
    cache.set(key, c);
    return c;
  }

  function draw(ctx, appearance, options = {}) {
    if (!content) return;
    const anim = options.anim || "idle";
    const dir = options.dir || "S";
    const local = options.local || 0;
    const x = options.x || 0;
    const y = options.y || 0;
    const scale = options.scale || 2;
    const index = frameIndex(anim, dir, local);
    const sx = (index % COLS) * FRAME_W;
    const sy = Math.floor(index / COLS) * FRAME_H;
    for (const layer of layerList(appearance)) {
      const promise = images.get(BASE + layer.sheet + ".png");
      if (!promise) continue;
      // Images are loaded by load(); draw only when available.
      const image = promise.value || (promise._value);
      if (!image) continue;
      const source = layer.color ? tintedFrame(image, sx, sy, layer.color) : null;
      if (source) ctx.drawImage(source, x, y, FRAME_W * scale, FRAME_H * scale);
      else ctx.drawImage(image, sx, sy, FRAME_W, FRAME_H, x, y, FRAME_W * scale, FRAME_H * scale);
    }
  }

  // Resolved images are stored on the promise once load() awaits them.
  async function hydrate() {
    if (!readyPromise) return;
    await readyPromise;
    for (const [src, promise] of images) {
      try { promise._value = await promise; } catch (e) {}
    }
  }

  async function renderPortrait(canvas, appearance, options = {}) {
    await hydrate();
    const scale = options.scale || Math.max(1, Math.floor(canvas.width / FRAME_W));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const anim = options.anim || "idle";
    const dir = options.dir || "S";
    const local = options.local || 0;
    const w = FRAME_W * scale;
    const h = FRAME_H * scale;
    const x = Math.floor((canvas.width - w) / 2);
    const y = Math.floor((canvas.height - h) / 2);
    draw(ctx, appearance, { anim, dir, local, x, y, scale });
  }

  function createSprite(appearance) {
    const canvas = document.createElement("canvas");
    canvas.width = FRAME_W;
    canvas.height = FRAME_H;
    canvas.className = "rpg-avatar-canvas";
    renderPortrait(canvas, appearance, { scale: 1 });
    return canvas;
  }

  function appearanceForCharacter(character, equipment) {
    return normalizeAppearance(character?.appearance, equipment);
  }

  function defaults() { return { ...DEFAULTS }; }

  function colorHex(kind, id) {
    return P[kind]?.[id] || "#f4f4f0";
  }

  NS.avatar = {
    FRAME_W, FRAME_H,
    load, hydrate, draw, renderPortrait, createSprite,
    normalizeAppearance, appearanceForCharacter, defaults, colorHex,
    palette: () => P,
    setContent: (c) => { content = c; },
  };
})();
