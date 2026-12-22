"""Скульпт и запекание моделей для игры.

Форма задаётся полем расстояний (SDF): из него получается низкополигональная сетка, развёртка и текстуры,
в которые запечены мелкий рельеф, цвет, шероховатость и затенение. Игре достаются готовые .bin и .webp.

Зависимости: numpy scipy scikit-image pillow xatlas fast-simplification
"""
import json
import os
import struct
import sys
import time

import numpy as np

F = np.float32


def V(*a):
    return np.array(a, dtype=F)


# ---------- примитивы: P — (N, 3), результат — (N,) ----------
def length(v):
    return np.sqrt(np.einsum('ij,ij->i', v, v))


def sphere(P, c, r):
    return length(P - V(*c)) - r


def ellipsoid(P, c, r):
    p, r = P - V(*c), V(*r)
    k0, k1 = length(p / r), length(p / (r * r))
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def capsule(P, a, b, r1, r2=None):
    r2 = r1 if r2 is None else r2
    a, b = V(*a), V(*b)
    ba = b - a
    pa = P - a
    t = np.clip(pa @ ba / max(float(ba @ ba), 1e-9), 0, 1)
    return length(pa - t[:, None] * ba) - (r1 + (r2 - r1) * t)


def rbox(P, c, half, r):
    q = np.abs(P - V(*c)) - (V(*half) - r)
    return length(np.maximum(q, 0)) + np.minimum(q.max(1), 0) - r


def cyl(P, c, axis, h, r1, r2=None, rnd=0.0):
    """Цилиндр/усечённый конус вдоль оси axis (0, 1, 2), половина длины h; r1 — на минусе оси, r2 — на плюсе."""
    r2 = r1 if r2 is None else r2
    p = P - V(*c)
    y = p[:, axis]
    o = [i for i in range(3) if i != axis]
    q = np.sqrt(p[:, o[0]] ** 2 + p[:, o[1]] ** 2)
    t = np.clip(y / (2 * h) + 0.5, 0, 1)
    dr = (q - (r1 + (r2 - r1) * t)) * np.cos(np.arctan2(abs(r2 - r1), 2 * h)) + rnd
    dy = np.abs(y) - h + rnd
    return np.sqrt(np.maximum(dr, 0) ** 2 + np.maximum(dy, 0) ** 2) + np.minimum(np.maximum(dr, dy), 0) - rnd


def poly2(u, v, pts):
    """Расстояние до многоугольника в плоскости (u, v)."""
    p = np.stack([u, v], 1).astype(F)
    d = np.full(len(p), 1e9, F)
    s = np.ones(len(p), F)
    n = len(pts)
    for i in range(n):
        a, b = V(*pts[i]), V(*pts[i - 1])
        e, w = b - a, p - a
        k = w - e * np.clip(w @ e / float(e @ e), 0, 1)[:, None]
        d = np.minimum(d, np.einsum('ij,ij->i', k, k))
        c1, c2, c3 = p[:, 1] >= a[1], p[:, 1] < b[1], e[0] * w[:, 1] > e[1] * w[:, 0]
        s = np.where((c1 & c2 & c3) | (~c1 & ~c2 & ~c3), -s, s)
    return s * np.sqrt(d)


def prism(P, axis, pts, c, h, r=0.0, bev=0.0):
    """Многоугольник pts, вытянутый вдоль оси axis от c−h до c+h; r — скругление рёбер, bev — фаска торцов.

    Оси рисунка: для axis = 0 это (z, y), для axis = 2 — (x, y), для axis = 1 — (x, z).
    """
    u, v = {0: (2, 1), 1: (0, 2), 2: (0, 1)}[axis]
    d2 = poly2(P[:, u], P[:, v], pts) + r
    dz = np.abs(P[:, axis] - c) - h + r
    out = np.sqrt(np.maximum(d2, 0) ** 2 + np.maximum(dz, 0) ** 2) + np.minimum(np.maximum(d2, dz), 0) - r
    if bev:
        out = np.maximum(out, (d2 + dz + bev) * F(0.70711))
    return out


def torus(P, c, axis, R, r):
    p = P - V(*c)
    o = [i for i in range(3) if i != axis]
    q = np.sqrt(p[:, o[0]] ** 2 + p[:, o[1]] ** 2) - R
    return np.sqrt(q * q + p[:, axis] ** 2) - r


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def smins(ds, k):
    d = ds[0]
    for e in ds[1:]:
        d = smin(d, e, k)
    return d


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


