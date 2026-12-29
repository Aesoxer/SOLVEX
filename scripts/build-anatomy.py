#!/usr/bin/env python3
"""
Builds src/web/lab/body.mesh, the 3D body of «Анатомия».

Source: BodyParts3D 4.0, (c) The Database Center for Life Science, CC BY 4.0
(https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html), in the packaging of the human-atlas repository
(https://github.com/ashemag/human-atlas, directory public/models: atlas.json + body-*.bin.gz).

usage: python3 scripts/build-anatomy.py <path to public/models>

What this script changes: selects the organs and bones of the app, merges pieces, simplifies the triangle
meshes, quantises positions to 16 bits, takes away the front wall of the diaphragm (to show what lies under it),
shortens the lower vena cava and flattens the groin of the skin. Three shapes are NOT in the source and are reconstructed here — the
app says so next to the model:
  * lungs: the set has only the bronchial trees and vessels, so the surface is stretched over them;
  * the outer wall of the heart ventricles: grown around the two ventricle cavities;
  * thyroid gland: not in the set at all, a simplified butterfly shape placed by the trachea.
Needs numpy, scipy and scikit-image.
"""
import gzip
import heapq
import json
import math
import re
import struct
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.spatial import ConvexHull, Delaunay
from skimage import measure

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'src/web/lab/body.mesh'
SRC = Path(sys.argv[1] if len(sys.argv) > 1 else 'public/models')

atlas = json.loads((SRC / 'atlas.json').read_text())
PARTS = {p['id']: p for p in atlas['parts']}
CONCEPTS = {c['name'].lower(): c for c in atlas['concepts']}
CHUNKS = {}


def chunk(n):
    if n not in CHUNKS:
        CHUNKS[n] = gzip.decompress((SRC / f'body-{n}.bin.gz').read_bytes())
    return CHUNKS[n]


def mesh_of(p):
    buf = chunk(p['chunk'])
    v = np.frombuffer(buf, '<f4', p['vertexCount'] * 3, p['positions']).reshape(-1, 3).astype(np.float64)
    f = np.frombuffer(buf, '<u4', p['indexCount'], p['indices']).reshape(-1, 3).astype(np.int64)
    return v, f


def concept(name):
    return [PARTS[i] for i in CONCEPTS[name]['elements'] if i in PARTS]


def named(pattern, system=None):
    rx = re.compile(pattern, re.I)
    return [p for p in atlas['parts'] if rx.search(p['name']) and (system is None or p['system'] == system)]


def join(meshes):
    vs, fs, base = [], [], 0
    for v, f in meshes:
        vs.append(v)
        fs.append(f + base)
        base += len(v)
    return np.concatenate(vs), np.concatenate(fs)


def merged(parts):
    assert parts, 'empty selection'
    return join([mesh_of(p) for p in parts])


def weld(v, f, eps=5e-5):
    key = np.round(v / eps).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    v2, f2 = v[first], inv.reshape(-1)[f]
    keep = (f2[:, 0] != f2[:, 1]) & (f2[:, 1] != f2[:, 2]) & (f2[:, 0] != f2[:, 2])
    return v2, f2[keep]


def plane_quadric(a, b, c, d, w):
    return [w * a * a, w * a * b, w * a * c, w * a * d, w * b * b, w * b * c, w * b * d, w * c * c, w * c * d, w * d * d]


def cost(q, x, y, z):
    return (q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z
            + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9])


def normal(a, b, c):
    ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
    vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
    return uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx


