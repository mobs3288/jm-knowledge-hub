# JETRO RPG — Roadster Chronicles

A persistent multiplayer 2.5D pixel-art social RPG inside Jetro Knowledge Hub. It reuses the existing JMKH login, Supabase project, member profiles, division data and admin roles. There is no second account system and no dedicated game server.

> **Fiction disclaimer.** JETRO RPG is a social game. Rupiah, USD, JET Coins, stocks, company positions (jabatan), reports, projects and performance figures inside the game are fictional. Nothing here is real money, a real investment, or a real employment appointment. The game never grants JMKH admin rights, Supabase access or moderation authority because a character holds a fictional title.

## Quick start (local)

```powershell
python build.py --env local
node scripts/local_server.mjs
# open http://127.0.0.1:4173/rpg.html
```

Use the local demo accounts from `scripts/local_fixtures.mjs` (`owner@local.test`, `viewer@local.test`, etc.; password `localdev123` by default). Local mode uses the JSON-backed simulation in `scripts/local_rpg.mjs`; it never contacts production Supabase.

## Production

`python build.py --env production` requires `SUPABASE_URL` and `SUPABASE_ANON_KEY`. The page uses `env-config.js` and the existing `jmhub.auth` session. Apply `migration/41_jetro_rpg.sql`, `migration/42_daily_missions.sql`, `migration/43_guilds.sql` and `migration/44_collision_editor.sql` through the normal migration workflow, in order after `40_announcements.sql`.

## Architecture

```
src/pages/rpg.html                  full-screen game shell, auth gate, HUD, panels
src/css/rpg.css                     game UI, responsive/mobile layout
src/js/rpg.js                       page shell: session, boot, handlers, polling
assets/jetro-rpg/js/rpg-api.js      env/auth/RPC + Realtime adapter
assets/jetro-rpg/js/rpg-avatar.js   layered avatar compositor (32×48 frames)
assets/jetro-rpg/js/rpg-scene.js    Phaser isometric world, movement, collision
assets/jetro-rpg/js/rpg-ui.js       character creator, HUD, panels, chat, shop
assets/jetro-rpg/js/rpg-audio.js    original music, ambience and SFX
assets/jetro-rpg/rpg-admin.js       JETRO RPG tab in the existing admin page
scripts/local_rpg.mjs               local server simulation of the SQL rules
migration/41_jetro_rpg.sql          tables, RLS, RPCs, seeds
migration/42_daily_missions.sql     extra daily missions + 3-mission daily bonus
migration/43_guilds.sql             joinable guilds, banners, roles + weekly guild war
migration/44_collision_editor.sql   persistent admin collision overrides per room
scripts/generate_rpg_assets.py      deterministic pixel-art and audio pipeline
scripts/audit_rpg_world.py          static map/collision/placement audit
```

### Data and security

- `rpg_characters` is one row per approved `profiles` member. The public avatar profile is exposed through `rpg_characters_public`, not by opening the private character row.
- Every economy mutation is a `security definer` RPC: purchase, quest reward, exchange, stock trade, career reward, admin adjustment. Clients have no insert/update/delete grants on RPG tables.
- RLS is enabled on every RPG table. Content is readable only by approved members. Inventory, quests, transactions, portfolio, DMs and reports are owner-scoped. Admin reads and writes require `is_hub_admin()`.
- Movement is **never** written to PostgreSQL. It uses Supabase Realtime Presence/Broadcast in production and `BroadcastChannel` in local mode. Production now uses **one** `rpg:world` channel; every payload carries a `room` field and clients filter by current room. Walking through a portal no longer disconnects and rejoins the WebSocket. A silent legacy `rpg:room:<room>` bridge keeps clients still on the previous per-room build visible and lets them see the new client. Movement is sent as Broadcast, while Presence is tracked at most once every 15 seconds so fast movement cannot trip Realtime presence rate limits. The HUD online pill opens a roster of everyone currently visible across rooms. The client still reconnects with exponential backoff if the socket actually drops; an admin can force a reconnect from the debug HUD.
- Realtime payloads carry only cosmetic/movement state plus ephemeral room chat/banners. Durable chat is written through RPCs and read under table RLS; DMs are RPC/polling based, not public channels.
- Chat is rate-limited server-side (default 30 messages/24h, 200 characters). DMs are recipient-checked. Moderation actions are written to `rpg_admin_audit`.

### Economy

- Main currency: fictional **Rupiah**. USD and JET Coins are secondary game currencies.
- Rupiah ↔ USD uses a live reference rate fetched from `open.er-api.com` by the client and written to the server with `rpg_sync_fx_rate` (5-minute server cooldown, 10,000–25,000 sanity clamp). Transactions always use the server-stored rate. The market panel shows the source and update time.
- The daily wheel uses `rpg_daily_prizes` (weights sum to 10,000; jackpot weight 100 = exactly 1%) and `rpg_daily_spins` (unique per character per Jakarta date). The server picks the prize and grants it; clients cannot reroll or call the reward endpoint twice.
- Stocks (`RDSR`, `JMTR`, `TRLB`, `NUSA`, `ARCD`, `KOPI`, `PIXL`, `EVNT`) are fictional. Prices move on a server-side random walk (`rpg_market_refresh` / `rpg_tick_market`); buy/sell fees are server-configured. No real market data is used.
- Career XP, levels, titles, divisions and jabatan are separate from `profiles.role`, `profiles.status` and real employment data.

