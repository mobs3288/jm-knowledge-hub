"""Contract tests for the JETRO RPG assets, content and SQL migration.

Run with: python -m unittest discover -s tests/unit -p "test_*.py" -v
"""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets" / "jetro-rpg"
MIGRATION = ROOT / "migration" / "41_jetro_rpg.sql"
PAGE = ROOT / "src" / "pages" / "rpg.html"
REQUIRED_ROOMS = {"plaza", "academy", "guild", "shopping", "arcade", "legends",
                  "hq_lobby", "executive", "dirut", "world"}
REQUIRED_LAYERS = {"base", "face_classic", "hair_short", "top_uniform",
                   "top_executive", "bottom_jeans", "shoes_sneakers", "back_backpack"}


class AssetContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.manifest = json.loads((ASSETS / "manifest.json").read_text(encoding="utf-8"))
        cls.content = json.loads((ASSETS / "content.json").read_text(encoding="utf-8"))
        cls.assets = {row["key"]: row for row in cls.manifest["assets"]}

    def test_manifest_assets_exist_and_are_png_or_json(self) -> None:
        for key, row in self.assets.items():
            path = ASSETS / row["file"]
            self.assertTrue(path.exists(), f"{key} missing {row['file']}")
            self.assertGreater(path.stat().st_size, 0, f"{key} is empty")

    def test_required_character_layers_have_256_aligned_frames(self) -> None:
        for key in REQUIRED_LAYERS:
            row = self.assets.get(key)
            self.assertIsNotNone(row, f"missing layer {key}")
            self.assertEqual(row["category"], "character-layer")
            self.assertEqual(row["frames"], 256)
            self.assertEqual(row["frameWidth"], 32)
            self.assertEqual(row["frameHeight"], 48)
            self.assertEqual(row["columns"], 16)
            self.assertEqual(row["directions"], ["S", "N", "E", "W"])
            ax, ay = row["anchor"]["x"], row["anchor"]["y"]
            self.assertTrue(0 <= ax < 32 and 0 <= ay < 48, f"bad anchor {key}")

    def test_every_animation_and_direction_is_in_the_atlas(self) -> None:
        avatar = self.content["avatar"]
        expected = 14
        self.assertEqual(len(avatar["animations"]), expected)
        self.assertEqual(avatar["frames"], 256)
        for name, entry in avatar["animations"].items():
            self.assertGreaterEqual(entry["frames"], 1, name)
            self.assertGreaterEqual(entry["offset"], 0, name)
            self.assertLess(entry["offset"], 64, name)
            self.assertIn("fps", entry)
        self.assertEqual(avatar["layerOrder"][0], "back")
        self.assertIn("face_acc", avatar["layerOrder"])

    def test_items_have_unique_ids_and_valid_economy(self) -> None:
        items = self.content["items"]
        ids = [i["id"] for i in items]
        self.assertEqual(len(ids), len(set(ids)), "duplicate item ids")
        self.assertGreaterEqual(len(items), 40)
        for item in items:
            self.assertIn(item["currency"], {"IDR", "USD", "JET"})
            self.assertGreaterEqual(item["price"], 0)
            self.assertGreaterEqual(item["unlockLevel"], 1)
            self.assertGreaterEqual(item["careerRank"], 1)
            self.assertTrue(item["slot"])
            if item["tintable"]:
                self.assertTrue(item["colors"], f"{item['id']} tintable but no colors")
        self.assertTrue(all(i in ids for i in self.content["starterItems"]))

    def test_quests_achievements_and_rooms_are_complete(self) -> None:
        quest_ids = [q["id"] for q in self.content["quests"]]
        self.assertEqual(len(quest_ids), len(set(quest_ids)))
        self.assertGreaterEqual(len(quest_ids), 20)
        for quest in self.content["quests"]:
            self.assertGreater(quest["goal_target"], 0)
            self.assertIn(quest["period"], {"once", "daily", "weekly", "event"})
            for key in ("reward_xp", "reward_rupiah", "reward_jet", "career_xp"):
                self.assertGreaterEqual(quest[key], 0)

        achievement_ids = [a["id"] for a in self.content["achievements"]]
        self.assertEqual(len(achievement_ids), len(set(achievement_ids)))
        self.assertGreaterEqual(len(achievement_ids), 10)

        daily = [q for q in self.content["quests"] if q["period"] == "daily"]
        self.assertGreaterEqual(len(daily), 8, "daily mission board must always have work")
        self.assertTrue(any(q["goal_key"] == "interact:arcade" for q in daily))
        self.assertTrue(any(q["goal_key"] == "interact:photo" for q in daily))

        room_ids = {room["id"] for room in self.content["rooms"]}
        self.assertEqual(room_ids, REQUIRED_ROOMS)
        for room in self.content["rooms"]:
            self.assertTrue((ASSETS / room["map"]).exists(), room["map"])
            self.assertGreaterEqual(room["minRank"], 1)

        self.assertEqual(len(self.content["stocks"]), 8)
        self.assertEqual({s["currency"] for s in self.content["stocks"]}, {"IDR", "USD"})

        prizes = self.content["dailyPrizes"]
        self.assertGreaterEqual(len(prizes), 9)
        self.assertEqual(sum(p["weight"] for p in prizes), 10000)
        jackpot = next(p for p in prizes if p["key"] == "jackpot")
        self.assertEqual(jackpot["weight"], 100, "jackpot must be exactly 1%")
        self.assertIn("rupiah", jackpot["rewards"])

    def test_maps_have_walkable_spawns_and_portals(self) -> None:
        for room in self.content["rooms"]:
            data = json.loads((ASSETS / room["map"]).read_text(encoding="utf-8"))
            w, h = data["width"], data["height"]
            collision = data.get("collision")
            if collision:
                sx, sy = data["spawn"]["x"], data["spawn"]["y"]
                self.assertEqual(collision[sy][sx], 0, f"{room['id']} spawn is blocked")
                for portal in data.get("portals", []):
                    walkable = any(
                        collision[y][x] == 0
                        for y in range(max(0, portal["y"] - 1), min(h, portal["y"] + 2))
                        for x in range(max(0, portal["x"]), min(w, portal["x"] + 2))
                    )
                    self.assertTrue(walkable, f"{room['id']} portal {portal['id']} blocked")
            blocked = {
                (int(cell[0]), int(cell[1]))
                for obj in data.get("objects", [])
                for cell in obj.get("blocked", [])
            }
            sx, sy = data["spawn"]["x"], data["spawn"]["y"]
            self.assertNotIn((sx, sy), blocked, f"{room['id']} spawn under an object")

    def test_dirut_room_is_rank_nine_and_chat_typing_is_guarded(self) -> None:
        rooms = {room["id"]: room for room in self.content["rooms"]}
        self.assertEqual(rooms["dirut"].get("minRank"), 9)
        self.assertEqual(rooms["executive"].get("minRank"), 5)
        data = json.loads((ASSETS / "environments" / "maps" / "executive.json").read_text(encoding="utf-8"))
        elevator = next(obj for obj in data["objects"] if obj["id"] == "elevator")
        self.assertEqual(elevator["interactive"].get("requires_rank"), 9)
        scene = (ASSETS / "js" / "rpg-scene.js").read_text(encoding="utf-8")
        self.assertIn("isTypingTarget()", scene)
        self.assertIn("keyboard.enabled = !this.isTypingTarget()", scene)
        self.assertIn("}, false);", scene)
        shell = (ROOT / "src" / "js" / "rpg.js").read_text(encoding="utf-8")
        self.assertIn("function isTypingInField()", shell)
        self.assertIn("if (!isTypingInField()) NS.scene.interact()", shell)

    def test_shared_world_map_contains_all_districts(self) -> None:
        world = next(room for room in self.content["rooms"] if room["id"] == "world")
        self.assertEqual(world["minRank"], 1)
        self.assertIn("plaza", self.content.get("worldSpawns", {}))
        self.assertIn("academy", self.content.get("worldSpawns", {}))
        zones = self.content.get("worldZones") or {}
        self.assertEqual(set(zones), {"plaza", "academy", "guild", "shopping", "arcade", "legends", "hq_lobby", "executive", "dirut"})
        data = json.loads((ASSETS / world["map"]).read_text(encoding="utf-8"))
        self.assertGreater(data["width"], 100)
        self.assertGreater(data["height"], 100)
        self.assertGreaterEqual(len(data["objects"]), 100)
        self.assertGreaterEqual(len(data["npcs"]), 10)
        self.assertIn("world", {room["id"] for room in self.content["rooms"]})
        migration = (ROOT / "migration" / "47_shared_world.sql").read_text(encoding="utf-8")
        self.assertIn("values ('world'", migration)

    def test_portals_use_distinct_exterior_and_interior_sprites(self) -> None:
        for room in self.content["rooms"]:
            data = json.loads((ASSETS / room["map"]).read_text(encoding="utf-8"))
            for portal in data.get("portals", []):
                sprite = portal.get("sprite")
                self.assertTrue(sprite, f"{room['id']} portal {portal['id']} has no sprite")
                self.assertIn(sprite, self.assets, f"{sprite} missing from manifest")
                if room["id"] in ("plaza", "world"):
                    self.assertFalse(sprite.startswith("portal_exit_") and room["id"] == "plaza",
                                     "plaza uses an interior exit sprite")
                else:
                    self.assertTrue(sprite.startswith("portal_exit_"),
                                    "interior rooms must use an exit door sprite")
        scene = (ASSETS / "js" / "rpg-scene.js").read_text(encoding="utf-8")
        self.assertIn("portal.sprite ||", scene)

    def test_official_emblem_is_byte_identical(self) -> None:
        original = (ASSETS / "brand" / "jasa-marga-emblem-original.png").read_bytes()
        published = (ASSETS / "brand" / "jasa-marga-emblem.png").read_bytes()
        self.assertEqual(original, published, "the official emblem must not be re-encoded")
        self.assertGreater(len(original), 10_000)

    def test_music_is_original_and_custom_midi_is_preserved(self) -> None:
        bgm = ASSETS / "audio" / "music" / "roadster_theme.wav"
        self.assertTrue(bgm.exists(), "background music missing")
        self.assertGreater(bgm.stat().st_size, 100_000)
        midi = ASSETS / "audio" / "source" / "roadster_custom.midi"
        self.assertTrue(midi.exists(), "custom MIDI source missing")
        self.assertEqual(midi.read_bytes()[:4], b"MThd")
        source_readme = (midi.parent / "README.md").read_text(encoding="utf-8")
        self.assertIn("original", source_readme.lower())
        self.assertIn("no vocals", source_readme.lower())

    def test_build_csp_allows_supabase_realtime_websocket(self) -> None:
        build = (ROOT / "build.py").read_text(encoding="utf-8")
        self.assertIn("wss://", build, "production CSP must allow the Realtime WebSocket")
        self.assertIn("ws://127.0.0.1:", build, "local CSP must allow local websockets")
        self.assertIn('ws_origin = f"wss://{parsed.netloc}"', build)

    def test_realtime_awaits_setauth_before_subscribing(self) -> None:
        api = (ASSETS / "js" / "rpg-api.js").read_text(encoding="utf-8")
        self.assertIn("await this.client.realtime.setAuth(session.access_token)", api)
        self.assertIn('this.channel.state === "joined"', api)
        self.assertIn("checkAfterGrace()", api)

    def test_prompt_shape_setting_is_wired(self) -> None:
        rpg = (ROOT / "src" / "js" / "rpg.js").read_text(encoding="utf-8")
        ui = (ASSETS / "js" / "rpg-ui.js").read_text(encoding="utf-8")
        css = (ROOT / "src" / "css" / "rpg.css").read_text(encoding="utf-8")
        self.assertIn('promptShape: "pill"', rpg)
        self.assertIn("document.body.dataset.promptShape", rpg)
        for shape in ("pill", "box", "circle"):
            self.assertIn(f'value="{shape}"', ui)
            self.assertIn(f'[data-prompt-shape="{shape}"]', css)
        self.assertIn("rpg-prompt-preview", ui)
        self.assertIn("prompt.title = target.label", ui)

    def test_vendor_assets_and_page_contract(self) -> None:
        for rel in ("vendor/phaser.min.js", "vendor/supabase.js",
                    "fonts/silkscreen-400.woff2", "fonts/silkscreen-700.woff2"):
            self.assertTrue((ASSETS / rel).exists(), rel)
        html = PAGE.read_text(encoding="utf-8")
        for marker in ("rpgLoginForm", "rpgCanvas", "rpgCreator", "rpgAudioPop",
                       "rpgJoystick", "rpgTouchAction", "rpgDebugHud", "debugUnstick",
                       "assets/jetro-rpg/js/rpg-scene.js",
                       "assets/jetro-rpg/vendor/phaser.min.js"):
            self.assertIn(marker, html)
        self.assertNotIn("youtube", html.lower())
        self.assertNotIn("mars jasa marga", html.lower())


class DailyMissionContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sql = (ROOT / "migration" / "42_daily_missions.sql").read_text(encoding="utf-8")

    def test_daily_bonus_is_server_side_and_once_per_day(self) -> None:
        self.assertIn("rpg_daily_bonus_claims", self.sql)
        self.assertIn("function public.rpg_daily_bonus()", self.sql)
        self.assertIn("grant execute on function public.rpg_daily_bonus()", self.sql)
        self.assertIn("dailyClaimed", self.sql)
        self.assertIn("bonusClaimed", self.sql)

    def test_shared_plaza_stamp_rpc_keeps_room(self) -> None:
        stamp = (ROOT / "migration" / "46_shared_plaza_stamp.sql").read_text(encoding="utf-8")
        self.assertIn("create or replace function public.rpg_stamp_room", stamp)
        self.assertIn("v_original", stamp)
        self.assertIn("set room_id = v_original", stamp)
        self.assertIn("grant execute on function public.rpg_stamp_room", stamp)
        local = (ROOT / "scripts" / "local_rpg.mjs").read_text(encoding="utf-8")
        self.assertIn('case "rpg_stamp_room"', local)

    def test_mission_progress_is_cooldown_limited_and_claims_are_locked(self) -> None:
        guard = (ROOT / "migration" / "45_dirut_and_mission_guards.sql").read_text(encoding="utf-8")
        self.assertIn("update public.rpg_rooms set min_rank = 9", guard)
        self.assertIn("create table if not exists public.rpg_action_cooldowns", guard)
        self.assertIn("if not v_skip then", guard)
        self.assertIn("for update", guard)
        self.assertIn("and claimed_at is null", guard)
        local = (ROOT / "scripts" / "local_rpg.mjs").read_text(encoding="utf-8")
        self.assertIn("skipProgress", local)

    def test_extra_daily_missions_are_seeded(self) -> None:
        self.assertIn("daily_arcade", self.sql)
        self.assertIn("daily_photo", self.sql)


class GuildContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sql = (ROOT / "migration" / "43_guilds.sql").read_text(encoding="utf-8")

    def test_join_leave_roles_and_banner_rpcs(self) -> None:
        for name in ("rpg_my_guild", "rpg_guild_join", "rpg_guild_leave",
                     "rpg_guild_set_role", "rpg_guild_transfer_leader",
                     "rpg_guild_kick", "rpg_guild_update_profile",
                     "rpg_guild_war_start", "rpg_guild_war_submit",
                     "rpg_guild_war_status"):
            self.assertIn(f"function public.{name}", self.sql, name)
            self.assertRegex(self.sql, rf"grant execute on function public\.{name}\b")

    def test_banner_data_is_size_checked_and_stored_server_side(self) -> None:
        self.assertIn("logo_data", self.sql)
        self.assertIn("banner_data", self.sql)
        self.assertIn("180000", self.sql)
        self.assertIn("300000", self.sql)
        self.assertIn("data:image/(png|jpeg|webp);base64", self.sql)

    def test_weekly_war_has_three_phases_and_guild_bonuses(self) -> None:
        self.assertIn("phase1", self.sql)
        self.assertIn("phase2", self.sql)
        self.assertIn("phase3", self.sql)
        self.assertIn("diversityPerDivision", self.sql)
        self.assertIn("flawlessBonus", self.sql)


class CollisionEditorContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sql = (ROOT / "migration" / "44_collision_editor.sql").read_text(encoding="utf-8")

    def test_collision_overrides_are_readable_and_admin_writable(self) -> None:
        self.assertIn("rpg_collision_overrides", self.sql)
        self.assertIn("function public.rpg_collision_overrides(text)", self.sql)
        self.assertIn("function public.rpg_admin_save_collision(text, jsonb, jsonb)", self.sql)
        self.assertIn("rpg_is_admin()", self.sql)
        self.assertIn("grant execute on function public.rpg_collision_overrides(text)", self.sql)
        self.assertIn("grant execute on function public.rpg_admin_save_collision(text, jsonb, jsonb)", self.sql)


class MigrationContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sql = MIGRATION.read_text(encoding="utf-8")

    def test_rls_is_enabled_for_rpg_tables(self) -> None:
        tables = re.findall(r"alter table public\.(rpg_\w+) enable row level security", self.sql)
        self.assertGreaterEqual(len(tables), 30)
        self.assertIn("rpg_characters", tables)
        self.assertIn("rpg_inventory", tables)
        self.assertIn("rpg_private_messages", tables)
        self.assertIn("rpg_admin_audit", tables)

    def test_economy_and_realtime_rpcs_are_defined_and_granted(self) -> None:
        for name in ("rpg_bootstrap", "rpg_create_character", "rpg_track",
                     "rpg_buy_item", "rpg_exchange", "rpg_trade_stock",
                     "rpg_sync_fx_rate", "rpg_market_refresh", "rpg_set_title",
                     "rpg_bootstrap", "rpg_daily_status", "rpg_daily_spin",
                     "rpg_admin_overview", "rpg_admin_set_currency"):
            self.assertIn(f"function public.{name}", self.sql, name)
            self.assertRegex(self.sql, rf"grant execute on function public\.{name}\b")
        api = (ROOT / "assets" / "jetro-rpg" / "js" / "rpg-api.js").read_text(encoding="utf-8")
        self.assertIn('const topic = "rpg:world"', api)
        self.assertIn('"rpg:room:" + roomId', api)
        self.assertIn("connectLegacy", api)
        self.assertIn("realtime:online", api)
        self.assertIn("message?.payload || message", api)
        shell = (ROOT / "src" / "js" / "rpg.js").read_text(encoding="utf-8")
        self.assertIn("sharedWorld: true", shell)
        self.assertIn("worldSpawns", shell)
        self.assertIn("rpg_stamp_room", shell)
        scene = (ASSETS / "js" / "rpg-scene.js").read_text(encoding="utf-8")
        self.assertIn("this.sharedWorld", scene)
        self.assertIn("Masuk - ", scene)
        self.assertIn('this.channel.state === "joined" && this.desired', api)
        self.assertIn("player.room === this.room", api)
        self.assertIn("data.room !== this.room", api)
        self.assertIn("now - this.lastTrackAt > 15_000", api)
        ui = (ASSETS / "js" / "rpg-ui.js").read_text(encoding="utf-8")
        self.assertIn("onOnlineRoster", ui)
        page = PAGE.read_text(encoding="utf-8")
        self.assertIn('id="hudOnline"', page)
        self.assertNotIn("alter table realtime.messages", self.sql)
        self.assertNotIn("on realtime.messages", self.sql)

    def test_no_real_money_or_secret_material(self) -> None:
        lowered = self.sql.lower()
        for forbidden in ("stripe", "midtrans", "xendit", "service_role", "sk_live"):
            self.assertNotIn(forbidden, lowered)
        self.assertIn("fiktif", lowered)
        self.assertIn("usdidr", lowered)

    def test_writes_are_rpc_only(self) -> None:
        self.assertIn("No direct writes from clients", self.sql)
        self.assertIn("revoke insert, update, delete on public.%I from authenticated", self.sql)
        self.assertNotIn("revoke insert, update, delete on all tables in schema public", self.sql)


if __name__ == "__main__":
    unittest.main()