def decimate(v, f, target):
    """Quadric error edge collapse (onto one of the two ends), refusing collapses that flip a triangle."""
    v, f = weld(v, f)
    if len(f) <= target:
        return v, f
    pos = [tuple(map(float, p)) for p in v * 1000]  # millimetres keep the numbers well conditioned
    faces = [list(map(int, t)) for t in f]
    around = [set() for _ in pos]
    quad = [[0.0] * 10 for _ in pos]
    edges = {}
    for i, t in enumerate(faces):
        nx, ny, nz = normal(pos[t[0]], pos[t[1]], pos[t[2]])
        ln = math.sqrt(nx * nx + ny * ny + nz * nz)
        for k in range(3):
            around[t[k]].add(i)
            e = (min(t[k], t[(k + 1) % 3]), max(t[k], t[(k + 1) % 3]))
            edges.setdefault(e, []).append(i)
        if ln < 1e-12:
            continue
        nx, ny, nz = nx / ln, ny / ln, nz / ln
        d = -(nx * pos[t[0]][0] + ny * pos[t[0]][1] + nz * pos[t[0]][2])
        q = plane_quadric(nx, ny, nz, d, ln / 2)
        for k in t:
            quad[k] = [a + b for a, b in zip(quad[k], q)]
    # open borders: a plane across each border edge keeps the outline
    for (a, b), fs in edges.items():
        if len(fs) != 1:
            continue
        t = faces[fs[0]]
        n = normal(pos[t[0]], pos[t[1]], pos[t[2]])
        e = [pos[b][k] - pos[a][k] for k in range(3)]
        m = (e[1] * n[2] - e[2] * n[1], e[2] * n[0] - e[0] * n[2], e[0] * n[1] - e[1] * n[0])
        ln = math.sqrt(sum(x * x for x in m))
        if ln < 1e-12:
            continue
        m = [x / ln for x in m]
        d = -sum(m[k] * pos[a][k] for k in range(3))
        q = plane_quadric(m[0], m[1], m[2], d, 8 * sum(x * x for x in e))
        for k in (a, b):
            quad[k] = [x + y for x, y in zip(quad[k], q)]

    stamp = [0] * len(pos)
    heap = []

    def push(a, b):
        q = [x + y for x, y in zip(quad[a], quad[b])]
        ca, cb = cost(q, *pos[a]), cost(q, *pos[b])
        src, dst, c = (b, a, ca) if ca < cb else (a, b, cb)
        heapq.heappush(heap, (c, src, dst, stamp[src], stamp[dst]))

    for a, b in edges:
        push(a, b)
    alive = len(faces)
    gone = [False] * len(pos)
    while alive > target and heap:
        _, u, w, su, sw = heapq.heappop(heap)
        if gone[u] or gone[w] or stamp[u] != su or stamp[w] != sw:
            continue
        shared = around[u] & around[w]
        if not shared:
            continue
        ok = True
        for i in around[u] - shared:
            t = faces[i]
            old = normal(pos[t[0]], pos[t[1]], pos[t[2]])
            new = normal(*[pos[w] if k == u else pos[k] for k in t])
            dot = sum(a * b for a, b in zip(old, new))
            lo, ln = sum(a * a for a in old), sum(a * a for a in new)
            if dot <= 0.25 * math.sqrt(lo * ln) or ln < 1e-12:
                ok = False
                break
        if not ok:
            continue
        for i in shared:
            for k in faces[i]:
                around[k].discard(i)
            faces[i] = None
            alive -= 1
        for i in around[u]:
            faces[i] = [w if k == u else k for k in faces[i]]
            around[w].add(i)
        around[u] = set()
        gone[u] = True
        quad[w] = [a + b for a, b in zip(quad[w], quad[u])]
        stamp[w] += 1
        for x in {k for i in around[w] for k in faces[i]} - {w}:
            push(x, w)
    out = np.array([t for t in faces if t is not None], np.int64)
    used = np.unique(out)
    remap = np.full(len(pos), -1)
    remap[used] = np.arange(len(used))
    return np.array(pos)[used] / 1000, remap[out]


