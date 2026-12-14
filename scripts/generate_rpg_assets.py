"""Generate every JETRO RPG asset and the content catalogue.

Run from the repository root:
    python scripts/generate_rpg_assets.py

Outputs:
    assets/jetro-rpg/characters/atlases/*.png
    assets/jetro-rpg/environments/tilesets/*.png
    assets/jetro-rpg/environments/buildings/*.png
    assets/jetro-rpg/environments/objects/*.png
    assets/jetro-rpg/environments/maps/*.json
    assets/jetro-rpg/ui/icons/*.png
    assets/jetro-rpg/effects/*.png
    assets/jetro-rpg/audio/**/*.wav
    assets/jetro-rpg/manifest.json
    assets/jetro-rpg/content.json
"""
from __future__ import annotations

import copy
import json
import math
import random
import struct
import wave
from pathlib import Path

from PIL import Image

from rpg_art_core import (
    ANIM_FRAMES,
    CHARACTER_ANIMATIONS,
    COLS,
    FRAME_H,
    FRAME_W,
    TOTAL_FRAMES,
    composite_preview,
    render_layer_sheet,
)
from rpg_art_world import (
    TILE_H,
    TILE_W,
    achievement_wall,
    arcade_machine,
    bench,
    boardroom_table,
    bookshelf,
    build_academy,
    build_arcade,
    build_dirut,
    build_executive,
    build_guild,
    build_hq_lobby,
    build_legends,
    build_plaza,
    build_shopping,
    bulletin_board,
    cafe,
    cafe_table,
    chair,
    coffee_machine,
    computer,
    desk,
    display_window,
    elevator,
    emblem_banner,
    executive_chair,
    flowerbed,
    guild_banner_frame,
    fountain,
    hq_building,
    hq_kiosk,
    crosswalk_decal,
    highway_sign,
    indoor_plant,
    info_board,
    mannequin,
    meeting_table,
    memories_arch,
    memory_plaque,
    monument,
    org_chart_board,
    photo_frame,
    portal_sprite,
    portal_door,
    photo_spot,
    planter,
    podium,
    projector,
    reception_desk,
    report_wall,
    roadster_marker,
    scoreboard,
    shop_counter,
    small_building,
    sofa,
    stool,
    streetlight,
    toll_gate_mini,
    tree,
    trophy_case,
    ui_icon,
    effect_levelup,
    effect_sparkle,
    dirut_desk,
    render_tileset,
    whiteboard,
)

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets" / "jetro-rpg"
BRAND = ASSETS / "brand" / "jasa-marga-emblem-original.png"
CUSTOM_MIDI = ASSETS / "audio" / "source" / "roadster_custom.midi"


# ---------------------------------------------------------------------------
# Identity palettes and item catalogue
# ---------------------------------------------------------------------------
SKIN_TONES = [
    {"id": "porcelain", "name": "Porcelain", "hex": "#F7D9C4"},
    {"id": "warm", "name": "Warm", "hex": "#EFC3A4"},
    {"id": "tan", "name": "Tan", "hex": "#DEA07A"},
    {"id": "bronze", "name": "Bronze", "hex": "#C07B52"},
    {"id": "deep", "name": "Deep", "hex": "#945B3B"},
    {"id": "ebony", "name": "Ebony", "hex": "#623B2A"},
]
HAIR_COLORS = [
    {"id": "black", "name": "Black", "hex": "#2B2320"},
    {"id": "dark_brown", "name": "Dark Brown", "hex": "#4A2F23"},
    {"id": "brown", "name": "Brown", "hex": "#7A4A2A"},
    {"id": "auburn", "name": "Auburn", "hex": "#A86032"},
    {"id": "blonde", "name": "Blonde", "hex": "#D9A441"},
    {"id": "silver", "name": "Silver", "hex": "#C9C9CE"},
    {"id": "blue", "name": "Blue", "hex": "#3E5FA8"},
    {"id": "pink", "name": "Pink", "hex": "#C05A8A"},
]
CLOTH_COLORS = [
    {"id": "white", "name": "White", "hex": "#F4F4F0"},
    {"id": "navy", "name": "Navy", "hex": "#22324C"},
    {"id": "blue", "name": "Jetro Blue", "hex": "#2D6BA8"},
    {"id": "gold", "name": "Gold", "hex": "#C9A227"},
    {"id": "red", "name": "Red", "hex": "#A33A3A"},
    {"id": "green", "name": "Green", "hex": "#3F7A5A"},
    {"id": "purple", "name": "Purple", "hex": "#6B4A8A"},
    {"id": "black", "name": "Black", "hex": "#2A2A2E"},
]
SHOE_COLORS = CLOTH_COLORS
HAT_COLORS = CLOTH_COLORS

SHEETS = {
    "base": ["base"],
    "face": ["classic", "round", "sleepy", "sharp", "friendly", "freckles"],
    "hair": ["short", "long", "curly", "wavy", "ponytail", "bob", "spiky", "buzz"],
    "top": ["tshirt", "hoodie", "jacket", "formal", "sweater", "sport", "polo", "uniform", "executive"],
    "bottom": ["jeans", "trousers", "shorts", "skirt", "formal"],
    "shoes": ["sneakers", "formal", "boots", "sandals"],
    "hat": ["cap", "beanie", "bucket", "visor"],
    "face_acc": ["glasses", "sunglasses", "mask"],
    "back": ["backpack", "satchel", "jetpack"],
}

ITEM_DEFS = [
    # id, name, description, slot, style, tintable, default colour, rarity, price, currency, unlock_level, rank, collection
    ("face_classic", "Classic Face", "Mata dan senyum yang ramah.", "face", "classic", False, "", "common", 0, "IDR", 1, 1, "starter"),
    ("face_round", "Round Eyes", "Tatapan bulat yang penuh rasa ingin tahu.", "face", "round", False, "", "common", 12000, "IDR", 1, 1, "basic"),
    ("face_sleepy", "Sleepy Eyes", "Untuk yang baru bangun tapi tetap rapi.", "face", "sleepy", False, "", "uncommon", 14000, "IDR", 2, 1, "basic"),
    ("face_sharp", "Sharp Eyes", "Fokus, tajam, siap rapat.", "face", "sharp", False, "", "uncommon", 16000, "IDR", 3, 2, "basic"),
    ("face_friendly", "Friendly Face", "Senyum hangat khas Roadster.", "face", "friendly", False, "", "common", 12000, "IDR", 1, 1, "basic"),
    ("face_freckles", "Freckles", "Bintik kecil yang bikin unik.", "face", "freckles", False, "", "rare", 18000, "IDR", 4, 2, "basic"),
    ("hair_short", "Short Crop", "Potongan pendek sederhana.", "hair", "short", True, "dark_brown", "common", 0, "IDR", 1, 1, "starter"),
    ("hair_long", "Long Hair", "Rambut panjang yang jatuh di bahu.", "hair", "long", True, "brown", "common", 25000, "IDR", 1, 1, "basic"),
    ("hair_curly", "Curly", "Keriting lembut dengan volume.", "hair", "curly", True, "black", "uncommon", 30000, "IDR", 2, 1, "basic"),
    ("hair_wavy", "Wavy", "Gelombang santai di ujung.", "hair", "wavy", True, "auburn", "uncommon", 28000, "IDR", 2, 1, "basic"),
    ("hair_ponytail", "Ponytail", "Ekor kuda rapi untuk hari sibuk.", "hair", "ponytail", True, "dark_brown", "rare", 35000, "IDR", 3, 2, "basic"),
    ("hair_bob", "Bob Cut", "Rapi dan modern.", "hair", "bob", True, "black", "uncommon", 30000, "IDR", 2, 1, "basic"),
    ("hair_spiky", "Spiky", "Sedikit rebel, tetap sopan.", "hair", "spiky", True, "brown", "rare", 32000, "IDR", 3, 2, "basic"),
    ("hair_buzz", "Buzz Cut", "Praktis dan cuaca-friendly.", "hair", "buzz", True, "black", "common", 15000, "IDR", 1, 1, "basic"),
    ("top_tshirt", "Daily Tee", "Kaos katun untuk hari santai.", "top", "tshirt", True, "white", "common", 0, "IDR", 1, 1, "starter"),
    ("top_hoodie", "Hoodie", "Nyaman, hangat, dan sedikit misterius.", "top", "hoodie", True, "navy", "common", 45000, "IDR", 1, 1, "casual"),
    ("top_jacket", "Bomber Jacket", "Jaket ringan untuk jalan sore.", "top", "jacket", True, "black", "uncommon", 70000, "IDR", 3, 2, "casual"),
    ("top_formal", "Formal Shirt", "Kemeja rapi dengan kancing.", "top", "formal", True, "white", "uncommon", 60000, "IDR", 2, 2, "corporate"),
    ("top_sweater", "Sweater", "Rajutan nyaman untuk ruang ber-AC.", "top", "sweater", True, "green", "uncommon", 55000, "IDR", 2, 2, "casual"),
    ("top_sport", "Sport Jersey", "Untuk yang semangat bergerak.", "top", "sport", True, "blue", "common", 40000, "IDR", 1, 1, "casual"),
    ("top_polo", "Polo Shirt", "Sopan tapi tidak kaku.", "top", "polo", True, "green", "common", 50000, "IDR", 2, 2, "corporate"),
    ("top_uniform", "Roadster Uniform", "Seragam biru-kuning JETRO Roadster.", "top", "uniform", False, "", "rare", 0, "IDR", 1, 1, "starter"),
    ("top_executive", "Executive Suit", "Jas direksi dengan pin emas. Hanya untuk jenjang eksekutif.", "top", "executive", False, "", "legendary", 0, "IDR", 30, 8, "executive"),
    ("bottom_jeans", "Denim Jeans", "Klasik, kuat, dan serbaguna.", "bottom", "jeans", True, "navy", "common", 0, "IDR", 1, 1, "starter"),
    ("bottom_trousers", "Trousers", "Celana rapi untuk kerja.", "bottom", "trousers", True, "black", "common", 32000, "IDR", 1, 1, "corporate"),
    ("bottom_shorts", "Shorts", "Santai untuk hari panas.", "bottom", "shorts", True, "green", "common", 25000, "IDR", 1, 1, "casual"),
    ("bottom_skirt", "Pleated Skirt", "Lipit rapi dan nyaman.", "bottom", "skirt", True, "navy", "uncommon", 34000, "IDR", 2, 1, "casual"),
    ("bottom_formal", "Formal Pants", "Untuk rapat yang tidak terlalu formal.", "bottom", "formal", True, "black", "uncommon", 45000, "IDR", 3, 2, "corporate"),
    ("shoes_sneakers", "Sneakers", "Untuk jalan jauh di plaza.", "shoes", "sneakers", True, "white", "common", 0, "IDR", 1, 1, "starter"),
    ("shoes_formal", "Formal Shoes", "Kilau sopan untuk lobby eksekutif.", "shoes", "formal", True, "black", "uncommon", 36000, "IDR", 2, 2, "corporate"),
    ("shoes_boots", "Boots", "Tahan cuaca dan sedikit bergaya.", "shoes", "boots", True, "brown", "rare", 48000, "IDR", 3, 2, "casual"),
    ("shoes_sandals", "Sandals", "Santai maksimal.", "shoes", "sandals", True, "tan", "common", 18000, "IDR", 1, 1, "casual"),
    ("hat_cap", "Roadster Cap", "Topi biru dengan semangat jalan tol.", "hat", "cap", True, "blue", "common", 25000, "IDR", 1, 1, "accessory"),
    ("hat_beanie", "Beanie", "Hangat di ruang meeting yang dingin.", "hat", "beanie", True, "red", "common", 28000, "IDR", 1, 1, "accessory"),
    ("hat_bucket", "Bucket Hat", "Untuk hari santai di plaza.", "hat", "bucket", True, "green", "uncommon", 30000, "IDR", 2, 1, "accessory"),
    ("hat_visor", "Visor", "Ringan dan sporty.", "hat", "visor", True, "white", "common", 22000, "IDR", 1, 1, "accessory"),
    ("face_acc_glasses", "Round Glasses", "Intelektual dan ramah.", "face_acc", "glasses", False, "", "common", 18000, "IDR", 1, 1, "accessory"),
    ("face_acc_sunglasses", "Sunglasses", "Untuk tampil tanpa banyak bicara.", "face_acc", "sunglasses", False, "", "rare", 26000, "IDR", 3, 2, "accessory"),
    ("face_acc_mask", "Face Mask", "Tetap sopan dan sedikit misterius.", "face_acc", "mask", False, "", "common", 15000, "IDR", 1, 1, "accessory"),
    ("back_backpack", "Commuter Backpack", "Muat laptop, botol, dan harapan.", "back", "backpack", True, "black", "common", 42000, "IDR", 1, 1, "accessory"),
    ("back_satchel", "Toll-Road Satchel", "Tas kecil untuk perjalanan singkat.", "back", "satchel", True, "brown", "uncommon", 38000, "IDR", 2, 2, "accessory"),
    ("back_jetpack", "Jetro Jetpack", "Efek roket kosmetik. Tidak untuk terbang beneran.", "back", "jetpack", False, "", "epic", 150, "JET", 5, 3, "special"),
    ("effect_sparkle", "Sparkle Aura", "Partikel bintang di sekitar karakter.", "effect", "sparkle", False, "", "rare", 250000, "IDR", 4, 2, "special"),
    ("effect_levelup", "Level Up Halo", "Halo emas saat kamu naik level.", "effect", "levelup", False, "", "epic", 400000, "IDR", 8, 4, "special"),
]