# ---------- преобразования ----------
def rot(rx=0, ry=0, rz=0):
    """Как THREE.Euler('XYZ'): X · Y · Z."""
    cx, sx, cy, sy, cz, sz = np.cos(rx), np.sin(rx), np.cos(ry), np.sin(ry), np.cos(rz), np.sin(rz)
    X = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Z = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return (X @ Y @ Z).astype(F)


class Frame:
    """Система координат: p_мир = R · p_лок + o."""

    def __init__(self, o=(0, 0, 0), R=None):
        self.o, self.R = V(*o), np.eye(3, dtype=F) if R is None else R.astype(F)

    def child(self, o, r=(0, 0, 0)):
        return Frame(self.R @ V(*o) + self.o, self.R @ rot(*r))

    def local(self, P):
        return (P - self.o) @ self.R


def boxed(P, lo, hi, fn, pad=0.025):
    """Считает fn только рядом с коробкой, вдали хватает расстояния до неё."""
    q = np.maximum(np.maximum(V(*lo) - pad - P, P - V(*hi) - pad), 0)
    d = length(q) + F(pad)
    i = np.flatnonzero(d <= pad * 1.0001)
    if len(i):
        d[i] = fn(P[i])
    return d


# ---------- шум ----------
def _hash(ix, iy, iz, seed):
    n = (ix.astype(np.uint32) * np.uint32(374761393) + iy.astype(np.uint32) * np.uint32(668265263)
         + iz.astype(np.uint32) * np.uint32(2147483647) + np.uint32(seed * 144665 + 1013))
    n = (n ^ (n >> np.uint32(13))) * np.uint32(1274126177)
    n = (n ^ (n >> np.uint32(16))) * np.uint32(2246822519)
    return n ^ (n >> np.uint32(13))