# ── voxel reconstruction ────────────────────────────────────────────────────
class Grid:
    def __init__(self, lo, hi, step):
        self.lo = np.array(lo) - 4 * step
        self.step = step
        self.shape = tuple(int(math.ceil((h + 4 * step - l) / step)) + 1 for l, h in zip(self.lo, hi))

    def points(self, v, f):
        """Dense samples on the surface of a mesh, as voxel indices."""
        a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
        area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
        n = np.maximum(3, (area / (self.step * self.step) * 6).astype(int))
        rng = np.random.default_rng(1)
        idx = np.repeat(np.arange(len(f)), n)
        r1 = np.sqrt(rng.random(len(idx)))[:, None]
        r2 = rng.random(len(idx))[:, None]
        p = a[idx] * (1 - r1) + b[idx] * r1 * (1 - r2) + c[idx] * r1 * r2
        p = np.concatenate([p, v])
        return np.round((p - self.lo) / self.step).astype(int)

    def shell(self, v, f):
        g = np.zeros(self.shape, bool)
        i = self.points(v, f)
        i = i[((i >= 0) & (i < np.array(self.shape))).all(1)]
        g[tuple(i.T)] = True
        return g

    def volume(self, v, f):
        """Voxels inside a closed mesh: along a ray through each column, inside from the 1st hit to the 2nd, 3rd to 4th."""
        p = (v - self.lo) / self.step - np.array([0.0137, 0, 0.0071])  # keeps the rays off edges and vertices
        hits = {}
        for a, b, c in p[f].tolist():
            den = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
            if abs(den) < 1e-12:
                continue
            for i in range(max(math.ceil(min(a[0], b[0], c[0])), 0), min(math.floor(max(a[0], b[0], c[0])), self.shape[0] - 1) + 1):
                for k in range(max(math.ceil(min(a[2], b[2], c[2])), 0), min(math.floor(max(a[2], b[2], c[2])), self.shape[2] - 1) + 1):
                    w0 = ((b[2] - c[2]) * (i - c[0]) + (c[0] - b[0]) * (k - c[2])) / den
                    w1 = ((c[2] - a[2]) * (i - c[0]) + (a[0] - c[0]) * (k - c[2])) / den
                    if w0 >= 0 and w1 >= 0 and w0 + w1 <= 1:
                        hits.setdefault((i, k), []).append(w0 * a[1] + w1 * b[1] + (1 - w0 - w1) * c[1])
        out = np.zeros(self.shape, bool)
        for (i, k), ys in hits.items():
            ys.sort()
            for low, high in zip(ys[::2], ys[1::2]):
                out[i, max(math.ceil(low), 0):min(math.floor(high), self.shape[1] - 1) + 1, k] = True
        return out

    def grow(self, mask, metres):
        return ndimage.distance_transform_edt(~mask) * self.step <= metres

    def shrink(self, mask, metres):
        return ndimage.distance_transform_edt(mask) * self.step > metres

    def solid(self, v, f):
        return ndimage.binary_fill_holes(ndimage.binary_closing(self.shell(v, f), iterations=1))

    def surface(self, mask, sigma=1.0, groove=None):
        field = ndimage.gaussian_filter(np.pad(mask, 2).astype(np.float32), sigma)
        if groove is not None:  # cut after smoothing, so the furrow stays; softened so that its edges are not stepped
            soft = ndimage.gaussian_filter(np.pad(groove, 2).astype(np.float32), 0.9)
            field *= 1 - np.clip(soft * 1.6, 0, 0.9)
        v, f, _, _ = measure.marching_cubes(field, 0.5)
        v = (v - 2) * self.step + self.lo
        return v, f[:, ::-1].astype(np.int64)


def largest(mask):
    lab, n = ndimage.label(mask)
    if n <= 1:
        return mask
    sizes = ndimage.sum_labels(mask, lab, range(1, n + 1))
    return lab == (1 + int(np.argmax(sizes)))


def clip_below(mesh, height):
    """Cuts a tube off at a height and closes its end."""
    v, f = weld(*mesh)
    f = f[(v[f][:, :, 1] > height).any(1)]
    v = v.copy()
    v[:, 1] = np.maximum(v[:, 1], height)
    edges = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    _, inv, counts = np.unique(np.sort(edges, 1), axis=0, return_inverse=True, return_counts=True)
    rim = edges[counts[inv.reshape(-1)] == 1]
    rim = rim[(v[rim][:, :, 1] <= height + 1e-9).all(1)]
    if len(rim):
        v = np.vstack([v, v[np.unique(rim)].mean(0)])
        f = np.vstack([f, np.stack([rim[:, 1], rim[:, 0], np.full(len(rim), len(v) - 1)], 1)])
    return v, f


def open_front(mesh):
    """
    The diaphragm with its front wall taken away, as in a textbook section: the roof of the dome stays, and the liver,
    stomach and spleen are seen under it instead of being hidden behind the muscle.
    """
    v, f = weld(*mesh)
    top = v[:, 1].max()
    rise = np.clip((v[:, 1] - (top - 0.055)) / 0.035, 0, 1)
    limit = -0.004 + 0.12 * rise * rise * (3 - 2 * rise)
    f = f[(v[f][:, :, 2] <= limit[f]).any(1)]
    v = v.copy()
    v[:, 2] = np.minimum(v[:, 2], limit)
    used = np.unique(f)
    remap = np.full(len(v), -1)
    remap[used] = np.arange(len(used))
    return v[used], remap[f]