ITEMS = []
for row in ITEM_DEFS:
    (item_id, name, desc, slot, style, tintable, default_color, rarity, price, currency, unlock_level, rank, collection) = row
    sheet = f"{slot}_{style}" if slot not in ("face",) else f"face_{style}"
    if slot == "face_acc":
        sheet = f"face_acc_{style}"
    if slot == "effect":
        sheet = None
    colors = []
    if tintable:
        colors = SKIN_TONES if slot == "body" else HAIR_COLORS if slot == "hair" else SHOE_COLORS if slot == "shoes" else HAT_COLORS if slot == "hat" else CLOTH_COLORS
    ITEMS.append({
        "id": item_id,
        "name": name,
        "description": desc,
        "slot": slot,
        "sheet": sheet,
        "tintable": tintable,
        "defaultColor": default_color,
        "colors": [c["id"] for c in colors],
        "rarity": rarity,
        "price": price,
        "currency": currency,
        "unlockLevel": unlock_level,
        "careerRank": rank,
        "collection": collection,
        "active": True,
    })

STARTER_ITEMS = ["face_classic", "hair_short", "top_tshirt", "top_uniform", "bottom_jeans", "shoes_sneakers"]

# ---------------------------------------------------------------------------
# Quests
# ---------------------------------------------------------------------------

DAILY_PRIZES = [
    {"key": "idr_5k", "label": "Rp 5.000", "weight": 3200,
     "rewards": {"rupiah": 5000}},
    {"key": "idr_15k", "label": "Rp 15.000", "weight": 2200,
     "rewards": {"rupiah": 15000}},
    {"key": "idr_50k", "label": "Rp 50.000", "weight": 1500,
     "rewards": {"rupiah": 50000}},
    {"key": "jet_2", "label": "2 JET", "weight": 1000,
     "rewards": {"jet": 2}},
    {"key": "jet_5", "label": "5 JET", "weight": 700,
     "rewards": {"jet": 5}},
    {"key": "usd_1", "label": "$1", "weight": 500,
     "rewards": {"usd": 1}},
    {"key": "usd_5", "label": "$5", "weight": 300,
     "rewards": {"usd": 5}},
    {"key": "xp_100", "label": "100 XP", "weight": 500,
     "rewards": {"xp": 100, "career_xp": 25}},
    {"key": "jackpot", "label": "JACKPOT", "weight": 100,
     "rewards": {"rupiah": 1000000, "jet": 100, "career_xp": 250,
                  "title": "jackpot_roadster", "item": "hat_cap", "color": "gold"}},
]

