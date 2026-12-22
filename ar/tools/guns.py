"""Оружие и снаряжение: каждая деталь — набор тел (SDF) с материалом. Запуск: python guns.py rifle --out=../models/w

Оси: +X вправо, +Y вверх, −Z — ствол. Точки хвата, магазина и прицела совпадают с js/models.js.
"""
import sys
import time

import numpy as np

from sculpt import *

METAL, STEEL, POLY, RUBBER, ACCENT, LENS, BRASS, TAN, BLADE, OLIVE, WHITE, BLACK = range(12)

_text = {}


def text(u, v, s, h):
    """Надпись s высотой h: 1 — внутри букв. u — вправо, v — вверх, начало в центре надписи."""
    from PIL import Image, ImageDraw, ImageFont
    if s not in _text:
        ft = ImageFont.load_default(120)
        x0, y0, x1, y1 = ft.getbbox(s)
        im = Image.new('L', (x1 - x0 + 16, y1 - y0 + 16))
        ImageDraw.Draw(im).text((8 - x0, 8 - y0), s, fill=255, font=ft)
        _text[s] = np.asarray(im, F) / 255
    im = _text[s]
    k = im.shape[0] / h
    x, y = (u * k + im.shape[1] / 2).astype(int), (im.shape[0] / 2 - v * k).astype(int)
    ok = (x >= 0) & (y >= 0) & (x < im.shape[1]) & (y < im.shape[0])
    out = np.zeros(len(u), F)
    out[ok] = im[y[ok], x[ok]]
    return out


