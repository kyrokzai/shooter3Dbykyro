"""Рука от первого лица: перчатка с накладками и рукав. Запуск: python hands.py --out=../models/arm [--size=1024]

Правая кисть: начало — центр запястья, −Z к костяшкам, −X ладонь, +X тыльная сторона, +Y большой палец.
Левая рука в игре — зеркальная копия.
"""
import time

import numpy as np

from sculpt import *

GLOVE, SHELL, STRAP, SLEEVE = range(4)

FINGERS = [      # y, z костяшки, длины фаланг, радиус, веер при spread = 1
    (0.029, -0.093, (0.041, 0.025, 0.019), 0.0098, 0.07),
    (0.0095, -0.096, (0.045, 0.028, 0.02), 0.0101, 0.02),
    (-0.0095, -0.094, (0.042, 0.026, 0.019), 0.0096, -0.03),
    (-0.028, -0.087, (0.033, 0.021, 0.017), 0.0086, -0.09),
]
REST_F, REST_SPREAD, REST_T = (0.32, 0.45, 0.28), 2.6, (0.2, 0.25, 0.2)
THUMB_O, THUMB_D, THUMB_L = (-0.009, 0.03, -0.028), (-0.32, 0.52, -0.79), (0.034, 0.03, 0.022)
WRIST_Z, ELBOW_Z, END_Z = 0.03, 0.30, 0.62


def from_to(a, b):
    """Поворот a → b, как Quaternion.setFromUnitVectors."""
    a, b = np.array(a, float), np.array(b, float) / np.linalg.norm(b)
    v, c = np.cross(a, b), a @ b
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)


def euler(R):
    return (float(np.arctan2(-R[1, 2], R[2, 2])), float(np.arcsin(np.clip(R[0, 2], -1, 1))), float(np.arctan2(-R[0, 1], R[0, 0])))