QUESTS = [
    dict(id="main_first_steps", title="Langkah Pertama", description="Masuk ke JETRO CITY dan hadir di Jetro Plaza.", category="main", difficulty="easy",
         goal_key="visit:plaza", goal_target=1, reward_xp=50, reward_rupiah=300, reward_jet=2, career_xp=25, auto_approve=True, period="once", sort=10),
    dict(id="main_hq_info", title="Mengenal Jasa Marga", description="Baca informasi di Kantor Pusat Jasa Marga.", category="main", difficulty="easy",
         goal_key="interact:hq_info", goal_target=1, reward_xp=30, reward_rupiah=250, reward_jet=1, career_xp=20, auto_approve=True, period="once", sort=20),
    dict(id="main_lobby", title="Masuk ke Lobby", description="Masuk ke lobby Kantor Pusat dan lihat struktur organisasi.", category="main", difficulty="easy",
         goal_key="visit:hq_lobby", goal_target=1, reward_xp=40, reward_rupiah=300, reward_jet=1, career_xp=25, auto_approve=True, period="once", sort=30),
    dict(id="main_meet_dirut", title="Bertemu Sang Dirut", description="Masuk ke kantor Direktur Utama. Hanya untuk Dirut (fiktif) atau admin.", category="main", difficulty="hard",
         goal_key="visit:dirut", goal_target=1, reward_xp=100, reward_rupiah=1000, reward_jet=5, career_xp=80, auto_approve=True, period="once", sort=40),
    dict(id="side_learn", title="Belajar di Academy", description="Gunakan terminal atau papan tulis di Training Academy.", category="side", difficulty="easy",
         goal_key="interact:learn", goal_target=1, reward_xp=30, reward_rupiah=200, reward_jet=1, career_xp=15, auto_approve=True, period="once", sort=50),
    dict(id="side_guild", title="Kunjungi Guild Hall", description="Datang ke Guild Hall divisi Roadster.", category="side", difficulty="easy",
         goal_key="visit:guild", goal_target=1, reward_xp=30, reward_rupiah=250, reward_jet=1, career_xp=20, auto_approve=True, period="once", sort=60),
    dict(id="side_shopping", title="Jelajah Butik", description="Kunjungi Shopping District.", category="side", difficulty="easy",
         goal_key="visit:shopping", goal_target=1, reward_xp=25, reward_rupiah=200, reward_jet=1, career_xp=15, auto_approve=True, period="once", sort=70),
    dict(id="side_arcade", title="Mampir Arcade", description="Kunjungi Arcade dan lihat papan skor.", category="side", difficulty="easy",
         goal_key="visit:arcade", goal_target=1, reward_xp=25, reward_rupiah=200, reward_jet=1, career_xp=15, auto_approve=True, period="once", sort=80),
    dict(id="side_fashion", title="Fashion Pertama", description="Beli satu item kosmetik dari butik.", category="side", difficulty="easy",
         goal_key="buy_item", goal_target=1, reward_xp=40, reward_rupiah=250, reward_jet=2, career_xp=20, auto_approve=True, period="once", sort=90),
    dict(id="side_exchange", title="Kenali Kurs", description="Tukar Rupiah ke USD di Jetro Exchange.", category="side", difficulty="easy",
         goal_key="exchange", goal_target=1, reward_xp=35, reward_rupiah=200, reward_jet=1, career_xp=20, auto_approve=True, period="once", sort=100),
    dict(id="side_market", title="Saham Pertama", description="Beli satu saham fiktif di Jetro Exchange.", category="side", difficulty="easy",
         goal_key="stock_trade", goal_target=1, reward_xp=45, reward_rupiah=300, reward_jet=2, career_xp=25, auto_approve=True, period="once", sort=110),
    dict(id="corp_boardroom", title="Rapat Perdana", description="Ikuti simulasi rapat di Executive Boardroom.", category="group", difficulty="normal",
         goal_key="interact:boardroom", goal_target=1, reward_xp=60, reward_rupiah=500, reward_jet=3, career_xp=60, auto_approve=True, period="once", sort=120),
    dict(id="corp_review", title="Tinjau Performa", description="Lihat laporan performa fiktif di lantai eksekutif.", category="group", difficulty="easy",
         goal_key="interact:report", goal_target=1, reward_xp=35, reward_rupiah=300, reward_jet=1, career_xp=35, auto_approve=True, period="once", sort=130),
    dict(id="secret_chair", title="Kursi Sang Bos", description="Duduk di kursi Direktur Utama. Hanya legenda yang berani.", category="secret", difficulty="hard",
         goal_key="sit_chair", goal_target=1, reward_xp=150, reward_rupiah=1500, reward_jet=10, career_xp=120, auto_approve=True, period="once", sort=140),
    dict(id="daily_checkin", title="Check-in Plaza", description="Hadir di Jetro Plaza hari ini.", category="daily", difficulty="easy",
         goal_key="visit:plaza", goal_target=1, reward_xp=20, reward_rupiah=150, reward_jet=1, career_xp=10, auto_approve=True, period="daily", sort=200),
    dict(id="daily_social", title="Sapa Roadster", description="Kirim satu pesan di chat lokal.", category="daily", difficulty="easy",
         goal_key="chat", goal_target=1, reward_xp=20, reward_rupiah=100, reward_jet=1, career_xp=10, auto_approve=True, period="daily", sort=210),
    dict(id="daily_emote", title="Ekspresikan Diri", description="Gunakan emote tiga kali.", category="daily", difficulty="easy",
         goal_key="emote", goal_target=3, reward_xp=20, reward_rupiah=120, reward_jet=1, career_xp=10, auto_approve=True, period="daily", sort=220),
    dict(id="daily_explore", title="Jalan-Jalan", description="Kunjungi dua ruangan berbeda hari ini.", category="daily", difficulty="normal",
         goal_key="visit_rooms", goal_target=2, reward_xp=30, reward_rupiah=200, reward_jet=1, career_xp=15, auto_approve=True, period="daily", sort=230),
    dict(id="daily_learn", title="Belajar Hari Ini", description="Interaksi dengan materi di Training Academy.", category="daily", difficulty="easy",
         goal_key="interact:learn", goal_target=1, reward_xp=25, reward_rupiah=180, reward_jet=1, career_xp=10, auto_approve=True, period="daily", sort=240),
    dict(id="daily_spin", title="Putar Roda Harian", description="Klaim spin harian dan menangkan hadiah acak.", category="daily", difficulty="easy",
         goal_key="daily_spin", goal_target=1, reward_xp=20, reward_rupiah=150, reward_jet=1, career_xp=10, auto_approve=True, period="daily", sort=250),
    dict(id="daily_arcade", title="Reflex Arcade", description="Selesaikan satu sesi Reflex Rush di Arcade.", category="daily", difficulty="easy",
         goal_key="interact:arcade", goal_target=1, reward_xp=25, reward_rupiah=140, reward_jet=1, career_xp=10, auto_approve=True, period="daily", sort=260),
    dict(id="daily_photo", title="Momen Roadster", description="Ambil foto di Photo Spot Jetro Plaza.", category="daily", difficulty="easy",
         goal_key="interact:photo", goal_target=1, reward_xp=20, reward_rupiah=130, reward_jet=1, career_xp=10, auto_approve=True, period="daily", sort=270),
    dict(id="weekly_explorer", title="Penjelajah Kota", description="Kunjungi keenam area utama JETRO CITY minggu ini.", category="weekly", difficulty="hard",
         goal_key="visit_rooms", goal_target=6, reward_xp=120, reward_rupiah=1200, reward_jet=8, career_xp=80, auto_approve=True, period="weekly", sort=300),
    dict(id="weekly_social", title="Social Butterfly", description="Kirim sepuluh pesan chat minggu ini.", category="weekly", difficulty="normal",
         goal_key="chat", goal_target=10, reward_xp=80, reward_rupiah=700, reward_jet=5, career_xp=50, auto_approve=True, period="weekly", sort=310),
    dict(id="weekly_quests", title="Quest Hunter", description="Selesaikan lima quest minggu ini.", category="weekly", difficulty="normal",
         goal_key="quest_complete", goal_target=5, reward_xp=100, reward_rupiah=1000, reward_jet=6, career_xp=60, auto_approve=True, period="weekly", sort=320),
    dict(id="weekly_style", title="Koleksi Gaya", description="Miliki tiga item kosmetik minggu ini.", category="weekly", difficulty="normal",
         goal_key="outfit", goal_target=3, reward_xp=70, reward_rupiah=600, reward_jet=4, career_xp=40, auto_approve=True, period="weekly", sort=330),
    dict(id="event_roadster_day", title="Roadster Day", description="Ikuti event komunitas Roadster yang sedang berlangsung.", category="event", difficulty="normal",
         goal_key="event", goal_target=1, reward_xp=50, reward_rupiah=500, reward_jet=3, career_xp=30, auto_approve=True, period="once", sort=400),
]

# ---------------------------------------------------------------------------
# Achievements
# ---------------------------------------------------------------------------
ACHIEVEMENTS = [
    dict(id="first_steps", title="First Steps", description="Pertama kali masuk ke JETRO CITY.", metric="visit_count", threshold=1, reward_xp=20, reward_rupiah=200, reward_jet=1, icon="location"),
    dict(id="social_butterfly", title="Social Butterfly", description="Kirim 10 pesan chat.", metric="chat_count", threshold=10, reward_xp=50, reward_rupiah=400, reward_jet=2, icon="chat"),
    dict(id="explorer", title="Explorer", description="Kunjungi semua area utama JETRO CITY.", metric="rooms_visited", threshold=6, reward_xp=80, reward_rupiah=600, reward_jet=3, icon="star"),
    dict(id="fashion_icon", title="Fashion Icon", description="Miliki 5 item kosmetik.", metric="items_owned", threshold=5, reward_xp=60, reward_rupiah=500, reward_jet=3, icon="inventory"),
    dict(id="quest_hunter", title="Quest Hunter", description="Selesaikan 10 quest.", metric="quests_completed", threshold=10, reward_xp=100, reward_rupiah=900, reward_jet=5, icon="quest"),
    dict(id="veteran", title="Veteran", description="Capai level 10.", metric="level", threshold=10, reward_xp=0, reward_rupiah=1000, reward_jet=5, icon="exp"),
    dict(id="team_player", title="Team Player", description="Selesaikan 3 quest grup atau corporate.", metric="group_quests", threshold=3, reward_xp=80, reward_rupiah=700, reward_jet=4, icon="guild"),
    dict(id="legendary_roadster", title="Legendary Roadster", description="Capai level 30.", metric="level", threshold=30, reward_xp=0, reward_rupiah=5000, reward_jet=20, icon="achievement"),
    dict(id="market_wolf", title="Market Wolf", description="Lakukan 10 transaksi saham fiktif.", metric="stock_trades", threshold=10, reward_xp=80, reward_rupiah=800, reward_jet=5, icon="coin"),
    dict(id="career_climber", title="Career Climber", description="Capai jabatan Manager.", metric="career_rank", threshold=5, reward_xp=60, reward_rupiah=600, reward_jet=3, icon="guild"),
    dict(id="dirut_chair", title="The Final Boss", description="Duduk di kursi Direktur Utama.", metric="sat_dirut_chair", threshold=1, reward_xp=120, reward_rupiah=1200, reward_jet=8, icon="star"),
    dict(id="jet_tycoon", title="Jetro Tycoon", description="Portofolio saham mencapai Rp 1.000.000.", metric="portfolio_value", threshold=1000000, reward_xp=150, reward_rupiah=2000, reward_jet=10, icon="coin"),
]

# ---------------------------------------------------------------------------
# Divisions, career ladder, stocks
# ---------------------------------------------------------------------------
DIVISIONS = [
    {"key": "bisnis", "name": "Bisnis", "color": "#2f6fb0", "description": "Strategi bisnis dan pertumbuhan Roadster."},
    {"key": "bisnis-support", "name": "Bisnis Support", "color": "#3f7a9a", "description": "Dukungan operasional dan layanan internal."},
    {"key": "finance", "name": "Finance", "color": "#4b8a5a", "description": "Keuangan, anggaran, dan analisis."},
    {"key": "risk", "name": "RISK", "color": "#a4633f", "description": "Risiko, kepatuhan, dan tata kelola."},
    {"key": "it", "name": "IT", "color": "#5a5aa8", "description": "Teknologi, data, dan sistem digital."},
    {"key": "operation", "name": "Operation", "color": "#b08a2f", "description": "Operasi jalan tol dan layanan."},
    {"key": "engineering", "name": "Engineering", "color": "#7a5a3f", "description": "Teknik, konstruksi, dan pemeliharaan."},
    {"key": "hukum", "name": "Hukum", "color": "#8a4a5a", "description": "Legal, kontrak, dan kepatuhan."},
    {"key": "marcomm", "name": "Marcomm", "color": "#b05a7a", "description": "Komunikasi, brand, dan hubungan masyarakat."},
    {"key": "central", "name": "Roadster Central", "color": "#2d6ba8", "description": "Rumah bagi Roadster yang belum terhubung ke divisi."},
]