class Model:
    ao_steps, ao_gain = (0.0015, 0.004, 0.01, 0.025, 0.05), 1.2
    cav_steps = (0.0009, 0.0022)
    h, tris, size = 0.0014, 5000, 1024
    eps = 0.00025

    def parts(self):
        """Имя узла → (низ, верх коробки, функция P → [(расстояние, материал)], доля треугольников, плотность текстуры).

        «body/optic» и «body» в игре — одна деталь, делятся только здесь.
        """
        raise NotImplementedError

    def relief(self, P, mat, part):
        return np.zeros(len(P), F)

    def paint(self, c, col, rough, metal):
        pass

    def names(self):
        return list(self.parts())

    def field(self, name):
        lo, hi, fn = self.parts()[name][:3]

        def f(P):
            g = fn(P)
            D = np.stack([d for d, _ in g])
            i = D.argmin(0)
            return D[i, np.arange(len(P))], np.array([m for _, m in g], np.int8)[i]
        return lo, hi, f

    def part(self, pid):
        name = self.names()[pid]
        _, _, f = self.field(name)

        def s(P):
            d, m = f(P)
            n = np.flatnonzero(np.abs(d) < 0.006)
            d[n] -= self.base_relief(P[n], m[n]) + self.relief(P[n], m[n], name)
            return d, m
        return s

    def coarse(self, P):
        d = None
        for n in self.names():
            lo, hi, f = self.field(n)
            e = boxed(P, lo, hi, lambda q: f(q)[0], 0.03)
            d = e if d is None else np.minimum(d, e)
        return d

    def base_relief(self, P, mat):
        o = np.zeros(len(P), F)
        i = np.isin(mat, (POLY, TAN))
        o[i] = 0.00007 * noise(P[i], 1500, 3) + 0.00005 * noise(P[i], 800, 4)
        i = np.isin(mat, (METAL, STEEL, BLACK))
        o[i] = 0.000025 * noise(P[i], (900, 900, 160), 5) - 0.00012 * sstep(0.955, 0.99, ridged(P[i] * V(1, 1, 0.5), 60, 2, 6))
        i = mat == RUBBER
        o[i] = 0.0002 * np.sin(P[i][:, 1] * 2400)
        return o

    def shade(self, c):
        P, mat, ao, cav = c['P'], c['mat'], c['ao'], c['cav']
        n = len(P)
        f1, f2 = chunked(lambda q: fbm(q, 26, 4, 71), P), chunked(lambda q: fbm(q, 190, 3, 72), P)
        base = {METAL: 0x3b3e43, STEEL: 0x686b6f, POLY: 0x45473f, RUBBER: 0x222221, ACCENT: 0xd98a12, LENS: 0x0b1c26, BRASS: 0xb98a3a,
                TAN: 0x94805c, BLADE: 0x34373a, OLIVE: 0x4a5138, WHITE: 0xb9b7ab, BLACK: 0x151517}
        wear = {METAL: 0x8f9092, STEEL: 0xa9abac, POLY: 0x6b6c61, RUBBER: 0x2c2c2b, ACCENT: 0x5a5a58, LENS: 0x0b1c26, BRASS: 0xe0b866,
                TAN: 0xb9a57f, BLADE: 0xc3c6c8, OLIVE: 0x8d8d86, WHITE: 0x77766f, BLACK: 0x2a2a2b}
        rg = {METAL: (0.5, 0.3), STEEL: (0.36, 0.24), POLY: (0.66, 0.5), RUBBER: (0.92, 0.85), ACCENT: (0.5, 0.35), LENS: (0.05, 0.05), BRASS: (0.3, 0.2),
              TAN: (0.7, 0.55), BLADE: (0.48, 0.2), OLIVE: (0.62, 0.35), WHITE: (0.7, 0.5), BLACK: (0.7, 0.5)}
        mt = {METAL: (0.55, 1), STEEL: (0.95, 1), POLY: (0, 0), RUBBER: (0, 0), ACCENT: (0.1, 0.9), LENS: (1, 1), BRASS: (1, 1), TAN: (0, 0), BLADE: (0.7, 1), OLIVE: (0.15, 1), WHITE: (0, 0.6), BLACK: (0.2, 0.2)}
        am = {POLY: 0.45, TAN: 0.55, RUBBER: 0.3, LENS: 0, BLACK: 0.3}
        col, rough, metal = np.zeros((n, 3), F), np.zeros(n, F), np.zeros(n, F)
        # потёртости: выпуклые рёбра, рвано по шуму; длинные царапины
        edge = sstep(0.10, 0.36, cav + 0.16 * f2 + 0.07 * f1)
        scr = sstep(0.965, 0.992, chunked(lambda q: ridged(q * V(1, 1, 0.45), 48, 2, 73), P)) * sstep(-0.1, 0.3, f1)
        for m in np.unique(mat):
            i = mat == m
            w = np.clip(edge[i] + 0.35 * scr[i], 0, 1) * am.get(int(m), 0.9)
            k = srgb(base[m]) * (1 + 0.16 * f1[i] + 0.1 * f2[i])[:, None]
            col[i] = mix(k, srgb(wear[m]) * (1 + 0.12 * f2[i])[:, None], w[:, None])
            r0, r1 = rg[m]
            rough[i] = mix(r0 + (0.1 * f1[i] + 0.06 * f2[i]) * (r0 > 0.1), r1, w)
            metal[i] = mix(mt[m][0], mt[m][1], w)
        self.paint(c, col, rough, metal)
        # пыль и нагар в углублениях
        dust = sstep(0.55, 0.15, ao) * 0.5 * (mat != LENS)
        col = mix(col, srgb(0x2e2a24), dust[:, None])
        metal *= 1 - 0.7 * dust
        rough = mix(rough, 0.85, dust)
        col = col * mix(0.45, 1.0, ao)[:, None]
        c['metal'] = np.clip(metal, 0, 1)
        return col, rough, metal

    def build(self, out, size=None):
        t0 = time.time()
        size = size or self.size
        ps, names, full = [], self.names(), 0
        parts = self.parts()
        share = sum(p[3] for p in parts.values())
        for nme in names:
            lo, hi, f = self.field(nme)
            pad = self.h * 5
            v, t, k = mesh_sharp(lambda q: f(q)[0], np.array(lo) - pad, np.array(hi) + pad, self.h, int(self.tris * parts[nme][3] / share))
            full += k
            # то, что утоплено в соседние узлы, не видно никогда
            hid = np.zeros(len(v), bool)
            for o in names:
                if o != nme and o.split('/')[0] == nme.split('/')[0]:
                    l2, h2, f2 = self.field(o)
                    hid |= chunked(lambda q: boxed(q, l2, h2, lambda r: f2(r)[0], 0.003), v) < -0.0004
            t = t[~hid[t].all(1)]
            used, inv = np.unique(t, return_inverse=True)
            ps.append((v[used], inv.reshape(-1, 3).astype(np.int32), parts[nme][4]))
        print(f'{out}: {full} → {sum(len(p[1]) for p in ps)} треугольников, {time.time() - t0:.1f} с', flush=True)
        v, t, uv, pid, util = unwrap(ps, size, 3, hard=True)
        n = chart_normals(v, t)
        print(f'{out}: развёртка {len(v)} вершин, заполнение {util:.2f}, {time.time() - t0:.1f} с', flush=True)
        tex = bake(self, v, t, n, uv, size, self.eps, 0.0015, lambda s: print(out, s, flush=True), tri_part=pid[t[:, 0]])
        rng, order = {}, []
        at = 0
        for i, nme in enumerate(names):
            tt = t[pid[t[:, 0]] == i]
            rng.setdefault(nme.split('/')[0], [at * 3, 0])[1] += len(tt) * 3
            at += len(tt)
            order.append(tt)
        b = write_bin(f'{out}.bin', v, np.concatenate(order), n, uv, rng)
        a = save_webp(f'{out}-a.webp', tex['albedo'], 84)
        nn = save_webp(f'{out}-n.webp', tex['normal'], 86)
        o = save_webp(f'{out}-o.webp', tex['orm'], 82, size // 2)
        print(f'{out}: сетка {b // 1024} КБ, цвет {a // 1024}, нормали {nn // 1024}, ORM {o // 1024} КБ; всего {time.time() - t0:.0f} с', flush=True)


# ---------- общие узлы ----------
def frame(P, o, rx=0.0):
    return (P - V(*o)) @ rot(rx)


def rail(P, y, z0, z1, pitch=0.0118):
    """Планка с поперечными пазами: y — низ планки."""
    zc, h = (z0 + z1) / 2, abs(z1 - z0) / 2
    d = prism(P, 2, [(-0.0105, y - 0.001), (0.0105, y - 0.001), (0.0105, y + 0.003), (0.0138, y + 0.0058), (0.011, y + 0.0095), (-0.011, y + 0.0095), (-0.0138, y + 0.0058), (-0.0105, y + 0.003)], zc, h, 0.0004)
    z = P[:, 2] - max(z0, z1)
    k = np.abs((z / pitch - np.floor(z / pitch)) - 0.5) * pitch
    cut = np.maximum(k - 0.0026, y + 0.0052 - P[:, 1])
    return np.maximum(d, -cut)


def slots(P, x_abs, y, zs, hy, hz, depth=0.0032):
    """Пазы на боковых гранях."""
    d = np.full(len(P), 9, F)
    q = np.stack([np.abs(P[:, 0]) - x_abs, P[:, 1] - y, P[:, 2]], 1)
    for z in zs:
        d = np.minimum(d, rbox(q, (0, 0, z), (depth, hy, hz), min(hy, 0.0032) * 0.98))
    return d


def pistol_grip(P, o, rx, L=0.098, w=0.0162, d=0.0235):
    """Рукоять с выемками под пальцы."""
    q = frame(P, o, rx)
    bump = 0.0016 * np.cos((q[:, 1] + 0.004) * 2 * np.pi / 0.0235) * sstep(0, -0.018, q[:, 2])
    e = np.stack([q[:, 0] / w, q[:, 2] / d], 1)
    r = np.sqrt(np.abs(e[:, 0]) ** 2.6 + np.abs(e[:, 1]) ** 2.6 + 1e-9) ** (2 / 2.6)
    side = (r - 1) * w * 0.92 + bump * 0.6
    body = smax(side, np.abs(q[:, 1]) - L / 2, 0.004)
    cap = smax((r - 1.06) * w * 0.92, np.abs(q[:, 1] + L / 2) - 0.0035, 0.002)
    return np.minimum(body, cap), q


def stipple(q, amp=0.00032):
    w, _ = worley(q, 480, 9)
    return amp * sstep(0.45, 0.15, w)


# ---------- автомат ----------
class Rifle(Model):
    tris, h = 7600, 0.0014

    def receiver(self, P):
        g = []
        m = np.stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]], 1)
        # верхняя часть ствольной коробки
        up = prism(P, 0, [(0.106, 0.021), (0.106, 0.064), (0.094, 0.0745), (-0.168, 0.0745), (-0.171, 0.07), (-0.171, 0.018), (-0.12, 0.014), (0.05, 0.014)], 0, 0.0235, 0.0016, 0.004)
        port = rbox(P, (0.0245, 0.0475, -0.032), (0.0062, 0.0105, 0.0345), 0.0015)
        up = np.maximum(up, -port)
        up = np.minimum(up, prism(P, 0, [(0.012, 0.036), (0.03, 0.036), (0.016, 0.06), (0.012, 0.06)], 0.0245, 0.0052, 0.0012))      # отражатель
        up = np.minimum(up, cyl((P - V(0.022, 0.05, 0.062)) @ rot(0, 0.45), (0, 0, 0), 2, 0.018, 0.0072, None, 0.001))
        g.append((up, METAL))
        g.append((rbox(P, (0.0165, 0.0475, -0.032), (0.0042, 0.0095, 0.0335), 0.002), STEEL))
        g.append((cyl((P - V(0.022, 0.05, 0.078)) @ rot(0, 0.45), (0, 0, 0.002), 2, 0.005, 0.0058, None, 0.001), STEEL))
        # нижняя часть, шахта магазина
        lo = prism(P, 0, [(0.098, 0.018), (-0.118, 0.018), (-0.118, -0.05), (-0.11, -0.06), (-0.036, -0.06), (-0.031, -0.034), (-0.02, -0.0245), (0.036, -0.0235), (0.082, -0.03), (0.1, -0.006)], 0, 0.0192, 0.0014, 0.003)
        lo = np.minimum(lo, prism(P, 0, [(-0.032, -0.046), (-0.121, -0.046), (-0.121, -0.062), (-0.032, -0.062)], 0, 0.0218, 0.0016, 0.002))
        lo = np.maximum(lo, -slots(P, 0.0215, -0.018, (-0.052, -0.074, -0.096), 0.011, 0.0038, 0.0026))
        g.append((lo, METAL))
        for y, z in ((0.004, 0.083), (0.004, -0.106), (-0.008, 0.032), (-0.008, 0.004)):
            g.append((cyl(P, (0, y, z), 0, 0.0208, 0.0036, None, 0.0006), STEEL))
        # предохранитель с двух сторон, кнопка магазина, задержка затвора
        a = (m - V(0.0205, -0.004, 0.056)) @ rot(0.5)
        g.append((np.minimum(cyl(m, (0.0205, -0.004, 0.056), 0, 0.0035, 0.0062, None, 0.0008), rbox(a, (0.0022, 0.0005, -0.011), (0.0022, 0.0034, 0.0125), 0.0012)), STEEL))
        g.append((rbox(P, (0.0205, -0.012, -0.024), (0.0036, 0.0055, 0.0068), 0.0015), STEEL))
        g.append((rbox(P, (-0.0205, 0.004, -0.03), (0.003, 0.0125, 0.0042), 0.0012), STEEL))
        # рукоять, скоба, спуск
        gp, _ = pistol_grip(P, (0, -0.069, 0.0565), -0.38)
        g.append((gp, POLY))
        tg = prism(P, 0, [(0.042, -0.02), (0.046, -0.05), (-0.03, -0.053), (-0.034, -0.02)], 0, 0.0065, 0.001)
        tg = np.maximum(tg, -prism(P, 0, [(0.034, -0.012), (0.037, -0.0455), (-0.0255, -0.0485), (-0.029, -0.012)], 0, 0.02, 0.004))
        g.append((tg, METAL))
        tr = np.maximum(np.abs(torus(P, (0, -0.031, -0.0125), 0, 0.0155, 0.0001)) - 0.0022, np.maximum(np.abs(P[:, 0]) - 0.0032, 0.0002 - (P[:, 2] - 0.0005)))
        tr = np.maximum(tr, P[:, 1] + 0.02)
        g.append((np.maximum(tr, -0.0435 - P[:, 1]), STEEL))
        g.append((rbox(P, (0, 0.0675, 0.108), (0.0215, 0.0045, 0.0085), 0.0018), METAL))                                 # рукоятка взведения
        g.append((rbox(P, (-0.0195, 0.0675, 0.106), (0.0065, 0.0052, 0.0125), 0.002), STEEL))
        return g

    def front(self, P):
        g = []
        m = np.stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]], 1)
        # цевьё: восьмигранник с пазами
        H = [(-0.0205, 0.0725), (0.0205, 0.0725), (0.0305, 0.0595), (0.0305, 0.0215), (0.0195, 0.0065), (-0.0195, 0.0065), (-0.0305, 0.0215), (-0.0305, 0.0595)]
        hg = prism(P, 2, H, -0.345, 0.1755, 0.0012, 0.0025)
        zs = [-0.215 - 0.047 * i for i in range(6)]
        hg = np.maximum(hg, -slots(P, 0.0305, 0.0405, zs, 0.0042, 0.0165))
        lowq = np.stack([m[:, 0] - 0.025, m[:, 1] - 0.0138, m[:, 2]], 1) @ rot(0, 0, -0.633)
        for z in zs:
            hg = np.maximum(hg, -rbox(lowq, (0, 0, z), (0.003, 0.0034, 0.0165), 0.003))
        upq = np.stack([m[:, 0] - 0.0256, m[:, 1] - 0.066, m[:, 2]], 1) @ rot(0, 0, 0.656)
        for z in zs:
            hg = np.maximum(hg, -rbox(upq, (0, 0, z - 0.02), (0.0026, 0.003, 0.012), 0.0025))
        hg = np.maximum(hg, -cyl(P, (0, 0.04, -0.53), 2, 0.03, 0.0215, None, 0))
        g.append((hg, POLY))
        g.append((np.maximum(prism(P, 2, [(x * 1.045, 0.0395 + (y - 0.0395) * 1.05) for x, y in H], -0.5115, 0.0048, 0.001), -cyl(P, (0, 0.04, -0.51), 2, 0.03, 0.0215, None, 0)), ACCENT))
        # ствол, газовый блок, дульный тормоз
        br = np.minimum(cyl(P, (0, 0.04, -0.6), 2, 0.07, 0.0092, None, 0.0005), cyl(P, (0, 0.04, -0.545), 2, 0.016, 0.0145, None, 0.0012))
        g.append((br, STEEL))
        mz = cyl(P, (0, 0.04, -0.692), 2, 0.041, 0.0158, None, 0.0012)
        mz = np.maximum(mz, -cyl(P, (0, 0.04, -0.72), 2, 0.05, 0.0056, None, 0))
        for z in (-0.6775, -0.695, -0.7125):
            mz = np.maximum(mz, -rbox(P, (0, 0.043, z), (0.03, 0.0058, 0.0042), 0.0015))
        g.append((mz, METAL))
        # передняя рукоять
        f = frame(P, (0, -0.045, -0.3555), -0.12)
        fg = cyl(f, (0, 0, 0), 1, 0.043, 0.0178, 0.0158, 0.002) + 0.0007 * np.cos(f[:, 1] * 2 * np.pi / 0.0115) * sstep(0.036, 0.03, np.abs(f[:, 1]))
        g.append((fg, POLY))
        g.append((rbox(P, (0, 0.0015, -0.36), (0.0155, 0.0065, 0.027), 0.002), METAL))
        g.append((cyl(f, (0, -0.0445, 0), 1, 0.0032, 0.0188, None, 0.001), ACCENT))
        return g

    def stock(self, P):
        g = []
        # трубка и приклад
        g.append((cyl(P, (0, 0.035, 0.16), 2, 0.075, 0.0148, None, 0.001), METAL))
        g.append((cyl(P, (0, 0.035, 0.111), 2, 0.0045, 0.019, None, 0.001), STEEL))
        st = prism(P, 0, [(0.186, 0.055), (0.21, 0.0625), (0.335, 0.0625), (0.343, 0.058), (0.343, -0.062), (0.334, -0.068), (0.318, -0.066), (0.262, -0.02), (0.205, 0.004), (0.186, 0.014)], 0, 0.0205, 0.0045, 0.004)
        st = np.maximum(st, -prism(P, 0, [(0.268, 0.004), (0.324, 0.004), (0.324, -0.046)], 0, 0.03, 0.004))
        st = np.maximum(st, -slots(P, 0.0205, 0.036, (0.225, 0.262, 0.3), 0.0036, 0.0125, 0.002))
        g.append((st, POLY))
        g.append((rbox(P, (0, -0.003, 0.3465), (0.0208, 0.0655, 0.0072), 0.004), RUBBER))
        return g

    def rails(self, P):
        g = []
        g.append((rail(P, 0.0738, 0.1, -0.518), METAL))
        # складные прицельные приспособления
        g.append((np.minimum(rbox(P, (0, 0.0885, -0.497), (0.0125, 0.0052, 0.014), 0.0015), rbox(P, (0, 0.0885, 0.082), (0.0125, 0.0052, 0.012), 0.0015)), METAL))
        return g

    def optic(self, P):
        g = []
        # коллиматор
        S = (0, 0.13, -0.06)
        t = cyl(P, S, 2, 0.031, 0.0262, None, 0.0012)
        t = np.minimum(t, np.minimum(cyl(P, (0, 0.13, -0.0885), 2, 0.0035, 0.0282, None, 0.0012), cyl(P, (0, 0.13, -0.0315), 2, 0.0035, 0.0282, None, 0.0012)))
        t = np.minimum(t, prism(P, 2, [(-0.0115, 0.082), (0.0115, 0.082), (0.0095, 0.112), (-0.0095, 0.112)], -0.06, 0.0225, 0.0015))
        t = np.minimum(t, rbox(P, (0, 0.0885, -0.06), (0.0178, 0.0062, 0.0245), 0.0018))
        t = np.minimum(t, cyl(P, (0, 0.157, -0.06), 1, 0.006, 0.0088, None, 0.001))
        t = np.maximum(t, -cyl(P, S, 2, 0.05, 0.0208, None, 0))
        g.append((t, METAL))
        g.append((np.minimum(cyl(P, (0.0305, 0.13, -0.06), 0, 0.0062, 0.0098, None, 0.0012), cyl(P, (0.0195, 0.0885, -0.06), 0, 0.005, 0.0068, None, 0.001)), STEEL))
        return g

    def mag(self, P):
        # изогнутый магазин: рисунок вдоль дуги
        q = P - V(0, -0.06, -0.075)
        pts = [(0.0335, 0.03), (0.0325, -0.02), (0.0345, -0.06), (0.043, -0.1), (0.054, -0.133), (-0.0065, -0.154), (-0.0185, -0.12), (-0.0275, -0.08), (-0.0325, -0.03), (-0.0335, 0.03)]
        d = prism(q, 0, pts, 0, 0.0128, 0.002, 0.0022)
        for k in range(4):          # продольные рёбра
            d = np.maximum(d, -slots(q, 0.0128, -0.028 - 0.0 * k, (-0.018 + 0.012 * k,), 0.026, 0.0021, 0.0011))
        b = prism(q, 0, [(0.0562, -0.131), (0.0595, -0.1425), (-0.0045, -0.1665), (-0.0098, -0.155)], 0, 0.0158, 0.0018, 0.002)
        r = np.minimum(capsule(q, (0.0, 0.0335, 0.024), (0.0, 0.0335, -0.012), 0.0052), capsule(q, (0, 0.0335, -0.012), (0, 0.0335, -0.026), 0.0046, 0.0012))
        return [(d, POLY), (b, ACCENT), (r, BRASS)]

    def parts(self):
        return {
            'body': ((-0.027, -0.13, -0.175), (0.034, 0.08, 0.125), self.receiver, 2.6, 1.15),
            'body/front': ((-0.034, -0.1, -0.735), (0.034, 0.08, -0.165), self.front, 3.0, 0.85),
            'body/stock': ((-0.022, -0.075, 0.08), (0.022, 0.066, 0.355), self.stock, 1.0, 0.7),
            'body/rail': ((-0.015, 0.07, -0.52), (0.015, 0.096, 0.102), self.rails, 2.4, 0.95),
            'body/optic': ((-0.03, 0.08, -0.095), (0.04, 0.166, -0.025), self.optic, 1.9, 1.5),
            'mag': ((-0.018, -0.23, -0.112), (0.018, -0.018, -0.012), self.mag, 0.9, 0.85),
        }

    def relief(self, P, mat, part):
        o = np.zeros(len(P), F)
        if part != 'mag':
            f = frame(P, (0, -0.069, 0.0565), -0.38)
            i = (mat == POLY) & (np.abs(f[:, 1]) < 0.04) & (np.abs(f[:, 2]) < 0.03) & (np.abs(P[:, 0]) < 0.02)
            o[i] += stipple(P[i])
            for s in (1, -1):
                i = (P[:, 0] * s > 0.018) & (mat == METAL) & (P[:, 2] > -0.12) & (P[:, 2] < 0.1) & (P[:, 1] < 0.02)
                o[i] -= 0.0004 * text(P[i][:, 2] * -s + 0.012 * s, P[i][:, 1] - 0.006, 'VX-9', 0.009)
            r = np.sqrt((P[:, 1] - 0.13) ** 2 + (P[:, 2] + 0.06) ** 2)
            i = (mat == STEEL) & (P[:, 0] > 0.026) & (P[:, 1] > 0.115)
            o[i] += 0.0004 * np.cos(np.arctan2(P[i][:, 1] - 0.13, P[i][:, 2] + 0.06) * 26) * (r[i] > 0.0075)
            i = (mat == METAL) & (P[:, 1] > 0.151)
            o[i] += 0.0004 * np.cos(np.arctan2(P[i][:, 0], P[i][:, 2] + 0.06) * 24)
        else:
            q = P - V(0, -0.06, -0.075)
            i = (mat == POLY) & (q[:, 1] < -0.06) & (np.abs(q[:, 0]) > 0.011)
            o[i] += 0.0004 * sstep(0.2, 0.7, np.sin((q[i][:, 1] + 0.35 * q[i][:, 2]) * 2 * np.pi / 0.0075))
        return o

    def paint(self, c, col, rough, metal):
        P, mat = c['P'], c['mat']
        for s in (1, -1):
            i = np.flatnonzero((P[:, 0] * s > 0.018) & (mat == METAL) & (P[:, 2] > -0.12) & (P[:, 2] < 0.1) & (P[:, 1] < 0.02))
            k = text(P[i][:, 2] * -s + 0.012 * s, P[i][:, 1] - 0.006, 'VX-9', 0.009)
            col[i] = mix(col[i], srgb(0xb5b3a8), 0.8 * k[:, None])
        # метки предохранителя
        i = np.flatnonzero((np.abs(np.abs(P[:, 0]) - 0.0195) < 0.002) & (np.hypot(P[:, 1] - 0.012, P[:, 2] - 0.049) < 0.0016))
        col[i] = srgb(0xd23a28)