class Arm:
    ao_steps, ao_gain = (0.0015, 0.004, 0.01, 0.022), 1.15
    cav_steps = (0.0012, 0.003)

    def __init__(self):
        self.root = Frame()
        self.f = []
        for y, z, L, r, fan in FINGERS:
            b = self.root.child((-0.002, y, z), (fan * REST_SPREAD, 0, 0))
            j0 = b.child((0, 0, 0), (0, REST_F[0], 0))
            j1 = j0.child((0, 0, -L[0]), (0, REST_F[1], 0))
            j2 = j1.child((0, 0, -L[1]), (0, REST_F[2], 0))
            self.f.append((j0, j1, j2))
        self.tr = euler(from_to((0, 0, -1), THUMB_D))
        tb = self.root.child(THUMB_O, self.tr)
        t0 = tb.child((0, 0, 0), (0, REST_T[0], 0))
        t1 = t0.child((0, 0, -THUMB_L[0]), (0, REST_T[1], 0))
        self.t = (t0, t1, t1.child((0, 0, -THUMB_L[1]), (0, REST_T[2], 0)))

    # ---------- кисть ----------
    def palm(self, P):
        ds = [
            rbox(P, (0.0005, 0.0, -0.05), (0.0135, 0.039, 0.046), 0.012),
            ellipsoid(P, (-0.0095, 0.021, -0.036), (0.013, 0.019, 0.034)),
            ellipsoid(P, (-0.0085, -0.024, -0.04), (0.0125, 0.016, 0.037)),
            ellipsoid(P, (0.004, 0.002, -0.055), (0.0135, 0.036, 0.045)),
        ]
        wr = P * V(1.22, 1, 1)
        ds.append(cyl(wr, (0, 0, 0.012), 2, 0.05, 0.0265, 0.0275, 0.004))
        for y, z, _, r, _ in FINGERS:
            ds.append(sphere(P, (0.0025, y, z + 0.002), r * 1.22))
        return smins(ds, 0.012)

    def finger(self, P, i):
        _, _, L, r, _ = FINGERS[i]
        j = self.f[i]
        a, b, c = (q.local(P) for q in j)
        ds = [
            capsule(a, (0, 0, 0.004), (0, 0, -L[0]), r * 1.04, r * 0.98),
            capsule(b, (0, 0, 0), (0, 0, -L[1]), r * 0.97, r * 0.9),
            capsule(c, (0, 0, 0), (0, 0, -L[2]), r * 0.9, r * 0.8),
            ellipsoid(a, (-0.0025, 0, -L[0] * 0.5), (r * 0.95, r * 0.95, L[0] * 0.42)),
            ellipsoid(c, (-0.0015, 0, -L[2] * 0.7), (r * 0.88, r * 0.88, L[2] * 0.62)),
        ]
        return smins(ds, 0.004), a, b, c

    def thumb(self, P):
        a, b, c = (q.local(P) for q in self.t)
        ds = [
            capsule(a, (0, 0, 0.004), (0, 0, -THUMB_L[0]), 0.0135, 0.0115),
            capsule(b, (0, 0, 0), (0, 0, -THUMB_L[1]), 0.0112, 0.0102),
            capsule(c, (0, 0, 0), (0, 0, -THUMB_L[2]), 0.0102, 0.0088),
            ellipsoid(c, (-0.002, 0, -THUMB_L[2] * 0.6), (0.0095, 0.0104, 0.0165)),
        ]
        return smins(ds, 0.005), a, b, c

    def hand(self, P):
        """Мягкая часть перчатки и накладки: [(расстояние, материал)]."""
        d = self.palm(P)
        pads = np.full(len(P), 9, F)
        for i in range(4):
            fd, a, b, _ = self.finger(P, i)
            d = smin(d, fd, 0.007)
            r, L = FINGERS[i][3], FINGERS[i][2]
            # накладки на фалангах с тыльной стороны
            p1 = rbox(a, (r * 0.93, 0, -L[0] * 0.56), (0.0032, r * 0.66, L[0] * 0.25), 0.0022)
            p2 = rbox(b, (r * 0.86, 0, -L[1] * 0.5), (0.0028, r * 0.6, L[1] * 0.27), 0.002)
            pads = np.minimum(pads, np.minimum(p1, p2))
        td, a, b, _ = self.thumb(P)
        d = smin(d, td, 0.013)
        pads = np.minimum(pads, rbox(b, (0.0098, 0, -THUMB_L[1] * 0.5), (0.003, 0.007, 0.0095), 0.0022))
        # щиток на костяшках: четыре купола на общем основании
        k = rbox(P, (0.0135, 0.0005, -0.0845), (0.0046, 0.0385, 0.0125), 0.004)
        for y, z, _, r, _ in FINGERS:
            k = smin(k, ellipsoid(P, (0.0148, y, z + 0.006), (0.0068, 0.0082, 0.0125)), 0.004)
            k = smax(k, -rbox(P, (0.0215, y, z + 0.0065), (0.0032, 0.0011, 0.007), 0.0009), 0.0012)      # прорези
        pads = np.minimum(pads, k)
        # пластина на тыльной стороне
        bk = rbox(P, (0.0162, 0.0005, -0.052), (0.0026, 0.0235, 0.0135), 0.0022)
        for y in (-0.012, 0.0005, 0.013):
            bk = smax(bk, -rbox(P, (0.0195, y, -0.052), (0.0018, 0.0016, 0.0095), 0.001), 0.001)
        pads = np.minimum(pads, bk)
        return d, pads

    def wrist(self, P):
        q = P * V(1.2, 1, 1)
        r = np.sqrt(q[:, 0] ** 2 + q[:, 1] ** 2)
        z = P[:, 2]
        tube = np.abs(r - 0.0295 - 0.0009 * np.sin(z * 900)) - 0.0022
        cuff = smax(tube, np.abs(z - 0.006) - 0.021, 0.0015)
        band = smax(np.abs(r - 0.0325) - 0.0021, np.abs(z - 0.005) - 0.0105, 0.0012)
        tab = rbox(P, (0.0285, 0.0, 0.005), (0.0022, 0.0165, 0.0122), 0.0018)
        return cuff, band, tab

    # ---------- рукав ----------
    def folds(self, P, sd):
        q = P + 0.012 * np.stack([noise(P, 22, sd), noise(P, 22, sd + 1), noise(P, 22, sd + 2)], 1)
        return 0.62 * (1 - 2 * np.abs(noise(q, (20, 20, 42), sd + 3))) + 0.38 * (1 - 2 * np.abs(noise(q, (38, 38, 80), sd + 4)))

    def sleeve(self, P):
        z = P[:, 2]
        q = P * V(1.06, 1, 1)
        r = np.sqrt(q[:, 0] ** 2 + q[:, 1] ** 2)
        prof = np.interp(z, [0.02, 0.05, 0.10, 0.18, 0.27, 0.31, 0.36, 0.5, 0.62], [0.0385, 0.0405, 0.046, 0.0515, 0.0505, 0.052, 0.0545, 0.058, 0.06]).astype(F)
        near = sstep(0.05, 0.08, z)
        prof = prof + near * (0.0036 * self.folds(P, 5) + 0.0022 * np.sin(z * 150 + 3.5 * noise(P, 16, 9)) * (sstep(0.12, 0.06, z) + 0.8 * np.exp(-((z - 0.30) / 0.04) ** 2)))
        d = np.abs(r - prof) - 0.0022
        d = smax(d, 0.026 - z, 0.002)
        # отворот манжеты и хлястик
        cuff = smax(np.abs(r - 0.0415) - 0.0024, np.abs(z - 0.042) - 0.0155, 0.0018)
        tab = rbox(P, (0.034, 0.012, 0.042), (0.007, 0.017, 0.0105), 0.0022)
        tab = smax(tab, np.abs(r - 0.0455) - 0.002, 0.001)
        return np.minimum(d, cuff), tab

    def groups(self, P):
        g = []
        i = np.flatnonzero(P[:, 2] < 0.075)
        d, pads = np.maximum(P[:, 2] - 0.06, 0.012), np.full(len(P), 0.02, F)
        if len(i):
            d[i], pads[i] = self.hand(P[i])
        g += [(d, GLOVE), (pads, SHELL)]
        c, b, t = self.wrist(P)
        sl, tab = self.sleeve(P)
        g += [(c, GLOVE), (b, STRAP), (t, STRAP), (sl, SLEEVE), (tab, SLEEVE)]
        return g

    def coarse(self, P):
        return np.min(np.stack([d for d, _ in self.groups(P)]), 0)

    def surface(self, P):
        g = self.groups(P)
        D = np.stack([d for d, _ in g])
        i = D.argmin(0)
        mats = np.array([m for _, m in g])[i]
        d = D[i, np.arange(len(P))]
        n = np.flatnonzero(np.abs(d) < 0.01)
        d[n] -= self.relief(P[n], mats[n])
        return d, mats

    def side(self, P):
        """Где тыльная сторона (+), где ладонь (−): по ближайшей фаланге, для пальцев повёрнута вместе с ними."""
        best, s = np.full(len(P), 9, F), P[:, 0] - 0.001
        for i in range(4):
            r, L = FINGERS[i][3], FINGERS[i][2]
            for j, q in enumerate(self.f[i]):
                p = q.local(P)
                d = capsule(p, (0, 0, -0.004), (0, 0, -L[j]), r)
                m = (d < best) & (p[:, 2] < 0.0) & (d < 0.006)
                best, s = np.where(m, d, best), np.where(m, p[:, 0], s)
        for j, q in enumerate(self.t):
            p = q.local(P)
            d = capsule(p, (0, 0, -0.006), (0, 0, -THUMB_L[j]), 0.0108)
            m = (d < best) & (p[:, 2] < (-0.012 if j == 0 else 0)) & (d < 0.006)
            best, s = np.where(m, d, best), np.where(m, p[:, 0], s)
        return s

    def relief(self, P, mat):
        o = np.zeros(len(P), F)
        i = mat == GLOVE
        if i.any():
            p = P[i]
            s = self.side(p)
            # трикотаж сверху, кожа с порами на ладони
            knit = 0.00011 * np.sin(p[:, 1] * 3300) * np.sin(p[:, 2] * 3300 + p[:, 0] * 1700)
            lea = 0.00022 * fbm(p, 420, 2, 5) - 0.0003 * sstep(0.8, 0.97, ridged(p, 210, 2, 6))
            t = sstep(-0.0005, 0.0005, s + 0.001)
            r = mix(lea, knit, t)
            # шов между верхом и ладонью
            r += 0.0009 * sstep(0.0016, 0.0006, np.abs(s + 0.001)) - 0.0007 * sstep(0.0005, 0.0, np.abs(s + 0.001))
            # складки у суставов
            for fi in range(4):
                for q, L in zip(self.f[fi][1:], FINGERS[fi][2]):
                    a = q.local(p)
                    m = (np.abs(a[:, 2]) < 0.008) & (length(a) < 0.02)
                    r -= 0.0007 * m * np.exp(-(a[:, 2] / 0.003) ** 2) * (0.5 + 0.5 * np.cos(a[:, 2] * 3200)) 
            r += 0.0006 * fbm(p, 90, 3, 7)
            o[i] = r
        i = mat == SLEEVE
        if i.any():
            p = P[i]
            an = np.arctan2(p[:, 1], p[:, 0]) * 0.045
            z = p[:, 2]
            rip = np.maximum(np.cos(an * 2 * np.pi / 0.0055), np.cos(z * 2 * np.pi / 0.0055))
            r = 0.0002 * sstep(0.8, 1.0, rip) + 0.00012 * np.sin(an * 7000) * np.sin(z * 7000) + 0.0008 * fbm(p, 70, 3, 8)
            for zz in (0.0305, 0.0535):          # строчка манжеты
                r += 0.0005 * sstep(0.0011, 0.0005, np.abs(z - zz)) * (np.cos(an * 2 * np.pi / 0.004) > -0.4) - 0.0004 * sstep(0.002, 0.001, np.abs(z - zz))
            o[i] = r
        i = mat == STRAP
        if i.any():
            p = P[i]
            o[i] = 0.0002 * np.sin(p[:, 1] * 3800) * np.sin(p[:, 2] * 3800) + 0.0005 * sstep(0.0012, 0.0006, np.abs(np.abs(p[:, 1]) - 0.0135)) * (np.cos(p[:, 2] * 2400) > -0.3) * (p[:, 0] > 0.02)
        i = mat == SHELL
        if i.any():
            o[i] = 0.00012 * fbm(P[i], 700, 2, 9) - 0.0004 * sstep(0.9, 0.98, ridged(P[i], 120, 2, 10))
        return o

    def shade(self, c):
        P, mat, ao, cav = c['P'], c['mat'], c['ao'], c['cav']
        col, rough = np.zeros((len(P), 3), F), np.full(len(P), 0.8, F)
        f1, f2 = fbm(P, 30, 4, 21), fbm(P, 160, 3, 22)
        i = mat == GLOVE
        s = self.side(P[i])
        t = sstep(-0.0008, 0.0002, s + 0.001)[:, None]
        top = mix(srgb(0x3f4238), srgb(0x53563f + 0x000406), sstep(-0.4, 0.4, f1[i])[:, None])
        pal = mix(srgb(0x2d2a26), srgb(0x4b443a), sstep(-0.3, 0.5, f1[i] + 0.6 * f2[i])[:, None])
        g = mix(pal, top, t)
        st = sstep(0.0011, 0.0006, np.abs(np.abs(s + 0.001) - 0.0014)) * (np.sin((P[i][:, 2] + P[i][:, 1]) * 2600) > 0)
        g = mix(g, srgb(0x7d7a64), (0.45 * st)[:, None])
        col[i] = g * (1 + 0.22 * sstep(0.05, 0.2, cav[i]) + 0.05 * f2[i])[:, None]
        rough[i] = mix(0.62 + 0.12 * f2[i], 0.9, t[:, 0])
        i = mat == SHELL
        worn = sstep(0.06, 0.2, cav[i] + 0.07 * f2[i])
        col[i] = mix(srgb(0x232522) * (1 + 0.2 * f1[i])[:, None], srgb(0x6d6c62), (0.7 * worn)[:, None])
        rough[i] = 0.46 + 0.1 * f2[i] + 0.12 * worn
        i = mat == STRAP
        p = P[i]
        k = mix(srgb(0x26282a), srgb(0x3a3c3b), sstep(-0.4, 0.4, f2[i])[:, None])
        tag = (np.abs(p[:, 1] + 0.0085) < 0.0034) & (np.abs(p[:, 2] - 0.005) < 0.0088) & (p[:, 0] > 0.028)
        k = np.where(tag[:, None], srgb(0xe09a1c) * (0.85 + 0.25 * f2[i])[:, None], k)
        col[i], rough[i] = k, 0.85
        i = mat == SLEEVE
        if i.any():
            p = P[i]
            # пятна камуфляжа: три слоя шума
            w = p + 0.012 * np.stack([noise(p, 40, 31), noise(p, 40, 32), noise(p, 40, 33)], 1)
            m1, m2, m3 = fbm(w, (17, 17, 11), 3, 34), fbm(w, (24, 24, 15), 3, 35), fbm(w, (30, 30, 20), 3, 36)
            k = np.repeat(srgb(0x57573f)[None], len(p), 0)
            k = mix(k, srgb(0x3d432e), sstep(-0.02, 0.03, m1)[:, None])
            k = mix(k, srgb(0x2c281e), sstep(0.17, 0.21, m2)[:, None])
            k = mix(k, srgb(0x716a4e), sstep(0.24, 0.28, m3)[:, None])
            dirt = sstep(0.0, 0.6, f1[i] + 0.5 * f2[i])
            k = mix(k, k * srgb(0xa08f72), (0.6 * dirt)[:, None])
            col[i] = k * (1 + 0.45 * sstep(0.02, 0.16, cav[i]) + 0.07 * f2[i])[:, None]
            rough[i] = 0.92
        col = col * mix(0.5, 1.0, ao)[:, None] * (1 + 0.3 * np.clip(cav, -0.3, 0.2))[:, None]
        return col, rough, np.zeros(len(P), F)

    def pieces(self):
        return [
            ('hand', lambda P: np.maximum(self.coarse(P), P[:, 2] - 0.034), (-0.1, -0.075, -0.2), (0.036, 0.095, 0.04), 0.00125, 3600, 2.0),
            ('sleeve', self.outer, (-0.075, -0.075, 0.018), (0.075, 0.075, END_Z), 0.0036, 1300, 0.62),
        ]

    def outer(self, P):
        """Рукав сплошным телом: внутреннюю стенку видно только у манжеты."""
        q = P * V(1.06, 1, 1)
        core = np.sqrt(q[:, 0] ** 2 + q[:, 1] ** 2) - 0.036
        d = np.minimum(*self.sleeve(P))
        d = np.where(P[:, 2] > 0.05, np.minimum(d, core), np.minimum(d, np.maximum(core, 0.05 - P[:, 2])))
        return np.maximum(d, P[:, 2] - END_Z + 0.01)

    def bones(self):
        b = [('hand', -1, (0, 0, 0), (0, 0, 0))]
        for i, (y, z, L, r, fan) in enumerate(FINGERS):
            n = len(b)
            b += [(f'f{i}b', 0, (-0.002, y, z), (fan * REST_SPREAD, 0, 0)), (f'f{i}0', n, (0, 0, 0), (0, REST_F[0], 0)),
                  (f'f{i}1', n + 1, (0, 0, -L[0]), (0, REST_F[1], 0)), (f'f{i}2', n + 2, (0, 0, -L[1]), (0, REST_F[2], 0))]
        n = len(b)
        b += [('tb', 0, THUMB_O, self.tr), ('t0', n, (0, 0, 0), (0, REST_T[0], 0)), ('t1', n + 1, (0, 0, -THUMB_L[0]), (0, REST_T[1], 0)), ('t2', n + 2, (0, 0, -THUMB_L[1]), (0, REST_T[2], 0))]
        b += [('fore', -1, (0, 0, WRIST_Z), (0, 0, 0)), ('upper', -1, (0, 0, ELBOW_Z), (0, 0, 0))]
        return b

    def weights(self, P, pid, names):
        W = np.zeros((len(P), 23), F)
        z = P[:, 2]
        sl = np.array([names[i] == 'sleeve' for i in pid])
        up = sstep(ELBOW_Z - 0.045, ELBOW_Z + 0.045, z)
        W[sl, 21], W[sl, 22] = 1 - up[sl], up[sl]
        h = ~sl
        p = P[h]
        w = np.zeros((len(p), 23), F)
        D = np.stack([self.finger(p, i)[0] for i in range(4)] + [self.thumb(p)[0]])
        near = D.argmin(0)
        for i in range(4):
            a, b, c = (q.local(p) for q in self.f[i])
            r = FINGERS[i][3]
            k = (near == i) * sstep(0.010, -0.010, a[:, 2])
            m1, m2 = sstep(0.0065, -0.0065, b[:, 2]) * (a[:, 2] < -0.012), sstep(0.0055, -0.0055, c[:, 2]) * (b[:, 2] < -0.006)
            w[:, 2 + i * 4] += k * (1 - m1)
            w[:, 3 + i * 4] += k * m1 * (1 - m2)
            w[:, 4 + i * 4] += k * m1 * m2
        a, b, c = (q.local(p) for q in self.t)
        k = sstep(0.018, -0.004, D[4]) * sstep(0.008, -0.022, a[:, 2]) * (near == 4)
        m1, m2 = sstep(0.0075, -0.0075, b[:, 2]) * (a[:, 2] < -0.01), sstep(0.0065, -0.0065, c[:, 2]) * (b[:, 2] < -0.006)
        w[:, 18] += k * (1 - m1)
        w[:, 19] += k * m1 * (1 - m2)
        w[:, 20] += k * m1 * m2
        w[:, 0] = np.maximum(1 - w.sum(1), 0)
        # манжета перчатки уходит в рукав: чуть следует за предплечьем
        f = 0.7 * sstep(0.004, 0.032, p[:, 2])
        w *= (1 - f)[:, None]
        w[:, 21] += f
        W[h] = w
        return W