def smooth_groin(mesh):
    """The app is for school: the skin is flat at the groin, as on a shop mannequin."""
    v, f = weld(*mesh)
    v = v.copy()
    x, y, z = v[:, 0], v[:, 1], v[:, 2]
    limit = np.interp(y, [0.70, 0.76, 0.80, 0.86, 0.91], [0.02, 0.035, 0.06, 0.078, 0.095])
    zone = (np.abs(x) < 0.05) & (y > 0.70) & (y < 0.91)
    v[zone, 2] = np.minimum(z[zone], limit[zone])
    area = (np.abs(x) < 0.065) & (y > 0.69) & (y < 0.92) & (z > -0.02)
    edges = np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0)
    ends = np.concatenate([edges, edges[:, ::-1]])
    count = np.bincount(ends[:, 0], minlength=len(v))
    for _ in range(40):  # relaxed, so that no folds are left
        total = np.zeros_like(v)
        np.add.at(total, ends[:, 0], v[ends[:, 1]])
        v[area] = 0.5 * v[area] + 0.5 * total[area] / count[area, None]
    return v, f


def bounds_of(*meshes):
    lo = np.min([m[0].min(0) for m in meshes], axis=0)
    hi = np.max([m[0].max(0) for m in meshes], axis=0)
    return lo, hi


def heart():
    parts = concept('heart')
    pick = lambda rx: merged([p for p in parts if re.search(rx, p['name'], re.I)])
    lv, rv = pick(r'cavity of left ventricle'), pick(r'cavity of right ventricle')
    atria = pick(r'wall of (left|right) atrium')
    lo, hi = bounds_of(lv, rv, atria)
    g = Grid(lo - 0.012, hi + 0.012, 0.0012)
    body = g.grow(g.solid(*lv), 0.010) | g.grow(g.solid(*rv), 0.0055) | g.grow(g.shell(*atria), 0.002)
    body = g.shrink(g.grow(body, 0.006), 0.006)
    body = largest(ndimage.binary_fill_holes(body))
    v, f = g.surface(body, 1.3)
    dist = ndimage.distance_transform_edt(~body) * g.step - ndimage.distance_transform_edt(body) * g.step
    grad = np.stack(np.gradient(ndimage.gaussian_filter(dist, 2.0)), -1)

    def onto_surface(mesh, lift=0.0009):
        """Lays a vessel on the grown wall: its points may not end up buried under it."""
        vv, ff = mesh
        idx = np.clip(np.round((vv - g.lo) / g.step).astype(int), 0, np.array(g.shape) - 1)
        d = dist[tuple(idx.T)]
        n = grad[tuple(idx.T)]
        n = n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-9)
        near = (d < lift) & (d > -0.016)
        return vv + n * np.where(near, lift - d, 0.0)[:, None], ff

    arteries = [p for p in parts if re.search(r'coronary artery|conus|interventricular|marginal (branch|artery)|circumflex|diagonal', p['name'], re.I)]
    veins = [p for p in parts if re.search(r'vein|coronary sinus', p['name'], re.I)]
    extra = [('arteries', (0.83, 0.22, 0.17), onto_surface(decimate(*merged(arteries), 3600)))]
    if veins:
        extra.append(('veins', (0.27, 0.33, 0.62), onto_surface(decimate(*merged(veins), 1400))))
    great = [
        ((0.80, 0.19, 0.16), ['ascending aorta', 'arch of aorta']),
        ((0.33, 0.39, 0.68), ['pulmonary trunk']),
        ((0.27, 0.33, 0.62), ['superior vena cava']),
        ((0.27, 0.33, 0.62), ['inferior vena cava']),
    ]
    for colour, names in great:
        mesh = merged([p for n in names for p in concept(n)])
        if names == ['inferior vena cava']:  # a stump under the heart: the whole vein would run down the belly
            mesh = clip_below(mesh, lv[0][:, 1].min() - 0.022)
        extra.append((names[0], colour, decimate(*mesh, 900)))
    return (v, f), extra, (g, body)