# ---------- снайперская винтовка ----------
class Sniper(Model):
    tris, h = 7200, 0.0015

    def receiver(self, P):
        g = []
        rc = cyl(P, (0, 0.047, -0.03), 2, 0.142, 0.0232, None, 0.0016)
        rc = np.minimum(rc, prism(P, 2, [(-0.0215, 0.02), (0.0215, 0.02), (0.0215, 0.06), (0.0125, 0.0725), (-0.0125, 0.0725), (-0.0215, 0.06)], -0.03, 0.142, 0.0012, 0.002))
        rc = np.maximum(rc, -rbox(P, (0.0235, 0.052, -0.02), (0.008, 0.0115, 0.043), 0.002))          # окно выброса
        rc = np.maximum(rc, -rbox(P, (0.0235, 0.05, 0.075), (0.012, 0.0062, 0.042), 0.002))           # прорезь рукояти затвора
        g.append((rc, METAL))
        g.append((cyl(P, (0, 0.05, 0.02), 2, 0.1, 0.0128, None, 0.001), STEEL))
        g.append((cyl(P, (0, 0.05, 0.128), 2, 0.012, 0.0142, 0.0118, 0.002), STEEL))
        # шасси
        ch = prism(P, 0, [(0.142, 0.03), (-0.3, 0.03), (-0.3, -0.002), (-0.13, -0.012), (-0.116, -0.036), (-0.006, -0.036), (0.004, -0.02), (0.05, -0.016), (0.1, -0.02), (0.142, -0.004)], 0, 0.0262, 0.0022, 0.004)
        ch = np.maximum(ch, -slots(P, 0.0262, 0.012, (-0.155, -0.2, -0.245), 0.0062, 0.0135, 0.003))
        ch = np.maximum(ch, -prism(P, 0, [(-0.112, -0.05), (-0.01, -0.05), (-0.01, -0.028), (-0.112, -0.028)], 0, 0.0215, 0.001))
        g.append((ch, TAN))
        for z in (-0.128, 0.02, 0.118):
            sc = np.maximum(cyl(P, (0, 0.008, z), 0, 0.0272, 0.0046, None, 0.0006), -(np.abs(P[:, 0]) - 0.0258 + 9 * (np.maximum(np.abs(P[:, 1] - 0.008), np.abs(P[:, 2] - z)) > 0.0022)))
            g.append((sc, STEEL))
        q = P - V(0, -0.0, 0.0)
        gp, _ = pistol_grip(q, (0, -0.066, 0.072), -0.38)
        g.append((gp, POLY))
        tg = prism(P, 0, [(0.056, -0.012), (0.058, -0.0435), (-0.016, -0.045), (-0.022, -0.02), (-0.018, -0.012)], 0, 0.0065, 0.001)
        tg = np.maximum(tg, -prism(P, 0, [(0.05, -0.004), (0.05, -0.0382), (-0.011, -0.0395), (-0.0165, -0.02), (-0.0165, -0.004)], 0, 0.02, 0.004))
        g.append((tg, METAL))
        tr = np.maximum(np.abs(torus(P, (0, -0.023, -0.0025), 0, 0.0155, 0.0001)) - 0.0022, np.maximum(np.abs(P[:, 0]) - 0.0032, -(P[:, 2] - 0.0105)))
        tr = np.maximum(np.maximum(tr, P[:, 1] + 0.014), -0.0355 - P[:, 1])
        g.append((tr, STEEL))
        return g

    def front(self, P):
        g, m = [], np.stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]], 1)
        H = [(-0.018, 0.0715), (0.018, 0.0715), (0.0305, 0.056), (0.0305, 0.018), (0.02, 0.005), (-0.02, 0.005), (-0.0305, 0.018), (-0.0305, 0.056)]
        hg = prism(P, 2, H, -0.44, 0.152, 0.0014, 0.003)
        zs = [-0.325 - 0.052 * i for i in range(5)]
        hg = np.maximum(hg, -slots(P, 0.0305, 0.037, zs, 0.0056, 0.0185))
        up = np.stack([m[:, 0] - 0.0243, m[:, 1] - 0.0638, m[:, 2]], 1) @ rot(0, 0, 0.893)
        for z in zs:
            hg = np.maximum(hg, -rbox(up, (0, 0, z), (0.003, 0.0045, 0.0185), 0.003))
        hg = np.maximum(hg, -cyl(P, (0, 0.045, -0.6), 2, 0.03, 0.021, None, 0))
        g.append((hg, TAN))
        # ствол с долами
        a = np.arctan2(P[:, 1] - 0.045, P[:, 0])
        r = np.sqrt(P[:, 0] ** 2 + (P[:, 1] - 0.045) ** 2)
        b = cyl(P, (0, 0.045, -0.745), 2, 0.205, 0.0118, 0.0142, 0.0005)
        fl = np.maximum(0.0125 - r + 0.0022 * (1 - np.cos(a * 6)) * 0, np.abs(P[:, 2] + 0.76) - 0.13)
        b = b + 0.0017 * sstep(0.35, 0.9, np.cos(a * 6)) * sstep(0.135, 0.12, np.abs(P[:, 2] + 0.76)) * (r > 0.006)
        g.append((b, STEEL))
        mz = prism(P, 2, [(-0.0125, 0.0305), (0.0125, 0.0305), (0.0185, 0.037), (0.0185, 0.053), (0.0125, 0.0595), (-0.0125, 0.0595), (-0.0185, 0.053), (-0.0185, 0.037)], -0.99, 0.043, 0.001, 0.003)
        mz = np.maximum(mz, -cyl(P, (0, 0.045, -1.02), 2, 0.06, 0.0065, None, 0))
        for z in (-0.9685, -0.9875, -1.0065):
            mz = np.maximum(mz, -rbox((P - V(0, 0.047, z)) @ rot(0, 0, 0), (0, 0, 0), (0.03, 0.0085, 0.0055), 0.0015))
        g.append((mz, METAL))
        f = frame(P, (0, -0.044, -0.4155), -0.12)
        fg = cyl(f, (0, 0, 0), 1, 0.043, 0.0178, 0.0158, 0.002) + 0.0007 * np.cos(f[:, 1] * 2 * np.pi / 0.0115) * sstep(0.036, 0.03, np.abs(f[:, 1]))
        g += [(fg, POLY), (rbox(P, (0, 0.0015, -0.42), (0.0155, 0.0065, 0.027), 0.002), METAL), (cyl(f, (0, -0.0445, 0), 1, 0.0032, 0.0188, None, 0.001), ACCENT)]
        return g

    def stock(self, P):
        g = []
        st = prism(P, 0, [(0.13, 0.042), (0.2, 0.052), (0.385, 0.052), (0.392, 0.046), (0.392, -0.064), (0.383, -0.07), (0.33, -0.068), (0.3, -0.046), (0.2, -0.026), (0.14, -0.012)], 0, 0.0222, 0.0045, 0.005)
        st = np.maximum(st, -prism(P, 0, [(0.215, 0.018), (0.345, 0.018), (0.345, -0.042), (0.318, -0.028), (0.215, -0.008)], 0, 0.03, 0.007))
        g.append((st, TAN))
        g.append((rbox(P, (0, 0.0615, 0.26), (0.0195, 0.0125, 0.066), 0.0075), POLY))
        for z in (0.225, 0.295):
            g.append((cyl(P, (0, 0.045, z), 1, 0.02, 0.0052, None, 0.0005), STEEL))
        g.append((rbox(P, (0, -0.008, 0.4), (0.0222, 0.066, 0.0098), 0.005), RUBBER))
        g.append((cyl(P, (0.0235, 0.034, 0.26), 0, 0.005, 0.0085, None, 0.001), STEEL))
        return g

    def optic(self, P):
        y = 0.128
        t = cyl(P, (0, y, -0.04), 2, 0.115, 0.0178, None, 0.0005)
        t = np.minimum(t, cyl(P, (0, y, -0.155), 2, 0.022, 0.0345, 0.0178, 0.001))
        t = np.minimum(t, cyl(P, (0, y, -0.195), 2, 0.0225, 0.0345, None, 0.0014))
        t = np.minimum(t, cyl(P, (0, y, 0.0815), 2, 0.012, 0.0178, 0.0272, 0.001))
        t = np.minimum(t, cyl(P, (0, y, 0.116), 2, 0.0245, 0.0272, None, 0.0014))
        t = np.maximum(t, -cyl(P, (0, y, -0.216), 2, 0.012, 0.0295, None, 0))
        t = np.maximum(t, -cyl(P, (0, y, 0.142), 2, 0.0065, 0.0235, None, 0))
        t = np.minimum(t, rbox(P, (0, y, -0.035), (0.0215, 0.0215, 0.0235), 0.006))
        g = [(t, METAL), (cyl(P, (0, y, 0.0612), 2, 0.0085, 0.0212, None, 0.001), RUBBER)]
        tu = np.minimum(cyl(P, (0, y + 0.031, -0.035), 1, 0.0105, 0.0142, None, 0.0012), cyl(P, (0.0312, y, -0.035), 0, 0.0095, 0.0135, None, 0.0012))
        g.append((tu, METAL))
        g.append((cyl(P, (0, y + 0.0425, -0.035), 1, 0.0014, 0.0085, None, 0.0004), ACCENT))
        rg = np.full(len(P), 9, F)
        for z in (-0.105, 0.03):
            rg = np.minimum(rg, cyl(P, (0, y, z), 2, 0.0098, 0.0222, None, 0.0012))
            rg = np.minimum(rg, prism(P, 2, [(-0.0165, 0.08), (0.0165, 0.08), (0.0125, y), (-0.0125, y)], z, 0.0092, 0.0014))
            rg = np.minimum(rg, rbox(P, (0, y, z), (0.0262, 0.0042, 0.0085), 0.0012))
            for x in (-0.0238, 0.0238):
                rg = np.minimum(rg, cyl(P, (x, y + 0.0045, z), 1, 0.0025, 0.0028, None, 0.0004))
        g.append((np.maximum(rg, 0.0172 - np.sqrt(P[:, 0] ** 2 + (P[:, 1] - y) ** 2)), STEEL))
        g.append((cyl(P, (0, y, -0.2055), 2, 0.0012, 0.0298, None, 0), LENS))
        g.append((cyl(P, (0, y, 0.1365), 2, 0.0012, 0.024, None, 0), LENS))
        return g

    def rails(self, P):
        return [(rail(P, 0.0718, 0.095, -0.17), METAL)]

    def mag(self, P):
        q = P - V(0, -0.04, -0.06)
        d = rbox(q, (0, -0.0205, 0), (0.0188, 0.0335, 0.0455), 0.002)
        d = np.maximum(d, -slots(q, 0.0188, -0.024, (-0.022, 0.0, 0.022), 0.0205, 0.0045, 0.0012))
        b = rbox(q, (0, -0.0565, 0.0008), (0.0212, 0.0052, 0.0482), 0.002)
        r = np.minimum(capsule(q, (0.0, 0.0125, 0.036), (0, 0.0125, -0.012), 0.0062), capsule(q, (0, 0.0125, -0.012), (0, 0.0125, -0.034), 0.0055, 0.0014))
        return [(d, METAL), (b, ACCENT), (r, BRASS)]

    def bolt(self, P):
        """Рукоять затвора: крутится и ходит назад. Координаты — от точки крепления (0.026, 0.05, 0.06)."""
        q = P - V(0.026, 0.05, 0.06)
        s = cyl(q @ rot(0, 0, -0.4), (0.021, 0.0015, 0), 0, 0.023, 0.0052, 0.0044, 0.001)
        k = ellipsoid(q, (0.0465, -0.0175, 0), (0.0125, 0.0125, 0.0125))
        k = np.maximum(k, -(0.0008 - np.abs(sphere(q, (0.0465, -0.0175, 0), 0.0125))) * 0 - 9)
        return [(np.minimum(s, cyl(q, (-0.004, 0, 0), 0, 0.0075, 0.0078, None, 0.001)), STEEL), (k, ACCENT)]

    def parts(self):
        return {
            'body': ((-0.03, -0.13, -0.302), (0.03, 0.074, 0.145), self.receiver, 2.4, 1.05),
            'body/front': ((-0.033, -0.1, -1.035), (0.033, 0.074, -0.285), self.front, 2.6, 0.75),
            'body/stock': ((-0.03, -0.076, 0.128), (0.03, 0.076, 0.412), self.stock, 1.2, 0.75),
            'body/rail': ((-0.015, 0.068, -0.172), (0.015, 0.084, 0.097), self.rails, 1.1, 0.9),
            'body/optic': ((-0.036, 0.078, -0.22), (0.042, 0.174, 0.143), self.optic, 3.0, 1.25),
            'mag': ((-0.022, -0.105, -0.112), (0.022, -0.02, -0.01), self.mag, 0.5, 0.85),
            'bolt': ((0.012, 0.015, 0.045), (0.09, 0.062, 0.075), self.bolt, 0.6, 1.3),
        }

    def relief(self, P, mat, part):
        o = np.zeros(len(P), F)
        if part == 'body':
            i = (mat == POLY)
            o[i] += stipple(P[i])
            i = np.flatnonzero((mat == TAN) & (np.abs(P[:, 0]) > 0.0225))
            for s in (1, -1):
                k = i[P[i][:, 0] * s > 0]
                o[k] -= 0.0004 * text((P[k][:, 2] - 0.068) * -s, P[k][:, 1] - 0.008, 'LR-2', 0.0115)
        elif part == 'body/optic':
            y = 0.128
            i = (mat == RUBBER) | ((mat == METAL) & (P[:, 2] > 0.1) & (P[:, 2] < 0.13))
            o[i] += 0.0005 * sstep(-0.2, 0.4, np.cos(np.arctan2(P[i][:, 1] - y, P[i][:, 0]) * 30))
            i = (mat == METAL) & (P[:, 1] > y + 0.024) & (np.abs(P[:, 2] + 0.035) < 0.016)
            o[i] += 0.0005 * np.cos(np.arctan2(P[i][:, 0], P[i][:, 2] + 0.035) * 28)
            i = (mat == METAL) & (P[:, 0] > 0.0235) & (np.abs(P[:, 2] + 0.035) < 0.016) & (np.abs(P[:, 1] - y) < 0.016)
            o[i] += 0.0005 * np.cos(np.arctan2(P[i][:, 1] - y, P[i][:, 2] + 0.035) * 28)
        return o

    def paint(self, c, col, rough, metal):
        P, mat = c['P'], c['mat']
        for s in (1, -1):
            i = np.flatnonzero((mat == TAN) & (P[:, 0] * s > 0.0225) & (np.abs(P[:, 2] - 0.068) < 0.03) & (P[:, 1] < 0.02))
            k = text((P[i][:, 2] - 0.068) * -s, P[i][:, 1] - 0.008, 'LR-2', 0.0115)
            col[i] = mix(col[i], srgb(0x2b2a26), 0.85 * k[:, None])
        # шкала на барабанчике и кольце
        i = np.flatnonzero((mat == METAL) & (P[:, 1] > 0.146) & (P[:, 1] < 0.1525) & (np.abs(P[:, 2] + 0.035) < 0.016))
        a = np.arctan2(P[i][:, 0], P[i][:, 2] + 0.035)
        col[i] = mix(col[i], srgb(0xc9c7bd), (0.8 * (np.cos(a * 24) > 0.8))[:, None])


