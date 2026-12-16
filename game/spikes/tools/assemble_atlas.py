"""Assemble rendered hero frames into one atlas + metadata JSON.

Usage:
  python assemble_atlas.py [--frames DIR] [--out DIR]

Layout: 8 columns (directions 0..7) x 2 rows (idle, walk), 256x256 cells.
Frames are bottom-center anchored so feet share one baseline.
"""

import argparse
import json
import os

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_FRAMES = os.path.join(HERE, "..", "assets", "frames")
DEFAULT_OUT = os.path.join(HERE, "..", "assets")

parser = argparse.ArgumentParser()
parser.add_argument("--frames", default=DEFAULT_FRAMES)
parser.add_argument("--out", default=DEFAULT_OUT)
parser.add_argument("--cell", type=int, default=256)
parser.add_argument("--padding", type=int, default=2)
args = parser.parse_args()

CELL = args.cell
POSES = ["idle", "walk"]
DIRS = 8
ATLAS_W = CELL * DIRS
ATLAS_H = CELL * len(POSES)

atlas = Image.new("RGBA", (ATLAS_W, ATLAS_H), (0, 0, 0, 0))
meta = {
    "image": "hero-atlas.png",
    "cell": CELL,
    "columns": DIRS,
    "rows": len(POSES),
    "poses": POSES,
    "anchor": "bottom-center",
    "frames": {},
}

missing = []
for row, pose in enumerate(POSES):
    for d in range(DIRS):
        path = os.path.join(args.frames, f"hero_d{d}_{pose}.png")
        if not os.path.exists(path):
            missing.append(path)
            continue
        img = Image.open(path).convert("RGBA")
        bbox = img.getbbox()
        if bbox:
            img = img.crop(bbox)
        max_w = CELL - args.padding * 2
        max_h = CELL - args.padding * 2 - 6  # keep a little headroom
        if img.width > max_w or img.height > max_h:
            k = min(max_w / img.width, max_h / img.height)
            img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.LANCZOS)
        x = d * CELL + (CELL - img.width) // 2
        y = row * CELL + CELL - 4 - img.height  # bottom baseline at CELL-4
        atlas.alpha_composite(img, (x, y))
        meta["frames"][f"{pose}_{d}"] = {
            "x": x,
            "y": y,
            "w": img.width,
            "h": img.height,
            "dir": d,
            "pose": pose,
        }

if missing:
    print("MISSING FRAMES:", len(missing))
    for m in missing[:8]:
        print(" ", m)
    raise SystemExit(1)

os.makedirs(args.out, exist_ok=True)
atlas_path = os.path.join(args.out, "hero-atlas.png")
atlas.save(atlas_path, optimize=True)
with open(os.path.join(args.out, "hero-atlas.json"), "w", encoding="utf-8") as f:
    json.dump(meta, f, ensure_ascii=False, indent=2)
print("ATLAS", atlas_path, atlas.size)