CAREER_LEVELS = [
    {"rank": 1, "key": "intern", "title": "Intern / Roadster Trainee", "career_xp": 0, "perks": ["Akses plaza", "Emote dasar"]},
    {"rank": 2, "key": "staff", "title": "Staff", "career_xp": 100, "perks": ["Akses guild hall", "Seragam staff"]},
    {"rank": 3, "key": "section_head", "title": "Section Head / Kepala Bagian", "career_xp": 300, "perks": ["Badge divisi", "Quest divisi"]},
    {"rank": 4, "key": "assistant_manager", "title": "Assistant Manager", "career_xp": 700, "perks": ["Akses lounge eksekutif"]},
    {"rank": 5, "key": "manager", "title": "Manager", "career_xp": 1500, "perks": ["Akses Executive Floor", "Rapat direksi"]},
    {"rank": 6, "key": "general_manager", "title": "General Manager", "career_xp": 3000, "perks": ["Podium town hall (undangan)"]},
    {"rank": 7, "key": "senior_general_manager", "title": "Senior General Manager", "career_xp": 6000, "perks": ["Badge eksekutif"]},
    {"rank": 8, "key": "director", "title": "Direktur", "career_xp": 10000, "perks": ["Akses kantor Dirut", "Executive Suit"]},
    {"rank": 9, "key": "dirut", "title": "Direktur Utama", "career_xp": 20000, "perks": ["Kursi Dirut", "Town hall", "Entrance effect"]},
]

STOCKS = [
    {"ticker": "RDSR", "name": "Roadster Mobility", "currency": "IDR", "base_price": 1250, "volatility": 0.022, "sector": "Transportasi"},
    {"ticker": "JMTR", "name": "Jasa Marga Tollways", "currency": "IDR", "base_price": 4800, "volatility": 0.012, "sector": "Infrastruktur"},
    {"ticker": "TRLB", "name": "TollRail Nusantara", "currency": "IDR", "base_price": 920, "volatility": 0.028, "sector": "Infrastruktur"},
    {"ticker": "NUSA", "name": "Nusantara Infra", "currency": "IDR", "base_price": 2100, "volatility": 0.018, "sector": "Konstruksi"},
    {"ticker": "ARCD", "name": "ArcadeWorks", "currency": "USD", "base_price": 12.50, "volatility": 0.035, "sector": "Hiburan"},
    {"ticker": "KOPI", "name": "Roadster Coffee Co.", "currency": "USD", "base_price": 8.40, "volatility": 0.028, "sector": "Konsumen"},
    {"ticker": "PIXL", "name": "PixelForge Studio", "currency": "USD", "base_price": 24.00, "volatility": 0.040, "sector": "Teknologi"},
    {"ticker": "EVNT", "name": "EventSphere", "currency": "USD", "base_price": 5.60, "volatility": 0.050, "sector": "Event"},
]

CORPORATE_EVENTS = [
    {"key": "town_hall", "name": "Town Hall Roadster", "description": "Seluruh Roadster berkumpul mendengar arahan fiktif Dirut.", "reward_xp": 50, "reward_rupiah": 500, "career_xp": 40, "room": "executive", "cadence": "weekly"},
    {"key": "board_meeting", "name": "Executive Board Meeting", "description": "Rapat direksi membahas proyek fiktif dan jalan tol imajiner.", "reward_xp": 40, "reward_rupiah": 400, "career_xp": 60, "room": "executive", "cadence": "weekly"},
    {"key": "monthly_review", "name": "Monthly Performance Review", "description": "Tinjau KPI fiktif divisi. Tidak ada angka nyata di sini.", "reward_xp": 30, "reward_rupiah": 300, "career_xp": 35, "room": "executive", "cadence": "monthly"},
    {"key": "emergency", "name": "Emergency Coordination Challenge", "description": "Simulasi koordinasi darurat. Semua keputusan hanya permainan.", "reward_xp": 60, "reward_rupiah": 600, "career_xp": 50, "room": "executive", "cadence": "event"},
    {"key": "project_approval", "name": "Project Approval Simulation", "description": "Setujui proyek jalan tol fiktif dengan anggaran imajiner.", "reward_xp": 35, "reward_rupiah": 350, "career_xp": 30, "room": "dirut", "cadence": "daily"},
    {"key": "corporate_training", "name": "Corporate Training", "description": "Pelatihan korporat ringan di Training Academy.", "reward_xp": 40, "reward_rupiah": 300, "career_xp": 25, "room": "academy", "cadence": "weekly"},
]

CONFIG = {
    "version": 1,
    "starting_rupiah": 200000,
    "starting_usd": 0,
    "starting_jet": 25,
    "xp_curve": {"level_1": 0, "step_multiplier": 50, "max_level": 50},
    "career_xp_share": 0.5,
    "exchange_spread_bps": 150,
    "trade_fee_bps": 25,
    "stock_tick_seconds": 45,
    "fx_refresh_seconds": 300,
    "daily_chat_limit": 30,
    "daily_emote_limit": 60,
    "max_chat_length": 200,
    "local_chat_radius": 4.2,
    "max_shares_per_order": 100000,
    "max_exchange_rupiah": 10000000,
    "max_exchange_usd": 1000,
    "town_hall_cooldown_seconds": 900,
    "career_auto_promote": True,
}

LEVELS = []
for level in range(1, 51):
    total = 25 * level * (level + 1) - 50
    LEVELS.append({"level": level, "total_xp": max(0, total)})

CONTENT = {
    "schemaVersion": 1,
    "title": "Jetro RPG: Roadster Chronicles",
    "subtitle": "Your character. Your world. Your Roadster journey.",
    "config": CONFIG,
    "levels": LEVELS,
    "avatar": {
        "frameWidth": FRAME_W,
        "frameHeight": FRAME_H,
        "columns": COLS,
        "frames": TOTAL_FRAMES,
        "anchor": {"x": 16, "y": 45},
        "directions": ["S", "N", "E", "W"],
        "animations": CHARACTER_ANIMATIONS,
        "layerOrder": ["back", "base", "bottom", "shoes", "top", "face", "hair", "hat", "face_acc"],
        "slots": ["hair", "face", "top", "bottom", "shoes", "hat", "face_acc", "back", "effect"],
        "skinTones": SKIN_TONES,
        "hairColors": HAIR_COLORS,
        "clothColors": CLOTH_COLORS,
        "shoeColors": SHOE_COLORS,
        "hatColors": HAT_COLORS,
    },
    "items": ITEMS,
    "starterItems": STARTER_ITEMS,
    "quests": QUESTS,
    "achievements": ACHIEVEMENTS,
    "divisions": DIVISIONS,
    "careerLevels": CAREER_LEVELS,
    "titles": [
        {"key": "fresh_grad", "name": "Fresh Grad", "description": "Baru saja masuk JETRO CITY.", "requirement": {"rank": 1}},
        {"key": "roadster", "name": "Roadster", "description": "Sudah menemukan jalan pulang.", "requirement": {"rank": 2}},
        {"key": "team_player", "name": "Team Player", "description": "Tiga quest kolaboratif selesai.", "requirement": {"metric": "group_quests", "value": 3}},
        {"key": "market_wolf", "name": "Market Wolf", "description": "Sepuluh transaksi pasar fiktif.", "requirement": {"metric": "stock_trades", "value": 10}},
        {"key": "career_climber", "name": "Career Climber", "description": "Mencapai jabatan Manager fiktif.", "requirement": {"rank": 5}},
        {"key": "the_final_boss", "name": "The Final Boss", "description": "Duduk di kursi Direktur Utama.", "requirement": {"metric": "sat_dirut_chair", "value": 1}},
        {"key": "corporate_legend", "name": "Corporate Legend", "description": "Mencapai jenjang Direktur Utama.", "requirement": {"rank": 9}},
        {"key": "jackpot_roadster", "name": "Jackpot Roadster", "description": "Menang jackpot 1% di roda harian.", "requirement": {"daily_jackpot": 1}},
    ],
    "stocks": STOCKS,
    "dailyPrizes": DAILY_PRIZES,
    "corporateEvents": CORPORATE_EVENTS,
    "rooms": [],
    "disclaimer": (
        "JETRO RPG adalah permainan sosial fiktif. Rupiah, USD, JET Coins, saham, "
        "jabatan, dan laporan di dalam game bukan uang, investasi, atau jabatan nyata. "
        "Tidak ada transaksi uang sungguhan dan tidak ada judi."
    ),
    "brand": {
        "emblem": "brand/jasa-marga-emblem-original.png",
        "source": "Official Jasa Marga emblem supplied by the project owner. Never recreated or recoloured.",
    },
}


# Explicit ground anchors for isometric sprites.  The anchor is the pixel in
# the PNG that should sit on the object's ground position.  Using the original
# Iso origin prevents furniture from sinking into the floor.
ANCHOR_OVERRIDES = {
    "photo_spot": (115, 128), "monument": (130, 150), "hq_kiosk": (65, 92),
    "memories_arch": (95, 168), "toll_gate_mini": (180, 154),
    "highway_sign": (120, 166), "cafe": (130, 120), "cafe_table": (50, 50),
    "desk": (56, 48), "chair": (32, 48), "whiteboard": (100, 82),
    "projector": (48, 50), "computer": (60, 78), "bookshelf": (65, 92),
    "shop_counter": (115, 76), "display_window": (85, 94), "mannequin": (35, 62),
    "meeting_table": (110, 66), "bulletin_board": (100, 86), "guild_banner_frame": (160, 226),
    "emblem_banner": (48, 164), "arcade_machine": (55, 84),
    "scoreboard": (110, 80), "stool": (29, 44), "trophy_case": (75, 100),
    "photo_frame": (75, 84), "achievement_wall": (105, 80),
    "indoor_plant": (37, 56), "memory_plaque": (85, 80), "elevator": (75, 118),
    "reception_desk": (90, 54), "boardroom_table": (125, 70),
    "executive_chair": (46, 64), "podium": (55, 80), "report_wall": (105, 80),
    "dirut_desk": (110, 72), "sofa": (80, 52), "org_chart_board": (125, 88),
    "coffee_machine": (55, 94),
    "info_board": (100, 104), "crosswalk_decal": (200, 116), "toll_gate_mini": (190, 176),
}


