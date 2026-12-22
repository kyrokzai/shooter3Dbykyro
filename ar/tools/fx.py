"""Атлас эффектов 4×4: дым, кровь, вспышки, тень. Запуск: python fx.py --out=../models/fx.webp

Каналы: R — освещённость (светлее сверху), G — плотность, B — жар (для вспышек).
"""
import numpy as np
from PIL import Image

from sculpt import F, V, arg, fbm, mix, noise, sstep

N = 256
y, x = np.meshgrid((np.arange(N) + 0.5) / N * 2 - 1, (np.arange(N) + 0.5) / N * 2 - 1, indexing='ij')
y = -y                       # вверх — плюс
r, a = np.sqrt(x * x + y * y), np.arctan2(y, x)
edge = sstep(1.0, 0.86, np.maximum(np.abs(x), np.abs(y)))


def n2(fx, fy=None, seed=0, z=0.0, o=4):
    fy = fx if fy is None else fy
    P = np.stack([x.ravel(), y.ravel(), np.full(N * N, z)], 1).astype(F)
    return fbm(P, (fx, fy, 1.0), o, seed).reshape(N, N)


def smoke(seed):
    """Клуб: проходим шар шумовой плотности насквозь, свет падает сверху."""
    dens_a, light = np.zeros((N, N)), np.zeros((N, N))
    T = np.ones((N, N))
    S = 20
    for i in range(S):
        z = 1 - (i + 0.5) / S * 2
        P = np.stack([x.ravel(), y.ravel(), np.full(N * N, z)], 1).astype(F)

        def rho(Q):
            q = Q + 0.22 * np.stack([noise(Q, 2.3, seed + 5), noise(Q, 2.3, seed + 6), noise(Q, 2.3, seed + 7)], 1)
            return np.clip(0.75 - np.sqrt((Q ** 2).sum(1)) * 1.02 + 0.62 * fbm(q, 2.6, 5, seed), 0, 1) ** 1.3
        d = rho(P).reshape(N, N)
        sh = sum(rho(P + V(-0.12, 0.3, 0.12) * k).reshape(N, N) for k in (0.5, 1.1))
        al = 1 - np.exp(-d * 9 / S * 2)
        light += T * al * np.exp(-sh * 1.7)
        T *= 1 - al
    A = 1 - T
    return np.clip(light / np.maximum(A, 1e-3), 0, 1) ** 0.7, A * edge * sstep(1, 0.72, r), A * 0


def splat(seed, rays):
    n = n2(3, seed=seed)
    ang = np.stack([np.cos(a), np.sin(a)], -1).reshape(-1, 2)
    ray = noise(np.concatenate([ang, np.zeros((N * N, 1))], 1).astype(F), rays, seed + 1).reshape(N, N)
    R = 0.36 + 0.34 * np.maximum(ray, 0) ** 1.6 * 1.6 + 0.1 * n
    d = sstep(0.05, -0.02, r - R)
    rs = np.random.RandomState(seed)
    for _ in range(16):
        t, q, s = rs.rand() * 6.283, 0.5 + rs.rand() * 0.4, 0.014 + rs.rand() * 0.036
        d = np.maximum(d, sstep(s, s * 0.6, np.hypot(x - np.cos(t) * q, y - np.sin(t) * q)))
    return np.clip(0.55 + 0.5 * n + 0.25 * (R - r), 0, 1), d * edge, d * 0


def mist(seed):
    n = n2(4, seed=seed, o=5)
    return 0.6 + 0.4 * n, np.clip((1 - r) * 1.5 + n * 0.9 - 0.35, 0, 1) * sstep(1, 0.6, r) * 0.9, r * 0


def star(seed, k):
    """Дульная вспышка спереди: лепестки пламени."""
    ang = np.stack([np.cos(a), np.sin(a)], -1).reshape(-1, 2)
    ray = noise(np.concatenate([ang, np.zeros((N * N, 1))], 1).astype(F), 2.2, seed).reshape(N, N)
    pet = np.abs(np.cos(a * k / 2 + seed)) ** 5
    R = 0.24 + 0.5 * pet * (0.75 + 0.5 * ray) + 0.08 * n2(5, seed=seed + 3)
    d = np.clip((R - r) / 0.3, 0, 1)
    return np.ones((N, N)), np.clip(d * 1.5, 0, 1) * edge, np.clip(d * 1.25 + sstep(0.32, 0.0, r), 0, 1)


def flame(seed):
    """Дульная вспышка сбоку: язык вдоль +Y."""
    v = (y + 1) / 2
    w = 0.09 + 0.3 * np.sin(np.clip(v * 1.05, 0, 1) * np.pi) ** 0.8 * (1 - 0.45 * v)
    n = n2(3.2, 1.6, seed=seed, o=5)
    d = np.clip((w * (1 + 0.8 * n) - np.abs(x + 0.1 * n * v)) / 0.16, 0, 1) * sstep(0, 0.05, v) * sstep(1, 0.7, v + 0.2 * n)
    return np.ones((N, N)), d * edge, np.clip(d * (1.3 - 0.8 * v), 0, 1)


def glow(p):
    g = np.clip(1 - r, 0, 1) ** p
    return np.ones((N, N)), g, g


def streak():
    g = np.exp(-(x / 0.07) ** 2) * np.clip(1 - np.abs(y), 0, 1) ** 0.8
    return np.ones((N, N)), g, np.clip(g * (0.7 + 0.3 * y), 0, 1)


def shadow():
    return np.zeros((N, N)), sstep(1.0, 0.05, r) ** 1.4, r * 0


def pool(seed):
    n = n2(2.0, seed=seed, o=4)
    d = sstep(0.03, -0.05, r - (0.68 + 0.3 * n))
    lip = sstep(0.14, 0.0, np.abs(r - (0.6 + 0.3 * n)))
    return np.clip(0.35 + 0.25 * n + 0.35 * lip, 0, 1), d * edge, d * 0


def drops(seed):
    d = np.zeros((N, N))
    rs = np.random.RandomState(seed)
    for _ in range(26):
        t, q, s = rs.rand() * 6.283, rs.rand() ** 0.6 * 0.82, 0.02 + rs.rand() ** 2 * 0.075
        d = np.maximum(d, sstep(s, s * 0.7, np.hypot(x - np.cos(t) * q, y - np.sin(t) * q)))
    return 0.6 + 0.4 * n2(6, seed=seed), d * edge, d * 0


def ring():
    return np.ones((N, N)), np.exp(-((r - 0.72) / 0.09) ** 2) * edge, np.exp(-((r - 0.72) / 0.05) ** 2)


tiles = [smoke(3), smoke(19), smoke(43), smoke(71), splat(5, 5), splat(9, 7), mist(13), drops(17),
         glow(2.2), star(2, 5), star(7, 4), flame(21), shadow(), pool(31), streak(), ring()]
S = 128 if arg('small') else N
img = np.zeros((N * 4, N * 4, 3))
for i, t in enumerate(tiles):
    img[i // 4 * N:(i // 4 + 1) * N, i % 4 * N:(i % 4 + 1) * N] = np.stack([np.broadcast_to(c, (N, N)) for c in t], -1)
im = Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB')
out = arg('out', '../models/fx.webp')
im.save(out, 'WEBP', quality=86, method=6)
print(out, __import__('os').path.getsize(out) // 1024, 'КБ')