## Controls

| Action | Desktop | Mobile |
|---|---|---|
| Move | WASD / arrow keys | virtual joystick or tap-to-walk |
| Run | Shift | `»` toggle |
| Interact | E or click an object | big `E` button or tap an object |
| Chat | chat dock / chat panel | chat button |
| Zoom | mouse wheel | pinch |
| Close | Esc | panel close / menu |

Tap-to-walk uses BFS pathfinding over the collision grid. The **Unstuck / Kembali ke Spawn** item in the menu teleports to the room spawn if a character is ever trapped. A short automatic unstick runs when the character is inside a blocked tile.

## Systems

- **Character creator:** skin, face, hair style/colour, starter outfit, accessories; live layered preview.
- **Avatar:** 14 animations × 4 directions × modular layers (base, face, hair, top, bottom, shoes, hat, face accessory, back). Grayscale layers are tinted at runtime; fixed-colour uniforms are not tinted.
- **Shared World (default):** all online players stay in one composed **Jetro City** map (`world`) containing Plaza, Academy, Guild, Shopping, Arcade, Legends, HQ Lobby, Executive, and Dirut districts. Gates teleport within that same map, so everyone remains in one Realtime room and can meet in any district. `rpg_stamp_room` records district visits for quests without changing the player's world room. Settings ? **Mode dunia** can switch to the old separate-room exploration mode.
- **Rooms:** Jetro Plaza (HQ), Training Academy, Guild Hall, Shopping District, Arcade, Hall of Legends, HQ Lobby, Executive Floor, Dirut Office. Executive access is rank-gated; the Dirut Office requires rank 9 (Direktur Utama). Admins keep a moderation bypass, but Directors (rank 8) cannot enter.
- **Quests:** main, side, daily, weekly, group/corporate, event, secret. Rewards are granted by the server.
- **Career:** configurable `rpg_positions` ladder (Intern → Dirut), Career XP, perks, titles, org chart, expandable/searchable directory.
- **Guilds:** joinable guilds with leader/officer/member roles, transfer leadership, kick/promote, guild activity, a logo and banner uploader, a permanent big banner on the Guild Hall pillar, and an officer-only 5-second banner placement that is broadcast to the room. Guild images are compressed on the client and stored as size-checked data URLs in `rpg_guilds` (no public storage bucket).
- **Guild War:** weekly **Toll Corridor** run, one attempt per character per week. Three phases: Signal Relay (memory sequence), Toll Dispatch (route 8 vehicles to the correct gates under time pressure), and Crisis Budget (allocate exactly 9 tokens across three posts with minimums and a 4+ requirement). Guild score uses the best 5 runs, plus a division-diversity bonus and a flawless-run bonus, so it is not a raw point total.
- **Shop/inventory:** 44 cosmetic items, rarity, levels/ranks, colour variants, item previews on the shop and buy dialog.
- **Daily login wheel:** one spin per day (Asia/Jakarta reset), server-authoritative weighted prizes, 1% jackpot (Rp 1.000.000 + 100 JET + 250 Career XP + title + gold cap). The panel auto-opens once per browser session when a spin is available; the HUD badge stays until used.
- **Daily mission board:** eight rotating daily missions, always visible at the top of the Misi panel and in the quest board. Claiming three daily missions unlocks one server-authoritative daily bonus (Rp 500 + 2 JET + 40 XP + 30 Career XP) through `rpg_daily_bonus`. The bottom-bar Misi badge shows how many missions are still open. Missions include check-in, chat, emotes, room exploration, the Academy quiz, Reflex Rush, photo spot and the daily spin. Mission progress is cooldown-limited server-side (chat 10s, emote 5s, visit 3s, interact 4s per target) so rapid spam cannot farm missions; claims and auto-approvals lock the quest row before granting.
- **World activities:** NPCs with hints/dialogue, the Academy quiz and the Arcade Reflex Rush mini-game. The Academy now draws 10 questions from the Knowledge Hub `quiz_questions` bank through `get_quiz_questions`, checks each answer with `check_quiz_answer`, shows the source reference/explanation, and requires 60% to record RPG mission progress; the built-in RPG questions are only a fallback when the bank is empty. Both mini-games feed the daily mission tracker, with RPG rewards kept inside the game.
- **Portals:** every room transition has its own compact isometric sprite. Outside destinations use open, glowing gateways (`portal_academy`, `portal_shopping`, `portal_guild`, `portal_arcade`, `portal_hq_lobby`); interior rooms use distinct exit doors or lifts (`portal_exit_academy`, `portal_exit_guild`, `portal_exit_shopping`, `portal_exit_arcade`, `portal_exit_legends`, `portal_exit_hq_lobby`, `portal_exit_executive`, `portal_exit_dirut`). Portal maps now carry an explicit `sprite` key, so the inside and outside of the same transition never reuse the same art. In shared Plaza mode, Plaza gate labels read **Buka** and open the activity in place; in room-exploration mode they read **Masuk** and change maps.
- **Settings:** audio, touch controls, reduced motion, admin debug, and an editable interaction-prompt shape (Kapsul / Kotak / Lingkaran) with a live preview. The choice is stored in the existing local RPG settings, so it survives reloads.
- **Social:** room chat, private messages, emotes, online presence, leaderboards, announcements, moderation/reporting.
- **Admin:** quick in-game admin panel plus the full JETRO RPG tab in `admin.html` (economy, rank, ban, announcements, config, divisions/positions, audit).
- **Admin debug:** owner/admin settings expose an FPS console, a collision overlay, player tile/telemetry, realtime channel state, Unstuck, respawn, reconnect, and a cache-busting **Muat Ulang** button. The overlay and FPS controls are hidden/disabled for non-admin accounts. RPG CSS/JS URLs include the build version so a deploy does not keep serving the previous realtime client. Chat and form inputs disable Phaser keyboard capture so letters such as E, R, W, A, S and D type normally instead of triggering game actions.
- **Collision editor:** admin can turn on Edit Collision, click any tile to block/unblock it, then Save. Overrides are stored per room in `rpg_collision_overrides` and applied to every client on room load. Batal reloads the saved version; Reset Room clears the room's overrides. The base map JSON is not modified. `NONBLOCKING_DECOR` in the art pipeline keeps small decorations (benches, lamps, planters, flower beds, info boards, photo spots) walkable; the fountain central basin and building walls remain solid.