def lungs(heart_grid, heart_mask):
    """The hull of each bronchial tree with its vessels, cut to fit the diaphragm, the heart and the midline."""
    dia = merged(concept('diaphragm'))
    out = []
    for name, side in (('right lung', -1), ('left lung', 1)):  # the patient's right is -x
        tree = merged(concept(name))
        lo, hi = bounds_of(tree)
        g = Grid(lo - 0.02, hi + 0.02, 0.0024)
        x, yy, z = np.meshgrid(*[g.lo[k] + np.arange(g.shape[k]) * g.step for k in range(3)], indexing='ij')
        centres = np.stack([x, yy, z], -1)
        hull = Delaunay(tree[0][ConvexHull(tree[0]).vertices])
        m = g.grow(hull.find_simplex(centres.reshape(-1, 3)).reshape(g.shape) >= 0, 0.008)
        # nothing below the dome of the diaphragm
        top = np.full((g.shape[0], g.shape[2]), -1, int)
        pts = g.points(*dia)
        ins = pts[(pts[:, 0] >= 0) & (pts[:, 0] < g.shape[0]) & (pts[:, 2] >= 0) & (pts[:, 2] < g.shape[2])]
        np.maximum.at(top, (ins[:, 0], ins[:, 2]), ins[:, 1])
        top = ndimage.grey_dilation(top, size=5)
        above = np.arange(g.shape[1])[None, :, None] > top[:, None, :] + 1
        # room for the heart and for what runs down the middle
        hi_idx = np.round((centres - heart_grid.lo) / heart_grid.step).astype(int)
        inside = ((hi_idx >= 0) & (hi_idx < np.array(heart_grid.shape))).all(-1)
        cardiac = np.zeros(g.shape, bool)
        cardiac[inside] = heart_mask[tuple(hi_idx[inside].T)]
        m &= above & ~g.grow(cardiac, 0.005) & (side * x > 0.011)
        m = largest(ndimage.binary_opening(m, iterations=3))
        out.append(g.surface(m, 1.8, fissures(g, m, yy, z, side < 0)))
    return out


def fissures(g, m, y, z, right):
    """The furrows between the lobes (three on the right, two on the left), placed as in the textbook surface anatomy."""
    ys, zs = y[m], z[m]
    base, height, back, depth = ys.min(), ys.max() - ys.min(), zs.min(), zs.max() - zs.min()
    # the oblique fissure falls from high at the back to low at the front
    oblique = base + height * (0.76 - 0.6 * (z - back) / depth)
    cut = np.abs(y - oblique) < 0.0026
    if right:  # the horizontal one runs forwards from it
        cut |= (np.abs(y - (base + height * 0.52)) < 0.0022) & (y > oblique)
    return cut & (ndimage.distance_transform_edt(m) * g.step < 0.009)


def thyroid():
    """Not in the data set: a simplified gland by the trachea, below the thyroid cartilage."""
    tv, _ = merged(concept('trachea'))
    cv, _ = merged(concept('thyroid cartilage'))
    top = cv[:, 1].min() + 0.006
    ring = tv[(tv[:, 1] < top) & (tv[:, 1] > top - 0.035)]
    cx, cz = ring[:, 0].mean(), ring[:, 2].mean()
    r = (ring[:, 0].max() - ring[:, 0].min()) / 2
    g = Grid([cx - 0.045, top - 0.06, cz - 0.02], [cx + 0.045, top + 0.02, cz + 0.035], 0.001)
    x, y, z = np.meshgrid(*[g.lo[k] + np.arange(g.shape[k]) * g.step for k in range(3)], indexing='ij')
    m = np.zeros(g.shape, bool)
    for side in (-1, 1):
        ccx = cx + side * (r + 0.006)
        taper = 1 - 0.45 * np.clip((y - (top - 0.018)) / 0.022, 0, 1)
        m |= ((x - ccx - side * 0.002 * np.clip((y - top + 0.018) / 0.02, 0, 1)) / (0.0095 * taper)) ** 2 + ((y - (top - 0.017)) / 0.022) ** 2 + ((z - cz - 0.003) / (0.009 * taper)) ** 2 <= 1
    bridge = (np.abs(x - cx) <= r + 0.006) & (np.abs(y - (top - 0.025)) <= 0.0065) & (((z - (cz + r + 0.0015)) / 0.0038) ** 2 + ((y - (top - 0.025)) / 0.0065) ** 2 <= 1)
    m |= bridge
    m = ndimage.binary_closing(m, iterations=3) & ~g.grow(g.solid(*merged(concept('trachea'))), 0.0004)
    return g.surface(largest(m), 1.2)


