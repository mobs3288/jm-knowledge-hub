"""Procedural isometric world assets for JETRO RPG.

The output is intentionally tile-based: ground tiles, reusable object sprites,
and JSON maps.  The Jasa Marga headquarters is an original pixel-art
interpretation built from the supplied architectural reference, and uses the
untouched official emblem asset.
"""
from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

from rpg_art_core import (
    G1,
    G2,
    G3,
    G4,
    INK,
    INK_SOFT,
    WHITE,
    Iso,
    draw_text,
    face_quad,
    iso_box,
    iso_window,
    mix,
    polygon_shadow,
    rect,
    rgb,
    shade,
    text_width,
)

TILE_W = 64
TILE_H = 32
TILE_ATLAS_COLS = 4
TILE_ATLAS_ROWS = 4
TILE_NAMES = [
    "void", "grass", "grass_dark", "pavement", "pavement_alt", "plaza",
    "plaza_accent", "road", "road_line", "crosswalk", "water", "wood",
    "interior", "carpet_blue", "carpet_yellow", "soil",
]
TILE_ID = {name: i for i, name in enumerate(TILE_NAMES)}


# ---------------------------------------------------------------------------
# Ground tiles
# ---------------------------------------------------------------------------
def _diamond_mask():
    mask = Image.new("L", (TILE_W, TILE_H), 0)
    d = ImageDraw.Draw(mask)
    d.polygon([(TILE_W // 2, 0), (TILE_W - 1, TILE_H // 2 - 1), (TILE_W // 2, TILE_H - 1), (0, TILE_H // 2 - 1)], fill=255)
    return mask


MASK = _diamond_mask()


def _speckle(img, color, count, rng, area=(0, 0, TILE_W, TILE_H)):
    d = ImageDraw.Draw(img)
    for _ in range(count):
        x = rng.randint(area[0], area[2] - 1)
        y = rng.randint(area[1], area[3] - 1)
        d.point((x, y), fill=color)


def render_tile(name: str, index: int) -> Image.Image:
    img = Image.new("RGBA", (TILE_W, TILE_H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rng = random.Random(1000 + index)
    if name in ("void",):
        return img
    base = {
        "grass": (126, 190, 98, 255),
        "grass_dark": (94, 156, 78, 255),
        "pavement": (203, 208, 218, 255),
        "pavement_alt": (186, 193, 205, 255),
        "plaza": (226, 222, 208, 255),
        "plaza_accent": (214, 186, 118, 255),
        "road": (82, 88, 98, 255),
        "road_line": (82, 88, 98, 255),
        "crosswalk": (82, 88, 98, 255),
        "water": (78, 158, 196, 210),
        "wood": (166, 122, 82, 255),
        "interior": (220, 218, 212, 255),
        "carpet_blue": (37, 74, 128, 255),
        "carpet_yellow": (190, 150, 72, 255),
        "soil": (104, 82, 64, 255),
    }[name]
    d.polygon([(TILE_W // 2, 0), (TILE_W - 1, TILE_H // 2 - 1), (TILE_W // 2, TILE_H - 1), (0, TILE_H // 2 - 1)], fill=base)

    if name in ("grass", "grass_dark"):
        _speckle(img, shade(base, 0.82), 45, rng)
        _speckle(img, shade(base, 1.15), 35, rng)
        # small tufts
        for _ in range(4):
            x = rng.randint(14, 46)
            y = rng.randint(10, 23)
            d.line([(x, y), (x, y - 2)], fill=shade(base, 0.72))
    elif name in ("pavement", "pavement_alt"):
        # paving joints aligned with the iso grid
        for k in range(-2, 3):
            x0 = TILE_W // 2 + k * 16
            d.line([(x0, 0), (x0 + TILE_W // 2, TILE_H // 2 - 1)], fill=shade(base, 0.9))
            d.line([(x0, TILE_H - 1), (x0 - TILE_W // 2, TILE_H // 2)], fill=shade(base, 1.06))
        _speckle(img, shade(base, 0.94), 20, rng)
    elif name == "plaza":
        # large warm stone slabs
        for k in range(-2, 3):
            x0 = TILE_W // 2 + k * 22
            d.line([(x0, 0), (x0 + TILE_W // 2, TILE_H // 2 - 1)], fill=shade(base, 0.91))
        _speckle(img, shade(base, 1.05), 24, rng)
        # subtle yellow inlay at the plaza heart
        d.line([(16, 15), (33, 7)], fill=(210, 178, 96, 90))
        d.line([(33, 7), (50, 15)], fill=(210, 178, 96, 90))
    elif name == "plaza_accent":
        d.polygon([(TILE_W // 2, 4), (TILE_W - 5, TILE_H // 2 - 1), (TILE_W // 2, TILE_H - 5), (5, TILE_H // 2 - 1)],
                  fill=(231, 198, 112, 255))
        d.line([(TILE_W // 2, 7), (TILE_W - 8, TILE_H // 2 - 1), (TILE_W // 2, TILE_H - 8), (8, TILE_H // 2 - 1), (TILE_W // 2, 7)],
               fill=(255, 244, 208, 180))
    elif name == "road":
        _speckle(img, (68, 72, 80, 255), 40, rng)
        _speckle(img, (102, 108, 118, 255), 22, rng)
    elif name == "road_line":
        _speckle(img, (68, 72, 80, 255), 30, rng)
        # lane dashes follow the x axis of the iso tile
        d.line([(14, 7), (29, 14)], fill=(238, 236, 216, 235), width=2)
        d.line([(35, 18), (50, 25)], fill=(238, 236, 216, 235), width=2)
    elif name == "crosswalk":
        _speckle(img, (68, 72, 80, 255), 20, rng)
        for offset in (-18, -6, 6, 18):
            d.polygon([(TILE_W // 2 + offset, 3), (TILE_W // 2 + offset + 5, 3), (TILE_W // 2 + offset + 5 + TILE_W // 2 - 6, TILE_H // 2 - 1), (TILE_W // 2 + offset + TILE_W // 2 - 6, TILE_H // 2 - 1)],
                      fill=(240, 238, 224, 220))
    elif name == "water":
        d.polygon([(TILE_W // 2, 0), (TILE_W - 1, TILE_H // 2 - 1), (TILE_W // 2, TILE_H - 1), (0, TILE_H // 2 - 1)], fill=(74, 147, 186, 235))
        for k in range(3):
            y = 8 + k * 6
            d.line([(18 + k * 3, y), (44 - k * 2, y + 3)], fill=(176, 230, 246, 150))
    elif name == "wood":
        for k in range(0, TILE_W, 13):
            d.line([(k, 0), (k + 10, TILE_H)], fill=shade(base, 0.96))
        _speckle(img, shade(base, 0.9), 8, rng)
    elif name == "interior":
        for k in range(-2, 3):
            x0 = TILE_W // 2 + k * 16
            d.line([(x0, 0), (x0 + TILE_W // 2, TILE_H // 2 - 1)], fill=(214, 212, 206, 255))
            d.line([(x0, TILE_H - 1), (x0 - TILE_W // 2, TILE_H // 2)], fill=(236, 234, 228, 255))
    elif name == "carpet_blue":
        _speckle(img, (48, 92, 150, 255), 12, rng)
        _speckle(img, (62, 110, 168, 255), 6, rng)
    elif name == "carpet_yellow":
        _speckle(img, (170, 134, 64, 255), 10, rng)
    elif name == "soil":
        _speckle(img, (78, 60, 48, 255), 35, rng)
        _speckle(img, (132, 104, 78, 255), 18, rng)

    # clip to diamond so edges stay crisp
    out = Image.new("RGBA", (TILE_W, TILE_H), (0, 0, 0, 0))
    out.paste(img, (0, 0), MASK)
    # edge line
    edge = ImageDraw.Draw(out)
    # Opaque seam in the tile's own colour. A semi-transparent seam left
    # 1px gaps between diamonds, which showed the page background as a black
    # grid at every zoom level.
    edge.line([(TILE_W // 2, 0), (TILE_W - 1, TILE_H // 2 - 1), (TILE_W // 2, TILE_H - 1), (0, TILE_H // 2 - 1), (TILE_W // 2, 0)],
              fill=shade(base, 0.93))
    return out


def render_tileset() -> Image.Image:
    atlas = Image.new("RGBA", (TILE_ATLAS_COLS * TILE_W, TILE_ATLAS_ROWS * TILE_H), (0, 0, 0, 0))
    for i, name in enumerate(TILE_NAMES):
        tile = render_tile(name, i)
        atlas.alpha_composite(tile, ((i % TILE_ATLAS_COLS) * TILE_W, (i // TILE_ATLAS_COLS) * TILE_H))
    return atlas


# ---------------------------------------------------------------------------
# Object drawing helpers
# ---------------------------------------------------------------------------
def new_obj(w, h):
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def object_shadow(draw, cx, cy, rx, ry, alpha=40):
    draw.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=(20, 30, 26, alpha))


def window_grid(draw, iso, axis, fixed, a0, a1, z0, z1, cols, rows, glass=(104, 158, 194, 255)):
    dw = (a1 - a0) / cols
    dh = (z1 - z0) / rows
    for c in range(cols):
        for r in range(rows):
            iso_window(draw, iso, axis, fixed, a0 + c * dw + 0.03, a0 + (c + 1) * dw - 0.03,
                       z0 + r * dh + 2, z0 + (r + 1) * dh - 2, glass, frame_color=(228, 230, 232, 255), inset=0.03)


def iso_slab(draw, iso, x0, y0, x1, y1, z0, z1, top, left, right, outline=INK):
    """Draw a floating isometric slab between two heights (no ground faces)."""
    front_l = iso.pt(x0, y1, z0)
    front_r = iso.pt(x1, y1, z0)
    top_l = iso.pt(x0, y1, z1)
    top_r = iso.pt(x1, y1, z1)
    back_l = iso.pt(x0, y0, z1)
    back_r = iso.pt(x1, y0, z1)
    # underside, left face (+y), right face (+x), top
    draw.polygon([front_l, front_r, iso.pt(x1, y0, z0), iso.pt(x0, y0, z0)], fill=shade(left, 0.7), outline=outline)
    draw.polygon([front_l, front_r, top_r, top_l], fill=left, outline=outline)
    draw.polygon([front_r, iso.pt(x1, y0, z0), back_r, top_r], fill=right, outline=outline)
    draw.polygon([top_l, top_r, back_r, back_l], fill=top, outline=outline)


def paste_on_face(img, panel, iso, axis, fixed, a0, a1, z0, z1):
    """Map a flat panel onto a vertical isometric face (no camera-facing paste)."""
    w, h = panel.size
    if w <= 0 or h <= 0:
        return
    if axis == "x":
        # The x-face runs from back to front; flip the source so text still
        # reads left-to-right instead of mirroring.
        panel = panel.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if axis == "y":
        A = iso.pt(a0, fixed, z1)
        B = iso.pt(a1, fixed, z1)
        D = iso.pt(a0, fixed, z0)
    else:
        A = iso.pt(fixed, a0, z1)
        B = iso.pt(fixed, a1, z1)
        D = iso.pt(fixed, a0, z0)
    Ux = (B[0] - A[0]) / w
    Uy = (B[1] - A[1]) / w
    Vx = (D[0] - A[0]) / h
    Vy = (D[1] - A[1]) / h
    det = Ux * Vy - Uy * Vx
    if abs(det) < 1e-6:
        return
    # U and V are already per source pixel, so the inverse coefficients are
    # in source pixels too. Multiplying by w/h again was making every panel
    # sample outside its bitmap.
    a = Vy / det
    b = -Vx / det
    c = (-Vy * A[0] + Vx * A[1]) / det
    d = -Uy / det
    e = Ux / det
    f = (Uy * A[0] - Ux * A[1]) / det
    warped = panel.transform(img.size, Image.AFFINE, (a, b, c, d, e, f), resample=Image.Resampling.NEAREST)
    img.alpha_composite(warped)


def mounted_panel(img, d, iso, x0, x1, y, z0, z1, panel, frame=(40, 44, 54, 255), inset=0.06):
    """Frame + panel physically mounted on a front isometric face."""
    d.polygon(face_quad(iso, "y", y, x0, x1, z0, z1), fill=frame, outline=INK)
    paste_on_face(img, panel, iso, "y", y + 0.002, x0 + inset, x1 - inset, z0 + 2, z1 - 2)


def crosswalk_decal() -> Image.Image:
    """A flat ground decal that reads as one coherent zebra crossing."""
    w, h = 400, 230
    img, d = new_obj(w, h)
    iso = Iso(200, 116)
    for i in range(6):
        y0 = -1.9 + i * 0.63
        y1 = y0 + 0.32
        quad = [
            iso.pt(-2.7, y0, 0), iso.pt(2.7, y0, 0),
            iso.pt(2.7, y1, 0), iso.pt(-2.7, y1, 0),
        ]
        d.polygon(quad, fill=(238, 240, 232, 225))
    return img


def mounted_panel_x(img, d, iso, y0, y1, x, z0, z1, panel, frame=(40, 44, 54, 255), inset=0.06):
    """Frame + panel mounted on a right-side isometric face."""
    d.polygon(face_quad(iso, "x", x, y0, y1, z0, z1), fill=frame, outline=INK)
    paste_on_face(img, panel, iso, "x", x + 0.002, y0 + inset, y1 - inset, z0 + 2, z1 - 2)


def guild_banner_frame() -> Image.Image:
    """Two stone pillars and a crossbeam used as the guild banner mount."""
    w, h = 320, 240
    img, d = new_obj(w, h)
    iso = Iso(160, 200)
    object_shadow(d, 160, 226, 92, 13, 42)
    for x in (-2.0, 2.0):
        iso_box(d, iso, x - 0.18, -0.18, x + 0.18, 0.18, 8, (92, 96, 108, 255), (68, 72, 84, 255), (50, 54, 64, 255))
        iso_box(d, iso, x - 0.14, -0.14, x + 0.14, 0.14, 128, (204, 198, 184, 255), (174, 168, 154, 255), (142, 136, 124, 255))
        iso_box(d, iso, x - 0.22, -0.22, x + 0.22, 0.22, 6, (245, 194, 32, 255), (204, 152, 20, 255), (166, 120, 14, 255))
    # Crossbeam and gold finials.
    iso_box(d, iso, -2.25, -0.16, 2.25, 0.16, 120, (214, 208, 194, 255), (182, 176, 162, 255), (148, 142, 130, 255))
    iso_box(d, iso, -2.3, -0.2, 2.3, 0.2, 6, (245, 194, 32, 255), (204, 152, 20, 255), (166, 120, 14, 255))
    for x in (-2.05, 2.05):
        px, py = iso.pt(x, 0, 128)
        d.ellipse([px - 9, py - 7, px + 9, py + 1], fill=(245, 194, 32, 255), outline=INK)
    # Small mounting hooks so the cloth reads as hanging from the beam.
    for x in (-1.5, -0.75, 0.75, 1.5):
        px, py = iso.pt(x, 0, 118)
        d.line([(px, py), (px, py + 7)], fill=(72, 64, 54, 255), width=2)
    return img

def portal_sprite(label, subtitle, color, kind="gate"):
    """A compact isometric gateway for an outside destination."""
    w, h = 220, 230
    img, d = new_obj(w, h)
    iso = Iso(110, 198)
    object_shadow(d, 110, 214, 54, 11, 38)
    base = (206, 200, 186, 255) if kind != "lift" else (154, 160, 172, 255)
    iso_box(d, iso, -1.3, -0.5, 1.3, 0.5, 7, base,
            shade(base, 0.84), shade(base, 0.72))
    if kind == "lift":
        for x in (-1.08, 1.08):
            iso_box(d, iso, x - 0.14, -0.2, x + 0.14, 0.2, 76,
                    (190, 196, 206, 255), (150, 156, 168, 255), (116, 122, 134, 255))
        iso_box(d, iso, -1.22, -0.2, 1.22, 0.2, 80,
                (206, 212, 220, 255), (166, 172, 184, 255), (132, 138, 150, 255))
        d.polygon(face_quad(iso, "y", 0.21, -0.9, 0.9, 9, 72), fill=(38, 44, 56, 255), outline=INK)
        for x in (-0.45, 0.45):
            d.polygon(face_quad(iso, "y", 0.211, x - 0.41, x + 0.41, 11, 70),
                      fill=(138, 146, 162, 255), outline=INK)
            d.line([iso.pt(x, 0.212, 16), iso.pt(x, 0.212, 64)], fill=(204, 212, 224, 255), width=2)
        d.line([iso.pt(0, 0.213, 10), iso.pt(0, 0.213, 70)], fill=(24, 28, 38, 255), width=3)
    else:
        for x in (-1.02, 1.02):
            iso_box(d, iso, x - 0.15, -0.2, x + 0.15, 0.2, 78,
                    (222, 216, 202, 255), (190, 184, 170, 255), (156, 150, 138, 255))
            iso_box(d, iso, x - 0.2, -0.24, x + 0.2, 0.24, 7, color, shade(color, 0.8), shade(color, 0.64))
        iso_box(d, iso, -1.2, -0.2, 1.2, 0.2, 80,
                (230, 224, 210, 255), (198, 192, 178, 255), (164, 158, 146, 255))
        # Open, glowing portal plane between the pillars.
        d.polygon(face_quad(iso, "y", 0.21, -0.88, 0.88, 8, 72), fill=(22, 30, 42, 255), outline=INK)
        for x in (-0.68, -0.34, 0.0, 0.34, 0.68):
            d.line([iso.pt(x, 0.212, 13), iso.pt(x, 0.212, 69)], fill=shade(color, 1.12), width=2)
        for z in (20, 36, 52, 66):
            d.line([iso.pt(-0.84, 0.213, z), iso.pt(0.84, 0.213, z)], fill=shade(color, 0.8), width=1)
        d.line([iso.pt(-0.84, 0.214, 10), iso.pt(0.84, 0.214, 10)], fill=shade(color, 1.25), width=2)
        for x in (-1.02, 1.02):
            px, py = iso.pt(x, 0.2, 82)
            d.ellipse([px - 5, py - 5, px + 5, py + 3], fill=(245, 194, 32, 255), outline=INK)
    panel = Image.new("RGBA", (180, 44), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 179, 43], fill=color, outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 174, 38], fill=shade(color, 0.7), outline=(255, 240, 180, 255))
    label_x = max(8, (180 - 12 * len(str(label))) // 2)
    sub_x = max(8, (180 - 6 * len(str(subtitle))) // 2)
    draw_text(pd, (label_x, 6), label, (255, 255, 255, 255), 2)
    draw_text(pd, (sub_x, 26), subtitle, (255, 232, 150, 255), 1)
    mounted_panel(img, d, iso, -1.05, 1.05, 0.22, 86, 112, panel,
                  frame=(238, 230, 208, 255), inset=0.03)
    return img


def portal_door(label, subtitle, color, kind="wood"):
    """An interior exit door/lift, visually distinct from the outside gates."""
    w, h = 220, 226
    img, d = new_obj(w, h)
    iso = Iso(110, 196)
    object_shadow(d, 110, 212, 52, 11, 36)
    base = (194, 188, 174, 255)
    iso_box(d, iso, -1.25, -0.5, 1.25, 0.5, 6, base,
            shade(base, 0.84), shade(base, 0.72))
    frame = (218, 210, 194, 255) if kind != "lift" else (186, 192, 202, 255)
    iso_box(d, iso, -1.25, -0.22, -0.95, 0.22, 78,
            frame, shade(frame, 0.84), shade(frame, 0.7))
    iso_box(d, iso, 0.95, -0.22, 1.25, 0.22, 78,
            frame, shade(frame, 0.84), shade(frame, 0.7))
    iso_box(d, iso, -1.25, -0.22, 1.25, 0.22, 78,
            frame, shade(frame, 0.84), shade(frame, 0.7))
    face = face_quad(iso, "y", 0.23, -0.95, 0.95, 8, 76)
    if kind == "lift":
        d.polygon(face, fill=(46, 52, 64, 255), outline=INK)
        for x in (-0.47, 0.47):
            d.polygon(face_quad(iso, "y", 0.231, x - 0.43, x + 0.43, 10, 74),
                      fill=(146, 154, 170, 255), outline=INK)
        d.line([iso.pt(0, 0.232, 10), iso.pt(0, 0.232, 74)], fill=(24, 28, 38, 255), width=3)
        p0 = iso.pt(0.72, 0.24, 44)
        p1 = iso.pt(0.86, 0.24, 54)
        d.ellipse([min(p0[0], p1[0]), min(p0[1], p1[1]), max(p0[0], p1[0]), max(p0[1], p1[1])], fill=(245, 194, 32, 255), outline=INK)
    elif kind == "glass":
        d.polygon(face, fill=(66, 104, 132, 255), outline=INK)
        for x in (-0.95, 0.0, 0.95):
            d.line([iso.pt(x, 0.231, 8), iso.pt(x, 0.231, 76)], fill=(196, 212, 224, 255), width=2)
        d.line([iso.pt(-0.95, 0.232, 44), iso.pt(0.95, 0.232, 44)], fill=(196, 212, 224, 255), width=2)
        for x in (-0.1, 0.1):
            d.line([iso.pt(x, 0.233, 30), iso.pt(x, 0.233, 52)], fill=(232, 238, 244, 255), width=2)
    elif kind == "neon":
        d.polygon(face, fill=(28, 26, 44, 255), outline=INK)
        for x in (-0.8, 0.8):
            d.line([iso.pt(x, 0.231, 12), iso.pt(x, 0.231, 72)], fill=color, width=3)
        d.line([iso.pt(-0.8, 0.232, 72), iso.pt(0.8, 0.232, 72)], fill=shade(color, 1.2), width=3)
        d.line([iso.pt(-0.8, 0.232, 24), iso.pt(0.8, 0.232, 24)], fill=shade(color, 0.8), width=2)
    elif kind == "stone":
        d.polygon(face, fill=(104, 100, 92, 255), outline=INK)
        for z in (24, 40, 56):
            d.line([iso.pt(-0.95, 0.231, z), iso.pt(0.95, 0.231, z)], fill=(138, 132, 120, 255), width=1)
        d.line([iso.pt(0, 0.232, 8), iso.pt(0, 0.232, 76)], fill=(148, 142, 130, 255), width=1)
    else:
        d.polygon(face, fill=(92, 60, 40, 255), outline=INK)
        for x in (-0.46, 0.46):
            d.polygon(face_quad(iso, "y", 0.231, x - 0.38, x + 0.38, 16, 44),
                      fill=(112, 74, 48, 255), outline=(54, 36, 26, 255))
        d.line([iso.pt(0, 0.232, 8), iso.pt(0, 0.232, 76)], fill=(54, 36, 26, 255), width=3)
        for x in (-0.12, 0.12):
            p0 = iso.pt(x - 0.05, 0.24, 42)
            p1 = iso.pt(x + 0.05, 0.24, 50)
            d.ellipse([min(p0[0], p1[0]), min(p0[1], p1[1]), max(p0[0], p1[0]), max(p0[1], p1[1])], fill=(238, 196, 92, 255), outline=INK)
    # EXIT sign above the door.
    panel = Image.new("RGBA", (180, 48), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 179, 47], fill=color, outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 174, 42], fill=shade(color, 0.7), outline=(255, 240, 180, 255))
    label_x = max(8, (180 - 12 * len(str(label))) // 2)
    sub_x = max(8, (180 - 6 * len(str(subtitle))) // 2)
    draw_text(pd, (label_x, 6), label, (255, 255, 255, 255), 2)
    draw_text(pd, (sub_x, 28), subtitle, (255, 232, 150, 255), 1)
    mounted_panel(img, d, iso, -1.1, 1.1, 0.24, 82, 108, panel,
                  frame=(238, 230, 208, 255), inset=0.03)
    return img


def tree(variant: int = 0) -> Image.Image:
    img, d = new_obj(112, 142)
    cx, cy = 56, 128
    object_shadow(d, cx, cy, 26, 9, 44)
    rng = random.Random(20 + variant)
    trunk = (96, 68, 44, 255)
    d.polygon([(cx - 3, cy), (cx + 3, cy), (cx + 2, cy - 40), (cx - 2, cy - 40)], fill=trunk, outline=INK)
    d.line([(cx, cy - 4), (cx, cy - 38)], fill=(132, 96, 62, 255))
    greens = [(78, 150, 86, 255), (54, 122, 70, 255), (106, 174, 100, 255)]
    if variant == 0:
        clusters = [(-14, -44, 18), (12, -46, 20), (0, -62, 17), (-18, -62, 13), (18, -64, 13)]
    elif variant == 1:
        clusters = [(-18, -40, 16), (14, -42, 18), (0, -56, 18), (-20, -58, 11), (20, -60, 12), (0, -72, 12)]
    else:
        clusters = [(-12, -42, 14), (12, -44, 15), (0, -54, 16), (-16, -55, 10), (16, -58, 10), (0, -66, 10)]
    for i, (ox, oy, r) in enumerate(clusters):
        col = greens[(i + variant) % 3]
        d.ellipse([cx + ox - r, cy + oy - r, cx + ox + r, cy + oy + r], fill=col, outline=INK)
        d.ellipse([cx + ox - r + 3, cy + oy - r + 3, cx + ox + r - 7, cy + oy + r - 7], fill=shade(col, 1.12))
    for _ in range(12):
        x = cx + rng.randint(-22, 22)
        y = cy + rng.randint(-70, -36)
        d.point((x, y), fill=(150, 202, 120, 255))
    return img


def flowerbed(variant: int = 0) -> Image.Image:
    w, h = 150, 86
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 44)
    object_shadow(d, w // 2, 74, 44, 12, 35)
    iso_box(d, iso, -1.6, -1.0, 1.6, 1.0, 8, (124, 80, 62, 255), (96, 64, 50, 255), (78, 52, 42, 255))
    d.polygon(face_quad(iso, "y", 1.0, -1.5, 1.5, 8, 9), fill=(108, 74, 56, 255))
    colors = [(232, 96, 112, 255), (246, 190, 80, 255), (238, 238, 238, 255), (196, 112, 216, 255)]
    rng = random.Random(70 + variant)
    for _ in range(16):
        x = rng.uniform(-1.4, 1.4)
        y = rng.uniform(-0.8, 0.8)
        px, py = iso.pt(x, y, 10)
        col = colors[rng.randrange(len(colors))]
        d.line([(px, py), (px, py - 4)], fill=(56, 116, 62, 255))
        d.rectangle([px - 1, py - 6, px + 1, py - 4], fill=col, outline=INK)
    return img


def planter() -> Image.Image:
    w, h = 100, 78
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 42)
    object_shadow(d, w // 2, 68, 30, 9, 35)
    iso_box(d, iso, -1.1, -0.8, 1.1, 0.8, 15, (120, 122, 128, 255), (98, 100, 108, 255), (80, 82, 90, 255))
    d.polygon(face_quad(iso, "y", 0.8, -1.0, 1.0, 15, 16), fill=(88, 112, 70, 255))
    greens = [(84, 154, 92, 255), (64, 128, 78, 255)]
    for i, (x, y) in enumerate([(-0.6, -0.3), (0.3, -0.2), (0.0, 0.3), (0.7, 0.2)]):
        px, py = iso.pt(x, y, 17)
        r = 9 + (i % 2) * 2
        d.ellipse([px - r, py - r - 6, px + r, py + r - 6], fill=greens[i % 2], outline=INK)
        d.ellipse([px - r + 2, py - r - 4, px + r - 5, py + r - 10], fill=shade(greens[i % 2], 1.12))
    return img


def bench() -> Image.Image:
    w, h = 150, 92
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 48)
    object_shadow(d, w // 2, 82, 42, 10, 38)
    # legs
    for x, y in [(-1.1, -0.5), (1.1, -0.5), (-1.1, 0.6), (1.1, 0.6)]:
        px, py = iso.pt(x, y, 0)
        d.rectangle([px - 2, py - 14, px + 2, py], fill=(70, 72, 78, 255), outline=INK)
    # seat slats
    iso_box(d, iso, -1.3, -0.55, 1.3, 0.6, 9, (184, 122, 70, 255), (150, 94, 54, 255), (126, 78, 46, 255))
    for k in range(3):
        d.polygon(face_quad(iso, "y", -0.4 + k * 0.4, -1.25, 1.25, 9, 11), fill=(202, 140, 84, 255), outline=INK)
    # back rest
    iso_box(d, iso, -1.3, -0.75, 1.3, -0.55, 28, (188, 126, 74, 255), (156, 98, 58, 255), (132, 82, 48, 255))
    for k in range(3):
        d.polygon(face_quad(iso, "y", -0.55, -1.25, 1.25, 13 + k * 5, 16 + k * 5), fill=(208, 146, 88, 255), outline=INK)
    return img


def streetlight() -> Image.Image:
    w, h = 100, 180
    img, d = new_obj(w, h)
    iso = Iso(50, 160)
    object_shadow(d, 50, 166, 12, 4, 30)
    # A cylindrical pole is symmetric; the arm and lamp are isometric boxes.
    d.rectangle([48, 54, 52, 160], fill=(68, 72, 80, 255), outline=INK)
    d.rectangle([49, 56, 51, 158], fill=(118, 124, 134, 255))
    a = iso.pt(0, 0, 104)
    b = iso.pt(0.95, 0, 104)
    d.line([a, b], fill=(68, 72, 80, 255), width=3)
    iso_slab(d, iso, 0.75, -0.18, 1.15, 0.18, 100, 107, (240, 226, 168, 255), (222, 206, 148, 255), (196, 180, 126, 255))
    lx, ly = iso.pt(0.95, 0, 100)
    d.ellipse([lx - 14, ly - 8, lx + 14, ly + 8], fill=(255, 236, 160, 70))
    return img

def fountain() -> Image.Image:
    """Two-tier plaza fountain with a visible water basin."""
    w, h = 330, 225
    img, d = new_obj(w, h)
    iso = Iso(165, 108)
    object_shadow(d, 165, 196, 96, 20, 44)
    # stone basin
    iso_box(d, iso, -2.9, -1.8, 2.9, 1.8, 12, (224, 226, 230, 255), (192, 194, 202, 255), (164, 166, 176, 255))
    # carved rim
    iso_box(d, iso, -3.0, -1.9, 3.0, 1.9, 3, (238, 240, 242, 255), (206, 208, 214, 255), (180, 182, 190, 255))
    # water surface with a thick stone rim
    water = [iso.pt(-2.55, -1.5, 12), iso.pt(2.55, -1.5, 12), iso.pt(2.55, 1.5, 12), iso.pt(-2.55, 1.5, 12)]
    d.polygon(water, fill=(126, 134, 146, 255), outline=INK)
    inner = [iso.pt(-2.35, -1.32, 12), iso.pt(2.35, -1.32, 12), iso.pt(2.35, 1.32, 12), iso.pt(-2.35, 1.32, 12)]
    d.polygon(inner, fill=(66, 148, 186, 255), outline=(38, 96, 126, 255))
    for k in range(4):
        d.line([iso.pt(-1.8 + k * 0.25, -1.05, 12), iso.pt(1.0 + k * 0.25, 0.85, 12)], fill=(126, 202, 224, 170))
    # central pedestal and bowl
    iso_box(d, iso, -0.55, -0.55, 0.55, 0.55, 40, (232, 234, 238, 255), (198, 200, 208, 255), (172, 174, 184, 255))
    bx, by = iso.pt(0, 0, 40)
    d.ellipse([bx - 30, by - 12, bx + 30, by + 9], fill=(238, 240, 242, 255), outline=INK)
    d.ellipse([bx - 25, by - 9, bx + 25, by + 5], fill=(88, 164, 198, 255), outline=(46, 108, 138, 255))
    # upper tier
    iso_box(d, iso, -0.22, -0.22, 0.22, 0.22, 16, (238, 240, 240, 255), (206, 208, 212, 255), (180, 182, 188, 255))
    tx, ty = iso.pt(0, 0, 56)
    d.ellipse([tx - 14, ty - 6, tx + 14, ty + 4], fill=(240, 242, 244, 255), outline=INK)
    d.ellipse([tx - 10, ty - 4, tx + 10, ty + 2], fill=(108, 182, 212, 255))
    # jets and spray
    for dx in (-12, -4, 4, 12):
        d.line([(tx + dx, ty - 4), (tx + dx + dx // 3, ty - 22 - abs(dx) // 2)], fill=(188, 232, 246, 220), width=1)
        d.point([(tx + dx + dx // 3, ty - 23 - abs(dx) // 2)], fill=(236, 250, 255, 255))
    for k in range(8):
        ang = k * math.tau / 8
        d.ellipse([bx + math.cos(ang) * 34 - 2, by + 16 + math.sin(ang) * 9 - 1,
                   bx + math.cos(ang) * 34 + 2, by + 16 + math.sin(ang) * 9 + 2], fill=(168, 222, 238, 170))
    return img

def info_board() -> Image.Image:
    """Freestanding plaza board whose face follows the isometric plane."""
    w, h = 200, 170
    img, d = new_obj(w, h)
    iso = Iso(100, 104)
    object_shadow(d, 100, 148, 42, 10, 36)
    for x in (-1.05, 1.05):
        px, py = iso.pt(x, 0, 0)
        d.rectangle([px - 2, py - 62, px + 2, py], fill=(76, 80, 88, 255), outline=INK)
    # board frame on a vertical plane at y=0.08
    d.polygon(face_quad(iso, "y", 0.08, -1.25, 1.25, 42, 78), fill=(22, 56, 104, 255), outline=INK)
    panel = Image.new("RGBA", (240, 96), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 239, 95], fill=(38, 88, 150, 255), outline=(96, 148, 206, 255))
    draw_text(pd, (14, 10), "JETRO", (255, 226, 110, 255), 3)
    draw_text(pd, (14, 42), "INFO", (255, 255, 255, 255), 3)
    pd.rectangle([14, 74, 228, 84], fill=(245, 196, 32, 255))
    pd.rectangle([190, 8, 212, 28], fill=(246, 220, 112, 255), outline=(28, 26, 42, 255))
    paste_on_face(img, panel, iso, "y", 0.081, -1.18, 1.18, 46, 76)
    d.polygon(face_quad(iso, "y", 0.09, -1.3, 1.3, 76, 80), fill=(245, 196, 32, 255), outline=INK)
    return img


def photo_spot() -> Image.Image:
    """Photo arch for group screenshots and roleplay moments."""
    w, h = 230, 224
    img, d = new_obj(w, h)
    iso = Iso(115, 128)
    object_shadow(d, 115, 180, 62, 14, 40)
    # floor pad
    iso_box(d, iso, -2.0, -1.4, 2.0, 1.4, 3, (218, 214, 202, 255), (192, 188, 176, 255), (168, 164, 152, 255))
    # pillars
    for x in (-2.0, 2.0):
        iso_box(d, iso, x - 0.18, -0.18, x + 0.18, 0.18, 62, (44, 88, 148, 255), (30, 68, 122, 255), (24, 54, 100, 255))
        d.polygon(face_quad(iso, "y", 0.18, x - 0.16, x + 0.16, 58, 62), fill=(245, 196, 32, 255), outline=INK)
    # top beam
    iso_slab(d, iso, -1.9, -0.24, 1.9, 0.24, 60, 72, (56, 104, 162, 255), (40, 82, 136, 255), (30, 64, 112, 255))
    d.polygon(face_quad(iso, "y", 0.24, -1.85, 1.85, 62, 70), fill=(245, 196, 32, 255), outline=INK)
    panel = Image.new("RGBA", (220, 26), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 219, 25], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (10, 8), "ROADSTER PHOTO", (26, 46, 82, 255), 1)
    paste_on_face(img, panel, iso, "y", 0.241, -1.5, 1.5, 62, 71)
    # camera body sits on the beam as a real box, not a camera-facing icon
    iso_box(d, iso, -0.35, -0.2, 0.35, 0.2, 12, (232, 234, 238, 255), (206, 210, 216, 255), (178, 182, 190, 255))
    cx, cy = iso.pt(0, 0.2, 10)
    d.ellipse([cx - 7, cy - 7, cx + 7, cy + 5], fill=(76, 100, 124, 255), outline=INK)
    d.ellipse([cx - 3, cy - 4, cx + 3, cy + 1], fill=(28, 42, 64, 255))
    return img

def monument(emblem: Image.Image) -> Image.Image:
    """Wide stone company monument with a face-mounted, perspective-correct plaque."""
    w, h = 260, 250
    img, d = new_obj(w, h)
    iso = Iso(130, 150)
    object_shadow(d, 130, 228, 80, 16, 46)
    iso_box(d, iso, -2.8, -1.1, 2.8, 1.1, 8, (216, 218, 222, 255), (184, 186, 192, 255), (158, 160, 168, 255))
    iso_box(d, iso, -2.5, -0.9, 2.5, 0.9, 8, (232, 234, 238, 255), (198, 200, 206, 255), (172, 174, 182, 255))
    iso_box(d, iso, -2.4, -0.38, 2.4, 0.38, 88, (244, 245, 240, 255), (220, 221, 216, 255), (196, 198, 194, 255))
    iso_box(d, iso, -2.52, -0.5, 2.52, 0.5, 5, (250, 250, 246, 255), (226, 227, 222, 255), (202, 204, 200, 255))
    d.polygon(face_quad(iso, "y", 0.38, -2.35, 2.35, 78, 84), fill=(214, 176, 74, 255), outline=INK)
    # Real plaque mapped onto the wall face. The emblem is sheared by the same
    # perspective as the wall, never pasted flat toward the camera.
    panel = Image.new("RGBA", (300, 112), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 299, 111], fill=(250, 250, 246, 255), outline=(28, 26, 42, 255))
    pd.rectangle([3, 3, 296, 108], fill=(252, 252, 248, 255), outline=(206, 208, 204, 255))
    em = emblem.resize((66, 66), Image.Resampling.LANCZOS)
    panel.alpha_composite(em, (10, 20))
    draw_text(pd, (86, 12), "JASA", (20, 52, 106, 255), 3)
    draw_text(pd, (86, 38), "MARGA", (20, 52, 106, 255), 3)
    draw_text(pd, (86, 68), "KANTOR PUSAT", (120, 96, 40, 255), 1)
    paste_on_face(img, panel, iso, "y", 0.381, -2.25, 2.25, 28, 74)
    for x in (-2.1, 2.1):
        qx, qy = iso.pt(x, 1.0, 0)
        d.rectangle([qx - 2, qy - 6, qx + 2, qy], fill=(72, 76, 84, 255), outline=INK)
        d.rectangle([qx - 2, qy - 8, qx + 2, qy - 6], fill=(255, 226, 140, 255), outline=INK)
    for x in (-1.7, -0.9, 0.9, 1.7):
        qx, qy = iso.pt(x, 1.05, 0)
        d.ellipse([qx - 8, qy - 5, qx + 8, qy + 3], fill=(72, 132, 80, 255), outline=INK)
        d.ellipse([qx - 5, qy - 7, qx + 4, qy], fill=(102, 164, 96, 255))
    return img


def hq_kiosk() -> Image.Image:
    w, h = 130, 160
    img, d = new_obj(w, h)
    iso = Iso(65, 92)
    object_shadow(d, 65, 146, 30, 9, 35)
    iso_box(d, iso, -0.65, -0.48, 0.65, 0.48, 30, (228, 230, 234, 255), (188, 192, 200, 255), (162, 166, 176, 255))
    panel = Image.new("RGBA", (150, 80), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 149, 79], fill=(20, 54, 102, 255), outline=(28, 26, 42, 255))
    pd.rectangle([3, 3, 146, 76], fill=(38, 88, 150, 255), outline=(96, 148, 206, 255))
    pd.ellipse([10, 18, 46, 54], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (24, 30), "i", (20, 52, 106, 255), 2)
    draw_text(pd, (54, 20), "HQ", (255, 226, 110, 255), 3)
    draw_text(pd, (54, 52), "INFO", (255, 255, 255, 255), 2)
    paste_on_face(img, panel, iso, "y", 0.481, -0.58, 0.58, 8, 27)
    d.polygon(face_quad(iso, "y", 0.48, -0.55, 0.55, 2, 6), fill=(245, 196, 32, 255), outline=INK)
    return img


def memories_arch() -> Image.Image:
    w, h = 190, 206
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 100)
    object_shadow(d, w // 2, 176, 52, 13, 35)
    d.rectangle([22, 66, 42, 168], fill=(60, 66, 82, 255), outline=INK)
    d.rectangle([138, 66, 158, 168], fill=(48, 54, 70, 255), outline=INK)
    d.polygon([(20, 70), (42, 58), (138, 58), (160, 70), (160, 82), (20, 82)], fill=(70, 78, 96, 255), outline=INK)
    # glowing doorway
    d.rectangle([60, 84, 120, 168], fill=(28, 42, 66, 255), outline=INK)
    for k in range(7):
        d.rectangle([64 + k * 2, 90 + k * 10, 116 - k * 2, 96 + k * 10], fill=(64 + k * 12, 118 + k * 12, 160 + k * 10, 170), outline=None)
    draw_text(d, (46, 42), "HALL OF MEMORIES", (255, 226, 110, 255), 1)
    for x in (28, 152):
        d.rectangle([x - 3, 92, x + 3, 98], fill=(255, 226, 140, 255), outline=INK)
    return img


def toll_gate_mini() -> Image.Image:
    """Toll gantry built across the road (spans y), with a face-mounted sign."""
    w, h = 380, 300
    img, d = new_obj(w, h)
    iso = Iso(190, 176)
    object_shadow(d, 190, 268, 94, 22, 42)
    # The plaza already has asphalt; the gantry sits directly on it. This
    # avoids a second dark pad bleeding onto the grass.
    # posts on either side of the road
    for y in (-2.75, 2.75):
        iso_box(d, iso, -0.24, y - 0.24, 0.24, y + 0.24, 76, (232, 234, 238, 255), (196, 198, 206, 255), (170, 172, 180, 255))
    # gantry beam across the lanes
    iso_slab(d, iso, -0.38, -3.2, 0.38, 3.2, 66, 76, (58, 102, 158, 255), (42, 82, 136, 255), (30, 62, 108, 255))
    d.polygon(face_quad(iso, "x", 0.38, -3.15, 3.15, 70, 75), fill=(245, 196, 32, 255), outline=INK)
    sign_panel = Image.new("RGBA", (250, 24), (0, 0, 0, 0))
    spd = ImageDraw.Draw(sign_panel)
    spd.rectangle([0, 0, 249, 23], fill=(32, 66, 116, 255), outline=(28, 26, 42, 255))
    draw_text(spd, (10, 7), "JASA MARGA", (255, 255, 255, 255), 1)
    paste_on_face(img, sign_panel, iso, "x", 0.381, -2.4, 2.4, 67, 74)
    # booths beside the lanes, windows toward the road
    for y in (-1.2, 1.2):
        iso_box(d, iso, -0.32, y - 0.42, 0.32, y + 0.42, 28, (248, 202, 42, 255), (212, 166, 26, 255), (178, 138, 18, 255))
        d.polygon(face_quad(iso, "x", 0.32, y - 0.3, y + 0.3, 12, 24), fill=(58, 92, 124, 255), outline=INK)
        d.polygon(face_quad(iso, "x", 0.32, y - 0.24, y + 0.24, 13, 23), fill=(126, 182, 204, 255), outline=None)
    # barrier arm across the lane, with red/white bands
    a = iso.pt(-0.3, -0.35, 20)
    b = iso.pt(-0.3, 2.25, 20)
    d.line([a, b], fill=(236, 236, 230, 255), width=3)
    for k in range(6):
        t0 = k / 6
        t1 = (k + 0.55) / 6
        p0 = (a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0)
        p1 = (a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1)
        d.line([p0, p1], fill=(206, 52, 52, 255), width=4)
    iso_box(d, iso, -0.55, -0.55, -0.05, -0.15, 14, (206, 76, 60, 255), (178, 60, 48, 255), (148, 48, 38, 255))
    return img


def highway_sign() -> Image.Image:
    """Road sign on two posts, with its face projected on the isometric plane."""
    w, h = 240, 210
    img, d = new_obj(w, h)
    iso = Iso(120, 166)
    object_shadow(d, 120, 188, 44, 9, 35)
    for y in (-1.35, 1.35):
        px, py = iso.pt(0, y, 0)
        d.rectangle([px - 2, py - 66, px + 2, py], fill=(78, 82, 90, 255), outline=INK)
    panel = Image.new("RGBA", (240, 100), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 239, 99], fill=(32, 104, 74, 255), outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 234, 94], fill=(44, 130, 90, 255), outline=(226, 232, 228, 255))
    draw_text(pd, (18, 16), "JETRO CITY", (255, 255, 255, 255), 3)
    draw_text(pd, (18, 52), "PLAZA  2 KM", (224, 240, 228, 255), 2)
    mounted_panel_x(img, d, iso, -1.65, 1.65, 0.05, 52, 84, panel, frame=(28, 88, 64, 255), inset=0.05)
    return img

def small_building(name: str) -> Image.Image:
    """Five distinct district facades sharing one construction kit."""
    w, h = 380, 340
    img, d = new_obj(w, h)
    iso = Iso(190, 198)
    object_shadow(d, 190, 296, 118, 24, 38)

    styles = {
        "academy": dict(body=(232, 230, 220, 255), accent=(34, 92, 158, 255), trim=(245, 196, 32, 255),
                        label="ACADEMY", height=104, roof=(206, 206, 200, 255)),
        "guild": dict(body=(44, 54, 78, 255), accent=(30, 92, 154, 255), trim=(245, 196, 32, 255),
                      label="GUILD HALL", height=112, roof=(32, 40, 58, 255)),
        "shopping": dict(body=(234, 220, 200, 255), accent=(132, 74, 96, 255), trim=(240, 178, 88, 255),
                         label="SHOPPING", height=96, roof=(202, 184, 162, 255)),
        "arcade": dict(body=(44, 44, 68, 255), accent=(94, 58, 150, 255), trim=(92, 224, 214, 255),
                       label="ARCADE", height=98, roof=(34, 34, 54, 255)),
        "legends": dict(body=(230, 224, 210, 255), accent=(118, 92, 56, 255), trim=(238, 196, 84, 255),
                        label="HALL OF LEGENDS", height=116, roof=(204, 196, 180, 255)),
    }[name]
    body = styles["body"]
    accent = styles["accent"]
    trim = styles["trim"]
    height = styles["height"]
    body_l = shade(body, 1.06)
    body_r = shade(body, 0.82)
    roof = styles["roof"]

    # main mass
    iso_box(d, iso, -3.4, -1.8, 3.4, 0.8, height, roof, body, body_r)
    # plinth
    iso_box(d, iso, -3.55, -1.9, 3.55, 1.0, 6, shade(body, 0.9), shade(body, 0.8), shade(body, 0.7))

    # facade band and windows
    front = 0.8
    d.polygon(face_quad(iso, "y", front, -3.3, 3.3, 30, 40), fill=accent, outline=INK)
    for i in range(6):
        x = -3.15 + i * 1.02
        d.polygon(face_quad(iso, "y", front, x, x + 0.78, 46, 62), fill=(38, 50, 64, 255), outline=INK)
        d.polygon(face_quad(iso, "y", front, x + 0.05, x + 0.73, 47, 61), fill=(122, 174, 198, 255))
        d.polygon(face_quad(iso, "y", front, x + 0.05, x + 0.35, 48, 60), fill=(154, 202, 220, 255))
        d.polygon(face_quad(iso, "y", front, x, x + 0.78, 66, 80), fill=(38, 50, 64, 255), outline=INK)
        d.polygon(face_quad(iso, "y", front, x + 0.05, x + 0.73, 67, 79), fill=(110, 162, 188, 255))
    # side windows
    for i in range(2):
        y = -1.5 + i * 0.9
        d.polygon(face_quad(iso, "x", 3.4, y, y + 0.6, 46, 78), fill=(126, 178, 202, 255), outline=INK)

    # entrance portal
    d.polygon(face_quad(iso, "y", front, -0.95, 0.95, 0, 26), fill=(26, 38, 54, 255), outline=INK)
    d.polygon(face_quad(iso, "y", front, -0.85, -0.05, 1, 24), fill=(126, 190, 212, 255))
    d.polygon(face_quad(iso, "y", front, 0.05, 0.85, 1, 24), fill=(108, 174, 198, 255))
    d.polygon([iso.pt(-0.95, front, 26), iso.pt(0.95, front, 26), iso.pt(0.95, front + 0.1, 26), iso.pt(-0.95, front + 0.1, 26)],
              fill=(30, 90, 152, 255))
    # canopy
    iso_slab(d, iso, -1.5, front, 1.5, front + 1.15, 28, 33, trim, shade(trim, 0.88), shade(trim, 0.76))
    d.polygon(face_quad(iso, "y", front + 1.15, -1.45, 1.45, 29, 32), fill=accent, outline=INK)
    for x in (-1.3, 1.3):
        px, py = iso.pt(x, front + 1.05, 0)
        d.rectangle([px - 1, py - 24, px + 1, py], fill=(206, 208, 214, 255), outline=INK)

    # distinctive features -------------------------------------------------
    if name == "academy":
        # stepped study wing and flag
        iso_box(d, iso, -3.35, -1.7, -1.5, 0.7, height + 10, shade(roof, 1.02), shade(body, 1.03), body_r)
        for k in range(3):
            d.polygon(face_quad(iso, "y", 0.7, -3.1, -1.75, 88 + k * 8, 92 + k * 8), fill=accent, outline=INK)
        px, py = iso.pt(2.6, -0.4, height)
        d.rectangle([px - 1, py - 42, px + 1, py], fill=(208, 210, 214, 255), outline=INK)
        d.polygon([(px + 1, py - 40), (px + 18, py - 36), (px + 1, py - 29)], fill=accent, outline=INK)
        draw_text(d, (px + 3, py - 37), "JM", (255, 226, 110, 255), 1)
    elif name == "guild":
        # flanking guild banners
        for bx in (-2.45, 1.95):
            d.polygon(face_quad(iso, "y", front + 0.02, bx, bx + 0.5, 44, 96), fill=accent, outline=INK)
            d.polygon(face_quad(iso, "y", front + 0.02, bx + 0.07, bx + 0.43, 48, 92), fill=shade(accent, 1.2), outline=trim)
            draw_text(d, (int(iso.pt(bx + 0.2, front, 78)[0]), int(iso.pt(bx + 0.2, front, 78)[1])), "J", trim, 1)
    elif name == "shopping":
        # striped shop awning over the window row
        iso_slab(d, iso, -3.25, front, 3.25, front + 0.9, 42, 47, trim, shade(trim, 0.86), shade(trim, 0.74))
        for i in range(10):
            x = -3.2 + i * 0.65
            col = trim if i % 2 == 0 else (246, 244, 236, 255)
            d.polygon(face_quad(iso, "y", front + 0.9, x, x + 0.62, 43, 46), fill=col, outline=None)
        # display mannequins behind the glass
        for x in (-2.2, 0.0, 2.2):
            px, py = iso.pt(x, front + 0.02, 50)
            d.rectangle([int(px) - 2, int(py) - 6, int(px) + 2, int(py) + 1], fill=(228, 204, 184, 255), outline=INK)
    elif name == "arcade":
        # neon marquee
        d.polygon(face_quad(iso, "y", front, -3.25, 3.25, 84, 96), fill=(20, 22, 36, 255), outline=trim)
        d.polygon(face_quad(iso, "y", front, -3.15, 3.15, 87, 93), fill=(64, 42, 110, 255), outline=None)
        for i in range(8):
            x = -2.9 + i * 0.8
            px, py = iso.pt(x, front, 90)
            d.rectangle([int(px) - 1, int(py) - 1, int(px) + 1, int(py) + 1], fill=trim)
    elif name == "legends":
        # stone pilasters and a gold pediment
        for x in (-3.0, -2.1, -1.2, 1.2, 2.1, 3.0):
            d.polygon(face_quad(iso, "y", front + 0.02, x - 0.11, x + 0.11, 8, height - 18), fill=(246, 244, 236, 255), outline=INK)
            d.polygon(face_quad(iso, "y", front + 0.02, x - 0.16, x + 0.16, height - 18, height - 13), fill=trim, outline=INK)
        d.polygon(face_quad(iso, "y", front, -3.3, 3.3, height - 13, height - 3), fill=accent, outline=INK)
        for i in range(11):
            draw_text(d, (int(iso.pt(-3.0 + i * 0.6, front, height - 8)[0]), int(iso.pt(-3.0 + i * 0.6, front, height - 8)[1])),
                      "|", trim, 1)

    # roof sign -------------------------------------------------------------
    px, py = iso.pt(0.0, -0.9, height + 12)
    sw = max(96, text_width(styles["label"], 2) + 20)
    sh = 22
    sy = max(6, int(py) - sh)
    sx = int(px) - sw // 2
    for k in (-1, 1):
        bx = sx + sw // 2 + k * (sw // 2 - 14)
        d.line([(bx, sy + sh), (bx, sy + sh + 10)], fill=(64, 68, 76, 255), width=2)
    d.rectangle([sx, sy, sx + sw, sy + sh], fill=accent, outline=INK)
    d.rectangle([sx + 3, sy + 3, sx + sw - 3, sy + sh - 3], fill=shade(accent, 1.1), outline=None)
    draw_text(d, (int(px) - text_width(styles["label"], 2) // 2, sy + 5), styles["label"], trim, 2)
    return img


# ---------------------------------------------------------------------------
# Jasa Marga headquarters — original pixel-art interpretation
# ---------------------------------------------------------------------------
def hq_building(emblem: Image.Image) -> Image.Image:
    """An original isometric interpretation of the Jasa Marga headquarters.

    The reference read is a long modernist office slab in white and blue, a
    glazed central atrium, yellow corporate accents and the emblem over the
    main entrance.  Those cues are rebuilt here as original pixel art.  The
    official emblem is composited unmodified on a screen-facing sign so the
    circle is never sheared or distorted.
    """
    w, h = 880, 580
    img, d = new_obj(w, h)
    ox, oy = 440, 340
    iso = Iso(ox, oy)
    object_shadow(d, ox, oy + 188, 200, 22, 44)

    white = (238, 238, 233, 255)
    white_l = (252, 252, 248, 255)
    white_r = (216, 217, 213, 255)
    blue = (24, 74, 140, 255)
    blue_l = (36, 94, 168, 255)
    blue_r = (18, 58, 112, 255)
    yellow = (245, 194, 32, 255)
    yellow_l = (255, 219, 86, 255)
    yellow_r = (204, 152, 20, 255)
    glass = (96, 150, 178, 255)
    glass_l = (140, 190, 212, 255)
    glass_d = (58, 104, 134, 255)
    green = (84, 148, 86, 255)
    green_l = (118, 180, 108, 255)

    # ---- base plaza slab ---------------------------------------------------
    iso_box(d, iso, -8.7, -4.0, 8.7, 3.6, 10, (226, 227, 222, 255), (200, 202, 197, 255), (178, 180, 176, 255))
    for k in range(7):
        x = -7.8 + k * 2.2
        d.polygon(face_quad(iso, "y", 3.6, x, x + 0.05, 0, 10), fill=(207, 209, 204, 255), outline=None)

    # ---- long main office slab --------------------------------------------
    mx0, mx1, my0, my1 = -7.4, 7.4, -3.4, 0.2
    body_h = 140
    iso_box(d, iso, mx0, my0, mx1, my1, body_h, white_l, white, white_r)
    # six ribbon windows on the front facade
    for band_z in (16, 38, 60, 82, 104, 124):
        d.polygon(face_quad(iso, "y", my1, mx0 + 0.25, mx1 - 0.25, band_z, band_z + 10), fill=glass_d, outline=INK)
        for k in range(12):
            x = mx0 + 0.35 + k * 1.17
            d.polygon(face_quad(iso, "y", my1, x, x + 1.05, band_z + 1, band_z + 9), fill=glass, outline=None)
    # central glazed bay, full height
    d.polygon(face_quad(iso, "y", my1, -1.5, 1.5, 4, body_h - 4), fill=(28, 70, 128, 255), outline=INK)
    for k in range(4):
        d.polygon(face_quad(iso, "y", my1, -1.42 + k * 0.74, -0.82 + k * 0.74, 6, body_h - 6), fill=blue_l, outline=(24, 62, 112, 255))
    d.polygon(face_quad(iso, "y", my1, -1.62, -1.42, 4, body_h - 4), fill=yellow, outline=INK)
    d.polygon(face_quad(iso, "y", my1, 1.42, 1.62, 4, body_h - 4), fill=yellow, outline=INK)
    # cornice and parapet
    d.polygon(face_quad(iso, "y", my1, mx0 - 0.05, mx1 + 0.05, body_h - 4, body_h), fill=white_l, outline=INK)
    # right-side face windows
    for band_z in (16, 38, 60, 82, 104, 124):
        d.polygon(face_quad(iso, "x", mx1, my0 + 0.3, my1 - 0.3, band_z, band_z + 10), fill=glass_d, outline=INK)
        d.polygon(face_quad(iso, "x", mx1, my0 + 0.4, my1 - 0.4, band_z + 1, band_z + 9), fill=glass, outline=None)
    # gold accent near the east end
    d.polygon(face_quad(iso, "y", my1, 6.45, 7.05, 4, body_h - 4), fill=yellow, outline=INK)

    # ---- roof detail -------------------------------------------------------
    hx, hy = iso.pt(-3.6, -2.2, body_h)
    d.ellipse([hx - 32, hy - 16, hx + 32, hy + 16], fill=(212, 214, 210, 255), outline=INK)
    d.ellipse([hx - 28, hy - 14, hx + 28, hy + 14], fill=(230, 231, 227, 255), outline=(60, 62, 68, 255))
    d.ellipse([hx - 21, hy - 10, hx + 21, hy + 10], outline=yellow, width=2)
    draw_text(d, (hx - 10, hy - 4), "JM", (36, 72, 128, 255), 1)
    for tx, ty in [(-5.9, -2.4), (-5.0, -1.9), (6.0, -2.7)]:
        px, py = iso.pt(tx, ty, body_h)
        d.rectangle([px - 7, py - 7, px + 7, py], fill=(198, 201, 206, 255), outline=INK)
        d.line([(px - 4, py - 4), (px + 4, py - 4)], fill=(150, 154, 162, 255))
    for tx in (-7.0, -6.4, -5.9):
        px, py = iso.pt(tx, -0.5, body_h)
        d.rectangle([px - 4, py - 4, px + 4, py + 1], fill=green, outline=INK)
        d.point([(px - 1, py - 2), (px + 2, py - 3)], fill=green_l)

    # ---- rooftop JASA MARGA sign: a real board on the roof plane -----------
    for x in (3.0, 5.8):
        a = iso.pt(x, -1.2, body_h)
        b = iso.pt(x, -1.2, body_h + 8)
        d.line([a, b], fill=(74, 78, 86, 255), width=3)
        d.line([a, b], fill=(180, 184, 192, 255), width=1)
    d.polygon(face_quad(iso, "y", -1.2, 2.55, 6.25, body_h + 8, body_h + 34), fill=blue, outline=INK)
    roof_panel = Image.new("RGBA", (300, 92), (0, 0, 0, 0))
    rpd = ImageDraw.Draw(roof_panel)
    rpd.rectangle([0, 0, 299, 91], fill=(30, 84, 152, 255), outline=(28, 26, 42, 255))
    draw_text(rpd, (18, 12), "JASA MARGA", (255, 255, 255, 255), 2)
    draw_text(rpd, (18, 40), "HEAD OFFICE", (255, 226, 110, 255), 1)
    draw_text(rpd, (18, 56), "KANTOR PUSAT", (206, 230, 250, 255), 1)
    paste_on_face(img, roof_panel, iso, "y", -1.199, 2.62, 6.18, body_h + 11, body_h + 31)

    # ---- west low annex ----------------------------------------------------
    wx0, wx1, wy0, wy1 = -8.7, -7.3, -2.6, 2.2
    iso_box(d, iso, wx0, wy0, wx1, wy1, 34, white_l, white, white_r)
    d.polygon(face_quad(iso, "y", wy1, wx0 + 0.08, wx1 - 0.06, 12, 26), fill=glass_d, outline=INK)
    for k in range(3):
        d.polygon(face_quad(iso, "y", wy1, wx0 + 0.12 + k * 0.42, wx0 + 0.42 + k * 0.42, 13, 25), fill=glass, outline=None)
    d.polygon(face_quad(iso, "y", wy1, wx0 - 0.02, wx1 + 0.02, 30, 34), fill=white_l, outline=INK)
    d.polygon(face_quad(iso, "y", wy1, wx0 + 0.1, wx1 - 0.1, 2, 6), fill=blue, outline=INK)
    for tx in (-8.3, -7.9):
        px, py = iso.pt(tx, 1.4, 34)
        d.rectangle([px - 4, py - 4, px + 4, py + 1], fill=green, outline=INK)
        d.point([(px - 1, py - 2), (px + 2, py - 3)], fill=green_l)

    # ---- east low annex ----------------------------------------------------
    ex0, ex1, ey0, ey1 = 7.3, 8.9, -2.6, 2.0
    iso_box(d, iso, ex0, ey0, ex1, ey1, 40, blue_l, blue, blue_r)
    d.polygon(face_quad(iso, "y", ey1, ex0 + 0.06, ex1 - 0.08, 22, 34), fill=yellow, outline=INK)
    d.polygon(face_quad(iso, "y", ey1, ex0 + 0.1, ex1 - 0.12, 5, 20), fill=glass_d, outline=INK)
    for k in range(3):
        d.polygon(face_quad(iso, "y", ey1, ex0 + 0.14 + k * 0.42, ex0 + 0.42 + k * 0.42, 6, 19), fill=glass, outline=None)
    d.polygon(face_quad(iso, "y", ey1, ex0 - 0.02, ex1 + 0.02, 36, 40), fill=white_l, outline=INK)
    d.polygon(face_quad(iso, "x", ex1, ey0 + 0.2, ey1 - 0.3, 22, 34), fill=yellow_r, outline=INK)

    # ---- entrance: glazed doors on the central bay -------------------------
    # The doorway is painted on the same facade plane as the bay, so the door,
    # the canopy and the emblem sign all share one screen centre.
    door_cx, door_cy = iso.pt(0.0, my1, 0)
    d.polygon(face_quad(iso, "y", my1, -1.05, 1.05, 0, 22), fill=(26, 40, 60, 255), outline=INK)
    d.polygon(face_quad(iso, "y", my1, -0.95, -0.06, 1, 20), fill=(126, 190, 212, 255))
    d.polygon(face_quad(iso, "y", my1, 0.06, 0.95, 1, 20), fill=(108, 174, 198, 255))
    d.line([(int(door_cx), int(door_cy) - 20), (int(door_cx), int(door_cy) - 1)], fill=(226, 234, 238, 255), width=1)
    # cantilevered entrance canopy
    iso_slab(d, iso, -2.2, my1, 2.2, my1 + 1.3, 24, 29, white_l, white, white_r)
    d.polygon(face_quad(iso, "y", my1 + 1.3, -2.15, 2.15, 25, 28), fill=(34, 80, 142, 255), outline=INK)

    # ---- emblem sign: mapped onto the entrance facade ----------------------
    facade_panel = Image.new("RGBA", (260, 120), (0, 0, 0, 0))
    fpd = ImageDraw.Draw(facade_panel)
    fpd.rectangle([0, 0, 259, 119], fill=(250, 250, 246, 255), outline=(28, 26, 42, 255))
    fpd.rectangle([4, 4, 255, 115], fill=(252, 252, 248, 255), outline=(204, 206, 202, 255))
    em = emblem.resize((72, 72), Image.Resampling.LANCZOS)
    facade_panel.alpha_composite(em, (12, 24))
    draw_text(fpd, (94, 12), "JASA", (20, 52, 106, 255), 3)
    draw_text(fpd, (94, 40), "MARGA", (20, 52, 106, 255), 3)
    draw_text(fpd, (94, 70), "KANTOR PUSAT", (120, 96, 40, 255), 1)
    paste_on_face(img, facade_panel, iso, "y", my1 + 0.002, -1.9, 1.9, 38, 94)

    # ---- landscaping -------------------------------------------------------
    for side in (-1, 1):
        for k in range(3):
            bx = ox + side * (94 + k * 26)
            by = oy + 116 - k * 4
            d.ellipse([bx - 15, by - 9, bx + 15, by + 5], fill=green, outline=INK)
            d.ellipse([bx - 11, by - 12, bx + 8, by - 2], fill=green_l)
            d.point([(bx - 4, by - 7), (bx + 3, by - 9), (bx + 6, by - 5)], fill=(160, 212, 132, 255))
    # shade trees at the outer corners
    for bx, by in [(ox - 272, oy + 36), (ox + 276, oy + 40)]:
        d.rectangle([bx - 2, by - 28, bx + 2, by], fill=(104, 76, 50, 255), outline=INK)
        for ox2, oy2, r in [(-11, -32, 12), (10, -34, 13), (0, -46, 12)]:
            d.ellipse([bx + ox2 - r, by + oy2 - r, bx + ox2 + r, by + oy2 + r], fill=green, outline=INK)
            d.ellipse([bx + ox2 - r + 3, by + oy2 - r + 3, bx + ox2 + r - 6, by + oy2 + r - 6], fill=green_l)
    # bollards and flag poles in front
    for k in range(6):
        px, py = iso.pt(-6.2 + k * 2.5, 3.0, 0)
        d.rectangle([px - 1, py - 6, px + 1, py], fill=(234, 234, 228, 255), outline=INK)
    for x, col in [(-3.4, blue), (-2.85, yellow)]:
        px, py = iso.pt(x, 3.6, 0)
        d.rectangle([px - 1, py - 58, px + 1, py], fill=(198, 201, 208, 255), outline=INK)
        d.polygon([(px + 1, py - 56), (px + 18, py - 52), (px + 1, py - 44)], fill=col, outline=INK)

    return img


def cafe() -> Image.Image:
    w, h = 260, 220
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 120)
    object_shadow(d, w // 2, 204, 70, 16, 36)
    iso_box(d, iso, -2.1, -1.7, 2.1, 1.5, 62, (244, 232, 212, 255), (224, 206, 184, 255), (198, 180, 160, 255))
    # awning
    d.polygon([iso.pt(-2.2, 1.5, 40), iso.pt(2.2, 1.5, 40), iso.pt(2.2, 2.7, 34), iso.pt(-2.2, 2.7, 34)], fill=(182, 64, 64, 255), outline=INK)
    for i in range(6):
        d.polygon([iso.pt(-2.2 + i * 0.73, 2.7, 34), iso.pt(-1.85 + i * 0.73, 2.7, 34),
                   iso.pt(-1.85 + i * 0.73, 2.7, 30), iso.pt(-2.2 + i * 0.73, 2.7, 30)],
                  fill=(246, 244, 236, 255) if i % 2 else (182, 64, 64, 255), outline=INK)
    # window
    d.polygon(face_quad(iso, "y", 1.5, -1.8, 1.8, 12, 36), fill=(110, 166, 190, 255), outline=INK)
    d.polygon(face_quad(iso, "y", 1.5, -1.7, 0.0, 13, 35), fill=(146, 196, 214, 255), outline=None)
    panel = Image.new("RGBA", (160, 44), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 159, 43], fill=(36, 62, 92, 255), outline=(28, 26, 42, 255))
    pd.ellipse([8, 8, 26, 30], fill=(246, 244, 236, 255), outline=(28, 26, 42, 255))
    pd.rectangle([14, 12, 20, 24], fill=(120, 84, 52, 255))
    pd.ellipse([26, 14, 34, 24], outline=(246, 244, 236, 255), width=2)
    draw_text(pd, (42, 8), "ROADSTER", (255, 226, 110, 255), 1)
    draw_text(pd, (42, 20), "CAFE", (255, 255, 255, 255), 2)
    paste_on_face(img, panel, iso, "y", 1.501, -1.1, 1.1, 38, 56)
    return img


def cafe_table() -> Image.Image:
    w, h = 100, 86
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 50)
    object_shadow(d, w // 2, 78, 30, 8, 34)
    d.rectangle([w // 2 - 2, 48, w // 2 + 2, 74], fill=(74, 78, 86, 255), outline=INK)
    d.ellipse([w // 2 - 26, 36, w // 2 + 26, 54], fill=(218, 218, 212, 255), outline=INK)
    d.ellipse([w // 2 - 22, 38, w // 2 + 22, 50], fill=(246, 246, 240, 255))
    d.rectangle([w // 2 - 6, 32, w // 2 + 2, 38], fill=(78, 130, 164, 255), outline=INK)
    d.ellipse([w // 2 - 12, 35, w // 2 - 5, 39], fill=(238, 238, 232, 255), outline=INK)
    return img


# ---------------------------------------------------------------------------
# Interior furniture
# ---------------------------------------------------------------------------
def desk() -> Image.Image:
    w, h = 112, 92
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 48)
    object_shadow(d, w // 2, 82, 34, 8, 32)
    iso_box(d, iso, -1.3, -0.8, 1.3, 0.8, 24, (214, 186, 146, 255), (188, 158, 120, 255), (160, 132, 98, 255))
    # top book
    px, py = iso.pt(-0.4, 0, 25)
    d.rectangle([px - 10, py - 4, px + 6, py + 1], fill=(182, 72, 72, 255), outline=INK)
    d.line([(px - 8, py - 3), (px + 4, py - 3)], fill=(238, 220, 200, 255))
    return img


def chair() -> Image.Image:
    w, h = 64, 86
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 48)
    object_shadow(d, w // 2, 76, 20, 6, 30)
    iso_box(d, iso, -0.55, -0.45, 0.55, 0.45, 8, (92, 132, 178, 255), (76, 112, 154, 255), (62, 94, 132, 255))
    iso_box(d, iso, -0.55, -0.5, 0.55, -0.4, 28, (92, 132, 178, 255), (76, 112, 154, 255), (62, 94, 132, 255))
    return img


def whiteboard() -> Image.Image:
    w, h = 200, 140
    img, d = new_obj(w, h)
    iso = Iso(100, 82)
    object_shadow(d, 100, 118, 52, 9, 28)
    for x in (-1.15, 1.15):
        px, py = iso.pt(x, 0, 0)
        d.rectangle([px - 2, py - 48, px + 2, py], fill=(96, 100, 108, 255), outline=INK)
    panel = Image.new("RGBA", (260, 104), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 259, 103], fill=(248, 248, 244, 255), outline=(28, 26, 42, 255))
    pd.rectangle([4, 4, 255, 99], fill=(252, 252, 250, 255), outline=(200, 202, 206, 255))
    draw_text(pd, (12, 12), "ROADSTER 101", (44, 76, 128, 255), 2)
    pd.line([(12, 38), (230, 38)], fill=(120, 140, 160, 255))
    pd.line([(12, 48), (190, 48)], fill=(120, 140, 160, 255))
    pd.rectangle([12, 60, 150, 86], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (20, 68), "MODULE 1", (24, 54, 112, 255), 1)
    mounted_panel(img, d, iso, -1.35, 1.35, 0.05, 30, 72, panel, frame=(72, 78, 88, 255))
    return img

def projector() -> Image.Image:
    w, h = 96, 92
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 50)
    object_shadow(d, w//2, 82, 22, 6, 30)
    d.rectangle([w//2 - 14, 20, w//2 + 14, 44], fill=(220, 222, 226, 255), outline=INK)
    d.ellipse([w//2 + 10, 28, w//2 + 16, 36], fill=(80, 100, 124, 255), outline=INK)
    d.rectangle([w//2 - 3, 44, w//2 + 3, 62], fill=(90, 94, 102, 255), outline=INK)
    d.ellipse([w//2 - 10, 62, w//2 + 10, 70], fill=(70, 74, 82, 255), outline=INK)
    return img


def computer() -> Image.Image:
    w, h = 120, 130
    img, d = new_obj(w, h)
    iso = Iso(60, 78)
    object_shadow(d, 60, 112, 26, 7, 30)
    iso_box(d, iso, -0.55, -0.28, 0.55, 0.28, 32, (224, 226, 232, 255), (92, 98, 110, 255), (64, 68, 78, 255))
    panel = Image.new("RGBA", (150, 70), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 149, 69], fill=(20, 26, 38, 255), outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 144, 64], fill=(52, 88, 128, 255), outline=(110, 180, 210, 255))
    for i, wdt in enumerate((90, 70, 104, 56)):
        pd.line([(14, 16 + i * 10), (14 + wdt, 16 + i * 10)], fill=(190, 222, 244, 255), width=2)
    mounted_panel(img, d, iso, -0.46, 0.46, 0.281, 8, 27, panel, frame=(52, 56, 66, 255), inset=0.02)
    iso_box(d, iso, -0.32, -0.12, 0.32, 0.12, 4, (160, 164, 172, 255), (130, 134, 142, 255), (104, 108, 116, 255))
    return img

def bookshelf() -> Image.Image:
    w, h = 130, 170
    img, d = new_obj(w, h)
    iso = Iso(65, 92)
    object_shadow(d, 65, 154, 34, 8, 30)
    iso_box(d, iso, -0.85, -0.45, 0.85, 0.45, 72, (158, 112, 72, 255), (132, 92, 58, 255), (104, 70, 44, 255))
    for k in range(3):
        z0 = 12 + k * 20
        d.polygon(face_quad(iso, "y", 0.45, -0.76, 0.76, z0, z0 + 2), fill=(78, 54, 36, 255), outline=INK)
        for b in range(7):
            x0 = -0.7 + b * 0.2
            col = [(190, 74, 74, 255), (74, 126, 190, 255), (94, 158, 94, 255), (220, 180, 80, 255)][b % 4]
            d.polygon(face_quad(iso, "y", 0.44, x0, x0 + 0.14, z0 + 3, z0 + 15), fill=col, outline=INK)
    return img

def shop_counter() -> Image.Image:
    w, h = 230, 145
    img, d = new_obj(w, h)
    iso = Iso(115, 76)
    object_shadow(d, 115, 124, 68, 12, 34)
    iso_box(d, iso, -2.3, -1.0, 2.3, 1.0, 30, (222, 196, 158, 255), (196, 168, 130, 255), (168, 142, 106, 255))
    iso_box(d, iso, -2.3, -1.0, 2.3, -0.7, 12, (242, 230, 208, 255), (220, 204, 180, 255), (196, 178, 154, 255))
    # register panel on the front face
    reg = Image.new("RGBA", (70, 40), (0, 0, 0, 0))
    rd = ImageDraw.Draw(reg)
    rd.rectangle([0, 0, 69, 39], fill=(84, 92, 106, 255), outline=(28, 26, 42, 255))
    rd.rectangle([5, 5, 64, 26], fill=(132, 194, 196, 255), outline=(28, 26, 42, 255))
    draw_text(rd, (8, 10), "JETRO", (24, 54, 112, 255), 1)
    mounted_panel(img, d, iso, 0.65, 1.55, 1.001, 31, 44, reg, frame=(72, 78, 92, 255), inset=0.02)
    # display products on the front face
    cols = [(220, 90, 100, 255), (90, 140, 200, 255), (240, 190, 80, 255)]
    for i, x in enumerate((-1.7, -1.0, -0.3)):
        d.polygon(face_quad(iso, "y", 1.0, x, x + 0.46, 31, 40), fill=(246, 244, 236, 255), outline=INK)
        d.polygon(face_quad(iso, "y", 1.0, x + 0.05, x + 0.41, 32, 39), fill=cols[i], outline=None)
    return img

def display_window() -> Image.Image:
    w, h = 170, 170
    img, d = new_obj(w, h)
    iso = Iso(85, 94)
    object_shadow(d, 85, 140, 38, 8, 32)
    iso_box(d, iso, -1.25, -0.35, 1.25, 0.35, 10, (226, 230, 234, 255), (196, 200, 208, 255), (170, 174, 184, 255))
    panel = Image.new("RGBA", (200, 110), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 199, 109], fill=(150, 198, 214, 255), outline=(28, 26, 42, 255))
    pd.ellipse([24, 20, 52, 48], fill=(240, 206, 184, 255), outline=(28, 26, 42, 255))
    pd.polygon([(18, 50), (58, 50), (52, 92), (24, 92)], fill=(220, 96, 112, 255), outline=(28, 26, 42, 255))
    pd.rectangle([28, 92, 36, 105], fill=(240, 206, 184, 255), outline=(28, 26, 42, 255))
    pd.rectangle([42, 92, 50, 105], fill=(240, 206, 184, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (110, 20), "BOUTIQUE", (26, 46, 82, 255), 1)
    pd.rectangle([110, 34, 186, 68], fill=(246, 244, 236, 255), outline=(28, 26, 42, 255))
    pd.rectangle([110, 76, 186, 102], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
    mounted_panel(img, d, iso, -1.15, 1.15, 0.35, 12, 62, panel, frame=(226, 230, 234, 255), inset=0.03)
    return img

def mannequin() -> Image.Image:
    w, h = 70, 126
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 62)
    object_shadow(d, w // 2, 114, 16, 5, 30)
    d.rectangle([w // 2 - 12, 34, w // 2 + 12, 66], fill=(232, 220, 204, 255), outline=INK)
    d.ellipse([w // 2 - 8, 18, w // 2 + 8, 34], fill=(232, 220, 204, 255), outline=INK)
    d.rectangle([w // 2 - 2, 66, w // 2 + 2, 100], fill=(110, 114, 124, 255), outline=INK)
    d.ellipse([w // 2 - 10, 100, w // 2 + 10, 106], fill=(90, 94, 104, 255), outline=INK)
    return img


def meeting_table() -> Image.Image:
    w, h = 220, 140
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 66)
    object_shadow(d, w // 2, 122, 66, 14, 34)
    iso_box(d, iso, -2.2, -1.3, 2.2, 1.3, 26, (176, 126, 82, 255), (148, 102, 64, 255), (122, 82, 50, 255))
    # papers and little flag
    px, py = iso.pt(-0.8, 0, 27)
    d.rectangle([px - 8, py - 5, px + 8, py + 2], fill=(246, 246, 238, 255), outline=INK)
    px, py = iso.pt(1.0, 0, 27)
    d.rectangle([px - 3, py - 7, px + 3, py + 1], fill=(60, 100, 158, 255), outline=INK)
    draw_text(d, (px - 2, py - 6), "J", (255, 226, 110, 255), 1)
    return img


def bulletin_board() -> Image.Image:
    w, h = 200, 150
    img, d = new_obj(w, h)
    iso = Iso(100, 86)
    object_shadow(d, 100, 128, 48, 9, 28)
    for x in (-1.2, 1.2):
        px, py = iso.pt(x, 0, 0)
        d.rectangle([px - 2, py - 52, px + 2, py], fill=(90, 74, 58, 255), outline=INK)
    panel = Image.new("RGBA", (260, 112), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 259, 111], fill=(146, 104, 70, 255), outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 254, 106], fill=(186, 142, 96, 255), outline=(110, 76, 50, 255))
    notes = [(14, 18, (246, 220, 112, 255)), (94, 24, (220, 230, 240, 255)), (170, 16, (200, 230, 196, 255))]
    for x, y, col in notes:
        pd.rectangle([x, y, x + 70, y + 64], fill=col, outline=(28, 26, 42, 255))
        pd.line([(x + 8, y + 16), (x + 60, y + 16)], fill=(90, 90, 90, 255))
        pd.line([(x + 8, y + 26), (x + 50, y + 26)], fill=(120, 120, 120, 255))
        pd.ellipse([x + 30, y + 6, x + 38, y + 14], fill=(190, 54, 54, 255), outline=(28, 26, 42, 255))
    mounted_panel(img, d, iso, -1.2, 1.2, 0.05, 34, 76, panel, frame=(92, 66, 46, 255))
    return img

def emblem_banner(guild_color=(28, 88, 146, 255)) -> Image.Image:
    """A standing division banner built on the isometric plane."""
    w, h = 96, 190
    img, d = new_obj(w, h)
    iso = Iso(48, 158)
    object_shadow(d, 48, 172, 22, 6, 34)
    d.rectangle([46, 24, 50, 164], fill=(176, 180, 188, 255), outline=INK)
    d.ellipse([43, 17, 53, 27], fill=(245, 196, 32, 255), outline=INK)
    # cloth hangs on a vertical plane, so its bottom and top follow the iso axes
    d.polygon(face_quad(iso, "y", 0.02, -0.55, 0.55, 52, 136), fill=guild_color, outline=INK)
    d.polygon(face_quad(iso, "y", 0.03, -0.47, 0.47, 58, 128), fill=shade(guild_color, 1.18), outline=(245, 196, 32, 255))
    d.polygon(face_quad(iso, "y", 0.04, -0.06, 0.06, 76, 112), fill=(245, 196, 32, 255), outline=INK)
    d.polygon(face_quad(iso, "y", 0.04, -0.28, 0.28, 84, 104), fill=(24, 74, 142, 255), outline=INK)
    d.polygon(face_quad(iso, "y", 0.05, -0.04, 0.04, 88, 100), fill=(255, 226, 110, 255), outline=None)
    return img


def arcade_machine(color=(96, 58, 150, 255)) -> Image.Image:
    w, h = 110, 174
    img, d = new_obj(w, h)
    iso = Iso(55, 84)
    object_shadow(d, 55, 158, 28, 7, 34)
    iso_box(d, iso, -0.72, -0.55, 0.72, 0.55, 62, shade(color, 1.1), color, shade(color, 0.8))
    panel = Image.new("RGBA", (96, 58), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 95, 57], fill=(20, 24, 34, 255), outline=(28, 26, 42, 255))
    pd.rectangle([4, 4, 91, 53], fill=(66, 146, 184, 255), outline=(28, 26, 42, 255))
    for x, y, c in [(8, 24, (255, 226, 110, 255)), (20, 14, (240, 120, 120, 255)), (36, 30, (120, 230, 150, 255)), (58, 18, (180, 180, 250, 255))]:
        pd.rectangle([x, y, x + 12, y + 12], fill=c)
    mounted_panel(img, d, iso, -0.55, 0.55, 0.551, 30, 54, panel, frame=(20, 24, 34, 255), inset=0.02)
    d.polygon(face_quad(iso, "y", 0.551, -0.55, 0.55, 56, 62), fill=(245, 196, 32, 255), outline=INK)
    d.polygon(face_quad(iso, "y", 0.551, -0.35, 0.2, 22, 28), fill=(220, 70, 70, 255), outline=INK)
    d.polygon(face_quad(iso, "y", 0.551, 0.3, 0.5, 22, 28), fill=(90, 220, 200, 255), outline=INK)
    return img

def scoreboard() -> Image.Image:
    w, h = 220, 140
    img, d = new_obj(w, h)
    iso = Iso(110, 80)
    object_shadow(d, 110, 118, 46, 8, 28)
    px, py = iso.pt(0, 0, 0)
    d.rectangle([px - 2, py - 52, px + 2, py], fill=(120, 124, 132, 255), outline=INK)
    panel = Image.new("RGBA", (250, 100), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 249, 99], fill=(24, 26, 40, 255), outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 244, 94], fill=(34, 38, 58, 255), outline=(94, 222, 214, 255))
    draw_text(pd, (12, 10), "HIGH SCORES", (94, 222, 214, 255), 2)
    rows = [("1  RAFI", "9800"), ("2  AURA", "9100"), ("3  JUNDI", "8700")]
    for i, (name, score) in enumerate(rows):
        draw_text(pd, (14, 40 + i * 16), name, (255, 226, 110, 255) if i == 0 else (230, 232, 240, 255), 1)
        draw_text(pd, (180, 40 + i * 16), score, (230, 232, 240, 255), 1)
    mounted_panel(img, d, iso, -1.25, 1.25, 0.05, 34, 80, panel, frame=(22, 28, 42, 255))
    return img

def stool() -> Image.Image:
    w, h = 58, 76
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 44)
    object_shadow(d, w // 2, 68, 14, 4, 30)
    iso_box(d, iso, -0.5, -0.4, 0.5, 0.4, 7, (220, 80, 90, 255), (188, 62, 72, 255), (160, 50, 60, 255))
    return img


def trophy_case() -> Image.Image:
    w, h = 150, 190
    img, d = new_obj(w, h)
    iso = Iso(75, 100)
    object_shadow(d, 75, 172, 40, 8, 34)
    iso_box(d, iso, -0.95, -0.5, 0.95, 0.5, 72, (84, 70, 60, 255), (108, 90, 76, 255), (78, 64, 54, 255))
    panel = Image.new("RGBA", (180, 120), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 179, 119], fill=(124, 166, 186, 210), outline=(28, 26, 42, 255))
    for i in range(2):
        tx = 28 + i * 86
        pd.rectangle([tx - 14, 78, tx + 14, 84], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
        pd.polygon([(tx - 16, 78), (tx + 16, 78), (tx + 10, 46), (tx - 10, 46)], fill=(255, 220, 80, 255), outline=(28, 26, 42, 255))
        pd.arc([tx - 26, 50, tx - 10, 68], 90, 270, fill=(245, 196, 32, 255), width=2)
        pd.arc([tx + 10, 50, tx + 26, 68], 270, 90, fill=(245, 196, 32, 255), width=2)
    mounted_panel(img, d, iso, -0.82, 0.82, 0.501, 26, 66, panel, frame=(74, 62, 54, 255), inset=0.03)
    return img

def photo_frame() -> Image.Image:
    w, h = 150, 150
    img, d = new_obj(w, h)
    iso = Iso(75, 84)
    object_shadow(d, 75, 128, 32, 7, 28)
    panel = Image.new("RGBA", (140, 110), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 139, 109], fill=(120, 90, 60, 255), outline=(28, 26, 42, 255))
    pd.rectangle([7, 7, 132, 102], fill=(186, 206, 214, 255), outline=(28, 26, 42, 255))
    for i, (x, col) in enumerate([(18, (80, 120, 180, 255)), (48, (200, 120, 90, 255)), (78, (90, 160, 120, 255)), (105, (170, 120, 190, 255))]):
        pd.ellipse([x - 7, 18, x + 7, 34], fill=(230, 200, 180, 255), outline=(28, 26, 42, 255))
        pd.rectangle([x - 9, 34, x + 9, 64], fill=col, outline=(28, 26, 42, 255))
    pd.rectangle([7, 84, 132, 102], fill=(60, 90, 120, 255))
    draw_text(pd, (20, 88), "BATCH 2 2026", (255, 255, 255, 255), 1)
    mounted_panel(img, d, iso, -0.78, 0.78, 0.05, 28, 70, panel, frame=(96, 70, 46, 255))
    return img

def achievement_wall() -> Image.Image:
    w, h = 210, 140
    img, d = new_obj(w, h)
    iso = Iso(105, 80)
    object_shadow(d, 105, 120, 46, 8, 28)
    panel = Image.new("RGBA", (260, 104), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 259, 103], fill=(58, 48, 42, 255), outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 254, 98], fill=(34, 38, 54, 255), outline=(28, 26, 42, 255))
    for i in range(3):
        px = 18 + i * 78
        pd.rectangle([px, 16, px + 62, 70], fill=(44, 52, 74, 255), outline=(245, 196, 32, 255))
        pd.ellipse([px + 21, 28, px + 41, 48], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
        draw_text(pd, (px + 8, 76), ["FIRST", "SOCIAL", "EXPLORE"][i], (230, 232, 240, 255), 1)
    mounted_panel(img, d, iso, -1.35, 1.35, 0.05, 22, 72, panel, frame=(58, 48, 42, 255))
    return img

def indoor_plant() -> Image.Image:
    w, h = 74, 104
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 56)
    object_shadow(d, w // 2, 94, 18, 5, 30)
    iso_box(d, iso, -0.4, -0.35, 0.4, 0.35, 14, (160, 120, 90, 255), (130, 96, 70, 255), (106, 78, 56, 255))
    for i, (dx, dy, r) in enumerate([(-8, -18, 11), (8, -22, 12), (0, -34, 11), (-12, -32, 8), (12, -36, 8)]):
        d.ellipse([w // 2 + dx - r, 50 + dy - r, w // 2 + dx + r, 50 + dy + r],
                  fill=(66 + i * 6, 128 + i * 8, 72 + i * 4, 255), outline=INK)
    return img


def memory_plaque(emblem: Image.Image) -> Image.Image:
    w, h = 170, 140
    img, d = new_obj(w, h)
    iso = Iso(85, 80)
    object_shadow(d, 85, 120, 38, 8, 30)
    iso_box(d, iso, -0.95, -0.1, 0.95, 0.1, 58, (140, 112, 76, 255), (120, 92, 58, 255), (100, 76, 48, 255))
    panel = Image.new("RGBA", (180, 120), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 179, 119], fill=(230, 226, 214, 255), outline=(28, 26, 42, 255))
    em = emblem.resize((42, 42), Image.Resampling.LANCZOS)
    panel.alpha_composite(em, (10, 12))
    draw_text(pd, (62, 18), "JASA", (20, 50, 100, 255), 2)
    draw_text(pd, (62, 40), "MARGA", (20, 50, 100, 255), 1)
    draw_text(pd, (62, 52), "EST 1978", (90, 80, 66, 255), 1)
    pd.rectangle([10, 88, 170, 104], fill=(214, 176, 74, 255), outline=(28, 26, 42, 255))
    mounted_panel(img, d, iso, -0.88, 0.88, 0.1, 12, 56, panel, frame=(120, 92, 58, 255), inset=0.03)
    return img

def ui_icon(name: str, size: int = 24) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = size
    if name == "coin":
        d.ellipse([2, 2, s - 3, s - 3], fill=(246, 196, 32, 255), outline=INK)
        d.ellipse([5, 5, s - 6, s - 6], fill=(255, 226, 110, 255), outline=(204, 152, 18, 255))
        draw_text(d, (s // 2 - 3, s // 2 - 4), "J", (120, 84, 10, 255), 1)
        d.point([(7, 7)], fill=(255, 255, 220, 255))
    elif name == "exp":
        d.polygon([(s // 2, 2), (s - 4, s // 2), (s // 2, s - 3), (3, s // 2)], fill=(72, 196, 160, 255), outline=INK)
        d.polygon([(s // 2, 6), (s - 8, s // 2), (s // 2, s - 7), (7, s // 2)], fill=(128, 238, 196, 255), outline=None)
    elif name == "quest":
        d.rectangle([3, 3, s - 4, s - 4], fill=(92, 132, 190, 255), outline=INK)
        d.rectangle([5, 5, s - 6, s - 6], fill=(240, 244, 250, 255), outline=None)
        for y in (8, 12, 16):
            d.line([(8, y), (s - 9, y)], fill=(96, 112, 138, 255))
        d.line([(6, 7), (9, 5)], fill=(246, 196, 32, 255), width=2)
    elif name == "achievement":
        d.ellipse([3, 4, s - 4, s - 5], fill=(246, 196, 32, 255), outline=INK)
        d.ellipse([6, 7, s - 7, s - 8], fill=(255, 226, 110, 255), outline=None)
        d.polygon([(s // 2 - 5, 16), (s // 2 + 5, 16), (s // 2 + 2, 21), (s // 2 - 2, 21)], fill=(196, 60, 70, 255), outline=INK)
    elif name == "guild":
        d.polygon([(4, 19), (4, 7), (s // 2, 3), (s - 5, 7), (s - 5, 19)], fill=(40, 92, 154, 255), outline=INK)
        d.polygon([(7, 17), (7, 8), (s // 2, 5), (s - 8, 8), (s - 8, 17)], fill=(62, 122, 188, 255), outline=None)
        draw_text(d, (s // 2 - 3, 9), "J", (255, 226, 110, 255), 2)
    elif name == "chat":
        d.rounded_rectangle([2, 4, s - 4, s - 8], radius=4, fill=(236, 240, 246, 255), outline=INK)
        d.polygon([(7, s - 8), (13, s - 8), (9, s - 3)], fill=(236, 240, 246, 255), outline=INK)
        for x in (7, 11, 15):
            d.point([(x, 10)], fill=(80, 100, 130, 255))
    elif name == "emote":
        d.ellipse([3, 3, s - 4, s - 4], fill=(255, 214, 84, 255), outline=INK)
        d.arc([7, 7, s - 8, s - 8], 10, 170, fill=INK, width=1)
        d.point([(9, 9), (15, 9)], fill=INK)
    elif name == "inventory":
        d.rectangle([3, 7, s - 4, s - 4], fill=(154, 106, 66, 255), outline=INK)
        d.rectangle([3, 7, s - 4, 11], fill=(190, 138, 88, 255), outline=INK)
        d.arc([8, 3, s - 9, 11], 180, 360, fill=(120, 80, 50, 255), width=2)
    elif name == "settings":
        d.ellipse([4, 4, s - 5, s - 5], fill=(100, 110, 128, 255), outline=INK)
        d.ellipse([8, 8, s - 9, s - 9], fill=(220, 226, 234, 255), outline=INK)
        for ang in range(0, 360, 45):
            x = s // 2 + int(math.cos(math.radians(ang)) * 9)
            y = s // 2 + int(math.sin(math.radians(ang)) * 9)
            d.rectangle([x - 1, y - 1, x + 1, y + 1], fill=INK)
    elif name == "location":
        d.polygon([(s // 2, 2), (s - 5, s // 2), (s // 2, s - 2), (4, s // 2)], fill=(240, 96, 96, 255), outline=INK)
        d.ellipse([s // 2 - 4, s // 2 - 4, s // 2 + 4, s // 2 + 4], fill=(250, 246, 238, 255), outline=INK)
    elif name == "star":
        pts = []
        for k in range(10):
            ang = -math.pi / 2 + k * math.pi / 5
            r = 10 if k % 2 == 0 else 4.5
            pts.append((s // 2 + math.cos(ang) * r, s // 2 + math.sin(ang) * r))
        d.polygon(pts, fill=(255, 226, 110, 255), outline=INK)
    elif name == "wifi":
        for r in (4, 8, 12):
            d.arc([s // 2 - r, s // 2 - r + 5, s // 2 + r, s // 2 + r + 5], 200, 340, fill=(100, 220, 180, 255), width=2)
        d.ellipse([s // 2 - 2, s - 8, s // 2 + 2, s - 4], fill=(100, 220, 180, 255))
    elif name == "close":
        d.line([(6, 6), (s - 7, s - 7)], fill=(240, 240, 244, 255), width=3)
        d.line([(s - 7, 6), (6, s - 7)], fill=(240, 240, 244, 255), width=3)
    elif name == "check":
        d.line([(4, 13), (10, 19), (20, 5)], fill=(120, 230, 160, 255), width=3)
    else:
        d.rectangle([4, 4, s - 5, s - 5], fill=(120, 120, 140, 255), outline=INK)
    return img


def effect_sparkle() -> Image.Image:
    img = Image.new("RGBA", (192, 64), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for i in range(4):
        cx = 24 + i * 48
        cy = 32
        for r, col, alpha in [(16, (255, 226, 110, 80), 80), (10, (255, 238, 168, 180), 180), (4, (255, 255, 240, 255), 255)]:
            d.polygon([(cx, cy - r), (cx + r // 3, cy - r // 3), (cx + r, cy), (cx + r // 3, cy + r // 3),
                       (cx, cy + r), (cx - r // 3, cy + r // 3), (cx - r, cy), (cx - r // 3, cy - r // 3)],
                      fill=col)
    return img


def effect_levelup() -> Image.Image:
    img = Image.new("RGBA", (256, 128), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx, cy = 128, 64
    for r, col in [(56, (255, 226, 110, 60)), (42, (255, 196, 40, 90)), (28, (255, 238, 180, 150))]:
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=col, width=4)
    for k in range(12):
        ang = k * math.tau / 12
        x0 = cx + math.cos(ang) * 30
        y0 = cy + math.sin(ang) * 30
        x1 = cx + math.cos(ang) * 62
        y1 = cy + math.sin(ang) * 62
        d.line([(x0, y0), (x1, y1)], fill=(255, 226, 110, 210), width=2)
    return img



def roadster_marker() -> Image.Image:
    w, h = 150, 78
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 40)
    # flat inlaid logo on the plaza stones
    d.polygon(face_quad(iso, "y", 0.9, -1.1, 1.1, 0, 1), fill=(214, 186, 118, 255))
    d.ellipse([w // 2 - 8, 30, w // 2 + 8, 42], fill=(245, 196, 32, 255), outline=INK)
    draw_text(d, (w // 2 - 30, 46), "ROADSTER", (34, 58, 100, 255), 1)
    return img


def elevator() -> Image.Image:
    """An isometric lift with projected doors and a real face-mounted plaque."""
    w, h = 150, 220
    img, d = new_obj(w, h)
    iso = Iso(75, 118)
    object_shadow(d, 75, 202, 36, 9, 38)
    body = (196, 200, 208, 255)
    body_l = (224, 226, 232, 255)
    body_r = (166, 170, 180, 255)
    frame = (58, 64, 76, 255)
    glass = (128, 180, 204, 255)
    glass_d = (92, 146, 172, 255)
    iso_box(d, iso, -0.9, -0.62, 0.9, 0.62, 100, body_l, body, body_r)
    # front door frame
    d.polygon(face_quad(iso, "y", 0.62, -0.68, 0.68, 2, 78), fill=frame, outline=INK)
    d.polygon(face_quad(iso, "y", 0.62, -0.6, -0.03, 4, 74), fill=glass, outline=INK)
    d.polygon(face_quad(iso, "y", 0.62, 0.03, 0.6, 4, 74), fill=glass_d, outline=INK)
    d.polygon(face_quad(iso, "y", 0.62, -0.015, 0.015, 4, 74), fill=frame, outline=None)
    # small floor indicator strip
    d.polygon(face_quad(iso, "y", 0.62, -0.45, 0.45, 80, 84), fill=(36, 48, 64, 255), outline=INK)
    for i in range(5):
        x = -0.36 + i * 0.18
        d.polygon(face_quad(iso, "y", 0.62, x, x + 0.08, 81, 83), fill=(245, 196, 32, 255) if i == 2 else (70, 88, 112, 255), outline=None)
    # physical plaque on the front face, with a chevron rather than a camera-facing letter
    plaque = Image.new("RGBA", (44, 34), (0, 0, 0, 0))
    pd = ImageDraw.Draw(plaque)
    pd.rounded_rectangle([1, 1, 42, 32], radius=4, fill=(28, 40, 58, 255), outline=(245, 196, 32, 255))
    pd.line([(12, 19), (22, 9), (32, 19)], fill=(245, 226, 120, 255), width=3)
    pd.line([(12, 27), (22, 17), (32, 27)], fill=(245, 196, 32, 255), width=3)
    paste_on_face(img, plaque, iso, "y", 0.625, -0.24, 0.24, 86, 100)
    # side call panel
    d.polygon(face_quad(iso, "x", 0.9, -0.05, 0.32, 46, 60), fill=frame, outline=INK)
    d.polygon(face_quad(iso, "x", 0.9, 0.0, 0.27, 48, 58), fill=(36, 48, 64, 255), outline=None)
    qx, qy = iso.pt(0.9, 0.14, 54)
    d.ellipse([qx - 3, qy - 3, qx + 3, qy + 3], fill=(245, 196, 32, 255), outline=INK)
    return img


def reception_desk() -> Image.Image:
    w, h = 180, 110
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 54)
    object_shadow(d, w // 2, 94, 52, 10, 32)
    iso_box(d, iso, -2.0, -0.8, 2.0, 0.8, 26, (238, 238, 232, 255), (206, 208, 204, 255), (178, 180, 178, 255))
    d.rectangle([w // 2 - 34, 20, w // 2 + 34, 38], fill=(24, 74, 142, 255), outline=INK)
    draw_text(d, (w // 2 - 28, 24), "RECEPTION", (255, 226, 110, 255), 1)
    d.rectangle([w // 2 - 6, 12, w // 2 + 6, 20], fill=(240, 242, 244, 255), outline=INK)
    return img


def boardroom_table() -> Image.Image:
    w, h = 250, 150
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 70)
    object_shadow(d, w // 2, 130, 78, 15, 34)
    iso_box(d, iso, -2.6, -1.5, 2.6, 1.5, 24, (92, 62, 44, 255), (74, 50, 36, 255), (58, 40, 30, 255))
    # inlaid gold edge
    for k in range(5):
        d.polygon(face_quad(iso, "y", 1.5, -2.5 + k * 1.0, -2.3 + k * 1.0, 25, 27), fill=(214, 170, 70, 255), outline=None)
    # papers
    for x in (-1.6, 0.2, 1.8):
        px, py = iso.pt(x, 0, 25)
        d.rectangle([px - 7, py - 4, px + 7, py + 2], fill=(246, 246, 238, 255), outline=INK)
    return img


def executive_chair() -> Image.Image:
    w, h = 92, 130
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 64)
    object_shadow(d, w // 2, 116, 24, 7, 34)
    iso_box(d, iso, -0.7, -0.55, 0.7, 0.55, 10, (36, 40, 52, 255), (28, 32, 42, 255), (22, 26, 34, 255))
    iso_box(d, iso, -0.7, -0.6, 0.7, -0.45, 46, (36, 40, 52, 255), (28, 32, 42, 255), (22, 26, 34, 255))
    d.rectangle([w // 2 - 24, 30, w // 2 + 24, 48], fill=(48, 54, 68, 255), outline=INK)
    d.rectangle([w // 2 - 20, 33, w // 2 + 20, 45], fill=(60, 68, 84, 255), outline=(214, 170, 70, 255))
    return img


def podium() -> Image.Image:
    w, h = 110, 150
    img, d = new_obj(w, h)
    iso = Iso(55, 80)
    object_shadow(d, 55, 132, 26, 7, 34)
    iso_box(d, iso, -0.6, -0.5, 0.6, 0.5, 54, (88, 62, 44, 255), (70, 50, 36, 255), (56, 40, 30, 255))
    panel = Image.new("RGBA", (130, 28), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 129, 27], fill=(246, 196, 32, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (7, 8), "JASA MARGA", (24, 54, 112, 255), 1)
    mounted_panel(img, d, iso, -0.48, 0.48, 0.501, 34, 44, panel, frame=(88, 62, 44, 255), inset=0.02)
    px, py = iso.pt(0.15, 0.1, 55)
    d.line([(px, py), (px + 5, py - 12)], fill=(120, 124, 132, 255), width=1)
    d.ellipse([px + 2, py - 17, px + 8, py - 11], fill=(40, 44, 52, 255), outline=INK)
    return img

def report_wall() -> Image.Image:
    w, h = 210, 140
    img, d = new_obj(w, h)
    iso = Iso(105, 80)
    object_shadow(d, 105, 120, 44, 8, 28)
    panel = Image.new("RGBA", (260, 104), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 259, 103], fill=(236, 238, 240, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (10, 10), "PERFORMANCE", (24, 54, 112, 255), 2)
    for i, hgt in enumerate([28, 42, 22, 50, 38, 58]):
        x = 14 + i * 38
        pd.rectangle([x, 88 - hgt, x + 22, 88], fill=[(36, 92, 154, 255), (245, 196, 32, 255)][i % 2], outline=(28, 26, 42, 255))
    pd.line([(10, 90), (246, 90)], fill=(28, 26, 42, 255), width=2)
    mounted_panel(img, d, iso, -1.25, 1.25, 0.05, 22, 72, panel, frame=(28, 54, 96, 255))
    return img

def dirut_desk() -> Image.Image:
    w, h = 220, 150
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 72)
    object_shadow(d, w // 2, 128, 64, 14, 36)
    iso_box(d, iso, -2.2, -1.1, 2.2, 1.1, 30, (78, 52, 38, 255), (62, 40, 30, 255), (48, 32, 24, 255))
    # leather inlay and gold trim
    d.polygon(face_quad(iso, "y", 1.1, -2.1, 2.1, 30, 32), fill=(214, 170, 70, 255), outline=None)
    # nameplate
    px, py = iso.pt(0, 0.7, 31)
    d.rectangle([px - 22, py - 7, px + 22, py + 1], fill=(246, 196, 32, 255), outline=INK)
    draw_text(d, (px - 18, py - 6), "DIRUT", (24, 54, 112, 255), 1)
    # laptop
    px, py = iso.pt(-1.2, 0, 31)
    d.rectangle([px - 10, py - 8, px + 4, py + 1], fill=(70, 78, 92, 255), outline=INK)
    d.rectangle([px - 7, py - 6, px + 1, py - 1], fill=(110, 176, 196, 255), outline=None)
    return img


def sofa() -> Image.Image:
    w, h = 160, 100
    img, d = new_obj(w, h)
    iso = Iso(w // 2, 52)
    object_shadow(d, w // 2, 90, 44, 10, 34)
    iso_box(d, iso, -1.6, -0.7, 1.6, 0.7, 16, (60, 78, 108, 255), (48, 64, 90, 255), (38, 52, 74, 255))
    iso_box(d, iso, -1.6, -0.75, 1.6, -0.55, 38, (60, 78, 108, 255), (48, 64, 90, 255), (38, 52, 74, 255))
    for x in (-1.0, 0.2):
        d.rectangle([w // 2 + int(x * 24) - 10, 38, w // 2 + int(x * 24) + 10, 48], fill=(86, 108, 146, 255), outline=INK)
    return img


def org_chart_board() -> Image.Image:
    w, h = 250, 160
    img, d = new_obj(w, h)
    iso = Iso(125, 88)
    object_shadow(d, 125, 140, 54, 9, 28)
    panel = Image.new("RGBA", (300, 130), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 299, 129], fill=(246, 246, 240, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (12, 10), "ORG", (24, 54, 112, 255), 2)
    pd.line([(12, 38), (285, 38)], fill=(96, 112, 138, 255))
    boxes = [(20, 48), (110, 48), (200, 48), (20, 88), (110, 88), (200, 88)]
    for x, y in boxes:
        pd.rectangle([x, y, x + 62, y + 26], fill=(36, 92, 154, 255), outline=(28, 26, 42, 255))
        pd.line([(x + 8, y + 8), (x + 52, y + 8)], fill=(210, 230, 250, 255))
        pd.line([(x + 8, y + 16), (x + 36, y + 16)], fill=(210, 230, 250, 255))
    mounted_panel(img, d, iso, -1.55, 1.55, 0.05, 22, 72, panel, frame=(52, 58, 70, 255))
    return img

def coffee_machine() -> Image.Image:
    w, h = 110, 160
    img, d = new_obj(w, h)
    iso = Iso(55, 94)
    object_shadow(d, 55, 140, 22, 6, 30)
    iso_box(d, iso, -0.45, -0.34, 0.45, 0.34, 54, (226, 228, 232, 255), (104, 110, 122, 255), (72, 76, 88, 255))
    panel = Image.new("RGBA", (100, 60), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rectangle([0, 0, 99, 59], fill=(28, 32, 42, 255), outline=(28, 26, 42, 255))
    pd.rectangle([5, 5, 94, 34], fill=(96, 164, 188, 255), outline=(28, 26, 42, 255))
    draw_text(pd, (18, 12), "KOPI", (24, 54, 112, 255), 2)
    pd.rectangle([5, 40, 94, 54], fill=(56, 60, 72, 255), outline=(110, 116, 128, 255))
    for i in range(3):
        pd.ellipse([10 + i * 12, 44, 14 + i * 12, 48], fill=(245, 196, 32, 255), outline=(28, 26, 42, 255))
    mounted_panel(img, d, iso, -0.36, 0.36, 0.341, 30, 50, panel, frame=(64, 68, 80, 255), inset=0.02)
    return img

def build_hq_lobby():
    w, h = 30, 24
    objects = [
        obj("reception", "reception_desk", 15, 5, 4, 1, interactive={
            "type": "hq_info", "title": "Resepsionis Jasa Marga", "text": "Selamat datang di Kantor Pusat. Lantai eksekutif dapat diakses sesuai jenjang karier.",
            "action": "Tanya resepsionis",
        }),
        obj("elevator", "elevator", 25, 4, 2, 1, interactive={
            "type": "portal", "to": "executive", "title": "Lift Eksekutif", "text": "Lift menuju lantai eksekutif. Butuh jenjang karier Manager ke atas.",
            "action": "Naik lift", "requires_rank": 5,
        }),
        obj("elevator_back", "elevator", 4, 4, 2, 1, interactive={
            "type": "info", "title": "Lift Lobby", "text": "Lift menuju lobby utama dan plaza.",
        }),
        obj("org_board", "org_chart_board", 15, 18, 4, 1, interactive={
            "type": "org", "title": "Struktur Organisasi", "text": "Bagan organisasi Jasa Marga dalam dunia JETRO RPG. Jabatan di sini adalah fiksi permainan.",
            "action": "Lihat struktur",
        }),
        obj("plaque", "memory_plaque", 4, 14, 2, 1, interactive={
            "type": "monument", "title": "Sejarah Jasa Marga", "text": "Jasa Marga membangun dan mengoperasikan jalan tol untuk menghubungkan Indonesia.",
        }),
        obj("plant_a", "indoor_plant", 3, 20, 1, 1),
        obj("plant_b", "indoor_plant", 26, 20, 1, 1),
        obj("sofa_a", "sofa", 8, 12, 2, 1, interactive={"type": "sit", "title": "Sofa Lobby", "text": "Duduk sejenak di lobby."}),
        obj("sofa_b", "sofa", 20, 12, 2, 1, interactive={"type": "sit", "title": "Sofa Lobby", "text": "Duduk sejenak di lobby."}),
        obj("coffee", "coffee_machine", 3, 8, 1, 1),
    ]
    portals = [
        {"id": "p_plaza", "x": 15, "y": 20, "to": "plaza", "label": "Keluar ke Jetro Plaza", "spawn": [21, 12], "sprite": "portal_exit_hq_lobby"},
    ]
    return build_interior("hq_lobby", "HQ Lobby", "Lantai Dasar Jasa Marga", "interior", "carpet_blue", objects, portals,
                          {"x": 15, "y": 16, "direction": "N"}, w, h,
                          "Lobby Kantor Pusat. Resepsionis, bagan organisasi, dan lift eksekutif.")


def build_executive():
    w, h = 32, 26
    objects = [
        obj("boardroom", "boardroom_table", 16, 10, 5, 2, interactive={
            "type": "corporate", "title": "Ruang Rapat Direksi", "text": "Rapat koordinasi direksi. Simulasikan rapat, ambil notulen, dan dapatkan Career XP.",
            "action": "Mulai rapat", "quest_action": "boardroom",
        }),
        obj("podium", "podium", 16, 17, 2, 1, interactive={
            "type": "corporate", "title": "Podium Town Hall", "text": "Sampaikan pidato motivasi. Hanya Dirut atau admin yang dapat memulai town hall.",
            "action": "Pidato", "quest_action": "speech",
        }),
        obj("reports", "report_wall", 26, 4, 4, 1, interactive={
            "type": "corporate", "title": "Performance Review", "text": "Tinjau laporan performa fiktif. Semua angka adalah konten permainan.",
            "action": "Review laporan", "quest_action": "report",
        }),
        obj("sofa_a", "sofa", 6, 8, 2, 1, interactive={"type": "sit", "title": "Executive Lounge", "text": "Duduk di lounge eksekutif."}),
        obj("sofa_b", "sofa", 6, 13, 2, 1, interactive={"type": "sit", "title": "Executive Lounge", "text": "Duduk di lounge eksekutif."}),
        obj("coffee", "coffee_machine", 28, 8, 1, 1),
        obj("elevator", "elevator", 16, 3, 2, 1, interactive={
            "type": "portal", "to": "dirut", "title": "Lift Direktur Utama", "text": "Lift khusus menuju kantor Dirut. Hanya Direktur Utama (fiktif) atau admin yang dapat masuk.",
            "action": "Masuk", "requires_rank": 9,
        }),
        obj("elevator_back", "elevator", 4, 3, 2, 1, interactive={
            "type": "portal", "to": "hq_lobby", "title": "Lift Lobby", "text": "Kembali ke lobby.",
        }),
        obj("plant_a", "indoor_plant", 3, 22, 1, 1),
        obj("plant_b", "indoor_plant", 28, 22, 1, 1),
        obj("banner", "emblem_banner", 2, 5, 1, 1),
    ]
    portals = [
        {"id": "p_lobby", "x": 16, "y": 21, "to": "hq_lobby", "label": "Lift ke Lobby", "spawn": [25, 6], "sprite": "portal_exit_executive"},
    ]
    return build_interior("executive", "Executive Floor", "Direksi & Boardroom", "interior", "carpet_blue", objects, portals,
                          {"x": 16, "y": 15, "direction": "N"}, w, h,
                          "Lantai eksekutif: boardroom, lounge, dan lift menuju kantor Dirut.")


def build_dirut():
    w, h = 28, 22
    objects = [
        obj("dirut_desk", "dirut_desk", 14, 8, 4, 2, interactive={
            "type": "dirut_desk", "title": "Meja Direktur Utama", "text": "Meja kerja Dirut. Ada tumpukan dokumen yang sebenarnya tidak perlu ditandatangani.",
            "action": "Periksa meja", "quest_action": "dirut_desk",
        }),
        obj("dirut_chair", "executive_chair", 14, 11, 1, 1, interactive={
            "type": "sit_chair", "title": "Kursi Direktur Utama", "text": "Kursi paling legendaris di JETRO CITY. Duduk dan rasakan menjadi bos fiktif.",
            "action": "Duduk", "quest_action": "sit_chair",
        }),
        obj("reports", "report_wall", 6, 3, 4, 1, interactive={
            "type": "corporate", "title": "Laporan Fiktif", "text": "Laporan performa dengan angka yang dibuat-buat. Setujui atau tolak sesuka hati.",
            "action": "Review laporan", "quest_action": "report",
        }),
        obj("podium", "podium", 22, 6, 2, 1, interactive={
            "type": "corporate", "title": "Pidato Direktur", "text": "Pidato motivasi untuk seluruh Roadster. Butuh jabatan Dirut atau admin.",
            "action": "Pidato", "quest_action": "speech", "requires_dirut": True,
        }),
        obj("sofa", "sofa", 7, 12, 2, 1, interactive={"type": "sit", "title": "Sofa Direktur", "text": "Duduk di ruang tunggu Dirut."}),
        obj("plant", "indoor_plant", 3, 18, 1, 1),
        obj("coffee", "coffee_machine", 24, 14, 1, 1),
        obj("plaque", "memory_plaque", 10, 18, 2, 1, interactive={
            "type": "monument", "title": "Direktur Utama", "text": "Jabatan fiktif dalam JETRO RPG. Tidak mewakili jabatan nyata di PT Jasa Marga.",
        }),
    ]
    portals = [
        {"id": "p_exec", "x": 14, "y": 18, "to": "executive", "label": "Kembali ke Executive Floor", "spawn": [16, 8], "sprite": "portal_exit_dirut"},
    ]
    return build_interior("dirut", "Dirut Office", "The Final Boss Room", "interior", "carpet_yellow", objects, portals,
                          {"x": 14, "y": 14, "direction": "N"}, w, h,
                          "Kantor Direktur Utama. Kursi legendaris, laporan fiktif, dan kesempatan memimpin town hall.")


# ---------------------------------------------------------------------------
# Map authoring
# ---------------------------------------------------------------------------
def blank_map(w: int, h: int, fill: str) -> list[list[int]]:
    return [[TILE_ID[fill] for _ in range(w)] for _ in range(h)]


def paint(grid, x0, y0, x1, y1, tile):
    for y in range(max(0, y0), min(len(grid), y1 + 1)):
        for x in range(max(0, x0), min(len(grid[0]), x1 + 1)):
            grid[y][x] = TILE_ID[tile]


NONBLOCKING_DECOR = {
    "bench", "streetlight", "planter", "flowerbed", "photo_spot",
    "info_board", "roadster_marker", "crosswalk_decal",
}


def obj(id_, asset, x, y, w=1, h=1, **extra):
    row = {"id": id_, "asset": asset, "x": x, "y": y, "w": w, "h": h, "blocked": []}
    if w and h and asset not in NONBLOCKING_DECOR:
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                row["blocked"].append([xx, yy])
    row.update(extra)
    return row


# ---------------------------------------------------------------------------
# NPC cast
# ---------------------------------------------------------------------------
# NPCs are rendered with the same modular avatar atlas as players. Each entry
# carries appearance, a short greeting and the panel it opens, so the world has
# people to talk to instead of decoration only.
NPCS = {
    "plaza": [
        {
            "id": "npc_rani", "name": "Mba Rani", "role": "Roadster Guide",
            "x": 22, "y": 19, "dir": "S", "panel": "quests",
            "line": "Selamat datang di JETRO CITY! Buka quest harian, lalu jelajahi tiap ruangan.",
            "appearance": {"skin": "tan", "hair": "hair_ponytail", "hairColor": "dark_brown",
                           "top": "top_polo", "topColor": "red", "bottom": "bottom_skirt",
                           "bottomColor": "navy", "shoes": "shoes_sneakers", "shoesColor": "white"},
        },
        {
            "id": "npc_dedi", "name": "Pak Dedi", "role": "HQ Information",
            "x": 26, "y": 17, "dir": "S", "panel": "announcements",
            "line": "Ada event baru? Cek papan pengumuman. Jangan lupa mampir ke HQ.",
            "appearance": {"skin": "bronze", "hair": "hair_buzz", "hairColor": "black",
                           "top": "top_uniform", "bottom": "bottom_trousers", "bottomColor": "black",
                           "shoes": "shoes_formal", "shoesColor": "black", "hat": "hat_cap", "hatColor": "navy"},
        },
        {
            "id": "npc_sinta", "name": "Kak Sinta", "role": "Cafe Barista",
            "x": 11, "y": 19, "dir": "E", "panel": "daily", "wander": 1.8,
            "line": "Kopi dulu, spin harian kemudian. Ada jackpot 1% yang lumayan langka.",
            "appearance": {"skin": "warm", "hair": "hair_bob", "hairColor": "black",
                           "top": "top_sweater", "topColor": "red", "bottom": "bottom_jeans",
                           "bottomColor": "navy", "shoes": "shoes_sneakers", "shoesColor": "white"},
        },
    ],
    "academy": [
        {
            "id": "npc_maya", "name": "Bu Maya", "role": "Learning Coach",
            "x": 18, "y": 8, "dir": "S", "panel": "quests",
            "line": "Materi Roadster 101 ada di papan tulis. Terminal belajar membuka tantangan baru.",
            "appearance": {"skin": "porcelain", "hair": "hair_wavy", "hairColor": "auburn",
                           "top": "top_formal", "topColor": "white", "bottom": "bottom_formal",
                           "bottomColor": "black", "shoes": "shoes_formal", "shoesColor": "black"},
        },
    ],
    "guild": [
        {
            "id": "npc_bagas", "name": "Mas Bagas", "role": "Guild Officer",
            "x": 15, "y": 14, "dir": "S", "panel": "guild",
            "line": "Guild mengikuti divisi JMKH. Lihat anggota, tantangan, dan papan guild.",
            "appearance": {"skin": "tan", "hair": "hair_short", "hairColor": "black",
                           "top": "top_hoodie", "topColor": "navy", "bottom": "bottom_jeans",
                           "bottomColor": "navy", "shoes": "shoes_sneakers", "shoesColor": "white"},
        },
    ],
    "shopping": [
        {
            "id": "npc_vina", "name": "Kak Vina", "role": "Boutique Stylist",
            "x": 17, "y": 8, "dir": "S", "panel": "shop",
            "line": "Coba dulu preview-nya sebelum beli. Semua item tampil di avatar kamu.",
            "appearance": {"skin": "warm", "hair": "hair_long", "hairColor": "brown",
                           "top": "top_jacket", "topColor": "black", "bottom": "bottom_skirt",
                           "bottomColor": "purple", "shoes": "shoes_boots", "shoesColor": "brown"},
        },
    ],
    "arcade": [
        {
            "id": "npc_ryo", "name": "Ryo", "role": "Arcade Regular",
            "x": 13, "y": 10, "dir": "S", "panel": "achievements", "wander": 1.6,
            "line": "Skor tinggi cuma pemanasan. Achievement dan gelar yang bikin beda.",
            "appearance": {"skin": "deep", "hair": "hair_spiky", "hairColor": "black",
                           "top": "top_sport", "topColor": "blue", "bottom": "bottom_shorts",
                           "bottomColor": "green", "shoes": "shoes_sneakers", "shoesColor": "red"},
        },
    ],
    "legends": [
        {
            "id": "npc_laras", "name": "Laras", "role": "Hall Curator",
            "x": 14, "y": 14, "dir": "S", "panel": "leaderboard",
            "line": "Di sini jejak para Roadster disimpan. Papan peringkat menanti namamu.",
            "appearance": {"skin": "bronze", "hair": "hair_bob", "hairColor": "silver",
                           "top": "top_formal", "topColor": "white", "bottom": "bottom_formal",
                           "bottomColor": "black", "shoes": "shoes_formal", "shoesColor": "black"},
        },
    ],
    "hq_lobby": [
        {
            "id": "npc_nadia", "name": "Nadia", "role": "Resepsionis HQ",
            "x": 16, "y": 4, "dir": "S", "panel": "career",
            "line": "Selamat datang di Kantor Pusat. Bagan karier dan struktur organisasi ada di sini.",
            "appearance": {"skin": "tan", "hair": "hair_ponytail", "hairColor": "black",
                           "top": "top_uniform", "bottom": "bottom_skirt", "bottomColor": "navy",
                           "shoes": "shoes_formal", "shoesColor": "black"},
        },
    ],
    "executive": [
        {
            "id": "npc_sekre", "name": "Bu Intan", "role": "Sekretaris Direksi",
            "x": 18, "y": 14, "dir": "S", "panel": "career",
            "line": "Rapat direksi berikutnya ada di boardroom. Pastikan jenjang kariermu cukup.",
            "appearance": {"skin": "porcelain", "hair": "hair_bob", "hairColor": "black",
                           "top": "top_executive", "bottom": "bottom_formal", "bottomColor": "black",
                           "shoes": "shoes_formal", "shoesColor": "black"},
        },
    ],
    "dirut": [
        {
            "id": "npc_dirut", "name": "Dirut Fiktif", "role": "Direktur Utama (fiksi)",
            "x": 16, "y": 13, "dir": "S", "panel": "career",
            "line": "Selamat datang di ruang kerja paling legendaris. Ini jabatan fiksi, ya.",
            "appearance": {"skin": "bronze", "hair": "hair_short", "hairColor": "silver",
                           "top": "top_executive", "bottom": "bottom_formal", "bottomColor": "black",
                           "shoes": "shoes_formal", "shoesColor": "black"},
        },
    ],
}


def build_plaza():
    w, h = 44, 36
    g = blank_map(w, h, "plaza")
    # greenbelt frame
    paint(g, 0, 0, w - 1, 2, "grass")
    paint(g, 0, 33, w - 1, 35, "grass")
    paint(g, 0, 0, 2, h - 1, "grass")
    paint(g, w - 3, 0, w - 1, h - 1, "grass")
    # main road across the front
    paint(g, 0, 28, w - 1, 32, "road")
    for x in range(4, w - 4, 6):
        g[30][x] = TILE_ID["road_line"]
    # crosswalk decal is added as a flat object below
    # plaza heart pattern
    paint(g, 12, 14, 31, 27, "plaza")
    for x in range(13, 31, 4):
        for y in range(15, 27, 4):
            g[y][x] = TILE_ID["plaza_accent"]
    # garden beds near HQ
    paint(g, 5, 6, 9, 11, "grass")
    paint(g, 34, 6, 38, 11, "grass")
    paint(g, 5, 20, 8, 24, "grass")
    paint(g, 35, 20, 38, 24, "grass")
    # hardscape paths
    paint(g, 18, 11, 25, 13, "pavement")
    paint(g, 17, 24, 26, 27, "pavement_alt")
    paint(g, 9, 12, 11, 27, "pavement")
    paint(g, 32, 12, 34, 27, "pavement")
    objects = []
    hq = obj("hq", "hq_building", 21, 8, 18, 7, interactive={
        "type": "hq_entrance", "title": "Jasa Marga Headquarters",
        "text": "Kantor Pusat Jasa Marga. Masuk ke lobby, atau baca informasi perusahaan.",
        "action": "Masuk HQ", "to": "hq_lobby", "radius": 2.4,
    }, label="JASA MARGA HQ")
    # The rendered building is the office slab; the white apron in front is
    # walkable plaza. Blocking the full 18x7 base pushed an invisible wall
    # several tiles into the plaza.
    hq["blocked"] = [[x, y] for y in range(8, 11) for x in range(23, 37)]
    objects.append(hq)
    objects.append(obj("monument", "monument", 17, 21, 3, 2, interactive={
        "type": "monument", "title": "Monumen Jasa Marga",
        "text": "JASA MARGA — membangun jalan tol untuk negeri. JETRO ROADSTER Batch 2 2026.",
    }, label="Monumen"))
    objects.append(obj("info_board", "info_board", 10, 16, 2, 1, interactive={
        "type": "announcements", "title": "Papan Informasi Roadster", "text": "Pengumuman dan event JMKH terbaru.",
    }, label="Papan Informasi"))
    objects.append(obj("photo_spot", "photo_spot", 34, 25, 2, 1, interactive={
        "type": "photo_spot", "title": "Roadster Photo Spot", "text": "Berdiri di bawah arch dan abadikan momen bersama Roadster lain.",
    }, label="Photo Spot"))
    objects.append(obj("memories", "memories_arch", 38, 20, 3, 2, interactive={
        "type": "portal", "to": "legends", "title": "Hall of Memories",
        "text": "Arsip perjalanan Roadster. Masuk ke Hall of Legends.",
    }, label="Hall of Memories"))
    objects.append(obj("kiosk", "hq_kiosk", 16, 15, 1, 1, interactive={
        "type": "hq_info", "title": "HQ Information", "text": "Informasi Jasa Marga Headquarters dan Jetro City.",
    }))
    fountain = obj("fountain", "fountain", 29, 24, 3, 2, interactive={
        "type": "fountain", "title": "Fountain Plaza", "text": "Air mancur ikonik Jetro Plaza.",
    })
    fountain["blocked"] = [[30, 24], [31, 24], [30, 25], [31, 25]]
    objects.append(fountain)
    objects.append(obj("gather_marker", "roadster_marker", 15, 23, 0, 0, interactive={
        "type": "gather", "title": "Roadster Gathering Area", "text": "Area berkumpul Roadster. Emote, ngobrol, dan foto bersama.",
    }))
    objects.append(obj("cafe", "cafe", 6, 15, 4, 3, interactive={
        "type": "cafe", "title": "Roadster Cafe", "text": "Kopi, cerita, dan rekan baru. Tempat santai para Roadster.",
    }))
    objects.append(obj("cafe_table_a", "cafe_table", 10, 18, 1, 1, interactive={
        "type": "sit", "title": "Meja Kafe", "text": "Duduk dan nikmati suasana plaza.",
    }))
    objects.append(obj("cafe_table_b", "cafe_table", 7, 20, 1, 1, interactive={
        "type": "sit", "title": "Meja Kafe", "text": "Duduk dan nikmati suasana plaza.",
    }))
    # benches
    for i, (x, y) in enumerate([(13, 15), (36, 15), (14, 26), (28, 26), (10, 23), (33, 18)]):
        objects.append(obj(f"bench_{i}", "bench", x, y, 2, 1, interactive={
            "type": "sit", "title": "Bangku Plaza", "text": "Duduk sebentar dan sapa Roadster lain.",
        }))
    # street lights
    for i, (x, y) in enumerate([(12, 13), (33, 16), (12, 27), (34, 27), (4, 27), (39, 27)]):
        objects.append(obj(f"lamp_{i}", "streetlight", x, y, 1, 1))
    # trees
    for i, (x, y) in enumerate([(3, 4), (6, 4), (9, 4), (37, 4), (40, 4), (3, 12), (4, 20), (40, 12), (42, 22),
                                (3, 25), (6, 26), (38, 25), (41, 23), (40, 17), (8, 10)]):
        objects.append(obj(f"tree_{i}", "tree_a" if i % 3 == 0 else "tree_b" if i % 3 == 1 else "tree_c", x, y, 1, 1))
    # planters and flowers
    for i, (x, y) in enumerate([(15, 13), (26, 16), (16, 27), (26, 26)]):
        objects.append(obj(f"planter_{i}", "planter", x, y, 1, 1))
    for i, (x, y, asset) in enumerate([(6, 12, "flowerbed"), (35, 16, "flowerbed"), (6, 25, "flowerbed"), (36, 26, "flowerbed")]):
        objects.append(obj(f"flowers_{i}", asset, x, y, 2, 1))
    # aligned zebra crossing across the road (flat ground decal)
    objects.append({"id": "crosswalk", "asset": "crosswalk_decal", "x": 19, "y": 28,
                    "w": 6, "h": 4, "blocked": [], "flat": True, "scale": 0.75})
    # toll-road identity: gantry spans the lanes, clear of the plaza landmarks
    gate = obj("toll_gate", "toll_gate_mini", 12, 28, 2, 5, interactive={
        "type": "info", "title": "Gerbang Tol", "text": "Gerbang tol - simbol Jasa Marga sebagai pengelola jalan tol.",
    })
    gate["blocked"] = [[12, 28], [13, 28], [12, 32], [13, 32]]
    gate["depthBias"] = -450
    objects.append(gate)
    objects.append(obj("highway_sign", "highway_sign", 4, 29, 2, 1, interactive={
        "type": "info", "title": "Rambu Jetro City", "text": "JETRO CITY — kawasan sosial Roadster Batch 2.",
    }))
    # roadster marker is drawn on the ground: keep it non-blocking
    # portals
    portals = [
        {"id": "p_hq", "x": 30, "y": 15, "to": "hq_lobby", "label": "Jasa Marga HQ", "spawn": [15, 16], "noClear": True, "sprite": "portal_hq_lobby"},
        {"id": "p_academy", "x": 3, "y": 17, "to": "academy", "label": "Training Academy", "spawn": [15, 17], "sprite": "portal_academy"},
        {"id": "p_shopping", "x": 40, "y": 13, "to": "shopping", "label": "Shopping District", "spawn": [15, 17], "sprite": "portal_shopping"},
        {"id": "p_guild", "x": 40, "y": 26, "to": "guild", "label": "Guild Hall", "spawn": [15, 17], "sprite": "portal_guild"},
        {"id": "p_arcade", "x": 4, "y": 22, "to": "arcade", "label": "Arcade", "spawn": [13, 15], "sprite": "portal_arcade"},
    ]
    return {
        "id": "plaza", "name": "Jetro Plaza", "subtitle": "Jasa Marga Headquarters",
        "width": w, "height": h, "tileWidth": TILE_W, "tileHeight": TILE_H,
        "ground": g, "objects": objects, "portals": portals,
        "spawn": {"x": 21, "y": 25, "direction": "S"},
        "npcs": NPCS.get("plaza", []),
        "ambient": "city", "camera": {"zoom": 2.0},
        "intro": "Plaza utama Roadster. Markas besar Jasa Marga, monumen, dan titik kumpul angkatan.",
        "interactRadius": 2.2,
    }


def build_interior(id_, name, subtitle, fill, accent, objects, portals, spawn, w=30, h=24, intro=""):
    g = blank_map(w, h, fill)
    collision = [[0 for _ in range(w)] for _ in range(h)]
    for yy in range(h):
        for xx in range(w):
            if xx < 3 or yy < 3 or xx >= w - 3 or yy >= h - 3:
                collision[yy][xx] = 1
    # walls: two-tile border
    for y in range(h):
        for x in range(w):
            if x < 1 or y < 1 or x >= w - 1 or y >= h - 1:
                g[y][x] = TILE_ID["void"]
    # wall band
    paint(g, 1, 1, w - 2, 2, "pavement_alt")
    paint(g, 1, 1, 2, h - 2, "pavement_alt")
    paint(g, w - 3, 1, w - 2, h - 2, "pavement_alt")
    paint(g, 1, h - 3, w - 2, h - 2, "pavement_alt")
    # accent carpet
    paint(g, 5, 5, w - 6, h - 6, accent)
    return {
        "id": id_, "name": name, "subtitle": subtitle,
        "width": w, "height": h, "tileWidth": TILE_W, "tileHeight": TILE_H,
        "ground": g, "collision": collision, "objects": objects, "portals": portals,
        "npcs": NPCS.get(id_, []), "spawn": spawn,
        "ambient": id_, "camera": {"zoom": 2.2}, "intro": intro, "interactRadius": 2.0,
    }


def build_academy():
    w, h = 30, 24
    objects = [
        obj("whiteboard", "whiteboard", 15, 3, 3, 1, interactive={
            "type": "learn", "title": "Roadster 101", "text": "Sesi dasar Roadster: nilai, budaya, dan perjalanan Jasa Marga.",
            "action": "Baca materi", "quest_action": "learn",
        }),
        obj("projector", "projector", 10, 4, 1, 1),
        obj("bookshelf_a", "bookshelf", 4, 5, 1, 1),
        obj("bookshelf_b", "bookshelf", 5, 5, 1, 1),
        obj("bookshelf_c", "bookshelf", 25, 5, 1, 1),
        obj("computer_a", "computer", 8, 18, 1, 1, interactive={
            "type": "learn", "title": "Learning Terminal", "text": "Akses materi JMKH dan tantangan belajar.",
            "action": "Buka terminal", "quest_action": "learn",
        }),
        obj("computer_b", "computer", 11, 18, 1, 1, interactive={
            "type": "learn", "title": "Learning Terminal", "text": "Akses materi JMKH dan tantangan belajar.",
            "action": "Buka terminal", "quest_action": "learn",
        }),
        obj("desk_a", "desk", 12, 10, 2, 1), obj("chair_a", "chair", 13, 12, 1, 1),
        obj("desk_b", "desk", 16, 10, 2, 1), obj("chair_b", "chair", 17, 12, 1, 1),
        obj("desk_c", "desk", 20, 10, 2, 1), obj("chair_c", "chair", 21, 12, 1, 1),
        obj("desk_d", "desk", 12, 15, 2, 1), obj("chair_d", "chair", 13, 17, 1, 1),
        obj("desk_e", "desk", 16, 15, 2, 1), obj("chair_e", "chair", 17, 17, 1, 1),
        obj("desk_f", "desk", 20, 15, 2, 1), obj("chair_f", "chair", 21, 17, 1, 1),
        obj("plant_a", "indoor_plant", 3, 18, 1, 1),
        obj("plant_b", "indoor_plant", 26, 18, 1, 1),
        obj("plant_c", "indoor_plant", 26, 4, 1, 1),
        obj("banner", "emblem_banner", 2, 9, 1, 1),
    ]
    portals = [{"id": "p_plaza", "x": 15, "y": 20, "to": "plaza", "label": "Kembali ke Jetro Plaza", "spawn": [21, 26], "sprite": "portal_exit_academy"}]
    return build_interior("academy", "Training Academy", "Roadster Learning Center", "wood", "carpet_blue", objects, portals,
                          {"x": 15, "y": 16, "direction": "N"}, w, h,
                          "Ruang belajar Roadster. Materi, terminal, dan tantangan pengetahuan.")


def build_guild():
    w, h = 30, 24
    objects = [
        obj("guild_banner_frame", "guild_banner_frame", 13, 7, 4, 1),
        obj("meeting_table", "meeting_table", 15, 11, 4, 2, interactive={
            "type": "guild", "title": "Meja Divisi", "text": "Ruang koordinasi guild divisi. Lihat papan guild dan tantangan bersama.",
            "action": "Buka guild",
        }),
        obj("bulletin", "bulletin_board", 15, 3, 3, 1, interactive={
            "type": "guild", "title": "Papan Guild", "text": "Pengumuman dan tantangan guild divisi.",
            "action": "Baca papan", "quest_action": "guild",
        }),
        obj("banner_a", "emblem_banner", 4, 5, 1, 1),
        obj("banner_b", "emblem_banner", 26, 5, 1, 1),
        obj("banner_c", "emblem_banner", 4, 14, 1, 1),
        obj("banner_d", "emblem_banner", 26, 14, 1, 1),
        obj("achievement_wall", "achievement_wall", 15, 19, 4, 1),
        obj("trophy_a", "trophy_case", 8, 6, 1, 1),
        obj("trophy_b", "trophy_case", 22, 6, 1, 1),
        obj("plant_a", "indoor_plant", 3, 18, 1, 1),
        obj("plant_b", "indoor_plant", 27, 18, 1, 1),
    ]
    portals = [{"id": "p_plaza", "x": 15, "y": 20, "to": "plaza", "label": "Kembali ke Jetro Plaza", "spawn": [21, 26], "sprite": "portal_exit_guild"}]
    return build_interior("guild", "Guild Hall", "Divisi Roadster", "interior", "carpet_yellow", objects, portals,
                          {"x": 15, "y": 16, "direction": "N"}, w, h,
                          "Balai guild divisi. Tempat koordinasi, tantangan, dan kebanggaan divisi.")


def build_shopping():
    w, h = 30, 24
    objects = [
        obj("counter", "shop_counter", 15, 5, 4, 1, interactive={
            "type": "shop", "title": "Katalog Kosmetik", "text": "Beli outfit, aksesori, dan efek dengan JET Coins.",
            "action": "Buka toko", "shop": "cosmetic",
        }),
        obj("display_a", "display_window", 5, 6, 2, 1, interactive={
            "type": "shop", "title": "Display Outfit", "text": "Koleksi outfit terbaru Roadster.", "action": "Lihat outfit", "shop": "outfit",
        }),
        obj("display_b", "display_window", 23, 6, 2, 1, interactive={
            "type": "shop", "title": "Display Kosmetik", "text": "Aksesori dan efek spesial.", "action": "Lihat kosmetik", "shop": "cosmetic",
        }),
        obj("mannequin_a", "mannequin", 8, 10, 1, 1), obj("mannequin_b", "mannequin", 10, 10, 1, 1),
        obj("mannequin_c", "mannequin", 20, 10, 1, 1), obj("mannequin_d", "mannequin", 22, 10, 1, 1),
        obj("rail_a", "shop_counter", 6, 14, 3, 1), obj("rail_b", "shop_counter", 21, 14, 3, 1),
        obj("plant_a", "indoor_plant", 3, 20, 1, 1), obj("plant_b", "indoor_plant", 27, 20, 1, 1),
    ]
    portals = [{"id": "p_plaza", "x": 15, "y": 20, "to": "plaza", "label": "Kembali ke Jetro Plaza", "spawn": [21, 26], "sprite": "portal_exit_shopping"}]
    return build_interior("shopping", "Shopping District", "Roadster Boutique", "interior", "carpet_yellow", objects, portals,
                          {"x": 15, "y": 16, "direction": "N"}, w, h,
                          "Butik Roadster. Koleksi outfit, aksesori, dan kosmetik musiman.")


def build_arcade():
    w, h = 26, 22
    objects = [
        obj("scoreboard", "scoreboard", 13, 3, 3, 1, interactive={
            "type": "arcade", "title": "High Scores", "text": "Papan skor arcade Roadster.",
            "action": "Lihat skor", "quest_action": "arcade",
        }),
        obj("arcade_a", "arcade_machine", 5, 7, 1, 1), obj("arcade_b", "arcade_machine", 7, 7, 1, 1),
        obj("arcade_c", "arcade_machine", 9, 7, 1, 1), obj("arcade_d", "arcade_machine", 16, 7, 1, 1),
        obj("arcade_e", "arcade_machine", 18, 7, 1, 1), obj("arcade_f", "arcade_machine", 20, 7, 1, 1),
        obj("arcade_g", "arcade_machine", 5, 12, 1, 1), obj("arcade_h", "arcade_machine", 7, 12, 1, 1),
        obj("arcade_i", "arcade_machine", 18, 12, 1, 1), obj("arcade_j", "arcade_machine", 20, 12, 1, 1),
        obj("stool_a", "stool", 10, 10, 1, 1), obj("stool_b", "stool", 15, 10, 1, 1),
        obj("stool_c", "stool", 10, 15, 1, 1), obj("stool_d", "stool", 15, 15, 1, 1),
        obj("plant_a", "indoor_plant", 3, 18, 1, 1), obj("plant_b", "indoor_plant", 22, 18, 1, 1),
    ]
    portals = [{"id": "p_plaza", "x": 13, "y": 18, "to": "plaza", "label": "Kembali ke Jetro Plaza", "spawn": [6, 25], "sprite": "portal_exit_arcade"}]
    return build_interior("arcade", "Arcade", "Roadster Game Corner", "carpet_blue", "carpet_blue", objects, portals,
                          {"x": 13, "y": 14, "direction": "N"}, w, h,
                          "Sudut permainan Roadster. Cabinet arcade, skor, dan tantangan santai.")


def build_legends():
    w, h = 26, 22
    objects = [
        obj("trophy_a", "trophy_case", 5, 5, 1, 1), obj("trophy_b", "trophy_case", 8, 5, 1, 1),
        obj("trophy_c", "trophy_case", 18, 5, 1, 1), obj("trophy_d", "trophy_case", 21, 5, 1, 1),
        obj("photo_a", "photo_frame", 5, 11, 1, 1), obj("photo_b", "photo_frame", 8, 11, 1, 1),
        obj("photo_c", "photo_frame", 18, 11, 1, 1), obj("photo_d", "photo_frame", 21, 11, 1, 1),
        obj("achieve_wall", "achievement_wall", 13, 3, 4, 1),
        obj("plaque", "memory_plaque", 13, 16, 2, 1, interactive={
            "type": "monument", "title": "Hall of Memories", "text": "Jejak perjalanan Roadster Batch 2 — dari hari pertama hingga hari ini.",
        }),
        obj("plant_a", "indoor_plant", 3, 18, 1, 1), obj("plant_b", "indoor_plant", 22, 18, 1, 1),
    ]
    portals = [{"id": "p_plaza", "x": 13, "y": 18, "to": "plaza", "label": "Kembali ke Jetro Plaza", "spawn": [37, 19], "sprite": "portal_exit_legends"}]
    return build_interior("legends", "Hall of Legends", "Roadster Memory Archive", "carpet_blue", "carpet_blue", objects, portals,
                          {"x": 13, "y": 14, "direction": "N"}, w, h,
                          "Galeri kenangan dan pencapaian Roadster. Tempat cerita angkatan disimpan.")
