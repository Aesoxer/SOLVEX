"""
Builds the relief picture under the map of «Карты»: Natural Earth II (public domain, naturalearthdata.com) turned from
its plate carrée into the Natural Earth projection the map is drawn in, and cut into WebP tiles.

    python3 scripts/build-relief.py <NE2_50M_LC_SR_W.tif> [out-dir]

The source is 50m_rasters/NE2_50M_LC_SR_W of github.com/nvkelso/natural-earth-raster. Needs numpy, scipy and Pillow.
The tiles are served as immutable files: after changing them, give the folder a new name (relief2, …).
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parent.parent
NAME = 'relief1'
WIDTHS = [2048, 4096, 8192]  # one picture, then two levels of tiles
TILE = 512
GUTTER = 1  # each tile carries one pixel of its neighbours, so that no seam shows between them
SUPER = 2


def x_scale(phi):
    """horizontal units per radian of longitude at latitude phi (the same numbers as project() in shared/lab/maps.ts)"""
    p2 = phi * phi
    p4 = p2 * p2
    return 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))


def y_of(phi):
    p2 = phi * phi
    p4 = p2 * p2
    return phi * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)))


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    source = np.asarray(Image.open(sys.argv[1]).convert('RGB'))
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / 'public' / 'map' / NAME
    src_h, src_w, _ = source.shape
    map_w = 2 * np.pi * x_scale(0.0)
    map_h = 2 * y_of(np.pi / 2)

    # the largest level is computed, the others are scaled down from it, so that zooming never jumps
    width = WIDTHS[-1]
    ppu = width / map_w
    height = int(np.ceil(map_h * ppu))
    phis = np.linspace(-np.pi / 2, np.pi / 2, 400001)
    ys = y_of(phis)
    picture = np.empty((height, width, 3), np.uint8)
    step = 256
    for top in range(0, height, step):
        rows = min(step, height - top)
        v = (np.arange(rows * SUPER) + 0.5) / SUPER + top
        y = map_h / 2 - v / ppu
        phi = np.interp(y, ys, phis)
        u = (np.arange(width * SUPER) + 0.5) / SUPER
        x = u / ppu - map_w / 2
        lam = np.clip(x[None, :] / x_scale(phi)[:, None], -np.pi, np.pi)  # outside the globe the edge is stretched
        col = (lam / np.pi + 1) / 2 * src_w - 0.5
        row = np.broadcast_to(((0.5 - phi / np.pi) * src_h - 0.5)[:, None], col.shape)
        coords = np.stack([row, col]).astype(np.float32)
        for c in range(3):
            big = map_coordinates(source[:, :, c], coords, order=1, mode='nearest', output=np.float32)
            small = big.reshape(rows, SUPER, width, SUPER).mean(axis=(1, 3))
            picture[top:top + rows, :, c] = np.clip(small + 0.5, 0, 255).astype(np.uint8)
        print(f'  {top + rows}/{height}', flush=True)

    full = Image.fromarray(picture)
    out.mkdir(parents=True, exist_ok=True)
    levels = []
    total = 0

    def save(image: Image.Image, path: Path, quality: int) -> None:
        nonlocal total
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, 'WEBP', quality=quality, method=6)
        total += path.stat().st_size

    for i, w in enumerate(WIDTHS):
        h = int(np.ceil(map_h * w / map_w))
        level = full if w == width else full.resize((w, int(round(height * w / width))), Image.LANCZOS).crop((0, 0, w, h))
        if i == 0:
            save(level, out / '0.webp', 82)
            levels.append({'width': w, 'height': level.height})
            continue
        data = np.asarray(level)
        h = data.shape[0]
        padded = np.pad(data, ((GUTTER, TILE + GUTTER), (GUTTER, GUTTER), (0, 0)), mode='edge')
        for row in range(int(np.ceil(h / TILE))):
            th = min(TILE, h - row * TILE)
            for col in range(int(np.ceil(w / TILE))):
                tw = min(TILE, w - col * TILE)
                piece = padded[row * TILE:row * TILE + th + 2 * GUTTER, col * TILE:col * TILE + tw + 2 * GUTTER]
                save(Image.fromarray(piece), out / str(i) / f'{col}-{row}.webp', 78)
        levels.append({'width': w, 'height': h, 'tile': TILE})

    manifest = {'path': f'/assets/map/{NAME}', 'gutter': GUTTER, 'levels': levels}
    (ROOT / 'src' / 'web' / 'lab' / 'relief.json').write_text(json.dumps(manifest) + '\n')
    print(f'{out}: {total / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