# ---------- пистолет ----------
class Pistol(Model):
    tris, h = 4600, 0.0009

    def slide(self, P):
        m = np.stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]], 1)
        d = prism(P, 2, [(-0.0155, 0.032), (0.0155, 0.032), (0.0155, 0.0585), (0.0105, 0.0675), (-0.0105, 0.0675), (-0.0155, 0.0585)], -0.05, 0.1, 0.0008, 0.0016)
        for k in range(6):
            d = np.maximum(d, -rbox((m - V(0.0162, 0.049, 0.037 - k * 0.0062)) @ rot(-0.2), (0, 0, 0), (0.0017, 0.0125, 0.0016), 0.0006))
        for k in range(4):
            d = np.maximum(d, -rbox((m - V(0.0162, 0.049, -0.118 - k * 0.0062)) @ rot(-0.2), (0, 0, 0), (0.0017, 0.0125, 0.0016), 0.0006))
        d = np.maximum(d, -rbox(P, (0.009, 0.0625, -0.03), (0.0115, 0.0105, 0.0215), 0.001))
        d = np.maximum(d, -cyl(P, (0, 0.049, -0.15), 2, 0.01, 0.0082, None, 0))
        d = np.maximum(d, -cyl(P, (0, 0.0362, -0.15), 2, 0.004, 0.0046, None, 0))
        s = np.minimum(rbox(P, (0, 0.0705, -0.14), (0.0021, 0.0042, 0.0052), 0.0008), prism(P, 0, [(0.047, 0.066), (0.047, 0.0752), (0.036, 0.0752), (0.03, 0.066)], 0, 0.0125, 0.0008))
        s = np.maximum(s, -rbox(P, (0, 0.0752, 0.04), (0.0023, 0.0038, 0.02), 0.0003))
        br = np.maximum(cyl(P, (0, 0.049, -0.055), 2, 0.1, 0.0076, None, 0.0006), -cyl(P, (0, 0.049, -0.15), 2, 0.03, 0.0046, None, 0))
        hood = rbox(P, (0.0, 0.0555, -0.03), (0.0118, 0.0098, 0.0208), 0.0015)
        return [(d, METAL), (s, BLACK), (br, STEEL), (hood, STEEL)]

    def frame(self, P):
        f = prism(P, 0, [(0.046, 0.0335), (-0.143, 0.0335), (-0.143, 0.0135), (-0.13, 0.0085), (-0.064, 0.0085), (-0.052, 0.004), (0.006, 0.004), (0.046, 0.012)], 0, 0.0142, 0.0014, 0.002)
        for z in (-0.082, -0.1, -0.118):
            f = np.maximum(f, -rbox(P, (0, 0.006, z), (0.03, 0.0048, 0.0032), 0.0006))
        q = frame(P, (0, -0.042, 0.031), -0.28)
        e = np.sqrt((np.abs(q[:, 0]) / 0.0152) ** 3 + (np.abs(q[:, 2]) / 0.0252) ** 3 + 1e-9) ** (2 / 3)
        bump = 0.0012 * np.cos((q[:, 1] - 0.004) * 2 * np.pi / 0.0225) * sstep(0, -0.02, q[:, 2])
        gp = smax((e - 1) * 0.0145 + bump * 0.6, np.abs(q[:, 1]) - 0.0515, 0.003)
        f = smin(f, gp, 0.006)
        f = smin(f, prism(P, 0, [(0.044, 0.03), (0.066, 0.033), (0.0655, 0.0265), (0.046, 0.006)], 0, 0.0085, 0.003), 0.004)     # «бобровый хвост»
        tg = prism(P, 0, [(-0.0125, 0.008), (-0.0085, -0.0195), (-0.062, -0.0225), (-0.0705, -0.0175), (-0.0715, 0.012)], 0, 0.0052, 0.0014)
        tg = np.maximum(tg, -prism(P, 0, [(-0.0165, 0.02), (-0.013, -0.0135), (-0.0595, -0.0165), (-0.0655, -0.0135), (-0.066, 0.02)], 0, 0.02, 0.005))
        f = np.minimum(f, tg)
        g = [(f, POLY)]
        tr = np.maximum(np.abs(torus(P, (0, -0.0035, -0.0465), 0, 0.0145, 0.0001)) - 0.002, np.maximum(np.abs(P[:, 0]) - 0.0032, -(P[:, 2] + 0.0355)))
        g.append((np.maximum(np.maximum(tr, P[:, 1] - 0.006), -0.0152 - P[:, 1]), STEEL))
        g.append((rbox(P, (-0.0148, 0.022, -0.012), (0.0022, 0.0032, 0.0175), 0.001), STEEL))
        g.append((rbox(P, (-0.0148, 0.0245, -0.052), (0.002, 0.003, 0.0062), 0.0008), STEEL))
        g.append((rbox(P, (-0.0155, -0.0085, 0.006), (0.0024, 0.0042, 0.0042), 0.0012), STEEL))
        for y, z in ((0.0175, 0.033), (0.0185, -0.032)):
            g.append((cyl(P, (0, y, z), 0, 0.0149, 0.0022, None, 0.0004), STEEL))
        return g

    def mag(self, P):
        q = frame(P, (0, -0.042, 0.031), -0.28)
        d = rbox(q, (0, 0.0, 0.001), (0.0108, 0.0505, 0.0175), 0.003)
        b = rbox(q, (0, -0.0555, 0.0005), (0.0158, 0.0052, 0.0268), 0.0028)
        r = np.minimum(capsule(q, (0, 0.052, 0.012), (0, 0.0535, -0.004), 0.0046), capsule(q, (0, 0.0535, -0.004), (0, 0.0545, -0.0115), 0.0042, 0.0022))
        return [(d, STEEL), (b, ACCENT), (r, BRASS)]

    def parts(self):
        return {
            'slide': ((-0.0165, 0.03, -0.157), (0.0165, 0.0765, 0.0505), self.slide, 2.2, 1.2),
            'body': ((-0.0178, -0.1, -0.145), (0.0178, 0.036, 0.075), self.frame, 2.0, 1.0),
            'mag': ((-0.0165, -0.108, 0.0), (0.0165, 0.02, 0.078), self.mag, 0.5, 0.8),
        }

    size = 1024

    def relief(self, P, mat, part):
        o = np.zeros(len(P), F)
        if part == 'body':
            q = frame(P, (0, -0.042, 0.031), -0.28)
            i = (mat == POLY) & (np.abs(q[:, 1]) < 0.043) & (np.abs(q[:, 2]) < 0.022) & (P[:, 1] < -0.002)
            o[i] += stipple(P[i], 0.0003)
        elif part == 'slide':
            i = np.flatnonzero((mat == METAL) & (P[:, 0] < -0.0135) & (np.abs(P[:, 2] + 0.045) < 0.05))
            o[i] -= 0.0003 * text(P[i][:, 2] + 0.045, P[i][:, 1] - 0.046, 'P-17', 0.0085)
        return o

    def paint(self, c, col, rough, metal):
        P, mat, part = c['P'], c['mat'], c['part']
        i = np.flatnonzero((part == 0) & (mat == METAL) & (P[:, 0] < -0.0135) & (np.abs(P[:, 2] + 0.045) < 0.05))
        k = text(P[i][:, 2] + 0.045, P[i][:, 1] - 0.046, 'P-17', 0.0085)
        col[i] = mix(col[i], srgb(0xb5b3a8), 0.75 * k[:, None])
        # светящиеся точки прицела
        for x, y, z in ((-0.0062, 0.0712, 0.047), (0.0062, 0.0712, 0.047), (0, 0.0712, -0.1348)):
            i = (part == 0) & (length(P - V(x, y, z)) < 0.0017)
            col[i], rough[i], metal[i] = srgb(0xffb12e if z > 0 else 0xf4f1e6), 0.4, 0