SCALE_OVERRIDES = {
    "hq_building": 1.0, "academy_building": 1.0, "guild_building": 1.0,
    "shopping_building": 1.0, "arcade_building": 1.0, "legends_building": 1.0,
    "cafe": 1.0, "toll_gate_mini": 0.62, "monument": 0.86, "fountain": 0.72,
    "info_board": 0.8, "photo_spot": 0.82, "memories_arch": 0.86,
    "highway_sign": 0.9, "hq_kiosk": 0.86, "hq_building": 1.0,
    "whiteboard": 0.76, "bulletin_board": 0.76, "scoreboard": 0.76,
    "org_chart_board": 0.76, "report_wall": 0.76, "achievement_wall": 0.76,
    "photo_frame": 0.76, "memory_plaque": 0.78, "display_window": 0.76,
    "arcade_machine": 0.8, "podium": 0.85, "elevator": 0.82,
    "reception_desk": 0.82, "boardroom_table": 0.8, "executive_chair": 0.82,
    "dirut_desk": 0.8, "sofa": 0.78, "coffee_machine": 0.82,
    "bookshelf": 0.8, "trophy_case": 0.8, "shop_counter": 0.78,
    "meeting_table": 0.8, "guild_banner_frame": 0.92,
    "portal_plaza": 0.9, "portal_academy": 0.9, "portal_guild": 0.9, "portal_shopping": 0.9,
    "portal_arcade": 0.9, "portal_legends": 0.9, "portal_hq_lobby": 0.9,
    "portal_executive": 0.9, "portal_dirut": 0.9,
    "portal_exit_academy": 0.9, "portal_exit_guild": 0.9, "portal_exit_shopping": 0.9,
    "portal_exit_arcade": 0.9, "portal_exit_legends": 0.9, "portal_exit_hq_lobby": 0.9,
    "portal_exit_executive": 0.9, "portal_exit_dirut": 0.9,
    "desk": 0.82, "chair": 0.82, "mannequin": 0.84,
    "bench": 0.84, "streetlight": 0.9, "tree_a": 1.0, "tree_b": 1.0, "tree_c": 1.0,
    "flowerbed": 0.86, "planter": 0.88, "indoor_plant": 0.86,
    "emblem_banner": 0.9, "cafe_table": 0.9, "stool": 0.9,
}

# ---------------------------------------------------------------------------
# Sprite generation
# ---------------------------------------------------------------------------
def write_png(img: Image.Image, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)