def liver():
    """The union of its segments (their vessels and ducts are inside the liver and not needed)."""
    parts = [p for p in concept('liver') if re.match(r'hepatovenous segment|caudate lobe of liver', p['name'], re.I)]
    lo, hi = bounds_of(merged(parts))
    g = Grid(lo - 0.01, hi + 0.01, 0.0016)
    m = np.zeros(g.shape, bool)
    for p in parts:
        m |= g.volume(*weld(*mesh_of(p)))
    m = ndimage.binary_fill_holes(g.shrink(g.grow(m, 0.005), 0.005))
    print('liver volume', round(m.sum() * g.step ** 3 * 1e6), 'ml', flush=True)
    return g.surface(largest(m), 1.4)


def bones():
    skel = [p for p in atlas['parts'] if p['system'] == 'skeletal']
    teeth = [p for p in atlas['parts'] if re.search(r'incisor|canine|molar|premolar', p['name'], re.I) and p['system'] == 'skeletal']
    lower = [p for p in teeth if re.search(r'lower|mandibular', p['name'], re.I)]
    upper = [p for p in teeth if p not in lower]
    skull = [p for p in concept('skull') if not re.search(r'mandible|gingiva|incisor|canine|molar', p['name'], re.I)]
    hand = [p for p in skel if re.search(r'scaphoid|lunate|triquetr|pisiform|trapezium|trapezoid|capitate|hamate|metacarpal|(finger|thumb)', p['name'], re.I)]
    foot = [p for p in skel if re.search(r'calcaneus|talus|cuboid|cuneiform|navicular|metatarsal|toe', p['name'], re.I) and p not in hand]
    column = concept('vertebral column') + [p for p in skel if re.search(r'coccy', p['name'], re.I)]
    discs = [p for p in column if re.search(r'dis[ck]', p['name'], re.I)]
    BONE = (0.89, 0.85, 0.75)
    CART = (0.70, 0.77, 0.80)
    TOOTH = (0.97, 0.96, 0.92)
    return [
        ('skull', [(BONE, skull, 24000), (TOOTH, upper, 2400)]),
        ('jaw', [(BONE, concept('mandible'), 2348), (TOOTH, lower, 2400)]),
        ('spine', [(BONE, [p for p in column if p not in discs], 22000), (CART, discs, 5000)]),
        ('sternum', [(BONE, concept('sternum'), 2200)]),
        ('ribs', [(BONE, concept('rib'), 17000), (CART, concept('costal cartilage'), 4500)]),
        ('clavicle', [(BONE, concept('clavicle'), 1646)]),
        ('scapula', [(BONE, concept('scapula'), 4200)]),
        ('humerus', [(BONE, concept('humerus'), 2100)]),
        ('radius', [(BONE, concept('radius'), 900)]),
        ('ulna', [(BONE, concept('ulna'), 1000)]),
        ('hand', [(BONE, hand, 7000)]),
        ('pelvis', [(BONE, concept('hip bone'), 3800)]),
        ('femur', [(BONE, concept('femur'), 1900)]),
        ('patella', [(BONE, concept('patella'), 608)]),
        ('tibia', [(BONE, concept('tibia'), 1300)]),
        ('fibula', [(BONE, concept('fibula'), 600)]),
        ('foot', [(BONE, foot, 7000)]),
    ]