## Asset pipeline and contracts

Run `python scripts/generate_rpg_assets.py` to regenerate everything. The pipeline is deterministic and uses Pillow only; it does not call AI image services. Character layers share one skeleton/frame grid, so all outfits align in every animation.

- 32×48 logical character frame; 16-column atlas; 256 frames; directions S/N/E/W.
- 64×32 isometric tiles; anchor at the base, not the image centre.
- Each object has a `renderScale`, an explicit `anchor`, and map `w/h/blocked` cells.
- Runs `python scripts/audit_rpg_world.py`: spawns/portals must be walkable, footprints must not overlap, and oversized props are flagged.
- The official Jasa Marga emblem is copied byte-for-byte from `brand/jasa-marga-emblem-original.png` to `brand/jasa-marga-emblem.png`; it is never redrawn, recoloured or approximated.
- Environmental signs are projected onto isometric faces (affine mapping), not pasted flat toward the camera. Small props use icons instead of long captions.

### Music

The background track is an **original composition supplied by the project owner** (`assets/jetro-rpg/audio/source/roadster_custom.midi`), rendered as an 8-bit instrumental: square lead, triangle bass, synthetic percussion, **no vocals and no samples**. It is not the Jasa Marga anthem. The copyrighted “Mars Jasa Marga” recording/MIDI is not included and must not be added without a licence.

## Verification

```powershell
python build.py --env local
python -m unittest discover -s tests/unit -p "test_*.py" -v
node --test tests/unit/structure.test.mjs
python scripts/audit_rpg_world.py
node tests/local-server-check.mjs
```

The local-server check covers RPG character creation, duplicate prevention, quests, daily spin (once per day), the three-mission daily bonus (once per day), guild join/leave and banner data, the weekly guild-war run, collision override admin boundaries, chat limits, live FX sync, stock trades, executive-room denial, admin boundaries and leaderboards. Browser QA should cover 360/390, 768, 1024 and 1440 px widths.

## Known limitations / production checklist

- The SQL migration was executed end-to-end against a local PostgreSQL instance with Supabase auth/profile/realtime stubs, including character creation, daily spin, quests, FX, stock trades, admin RPCs and leaderboards. It is still recommended to apply it to a staging Supabase project and verify RLS with real accounts before production.
- Production Realtime uses one public `rpg:world` channel for cosmetic presence/movement and room-filtered ephemeral broadcasts. If you later enable private Supabase channels, `alter table realtime.messages` must run as the realtime owner, not the migration role.
- `open.er-api.com` is a free reference-rate endpoint. For a production SLA, replace it with a licensed FX provider and a server-side scheduled update; the client RPC clamp/cooldown is a game safeguard, not a financial data feed.
- The game uses an original 8-bit soundtrack; do not replace it with a copyrighted recording without a written licence.
- Moderation is basic (delete message, mute/ban, reports). Add a full report queue UI if the community grows.
- Guild logo/banner images are stored in the guild row as compressed data URLs (180 KB logo / 300 KB banner limits). If uploads grow, move them to a dedicated private storage bucket with signed URLs.
- Guild War scoring is validated against server-generated tasks and one run per character per week; like all client-rendered minigames it cannot prove human input, but it rejects invalid shapes, impossible durations, duplicates and out-of-range values.