def noise(P, freq, seed=0):
    """Сглаженный шум значений, −1..1. freq — число или (fx, fy, fz)."""
    p = P * V(*freq) if isinstance(freq, (tuple, list)) else P * F(freq)
    i = np.floor(p)
    f = p - i
    i = i.astype(np.int32)
    u = f * f * f * (f * (f * 6 - 15) + 10)
    out = np.zeros(len(P), dtype=F)
    for dx in (0, 1):
        wx = u[:, 0] if dx else 1 - u[:, 0]
        for dy in (0, 1):
            wy = u[:, 1] if dy else 1 - u[:, 1]
            for dz in (0, 1):
                wz = u[:, 2] if dz else 1 - u[:, 2]
                h = _hash(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
                out += wx * wy * wz * (h.astype(F) * F(2 / 4294967295.0) - 1)
    return out


def fbm(P, freq, octaves=4, seed=0, gain=0.5):
    s, a, t = 0, 1.0, 0
    fr = freq
    for o in range(octaves):
        s = s + a * noise(P, fr, seed + o * 17)
        t += a
        a *= gain
        fr = tuple(x * 2.03 for x in fr) if isinstance(fr, (tuple, list)) else fr * 2.03
    return s / t


def ridged(P, freq, octaves=3, seed=0):
    """Тонкие линии: 1 на «хребте», 0 вдали. Для вен, трещин, складок."""
    s, a, t = 0, 1.0, 0
    for o in range(octaves):
        s = s + a * (1 - np.abs(noise(P, freq * 2.03 ** o, seed + o * 31)))
        t += a
        a *= 0.5
    return s / t


def worley(P, freq, seed=0):
    """Расстояние до ближайшей случайной точки, 0..~1, и номер ячейки 0..1."""
    p = P * F(freq)
    i = np.floor(p).astype(np.int32)
    best = np.full(len(P), 9, dtype=F)
    cid = np.zeros(len(P), dtype=F)
    k = F(1 / 4294967295.0)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + np.array([dx, dy, dz], dtype=np.int32)
                h1 = _hash(c[:, 0], c[:, 1], c[:, 2], seed)
                h2 = _hash(c[:, 0], c[:, 1], c[:, 2], seed + 7)
                h3 = _hash(c[:, 0], c[:, 1], c[:, 2], seed + 13)
                q = c.astype(F) + np.stack([h1.astype(F) * k, h2.astype(F) * k, h3.astype(F) * k], 1)
                d = length(q - p)
                m = d < best
                best = np.where(m, d, best)
                cid = np.where(m, h2.astype(F) * k, cid)
    return best, cid


def chunked(fn, P, n=400_000):
    """Считает fn кусками, чтобы промежуточные массивы помещались в кэш и память."""
    if len(P) <= n:
        return fn(P)
    out = [fn(P[i:i + n]) for i in range(0, len(P), n)]
    if isinstance(out[0], tuple):
        return tuple(np.concatenate(x) for x in zip(*out))
    return np.concatenate(out)


# ---------- сетка ----------
def band(f, lo, hi, h):
    """Решётка значений f: сначала грубо, затем точно только у поверхности."""
    from scipy.ndimage import zoom
    lo, hi = np.array(lo, float), np.array(hi, float)
    K = 4
    n = np.ceil((hi - lo) / (h * K)).astype(int) + 1
    ax = [lo[i] + np.arange(n[i]) * h * K for i in range(3)]
    G = np.stack(np.meshgrid(*ax, indexing='ij'), -1).reshape(-1, 3).astype(F)
    C = chunked(f, G).reshape(n)
    m = (n - 1) * K + 1
    fine = zoom(C, m / n, order=1, grid_mode=False, mode='nearest').astype(F)
    # ячейки грубой решётки, через которые может проходить поверхность
    near = np.abs(C) < h * K * 2.0
    mask = np.zeros(m, dtype=bool)
    idx = np.argwhere(near)
    for d in np.ndindex(2 * K + 1, 2 * K + 1, 2 * K + 1):
        q = idx * K + np.array(d) - K
        ok = ((q >= 0) & (q < m)).all(1)
        q = q[ok]
        mask[q[:, 0], q[:, 1], q[:, 2]] = True
    pts = np.argwhere(mask)
    fine[mask] = chunked(f, (lo + pts * h).astype(F))
    return fine, lo


def mesh_sharp(f, lo, hi, h, tris):
    """Сетка с острыми рёбрами (dual contouring): вершина ячейки ставится на пересечение касательных плоскостей."""
    import fast_simplification
    g, lo = band(f, lo, hi, h)
    inside = g < 0
    n = np.array(g.shape)
    strides = np.array([n[1] * n[2], n[2], 1])
    P, N, cells, quads, flips = [], [], [], [], []
    for ax in range(3):
        a = np.moveaxis(inside, ax, 0)
        cross = np.argwhere(a[:-1] != a[1:])
        q = np.empty_like(cross)
        q[:, ax] = cross[:, 0]
        o = [i for i in range(3) if i != ax]
        q[:, o[0]], q[:, o[1]] = cross[:, 1], cross[:, 2]
        q = q[((q[:, o] > 0) & (q[:, o] < n[o] - 1)).all(1)]
        e = np.zeros(3, int)
        e[ax] = 1
        q2 = q + e
        f0, f1 = g[tuple(q.T)], g[tuple(q2.T)]
        lo_p, hi_p = (lo + q * h).astype(F), (lo + q2 * h).astype(F)
        ta, tb, fa, fb = np.zeros(len(q), F), np.ones(len(q), F), f0.copy(), f1.copy()
        for _ in range(3):
            tm = np.clip(ta - fa * (tb - ta) / np.where(np.abs(fb - fa) < 1e-9, 1e-9, fb - fa), 0, 1)
            fm = chunked(f, lo_p + (hi_p - lo_p) * tm[:, None])
            left = (fm < 0) == (fa < 0)
            ta, fa = np.where(left, tm, ta), np.where(left, fm, fa)
            tb, fb = np.where(left, tb, tm), np.where(left, fb, fm)
        p = lo_p + (hi_p - lo_p) * tm[:, None]
        P.append(p)
        N.append(grad(f, p, h * 0.12))
        d1, d2 = np.zeros(3, int), np.zeros(3, int)
        d1[o[0]], d2[o[1]] = 1, 1
        c = np.stack([(q - d1 - d2) @ strides, (q - d2) @ strides, q @ strides, (q - d1) @ strides], 1)
        cells.append(c)
        quads.append(c)
        flips.append((f0 < 0) == (ax != 1))
    P, N, cells = np.concatenate(P), np.concatenate(N), np.concatenate(cells)
    ids, inv = np.unique(cells, return_inverse=True)
    inv = inv.reshape(-1, 4)
    m = len(ids)
    A, B, C, K = np.zeros((m, 3, 3)), np.zeros((m, 3)), np.zeros((m, 3)), np.zeros(m)
    nn = N[:, :, None].astype(float) * N[:, None, :]
    nb = N.astype(float) * np.einsum('ij,ij->i', N, P)[:, None]
    for k in range(4):
        np.add.at(A, inv[:, k], nn)
        np.add.at(B, inv[:, k], nb)
        np.add.at(C, inv[:, k], P)
        np.add.at(K, inv[:, k], 1)
    C /= K[:, None]
    w, U = np.linalg.eigh(A)
    good = w > 0.08 * w[:, -1:]
    r = B - np.einsum('nij,nj->ni', A, C)
    y = np.einsum('nji,nj->ni', U, r) * np.where(good, 1 / np.maximum(w, 1e-9), 0)
    x = C + np.einsum('nij,nj->ni', U, y)
    base = lo + np.stack([ids // strides[0], ids // strides[1] % n[1], ids % n[2]], 1) * h
    x = np.clip(x, base - 0.1 * h, base + 1.1 * h)
    fl = np.concatenate(flips)
    q = np.where(fl[:, None], inv, inv[:, ::-1])
    t = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]).astype(np.int32)
    v = x.astype(F)
    vol = np.einsum('ij,ij->i', v[t[:, 0]], np.cross(v[t[:, 1]], v[t[:, 2]])).sum()
    if vol < 0:
        t = t[:, ::-1]
    full = len(t)
    for agg in (1, 2, 4, 6):
        if tris and len(t) > tris * 1.05:
            v, t = fast_simplification.simplify(v, t.astype(np.uint32), target_count=tris, agg=agg)
    v, t = drop_dust(v.astype(F), t.astype(np.int32), 8)
    return v, t, full


def mesh_sdf(f, lo, hi, h, tris):
    """Сетка плавной поверхности f = 0."""
    import fast_simplification
    from skimage.measure import marching_cubes
    fine, lo = band(f, lo, hi, h)
    v, t, _, _ = marching_cubes(fine, 0.0)
    v = (lo + v * h).astype(F)
    t = t[:, ::-1].astype(np.int32)     # наружу: у SDF поле растёт от тела
    if tris and len(t) > tris:
        for agg in (3, 5, 7, 9):
            if len(t) > tris * 1.05:
                v, t = fast_simplification.simplify(v, t.astype(np.uint32), target_count=tris, agg=agg)
        v, t = drop_dust(v.astype(F), t.astype(np.int32))
        for _ in range(3):              # возвращаем вершины на поверхность
            d = chunked(f, v)
            g = grad(f, v, h * 0.5)
            v = v - (d[:, None] * g) * 0.8
    vol = np.einsum('ij,ij->i', v[t[:, 0]], np.cross(v[t[:, 1]], v[t[:, 2]])).sum()
    if vol < 0:
        t = t[:, ::-1]
    return v.astype(F), t


def open_cuts(f, v, t, eps=0.002):
    """Выбрасывает внутренние торцы там, где модель разрезана на куски: их всё равно не видно."""
    inner = chunked(f, v) < -eps
    t = t[~(inner[t].sum(1) >= 2)]
    used, inv = np.unique(t, return_inverse=True)
    return v[used], inv.reshape(-1, 3).astype(np.int32)


def drop_dust(v, t, least=12):
    """Убирает крошечные отдельные кусочки, оставшиеся от рваных краёв."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    e = np.concatenate([t[:, :2], t[:, 1:]])
    _, lab = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(v),) * 2), directed=False)
    cnt = np.bincount(lab[t[:, 0]], minlength=lab.max() + 1)
    t = t[cnt[lab[t[:, 0]]] >= least]
    used, inv = np.unique(t, return_inverse=True)
    return v[used], inv.reshape(-1, 3).astype(np.int32)


def grad(f, P, e):
    g = np.empty((len(P), 3), dtype=F)
    for i in range(3):
        d = np.zeros(3, dtype=F)
        d[i] = e
        g[:, i] = chunked(f, P + d) - chunked(f, P - d)
    return g / np.maximum(length(g), 1e-9)[:, None]


def unwrap(pieces, size, pad=3, hard=False):
    """pieces: [(v, t, масштаб плотности)] → общая развёртка. Возвращает v, t, uv и номер куска вершины."""
    import xatlas
    atlas = xatlas.Atlas()
    for v, t, k in pieces:
        atlas.add_mesh((v * k).astype(np.float32), t.astype(np.uint32))
    co = xatlas.ChartOptions()
    co.max_iterations = 2
    if not hard:
        co.normal_deviation_weight = 0.8
        co.max_cost = 8.0
    po = xatlas.PackOptions()
    po.padding = pad
    po.resolution = size
    po.bilinear = True
    po.blockAlign = False
    atlas.generate(co, po)
    vs, ts, uvs, pid = [], [], [], []
    base = 0
    for i, (v, t, _) in enumerate(pieces):
        vm, idx, uv = atlas[i]
        vs.append(v[vm])
        ts.append(idx.astype(np.int32) + base)
        uvs.append(uv)
        pid.append(np.full(len(vm), i))
        base += len(vm)
    return np.concatenate(vs), np.concatenate(ts), np.concatenate(uvs).astype(F), np.concatenate(pid), atlas.utilization


def raster(uv, t, size):
    """Для каждого текселя: номер треугольника и барицентрические координаты."""
    tid = np.full((size, size), -1, dtype=np.int32)
    bc = np.zeros((size, size, 3), dtype=F)
    q = uv * size
    for k in range(len(t)):
        a, b, c = q[t[k, 0]], q[t[k, 1]], q[t[k, 2]]
        det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(det) < 1e-9:
            continue
        x0, x1 = int(max(0, np.floor(min(a[0], b[0], c[0]) - 1))), int(min(size - 1, np.ceil(max(a[0], b[0], c[0]) + 1)))
        y0, y1 = int(max(0, np.floor(min(a[1], b[1], c[1]) - 1))), int(min(size - 1, np.ceil(max(a[1], b[1], c[1]) + 1)))
        X, Y = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        w1 = ((X - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (Y - a[1])) / det
        w2 = ((b[0] - a[0]) * (Y - a[1]) - (X - a[0]) * (b[1] - a[1])) / det
        w0 = 1 - w1 - w2
        inside = np.minimum(np.minimum(w0, w1), w2)
        cur = tid[y0:y1 + 1, x0:x1 + 1]
        m = inside >= -1e-4
        # тексели на самой границе берём с небольшим выходом наружу, если их никто не занял
        edge = 0.75 / max(1.0, np.sqrt(abs(det)))
        m |= (inside >= -edge) & (cur < 0)
        cur[m] = k
        W = np.stack([w0, w1, w2], -1)
        bc[y0:y1 + 1, x0:x1 + 1][m] = W[m]
    return tid, bc


def dilate(img, mask, n=8):
    """Растягивает края островков, чтобы на швах не проступал фон."""
    img, mask = img.copy(), mask.copy()
    for _ in range(n):
        s = np.zeros_like(img)
        w = np.zeros(mask.shape, dtype=F)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            r = np.roll(img, (dy, dx), (0, 1))
            m = np.roll(mask, (dy, dx), (0, 1))
            s += r * m[..., None]
            w += m
        new = (~mask) & (w > 0)
        img[new] = s[new] / w[new][:, None]
        mask |= new
    # остальной фон — средний цвет: так он не портит уменьшенные уровни текстуры
    img[~mask] = img[mask].mean(0)
    return img


def vertex_normals(v, t, pid=None):
    """Гладкие нормали: вершины, разрезанные развёрткой, получают общую нормаль."""
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    key = np.round(v * 1e5).astype(np.int64)
    if pid is not None:
        key = np.concatenate([key, pid[:, None]], 1)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    acc = np.zeros((inv.max() + 1, 3))
    for i in range(3):
        a, b, c = v[t[:, i]], v[t[:, (i + 1) % 3]], v[t[:, (i + 2) % 3]]
        e1, e2 = b - a, c - a
        ang = np.arccos(np.clip(np.einsum('ij,ij->i', e1, e2) / np.maximum(length(e1) * length(e2), 1e-12), -1, 1))
        n = fn / np.maximum(length(fn), 1e-12)[:, None]
        np.add.at(acc, inv[t[:, i]], n * ang[:, None])
    acc /= np.maximum(np.sqrt((acc ** 2).sum(1)), 1e-12)[:, None]
    return acc[inv].astype(F)


def chart_normals(v, t):
    """Нормали внутри островков развёртки: на швах (там острые рёбра) они рвутся."""
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]).astype(float)
    acc = np.zeros((len(v), 3))
    for i in range(3):
        a, b, c = v[t[:, i]], v[t[:, (i + 1) % 3]], v[t[:, (i + 2) % 3]]
        e1, e2 = b - a, c - a
        ang = np.arccos(np.clip(np.einsum('ij,ij->i', e1, e2) / np.maximum(length(e1) * length(e2), 1e-12), -1, 1))
        np.add.at(acc, t[:, i], fn / np.maximum(length(fn), 1e-15)[:, None] * ang[:, None])
    return (acc / np.maximum(np.sqrt((acc ** 2).sum(1)), 1e-12)[:, None]).astype(F)


def bake(m, v, t, n, uv, size, eps, reach, log=print, tri_part=None):
    """Запекает поверхность модели m в текстуры.

    m.surface(P) → (расстояние с мелким рельефом, материал); m.shade(ctx) → цвет, шероховатость, область.
    reach — на сколько метров ищем настоящую поверхность от упрощённой.
    """
    t0 = time.time()
    tid, bc = raster(uv, t, size)
    mask = tid >= 0
    T, B = t[tid[mask]], bc[mask]
    P = np.einsum('ni,nij->nj', B, v[T]).astype(F)
    N = np.einsum('ni,nij->nj', B, n[T]).astype(F)
    N /= np.maximum(length(N), 1e-9)[:, None]
    tri = tid[mask]
    Q, G = np.empty_like(P), np.empty_like(N)
    ao, cav, mat = np.zeros(len(P), F), np.zeros(len(P), F), np.zeros(len(P), np.int8)
    # у сборных моделей каждая деталь проецируется на себя, а затеняют её все детали вместе
    sets = [(None, slice(None))] if tri_part is None else [(p, np.flatnonzero(tri_part[tri] == p)) for p in np.unique(tri_part)]
    for part, i in sets:
        surf = m.surface if part is None else m.part(part)
        f = lambda q: surf(q)[0]
        amb = f if part is None else m.coarse
        p0, n0 = P[i], N[i]
        q0, off = p0.copy(), np.zeros(len(p0), F)
        for _ in range(5):
            off = np.clip(off - chunked(f, q0) * 0.9, -reach, reach)
            q0 = p0 + n0 * off[:, None]
        g = grad(f, q0, eps)
        bad = np.einsum('ij,ij->i', g, n0) < 0.05      # промахнулись (тонкая деталь) — оставляем нормаль сетки
        g[bad] = n0[bad]
        # затенение: насколько поле растёт медленнее, чем в пустоте
        o, w, tot = np.zeros(len(p0), F), 1.0, 0
        for h in m.ao_steps:
            o += w * np.clip((h - chunked(amb, q0 + g * F(h))) / h, 0, 1)
            tot += w
            w *= 0.72
        # выпуклость и впадины: вдоль нормали и против неё
        c = np.zeros(len(p0), F)
        for h in m.cav_steps:
            c += (chunked(f, q0 + g * F(h)) + chunked(f, q0 - g * F(h))) / h
        Q[i], G[i], ao[i], cav[i] = q0, g, np.clip(1 - o / tot * m.ao_gain, 0.04, 1), c / len(m.cav_steps)
        mat[i] = chunked(lambda q: surf(q)[1], q0)
    ctx = dict(P=Q, N=G, NG=N, mat=mat, ao=ao, cav=cav, part=None if tri_part is None else tri_part[tri])
    col, rough, region = m.shade(ctx)
    # нормаль в касательном базисе three.js (производные uv), чтобы совпало с шейдером
    tr = t[tid[mask]]
    e1, e2 = v[tr[:, 1]] - v[tr[:, 0]], v[tr[:, 2]] - v[tr[:, 0]]
    s1, s2 = uv[tr[:, 1]] - uv[tr[:, 0]], uv[tr[:, 2]] - uv[tr[:, 0]]
    q1p, q0p = np.cross(e2, N), np.cross(N, e1)
    Tn = q1p * s1[:, :1] + q0p * s2[:, :1]
    Bn = q1p * s1[:, 1:2] + q0p * s2[:, 1:2]
    sc = 1 / np.sqrt(np.maximum(np.maximum((Tn ** 2).sum(1), (Bn ** 2).sum(1)), 1e-20))[:, None]
    A = np.stack([Tn * sc, Bn * sc, N], -1).astype(np.float64)
    det = np.linalg.det(A)
    A[np.abs(det) < 1e-4] = np.eye(3)
    nt = np.linalg.solve(A, G[..., None].astype(np.float64))[..., 0]
    nt[:, 2] = np.maximum(nt[:, 2], 0.08)
    nt /= np.sqrt((nt ** 2).sum(1))[:, None]

    def image(vals):
        im = np.zeros((size, size, vals.shape[1]), dtype=F)
        im[mask] = vals
        return dilate(im, mask)                    # строка 0 — v = 0: в игре flipY выключен

    out = dict(
        albedo=image(np.clip(col, 0, 1).astype(F)),
        normal=image((nt * 0.5 + 0.5).astype(F)),
        orm=image(np.stack([ctx.get('red', ao), np.clip(rough, 0.03, 1), ctx.get('metal', region)], 1).astype(F)),
    )
    log(f'  запекание {size}: {mask.sum()} текселей, {time.time() - t0:.1f} с')
    return out


def save_webp(path, img, quality, size=None):
    from PIL import Image
    im = Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB')
    if size and size != im.width:
        im = im.resize((size, size), Image.LANCZOS)
    im.save(path, 'WEBP', quality=quality, method=6, exact=True)
    return os.path.getsize(path)


def srgb(c):
    """0xRRGGBB → тройка 0..1 в sRGB (в этом пространстве и рисуем цвет)."""
    return V((c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255)


def write_bin(path, v, t, n, uv, parts, skin=None, extra=None):
    """Один файл: длина заголовка, JSON, затем массивы. Позиции — int16 с общим масштабом."""
    lo, hi = v.min(0), v.max(0)
    c, s = (lo + hi) / 2, float((hi - lo).max() / 2) or 1.0
    pos = np.round((v - c) / s * 32767).astype(np.int16)
    pos = np.concatenate([pos, np.zeros((len(v), 1), np.int16)], 1)
    nor = np.round(np.clip(n, -1, 1) * 127).astype(np.int8)
    nor = np.concatenate([nor, np.zeros((len(v), 1), np.int8)], 1)
    uvq = np.round(np.clip(uv, 0, 1) * 65535).astype(np.uint16)
    blobs = [('position', pos), ('normal', nor), ('uv', uvq)]
    if skin is not None:
        si, sw = skin
        blobs += [('skinIndex', si.astype(np.uint8)), ('skinWeight', sw.astype(np.uint8))]
    assert len(v) < 65536
    blobs.append(('index', t.astype(np.uint16).reshape(-1)))
    head = dict(verts=len(v), tris=len(t), center=[round(float(x), 6) for x in c], scale=round(s, 6), parts=parts, attrs={}, **(extra or {}))
    data = b''
    for k, a in blobs:
        while len(data) % 4:
            data += b'\0'
        head['attrs'][k] = [len(data), a.size]
        data += a.tobytes()
    h = json.dumps(head, separators=(',', ':')).encode()
    h += b' ' * (-(len(h) + 4) % 4)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<I', len(h)) + h + data)
    return os.path.getsize(path)


def top4(W):
    """Веса костей → четыре самых сильных, сумма ровно 255."""
    idx = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, idx, 1)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    q = np.floor(w * 255 + 0.5).astype(int)
    q[:, 0] += 255 - q.sum(1)
    if idx.shape[1] < 4:
        p = 4 - idx.shape[1]
        idx = np.pad(idx, ((0, 0), (0, p)))
        q = np.pad(q, ((0, 0), (0, p)))
    return idx, q


def arg(name, default=None):
    for a in sys.argv[1:]:
        if a.startswith(f'--{name}='):
            return a.split('=', 1)[1]
        if a == f'--{name}':
            return True
    return default