# ---------- нож и гранаты: общий атлас ----------
class Gear(Model):
    """Всё в одном файле; каждая вещь стоит на своём месте по X, чтобы не затенять соседей."""
    tris, h, size = 4300, 0.0008, 1024
    OFF = dict(knife=0.0, flash=1.0, flashSpoon=1.0, smoke=2.0, smokeSpoon=2.0, pin=3.0)

    def knife(self, P):
        # рукоять вдоль Y, клинок вверх, лезвие к −X
        y = P[:, 1]
        prof = [(-0.0135, 0.062), (0.0105, 0.062), (0.0105, 0.165), (0.0045, 0.196), (-0.0042, 0.217), (-0.0115, 0.197), (-0.0148, 0.17), (-0.0135, 0.12)]
        d2 = poly2(P[:, 0], P[:, 1], prof)
        thick = np.interp(P[:, 0], [-0.015, -0.0055, 0.0045, 0.0105], [0.0001, 0.00195, 0.00205, 0.0017]).astype(F)
        tip = np.minimum(thick, 0.0003 + np.maximum(-d2, 0) * 0.42)
        bl = smax(d2, (np.abs(P[:, 2]) - np.where(y > 0.165, tip, thick)) * 0.95, 0.0003)
        fu = np.maximum(capsule(np.stack([P[:, 0] - 0.0035, y, (np.abs(P[:, 2]) - 0.0024) * 1.6], 1), (0, 0.078, 0), (0, 0.158, 0), 0.0026), -9)
        bl = np.maximum(bl, -fu)
        for k in range(6):                      # серрейтор у основания обуха
            bl = np.maximum(bl, -cyl(P, (0.0118, 0.071 + k * 0.0052, 0), 2, 0.01, 0.0021, None, 0))
        gd = np.minimum(prism(P, 2, [(-0.024, 0.052), (0.021, 0.052), (0.024, 0.0585), (0.018, 0.0635), (-0.018, 0.0635), (-0.0275, 0.0595)], 0, 0.0075, 0.0018), 9)
        e = np.sqrt((P[:, 0] / 1.18) ** 2 + (P[:, 2] / 0.86) ** 2) - 0.0132 - 0.0011 * np.cos(y * 2 * np.pi / 0.0212)
        hd = smax(e, np.abs(y - 0.0) - 0.0535, 0.002)
        pm = prism(P, 2, [(-0.0155, -0.051), (0.0155, -0.051), (0.0135, -0.066), (0.0045, -0.0715), (-0.0045, -0.0715), (-0.0135, -0.066)], 0, 0.0095, 0.0022)
        pm = np.maximum(pm, -cyl(P, (0, -0.0625, 0), 2, 0.03, 0.0034, None, 0))
        return [(bl, BLADE), (gd, METAL), (hd, RUBBER), (pm, ACCENT)]

    def flash(self, P):
        r, a = np.sqrt(P[:, 0] ** 2 + P[:, 2] ** 2), np.arctan2(P[:, 2], P[:, 0])
        inner = cyl(P, (0, 0, 0), 1, 0.0465, 0.0165, None, 0.001)
        tube = np.maximum(cyl(P, (0, 0, 0), 1, 0.046, 0.0225, None, 0.0015), 0.0192 - r)
        for k, y in enumerate((-0.026, -0.004, 0.018)):
            s = np.round((a + k * 0.5) / (np.pi / 3)) * (np.pi / 3) - k * 0.5
            c = np.stack([np.cos(s), np.sin(s)], 1)
            along, side = P[:, 0] * c[:, 0] + P[:, 2] * c[:, 1], -P[:, 0] * c[:, 1] + P[:, 2] * c[:, 0]
            tube = np.maximum(tube, -np.maximum(np.sqrt(side ** 2 + (y - P[:, 1]) ** 2) - 0.0058, 0.012 - along))
        caps = np.full(len(P), 9, F)
        for y in (-0.0455, 0.0455):
            c = cyl(P, (0, y, 0), 1, 0.0052, 0.0248, None, 0.0014) + 0.0009 * (np.cos(a * 6) > 0.92)
            caps = np.minimum(caps, c)
        fz = np.minimum(cyl(P, (0, 0.0555, 0), 1, 0.0065, 0.0125, 0.0112, 0.001), rbox(P, (0, 0.064, 0.001), (0.0068, 0.0062, 0.0098), 0.0015))
        band = cyl(P, (0, 0.0335, 0), 1, 0.0034, 0.0231, None, 0.0004)
        return [(inner, BLACK), (tube, METAL), (caps, METAL), (fz, STEEL), (np.maximum(band, 0.02 - r), ACCENT)]

    def smoke(self, P):
        r = np.sqrt(P[:, 0] ** 2 + P[:, 2] ** 2)
        b = cyl(P, (0, 0, 0), 1, 0.055, 0.0255, None, 0.0022)
        for y in (-0.0475, 0.0475):
            b = np.minimum(b, torus(P, (0, y, 0), 1, 0.0252, 0.0014))
        for k in range(4):
            a = k * np.pi / 2 + 0.6
            b = np.maximum(b, -cyl(P, (np.cos(a) * 0.0145, 0.0555, np.sin(a) * 0.0145), 1, 0.003, 0.0032, None, 0))
        b = np.maximum(b, -cyl(P, (0, -0.056, 0), 1, 0.003, 0.009, None, 0))
        fz = np.minimum(cyl(P, (0, 0.0605, 0), 1, 0.0068, 0.0122, 0.0105, 0.001), rbox(P, (0, 0.0695, 0.001), (0.0068, 0.0062, 0.0098), 0.0015))
        return [(b, OLIVE), (fz, STEEL)]

    def spoon(self, P, top, r):
        """Рычаг: полоса, изогнутая вдоль корпуса."""
        pts = [(-0.007, top + 0.0068), (0.0105, top + 0.0075), (r + 0.0052, top - 0.006), (r + 0.0062, -0.028), (r + 0.0078, -0.028), (r + 0.0068, top - 0.0055), (0.0112, top + 0.0092), (-0.007, top + 0.0084)]
        d = prism(P, 0, pts, 0, 0.0062, 0.0004)
        return [(np.maximum(d, -rbox(P, (0, -0.02, r + 0.008), (0.0018, 0.004, 0.01), 0.0015)), STEEL)]

    def pin(self, P):
        ring = torus(P, (0.0205, 0, 0), 2, 0.0112, 0.0012)
        rod = cyl(P, (0.0, 0, 0), 0, 0.0105, 0.0013, None, 0.0003)
        return [(np.minimum(ring, rod), STEEL)]

    def parts(self):
        def mv(name, fn):
            o = V(self.OFF[name], 0, 0)
            return lambda P: fn(P - o)
        S = dict(
            knife=((-0.029, -0.073, -0.0165), (0.025, 0.219, 0.0165), self.knife, 1.5, 1.0),
            flash=((-0.026, -0.052, -0.026), (0.026, 0.071, 0.026), self.flash, 1.3, 1.0),
            flashSpoon=((-0.0065, -0.029, -0.008), (0.0065, 0.074, 0.033), lambda P: self.spoon(P, 0.0635, 0.0228), 0.3, 0.9),
            smoke=((-0.027, -0.0565, -0.027), (0.027, 0.0765, 0.027), self.smoke, 1.0, 1.0),
            smokeSpoon=((-0.0065, -0.029, -0.008), (0.0065, 0.0795, 0.0355), lambda P: self.spoon(P, 0.069, 0.0258), 0.3, 0.9),
            pin=((-0.011, -0.013, -0.0025), (0.033, 0.013, 0.0025), self.pin, 0.4, 1.3),
        )
        return {k: (tuple(V(*v[0]) + V(self.OFF[k], 0, 0)), tuple(V(*v[1]) + V(self.OFF[k], 0, 0)), mv(k, v[2]), v[3], v[4]) for k, v in S.items()}

    def relief(self, P, mat, part):
        o = np.zeros(len(P), F)
        if part == 'knife':
            i = mat == RUBBER
            o[i] = 0.00022 * np.maximum(np.sin((P[i][:, 1] + P[i][:, 2]) * 3600), np.sin((P[i][:, 1] - P[i][:, 2]) * 3600))
            i = mat == BLADE
            o[i] = 0.00002 * noise(P[i], (2600, 60, 60), 8)
        return o

    def paint(self, c, col, rough, metal):
        P, mat, part = c['P'], c['mat'], c['part']
        i = np.flatnonzero((part == 0) & (mat == BLADE) & (P[:, 0] < -0.0062) & (P[:, 1] > 0.064))        # заточка — светлая сталь
        k = sstep(-0.0062, -0.008, P[i][:, 0])
        col[i] = mix(col[i], srgb(0xc9cccd), k[:, None])
        rough[i], metal[i] = mix(rough[i], 0.2, k), mix(metal[i], 1.0, k)
        a = np.arctan2(P[:, 2], P[:, 0] - 1) * 0.0225
        i = np.flatnonzero((part == 1) & (mat == METAL) & (np.abs(P[:, 1]) < 0.04))
        a = np.arctan2(P[:, 0] - 2, P[:, 2]) * 0.0255
        i = np.flatnonzero((part == 3) & (mat == OLIVE) & (np.abs(P[:, 1]) < 0.043))
        for off in (0, np.pi):
            u = ((a[i] / 0.0255 + off + np.pi) % (2 * np.pi) - np.pi) * 0.0255
            t = np.maximum(text(-u, P[i][:, 1] - 0.008, 'SMOKE', 0.0085), text(-u, P[i][:, 1] + 0.006, 'M-4', 0.006))
            col[i] = mix(col[i], srgb(0xd9d6c8), 0.85 * t[:, None])
        b = np.abs(P[i][:, 1] - 0.0285) < 0.0042
        col[i[b]] = srgb(0xd9d6c8) * 0.85


ALL = dict(rifle=Rifle, sniper=Sniper, pistol=Pistol, gear=Gear)


def main():
    name = sys.argv[1]
    sz = arg('size')
    ALL[name]().build(f"{arg('out', '../models/w')}-{name}", int(sz) if sz else None)


if __name__ == '__main__':
    main()
