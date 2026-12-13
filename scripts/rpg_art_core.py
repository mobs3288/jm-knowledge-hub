"""Shared pixel-art primitives for JETRO RPG.

Everything in this module is deterministic: the same repository always produces
the same sprite sheets.  Characters are drawn from one skeleton pose per
(animation, direction, frame), so every modular clothing layer lines up by
construction.
"""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw

# ---------------------------------------------------------------------------
# Palette and geometry constants
# ---------------------------------------------------------------------------
FRAME_W = 32
FRAME_H = 48
COLS = 16
ANCHOR_X = 16
ANCHOR_Y = 45

INK = (28, 26, 42, 255)
INK_SOFT = (52, 48, 70, 255)
WHITE = (255, 255, 255, 255)
G1 = (236, 236, 240, 255)
G2 = (205, 205, 214, 255)
G3 = (168, 168, 181, 255)
G4 = (126, 126, 143, 255)

DIRECTIONS = ["S", "N", "E", "W"]
ANIMS = [
    ("idle", 4),
    ("walk", 8),
    ("run", 6),
    ("sit", 2),
    ("dance", 8),
    ("wave", 4),
    ("interact", 4),
    ("celebrate", 6),
    ("sad", 4),
    ("laugh", 4),
    ("sleep", 2),
    ("point", 4),
    ("clap", 4),
    ("cry", 4),
]
ANIM_FRAMES = {name: count for name, count in ANIMS}
ANIM_OFFSET = {}
ANIM_TOTAL = 0
for _name, _count in ANIMS:
    ANIM_OFFSET[_name] = ANIM_TOTAL
    ANIM_TOTAL += _count
FRAMES_PER_DIR = ANIM_TOTAL
TOTAL_FRAMES = FRAMES_PER_DIR * len(DIRECTIONS)


def frame_index(anim: str, direction: str, local: int) -> int:
    d = DIRECTIONS.index(direction)
    return d * FRAMES_PER_DIR + ANIM_OFFSET[anim] + local


def rgb(hex_value: str) -> tuple[int, int, int, int]:
    hex_value = hex_value.lstrip("#")
    return (
        int(hex_value[0:2], 16),
        int(hex_value[2:4], 16),
        int(hex_value[4:6], 16),
        255,
    )


def shade(color: tuple[int, int, int, int], factor: float) -> tuple[int, int, int, int]:
    return (
        max(0, min(255, int(color[0] * factor))),
        max(0, min(255, int(color[1] * factor))),
        max(0, min(255, int(color[2] * factor))),
        color[3],
    )


def mix(a, b, t: float):
    return tuple(int(a[i] * (1 - t) + b[i] * t) for i in range(4))