def main():
    groups = []  # (part id, kind, colour, v, f)

    def add(part, kind, colour, mesh):
        v, f = mesh
        groups.append((part, kind, colour, v, f))
        print(f'{part:10} {kind:5} triangles={len(f)}', flush=True)

    add('brain', 'organ', (0.80, 0.61, 0.60), decimate(*merged(concept('brain')), 36000))
    add('thyroid', 'organ', (0.66, 0.30, 0.25), decimate(*thyroid(), 1600))
    airway = concept('trachea') + concept('right main bronchus') + concept('left main bronchus')
    add('trachea', 'organ', (0.84, 0.80, 0.70), merged(airway))
    (hv, hf), extra, (hg, hmask) = heart()
    add('heart', 'organ', (0.60, 0.15, 0.14), decimate(hv, hf, 11000))
    for _, colour, mesh in extra:
        add('heart', 'organ', colour, mesh)
    for mesh in lungs(hg, hmask):
        add('lungs', 'organ', (0.82, 0.53, 0.53), decimate(*mesh, 9000))
    add('diaphragm', 'organ', (0.68, 0.28, 0.27), decimate(*open_front(merged(concept('diaphragm'))), 5000))
    add('oesophagus', 'organ', (0.78, 0.46, 0.41), merged(concept('esophagus')))
    add('liver', 'organ', (0.46, 0.15, 0.11), decimate(*liver(), 7000))
    add('gallbladder', 'organ', (0.34, 0.52, 0.25), merged(concept('gallbladder')))
    add('stomach', 'organ', (0.83, 0.52, 0.45), merged(concept('stomach')))
    add('spleen', 'organ', (0.43, 0.14, 0.22), merged(concept('spleen')))
    add('pancreas', 'organ', (0.86, 0.69, 0.44), merged([p for p in concept('pancreas') if p['name'] == 'Pancreas'] or concept('pancreas')))
    add('kidneys', 'organ', (0.52, 0.19, 0.16), merged(concept('right kidney') + concept('left kidney')))
    add('small', 'organ', (0.88, 0.58, 0.50), decimate(*merged(concept('small intestine')), 13000))
    colon = concept('large intestine')
    bands = [p for p in colon if re.search('taenia', p['name'], re.I)]
    add('large', 'organ', (0.79, 0.53, 0.40), decimate(*merged([p for p in colon if p not in bands]), 9000))
    add('large', 'organ', (0.87, 0.68, 0.54), decimate(*merged(bands), 3600))
    add('appendix', 'organ', (0.80, 0.45, 0.40), merged(concept('appendix')))
    add('bladder', 'organ', (0.88, 0.74, 0.44), merged(concept('urinary bladder')))
    for part, pieces in bones():
        for colour, selection, target in pieces:
            if selection:
                add(part, 'bone', colour, decimate(*merged(selection), target))
    add('skin', 'skin', (0.80, 0.66, 0.57), decimate(*smooth_groin(merged(concept('skin'))), 16000))

    lo, hi = bounds_of(*[(g[3], g[4]) for g in groups])
    size = float((hi - lo).max())
    body = bytearray()
    index = []
    for part, kind, colour, v, f in groups:
        # vertices in the order of first use: smaller differences, better compression
        order = np.unique(f.reshape(-1), return_index=True)
        order = order[0][np.argsort(order[1])]
        remap = np.zeros(len(v), np.int64)
        remap[order] = np.arange(len(order))
        v, f = v[order], remap[f]
        q = np.clip(np.round((v - lo) / size * 65535), 0, 65535).astype('<u2')
        wide = len(v) > 65535
        vo = len(body)
        body += q.tobytes()
        body += b'\0' * (-len(body) % 4)
        io = len(body)
        body += f.astype('<u4' if wide else '<u2').tobytes()
        body += b'\0' * (-len(body) % 4)
        index.append({'part': part, 'kind': kind, 'color': [round(c, 3) for c in colour], 'v': len(v), 'i': f.size, 'vo': vo, 'io': io, 'wide': wide})
    header = json.dumps({'min': [round(float(x), 6) for x in lo], 'size': round(size, 6), 'groups': index,
                         'credit': 'BodyParts3D, (c) The Database Center for Life Science, CC BY 4.0'}, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    OUT.write_bytes(b'SVXM' + struct.pack('<I', len(header)) + header + bytes(body))
    print('written', OUT, OUT.stat().st_size, 'bytes,', sum(g['i'] for g in index) // 3, 'triangles,', len(gzip.compress(OUT.read_bytes())), 'gzipped')


if __name__ == '__main__':
    main()
