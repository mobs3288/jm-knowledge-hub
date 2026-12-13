"""Static audit for JETRO RPG isometric maps.

Checks the contracts that have caused the most visible bugs:
  * spawn and portal tiles must exist and be walkable
  * object footprints must stay inside the room
  * object footprints must not overlap each other
  * large props must have a footprint roughly proportional to their sprite

Run: python scripts/audit_rpg_world.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets" / "jetro-rpg"
MANIFEST = json.loads((ASSETS / "manifest.json").read_text(encoding="utf-8"))
ASSET = {a["key"]: a for a in MANIFEST["assets"]}
PROBLEMS: list[str] = []


def report(msg: str) -> None:
    PROBLEMS.append(msg)


def blocked_cells(obj: dict) -> set[tuple[int, int]]:
    cells = set()
    for cell in obj.get("blocked") or []:
        cells.add((int(cell[0]), int(cell[1])))
    return cells


def inside(x: int, y: int, w: int, h: int) -> bool:
    return 0 <= x < w and 0 <= y < h


def main() -> int:
    for path in sorted((ASSETS / "environments" / "maps").glob("*.json")):
        room = json.loads(path.read_text(encoding="utf-8"))
        w, h = room["width"], room["height"]
        collision = room.get("collision") or [[0] * w for _ in range(h)]
        occupied: dict[tuple[int, int], str] = {}
        print(f"\n[{room['id']}] {w}x{h}")

        spawn = room.get("spawn") or {}
        sx, sy = int(spawn.get("x", -1)), int(spawn.get("y", -1))
        if not inside(sx, sy, w, h):
            report(f"{room['id']}: spawn ({sx},{sy}) outside room")
        elif collision[sy][sx] == 1:
            report(f"{room['id']}: spawn ({sx},{sy}) is in a collision tile")
        else:
            print(f"  spawn ok ({sx},{sy})")

        for portal in room.get("portals") or []:
            px, py = int(portal["x"]), int(portal["y"])
            walkable = False
            for yy in range(py - 1, py + 2):
                for xx in range(px, px + 2):
                    if inside(xx, yy, w, h) and collision[yy][xx] == 0:
                        walkable = True
            if not walkable:
                report(f"{room['id']}: portal {portal['id']} ({px},{py}) has no walkable tile")
            if (px, py) in occupied:
                report(f"{room['id']}: portal {portal['id']} overlaps {occupied[(px, py)]}")

        for obj in room.get("objects") or []:
            oid = obj.get("id", "?")
            asset = ASSET.get(obj.get("asset"))
            if not asset:
                report(f"{room['id']}: {oid} uses unknown asset {obj.get('asset')}")
                continue
            ow, oh = int(obj.get("w") or 1), int(obj.get("h") or 1)
            ox, oy = int(obj["x"]), int(obj["y"])
            cells = blocked_cells(obj)
            for cx, cy in cells:
                if not inside(cx, cy, w, h):
                    report(f"{room['id']}: {oid} blocked cell ({cx},{cy}) outside room")
            for cx, cy in cells:
                if (cx, cy) in occupied:
                    report(f"{room['id']}: {oid} footprint overlaps {occupied[(cx, cy)]} at ({cx},{cy})")
                occupied[(cx, cy)] = oid
            if cells and (sx, sy) in cells:
                report(f"{room['id']}: {oid} covers the spawn")
            for portal in room.get("portals") or []:
                if (int(portal["x"]), int(portal["y"])) in cells:
                    report(f"{room['id']}: {oid} covers portal {portal['id']}")

            # Very rough visual footprint check. The image width is in screen
            # pixels; a tile is 64 px wide. This catches 1x1 props whose art is
            # three tiles wide, which is the source of most overlaps.
            scale = float(asset.get("renderScale") or 1) * float(obj.get("scale") or 1)
            visual_w = float(asset.get("width") or 64) * scale / 64.0
            visual_h = float(asset.get("height") or 64) * scale / 64.0
            if not obj.get("flat") and max(ow, oh) >= 1 and visual_w > max(ow, oh) * 2.4:
                report(
                    f"{room['id']}: {oid} sprite is {visual_w:.1f} tiles wide "
                    f"but footprint is {ow}x{oh}"
                )
            if visual_h > max(ow, oh) * 4.0:
                report(
                    f"{room['id']}: {oid} sprite is {visual_h:.1f} tiles tall "
                    f"but footprint is {ow}x{oh}"
                )
        for npc in room.get("npcs") or []:
            nx, ny = int(npc["x"]), int(npc["y"])
            if not inside(nx, ny, w, h):
                report(f"{room['id']}: npc {npc['id']} ({nx},{ny}) outside room")
            elif collision[ny][nx] == 1:
                report(f"{room['id']}: npc {npc['id']} ({nx},{ny}) is in a collision tile")
            elif (nx, ny) in occupied:
                report(f"{room['id']}: npc {npc['id']} overlaps {occupied[(nx, ny)]} at ({nx},{ny})")
            elif (nx, ny) == (sx, sy):
                report(f"{room['id']}: npc {npc['id']} stands on the spawn")
        print(f"  objects: {len(room.get('objects') or [])}, npcs: {len(room.get('npcs') or [])}, blocked cells: {len(occupied)}")

    print("\n" + "=" * 60)
    if PROBLEMS:
        print(f"{len(PROBLEMS)} problem(s):")
        for problem in PROBLEMS:
            print(" -", problem)
        return 1
    print("World audit passed: spawns/portals walkable, footprints clear.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