# ---------------------------------------------------------------------------
# Tiny 5x7 bitmap font (uppercase only) for in-world signage
# ---------------------------------------------------------------------------
FONT = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "G": ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "J": ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
    "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
    ".": ["00000", "00000", "00000", "00000", "00000", "00110", "00110"],
    "'": ["00100", "00100", "00000", "00000", "00000", "00000", "00000"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def text_width(text: str, scale: int = 1) -> int:
    return max(0, len(text) * 6 - 1) * scale


def draw_text(draw: ImageDraw.ImageDraw, xy, text: str, color, scale: int = 1):
    """Draw crisp bitmap text. Returns the width drawn."""
    x, y = int(xy[0]), int(xy[1])
    start = x
    for ch in str(text).upper():
        glyph = FONT.get(ch, FONT[" "])
        for gy, row in enumerate(glyph):
            for gx, bit in enumerate(row):
                if bit == "1":
                    draw.rectangle(
                        [x + gx * scale, y + gy * scale, x + gx * scale + scale - 1, y + gy * scale + scale - 1],
                        fill=color,
                    )
        x += 6 * scale
    return x - start


# ---------------------------------------------------------------------------
# Isometric helpers
# ---------------------------------------------------------------------------
class Iso:
    def __init__(self, origin_x: float, origin_y: float, tile_w: int = 64, tile_h: int = 32):
        self.ox = origin_x
        self.oy = origin_y
        self.tw = tile_w
        self.th = tile_h

    def pt(self, x: float, y: float, z: float = 0.0):
        return (self.ox + (x - y) * (self.tw / 2), self.oy + (x + y) * (self.th / 2) - z)

    def poly(self, points):
        return [self.pt(*p) for p in points]


def polygon_shadow(draw, pts, alpha=42):
    draw.polygon(pts, fill=(20, 30, 30, alpha))


def iso_box(
    draw: ImageDraw.ImageDraw,
    iso: Iso,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    height: float,
    top,
    left,
    right,
    outline=INK,
):
    """Draw an isometric box.  left = face towards +y, right = face towards +x."""
    # ground corners
    gb = iso.pt(x1, y1, 0)
    gl = iso.pt(x0, y1, 0)
    gr = iso.pt(x1, y0, 0)
    gt = iso.pt(x0, y0, 0)
    # top corners
    tb = iso.pt(x1, y1, height)
    tl = iso.pt(x0, y1, height)
    tr = iso.pt(x1, y0, height)
    tt = iso.pt(x0, y0, height)
    # right face (+x): gt/gr/tb/tt
    draw.polygon([gr, gb, tb, tr], fill=right, outline=outline)
    # left face (+y): gl/gb/tb/tl
    draw.polygon([gl, gb, tb, tl], fill=left, outline=outline)
    # top diamond
    draw.polygon([tt, tl, tb, tr], fill=top, outline=outline)


def face_quad(iso: Iso, axis: str, fixed: float, a0: float, a1: float, z0: float, z1: float):
    """Quad on a visible face.

    axis='y' -> the face parallel to the x axis at y=fixed (left face).
    axis='x' -> the face parallel to the y axis at x=fixed (right face).
    """
    if axis == "y":
        p = [iso.pt(a0, fixed, z0), iso.pt(a1, fixed, z0), iso.pt(a1, fixed, z1), iso.pt(a0, fixed, z1)]
    else:
        p = [iso.pt(fixed, a0, z0), iso.pt(fixed, a1, z0), iso.pt(fixed, a1, z1), iso.pt(fixed, a0, z1)]
    return p


def iso_window(
    draw,
    iso: Iso,
    axis: str,
    fixed: float,
    a0: float,
    a1: float,
    z0: float,
    z1: float,
    color,
    frame_color=None,
    inset=0.06,
):
    """Draw a glass window panel on an iso face with a frame."""
    a0i, a1i = a0 + inset, a1 - inset
    z0i, z1i = z0 + inset * 8, z1 - inset * 8
    if a1i <= a0i or z1i <= z0i:
        return
    if frame_color:
        draw.polygon(face_quad(iso, axis, fixed, a0, a1, z0, z1), fill=frame_color, outline=INK)
    draw.polygon(face_quad(iso, axis, fixed, a0i, a1i, z0i, z1i), fill=color)
    # reflection line
    if z1i - z0i > 6:
        p1 = face_quad(iso, axis, fixed, a0i, a0i + (a1i - a0i) * 0.35, z0i + 2, z0i + 3)
        draw.polygon(p1, fill=(255, 255, 255, 60))


# ---------------------------------------------------------------------------
# Character pose model
# ---------------------------------------------------------------------------
def _side(direction: str) -> str:
    return "side" if direction in ("E", "W") else "front"


def pose(anim: str, local: int, direction: str) -> dict:
    """Return a deterministic pose in pixel space for one animation frame."""
    count = ANIM_FRAMES[anim]
    phase = (local / count) * math.tau
    side = _side(direction)
    mirrored = direction == "W"
    sgn = -1 if mirrored else 1

    p = {
        "body_dy": 0,
        "head_dx": 0,
        "head_dy": 0,
        "lean": 0,
        "expr": "normal",
        "sit": False,
        "sleep": False,
        "side": side,
        "mirror": mirrored,
        "dir": direction,
        "left_hand": None,
        "right_hand": None,
        "left_foot": None,
        "right_foot": None,
        "hair_wind": 0,
    }

    # Base joint positions (screen coords, facing south)
    if side == "front":
        p["head"] = (16, 14)
        p["shoulders"] = [(11, 24), (21, 24)]
        p["hips"] = [(13, 33), (19, 33)]
        p["hands"] = [(9, 32), (23, 32)]
        p["feet"] = [(12, 44), (20, 44)]
    else:
        # near-side profile; far joints sit slightly behind the torso
        p["head"] = (17, 14)
        p["shoulders"] = [(14, 24), (18, 24)]
        p["hips"] = [(15, 33), (18, 33)]
        p["hands"] = [(12, 32), (20, 32)]
        p["feet"] = [(14, 44), (20, 44)]

    if anim == "idle":
        bob = [0, 0, 1, 0][local % 4]
        p["body_dy"] = bob
        p["head_dy"] = bob
    elif anim == "walk":
        step = math.sin(phase)
        bob = 1 if (local % 4) in (1, 3) else 0
        p["body_dy"] = -bob
        p["head_dy"] = -bob
        p["expr"] = "normal"
        if side == "front":
            p["feet"] = [(12 + int(round(step * 2)), 44 - (1 if step > 0.3 else 0)),
                         (20 - int(round(step * 2)), 44 - (1 if step < -0.3 else 0))]
            p["hands"] = [(9 - int(round(step * 1)), 32), (23 + int(round(step * 1)), 32)]
        else:
            p["feet"] = [(14 - int(round(step * 3)), 44 - (1 if step > 0.2 else 0)),
                         (20 + int(round(step * 3)), 44 - (1 if step < -0.2 else 0))]
            p["hands"] = [(12 - int(round(step * 3)), 32), (20 + int(round(step * 3)), 32)]
    elif anim == "run":
        step = math.sin(phase)
        p["lean"] = 1
        p["body_dy"] = -1 if local % 2 else 0
        p["head_dy"] = p["body_dy"] - 1
        p["expr"] = "normal"
        if side == "front":
            p["feet"] = [(12 + int(round(step * 3)), 44 - (2 if step > 0.2 else 0)),
                         (20 - int(round(step * 3)), 44 - (2 if step < -0.2 else 0))]
            p["hands"] = [(8 - int(round(step * 2)), 30), (24 + int(round(step * 2)), 30)]
        else:
            p["feet"] = [(13 - int(round(step * 4)), 44 - (2 if step > 0.2 else 0)),
                         (20 + int(round(step * 4)), 44 - (2 if step < -0.2 else 0))]
            p["hands"] = [(11 - int(round(step * 4)), 30), (21 + int(round(step * 4)), 30)]
    elif anim == "sit":
        p["sit"] = True
        p["body_dy"] = 2 + local
        p["head_dy"] = 2 + local
        if side == "front":
            p["hips"] = [(13, 35), (19, 35)]
            p["feet"] = [(12, 43), (20, 43)]
            p["hands"] = [(12, 37), (20, 37)]
        else:
            p["hips"] = [(15, 35), (18, 35)]
            p["feet"] = [(22, 42), (17, 42)]
            p["hands"] = [(20, 37), (16, 38)]
    elif anim == "dance":
        sway = int(round(math.sin(phase) * 2))
        bounce = 1 if local % 2 else 0
        p["body_dy"] = -bounce
        p["head_dy"] = -bounce + (1 if local % 4 == 2 else 0)
        p["head_dx"] = int(round(math.sin(phase) * 1))
        p["expr"] = "happy"
        if local % 4 == 0:
            p["hands"] = [(7, 15), (23, 30)]
        elif local % 4 == 1:
            p["hands"] = [(9, 13), (24, 18)]
        elif local % 4 == 2:
            p["hands"] = [(8, 18), (23, 14)]
        else:
            p["hands"] = [(10, 30), (21, 16)]
        if side == "front":
            p["feet"] = [(12 - sway, 44), (20 + sway, 44 - (1 if local % 2 else 0))]
        else:
            p["feet"] = [(14 - sway, 44), (20 + sway, 44 - (1 if local % 2 else 0))]
    elif anim == "wave":
        p["expr"] = "happy"
        p["head_dy"] = -1 if local % 2 else 0
        wave = [0, 1, 1, 0][local % 4]
        if side == "front":
            p["hands"] = [(9, 31), (24 + wave, 12)]
        else:
            p["hands"] = [(12, 31), (23 + wave, 13)]
    elif anim == "interact":
        p["expr"] = "normal"
        reach = [0, 1, 2, 1][local % 4]
        if side == "front":
            p["hands"] = [(9, 32), (23 + reach, 27 - reach)]
        else:
            p["hands"] = [(12, 32), (21 + reach, 27 - reach)]
    elif anim == "celebrate":
        jump = [0, 2, 3, 2, 1, 0][local % 6]
        p["body_dy"] = -jump
        p["head_dy"] = -jump
        p["expr"] = "happy"
        p["hands"] = [(7, 14 - jump), (24, 14 - jump)]
    elif anim == "sad":
        p["body_dy"] = 1
        p["head_dy"] = 2
        p["head_dx"] = 0
        p["expr"] = "sad"
        p["hands"] = [(10, 34), (22, 34)]
    elif anim == "laugh":
        p["body_dy"] = [0, -1, 0, 1][local % 4]
        p["head_dy"] = -1 + p["body_dy"]
        p["expr"] = "laugh"
        p["hands"] = [(13, 29), (19, 29)]
    elif anim == "sleep":
        p["sleep"] = True
        p["body_dy"] = 4 + local
        p["head_dy"] = 5 + local
        p["head_dx"] = -2
        p["expr"] = "sleep"
        if side == "front":
            p["hands"] = [(13, 22 + local), (18, 22 + local)]
            p["feet"] = [(11, 43), (21, 43)]
        else:
            p["hands"] = [(15, 22 + local), (19, 22 + local)]
            p["feet"] = [(11, 43), (21, 42)]
    elif anim == "point":
        p["expr"] = "normal"
        if side == "front":
            p["hands"] = [(9, 32), (25, 24)]
        else:
            p["hands"] = [(12, 32), (26, 24)]
    elif anim == "clap":
        p["expr"] = "happy"
        gap = [0, 1, 0, 1][local % 4]
        p["hands"] = [(15 - gap, 28), (17 + gap, 28)]
        p["body_dy"] = -1 if local % 2 else 0
    elif anim == "cry":
        p["expr"] = "cry"
        p["body_dy"] = 1
        p["head_dy"] = 2
        p["hands"] = [(12, 20), (20, 20)]

    if p["left_hand"] is None:
        p["left_hand"] = p["hands"][0]
    if p["right_hand"] is None:
        p["right_hand"] = p["hands"][1]
    if p["left_foot"] is None:
        p["left_foot"] = p["feet"][0]
    if p["right_foot"] is None:
        p["right_foot"] = p["feet"][1]

    # apply mirror for west-facing frames
    if mirrored:
        def m(pt):
            return (FRAME_W - pt[0], pt[1])

        p["head"] = m(p["head"])
        p["shoulders"] = [m(p["shoulders"][0]), m(p["shoulders"][1])]
        p["hips"] = [m(p["hips"][0]), m(p["hips"][1])]
        p["left_hand"] = m(p["left_hand"])
        p["right_hand"] = m(p["right_hand"])
        p["left_foot"] = m(p["left_foot"])
        p["right_foot"] = m(p["right_foot"])
        p["head_dx"] = -p["head_dx"]

    # global offsets
    dy = p["body_dy"]
    p["head"] = (p["head"][0] + p["head_dx"], p["head"][1] + p["head_dy"])
    p["shoulders"] = [(x, y + dy) for x, y in p["shoulders"]]
    p["hips"] = [(x, y + dy) for x, y in p["hips"]]
    p["left_hand"] = (p["left_hand"][0], p["left_hand"][1] + dy)
    p["right_hand"] = (p["right_hand"][0], p["right_hand"][1] + dy)
    p["left_foot"] = (p["left_foot"][0], p["left_foot"][1])
    p["right_foot"] = (p["right_foot"][0], p["right_foot"][1])
    return p


# ---------------------------------------------------------------------------
# Drawing helpers for characters
# ---------------------------------------------------------------------------
def limb(draw, start, end, width, light, dark, outline=INK):
    """Pixel-art limb: dark outer stroke + light inner stroke + endpoint."""
    draw.line([start, end], fill=outline, width=width + 2)
    draw.line([start, end], fill=dark, width=width)
    # highlight on upper half
    mx = (start[0] + end[0]) / 2
    my = (start[1] + end[1]) / 2
    draw.line([start, (mx, my)], fill=light, width=max(1, width - 1))
    r = width // 2
    for pt in (start, end):
        draw.ellipse([pt[0] - r, pt[1] - r, pt[0] + r, pt[1] + r], fill=dark, outline=outline)


def rect(draw, x0, y0, x1, y1, fill, outline=INK):
    draw.rectangle([x0, y0, x1, y1], fill=fill, outline=outline)


def ellipse(draw, x0, y0, x1, y1, fill, outline=INK):
    draw.ellipse([x0, y0, x1, y1], fill=fill, outline=outline)


def head_shape(draw, p, skin_light, skin_mid, skin_dark):
    hx, hy = p["head"]
    side = p["side"]
    if side == "front":
        # ears
        draw.rectangle([hx - 7, hy - 1, hx - 6, hy + 2], fill=skin_mid, outline=INK)
        draw.rectangle([hx + 5, hy - 1, hx + 6, hy + 2], fill=skin_mid, outline=INK)
        # face block with rounded corners
        rect(draw, hx - 6, hy - 6, hx + 5, hy + 4, skin_mid)
        draw.point([(hx - 6, hy - 6), (hx + 5, hy - 6)], fill=(0, 0, 0, 0))
        # top highlight
        draw.rectangle([hx - 5, hy - 5, hx + 4, hy - 4], fill=skin_light)
        # chin shadow
        draw.line([(hx - 4, hy + 4), (hx + 3, hy + 4)], fill=skin_dark)
    else:
        # profile: nose and a single ear
        draw.rectangle([hx - 5, hy - 6, hx + 4, hy + 4], fill=skin_mid, outline=INK)
        draw.rectangle([hx - 3, hy - 5, hx + 3, hy - 4], fill=skin_light)
        draw.rectangle([hx + 5, hy - 1, hx + 5, hy + 1], fill=skin_mid, outline=INK)
        draw.rectangle([hx - 6, hy - 1, hx - 5, hy + 1], fill=skin_dark, outline=INK)
        draw.line([(hx - 3, hy + 4), (hx + 3, hy + 4)], fill=skin_dark)
    # neck
    draw.rectangle([hx - 2, hy + 5, hx + 1, hy + 8], fill=skin_mid, outline=INK)
    draw.line([(hx - 2, hy + 7), (hx + 1, hy + 7)], fill=skin_dark)
    return hx, hy


def draw_base_body(draw, p):
    skin_light = G1
    skin_mid = G2
    skin_dark = G3
    hx, hy = p["head"]
    side = p["side"]

    # far leg / far arm first
    if side == "side":
        limb(draw, p["hips"][0], p["left_foot"], 4, skin_light, skin_mid)
    # back arm
    if side == "side":
        limb(draw, p["shoulders"][0], p["left_hand"], 3, skin_light, skin_mid)
    else:
        limb(draw, p["shoulders"][0], p["left_hand"], 3, skin_light, skin_mid)

    # torso
    sx0, sy0 = p["shoulders"][0]
    sx1, sy1 = p["shoulders"][1]
    hx0, hy0 = p["hips"][0]
    hx1, hy1 = p["hips"][1]
    if side == "front":
        draw.polygon(
            [(sx0 + 1, sy0), (sx1 - 1, sy1), (hx1, hy1), (hx0, hy0)],
            fill=skin_mid,
            outline=INK,
        )
        draw.polygon(
            [(sx0 + 2, sy0 + 1), (sx0 + 4, sy0 + 1), (hx0 + 1, hy0 - 1), (hx0 + 1, hy0 - 2)],
            fill=skin_light,
        )
        draw.line([(hx0 + 2, hy0 - 2), (hx1 - 1, hy1 - 2)], fill=skin_dark)
    else:
        draw.polygon(
            [(sx0 + 1, sy0), (sx1 - 1, sy1), (hx1, hy1), (hx0, hy0)],
            fill=skin_mid,
            outline=INK,
        )
        draw.line([(sx0 + 1, sy0 + 2), (hx0 + 1, hy0 - 2)], fill=skin_light)

    # near leg
    if side == "side":
        near_foot = p["right_foot"] if not p["mirror"] else p["right_foot"]
        limb(draw, p["hips"][1], near_foot, 4, skin_light, skin_mid)
    else:
        limb(draw, p["hips"][0], p["left_foot"], 4, skin_light, skin_mid)
        limb(draw, p["hips"][1], p["right_foot"], 4, skin_light, skin_mid)

    # near arm
    limb(draw, p["shoulders"][1], p["right_hand"], 3, skin_light, skin_mid)

    # head on top
    return head_shape(draw, p, skin_light, skin_mid, skin_dark)


def draw_face(draw, p, style: str):
    if p["side"] == "front" and p["expr"] == "none":
        return
    hx, hy = p["head"]
    expr = p["expr"]
    side = p["side"]
    eye = (34, 32, 46, 255)
    white = (255, 255, 255, 255)
    mouth = (120, 60, 66, 255)

    if side == "front":
        ex1, ex2 = hx - 4, hx + 2
        ey = hy - 1
        if expr == "sleep" or (style == "sleepy" and expr not in ("happy", "laugh")):
            draw.line([(ex1, ey + 1), (ex1 + 2, ey + 1)], fill=eye)
            draw.line([(ex2, ey + 1), (ex2 + 2, ey + 1)], fill=eye)
        elif expr == "laugh":
            draw.line([(ex1, ey + 1), (ex1 + 1, ey), (ex1 + 2, ey + 1)], fill=eye)
            draw.line([(ex2, ey + 1), (ex2 + 1, ey), (ex2 + 2, ey + 1)], fill=eye)
        else:
            # eye whites
            draw.rectangle([ex1, ey, ex1 + 2, ey + 2], fill=white, outline=None)
            draw.rectangle([ex2, ey, ex2 + 2, ey + 2], fill=white, outline=None)
            pupil_dx = 0
            if style == "sharp":
                draw.point([(ex1, ey), (ex2 + 2, ey)], fill=eye)
            draw.rectangle([ex1 + 1 + pupil_dx, ey + 1, ex1 + 1 + pupil_dx, ey + 1], fill=eye)
            draw.rectangle([ex2 + 1 + pupil_dx, ey + 1, ex2 + 1 + pupil_dx, ey + 1], fill=eye)
            if style == "round":
                draw.point([(ex1, ey + 1), (ex2 + 2, ey + 1)], fill=eye)
        # brows
        by = ey - 2
        if expr == "sad" or expr == "cry":
            draw.line([(ex1, by), (ex1 + 2, by - 1)], fill=eye)
            draw.line([(ex2, by - 1), (ex2 + 2, by)], fill=eye)
        elif expr == "angry":
            draw.line([(ex1, by - 1), (ex1 + 2, by)], fill=eye)
            draw.line([(ex2, by), (ex2 + 2, by - 1)], fill=eye)
        else:
            draw.line([(ex1, by), (ex1 + 2, by)], fill=eye)
            draw.line([(ex2, by), (ex2 + 2, by)], fill=eye)
        # mouth
        my = hy + 2
        if expr in ("happy", "laugh"):
            draw.rectangle([hx - 2, my, hx + 1, my], fill=mouth)
            draw.point([(hx - 2, my + 1), (hx + 1, my + 1)], fill=mouth)
        elif expr in ("sad", "cry"):
            draw.line([(hx - 2, my + 1), (hx - 1, my), (hx, my), (hx + 1, my + 1)], fill=mouth)
        elif expr == "sleep":
            draw.line([(hx - 1, my), (hx + 1, my)], fill=mouth)
        else:
            draw.line([(hx - 1, my), (hx + 1, my)], fill=mouth)
        # freckles / blush
        if style == "freckles":
            for fx in (hx - 3, hx - 2, hx + 2, hx + 3):
                draw.point([(fx, hy + 1)], fill=(150, 100, 86, 255))
        if expr in ("happy", "laugh") and style in ("classic", "round"):
            draw.point([(hx - 5, hy + 1), (hx + 4, hy + 1)], fill=(232, 146, 146, 255))
        if expr == "cry":
            draw.line([(hx - 4, hy + 1), (hx - 4, hy + 3)], fill=(90, 170, 255, 255))
            draw.line([(hx + 3, hy + 1), (hx + 3, hy + 3)], fill=(90, 170, 255, 255))
    else:
        # profile
        ex = hx + 2
        ey = hy - 1
        if expr in ("sleep",):
            draw.line([(ex, ey + 1), (ex + 2, ey + 1)], fill=eye)
        else:
            draw.rectangle([ex, ey, ex + 1, ey + 2], fill=white)
            draw.point([(ex + 1, ey + 1)], fill=eye)
            draw.line([(ex - 2, ey - 2), (ex + 1, ey - 2)], fill=eye)
        my = hy + 2
        mx = hx + 3
        if expr in ("happy", "laugh"):
            draw.line([(mx - 1, my), (mx + 1, my + 1)], fill=mouth)
        elif expr in ("sad", "cry"):
            draw.line([(mx - 1, my + 1), (mx + 1, my)], fill=mouth)
        else:
            draw.line([(mx - 1, my), (mx + 1, my)], fill=mouth)
        if expr == "cry":
            draw.line([(hx + 2, hy + 1), (hx + 2, hy + 3)], fill=(90, 170, 255, 255))


def draw_hair(draw, p, style: str):
    hx, hy = p["head"]
    side = p["side"]
    hair = G1
    hair_d = G2
    hair_dd = G3
    if side == "front":
        # base cap
        draw.rectangle([hx - 6, hy - 7, hx + 5, hy - 4], fill=hair, outline=INK)
        if style == "buzz":
            draw.rectangle([hx - 6, hy - 7, hx + 5, hy - 5], fill=hair_d, outline=INK)
            return
        if style == "short":
            draw.rectangle([hx - 6, hy - 6, hx - 5, hy - 2], fill=hair, outline=INK)
            draw.rectangle([hx + 4, hy - 6, hx + 5, hy - 2], fill=hair, outline=INK)
            draw.rectangle([hx - 4, hy - 6, hx + 3, hy - 5], fill=hair_d)
        elif style == "long":
            draw.rectangle([hx - 7, hy - 7, hx - 5, hy + 9], fill=hair, outline=INK)
            draw.rectangle([hx + 4, hy - 7, hx + 6, hy + 9], fill=hair, outline=INK)
            draw.rectangle([hx - 7, hy + 4, hx - 4, hy + 9], fill=hair_d)
            draw.rectangle([hx + 3, hy + 4, hx + 6, hy + 9], fill=hair_dd)
            draw.rectangle([hx - 4, hy - 6, hx + 3, hy - 5], fill=hair_d)
        elif style == "curly":
            for bx in (-6, -4, -1, 2, 4):
                draw.ellipse([hx + bx, hy - 9, hx + bx + 3, hy - 5], fill=hair, outline=INK)
            draw.rectangle([hx - 6, hy - 6, hx - 5, hy - 1], fill=hair, outline=INK)
            draw.rectangle([hx + 4, hy - 6, hx + 5, hy - 1], fill=hair, outline=INK)
        elif style == "wavy":
            draw.rectangle([hx - 6, hy - 7, hx + 5, hy - 4], fill=hair, outline=INK)
            for i, bx in enumerate((-6, -3, 0, 3)):
                draw.rectangle([hx + bx, hy - 4, hx + bx + 2, hy - 2 - (i % 2)], fill=hair, outline=INK)
            draw.rectangle([hx - 7, hy + 1, hx - 5, hy + 6], fill=hair_d, outline=INK)
            draw.rectangle([hx + 4, hy + 1, hx + 6, hy + 6], fill=hair_dd, outline=INK)
        elif style == "ponytail":
            draw.rectangle([hx - 5, hy - 7, hx + 4, hy - 4], fill=hair, outline=INK)
            draw.ellipse([hx + 4, hy - 5, hx + 8, hy + 5], fill=hair_d, outline=INK)
            draw.rectangle([hx - 6, hy - 5, hx - 5, hy], fill=hair, outline=INK)
        elif style == "bob":
            draw.rectangle([hx - 7, hy - 7, hx + 6, hy + 3], fill=hair, outline=INK)
            draw.rectangle([hx - 4, hy + 2, hx + 3, hy + 5], fill=hair_d)
            draw.rectangle([hx - 5, hy - 6, hx + 4, hy - 4], fill=hair_d)
        elif style == "spiky":
            draw.rectangle([hx - 5, hy - 6, hx + 4, hy - 4], fill=hair, outline=INK)
            for sx, sy in [(-5, -8), (-2, -10), (1, -9), (4, -7)]:
                draw.polygon([(hx + sx, hy - 4), (hx + sx + 1, hy + sy), (hx + sx + 3, hy - 5)], fill=hair, outline=INK)
        # sideburn
        draw.rectangle([hx - 6, hy - 4, hx - 5, hy - 2], fill=hair_d, outline=None)
        draw.rectangle([hx + 4, hy - 4, hx + 5, hy - 2], fill=hair_dd, outline=None)
    else:
        back_view = p.get("dir") == "N"
        if back_view:
            # full back of the head
            draw.rectangle([hx - 6, hy - 7, hx + 5, hy + 2], fill=hair, outline=INK)
            draw.rectangle([hx - 5, hy - 6, hx + 4, hy - 5], fill=hair_d)
            if style in ("long", "ponytail", "bob"):
                draw.rectangle([hx - 7, hy + 2, hx + 6, hy + 10], fill=hair_d, outline=INK)
                draw.rectangle([hx - 6, hy + 3, hx + 5, hy + 9], fill=hair)
            if style == "ponytail":
                draw.ellipse([hx - 3, hy + 4, hx + 4, hy + 12], fill=hair_d, outline=INK)
                draw.rectangle([hx - 1, hy + 3, hx + 2, hy + 5], fill=hair_dd, outline=INK)
        else:
            # profile: keep the face (right side) clear, hair sits on the back
            draw.rectangle([hx - 6, hy - 7, hx + 4, hy - 4], fill=hair, outline=INK)
            draw.rectangle([hx - 6, hy - 5, hx - 2, hy + 3], fill=hair, outline=INK)
            draw.rectangle([hx - 5, hy - 6, hx - 3, hy - 5], fill=hair_d)
            if style in ("long", "ponytail", "bob"):
                draw.rectangle([hx - 8, hy + 1, hx - 3, hy + 10], fill=hair_d, outline=INK)
                draw.rectangle([hx - 7, hy + 2, hx - 4, hy + 9], fill=hair)
            if style == "ponytail":
                draw.ellipse([hx - 11, hy + 3, hx - 5, hy + 11], fill=hair_d, outline=INK)
                draw.rectangle([hx - 8, hy + 2, hx - 5, hy + 4], fill=hair_dd, outline=INK)
        if style == "spiky":
            for sx, sy in [(-5, -9), (-2, -11), (1, -10), (4, -8)]:
                draw.polygon([(hx + sx, hy - 5), (hx + sx + 1, hy + sy), (hx + sx + 3, hy - 5)], fill=hair, outline=INK)
        if style == "curly":
            for bx in (-6, -3, 0, 3, 5):
                draw.ellipse([hx + bx, hy - 9, hx + bx + 3, hy - 4], fill=hair, outline=INK)


def draw_top(draw, p, style: str):
    sx0, sy0 = p["shoulders"][0]
    sx1, sy1 = p["shoulders"][1]
    hx0, hy0 = p["hips"][0]
    hx1, hy1 = p["hips"][1]
    side = p["side"]
    light, mid, dark = WHITE, G1, G2
    if side == "front":
        body = [(sx0 + 1, sy0 - 1), (sx1 - 1, sy1 - 1), (hx1 + 1, hy1 - 1), (hx0 - 1, hy0 - 1)]
    else:
        body = [(sx0 + 1, sy0 - 1), (sx1 - 1, sy1 - 1), (hx1 + 1, hy1 - 1), (hx0 - 1, hy0 - 1)]
    draw.polygon(body, fill=mid, outline=INK)
    # collar
    if side == "front":
        draw.polygon([(sx0 + 2, sy0), (sx0 + 4, sy0), (sx0 + 3, sy0 + 3)], fill=light, outline=INK)
        draw.polygon([(sx1 - 2, sy1), (sx1 - 4, sy1), (sx1 - 3, sy1 + 3)], fill=light, outline=INK)
    else:
        draw.rectangle([sx0 + 2, sy0, sx1 - 2, sy0 + 1], fill=light, outline=INK)

    def sleeve(shoulder, hand, frac):
        ex = shoulder[0] + (hand[0] - shoulder[0]) * frac
        ey = shoulder[1] + (hand[1] - shoulder[1]) * frac
        limb(draw, shoulder, (ex, ey), 3, light, mid)
        return (ex, ey)

    short = style in ("tshirt", "polo", "sport", "uniform")
    frac = 0.45 if short else 0.86
    # far sleeve first, then near sleeve
    if side == "side":
        sleeve(p["shoulders"][0], p["left_hand"], frac)
    else:
        sleeve(p["shoulders"][0], p["left_hand"], frac)
    sleeve(p["shoulders"][1], p["right_hand"], frac)

    # re-draw torso above sleeves so seams are hidden
    draw.polygon(body, fill=mid, outline=INK)
    if side == "front":
        draw.polygon([(sx0 + 2, sy0), (sx1 - 2, sy1), (hx1, hy1 - 1), (hx0, hy0 - 1)], fill=None, outline=None)
        draw.line([(sx0 + 2, sy0 + 2), (hx0 + 1, hy0 - 2)], fill=light)
        draw.line([(sx1 - 2, sy1 + 2), (hx1 - 1, hy1 - 2)], fill=dark)
        draw.polygon([(sx0 + 2, sy0), (sx0 + 3, sy0), (hx0 + 1, hy0 - 1), (hx0 + 1, hy0)], fill=light)
    else:
        draw.line([(sx0 + 2, sy0 + 2), (hx0 + 1, hy0 - 2)], fill=light)
        draw.line([(sx1 - 2, sy1 + 2), (hx1 - 1, hy1 - 2)], fill=dark)

    if style == "hoodie":
        draw.ellipse([sx0 + 1, sy0 - 3, sx1 - 1, sy0 + 2], fill=dark, outline=INK)
        draw.line([(sx0 + 4, sy0 + 2), (sx0 + 4, sy0 + 7)], fill=light)
        draw.line([(sx1 - 4, sy1 + 2), (sx1 - 4, sy1 + 7)], fill=light)
        draw.point([(sx0 + 4, sy0 + 8), (sx1 - 4, sy1 + 8)], fill=light)
        # pocket
        draw.line([(hx0 + 1, hy0 - 5), (hx1 - 1, hy1 - 5)], fill=dark)
    elif style == "jacket":
        draw.polygon([(sx0 + 2, sy0), (sx0 + 5, sy0), (hx0 + 2, hy0 - 1), (hx0 + 1, hy0 - 2)], fill=dark, outline=INK)
        draw.polygon([(sx1 - 2, sy1), (sx1 - 5, sy1), (hx1 - 2, hy1 - 1), (hx1 - 1, hy1 - 2)], fill=dark, outline=INK)
        cx = (hx0 + hx1) // 2
        draw.rectangle([cx - 2, hy0 - 8, cx + 2, hy1 - 2], fill=light, outline=INK)
    elif style == "formal":
        draw.polygon([(sx0 + 2, sy0), (sx0 + 5, sy0), (sx0 + 4, sy0 + 6)], fill=light, outline=INK)
        draw.polygon([(sx1 - 2, sy1), (sx1 - 5, sy1), (sx1 - 4, sy1 + 6)], fill=light, outline=INK)
        for yy in range(sy0 + 5, hy0 - 1, 3):
            draw.point([(16 if side == "front" else 16, yy)], fill=dark)
    elif style == "sweater":
        for yy in range(sy0 + 3, hy0 - 1, 2):
            draw.line([(sx0 + 2, yy), (sx1 - 2, yy)], fill=light)
        draw.line([(sx0 + 2, sy0 + 1), (sx1 - 2, sy1 + 1)], fill=dark)
    elif style == "sport":
        draw.line([(sx0 + 2, sy0 + 5), (sx1 - 2, sy1 + 5)], fill=dark)
        draw.line([(sx0 + 2, sy0 + 6), (sx1 - 2, sy1 + 6)], fill=light)
    elif style == "polo":
        draw.polygon([(sx0 + 2, sy0), (sx0 + 5, sy0), (sx0 + 3, sy0 + 4)], fill=light, outline=INK)
        for yy in range(sy0 + 6, hy0 - 2, 4):
            draw.point([(16 if side == "front" else 16, yy)], fill=dark)
    elif style == "uniform":
        # Jasa Marga inspired navy jacket with yellow placket; fixed-color layer.
        for yy in range(sy0 + 2, hy0 - 1, 5):
            draw.rectangle([sx0 + 2, yy, sx1 - 2, yy], fill=(245, 196, 32, 255))
        draw.rectangle([(sx0 + sx1) // 2 - 1, sy0, (sx0 + sx1) // 2, hy0 - 1], fill=(18, 58, 120, 255))
    elif style == "executive":
        # Dark executive suit with gold trim and the Jasa Marga pin.
        draw.polygon([(sx0 + 2, sy0), (sx0 + 5, sy0), (hx0 + 2, hy0 - 1), (hx0 + 1, hy0 - 2)], fill=(26, 34, 54, 255), outline=INK)
        draw.polygon([(sx1 - 2, sy1), (sx1 - 5, sy1), (hx1 - 2, hy1 - 1), (hx1 - 1, hy1 - 2)], fill=(20, 28, 46, 255), outline=INK)
        cx = (hx0 + hx1) // 2
        draw.rectangle([cx - 2, hy0 - 9, cx + 2, hy1 - 2], fill=(238, 238, 232, 255), outline=INK)
        draw.line([(sx0 + 2, sy0 + 2), (hx0 + 1, hy0 - 2)], fill=(214, 170, 70, 255))
        draw.line([(sx1 - 2, sy1 + 2), (hx1 - 1, hy1 - 2)], fill=(214, 170, 70, 255))
        draw.rectangle([sx0 + 3, sy0 + 4, sx0 + 5, sy0 + 6], fill=(245, 196, 32, 255), outline=INK)
        draw.point([(sx0 + 4, sy0 + 5)], fill=(24, 74, 142, 255))
    if style in ("tshirt", "sweater", "sport"):
        # hem
        draw.line([(hx0 + 1, hy0 - 1), (hx1 - 1, hy1 - 1)], fill=dark)


def draw_bottom(draw, p, style: str):
    hx0, hy0 = p["hips"][0]
    hx1, hy1 = p["hips"][1]
    lf, rf = p["left_foot"], p["right_foot"]
    side = p["side"]
    light, mid, dark = G1, G2, G3
    if style == "skirt":
        top_l = (hx0 - 1, hy0 - 1)
        top_r = (hx1 + 1, hy1 - 1)
        bot_l = (hx0 - 3, hy0 + 6)
        bot_r = (hx1 + 3, hy1 + 6)
        draw.polygon([top_l, top_r, bot_r, bot_l], fill=mid, outline=INK)
        draw.polygon([(hx0, hy0), (hx0 + 1, hy0 + 5), (hx0 - 2, hy0 + 5)], fill=light)
        draw.line([(hx0 + 2, hy0 + 1), (hx1 - 2, hy1 + 1)], fill=light)
        return
    short = style == "shorts"
    end_y = 37 if short else 42
    # waistband
    draw.rectangle([hx0 - 1, hy0 - 2, hx1 + 1, hy0], fill=dark, outline=INK)
    # left leg
    def leg(hx, hy, foot):
        fy = min(end_y, 42)
        draw.polygon([(hx - 2, hy), (hx + 2, hy), (hx + 2, fy), (hx - 2, fy)], fill=mid, outline=INK)
        draw.line([(hx - 1, hy + 1), (hx - 1, fy - 1)], fill=light)
        draw.line([(hx + 1, hy + 1), (hx + 1, fy - 1)], fill=dark)
    if side == "front":
        leg(hx0, hy0, lf)
        leg(hx1, hy1, rf)
    else:
        leg(hx0, hy0, lf)
        leg(hx1, hy1, rf)
    if style == "jeans":
        draw.line([(hx0 + 1, hy0 + 2), (hx0 + 1, 41)], fill=(180, 190, 210, 255))
        draw.point([((hx0 + hx1) // 2, hy0 - 1)], fill=dark)
    elif style == "formal":
        draw.line([(hx0 + 1, hy0 + 2), (hx0 + 1, 41)], fill=light)
        draw.line([(hx1 - 1, hy1 + 2), (hx1 - 1, 41)], fill=light)


def draw_shoes(draw, p, style: str):
    lf, rf = p["left_foot"], p["right_foot"]
    side = p["side"]
    light, mid, dark = G1, G2, G3

    def shoe(pt, facing):
        x, y = pt
        if facing == "side":
            draw.polygon([(x - 2, y - 2), (x + 2, y - 2), (x + 4, y), (x + 2, y), (x - 2, y)], fill=mid, outline=INK)
            draw.line([(x - 1, y - 1), (x + 2, y - 1)], fill=light)
        else:
            draw.polygon([(x - 2, y - 2), (x + 1, y - 2), (x + 2, y), (x - 3, y)], fill=mid, outline=INK)
            draw.line([(x - 1, y - 1), (x + 1, y - 1)], fill=light)

    facing = "side" if side == "side" else "front"
    shoe(lf, facing)
    if side == "front":
        shoe(rf, facing)
    if style == "boots":
        for pt in ([lf, rf] if side == "front" else [lf]):
            x, y = pt
            draw.rectangle([x - 2, y - 4, x + 1, y - 1], fill=dark, outline=INK)
    elif style == "formal":
        for pt in ([lf, rf] if side == "front" else [lf]):
            x, y = pt
            draw.line([(x - 2, y - 1), (x + 2, y - 1)], fill=dark)
    elif style == "sandals":
        for pt in ([lf, rf] if side == "front" else [lf]):
            x, y = pt
            draw.line([(x - 1, y - 2), (x + 1, y - 1)], fill=light)


def draw_hat(draw, p, style: str):
    hx, hy = p["head"]
    side = p["side"]
    if side == "front":
        if style == "cap":
            draw.ellipse([hx - 7, hy - 9, hx + 6, hy - 3], fill=G2, outline=INK)
            draw.rectangle([hx - 8, hy - 5, hx + 7, hy - 4], fill=G3, outline=INK)
            draw.rectangle([hx - 2, hy - 9, hx + 1, hy - 8], fill=G1)
        elif style == "beanie":
            draw.ellipse([hx - 7, hy - 10, hx + 6, hy - 3], fill=G2, outline=INK)
            draw.rectangle([hx - 7, hy - 6, hx + 6, hy - 4], fill=G3, outline=INK)
            draw.rectangle([hx - 1, hy - 12, hx, hy - 10], fill=G1, outline=INK)
        elif style == "bucket":
            draw.ellipse([hx - 6, hy - 9, hx + 5, hy - 4], fill=G1, outline=INK)
            draw.polygon([(hx - 9, hy - 5), (hx + 8, hy - 5), (hx + 6, hy - 3), (hx - 7, hy - 3)], fill=G2, outline=INK)
        elif style == "visor":
            draw.rectangle([hx - 7, hy - 6, hx + 6, hy - 4], fill=G2, outline=INK)
            draw.rectangle([hx - 8, hy - 4, hx + 7, hy - 3], fill=G3, outline=INK)
    else:
        if style == "cap":
            draw.ellipse([hx - 7, hy - 9, hx + 6, hy - 3], fill=G2, outline=INK)
            draw.rectangle([hx + 4, hy - 5, hx + 9, hy - 4], fill=G3, outline=INK)
        elif style == "beanie":
            draw.ellipse([hx - 7, hy - 10, hx + 6, hy - 3], fill=G2, outline=INK)
            draw.rectangle([hx - 7, hy - 6, hx + 6, hy - 4], fill=G3, outline=INK)
        elif style == "bucket":
            draw.ellipse([hx - 6, hy - 9, hx + 5, hy - 4], fill=G1, outline=INK)
            draw.polygon([(hx - 9, hy - 5), (hx + 8, hy - 5), (hx + 6, hy - 3), (hx - 7, hy - 3)], fill=G2, outline=INK)
        elif style == "visor":
            draw.rectangle([hx - 7, hy - 6, hx + 6, hy - 4], fill=G2, outline=INK)


def draw_face_accessory(draw, p, style: str):
    hx, hy = p["head"]
    side = p["side"]
    eye = (34, 32, 46, 255)
    if style == "glasses":
        if side == "front":
            draw.rectangle([hx - 5, hy - 2, hx - 2, hy], fill=None, outline=eye)
            draw.rectangle([hx + 1, hy - 2, hx + 4, hy], fill=None, outline=eye)
            draw.line([(hx - 1, hy - 1), (hx + 1, hy - 1)], fill=eye)
            draw.line([(hx - 6, hy - 1), (hx - 5, hy - 1)], fill=eye)
        else:
            draw.rectangle([hx + 1, hy - 2, hx + 4, hy], fill=None, outline=eye)
            draw.line([(hx - 5, hy - 1), (hx + 1, hy - 1)], fill=eye)
    elif style == "sunglasses":
        if side == "front":
            draw.polygon([(hx - 6, hy - 2), (hx - 1, hy - 2), (hx - 2, hy + 1), (hx - 5, hy + 1)], fill=eye)
            draw.polygon([(hx + 1, hy - 2), (hx + 6, hy - 2), (hx + 5, hy + 1), (hx + 2, hy + 1)], fill=eye)
            draw.line([(hx - 1, hy - 1), (hx + 1, hy - 1)], fill=eye)
        else:
            draw.polygon([(hx + 1, hy - 2), (hx + 5, hy - 2), (hx + 4, hy + 1), (hx + 2, hy + 1)], fill=eye)
    elif style == "mask":
        if side == "front":
            draw.rectangle([hx - 4, hy + 1, hx + 3, hy + 4], fill=G1, outline=INK)
            draw.line([(hx - 3, hy + 2), (hx + 2, hy + 2)], fill=G2)
        else:
            draw.rectangle([hx - 1, hy + 1, hx + 3, hy + 4], fill=G1, outline=INK)


def draw_back(draw, p, style: str):
    sx0, sy0 = p["shoulders"][0]
    sx1, sy1 = p["shoulders"][1]
    hx0, hy0 = p["hips"][0]
    hx1, hy1 = p["hips"][1]
    side = p["side"]
    if style == "backpack":
        if side == "front":
            draw.rectangle([sx0 - 2, sy0 + 1, sx1 + 2, hy0 - 2], fill=G2, outline=INK)
            draw.line([(sx0 - 2, sy0 + 1), (sx0 + 2, sy0 + 1)], fill=G1)
        else:
            draw.rectangle([sx0 - 4, sy0 + 1, sx0 + 1, hy0 - 2], fill=G2, outline=INK)
    elif style == "satchel":
        draw.line([(sx0, sy0), (hx1, hy0 + 4)], fill=INK, width=1)
        if side == "front":
            draw.rectangle([hx0 - 4, hy0, hx0 + 1, hy0 + 5], fill=G2, outline=INK)
        else:
            draw.rectangle([hx0 - 5, hy0, hx0, hy0 + 5], fill=G2, outline=INK)
    elif style == "jetpack":
        if side == "front":
            draw.rectangle([sx0 - 4, sy0 + 2, sx0 - 1, hy0 - 2], fill=G3, outline=INK)
            draw.rectangle([sx1 + 1, sy1 + 2, sx1 + 4, hy1 - 2], fill=G3, outline=INK)
            draw.polygon([(sx0 - 4, hy0 - 2), (sx0 - 1, hy0 - 2), (sx0 - 3, hy0 + 4)], fill=(255, 160, 40, 255), outline=INK)
            draw.polygon([(sx1 + 1, hy1 - 2), (sx1 + 4, hy1 - 2), (sx1 + 3, hy1 + 4)], fill=(255, 160, 40, 255), outline=INK)
        else:
            draw.rectangle([sx0 - 5, sy0 + 2, sx0 - 1, hy0 - 2], fill=G3, outline=INK)
            draw.polygon([(sx0 - 5, hy0 - 2), (sx0 - 1, hy0 - 2), (sx0 - 4, hy0 + 5)], fill=(255, 160, 40, 255), outline=INK)


# ---------------------------------------------------------------------------
# Layer sheet rendering
# ---------------------------------------------------------------------------
LAYER_SPECS = {
    "base": dict(kind="base"),
    "face": dict(kind="face"),
    "hair": dict(kind="hair"),
    "top": dict(kind="top"),
    "bottom": dict(kind="bottom"),
    "shoes": dict(kind="shoes"),
    "hat": dict(kind="hat"),
    "face_acc": dict(kind="face_acc"),
    "back": dict(kind="back"),
}


def render_layer_sheet(kind: str, style: str = "short") -> Image.Image:
    """Render one 512x768 layer atlas (16 x 16 frames of 32x48)."""
    sheet = Image.new("RGBA", (COLS * FRAME_W, ((TOTAL_FRAMES + COLS - 1) // COLS) * FRAME_H), (0, 0, 0, 0))
    for d_i, direction in enumerate(DIRECTIONS):
        # West frames are mirrored East frames.  Mirroring the finished pixels
        # (instead of the skeleton) keeps eyes, hair partings and accessories
        # on the correct side.
        draw_dir = "E" if direction == "W" else direction
        for anim, count in ANIMS:
            for local in range(count):
                p = pose(anim, local, draw_dir)
                layer = Image.new("RGBA", (FRAME_W, FRAME_H), (0, 0, 0, 0))
                draw = ImageDraw.Draw(layer)
                if kind == "base":
                    draw_base_body(draw, p)
                elif kind == "face":
                    draw_face(draw, p, style)
                elif kind == "hair":
                    draw_hair(draw, p, style)
                elif kind == "top":
                    draw_top(draw, p, style)
                elif kind == "bottom":
                    draw_bottom(draw, p, style)
                elif kind == "shoes":
                    draw_shoes(draw, p, style)
                elif kind == "hat":
                    draw_hat(draw, p, style)
                elif kind == "face_acc":
                    draw_face_accessory(draw, p, style)
                elif kind == "back":
                    draw_back(draw, p, style)
                if direction == "W":
                    layer = layer.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                index = frame_index(anim, direction, local)
                sx = (index % COLS) * FRAME_W
                sy = (index // COLS) * FRAME_H
                sheet.alpha_composite(layer, (sx, sy))
    return sheet


def composite_preview(layers, anim="idle", direction="S", local=0, size=(128, 192)):
    """QA helper: compose colored layers into one enlarged preview."""
    index = frame_index(anim, direction, local)
    canvas = Image.new("RGBA", (FRAME_W, FRAME_H), (0, 0, 0, 0))
    for img, tint in layers:
        frame = img.crop(((index % COLS) * FRAME_W, (index // COLS) * FRAME_H,
                          (index % COLS) * FRAME_W + FRAME_W, (index // COLS) * FRAME_H + FRAME_H))
        if tint:
            solid = Image.new("RGBA", frame.size, tint)
            alpha = frame.getchannel("A")
            rgbimg = Image.new("RGB", frame.size, (255, 255, 255))
            rgbimg.paste(solid.convert("RGB"), (0, 0))
            tinted = Image.merge("RGBA", (*rgbimg.split(), alpha))
            # multiply the grayscale frame by the tint
            px = frame.load()
            tx = tinted.load()
            for yy in range(FRAME_H):
                for xx in range(FRAME_W):
                    r, g, b, a = px[xx, yy]
                    if a:
                        tx[xx, yy] = (r * tint[0] // 255, g * tint[1] // 255, b * tint[2] // 255, a)
            frame = tinted
        canvas.alpha_composite(frame)
    return canvas.resize(size, Image.Resampling.NEAREST)


# ---------------------------------------------------------------------------
# Asset manifest fragment for character sheets
# ---------------------------------------------------------------------------
CHARACTER_ANIMATIONS = {
    name: {"offset": ANIM_OFFSET[name], "frames": count, "fps": 8 if name in ("walk", "run", "dance") else 6}
    for name, count in ANIMS
}


def character_manifest(file_name: str, kind: str, style: str) -> dict:
    return {
        "file": file_name,
        "category": "character",
        "layer": kind,
        "style": style,
        "frameWidth": FRAME_W,
        "frameHeight": FRAME_H,
        "columns": COLS,
        "rows": (TOTAL_FRAMES + COLS - 1) // COLS,
        "frames": TOTAL_FRAMES,
        "anchor": {"x": ANCHOR_X, "y": ANCHOR_Y},
        "directions": DIRECTIONS,
        "directionStride": FRAMES_PER_DIR,
        "animations": CHARACTER_ANIMATIONS,
        "transparent": True,
        "version": 1,
        "usage": "Layered avatar atlas. Tint grayscale layers at runtime.",
    }
