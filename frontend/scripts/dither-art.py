"""Turn the transparent cutouts in art-src/cutouts/ into the page's prints.

Each cutout becomes a coarse ordered-dither print in the page's ink colours on
a transparent background: shadows in ink, mid-tones in cobalt, light tones in
pale cobalt, and the brightest marble left clear so the surface it sits on
shows through. The cells are square and hard-edged; the page scales them with
`image-rendering: pixelated`.

    python scripts/dither-art.py            # every cutout
    python scripts/dither-art.py hero-mercury
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent.parent
SRC = HERE / "art-src" / "cutouts"
OUT = HERE / "public" / "art"

INK = (11, 18, 48)
COBALT = (34, 54, 209)
PALE = (169, 180, 236)
PAPER = (238, 237, 232)
# Darkest to lightest; None is "no ink", so the surface shows through.
ON_PAPER = [INK, COBALT, PALE, None]
ON_INK = [None, COBALT, PALE, PAPER]

# name -> (output width px, cell size px, tone gamma, palette). A gamma above 1
# darkens the print.
SIZES = {
    "hero-mercury": (768, 4, 1.35, ON_PAPER),
    "vendor-hand": (480, 4, 1.1, ON_PAPER),
    "investor-scale": (480, 4, 0.9, ON_PAPER),
    "keeper-key": (480, 4, 0.9, ON_PAPER),
    "column-fragment": (1200, 5, 1.0, ON_INK),
}

BAYER8 = np.array(
    [
        [0, 32, 8, 40, 2, 34, 10, 42],
        [48, 16, 56, 24, 50, 18, 58, 26],
        [12, 44, 4, 36, 14, 46, 6, 38],
        [60, 28, 52, 20, 62, 30, 54, 22],
        [3, 35, 11, 43, 1, 33, 9, 41],
        [51, 19, 59, 27, 49, 17, 57, 25],
        [15, 47, 7, 39, 13, 45, 5, 37],
        [63, 31, 55, 23, 61, 29, 53, 21],
    ],
    dtype=np.float32,
) / 64.0 + 0.5 / 64.0


def print_one(name: str) -> Path:
    width, cell, gamma, levels = SIZES.get(name, (600, 4, 1.0, ON_PAPER))
    src = Image.open(SRC / f"{name}.png").convert("RGBA")
    cols = width // cell
    rows = round(src.height * cols / src.width)
    small = src.resize((cols, rows), Image.Resampling.LANCZOS)
    rgba = np.asarray(small, dtype=np.float32) / 255.0

    alpha = rgba[..., 3]
    lum = 0.2126 * rgba[..., 0] + 0.7152 * rgba[..., 1] + 0.0722 * rgba[..., 2]
    inside = alpha > 0.5

    # Stretch the subject's own tonal range, then set its weight.
    lo, hi = np.percentile(lum[inside], [2, 98]) if inside.any() else (0.0, 1.0)
    t = np.clip((lum - lo) / max(hi - lo, 1e-3), 0.0, 1.0) ** gamma

    # Ordered dither between neighbouring levels.
    steps = len(levels) - 1
    scaled = t * steps
    base = np.floor(scaled).astype(int)
    frac = scaled - base
    threshold = np.tile(BAYER8, (rows // 8 + 1, cols // 8 + 1))[:rows, :cols]
    level = np.clip(base + (frac > threshold), 0, steps)

    out = np.zeros((rows, cols, 4), dtype=np.uint8)
    for i, colour in enumerate(levels):
        if colour is None:
            continue
        m = inside & (level == i)
        out[m, :3] = colour
        out[m, 3] = 255

    img = Image.fromarray(out, "RGBA").resize((cols * cell, rows * cell), Image.Resampling.NEAREST)
    OUT.mkdir(parents=True, exist_ok=True)
    dest = OUT / f"{name}.png"
    img.save(dest, optimize=True)
    return dest


def main() -> None:
    names = sys.argv[1:] or sorted(p.stem for p in SRC.glob("*.png"))
    for name in names:
        dest = print_one(name)
        a = np.asarray(Image.open(dest))[..., 3]
        print(f"{dest.relative_to(HERE)}  {a.shape[1]}x{a.shape[0]}  clear {np.mean(a == 0):.0%}")


if __name__ == "__main__":
    main()
