/* JETRO RPG — Phaser 3 isometric world.
 *
 * Controls (all three work at once):
 *   PC      : WASD / arrow keys, Shift to run, E to interact, click to walk
 *   Mobile  : virtual joystick, tap anywhere to walk, big action button
 *   Both    : pinch / wheel zoom, tap an object to interact
 */
(function () {
  "use strict";
  const NS = window.JetroRPG = window.JetroRPG || {};
  const TILE_W = 64;
  const TILE_H = 32;
  const HALF_W = TILE_W / 2;
  const HALF_H = TILE_H / 2;
  const FRAME_W = 32;
  const FRAME_H = 48;
  const AVATAR_SCALE = 1.35;
  const WALK_SPEED = 3.4;
  const RUN_SPEED = 6.0;
  const MAX_PATH = 2400;
  let BOOT = null;

  const DIRS = ["S", "N", "E", "W"];
  const ANIM_FPS = { walk: 9, run: 11, dance: 8, idle: 4, sit: 2, sleep: 2, wave: 6 };

  function toWorld(tx, ty) {
    return { x: (tx - ty) * HALF_W, y: (tx + ty) * HALF_H };
  }
  function toTile(wx, wy) {
    return {
      x: (wx / HALF_W + wy / HALF_H) / 2,
      y: (wy / HALF_H - wx / HALF_W) / 2,
    };
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function hexColor(hex) {
    try { return Phaser.Display.Color.HexStringToColor(hex).color; } catch (e) { return 0xffffff; }
  }

  class WorldScene extends Phaser.Scene {
    constructor() { super({ key: "WorldScene" }); }

    init() {
      const boot = BOOT || this.game.registry.get("rpgBoot") || {};
      this.content = boot.content;
      this.manifest = boot.manifest;
      this.callbacks = boot.callbacks || {};
      this.sharedWorld = boot.sharedWorld !== false;
      this.roomId = boot.roomId || "plaza";
      this.room = null;
      this.map = null;
      this.blocked = new Set();
      this.collision = null;
      this.interactables = [];
      this.currentTarget = null;
      this.remote = new Map();
      this.player = null;
      this.playerState = {
        tx: 21, ty: 25, dir: "S", anim: "idle", moving: false,
        emoteUntil: 0, emote: "", sit: false,
      };
      this.appearance = boot.appearance || {};
      this.playerName = boot.name || "";
      this.playerMeta = boot.meta || {};
      this.playerState.id = boot.playerId || "";
      this.roomObjects = [];
      this.roomAvatars = [];
      this.guildBanner = null;
      this.guildBannerSprite = null;
      this.path = [];
      this.keys = null;
      this.joystick = { x: 0, y: 0, active: false };
      this.zoom = boot.zoom || 1.8;
      this.pinch = null;
      this.lastBroadcast = 0;
      this.lastPromptCheck = 0;
      this.lastFpsUpdate = 0;
      this.fps = 60;
      this.debugEnabled = false;
      this.debugLayer = null;
      this.lastDebugDraw = 0;
      this.collisionEdit = false;
      this.collisionAdd = new Set();
      this.collisionRemove = new Set();
      this.collisionDirty = false;
      this.pausedByVisibility = false;
    }

    preload() {
      const base = "assets/jetro-rpg/";
      const content = this.content;
      const manifest = this.manifest;
      this.load.setPath(base);
      // Ground tiles.
      const tileset = manifest.assets.find((a) => a.key === "ground");
      if (tileset) this.load.spritesheet("tiles", tileset.file, { frameWidth: TILE_W, frameHeight: TILE_H });
      // Every environment object.
      for (const asset of manifest.assets) {
        if (["environment-object", "effect"].includes(asset.category)) {
          this.load.image("asset:" + asset.key, asset.file);
        }
      }
      // Character layers.
      for (const asset of manifest.assets) {
        if (asset.category === "character-layer") {
          this.load.spritesheet("layer:" + asset.key, asset.file, {
            frameWidth: FRAME_W, frameHeight: FRAME_H,
          });
        }
      }
      // All room maps; they are tiny.
      for (const room of content.rooms) {
        this.load.json("map:" + room.id, room.map);
      }
      // A loading bar hook.
      this.load.on("progress", (value) => {
        this.callbacks.onLoadProgress?.(value);
      });
      this.load.on("loaderror", (file) => {
        console.warn("JETRO RPG asset failed:", file?.src || file);
      });
    }

    create() {
      this.cameras.main.setRoundPixels(true);
      this.cameras.main.setBackgroundColor("#0b1220");
      this.cameras.main.setZoom(this.zoom);
      this.buildInput();
      this.loadRoom(this.roomId, null, { silent: true });
      this.callbacks.onReady?.();
      this.scale.on("resize", () => this.applyViewportZoom());
      this.input.on("wheel", (pointer, objects, dx, dy) => {
        this.setZoom(this.zoom - dy * 0.0015);
      });
      this.input.on("pointerdown", (pointer) => this.onPointerDown(pointer));
      this.input.on("pointermove", (pointer) => this.onPointerMove(pointer));
      this.input.on("pointerup", (pointer) => this.onPointerUp(pointer));
      document.addEventListener("visibilitychange", () => {
        this.pausedByVisibility = document.hidden;
        if (document.hidden) this.game.loop.sleep();
        else this.game.loop.wake();
      });
      this.applyViewportZoom();
    }

    isTypingTarget() {
      const el = document.activeElement;
      if (!el) return false;
      return el.tagName === "INPUT" || el.tagName === "TEXTAREA"
        || el.tagName === "SELECT" || el.isContentEditable === true;
    }

    syncKeyboardCapture() {
      const keyboard = this.input?.keyboard;
      if (keyboard) keyboard.enabled = !this.isTypingTarget();
    }

    buildInput() {
      this.cursors = this.input.keyboard.createCursorKeys();
      // enableCapture = false: chat/form inputs must never have letters
      // swallowed by Phaser's global keyboard capture.
      this.keys = this.input.keyboard.addKeys({
        W: Phaser.Input.Keyboard.KeyCodes.W,
        A: Phaser.Input.Keyboard.KeyCodes.A,
        S: Phaser.Input.Keyboard.KeyCodes.S,
        D: Phaser.Input.Keyboard.KeyCodes.D,
        E: Phaser.Input.Keyboard.KeyCodes.E,
        SHIFT: Phaser.Input.Keyboard.KeyCodes.SHIFT,
      }, false);
      // Chat and form inputs must receive every letter, including E/R/WASD.
      this.keyboardGuard = () => this.syncKeyboardCapture();
      document.addEventListener("focusin", this.keyboardGuard, true);
      document.addEventListener("focusout", this.keyboardGuard, true);
      this.syncKeyboardCapture();
      this.input.keyboard.on("keydown-E", () => {
        if (!this.isTypingTarget()) this.callbacks.onInteractKey?.();
      });
      this.input.keyboard.on("keydown-ESC", () => this.callbacks.onEscape?.());
      this.input.keyboard.on("keydown-R", () => {
        if (!this.isTypingTarget()) this.callbacks.onRespawn?.();
      });
    }

    applyViewportZoom() {
      if (!this.cameras?.main) return;
      const width = this.scale.width;
      const base = width < 480 ? 1.1 : width < 820 ? 1.2 : width < 1200 ? 1.35 : 1.5;
      if (!this.userZoom) this.setZoom(base, false);
    }

    setZoom(value, user = true) {
      if (user) this.userZoom = true;
      this.zoom = clamp(Number(value) || 1.8, 1.1, 2.8);
      this.cameras.main.setZoom(this.zoom);
    }

    resetZoom() {
      this.userZoom = false;
      this.applyViewportZoom();
    }

    /* ---------------------------------------------------------------------
       Room building
       --------------------------------------------------------------------- */
    loadRoom(roomId, spawn, options = {}) {
      const contentRoom = this.content.rooms.find((r) => r.id === roomId);
      const map = this.cache.json.get("map:" + roomId);
      if (!contentRoom || !map) {
        console.error("Unknown room", roomId);
        return;
      }
      this.roomId = roomId;
      this.room = contentRoom;
      this.map = map;
      this.currentTarget = null;
      this.callbacks.onPrompt?.(null);
      this.clearRoom();
      this.blocked = new Set();
      this.collision = map.collision || null;
      this.collisionAdd = new Set();
      this.collisionRemove = new Set();
      this.collisionDirty = false;
      this.interactables = [];
      this.npcs = [];
      this.path = [];
      this.pendingInteract = null;

      const w = map.width;
      const h = map.height;
      const minX = -(h - 1) * HALF_W - 160;
      const maxX = (w - 1) * HALF_W + 160;
      const minY = -160;
      const maxY = (w + h - 2) * HALF_H + 220;
      this.cameras.main.setBounds(minX, minY, maxX - minX, maxY - minY);

      this.groundLayer = this.add.layer().setDepth(0);
      this.markerLayer = this.add.layer().setDepth(5);
      this.roomObjects = [];
      this.roomAvatars = [];

      // Ground tiles + collision.
      for (let ty = 0; ty < h; ty++) {
        for (let tx = 0; tx < w; tx++) {
          const tile = map.ground[ty][tx];
          const world = toWorld(tx, ty);
          if (tile && tile > 0) {
            const image = this.add.image(world.x, world.y, "tiles", tile);
            image.setOrigin(0.5, 0.5);
            this.groundLayer.add(image);
          } else {
            this.blocked.add(tx + "," + ty);
          }
        }
      }

      // Objects.
      for (const obj of map.objects || []) {
        for (const cell of obj.blocked || []) this.blocked.add(cell[0] + "," + cell[1]);
        const asset = this.manifest.assets.find((a) => a.key === obj.asset);
        if (!asset || !this.textures.exists("asset:" + asset.key)) continue;
        const gx = obj.x + (obj.w || 1) / 2;
        const gy = obj.y + (obj.h || 1) / 2;
        const world = toWorld(gx, gy);
        const image = this.add.image(world.x, world.y, "asset:" + asset.key);
        if (obj.flat) {
          image.setOrigin(0.5, 0.5);
          image.setPosition(world.x, world.y);
          if (obj.scale) image.setScale(obj.scale);
          image.setDepth(1);
        } else {
          const anchor = asset.anchor || { x: image.width / 2, y: image.height - 8 };
          image.setOrigin(anchor.x / image.width, anchor.y / image.height);
          image.setScale((asset.renderScale || 1) * (obj.scale || 1));
          // Sort by the front edge of the footprint. Using the full
          // bounding box (x + width + y + height) made long buildings draw
          // over players standing at their entrance; the front-edge line is
          // stable for both wide facades and small furniture.
          const frontY = obj.y + (obj.h || 1);
          image.setDepth(frontY * 100 + (obj.depthBias || 0));
        }
        this.roomObjects.push(image);
        if (obj.interactive) {
          this.interactables.push({
            kind: "object",
            id: obj.id,
            label: obj.interactive.action || obj.interactive.title || obj.label || "Interaksi",
            data: obj.interactive,
            obj,
            x0: obj.x,
            y0: obj.y,
            x1: obj.x + (obj.w || 1) - 0.1,
            y1: obj.y + (obj.h || 1) - 0.1,
            radius: Number(obj.interactive.radius) || clamp(1.5 + Math.max(obj.w || 1, obj.h || 1) * 0.22, 1.7, 4.2),
          });
        }
      }

      // Portals: exterior destinations and interior exits use distinct sprites.
      for (const portal of map.portals || []) {
        const spriteKey = portal.sprite || "portal_" + portal.to;
        const asset = this.manifest.assets.find((a) => a.key === spriteKey);
        const hasSprite = asset && this.textures.exists("asset:" + asset.key);
        const ground = toWorld(portal.x + 0.5, portal.y + 0.9);
        const g = this.add.graphics();
        g.fillStyle(0xf5c220, hasSprite ? 0.1 : 0.18);
        g.fillEllipse(ground.x, ground.y, hasSprite ? 44 : 54, hasSprite ? 20 : 26);
        g.lineStyle(2, 0xffe27a, hasSprite ? 0.65 : 0.9);
        g.strokeEllipse(ground.x, ground.y, hasSprite ? 44 : 54, hasSprite ? 20 : 26);
        g.lineStyle(1, 0xffffff, 0.45);
        g.strokeEllipse(ground.x, ground.y, hasSprite ? 28 : 34, hasSprite ? 13 : 16);
        this.markerLayer.add(g);
        if (!hasSprite) {
          g.lineStyle(4, 0xffe27a, 0.95);
          g.beginPath();
          g.moveTo(ground.x - 10, ground.y - 8);
          g.lineTo(ground.x, ground.y + 1);
          g.lineTo(ground.x + 10, ground.y - 8);
          g.strokePath();
          g.lineStyle(2, 0xffffff, 0.5);
          g.beginPath();
          g.moveTo(ground.x - 7, ground.y - 13);
          g.lineTo(ground.x, ground.y - 7);
          g.lineTo(ground.x + 7, ground.y - 13);
          g.strokePath();
        } else {
          const world = toWorld(portal.x + 0.5, portal.y + 0.35);
          const anchor = asset.anchor || { x: asset.width / 2, y: asset.height - 10 };
          const image = this.add.image(world.x, world.y, "asset:" + asset.key);
          image.setOrigin(anchor.x / asset.width, anchor.y / asset.height);
          image.setScale(asset.renderScale || 1);
          image.setDepth((portal.y + 0.35) * 100 + 10);
          this.roomObjects.push(image);
        }
        this.interactables.push({
          kind: "portal", id: portal.id, label: (this.sharedWorld ? "Buka - " : "Masuk - ") + (portal.label || portal.to),
          portal, x0: portal.x, y0: portal.y, x1: portal.x + 1, y1: portal.y + 1, radius: 1.35,
        });
      }

      this.spawnNpcs();
      this.renderGuildBanner();

      // Portals and the spawn must never be buried inside a collision cell.
      const makeWalkable = (x, y) => {
        this.blocked.delete(x + "," + y);
        if (this.collision && this.collision[y]) this.collision[y][x] = 0;
      };
      for (const portal of map.portals || []) {
        if (portal.noClear) continue;
        for (let yy = portal.y; yy <= portal.y + 1; yy++) {
          for (let xx = portal.x; xx <= portal.x + 1; xx++) makeWalkable(xx, yy);
        }
      }
      const start = spawn || map.spawn || { x: 1, y: 1, direction: "S" };
      makeWalkable(Math.round(start.x), Math.round(start.y));
      makeWalkable(Math.round(start.x) + 1, Math.round(start.y));
      this.spawnPlayer(start);
      this.drawDebugOverlay();
      this.applyViewportZoom();
      this.callbacks.onRoom?.({ room: contentRoom, map, spawn: start });
      if (!options.silent) {
        this.cameras.main.fadeIn(260, 11, 18, 32);
      }
    }

    clearRoom() {
      if (this.groundLayer) this.groundLayer.destroy(true);
      if (this.markerLayer) this.markerLayer.destroy(true);
      this.groundLayer = null;
      this.markerLayer = null;
      for (const obj of this.roomObjects || []) { try { obj.destroy(); } catch (e) {} }
      for (const avatar of this.roomAvatars || []) { try { avatar.destroy(true); } catch (e) {} }
      this.roomObjects = [];
      this.roomAvatars = [];
      this.npcs = [];
      this.guildBannerSprite = null;
      this.player = null;
      this.currentTarget = null;
      for (const remote of this.remote.values()) { try { remote.container?.destroy(true); } catch (e) {} }
      this.remote.clear();
    }

    /* ---------------------------------------------------------------------
       Local player
       --------------------------------------------------------------------- */
    spawnPlayer(spawn) {
      if (this.player) { this.player.destroy(true); this.player = null; }
      const tx = Number(spawn.x) || 1;
      const ty = Number(spawn.y) || 1;
      const world = toWorld(tx, ty);
      const container = this.add.container(world.x, world.y);
      container.setDepth(ty * 100 + 50);
      const shadow = this.add.ellipse(0, 2, 28, 9, 0x101820, 0.32);
      container.add(shadow);
      const layers = this.add.container(0, 0);
      container.add(layers);
      const plate = this.add.container(0, -78);
      const plateBg = this.add.graphics();
      const name = this.add.text(0, 0, this.playerName || "", {
        fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "13px", fontStyle: "700", color: "#ffffff",
      }).setOrigin(0.5, 1);
      const sub = this.add.text(0, 3, "", {
        fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "10.5px", fontStyle: "600", color: "#a9c6e8",
      }).setOrigin(0.5, 0);
      plate.add([plateBg, name, sub]);
      container.add(plate);
      this.updateNameplate({ plate, plateBg, name, sub });
      const bubble = this.add.container(0, -82);
      const bubbleBg = this.add.graphics();
      const bubbleText = this.add.text(0, 0, "", {
        fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "12px", color: "#101827",
        wordWrap: { width: 190 }, align: "center",
      }).setOrigin(0.5, 1);
      bubble.add([bubbleBg, bubbleText]);
      bubble.setVisible(false);
      container.add(bubble);
      this.roomAvatars.push(container);
      this.player = {
        container, layers, name, sub, plate, plateBg, bubble, bubbleBg, bubbleText,
        tx, ty, targetX: tx, targetY: ty, shadow,
        anim: "idle", dir: spawn.direction || "S", moving: false,
        animSince: this.time.now, emoteUntil: 0, emote: "", sit: false,
      };
      this.applyAppearance(this.appearance, this.player);
      this.player.name.setText(this.playerName || "");
      this.setPlayerMeta(this.playerMeta);
      this.playerState.tx = tx;
      this.playerState.ty = ty;
      this.playerState.dir = this.player.dir;
      this.path = [];
      this.cameras.main.startFollow(container, true, 0.12, 0.12);
      this.cameras.main.centerOn(container.x, container.y);
    }

    setPlayerName(name) {
      this.playerName = name;
      if (this.player) { this.player.name.setText(name); this.updateNameplate(this.player); }
    }

    setPlayerMeta(meta) {
      if (!this.player) return;
      const bits = [meta?.divisionName, meta?.rankTitle].filter(Boolean);
      this.player.sub.setText(bits.join(" · "));
      this.updateNameplate(this.player);
    }

    updateNameplate(target) {
      if (!target?.plateBg || !target.name) return;
      const name = target.name;
      const sub = target.sub || { width: 0, height: 0, text: "" };
      const width = Math.max(name.width, sub.width) + 18;
      const top = -name.height - 7;
      const height = name.height + (sub.text ? sub.height + 5 : 0) + 12;
      const bg = target.plateBg;
      bg.clear();
      bg.fillStyle(0x08111d, 0.78);
      bg.fillRoundedRect(-width / 2, top, width, height, 6);
      bg.lineStyle(1, 0x9dc4ee, 0.22);
      bg.strokeRoundedRect(-width / 2, top, width, height, 6);
      if (sub.text) sub.setPosition(0, 3);
    }

    appearanceLayers(appearance) {
      const content = this.content;
      const itemBySheet = (sheet) => content.items.find((i) => i.sheet === sheet);
      const palette = (list) => Object.fromEntries((list || []).map((c) => [c.id, c.hex]));
      const colors = {
        skin: palette(content.avatar.skinTones),
        hair: palette(content.avatar.hairColors),
        cloth: palette(content.avatar.clothColors),
        shoes: palette(content.avatar.shoeColors),
        hat: palette(content.avatar.hatColors),
      };
      const a = {
        skin: "warm", face: "face_classic", hair: "hair_short", hairColor: "black",
        top: "top_uniform", topColor: "navy", bottom: "bottom_jeans",
        bottomColor: "navy", shoes: "shoes_sneakers", shoesColor: "white",
        hat: "", hatColor: "blue", faceAcc: "", back: "",
        ...(appearance || {}),
      };
      const resolve = (kind, id, fallback) => {
        if (typeof id === "string" && /^#[0-9a-f]{6}$/i.test(id)) return id;
        return colors[kind][id] || colors[kind][fallback] || "#f4f4f0";
      };
      const fixed = (sheet) => {
        const item = itemBySheet(sheet);
        return item && !item.tintable;
      };
      const rows = [
        a.back ? { sheet: a.back, color: fixed(a.back) ? null : resolve("cloth", a.backColor || "black", "black") } : null,
        { sheet: "base", color: resolve("skin", a.skin, "warm") },
        { sheet: a.bottom, color: fixed(a.bottom) ? null : resolve("cloth", a.bottomColor, "navy") },
        { sheet: a.shoes, color: fixed(a.shoes) ? null : resolve("shoes", a.shoesColor, "white") },
        { sheet: a.top, color: fixed(a.top) ? null : resolve("cloth", a.topColor, "navy") },
        { sheet: a.face, color: null },
        { sheet: a.hair, color: resolve("hair", a.hairColor, "black") },
        a.hat ? { sheet: a.hat, color: fixed(a.hat) ? null : resolve("hat", a.hatColor, "blue") } : null,
        a.faceAcc ? { sheet: a.faceAcc, color: null } : null,
      ];
      return rows.filter(Boolean);
    }

    applyAppearance(appearance, target = this.player) {
      if (!target) return;
      if (target === this.player) this.appearance = appearance;
      target.layers.removeAll(true);
      target.layerSprites = [];
      for (const row of this.appearanceLayers(appearance)) {
        const key = "layer:" + row.sheet;
        if (!this.textures.exists(key)) continue;
        const sprite = this.add.sprite(0, 0, key, 0);
        sprite.setOrigin(0.5, 45 / FRAME_H);
        sprite.setScale(AVATAR_SCALE);
        if (row.color) sprite.setTint(hexColor(row.color));
        target.layers.add(sprite);
        target.layerSprites.push({ sprite, sheet: row.sheet });
      }
      target.appearanceKey = JSON.stringify(appearance || {});
      this.updateFrames(target, this.time.now);
    }

    /* ---------------------------------------------------------------------
       NPCs
       --------------------------------------------------------------------- */
    spawnNpcs() {
      for (const info of this.map.npcs || []) {
        const tx = Number(info.x);
        const ty = Number(info.y);
        if (!Number.isFinite(tx) || !Number.isFinite(ty) || !this.canStand(tx, ty)) continue;
        const world = toWorld(tx, ty);
        const container = this.add.container(world.x, world.y);
        container.setDepth(ty * 100 + 50);
        const shadow = this.add.ellipse(0, 2, 24, 7, 0x101820, 0.26);
        container.add(shadow);
        const layers = this.add.container(0, 0);
        container.add(layers);
        const plate = this.add.container(0, -78);
        const plateBg = this.add.graphics();
        const name = this.add.text(0, 0, info.name || "NPC", {
          fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "12.5px", fontStyle: "700", color: "#ffffff",
        }).setOrigin(0.5, 1);
        const sub = this.add.text(0, 3, info.role || "", {
          fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "10px", fontStyle: "600", color: "#ffd98a",
        }).setOrigin(0.5, 0);
        plate.add([plateBg, name, sub]);
        container.add(plate);
        const bubble = this.add.container(0, -82);
        const bubbleBg = this.add.graphics();
        const bubbleText = this.add.text(0, 0, "", {
          fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "12px", color: "#101827",
          wordWrap: { width: 190 }, align: "center",
        }).setOrigin(0.5, 1);
        bubble.add([bubbleBg, bubbleText]);
        bubble.setVisible(false);
        container.add(bubble);
        const npc = {
          ...info, displayName: info.name, displayRole: info.role,
          container, layers, name, sub, plate, plateBg, bubble, bubbleBg, bubbleText,
          tx, ty, targetX: tx, targetY: ty, homeX: tx, homeY: ty,
          anim: "idle", dir: info.dir || "S", animSince: this.time.now,
          layerSprites: [], path: [], nextWander: 0, nextGreet: 0,
        };
        this.applyAppearance(info.appearance || {}, npc);
        this.updateNameplate(npc);
        this.roomAvatars.push(container);
        this.npcs.push(npc);
        this.interactables.push({
          kind: "npc", id: info.id, label: "Bicara - " + (info.name || "NPC"),
          npc, data: { type: "npc" }, x0: tx, y0: ty, x1: tx + 1, y1: ty + 1, radius: 1.55,
        });
      }
    }

    setDebug(value) {
      this.debugEnabled = !!value;
      if (!this.debugEnabled && this.debugLayer) {
        this.debugLayer.destroy();
        this.debugLayer = null;
      }
      if (this.debugEnabled) this.drawDebugOverlay();
    }

    getDebugInfo() {
      if (!this.player || !this.map) return null;
      const x = this.player.tx;
      const y = this.player.ty;
      const standing = this.canStand(x, y);
      return {
        room: this.roomId,
        x: Number(x.toFixed(2)), y: Number(y.toFixed(2)),
        tileX: Math.round(x), tileY: Math.round(y),
        canStand: standing,
        collision: !!this.tileBlocked(Math.round(x), Math.round(y)),
        blockedCells: this.blocked.size,
        collisionEdit: this.collisionEdit,
        collisionAdd: this.collisionAdd.size,
        collisionRemove: this.collisionRemove.size,
        collisionDirty: this.collisionDirty,
        fps: this.fps,
      };
    }

    drawDebugOverlay() {
      if (!this.debugEnabled || !this.map) return;
      if (!this.debugLayer) {
        this.debugLayer = this.add.graphics();
        this.debugLayer.setDepth(900000);
      }
      const g = this.debugLayer;
      g.clear();
      const w = this.map.width;
      const h = this.map.height;
      const diamond = (tx, ty, fill, line, alpha = 0.3) => {
        const p = toWorld(tx, ty);
        g.fillStyle(fill, alpha);
        g.lineStyle(1, line, 0.8);
        g.beginPath();
        g.moveTo(p.x, p.y - HALF_H);
        g.lineTo(p.x + HALF_W, p.y);
        g.lineTo(p.x, p.y + HALF_H);
        g.lineTo(p.x - HALF_W, p.y);
        g.closePath();
        g.fillPath();
        g.strokePath();
      };
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const key = x + "," + y;
          if (this.collisionAdd.has(key)) diamond(x, y, 0xff4fd8, 0xffb3f0, 0.42);
          else if (this.collisionRemove.has(key)) diamond(x, y, 0x5ad8ff, 0xbdefff, 0.34);
          else if (this.baseTileBlocked(x, y)) diamond(x, y, 0xf06a6a, 0xff9a9a, 0.2);
        }
      }
      const px = Math.round(this.player.tx);
      const py = Math.round(this.player.ty);
      diamond(px, py, 0x50e090, 0xa8ffd0, 0.4);
      for (const row of this.interactables) {
        if (row.kind === "portal") continue;
        const p = toWorld((row.x0 + row.x1) / 2, (row.y0 + row.y1) / 2);
        g.lineStyle(1, 0xffe27a, 0.55);
        g.strokeEllipse(p.x, p.y, row.radius * HALF_W * 2, row.radius * HALF_H * 2);
      }
    }

    screenDirection(dx, dy) {
      // Convert tile delta to screen delta. The avatar's four directions are
      // screen cardinals, not tile axes.
      const sx = dx - dy;
      const sy = dx + dy;
      if (Math.abs(sx) >= Math.abs(sy)) return sx >= 0 ? "E" : "W";
      return sy >= 0 ? "S" : "N";
    }

    updateNpcs(time, dt) {
      if (!this.player) return;
      for (const npc of this.npcs) {
        const dx = this.player.tx - npc.tx;
        const dy = this.player.ty - npc.ty;
        const playerDist = Math.hypot(dx, dy);
        let moving = false;

        if (npc.wander && playerDist > 2.1) {
          if (!npc.path.length && time > npc.nextWander) {
            npc.nextWander = time + 3800 + Math.random() * 4200;
            const angle = Math.random() * Math.PI * 2;
            const radius = Math.max(0.8, Number(npc.wander) || 1.5);
            const gx = npc.homeX + Math.cos(angle) * radius;
            const gy = npc.homeY + Math.sin(angle) * radius * 0.7;
            npc.path = this.findPath(npc.tx, npc.ty, gx, gy);
          }
          if (npc.path.length) {
            const next = npc.path[0];
            const pdx = next.x - npc.tx;
            const pdy = next.y - npc.ty;
            const dist = Math.hypot(pdx, pdy);
            if (dist < 0.12) npc.path.shift();
            else {
              const speed = 1.35;
              const nx = npc.tx + (pdx / dist) * speed * dt;
              const ny = npc.ty + (pdy / dist) * speed * dt;
              if (this.canStand(nx, npc.ty)) npc.tx = nx;
              if (this.canStand(npc.tx, ny)) npc.ty = ny;
              npc.dir = this.screenDirection(pdx, pdy);
              moving = true;
            }
          }
        }

        // Face the player when close, otherwise keep the last direction.
        if (playerDist < 3.2 && !moving) npc.dir = this.screenDirection(dx, dy);
        if (playerDist < 2.4 && time > (npc.nextGreet || 0)) {
          npc.nextGreet = time + 26000;
          npc.anim = "wave";
          npc.animSince = time;
          npc.emoteUntil = time + 1400;
        } else if (!moving && time > (npc.emoteUntil || 0)) {
          npc.anim = "idle";
        }

        const world = toWorld(npc.tx, npc.ty);
        npc.container.setPosition(world.x, world.y);
        npc.container.setDepth(npc.ty * 100 + 50);
        this.updateFrames(npc, time);
      }
    }

    /* ---------------------------------------------------------------------
       Remote players
       --------------------------------------------------------------------- */
    setRemotePlayers(players) {
      if (!this.map) return;
      const seen = new Set();
      for (const player of players || []) {
        if (!player?.id) continue;
        seen.add(player.id);
        let remote = this.remote.get(player.id);
        if (!remote) {
          const world = toWorld(Number(player.x) || 1, Number(player.y) || 1);
          const container = this.add.container(world.x, world.y);
          const shadow = this.add.ellipse(0, 2, 26, 8, 0x101820, 0.3);
          container.add(shadow);
          const layers = this.add.container(0, 0);
          container.add(layers);
          const plate = this.add.container(0, -78);
          const plateBg = this.add.graphics();
          const name = this.add.text(0, 0, player.name || "Roadster", {
            fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "13px", fontStyle: "700", color: "#ffffff",
          }).setOrigin(0.5, 1);
          const sub = this.add.text(0, 3, "", {
            fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "10.5px", fontStyle: "600", color: "#a9c6e8",
          }).setOrigin(0.5, 0);
          plate.add([plateBg, name, sub]);
          container.add(plate);
          const bubble = this.add.container(0, -82);
          const bubbleBg = this.add.graphics();
          const bubbleText = this.add.text(0, 0, "", {
            fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "12px", color: "#101827",
            wordWrap: { width: 190 }, align: "center",
          }).setOrigin(0.5, 1);
          bubble.add([bubbleBg, bubbleText]);
          bubble.setVisible(false);
          container.add(bubble);
          this.roomAvatars.push(container);
          remote = {
            container, layers, name, sub, plate, plateBg, bubble, bubbleBg, bubbleText,
            tx: Number(player.x) || 1, ty: Number(player.y) || 1,
            targetX: Number(player.x) || 1, targetY: Number(player.y) || 1,
            dir: player.dir || "S", anim: player.anim || "idle",
            appearanceKey: "",
          };
          this.remote.set(player.id, remote);
        }
        remote.targetX = Number(player.x) || remote.targetX;
        remote.targetY = Number(player.y) || remote.targetY;
        remote.dir = player.dir || remote.dir;
        remote.anim = player.anim || "idle";
        remote.name.setText(player.name || "Roadster");
        const div = player.division_key ? player.division_key.toUpperCase() : "ROADSTER";
        remote.sub.setText(div + (player.level ? " - Lv " + player.level : ""));
        this.updateNameplate(remote);
        const key = JSON.stringify(player.appearance || {});
        if (key !== remote.appearanceKey) {
          remote.appearanceKey = key;
          this.applyAppearance(player.appearance || {}, remote);
        }
        remote.container.setDepth(remote.ty * 100 + 50);
      }
      for (const [id, remote] of this.remote) {
        if (!seen.has(id)) {
          try { remote.container.destroy(true); } catch (e) {}
          this.remote.delete(id);
        }
      }
    }

    setGuildBanner(banner) {
      this.guildBanner = banner && (banner.bannerData || banner.banner_data || banner.name)
        ? {
            guildId: banner.guildId || banner.id || "",
            name: banner.name || banner.guildName || "Guild",
            motto: banner.motto || "",
            color: banner.color || "#2d6ba8",
            bannerData: banner.bannerData || banner.banner_data || "",
            bannerName: banner.bannerName || banner.banner_name || "",
          }
        : null;
      if (this.roomId === "guild") this.renderGuildBanner();
    }

    shearGuildBanner(source) {
      // A banner hanging on a south-facing isometric wall leans down-right.
      // Shear the bitmap so its top and bottom edges follow the x-axis of the
      // iso plane instead of facing the camera.
      const out = document.createElement("canvas");
      out.width = source.width;
      out.height = source.height + Math.round(source.width * 0.5);
      const ctx = out.getContext("2d");
      ctx.setTransform(1, 0.5, 0, 1, 0, 0);
      ctx.drawImage(source, 0, 0);
      return out;
    }

    guildBannerCanvas(dataUrl, guild) {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      const color = guild?.color || "#2d6ba8";
      ctx.fillStyle = "#0a1422";
      ctx.fillRect(0, 0, 512, 256);
      const grad = ctx.createLinearGradient(0, 0, 512, 256);
      grad.addColorStop(0, color);
      grad.addColorStop(1, "#0b1524");
      ctx.fillStyle = grad;
      ctx.fillRect(8, 8, 496, 240);
      ctx.strokeStyle = "#f5c220";
      ctx.lineWidth = 6;
      ctx.strokeRect(10, 10, 492, 236);
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 46px Segoe UI, Arial, sans-serif";
      ctx.fillText((guild?.name || "GUILD").slice(0, 18), 256, 112);
      ctx.fillStyle = "#ffe37a";
      ctx.font = "700 22px Segoe UI, Arial, sans-serif";
      ctx.fillText((guild?.motto || guild?.bannerName || "ROADSTER GUILD").slice(0, 34), 256, 155);
      ctx.fillStyle = "rgba(255,255,255,.72)";
      ctx.font = "600 16px Segoe UI, Arial, sans-serif";
      ctx.fillText("JETRO GUILD BASE", 256, 210);
      if (dataUrl) {
        const img = new Image();
        img.onload = () => {
          const scale = Math.max(496 / img.width, 240 / img.height);
          const sw = img.width * scale;
          const sh = img.height * scale;
          ctx.drawImage(img, 256 - sw / 2, 128 - sh / 2, sw, sh);
          this.paintGuildBannerTexture(this.shearGuildBanner(canvas));
        };
        img.src = dataUrl;
      } else {
        this.paintGuildBannerTexture(this.shearGuildBanner(canvas));
      }
    }

    paintGuildBannerTexture(canvas) {
      if (!this.map || this.roomId !== "guild") return;
      const frameObj = (this.map.objects || []).find((o) => o.id === "guild_banner_frame");
      if (!frameObj) return;
      if (this.guildBannerSprite) {
        const old = this.guildBannerSprite;
        try { old.destroy(); } catch (e) {}
        this.roomObjects = this.roomObjects.filter((o) => o !== old);
        this.guildBannerSprite = null;
      }
      const key = "guild-banner-mount";
      if (this.textures.exists(key)) this.textures.remove(key);
      this.textures.addCanvas(key, canvas);
      const world = toWorld(frameObj.x + (frameObj.w || 1) / 2, frameObj.y + (frameObj.h || 1) / 2);
      const sprite = this.add.image(world.x, world.y - 150, key);
      sprite.setOrigin(0.5, 0.5);
      sprite.setDisplaySize(120, 120);
      sprite.setDepth((frameObj.y + (frameObj.h || 1)) * 100 + 2);
      this.guildBannerSprite = sprite;
      this.roomObjects.push(sprite);
    }

    renderGuildBanner() {
      if (this.roomId !== "guild") return;
      this.guildBannerCanvas(this.guildBanner?.bannerData || "", this.guildBanner || {});
    }

    showGuildBanner(payload = {}) {
      if (!this.player || !payload.bannerData) return;
      const duration = Math.max(1000, Math.min(5000, Number(payload.duration) || 5000));
      const tx = Number.isFinite(Number(payload.x)) ? Number(payload.x) : this.player.tx;
      const ty = Number.isFinite(Number(payload.y)) ? Number(payload.y) : this.player.ty;
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#0a1422";
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = "#f5c220";
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, 496, 240);
      const img = new Image();
      img.onload = () => {
        const scale = Math.max(496 / img.width, 240 / img.height);
        const sw = img.width * scale;
        const sh = img.height * scale;
        ctx.drawImage(img, 256 - sw / 2, 128 - sh / 2, sw, sh);
        this.finishGuildBannerPlacement(this.shearGuildBanner(canvas), payload, tx, ty, duration);
      };
      img.src = payload.bannerData;
    }

    finishGuildBannerPlacement(canvas, payload, tx, ty, duration) {
      if (!this.map) return;
      const key = "guild-banner-temp-" + Date.now();
      this.textures.addCanvas(key, canvas);
      const world = toWorld(tx, ty);
      const sprite = this.add.image(world.x, world.y - 118, key);
      sprite.setOrigin(0.5, 0.5);
      sprite.setDisplaySize(112, 112);
      sprite.setDepth((ty + 1) * 100 + 40);
      this.roomObjects.push(sprite);
      const label = this.add.text(world.x, world.y - 174, "BANNER - " + (payload.guildName || "GUILD"), {
        fontFamily: "Segoe UI, Arial, sans-serif", fontSize: "11px", fontStyle: "700",
        color: "#101827", backgroundColor: "#f5c220", padding: { x: 6, y: 2 },
      }).setOrigin(0.5, 0.5).setDepth((ty + 1) * 100 + 41);
      this.roomObjects.push(label);
      this.tweens.add({
        targets: [sprite, label], alpha: 0,
        delay: Math.max(300, duration - 900), duration: 900,
        onComplete: () => {
          try { sprite.destroy(); } catch (e) {}
          try { label.destroy(); } catch (e) {}
          if (this.textures.exists(key)) this.textures.remove(key);
        },
      });
    }

    remoteEmote(id, emote) {
      const remote = this.remote.get(id);
      if (remote) {
        remote.anim = emote === "wave" ? "wave" : emote;
        remote.emoteUntil = this.time.now + 2400;
        this.showBubbleFor(remote, emoteLabel(emote));
      }
      if (id === this.playerState.id) this.playEmote(emote);
    }

    showBubbleFor(target, text) {
      if (!target) return;
      const bubble = target.bubble;
      const bg = target.bubbleBg;
      const txt = target.bubbleText;
      txt.setText(text);
      const width = Math.max(36, Math.min(170, txt.width + 16));
      const height = txt.height + 10;
      bg.clear();
      bg.fillStyle(0xf7f4ea, 0.96);
      bg.fillRoundedRect(-width / 2, -txt.height - 12, width, height, 6);
      bg.lineStyle(2, 0x101827, 0.9);
      bg.strokeRoundedRect(-width / 2, -txt.height - 12, width, height, 6);
      bubble.setVisible(true);
      target.bubbleUntil = this.time.now + 6000;
    }

    bubbleFor(id, text) {
      if (!id || !text) return;
      if (this.player && id === this.playerState.id) this.showBubbleFor(this.player, text);
      else {
        const remote = this.remote.get(id);
        if (remote) this.showBubbleFor(remote, text);
      }
    }

    /* ---------------------------------------------------------------------
       Frames and animation
       --------------------------------------------------------------------- */
    frameFor(anim, dir, local) {
      const a = this.content.avatar;
      const d = Math.max(0, (a.directions || DIRS).indexOf(dir));
      const entry = a.animations[anim] || a.animations.idle;
      const count = entry.frames || 1;
      const localFrame = ((local % count) + count) % count;
      return d * (a.directionStride || 0) + entry.offset + localFrame;
    }

    updateFrames(target, now) {
      if (!target?.layerSprites) return;
      const anim = target.anim || "idle";
      const fps = ANIM_FPS[anim] || 6;
      const elapsed = now - (target.animSince || now);
      const local = Math.floor(elapsed / (1000 / fps));
      const frame = this.frameFor(anim, target.dir || "S", local);
      for (const row of target.layerSprites) {
        row.sprite.setFrame(frame);
      }
    }

    playEmote(emote) {
      if (!this.player) return;
      this.player.anim = ["wave", "dance", "laugh", "celebrate", "sit", "point", "sad", "sleep"].includes(emote) ? emote : "wave";
      this.player.emoteUntil = this.time.now + 2600;
      this.player.emote = emote;
      this.player.animSince = this.time.now;
      this.showBubbleFor(this.player, emoteLabel(emote));
      this.callbacks.onLocalEmote?.(emote);
    }

    /* ---------------------------------------------------------------------
       Movement and update
       --------------------------------------------------------------------- */
    baseTileBlocked(x, y) {
      if (!this.map) return true;
      if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) return true;
      if (this.collision && this.collision[y] && this.collision[y][x] === 1) return true;
      return this.blocked.has(x + "," + y);
    }

    tileBlocked(x, y) {
      if (!this.map) return true;
      if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) return true;
      const key = x + "," + y;
      if (this.collisionRemove.has(key)) return false;
      if (this.collisionAdd.has(key)) return true;
      return this.baseTileBlocked(x, y);
    }

    setCollisionOverrides(data) {
      this.collisionAdd = new Set((data?.add || []).map((p) => p[0] + "," + p[1]));
      this.collisionRemove = new Set((data?.remove || []).map((p) => p[0] + "," + p[1]));
      this.collisionDirty = false;
      this.drawDebugOverlay();
    }

    getCollisionOverrides() {
      const parse = (set) => [...set].map((key) => key.split(",").map(Number));
      return { add: parse(this.collisionAdd), remove: parse(this.collisionRemove), dirty: this.collisionDirty };
    }

    markCollisionSaved() { this.collisionDirty = false; this.drawDebugOverlay(); }

    resetCollisionOverrides() {
      this.collisionAdd = new Set();
      this.collisionRemove = new Set();
      this.collisionDirty = true;
      this.drawDebugOverlay();
    }

    setCollisionEdit(value) {
      this.collisionEdit = !!value;
      if (this.collisionEdit) this.setDebug(true);
      try { this.input.manager.canvas.style.cursor = this.collisionEdit ? "crosshair" : ""; } catch (e) {}
      this.drawDebugOverlay();
    }

    toggleCollision(tx, ty) {
      if (!this.map) return;
      const x = Math.round(tx);
      const y = Math.round(ty);
      if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) return;
      const key = x + "," + y;
      if (this.tileBlocked(x, y)) {
        this.collisionAdd.delete(key);
        this.collisionRemove.add(key);
      } else {
        this.collisionRemove.delete(key);
        this.collisionAdd.add(key);
      }
      this.collisionDirty = true;
      this.drawDebugOverlay();
    }

    canStand(tx, ty) {
      // Sample a small circle around the feet instead of a single rounded
      // tile. This lets the character slide along furniture smoothly and
      // prevents the one-tile "snap" that made movement feel clunky.
      const r = 0.28;
      const points = [
        [0, 0], [r, 0], [-r, 0], [0, r], [0, -r],
        [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7],
        [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7],
      ];
      for (const [dx, dy] of points) {
        if (this.tileBlocked(Math.round(tx + dx), Math.round(ty + dy))) return false;
      }
      return true;
    }

    nearestWalkable(tx, ty) {
      const gx = Math.round(tx);
      const gy = Math.round(ty);
      if (this.canStand(gx, gy)) return { x: gx, y: gy };
      for (let r = 1; r <= 6; r++) {
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
            if (this.canStand(gx + dx, gy + dy)) return { x: gx + dx, y: gy + dy };
          }
        }
      }
      return null;
    }

    findPath(sx, sy, gx, gy) {
      const start = { x: Math.round(sx), y: Math.round(sy) };
      const goal = this.nearestWalkable(gx, gy);
      if (!goal) return [];
      if (start.x === goal.x && start.y === goal.y) return [];
      const key = (x, y) => x + "," + y;
      const queue = [start];
      const prev = new Map([[key(start.x, start.y), null]]);
      const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
      let found = false;
      let nodes = 0;
      while (queue.length && nodes < MAX_PATH) {
        const cur = queue.shift();
        nodes++;
        if (cur.x === goal.x && cur.y === goal.y) { found = true; break; }
        for (const [dx, dy] of dirs) {
          const nx = cur.x + dx;
          const ny = cur.y + dy;
          const k = key(nx, ny);
          if (prev.has(k)) continue;
          if (!this.canStand(nx, ny)) continue;
          if (dx && dy && (!this.canStand(nx, cur.y) || !this.canStand(cur.x, ny))) continue;
          prev.set(k, cur);
          queue.push({ x: nx, y: ny });
        }
      }
      if (!found) return [];
      const path = [];
      let cur = goal;
      while (cur && !(cur.x === start.x && cur.y === start.y)) {
        path.push(cur);
        cur = prev.get(key(cur.x, cur.y));
      }
      return path.reverse();
    }

    onPointerDown(pointer) {
      this.callbacks.onUserGesture?.();
      if (this.collisionEdit && this.player) {
        const point = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const tile = toTile(point.x, point.y);
        this.toggleCollision(tile.x, tile.y);
        return;
      }
      if (pointer.pointerType === "touch" && pointer.isDown) {
        this.pinch = this.pinch || { start: null, pointers: new Set() };
      }
      if (!this.player) return;
      // Two-finger pinch starts zoom.
      const active = this.input.manager.pointers.filter((p) => p.isDown);
      if (active.length >= 2) {
        const [a, b] = active;
        this.pinch = {
          distance: Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y),
          zoom: this.zoom,
        };
        return;
      }
      if (this.pinch?.distance) return;
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const tile = toTile(world.x, world.y);
      // Clicking an interactable is an interaction, not a walk.
      const hit = this.interactableAt(tile.x, tile.y);
      if (hit) {
        if (this.distanceTo(hit, this.player.tx, this.player.ty) <= hit.radius + 0.6) {
          this.pendingInteract = null;
          this.callbacks.onInteract?.(hit);
          return;
        }
        const path = this.interactionPathTo(hit);
        if (path.length) {
          this.path = path;
          this.pendingInteract = { id: hit.id, kind: hit.kind };
          this.callbacks.onTapMove?.();
          return;
        }
      }
      this.pendingInteract = null;
      const path = this.findPath(this.player.tx, this.player.ty, tile.x, tile.y);
      if (path.length) {
        this.path = path;
        this.callbacks.onTapMove?.();
      }
    }

    interactionPathTo(hit) {
      const cx = (hit.x0 + hit.x1) / 2;
      const cy = (hit.y0 + hit.y1) / 2;
      const candidates = [
        [cx, hit.y1 + 0.9], [hit.x1 + 0.9, cy],
        [hit.x0 - 0.9, cy], [cx, hit.y0 - 0.9],
        [cx, hit.y1 + 1.8], [hit.x1 + 1.8, cy],
      ];
      let best = [];
      for (const [gx, gy] of candidates) {
        const spot = this.nearestWalkable(gx, gy);
        if (!spot) continue;
        if (this.distanceTo(hit, spot.x, spot.y) > hit.radius + 0.65) continue;
        const path = this.findPath(this.player.tx, this.player.ty, spot.x, spot.y);
        if (path.length && (!best.length || path.length < best.length)) best = path;
      }
      return best;
    }

    onPointerMove(pointer) {
      if (this.pinch?.distance) {
        const active = this.input.manager.pointers.filter((p) => p.isDown);
        if (active.length >= 2) {
          const [a, b] = active;
          const distance = Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
          const ratio = distance / Math.max(1, this.pinch.distance);
          this.setZoom(this.pinch.zoom * ratio);
        }
      }
    }

    onPointerUp() {
      this.pinch = null;
    }

    setJoystick(x, y) {
      this.joystick.x = x;
      this.joystick.y = y;
      const magnitude = Math.hypot(x, y);
      this.joystick.active = magnitude > 0.14;
      if (this.joystick.active) {
        // Rescale past the dead zone so the stick starts smoothly instead of
        // jumping to full speed.
        const scaled = Math.min(1, (magnitude - 0.14) / 0.86);
        this.joystick.x = (x / magnitude) * scaled;
        this.joystick.y = (y / magnitude) * scaled;
        this.path = [];
        this.pendingInteract = null;
      }
    }

    update(time, delta) {
      if (!this.player || !this.map) return;
      // Poll focus as well as listening to focusin/focusout: some embedded
      // browsers do not emit focus events for programmatic focus.
      this.syncKeyboardCapture();
      if (this.isTypingTarget()) {
        this.joystick.active = false;
        this.joystick.x = 0;
        this.joystick.y = 0;
        return;
      }
      const dt = Math.min(0.05, delta / 1000);
      let vx = 0;
      let vy = 0;
      let running = false;
      if (!this.pausedByVisibility) {
        const left = this.cursors.left.isDown || this.keys.A.isDown;
        const right = this.cursors.right.isDown || this.keys.D.isDown;
        const up = this.cursors.up.isDown || this.keys.W.isDown;
        const down = this.cursors.down.isDown || this.keys.S.isDown;
        if (left) vx -= 1;
        if (right) vx += 1;
        if (up) vy -= 1;
        if (down) vy += 1;
        if (this.joystick.active) {
          vx = this.joystick.x;
          vy = this.joystick.y;
        }
        running = this.keys.SHIFT.isDown || !!this.runningToggle;
        if (vx || vy) { this.path = []; this.pendingInteract = null; }
      }

      let targetVx = 0;
      let targetVy = 0;
      if (vx || vy) {
        // Input comes from the screen (WASD / joystick). Convert it into the
        // isometric tile axes so pressing right moves right on screen rather
        // than down-right along a tile axis.
        const len = Math.hypot(vx, vy) || 1;
        const ux = vx / len;
        const uy = vy / len;
        const txv = ux + uy;
        const tyv = uy - ux;
        const tlen = Math.hypot(txv, tyv) || 1;
        targetVx = (txv / tlen) * (running ? RUN_SPEED : WALK_SPEED);
        targetVy = (tyv / tlen) * (running ? RUN_SPEED : WALK_SPEED);
      } else if (this.path.length) {
        const next = this.path[0];
        const dx = next.x - this.player.tx;
        const dy = next.y - this.player.ty;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.12) {
          this.path.shift();
        } else {
          const speed = running ? RUN_SPEED : WALK_SPEED;
          targetVx = (dx / dist) * speed;
          targetVy = (dy / dist) * speed;
        }
      }

      // Frame-rate independent acceleration; responsive but not twitchy.
      const blend = 1 - Math.exp(-dt * 16);
      this.player.vx = (this.player.vx || 0) + (targetVx - (this.player.vx || 0)) * blend;
      this.player.vy = (this.player.vy || 0) + (targetVy - (this.player.vy || 0)) * blend;
      if (Math.abs(this.player.vx) + Math.abs(this.player.vy) < 0.02) {
        this.player.vx = 0;
        this.player.vy = 0;
      }

      if (!this.canStand(this.player.tx, this.player.ty)) {
        this.stuckSince = this.stuckSince || time;
        if (time - this.stuckSince > 1200) this.unstick();
      } else {
        this.stuckSince = 0;
      }

      const moving = !!(this.player.vx || this.player.vy);
      if (moving) {
        const stepDist = Math.hypot(this.player.vx, this.player.vy) * dt;
        const steps = Math.max(1, Math.ceil(stepDist / 0.16));
        const sx = (this.player.vx * dt) / steps;
        const sy = (this.player.vy * dt) / steps;
        for (let i = 0; i < steps; i++) {
          if (sx && this.canStand(this.player.tx + sx, this.player.ty)) this.player.tx += sx;
          else this.player.vx = 0;
          if (sy && this.canStand(this.player.tx, this.player.ty + sy)) this.player.ty += sy;
          else this.player.vy = 0;
        }
      }
      const world = toWorld(this.player.tx, this.player.ty);
      this.player.container.setPosition(world.x, world.y);
      this.player.container.setDepth(this.player.ty * 100 + 50);

      // Direction and animation.
      if (moving) {
        this.player.dir = this.screenDirection(this.player.vx, this.player.vy);
      }
      const emoteActive = this.player.emoteUntil && time < this.player.emoteUntil;
      const anim = emoteActive ? this.player.anim : moving ? (running ? "run" : "walk") : "idle";
      if (anim !== this.player.anim || this.player.moving !== moving) {
        this.player.anim = anim;
        this.player.moving = moving;
        this.player.animSince = time;
      }
      if (this.player.sit && !emoteActive && !moving) {
        this.player.anim = "sit";
      }
      this.updateFrames(this.player, time);

      // Hide old bubbles.
      for (const target of [this.player, ...this.remote.values()]) {
        if (target?.bubbleUntil && time > target.bubbleUntil) target.bubble.setVisible(false);
      }

      // Remote interpolation.
      for (const remote of this.remote.values()) {
        remote.tx += (remote.targetX - remote.tx) * Math.min(1, dt * 10);
        remote.ty += (remote.targetY - remote.ty) * Math.min(1, dt * 10);
        const pos = toWorld(remote.tx, remote.ty);
        remote.container.setPosition(pos.x, pos.y);
        remote.container.setDepth(remote.ty * 100 + 50);
        if (time > (remote.emoteUntil || 0)) remote.anim = remote.anim === "idle" ? "idle" : remote.anim;
        this.updateFrames(remote, time);
      }

      if (this.pendingInteract && !moving && !this.path.length) {
        const row = this.interactables.find(
          (r) => r.id === this.pendingInteract.id && r.kind === this.pendingInteract.kind
        );
        this.pendingInteract = null;
        if (row && this.distanceTo(row, this.player.tx, this.player.ty) <= row.radius + 0.65) {
          this.callbacks.onInteract?.(row);
        }
      }

      this.updateNpcs(time, dt);

      // Interaction prompt.
      if (time - this.lastPromptCheck > 140) {
        this.lastPromptCheck = time;
        const target = this.closestInteractable();
        if ((target?.id || "") !== (this.currentTarget?.id || "")) {
          this.currentTarget = target;
          this.callbacks.onPrompt?.(target ? { label: target.label, kind: target.kind, id: target.id } : null);
        }
      }

      // Broadcast at ~10 Hz.
      if (time - this.lastBroadcast > 100 && (moving || time - this.lastBroadcast > 800)) {
        this.lastBroadcast = time;
        this.playerState.tx = this.player.tx;
        this.playerState.ty = this.player.ty;
        this.playerState.dir = this.player.dir;
        this.playerState.anim = this.player.anim;
        this.playerState.moving = moving;
        this.callbacks.onState?.({
          id: this.playerState.id,
          x: Number(this.player.tx.toFixed(3)),
          y: Number(this.player.ty.toFixed(3)),
          dir: this.player.dir,
          anim: this.player.anim,
          moving,
        });
      }

      if (this.debugEnabled && time - this.lastDebugDraw > 700) {
        this.lastDebugDraw = time;
        this.drawDebugOverlay();
      }

      // FPS readout.
      if (time - this.lastFpsUpdate > 700) {
        this.lastFpsUpdate = time;
        this.fps = Math.round(this.game.loop.actualFps || 60);
        this.callbacks.onFps?.(this.fps);
      }
    }

    interactableAt(x, y) {
      let best = null;
      let bestDist = Infinity;
      for (const row of this.interactables) {
        const dist = this.distanceTo(row, x, y);
        if (dist < bestDist) { best = row; bestDist = dist; }
      }
      return bestDist <= (best?.radius || 0) + 0.9 ? best : null;
    }

    distanceTo(row, x, y) {
      const cx = clamp(x, row.x0, row.x1);
      const cy = clamp(y, row.y0, row.y1);
      return Math.hypot(x - cx, y - cy);
    }

    closestInteractable() {
      let best = null;
      let bestDist = Infinity;
      for (const row of this.interactables) {
        const dist = this.distanceTo(row, this.player.tx, this.player.ty);
        if (dist <= row.radius && dist < bestDist) {
          best = row;
          bestDist = dist;
        }
      }
      return best;
    }

    interactCurrent() {
      if (this.currentTarget) this.callbacks.onInteract?.(this.currentTarget);
      else this.callbacks.onInteract?.(null);
    }

    unstick() {
      if (!this.player) return;
      const spot = this.nearestWalkable(this.player.tx, this.player.ty);
      if (!spot) return;
      this.player.tx = spot.x;
      this.player.ty = spot.y;
      this.player.vx = 0;
      this.player.vy = 0;
      this.path = [];
      this.stuckSince = 0;
      const world = toWorld(spot.x, spot.y);
      this.player.container.setPosition(world.x, world.y);
      this.callbacks.onUnstuck?.("Kamu dipindahkan ke jalan terdekat.");
    }

    respawn() {
      if (!this.map?.spawn) return;
      const s = this.map.spawn;
      this.teleport(s.x, s.y, s.direction || "S");
      this.stuckSince = 0;
      this.callbacks.onUnstuck?.("Kembali ke titik spawn ruangan.");
    }

    getState() {
      return {
        x: Number(this.player?.tx.toFixed(3)),
        y: Number(this.player?.ty.toFixed(3)),
        dir: this.player?.dir,
        anim: this.player?.anim,
      };
    }

    teleport(tx, ty, dir) {
      if (!this.player) return;
      this.player.tx = tx;
      this.player.ty = ty;
      this.player.vx = 0;
      this.player.vy = 0;
      this.player.dir = dir || this.player.dir;
      this.player.anim = "idle";
      this.player.animSince = this.time.now;
      this.path = [];
      this.pendingInteract = null;
      const world = toWorld(tx, ty);
      this.player.container.setPosition(world.x, world.y);
      this.cameras.main.centerOn(world.x, world.y);
    }

    setRunningToggle(value) {
      this.runningToggle = !!value;
    }

    setSit(value) {
      if (!this.player) return;
      this.player.sit = !!value;
      this.player.anim = value ? "sit" : "idle";
      this.player.animSince = this.time.now;
    }
  }

  function emoteLabel(emote) {
    return ({
      wave: "👋 Halo!", dance: "🕺 Joget!", laugh: "😄 Hahaha", celebrate: "🎉 Yeay!",
      sit: "🪑 Duduk", point: "👉 Itu!", sad: "😢 Hmm…", sleep: "💤 Zzz",
      cry: "😭", clap: "👏", interact: "✨", hq_info: "🏢", photo: "📸",
    })[emote] || emote;
  }

  NS.scene = {
    game: null,
    world: null,
    init({ content, manifest, appearance, roomId, zoom, callbacks, playerId, name, meta, sharedWorld }) {
      if (this.game) this.destroy();
      const bootPlayerId = playerId;
      const bootName = name;
      const bootMeta = meta;
      BOOT = { content, manifest, appearance, roomId: roomId || "plaza", zoom: zoom || 1.8, callbacks,
        playerId: bootPlayerId, name: bootName, meta: bootMeta, sharedWorld: sharedWorld !== false };
      const config = {
        type: Phaser.AUTO,
        parent: "rpgCanvas",
        backgroundColor: "#0b1220",
        pixelArt: true,
        antialias: false,
        roundPixels: true,
        scale: {
          mode: Phaser.Scale.RESIZE,
          autoCenter: Phaser.Scale.CENTER_BOTH,
        },
        render: {
          pixelArt: true,
          antialias: false,
          roundPixels: true,
          powerPreference: "high-performance",
        },
        input: { activePointers: 3 },
        fps: { target: 60 },
        scene: [WorldScene],
      };
      this.game = new Phaser.Game(config);
      this.world = this.game.scene.getScene("WorldScene");
      return this.game;
    },
    scene() {
      if (!this.world && this.game) this.world = this.game.scene.getScene("WorldScene");
      return this.world;
    },
    enterRoom(roomId, spawn, options) { this.scene()?.loadRoom(roomId, spawn, options); },
    setAppearance(appearance) { this.scene()?.applyAppearance(appearance); },
    setPlayerName(name) { this.scene()?.setPlayerName(name); },
    setPlayerMeta(meta) { this.scene()?.setPlayerMeta(meta); },
    setRemotePlayers(list) { this.scene()?.setRemotePlayers(list); },
    bubble(id, text) { this.scene()?.bubbleFor(id, text); },
    remoteEmote(id, emote) { this.scene()?.remoteEmote(id, emote); },
    playEmote(emote) { this.scene()?.playEmote(emote); },
    setDebug(value) { this.scene()?.setDebug(value); },
    setCollisionEdit(value) { this.scene()?.setCollisionEdit(value); },
    setCollisionOverrides(data) { this.scene()?.setCollisionOverrides(data); },
    getCollisionOverrides() { return this.scene()?.getCollisionOverrides?.() || { add: [], remove: [], dirty: false }; },
    markCollisionSaved() { this.scene()?.markCollisionSaved(); },
    resetCollisionOverrides() { this.scene()?.resetCollisionOverrides(); },
    getDebugInfo() { return this.scene()?.getDebugInfo?.() || null; },
    setGuildBanner(banner) { this.scene()?.setGuildBanner(banner); },
    showGuildBanner(payload) { this.scene()?.showGuildBanner(payload); },
    setJoystick(x, y) { this.scene()?.setJoystick(x, y); },
    setRunning(value) { this.scene()?.setRunningToggle(value); },
    setSit(value) { this.scene()?.setSit(value); },
    interact() { this.scene()?.interactCurrent(); },
    getState() { return this.scene()?.getState(); },
    teleport(tx, ty, dir) { this.scene()?.teleport(tx, ty, dir); },
    respawn() { this.scene()?.respawn(); },
    setZoom(value) { this.scene()?.setZoom(value); },
    resetZoom() { this.scene()?.resetZoom(); },
    pause() { this.game?.loop.sleep(); },
    resume() { this.game?.loop.wake(); },
    destroy() {
      if (this.world?.keyboardGuard) {
        document.removeEventListener("focusin", this.world.keyboardGuard, true);
        document.removeEventListener("focusout", this.world.keyboardGuard, true);
      }
      try { this.game?.destroy(true); } catch (e) {}
      this.game = null;
      this.world = null;
    },
    toWorld, toTile,
  };
})();