def generate_characters(manifest: dict):
    base_dir = ASSETS / "characters" / "atlases"
    files = {}
    for kind, styles in SHEETS.items():
        for style in styles:
            name = f"{kind}_{style}" if kind not in ("base",) else "base"
            img = render_layer_sheet(kind, style)
            rel = f"characters/atlases/{name}.png"
            write_png(img, ASSETS / rel)
            files[name] = {"file": rel, "kind": kind, "style": style}
            manifest["assets"].append({
                "key": name,
                "file": rel,
                "category": "character-layer",
                "frameWidth": FRAME_W,
                "frameHeight": FRAME_H,
                "columns": COLS,
                "frames": TOTAL_FRAMES,
                "anchor": {"x": 16, "y": 45},
                "directions": ["S", "N", "E", "W"],
                "animations": CHARACTER_ANIMATIONS,
                "transparent": True,
                "version": 1,
                "usage": f"Avatar layer {kind}/{style}",
            })

    # QA previews / portraits: compose a few complete characters.
    color = lambda hexv: tuple(int(hexv[i:i + 2], 16) for i in (1, 3, 5)) + (255,)

    def palette(colors):
        return {c["id"]: c["hex"] for c in colors}

    # Preview outfits may borrow names across palettes (e.g. brown shoes), so
    # resolve every colour id against the union of all palettes.
    moon = palette(SKIN_TONES)
    for group in (CLOTH_COLORS, HAIR_COLORS):
        for cid, hexv in palette(group).items():
            moon.setdefault(cid, hexv)
    for idx, (face, hair, top, bottom, shoes, skin, hair_col, cloth_col, shoe_col) in enumerate([
        ("classic", "short", "uniform", "formal", "sneakers", "warm", "black", "navy", "black"),
        ("friendly", "long", "tshirt", "jeans", "sneakers", "tan", "brown", "white", "white"),
        ("sharp", "bob", "formal", "trousers", "formal", "porcelain", "black", "white", "black"),
        ("freckles", "curly", "hoodie", "shorts", "boots", "bronze", "dark_brown", "green", "brown"),
        ("round", "ponytail", "sweater", "skirt", "sandals", "deep", "auburn", "purple", "tan"),
        ("sleepy", "spiky", "jacket", "jeans", "boots", "ebony", "black", "red", "brown"),
        ("classic", "wavy", "polo", "formal", "formal", "tan", "blonde", "blue", "black"),
        ("friendly", "buzz", "executive", "formal", "formal", "warm", "black", "navy", "black"),
    ]):
        layers = [
            (render_layer_sheet("back", "satchel"), color("#4A2F23")),
            (render_layer_sheet("base"), color(moon[skin])),
            (render_layer_sheet("bottom", bottom), color(moon[cloth_col])),
            (render_layer_sheet("shoes", shoes), color(moon[shoe_col])),
            (render_layer_sheet("top", top), None if top in ("uniform", "executive") else color(moon[cloth_col])),
            (render_layer_sheet("face", face), None),
            (render_layer_sheet("hair", hair), color(moon[hair_col])),
        ]
        preview = composite_preview(layers, "idle", "S", 0, (128, 192))
        write_png(preview, ASSETS / "characters" / "portraits" / f"portrait_{idx + 1}.png")
        manifest["assets"].append({
            "key": f"portrait_{idx + 1}",
            "file": f"characters/portraits/portrait_{idx + 1}.png",
            "category": "portrait",
            "width": 128, "height": 192, "transparent": True, "version": 1,
            "usage": "Character creator preset preview",
        })
    # Animation contact sheet for QA / documentation
    base = render_layer_sheet("base")
    contact = Image.new("RGBA", (FRAME_W * 8, FRAME_H * 3), (36, 44, 58, 255))
    for i in range(24):
        frame = i * 10 % TOTAL_FRAMES
        crop = base.crop(((frame % COLS) * FRAME_W, (frame // COLS) * FRAME_H,
                          (frame % COLS) * FRAME_W + FRAME_W, (frame // COLS) * FRAME_H + FRAME_H))
        contact.alpha_composite(crop, ((i % 8) * FRAME_W, (i // 8) * FRAME_H))
    write_png(contact, ASSETS / "characters" / "portraits" / "animation-contact-sheet.png")
    return files


def generate_environment(manifest: dict):
    emblem = Image.open(BRAND).convert("RGBA")
    write_png(render_tileset(), ASSETS / "environments" / "tilesets" / "ground.png")
    manifest["assets"].append({"key": "ground", "file": "environments/tilesets/ground.png", "category": "tileset",
                               "tileWidth": TILE_W, "tileHeight": TILE_H, "columns": 4, "rows": 4, "tiles": 16,
                               "transparent": True, "version": 1, "usage": "Ground tile atlas"})

    builders = {
        "hq_building": ("environments/buildings/hq_building.png", lambda: hq_building(emblem)),
        "academy_building": ("environments/buildings/academy_building.png", lambda: small_building("academy")),
        "guild_building": ("environments/buildings/guild_building.png", lambda: small_building("guild")),
        "shopping_building": ("environments/buildings/shopping_building.png", lambda: small_building("shopping")),
        "arcade_building": ("environments/buildings/arcade_building.png", lambda: small_building("arcade")),
        "legends_building": ("environments/buildings/legends_building.png", lambda: small_building("legends")),
        "tree_a": ("environments/vegetation/tree_a.png", lambda: tree(0)),
        "tree_b": ("environments/vegetation/tree_b.png", lambda: tree(1)),
        "tree_c": ("environments/vegetation/tree_c.png", lambda: tree(2)),
        "flowerbed": ("environments/vegetation/flowerbed.png", lambda: flowerbed(0)),
        "planter": ("environments/vegetation/planter.png", planter),
        "bench": ("environments/furniture/bench.png", bench),
        "streetlight": ("environments/decorations/streetlight.png", streetlight),
        "fountain": ("environments/decorations/fountain.png", fountain),
        "info_board": ("environments/decorations/info_board.png", info_board),
        "photo_spot": ("environments/decorations/photo_spot.png", photo_spot),
        "monument": ("environments/decorations/monument.png", lambda: monument(emblem)),
        "hq_kiosk": ("environments/decorations/hq_kiosk.png", hq_kiosk),
        "memories_arch": ("environments/decorations/memories_arch.png", memories_arch),
        "toll_gate_mini": ("environments/decorations/toll_gate_mini.png", toll_gate_mini),
        "crosswalk_decal": ("environments/decorations/crosswalk_decal.png", crosswalk_decal),
        "highway_sign": ("environments/decorations/highway_sign.png", highway_sign),
        "roadster_marker": ("environments/decorations/roadster_marker.png", roadster_marker),
        "cafe": ("environments/buildings/cafe.png", cafe),
        "cafe_table": ("environments/furniture/cafe_table.png", cafe_table),
        "desk": ("environments/furniture/desk.png", desk),
        "chair": ("environments/furniture/chair.png", chair),
        "whiteboard": ("environments/furniture/whiteboard.png", whiteboard),
        "projector": ("environments/furniture/projector.png", projector),
        "computer": ("environments/furniture/computer.png", computer),
        "bookshelf": ("environments/furniture/bookshelf.png", bookshelf),
        "shop_counter": ("environments/furniture/shop_counter.png", shop_counter),
        "display_window": ("environments/furniture/display_window.png", display_window),
        "mannequin": ("environments/furniture/mannequin.png", mannequin),
        "meeting_table": ("environments/furniture/meeting_table.png", meeting_table),
        "guild_banner_frame": ("environments/furniture/guild_banner_frame.png", guild_banner_frame),
        "bulletin_board": ("environments/furniture/bulletin_board.png", bulletin_board),
        "emblem_banner": ("environments/decorations/emblem_banner.png", emblem_banner),
        "arcade_machine": ("environments/furniture/arcade_machine.png", arcade_machine),
        "scoreboard": ("environments/furniture/scoreboard.png", scoreboard),
        "stool": ("environments/furniture/stool.png", stool),
        "trophy_case": ("environments/furniture/trophy_case.png", trophy_case),
        "photo_frame": ("environments/furniture/photo_frame.png", photo_frame),
        "achievement_wall": ("environments/furniture/achievement_wall.png", achievement_wall),
        "indoor_plant": ("environments/vegetation/indoor_plant.png", indoor_plant),
        "memory_plaque": ("environments/decorations/memory_plaque.png", lambda: memory_plaque(emblem)),
        "elevator": ("environments/furniture/elevator.png", elevator),
        "reception_desk": ("environments/furniture/reception_desk.png", reception_desk),
        "boardroom_table": ("environments/furniture/boardroom_table.png", boardroom_table),
        "executive_chair": ("environments/furniture/executive_chair.png", executive_chair),
        "podium": ("environments/furniture/podium.png", podium),
        "report_wall": ("environments/furniture/report_wall.png", report_wall),
        "dirut_desk": ("environments/furniture/dirut_desk.png", dirut_desk),
        "sofa": ("environments/furniture/sofa.png", sofa),
        "org_chart_board": ("environments/furniture/org_chart_board.png", org_chart_board),
        "coffee_machine": ("environments/furniture/coffee_machine.png", coffee_machine),
        "portal_plaza": ("environments/portals/portal_plaza.png", lambda: portal_sprite("PLAZA", "JETRO CITY", (45, 107, 168, 255), "gate")),
        "portal_academy": ("environments/portals/portal_academy.png", lambda: portal_sprite("ACADEMY", "TRAINING", (63, 122, 90, 255), "gate")),
        "portal_guild": ("environments/portals/portal_guild.png", lambda: portal_sprite("GUILD", "HALL", (190, 150, 72, 255), "gate")),
        "portal_shopping": ("environments/portals/portal_shopping.png", lambda: portal_sprite("SHOP", "BOUTIQUE", (180, 84, 120, 255), "gate")),
        "portal_arcade": ("environments/portals/portal_arcade.png", lambda: portal_sprite("ARCADE", "GAME CORNER", (107, 74, 138, 255), "gate")),
        "portal_legends": ("environments/portals/portal_legends.png", lambda: portal_sprite("LEGENDS", "MEMORY HALL", (74, 90, 138, 255), "gate")),
        "portal_hq_lobby": ("environments/portals/portal_hq_lobby.png", lambda: portal_sprite("HQ", "JASA MARGA", (36, 92, 154, 255), "door")),
        "portal_executive": ("environments/portals/portal_executive.png", lambda: portal_sprite("EXEC", "EXECUTIVE FLOOR", (42, 64, 96, 255), "lift")),
        "portal_dirut": ("environments/portals/portal_dirut.png", lambda: portal_sprite("DIRUT", "OFFICE", (204, 152, 20, 255), "lift")),
        "portal_exit_academy": ("environments/portals/portal_exit_academy.png", lambda: portal_door("EXIT", "PLAZA", (63, 122, 90, 255), "wood")),
        "portal_exit_guild": ("environments/portals/portal_exit_guild.png", lambda: portal_door("EXIT", "PLAZA", (190, 150, 72, 255), "wood")),
        "portal_exit_shopping": ("environments/portals/portal_exit_shopping.png", lambda: portal_door("EXIT", "PLAZA", (180, 84, 120, 255), "glass")),
        "portal_exit_arcade": ("environments/portals/portal_exit_arcade.png", lambda: portal_door("EXIT", "PLAZA", (107, 74, 138, 255), "neon")),
        "portal_exit_legends": ("environments/portals/portal_exit_legends.png", lambda: portal_door("EXIT", "PLAZA", (74, 90, 138, 255), "stone")),
        "portal_exit_hq_lobby": ("environments/portals/portal_exit_hq_lobby.png", lambda: portal_door("EXIT", "PLAZA", (36, 92, 154, 255), "glass")),
        "portal_exit_executive": ("environments/portals/portal_exit_executive.png", lambda: portal_door("LIFT", "LOBBY", (42, 64, 96, 255), "lift")),
        "portal_exit_dirut": ("environments/portals/portal_exit_dirut.png", lambda: portal_door("LIFT", "EXECUTIVE", (204, 152, 20, 255), "lift")),
    }
    for key, (rel, fn) in builders.items():
        img = fn()
        write_png(img, ASSETS / rel)
        ax, ay = ANCHOR_OVERRIDES.get(key, (img.width // 2, img.height - 8))
        manifest["assets"].append({
            "key": key, "file": rel, "category": "environment-object",
            "width": img.width, "height": img.height, "transparent": True,
            "anchor": {"x": ax, "y": ay},
            "renderScale": SCALE_OVERRIDES.get(key, 1.0),
            "version": 1, "usage": "Isometric world decoration",
        })

    # Copy the untouched official emblem byte-for-byte into the published tree.
    import shutil
    shutil.copy2(BRAND, ASSETS / "brand" / "jasa-marga-emblem.png")
    manifest["assets"].append({
        "key": "jasa_marga_emblem",
        "file": "brand/jasa-marga-emblem.png",
        "category": "brand",
        "source": "brand/jasa-marga-emblem-original.png",
        "width": emblem.width, "height": emblem.height,
        "transparent": True, "modified": False, "version": 1,
        "usage": "Official Jasa Marga emblem. Never recolour or redraw.",
    })


def generate_ui(manifest: dict):
    for name in ["coin", "exp", "quest", "achievement", "guild", "chat", "emote", "inventory", "settings",
                 "location", "star", "wifi", "close", "check"]:
        img = ui_icon(name, 24)
        rel = f"ui/icons/{name}.png"
        write_png(img, ASSETS / rel)
        manifest["assets"].append({"key": f"icon_{name}", "file": rel, "category": "ui-icon",
                                   "width": 24, "height": 24, "transparent": True, "version": 1,
                                   "usage": "HUD and panel icon"})
    for i, division in enumerate(DIVISIONS, 1):
        img = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
        from PIL import ImageDraw
        d = ImageDraw.Draw(img)
        col = tuple(int(division["color"][j:j + 2], 16) for j in (1, 3, 5)) + (255,)
        d.polygon([(24, 2), (46, 12), (42, 44), (24, 34), (6, 44), (2, 12)], fill=col, outline=(28, 26, 42, 255))
        d.polygon([(24, 7), (40, 15), (37, 38), (24, 30), (11, 38), (8, 15)], fill=(255, 255, 255, 30), outline=(255, 255, 255, 90))
        initials = "".join(w[0] for w in division["name"].split()[:2]).upper()
        from rpg_art_core import draw_text
        draw_text(d, (24 - (len(initials) * 6 - 1), 18), initials, (255, 255, 255, 255), 1)
        rel = f"ui/icons/division_{division['key']}.png"
        write_png(img, ASSETS / rel)
        manifest["assets"].append({"key": f"division_{division['key']}", "file": rel, "category": "division-emblem",
                                   "width": 48, "height": 48, "transparent": True, "version": 1,
                                   "usage": "Division and guild badge"})
    # panel corner ornament used by the DOM UI
    panel = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
    from PIL import ImageDraw
    d = ImageDraw.Draw(panel)
    d.polygon([(0, 16), (16, 0), (32, 0), (0, 32)], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
    d.polygon([(0, 12), (12, 0), (20, 0), (0, 20)], fill=(255, 230, 140, 255))
    write_png(panel, ASSETS / "ui" / "panels" / "corner.png")
    manifest["assets"].append({"key": "panel_corner", "file": "ui/panels/corner.png", "category": "ui-panel",
                               "width": 48, "height": 48, "transparent": True, "version": 1,
                               "usage": "Decorative panel corner"})


def generate_effects(manifest: dict):
    for key, img in [("sparkle", effect_sparkle()), ("levelup", effect_levelup())]:
        rel = f"effects/{key}.png"
        write_png(img, ASSETS / rel)
        manifest["assets"].append({"key": f"effect_{key}", "file": rel, "category": "effect",
                                   "width": img.width, "height": img.height, "frames": 4 if key == "sparkle" else 1,
                                   "transparent": True, "version": 1, "usage": "Cosmetic and level-up effect"})


# ---------------------------------------------------------------------------
# Audio synthesis
# ---------------------------------------------------------------------------
SAMPLE_RATE = 22050


def _tone(freq, dur, vol=0.35, wave_type="square", decay=True):
    n = int(SAMPLE_RATE * dur)
    out = []
    for i in range(n):
        t = i / SAMPLE_RATE
        env = (1 - i / n) if decay else 1.0
        if wave_type == "square":
            val = 1.0 if math.sin(math.tau * freq * t) >= 0 else -1.0
        elif wave_type == "triangle":
            val = 2 * abs(2 * (t * freq - math.floor(t * freq + 0.5))) - 1
        elif wave_type == "sine":
            val = math.sin(math.tau * freq * t)
        else:
            val = 2 * (t * freq - math.floor(t * freq + 0.5))
        out.append(int(32767 * vol * env * val))
    return out


def _noise(dur, vol=0.12, decay=True):
    n = int(SAMPLE_RATE * dur)
    rng = random.Random(7)
    out = []
    for i in range(n):
        env = (1 - i / n) if decay else 1.0
        out.append(int(32767 * vol * env * (rng.random() * 2 - 1)))
    return out


def _mix(*tracks):
    length = max(len(t) for t in tracks)
    out = [0] * length
    for track in tracks:
        for i, v in enumerate(track):
            out[i] += v
    return [max(-32767, min(32767, v)) for v in out]


def _write_wav(rel: str, samples, manifest: dict, usage: str, loop=False):
    path = ASSETS / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(b"".join(struct.pack("<h", s) for s in samples))
    manifest["assets"].append({"key": Path(rel).stem, "file": rel, "category": "audio",
                               "duration": round(len(samples) / SAMPLE_RATE, 2), "loop": loop,
                               "original": True, "version": 1, "usage": usage})



# ---------------------------------------------------------------------------
# Original 8-bit background theme
# ---------------------------------------------------------------------------
def _midi_freq(note: int) -> float:
    return 440.0 * (2.0 ** ((note - 69) / 12.0))


def _osc(kind: str, phase: float) -> float:
    if kind == "square":
        return 1.0 if math.sin(phase) >= 0 else -1.0
    if kind == "triangle":
        return 2.0 * abs(2.0 * (phase / math.tau - math.floor(phase / math.tau + 0.5))) - 1.0
    if kind == "saw":
        return 2.0 * (phase / math.tau - math.floor(phase / math.tau + 0.5))
    return math.sin(phase)


def _render_note(track, start: int, dur: float, freq: float, vol: float, kind="square", attack=0.006, release=0.04):
    n = int(SAMPLE_RATE * dur)
    if n <= 0:
        return
    a = max(1, int(SAMPLE_RATE * attack))
    r = max(1, int(SAMPLE_RATE * release))
    phase_inc = math.tau * freq / SAMPLE_RATE
    phase = 0.0
    for i in range(n):
        idx = start + i
        if idx >= len(track):
            break
        env = 1.0
        if i < a:
            env = i / a
        elif i > n - r:
            env = max(0.0, (n - i) / r)
        track[idx] += _osc(kind, phase) * vol * env
        phase += phase_inc


def _render_drum(track, start: int, kind: str):
    n = int(SAMPLE_RATE * (0.12 if kind == "kick" else 0.09 if kind == "snare" else 0.035))
    rng = random.Random(start + 13)
    for i in range(n):
        idx = start + i
        if idx >= len(track):
            break
        t = i / SAMPLE_RATE
        env = max(0.0, 1.0 - i / n)
        if kind == "kick":
            freq = 120.0 * (1.0 - min(0.9, t / 0.1)) + 45.0
            val = math.sin(math.tau * freq * t) * 0.8
        elif kind == "snare":
            val = (rng.random() * 2 - 1) * 0.7 + math.sin(math.tau * 180 * t) * 0.2
        else:
            val = (rng.random() * 2 - 1) * 0.4
        track[idx] += val * env


def render_custom_theme(manifest: dict) -> bool:
    """Render the user-supplied original MIDI as an 8-bit instrumental."""
    try:
        import mido
    except ImportError:
        return False
    if not CUSTOM_MIDI.exists():
        return False
    mid = mido.MidiFile(str(CUSTOM_MIDI))
    total = int((mid.length + 1.4) * SAMPLE_RATE)
    lead = [0.0] * total
    bass = [0.0] * total
    drums = [0.0] * total
    active = {}
    for track in mid.tracks:
        tempo = 500000
        now = 0.0
        for msg in track:
            now += mido.tick2second(msg.time, mid.ticks_per_beat, tempo)
            if msg.type == "set_tempo":
                tempo = msg.tempo
            elif msg.type == "note_on" and msg.velocity > 0:
                active.setdefault(msg.note, []).append((now, msg.velocity))
            elif msg.type == "note_off" or (msg.type == "note_on" and msg.velocity == 0):
                queue = active.get(msg.note) or []
                if not queue:
                    continue
                start, velocity = queue.pop(0)
                duration = min(2.6, max(0.06, now - start))
                _render_note(lead, int(start * SAMPLE_RATE), duration * 0.92,
                             _midi_freq(msg.note), 0.24 + (velocity / 127) * 0.12,
                             "square", 0.006, 0.055)
                _render_note(bass, int(start * SAMPLE_RATE), duration * 0.78,
                             _midi_freq(max(24, msg.note - 12)), 0.11,
                             "triangle", 0.004, 0.04)
    bpm = 120.0
    beat = 60.0 / bpm
    for i in range(int(mid.length / beat)):
        at = int(i * beat * SAMPLE_RATE)
        _render_drum(drums, at, "kick" if i % 2 == 0 else "snare")
        _render_drum(drums, at + int(beat * 0.5 * SAMPLE_RATE), "hat")
    drums = [v * 0.32 for v in drums]
    mixed = [0] * total
    for i in range(total):
        v = lead[i] + bass[i] + drums[i]
        edge = min(1.0, i / 500.0, (total - i) / 900.0)
        mixed[i] = int(32767 * max(-0.98, min(0.98, v)) * max(0.0, edge))
    _write_wav("audio/music/roadster_theme.wav", mixed, manifest,
               "8-bit instrumental arrangement of the user's original composition (no vocals)", loop=True)
    manifest["assets"].append({
        "key": "music_roadster_custom",
        "file": "audio/music/roadster_theme.wav",
        "category": "music",
        "duration": round(total / SAMPLE_RATE, 2),
        "loop": True,
        "original": True,
        "source": "audio/source/roadster_custom.midi",
        "version": 1,
        "usage": "User-supplied original song, arranged as an 8-bit instrumental",
    })
    return True


def generate_music(manifest: dict):
    """Prefer the user-supplied original MIDI; otherwise use our own theme."""
    if CUSTOM_MIDI.exists():
        try:
            if render_custom_theme(manifest):
                return
        except Exception as error:
            print("Custom MIDI render failed, falling back to the original theme:", error)
        existing = ASSETS / "audio" / "music" / "roadster_theme.wav"
        if existing.exists():
            manifest["assets"].append({
                "key": "music_roadster_custom", "file": "audio/music/roadster_theme.wav",
                "category": "music", "duration": 73.0, "loop": True, "original": True,
                "source": "audio/source/roadster_custom.midi", "version": 1,
                "usage": "User-supplied original song, arranged as an 8-bit instrumental",
            })
            return
    bpm = 132
    beat = 60.0 / bpm
    bars = 32
    total = int(SAMPLE_RATE * beat * 4 * bars) + 1
    lead = [0.0] * total
    arp = [0.0] * total
    bass = [0.0] * total
    drums = [0.0] * total

    # Am - F - C - G. The melody and rhythm below are original.
    chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]
    roots = [45, 41, 36, 43]
    melody = [
        [69, 72, 76, 72, 74, 72, 71, 67],
        [69, None, 72, 69, 67, 64, 67, None],
        [65, 69, 72, 69, 71, 69, 67, 64],
        [65, None, 64, 62, 60, 62, 64, None],
        [69, 72, 76, 79, 76, 72, 74, 76],
        [77, None, 76, 74, 72, 69, 72, None],
        [65, 69, 72, 76, 74, 72, 71, 69],
        [67, None, 64, 67, 69, 71, 72, None],
        [76, 79, 81, 79, 76, 72, 74, 76],
        [77, 76, 74, 72, 69, 72, 74, None],
        [72, 76, 79, 76, 74, 72, 69, 67],
        [65, 67, 69, 72, 71, 69, 67, None],
        [69, 72, 76, 79, 81, 79, 76, 72],
        [74, 72, 71, 69, 67, 64, 62, None],
        [65, 69, 72, 74, 76, 74, 72, 69],
        [67, 69, 71, 72, 69, 67, 64, None],
    ]
    step = beat / 2
    for bar in range(bars):
        chord = chords[bar % 4]
        root = roots[bar % 4]
        bar_start = int(bar * 4 * beat * SAMPLE_RATE)
        # melody (last 16 bars reuse the first 16 with a softer octave layer)
        pattern = melody[bar % len(melody)]
        for i, note in enumerate(pattern):
            if note is None:
                continue
            if bar >= 16:
                note += 0  # same register; the arp adds movement
            start = bar_start + int(i * step * SAMPLE_RATE)
            _render_note(lead, start, step * 0.92, _midi_freq(note), 0.22, "square", 0.005, 0.05)
            if bar >= 16 and i % 2 == 0:
                _render_note(lead, start, step * 0.9, _midi_freq(note + 12), 0.05, "triangle", 0.005, 0.04)
        # walking bass on each beat
        for i, note in enumerate([root, root + 7, root + 12, root + 7]):
            start = bar_start + int(i * beat * SAMPLE_RATE)
            _render_note(bass, start, beat * 0.62, _midi_freq(note), 0.17, "triangle", 0.004, 0.04)
        # chord arpeggio in eighths
        for i in range(8):
            note = chord[i % 3] + (12 if i >= 6 else 0)
            start = bar_start + int(i * step * SAMPLE_RATE)
            _render_note(arp, start, step * 0.55, _midi_freq(note), 0.07, "square", 0.003, 0.03)
        # drums
        for i in range(4):
            at = bar_start + int(i * beat * SAMPLE_RATE)
            if i in (0, 2):
                _render_drum(drums, at, "kick")
            else:
                _render_drum(drums, at, "snare")
        for i in range(8):
            _render_drum(drums, bar_start + int(i * step * SAMPLE_RATE), "hat")

    mixed = [0] * total
    for i in range(total):
        v = lead[i] + arp[i] + bass[i] + drums[i]
        # gentle edge fade for a seamless loop
        edge = min(1.0, i / 600.0, (total - i) / 600.0)
        mixed[i] = int(32767 * max(-0.98, min(0.98, v)) * max(0.0, edge))
    _write_wav("audio/music/roadster_theme.wav", mixed, manifest,
               "Original 8-bit background theme (no vocals, no copyrighted samples)", loop=True)
    # Also expose it under a stable key for the audio module.
    manifest["assets"].append({
        "key": "music_roadster", "file": "audio/music/roadster_theme.wav",
        "category": "music", "duration": round(total / SAMPLE_RATE, 2),
        "loop": True, "original": True, "version": 1,
        "usage": "Original 8-bit background music for JETRO RPG",
    })

def generate_audio(manifest: dict):
    click = _tone(880, 0.05, 0.18, "square")
    _write_wav("audio/effects/ui_click.wav", click, manifest, "UI button click")
    step = _mix(_noise(0.05, 0.10), _tone(120, 0.04, 0.10, "triangle"))
    _write_wav("audio/effects/footstep.wav", step, manifest, "Character footstep")
    quest = _mix(_tone(523, 0.12, 0.22), [0] * int(SAMPLE_RATE * 0.08) + _tone(659, 0.12, 0.22),
                 [0] * int(SAMPLE_RATE * 0.16) + _tone(784, 0.20, 0.22))
    _write_wav("audio/effects/quest_complete.wav", quest, manifest, "Quest completion")
    level = _mix(*[
        [0] * int(SAMPLE_RATE * 0.09 * i) + _tone(f, 0.18, 0.24, "square")
        for i, f in enumerate([523, 659, 784, 1047, 1319])
    ])
    _write_wav("audio/effects/level_up.wav", level, manifest, "Level up")
    purchase = _mix(_tone(1047, 0.06, 0.20), [0] * int(SAMPLE_RATE * 0.05) + _tone(1319, 0.10, 0.20))
    _write_wav("audio/effects/purchase.wav", purchase, manifest, "Item purchase")
    equip = _mix(_tone(300, 0.12, 0.12, "triangle"), _noise(0.08, 0.06))
    _write_wav("audio/effects/equip.wav", equip, manifest, "Item equip")
    chat = _tone(740, 0.06, 0.16, "sine")
    _write_wav("audio/effects/chat.wav", chat, manifest, "Chat notification")
    emote = _mix(_tone(659, 0.07, 0.18), [0] * int(SAMPLE_RATE * 0.06) + _tone(880, 0.10, 0.18))
    _write_wav("audio/effects/emote.wav", emote, manifest, "Emote")

    # Original birthday fanfare (no copyrighted recording or sample).
    birthday_notes = [
        (523, 0.24), (659, 0.24), (784, 0.24), (1047, 0.50), (0, 0.08),
        (880, 0.20), (784, 0.20), (659, 0.20), (784, 0.56), (0, 0.08),
        (698, 0.22), (784, 0.22), (880, 0.22), (1047, 0.58), (0, 0.08),
        (1175, 0.20), (1047, 0.20), (880, 0.20), (784, 0.72), (0, 0.10),
    ]
    birthday = []
    for freq, dur in birthday_notes:
        if not freq:
            birthday.extend([0] * int(SAMPLE_RATE * dur))
            continue
        birthday.extend(_tone(freq, dur, 0.22, "square"))
        birthday.extend([0] * int(SAMPLE_RATE * 0.035))
    _write_wav("audio/effects/birthday.wav", birthday, manifest, "Birthday celebration jingle")

    # ambient loops: quiet synthetic city / room tone, no copyrighted samples
    for name, base, noise_vol, dur, extra in [
        ("city", 96, 0.035, 10.0, [220, 330]),
        ("academy", 0, 0.015, 8.0, [174, 261]),
        ("guild", 0, 0.018, 8.0, [196, 294]),
        ("shopping", 0, 0.020, 8.0, [220, 349]),
        ("arcade", 0, 0.025, 8.0, [262, 392, 523]),
        ("legends", 0, 0.018, 8.0, [196, 262]),
        ("executive", 0, 0.012, 8.0, [147, 220]),
    ]:
        n = int(SAMPLE_RATE * dur)
        rng = random.Random(hash(name) & 0xFFFF)
        samples = []
        for i in range(n):
            t = i / SAMPLE_RATE
            val = 0.0
            if base:
                val += 0.05 * math.sin(math.tau * base * t / 2)
            for f in extra:
                val += 0.018 * math.sin(math.tau * f * t) * (0.6 + 0.4 * math.sin(math.tau * t / dur))
            val += noise_vol * (rng.random() * 2 - 1)
            # fade loop edges
            edge = min(1.0, i / 800, (n - i) / 800)
            samples.append(int(32767 * val * edge))
        _write_wav(f"audio/ambient/{name}.wav", samples, manifest, "Ambient loop", loop=True)


# ---------------------------------------------------------------------------
# Maps
# ---------------------------------------------------------------------------
WORLD_LAYOUT = {
    "academy": (0, 0),
    "guild": (80, 0),
    "shopping": (80, 30),
    "plaza": (10, 30),
    "arcade": (0, 70),
    "legends": (30, 70),
    "hq_lobby": (60, 70),
    "executive": (94, 70),
    "dirut": (94, 100),
}


def compose_world(maps: dict) -> dict:
    """Stitch every room into one shared world map with district offsets."""
    width = 126
    height = 122
    ground = [[0 for _ in range(width)] for _ in range(height)]
    collision = [[0 for _ in range(width)] for _ in range(height)]
    objects = []
    portals = []
    npcs = []
    zones = {}
    world_spawns = {}

    for key, room in maps.items():
        ox, oy = WORLD_LAYOUT[key]
        spawn = room.get("spawn") or {"x": 1, "y": 1}
        world_spawns[key] = [ox + int(spawn.get("x", 1)), oy + int(spawn.get("y", 1))]
        zones[key] = {
            "x": ox, "y": oy, "w": room["width"], "h": room["height"],
            "name": room["name"],
        }

    for key, room in maps.items():
        ox, oy = WORLD_LAYOUT[key]
        for y, row in enumerate(room.get("ground") or []):
            for x, tile in enumerate(row):
                if tile:
                    ground[oy + y][ox + x] = tile
        for y, row in enumerate(room.get("collision") or []):
            for x, cell in enumerate(row):
                if cell:
                    collision[oy + y][ox + x] = 1
        for obj in room.get("objects") or []:
            item = copy.deepcopy(obj)
            item["id"] = f"{key}_{obj.get('id', 'object')}"
            item["x"] = ox + int(obj.get("x", 0))
            item["y"] = oy + int(obj.get("y", 0))
            item["blocked"] = [
                [ox + int(cell[0]), oy + int(cell[1])]
                for cell in obj.get("blocked") or []
            ]
            for cell in item["blocked"]:
                if 0 <= cell[1] < height and 0 <= cell[0] < width:
                    collision[cell[1]][cell[0]] = 1
            objects.append(item)
        for npc in room.get("npcs") or []:
            item = copy.deepcopy(npc)
            item["id"] = f"{key}_{npc.get('id', 'npc')}"
            item["x"] = ox + int(npc.get("x", 0))
            item["y"] = oy + int(npc.get("y", 0))
            npcs.append(item)
        for portal in room.get("portals") or []:
            item = copy.deepcopy(portal)
            item["id"] = f"{key}_{portal.get('id', 'portal')}"
            item["x"] = ox + int(portal.get("x", 0))
            item["y"] = oy + int(portal.get("y", 0))
            target = portal.get("to")
            if target in world_spawns:
                item["spawn"] = list(world_spawns[target])
            portals.append(item)

    return {
        "id": "world",
        "name": "Jetro City",
        "subtitle": "Shared World",
        "width": width,
        "height": height,
        "tileWidth": TILE_W,
        "tileHeight": TILE_H,
        "ground": ground,
        "collision": collision,
        "objects": objects,
        "portals": portals,
        "spawn": {"x": world_spawns["plaza"][0], "y": world_spawns["plaza"][1], "direction": "S"},
        "npcs": npcs,
        "ambient": "city",
        "camera": {"zoom": 1.45},
        "intro": "Jetro City dalam satu peta. Semua Roadster online berada di dunia yang sama; gate memindahkanmu antar distrik.",
        "interactRadius": 2.2,
        "zones": zones,
        "worldSpawns": world_spawns,
    }


def generate_maps(manifest: dict, content: dict):
    maps = {
        "plaza": build_plaza(),
        "academy": build_academy(),
        "guild": build_guild(),
        "shopping": build_shopping(),
        "arcade": build_arcade(),
        "legends": build_legends(),
        "hq_lobby": build_hq_lobby(),
        "executive": build_executive(),
        "dirut": build_dirut(),
    }
    world = compose_world(maps)
    maps["world"] = world
    content["worldSpawns"] = world["worldSpawns"]
    content["worldZones"] = world["zones"]
    for key, room in maps.items():
        path = ASSETS / "environments" / "maps" / f"{key}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(room, separators=(",", ":")), encoding="utf-8")
        manifest["assets"].append({
            "key": f"map_{key}", "file": f"environments/maps/{key}.json",
            "category": "map", "width": room["width"], "height": room["height"],
            "tileWidth": room["tileWidth"], "tileHeight": room["tileHeight"],
            "version": 1, "usage": "Isometric room tilemap and interactions",
        })
        content["rooms"].append({
            "id": key,
            "name": room["name"],
            "subtitle": room["subtitle"],
            "width": room["width"],
            "height": room["height"],
            "spawn": room["spawn"],
            "ambient": room["ambient"],
            "cameraZoom": room["camera"]["zoom"],
            "intro": room["intro"],
            "minRank": 1 if key == "world" else 9 if key == "dirut" else 5 if key == "executive" else 1,
            "kind": "executive" if key in ("executive", "dirut") else "public",
            "map": f"environments/maps/{key}.json",
        })


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    manifest = {
        "schemaVersion": 1,
        "name": "JETRO RPG: Roadster Chronicles",
        "generatedBy": "scripts/generate_rpg_assets.py",
        "tile": {"width": TILE_W, "height": TILE_H, "ratio": "2:1"},
        "character": {"frameWidth": FRAME_W, "frameHeight": FRAME_H, "anchor": {"x": 16, "y": 45},
                      "directions": ["S", "N", "E", "W"], "animations": CHARACTER_ANIMATIONS,
                      "layers": ["back", "base", "bottom", "shoes", "top", "face", "hair", "hat", "face_acc"]},
        "assets": [],
    }
    generate_characters(manifest)
    generate_environment(manifest)
    generate_ui(manifest)
    generate_effects(manifest)
    generate_audio(manifest)
    generate_music(manifest)
    generate_maps(manifest, CONTENT)
    CONTENT["generatedAt"] = "2026-12-13"
    (ASSETS / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    (ASSETS / "content.json").write_text(json.dumps(CONTENT, indent=2), encoding="utf-8")
    print(f"Generated {len(manifest['assets'])} assets.")
    print(f"Character frames: {TOTAL_FRAMES} per sheet ({len(SHEETS)} layer groups).")
    print(f"Rooms: {len(CONTENT['rooms'])}, items: {len(CONTENT['items'])}, quests: {len(CONTENT['quests'])}.")


if __name__ == "__main__":
    main()