def main():
    out, size = arg('out', '../models/arm'), int(arg('size', 1024))
    z = Arm()
    t0 = time.time()
    ps, names = [], []
    for name, f, lo, hi, h, tris, dens in z.pieces():
        v, t = mesh_sdf(f, lo, hi, h, tris)
        if name == 'hand':
            v, t = open_cuts(z.coarse, v, t, 0.0008)
        ps.append((v, t, dens))
        names.append(name)
        print(f'{name}: {len(v)} вершин, {len(t)} треугольников, {time.time() - t0:.1f} с', flush=True)
    v, t, uv, pid, util = unwrap(ps, size)
    n = vertex_normals(v, t, pid)
    g = grad(z.coarse, v, 0.0012)
    ok = np.einsum('ij,ij->i', n, g) > 0.3
    n[ok] = 0.35 * n[ok] + 0.65 * g[ok]
    n /= length(n)[:, None]
    print(f'развёртка {len(v)} вершин, {len(t)} тр., заполнение {util:.2f}', flush=True)
    tex = bake(z, v, t, n, uv, size, 0.00028, 0.004)
    b = write_bin(f'{out}.bin', v, t, n, uv, {'body': [0, len(t) * 3]}, top4(z.weights(v, pid, names)),
                  dict(bones=[[n_, p, [round(float(x), 5) for x in o], [round(float(x), 5) for x in r]] for n_, p, o, r in z.bones()]))
    a = save_webp(f'{out}-a.webp', tex['albedo'], 84)
    nn = save_webp(f'{out}-n.webp', tex['normal'], 84)
    o = save_webp(f'{out}-o.webp', tex['orm'], 80, size // 2)
    print(f'сетка {b // 1024} КБ, цвет {a // 1024}, нормали {nn // 1024}, ORM {o // 1024} КБ; всего {time.time() - t0:.0f} с', flush=True)


if __name__ == '__main__':
    main()
