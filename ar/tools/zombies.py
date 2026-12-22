"""Зомби: ходячий, бегун, громила. Запуск: python zombies.py walker --out=../models/z [--size=1024]"""
import sys
import time

import numpy as np

from sculpt import *

SKIN, SHIRT, PANTS, SHOE, TEETH, HAIR, EYE, GORE, BELT = range(9)

# скелет: имя, родитель, сустав в покое (стойка: ноги прямо, руки вытянуты вперёд-вниз — так плечи меньше мнутся)
SH, UP, FO = (0.196, 1.40, -0.005), 0.285, 0.255
ARM_X, ARM_Z, ELB_X, WR_X = -0.9, 0.16, -0.35, 0.1
NECK, JAW = (0, 1.455, 0.01), (0, 0.118, 0.012)
EYE_C = (0.0325, 0.169, 0.0675)


def frames(s):
    a = Frame((SH[0] * s, SH[1], SH[2]), rot(ARM_X, 0, ARM_Z * s))
    e = a.child((0, -UP, 0), (ELB_X, 0, 0))
    h = e.child((0, -FO, 0), (WR_X, 0, 0))
    return a, e, h


def mirror(P):
    return np.stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]], 1)


class Zombie:
    ao_steps, ao_gain = (0.004, 0.012, 0.03, 0.07, 0.14), 1.25
    cav_steps = (0.004, 0.01)

    def __init__(self, kind):
        self.kind = kind
        self.t = dict(walker=1.0, runner=0.86, brute=1.3)[kind]      # толщина тела
        self.seed = dict(walker=3, runner=41, brute=77)[kind]
        self.fr = {s: frames(s) for s in (1, -1)}

    # ---------- тело ----------
    def torso(self, P):
        k, m = self.t, mirror(P)
        b = self.kind == 'brute'
        ds = [
            ellipsoid(P, (0, 1.27, -0.008), (0.156 * k, 0.2, 0.108 * k)),
            ellipsoid(P, (0, 1.07, 0.004 if not b else 0.035), (0.128 * (k if b else 1) * (1.1 if b else 1), 0.18, 0.09 * k * (1.4 if b else 1))),
            ellipsoid(P, (0, 0.93, -0.004), (0.134 * k, 0.11, 0.098 * k)),
            capsule(m, (0.02, 1.42, -0.012), (0.18, 1.405, -0.006), 0.042 * k, 0.05 * k),
            capsule(m, (0.035, 1.5, -0.016), (0.15, 1.425, -0.02), 0.034 * k, 0.03 * k),
            ellipsoid(m, (0.068, 1.325, 0.062 * k), (0.072 * k, 0.052, 0.04 * k)),
            ellipsoid(m, (0.06, 0.9, -0.05 * k), (0.066, 0.075, 0.056 * k)),
        ]
        d = smins(ds, 0.045)
        if not b:       # ключицы
            d = smin(d, capsule(m, (0.02, 1.425, 0.07 * k), (0.16, 1.44, 0.03), 0.009), 0.02)
        return d

    def chest(self, P, d):
        """Рельеф голого торса: рёбра, у громилы — пресс."""
        m = mirror(P)
        # рёбра и ключицы: у бегуна торчат сильно
        if self.kind != 'brute':
            y = P[:, 1] + 0.55 * np.abs(P[:, 0]) * np.where(P[:, 2] > 0, 1, -0.4)
            w = sstep(1.1, 1.18, y) * sstep(1.4, 1.33, y) * sstep(0.03, 0.07, m[:, 0])
            d = d - w * 0.0035 * np.sin(y * 2 * np.pi / 0.033)
        else:
            # пресс, грудь, зашитая рана через живот
            d = d + 0.007 * sstep(0.014, 0, np.abs(P[:, 0])) * sstep(1.36, 1.3, P[:, 1]) * sstep(0, 0.05, P[:, 2])
            for yy in (1.02, 1.1, 1.18):
                d = d + 0.004 * sstep(0.012, 0, np.abs(P[:, 1] - yy - 0.02 * m[:, 0])) * sstep(0.11, 0.06, m[:, 0]) * sstep(0, 0.05, P[:, 2])
        return d

    def legs(self, P):
        k, m = 0.7 + 0.3 * self.t, mirror(P)
        ds = [
            capsule(m, (0.078, 0.88, 0), (0.092, 0.48, 0.012), 0.07 * k, 0.05 * k),
            capsule(m, (0.092, 0.48, 0.01), (0.092, 0.08, -0.014), 0.046 * k, 0.03 * k),
            ellipsoid(m, (0.094, 0.34, -0.026), (0.04 * k, 0.11, 0.036 * k)),
            ellipsoid(m, (0.092, 0.475, 0.034), (0.034 * k, 0.04, 0.026 * k)),
        ]
        return smins(ds, 0.03)

    def arm(self, P, s):
        a, e, h = self.fr[s]
        k = self.t * (1.12 if self.kind == 'brute' else 0.94)
        p, q = a.local(P), e.local(P)
        ds = [
            ellipsoid(p, (0.004 * s, -0.02, 0), (0.05 * k, 0.07, 0.05 * k)),
            capsule(p, (0, -0.03, 0), (0, -UP, 0), 0.041 * k, 0.033 * k),
            ellipsoid(p, (0, -0.15, 0.016), (0.03 * k, 0.075, 0.028 * k)),
            capsule(q, (0, 0, -0.004), (0, -FO, 0), 0.034 * k, 0.021 * k),
            ellipsoid(q, (0.006 * s, -0.075, 0.004), (0.036 * k, 0.085, 0.033 * k)),
            sphere(q, (0.016 * s, -FO + 0.012, 0.01), 0.012 * k),
        ]
        d = smins(ds, 0.022)
        # сухожилия и локоть
        d = smin(d, sphere(q, (0, 0.004, -0.024 * k), 0.017 * k), 0.02)
        return d

    def hand(self, P, s):
        k = 1.0 if self.kind != 'brute' else 1.3
        p = self.fr[s][2].local(P) / k
        palm = smins([
            rbox(p, (0, -0.048, 0), (0.037, 0.042, 0.012), 0.012),
            capsule(p, (0, 0.03, 0), (0, -0.02, 0), 0.021, 0.024),
            ellipsoid(p, (-0.02 * s, -0.035, -0.01), (0.018, 0.032, 0.013)),
        ], 0.016)
        fingers = []
        curl = [(0.25, 0.75, 0.6), (0.4, 0.7, 0.55), (0.3, 0.85, 0.6), (0.15, 0.6, 0.7)]
        for i, (x, L) in enumerate(((-0.0275, 0.95), (-0.0095, 1.05), (0.0095, 1.0), (0.027, 0.8))):
            a, pt, r = 0.0, np.array([x * s, -0.086 + 0.004 * abs(i - 1.3), 0.002]), 0.0088
            fan = (-0.13, -0.03, 0.05, 0.16)[i] * s
            segs = []
            for j, ln in enumerate((0.043 * L, 0.029 * L, 0.024 * L)):
                a += curl[i][j]
                dr = np.array([np.sin(fan) * np.cos(a), -np.cos(fan) * np.cos(a), -np.sin(a)])
                nx = pt + dr * ln
                segs.append(capsule(p, pt, nx, r, r * 0.84))
                segs.append(sphere(p, pt, r * 1.13))      # узловатые суставы
                pt, r = nx, r * 0.84
            fingers.append(smins(segs, 0.006))
        th = [np.array([-0.027 * s, -0.02, -0.008]), np.array([-0.052 * s, -0.052, -0.02]), np.array([-0.058 * s, -0.08, -0.036]), np.array([-0.05 * s, -0.099, -0.05])]
        fingers.append(smins([capsule(p, th[0], th[1], 0.0135, 0.0105), sphere(p, th[1], 0.0115), capsule(p, th[1], th[2], 0.01, 0.009), capsule(p, th[2], th[3], 0.009, 0.0068)], 0.006))
        d = palm
        for f in fingers:
            d = smin(d, f, 0.01)
        return d * k

    # ---------- голова: координаты от сустава шеи ----------
    def head(self, P):
        p, m = P - V(*NECK), mirror(P - V(*NECK))
        brute, runner = self.kind == 'brute', self.kind == 'runner'
        cr = ellipsoid(p, (0, 0.215, -0.006), (0.077, 0.092, 0.095))
        d = smins([
            cr,
            ellipsoid(p, (0, 0.145, 0.03), (0.058, 0.075, 0.062)),
            capsule(m, (0.012, 0.197, 0.079), (0.05, 0.192, 0.062), 0.0145, 0.012),     # надбровные дуги
        ], 0.03)
        d = smin(d, ellipsoid(m, (0.051, 0.148, 0.052), (0.02, 0.013, 0.026)), 0.022)   # скулы
        d = smax(d, -ellipsoid(m, (0.064, 0.108, 0.048), (0.017, 0.032, 0.03)), 0.022)  # впалые щёки
        d = smax(d, -ellipsoid(m, (0.078, 0.2, 0.05), (0.014, 0.025, 0.026)), 0.02)     # виски
        # глазницы
        d = smax(d, -ellipsoid(m, (0.0325, 0.17, 0.092), (0.0205, 0.0165, 0.024)), 0.012)
        # веки: щель между ними скошена к переносице
        e = m - V(*EYE_C)
        lid = np.abs(length(e) - 0.0148) - 0.0016
        up = e[:, 1] - 0.0045 - 0.22 * e[:, 0]
        lo = -e[:, 1] - 0.0065 + 0.1 * e[:, 0]
        d = smin(d, smax(lid, -np.maximum(up, lo), 0.002), 0.005)
        # нос: у бегуна провалился, у остальных обглодан
        if runner:
            hole = np.minimum(ellipsoid(m, (0.006, 0.131, 0.094), (0.0065, 0.013, 0.016)), 9)
            d = smin(d, capsule(p, (0, 0.17, 0.084), (0, 0.152, 0.094), 0.008, 0.0075), 0.012)
            d = smax(d, -hole, 0.005)
        else:
            nose = smins([capsule(p, (0, 0.172, 0.085), (0, 0.137, 0.106), 0.0085, 0.0115), ellipsoid(m, (0.0125, 0.133, 0.094), (0.0085, 0.008, 0.011))], 0.012)
            d = smin(d, nose, 0.012)
            d = smax(d, -capsule(m, (0.0065, 0.124, 0.1), (0.005, 0.138, 0.096), 0.0042), 0.004)
            if not brute:
                d = smax(d, -ellipsoid(p, (0.014, 0.126, 0.112), (0.012, 0.013, 0.014)), 0.006)
        # рот: верхняя губа задрана, щека слева разорвана
        w = 0.036 if not brute else 0.034
        d = smax(d, -ellipsoid(p, (0, 0.083, 0.072), (w, 0.0205, 0.044)), 0.008)
        if self.kind == 'walker':
            d = smax(d, -capsule(p, (0.03, 0.09, 0.075), (0.052, 0.108, 0.045), 0.011, 0.007), 0.006)
        # уши
        ear = smax(ellipsoid(m, (0.079, 0.156, -0.002), (0.0085, 0.03, 0.017)), -ellipsoid(m, (0.088, 0.157, 0.003), (0.008, 0.02, 0.011)), 0.005)
        if self.kind == 'walker':
            ear = np.where(p[:, 0] > 0, ear, ear + 0.012)
        d = smin(d, ear, 0.008)
        # шея с жилами
        k = 1.35 if brute else 0.95 if not runner else 0.82
        neck = capsule(p, (0, -0.06, -0.012), (0, 0.1, -0.008), 0.052 * k, 0.046 * k)
        neck = smin(neck, capsule(m, (0.018, -0.03, 0.04 * k), (0.052, 0.12, -0.012), 0.0095, 0.011), 0.014)
        neck = smin(neck, ellipsoid(p, (0, 0.035, 0.036 * k), (0.012, 0.016, 0.012)), 0.014)
        d = smin(d, neck, 0.028)
        return d

    def jaw(self, P):
        p = P - V(*NECK) - V(*JAW)
        p = p @ rot(0.3 if self.kind != 'runner' else 0.42)      # челюсть приоткрыта
        m = mirror(p)
        d = smins([
            capsule(m, (0.057, -0.004, -0.004), (0.05, -0.045, 0.012), 0.011, 0.012),
            capsule(m, (0.05, -0.045, 0.012), (0.017, -0.066, 0.07), 0.0125, 0.013),
            ellipsoid(p, (0, -0.068, 0.074), (0.025, 0.0165, 0.0165)),
        ], 0.016)
        floor = ellipsoid(p, (0, -0.062, 0.038), (0.042, 0.011, 0.04))
        d = smin(d, floor, 0.012)
        gum = np.abs(np.sqrt((p[:, 0] / 1.0) ** 2 + (p[:, 2] - 0.036) ** 2) - 0.035) - 0.006
        gum = smax(gum, np.abs(p[:, 1] + 0.056) - 0.008, 0.004)
        return smin(d, np.where(p[:, 2] > 0.03, gum, 9), 0.006)

    def teeth(self, P):
        ds = []
        rs = np.random.RandomState(self.seed)
        p = P - V(*NECK)
        for i in range(9):
            a = (i - 4) * 0.27
            if rs.rand() < 0.12:
                continue
            h = 0.0095 * (0.75 + rs.rand() * 0.5)
            c = (np.sin(a) * 0.031, 0.1015 - h * 0.5, 0.047 + np.cos(a) * 0.037)
            q = (p - V(*c)) @ rot(rs.rand() * 0.24 - 0.12, a, rs.rand() * 0.3 - 0.15)
            ds.append(rbox(q, (0, 0, 0), (0.0042, h, 0.0032), 0.0026))
        pj = (p - V(*JAW)) @ rot(0.3 if self.kind != 'runner' else 0.42)
        for i in range(9):
            a = (i - 4) * 0.27
            if rs.rand() < 0.18:
                continue
            h = 0.0085 * (0.7 + rs.rand() * 0.5)
            c = (np.sin(a) * 0.032, -0.05 + h * 0.4, 0.036 + np.cos(a) * 0.035)
            q = (pj - V(*c)) @ rot(rs.rand() * 0.24 - 0.12, a, rs.rand() * 0.3 - 0.15)
            ds.append(rbox(q, (0, 0, 0), (0.0039, h, 0.003), 0.0024))
        d = ds[0]
        for e in ds[1:]:
            d = np.minimum(d, e)
        return d

    def eyes(self, P):
        return sphere(mirror(P - V(*NECK)), EYE_C, 0.0138)

    def hair(self, P):
        p = P - V(*NECK)
        n = fbm(P, 16, 3, self.seed + 5)
        keep = dict(walker=0.02, runner=0.3, brute=0.42)[self.kind]
        line = 0.215 + 0.5 * np.maximum(p[:, 2], 0) - 0.12 * np.maximum(-p[:, 2], 0) * 5
        strands = noise(P, (190, 30, 190), 8) * 0.0022
        d = ellipsoid(p, (0, 0.215, -0.006), (0.077, 0.092, 0.095)) - 0.0065 - 0.004 * n - strands
        return smax(d, np.maximum((line - p[:, 1]) * 0.6, (keep - n - 0.15) * 0.035), 0.004)

    # ---------- одежда ----------
    def folds(self, P, sd):
        q = P + 0.05 * np.stack([noise(P, 7, sd), noise(P, 7, sd + 1), noise(P, 7, sd + 2)], 1)
        a = noise(q, (8, 19, 8), sd + 3)
        b = noise(q, (15, 38, 15), sd + 4)
        return 0.65 * (1 - np.abs(a) * 2) + 0.35 * (1 - np.abs(b) * 2)

    def shirt(self, P, torso):
        y, sd = P[:, 1], self.seed
        fo = self.folds(P, sd + 9)
        flare = 0.02 * sstep(1.1, 0.94, y)
        d = torso - 0.0105 - flare - 0.0055 * fo * (0.6 + 0.8 * sstep(1.25, 1.0, y))
        hem = 0.93 + 0.028 * noise(P, 13, sd + 1) + 0.012 * noise(P, 55, sd + 2) + (0.12 if self.kind == 'runner' else 0) * sstep(-0.05, 0.12, P[:, 0])
        d = smax(d, (hem - y) * 0.8, 0.003)
        # ворот
        d = smax(d, -capsule(P, (0, 1.44, 0.02), (0, 1.62, 0.02), 0.072 if self.kind == 'walker' else 0.09), 0.004)
        for s in (1, -1):
            a = self.fr[s][0].local(P)
            up = capsule(a, (0, 0.0, 0), (0, -0.2, 0), 0.056 * self.t, 0.053 * self.t) - 0.004 * self.folds(a, sd + 20)
            end = 0.17 + 0.022 * noise(a, 21, sd + 3) + 0.01 * noise(a, 70, sd + 4)
            if self.kind == 'runner':
                end = 0.035 + 0.02 * noise(a, 21, sd + 3)
            up = smax(up, (-a[:, 1] - end) * 0.9, 0.003)
            d = smin(d, up, 0.025)
        holes = fbm(P, 9, 3, sd + 6) - (0.33 if self.kind == 'walker' else 0.2)
        slash = 0.012 - np.abs(P[:, 0] * 0.8 + (y - 1.2) * 0.6 + 0.02 * noise(P, 30, 5) + 0.05)
        slash = np.minimum(slash, 0.085 - np.abs(y - 1.2)) * 3
        holes = np.maximum(holes, np.where(P[:, 2] > 0, slash, -1) * 1.5)
        return smax(d, holes * 0.06, 0.002)

    def pants(self, P, legs, torso):
        y, sd = P[:, 1], self.seed + 100
        fo = self.folds(P, sd)
        m = mirror(P)
        bunch = np.sin(y * 105 + 3 * noise(P, 14, sd + 2)) * sstep(0.3, 0.14, y)
        knee = np.sin(y * 90 + 4 * noise(P, 10, sd + 3)) * sstep(0.1, 0.02, np.abs(y - 0.5))
        loose = 0.013 + 0.016 * sstep(0.5, 0.2, y)
        d = legs - loose - 0.005 * fo - 0.0045 * bunch - 0.003 * knee
        hip = smax(torso - 0.008 - 0.003 * fo, y - 1.0, 0.004)
        d = smin(d, hip, 0.03)
        cutL = {'walker': 0.1, 'runner': 0.4, 'brute': 0.12}[self.kind]
        cutR = {'walker': 0.27, 'runner': 0.3, 'brute': 0.36}[self.kind]
        cut = np.where(P[:, 0] > 0, cutL, cutR) + (0.03 * noise(P, 16, sd + 4) + 0.014 * noise(P, 60, sd + 5)) * np.where(np.where(P[:, 0] > 0, cutL, cutR) > 0.15, 1, 0.12)
        d = smax(d, (cut - y) * 0.85, 0.003)
        hole = fbm(P, 11, 3, sd + 6) - 0.36
        kn = 0.03 - length(m - V(0.092, 0.5, 0.06)) + 0.012 * noise(P, 40, 9)
        hole = np.maximum(hole, np.where(P[:, 0] < 0, kn * 9, -1))
        return smax(d, hole * 0.05, 0.002)

    def shoe(self, P):
        m = mirror(P)
        k = 1.0 if self.kind == 'walker' else 1.12
        x = 0.094
        up = smins([
            capsule(m, (x, 0.15, -0.016), (x, 0.07, -0.012), 0.043 * k, 0.044 * k),
            ellipsoid(m, (x, 0.046, -0.028), (0.042 * k, 0.046, 0.048 * k)),
            ellipsoid(m, (x + 0.002, 0.05, 0.045), (0.041 * k, 0.04, 0.08 * k)),
            ellipsoid(m, (x + 0.004, 0.036, 0.112), (0.046 * k, 0.034, 0.052 * k)),
        ], 0.03)
        up = smax(up, m[:, 1] - 0.15 - 0.006 * noise(P, 30, 3), 0.005)
        sole = smax(up - 0.005, np.abs(m[:, 1] - 0.013) - 0.013, 0.004)
        tread = 0.003 * sstep(0.2, 0.6, np.sin(m[:, 2] * 330)) * sstep(0.02, 0.012, m[:, 1])
        up = smax(up, 0.022 - m[:, 1], 0.004)
        return np.minimum(up, sole + tread)

    def foot(self, P):
        m = mirror(P)
        x = 0.094
        d = smins([
            capsule(m, (x, 0.1, -0.014), (x, 0.05, -0.016), 0.029, 0.032),
            ellipsoid(m, (x, 0.032, -0.036), (0.029, 0.031, 0.033)),
            ellipsoid(m, (x, 0.04, 0.035), (0.032, 0.032, 0.075)),
            ellipsoid(m, (x + 0.002, 0.024, 0.085), (0.041, 0.02, 0.035)),
        ], 0.03)
        for i in range(5):
            tx = x - 0.028 + i * 0.0155
            z = 0.128 - 0.0055 * i
            d = smin(d, capsule(m, (tx, 0.018, 0.09), (tx, 0.013, z), 0.0095 - 0.0007 * i, 0.009 - 0.0009 * i), 0.006)
        return smax(d, 0.001 - m[:, 1], 0.004)

    # ---------- всё вместе ----------
    def groups(self, P):
        """Список (расстояние, материал) по слоям: кожа, одежда, обувь, голова."""
        g, k, x = [], self.kind, 0.3 * self.t
        to = boxed(P, (-x, 0.76, -0.2), (x, 1.56, 0.24), self.torso, 0.06)
        le = boxed(P, (-0.22, 0.03, -0.12), (0.22, 1.0, 0.13), self.legs, 0.06)
        g.append((smin(boxed(P, (-x, 0.9, -0.2), (x, 1.5, 0.24), lambda q: self.chest(q, self.torso(q)), 0.06), le, 0.03), SKIN))
        for s in (1, -1):
            a, e, h = self.fr[s]
            pt = np.stack([a.o, e.o, h.o, h.child((0, -0.24, 0)).o])
            box = pt.min(0) - 0.1 * self.t, pt.max(0) + 0.1 * self.t
            g.append((boxed(P, *box, lambda q: smin(self.arm(q, s), boxed(q, h.o - 0.27, h.o + 0.27, lambda r: self.hand(r, s)), 0.012)), SKIN))
        if k != 'brute':
            i = np.flatnonzero((P[:, 1] > 0.8) & (P[:, 1] < 1.6) & (np.abs(P[:, 0]) < 0.42) & (P[:, 2] < 0.36))
            sh = np.maximum(to - 0.05, 0.03)
            sh[i] = self.shirt(P[i], to[i])
            g.append((sh, SHIRT))
        i = np.flatnonzero(P[:, 1] < 1.08)
        pa = np.full(len(P), 0.05, F)
        pa[i] = self.pants(P[i], le[i], to[i])
        g.append((np.maximum(pa, P[:, 1] - 1.04), PANTS))
        if k == 'runner':
            g.append((boxed(P, (-0.15, 0, -0.08), (0.15, 0.14, 0.15), self.foot), SKIN))
        else:
            g.append((boxed(P, (-0.17, 0, -0.1), (0.17, 0.18, 0.19), self.shoe), SHOE))
        if k == 'brute':
            belt = smax(to - 0.0125 - 0.004, np.abs(P[:, 1] - 0.985) - 0.017, 0.004)
            buckle = rbox(P, (0, 0.985, 0.166), (0.024, 0.02, 0.012), 0.004)
            g.append((np.minimum(belt, buckle), BELT))
        if k == 'brute':
            x = P[:, 0] * 0.75 + (P[:, 1] - 1.2) * 0.62        # лямка через плечо
            strap = smax(to - 0.011, np.abs(x) - 0.021, 0.004)
            g.append((np.maximum(strap, 0.98 - P[:, 1]), BELT))
        lo, hi = (-0.13, 1.36, -0.13), (0.13, 1.79, 0.15)

        def skull(q):
            hd, jw = self.head(q), self.jaw(q)
            back = sstep(0.055, 0.02, q[:, 2] - NECK[2])
            hard = np.minimum(hd, jw)
            return np.where(back > 0, mix(hard, smin(hd, jw, 0.03), back), hard)
        g.append((boxed(P, lo, hi, skull), SKIN))
        mo = (-0.05, 1.46, 0.02), (0.05, 1.6, 0.13)
        g += [(boxed(P, *mo, self.teeth, 0.012), TEETH), (boxed(P, (-0.05, 1.6, 0.06), (0.05, 1.65, 0.1), self.eyes), EYE),
              (boxed(P, (-0.1, 1.58, -0.13), (0.1, 1.8, 0.12), self.hair), HAIR)]
        return g

    def coarse(self, P):
        return np.min(np.stack([d for d, _ in self.groups(P)]), 0)

    def surface(self, P):
        g = self.groups(P)
        D = np.stack([d for d, _ in g])
        i = D.argmin(0)
        mats = np.array([m for _, m in g])[i]
        d = D[i, np.arange(len(P))]
        n = np.flatnonzero(np.abs(d) < 0.03)
        d[n] -= self.relief(P[n], mats[n])
        return d, mats

    def sores(self, P):
        q = P + 0.022 * np.stack([noise(P, 34, 24), noise(P, 34, 25), noise(P, 34, 26)], 1) + 0.008 * noise(P, 90, 27)[:, None]
        w, c = worley(q, 11, 23 + self.seed)
        return w * 1.25, (c > (0.78 if self.kind != 'brute' else 0.7)).astype(F)

    def relief(self, P, mat):
        """Мелкий рельеф: в сетку не попадает, запекается в карту нормалей."""
        o = np.zeros(len(P), dtype=F)
        i = mat == SKIN
        if i.any():
            p = P[i]
            hd = sstep(1.44, 1.5, p[:, 1])
            r = 0.0010 * fbm(p, 60, 3, 11) + 0.0005 * noise(p, 330, 12)
            r += (0.0016 - 0.0005 * hd) * sstep(0.86, 0.97, ridged(p + 0.02 * noise(p, 9, 3)[:, None], 13, 2, 21))      # вены
            r -= 0.0011 * sstep(0.88, 0.99, ridged(p * V(1, 1.7, 1), 38, 2, 22)) * (0.4 + hd)                               # морщины
            w, c = self.sores(p)
            r -= 0.0028 * sstep(0.3, 0.12, w) * c                                                                  # язвы
            r += 0.0010 * sstep(0.12, 0.0, np.abs(w - 0.32)) * c
            o[i] = r
        i = (mat == SHIRT) | (mat == PANTS)
        if i.any():
            p = P[i]
            o[i] = 0.0009 * self.folds(p * 2.3, 31) + 0.0007 * fbm(p, 120, 2, 32) + 0.0004 * noise(p, (420, 420, 420), 33)
            m = mirror(p)
            seam = np.abs(np.abs(m[:, 0] - 0.092) - 0.0) + np.where(p[:, 2] < 0.0, 0, 9)
            o[i] += 0.0014 * (sstep(0.006, 0.003, seam) - 0.8 * sstep(0.003, 0.0, seam)) * (mat[i] == PANTS)
        i = mat == SHOE
        if i.any():
            p = P[i]
            la = np.sin((p[:, 1] - 0.6 * p[:, 2]) * 2 * np.pi / 0.021)
            on = sstep(0.03, 0.02, np.abs(np.abs(p[:, 0]) - 0.094)) * sstep(-0.01, 0.02, p[:, 2]) * sstep(0.085, 0.07, p[:, 2])
            o[i] = 0.0008 * fbm(p, 70, 3, 41) + 0.0022 * sstep(0.1, 0.7, la) * on
        i = mat == HAIR
        if i.any():
            o[i] = 0.0016 * noise(P[i], (330, 42, 330), 51)
        i = mat == BELT
        if i.any():
            o[i] = 0.0005 * fbm(P[i], 160, 2, 61)
        return o

    def blood(self, P):
        """Где кровь, 0..1: рот и подбородок, потёки на груди, руки, случайные брызги."""
        p = P - V(*NECK)
        sd = self.seed
        mouth = length((p - V(0.004, 0.062, 0.078)) * V(1, 0.85, 1))
        a = sstep(0.0, 0.3, 1.0 - mouth / 0.05 + 0.75 * fbm(P, 42, 3, sd) - 0.12)
        front = sstep(-0.01, 0.05, P[:, 2])
        dr = noise(P * V(1, 0.1, 1), 62, sd + 1) + 0.5 * noise(P * V(1, 0.16, 1), 120, sd + 2)
        # потёки: по подбородку узкие, на груди шире
        y = P[:, 1]
        wide = np.exp(-((P[:, 0] - 0.012) / mix(0.075, 0.03, sstep(1.42, 1.5, y))) ** 2)
        reach = 0.42 if self.kind == 'walker' else 0.32
        fall = np.clip((1.45 - y) / reach, 0, 1)
        b = sstep(0.05, 0.3, wide * (1.1 - fall) + 0.42 * dr - 0.42) * front * (fall < 1) * sstep(1.535, 1.5, y)
        for s in (1, -1):
            h = self.fr[s][2].local(P)
            hd = sstep(0.1, -0.09, h[:, 1]) * sstep(0.14, 0.09, np.sqrt(h[:, 0] ** 2 + h[:, 2] ** 2)) * (h[:, 1] > -0.25)
            a = np.maximum(a, sstep(0.0, 0.25, hd * 0.95 + 0.6 * fbm(P, 34, 2, sd + 4) - 0.62))
        w, c = worley(P + 0.01 * noise(P, 40, 4)[:, None], 26, sd + 5)
        sp = sstep(0.24, 0.15, w) * (c > 0.8) * front
        sp = np.maximum(sp, sstep(0.42, 0.54, fbm(P, 6.5, 3, sd + 8)))
        return np.clip(np.maximum(np.maximum(a, b), sp * 0.85), 0, 1)

    def shade(self, c):
        P, mat, ao, cav = c['P'], c['mat'], c['ao'], c['cav']
        n = len(P)
        col, rough, reg = np.zeros((n, 3), F), np.full(n, 0.8, F), np.zeros(n, F)
        f1, f2 = chunked(lambda q: fbm(q, 8, 4, 71), P), chunked(lambda q: fbm(q, 45, 3, 72), P)
        pal = {
            'walker': (0x7d8467, 0x4d5a45, 0x6b4a52),
            'runner': (0x8b8a74, 0x55594a, 0x744a46),
            'brute': (0x6f7a66, 0x3f4b42, 0x64404a),
        }[self.kind]
        i = mat == SKIN
        if i.any():
            p = P[i]
            a, b, br = (srgb(x) for x in pal)
            s = mix(a, b, sstep(-0.45, 0.45, f1[i] + 0.35 * f2[i])[:, None])
            s = mix(s, br, (0.65 * sstep(0.12, 0.5, fbm(p, 6, 3, 73)))[:, None])                               # синяки
            vein = sstep(0.86, 0.97, ridged(p + 0.02 * noise(p, 9, 3)[:, None], 13, 2, 21))
            s = mix(s, srgb(0x2f3a3e), (0.5 * vein)[:, None])
            w, cc = self.sores(p)
            sore = sstep(0.34, 0.14, w) * cc
            s = mix(s, srgb(0x5e1f1a), (0.8 * sore)[:, None])
            s = mix(s, srgb(0x8d8460), (0.22 * sstep(0.1, 0.02, np.abs(w - 0.36)) * cc)[:, None])
            q = p - V(*NECK)
            m = mirror(q)
            eye = sstep(0.036, 0.016, length((m - V(0.0325, 0.17, 0.085)) * V(1, 1.15, 1)))
            s = mix(s, srgb(0x2a1a1c), (0.85 * eye)[:, None])                                                  # тени вокруг глаз
            inm = sstep(0.004, -0.004, ellipsoid(q, (0, 0.082, 0.07), (0.036, 0.022, 0.045)))
            s = mix(s, srgb(0x35100e), (0.9 * inm)[:, None])
            for sd in (1, -1):
                h = self.fr[sd][2].local(p)
                tip = sstep(-0.12, -0.17, h[:, 1]) * (np.abs(h[:, 0]) < 0.12) * (np.abs(h[:, 2]) < 0.12)
                s = mix(s, srgb(0x2b2722), (0.6 * tip)[:, None])
            col[i] = s * (1 + 0.16 * f2[i])[:, None]
            rough[i] = 0.62 + 0.14 * f2[i] - 0.12 * sore
        for M, base in ((SHIRT, 0xb4b1a8), (PANTS, 0xa3a29f)):
            i = mat == M
            if not i.any():
                continue
            p = P[i]
            s = np.repeat(srgb(base)[None], i.sum(), 0)
            if M == SHIRT and self.kind == 'walker':
                # клетка на рубашке
                x, y = p[:, 0] + 0.012 * noise(p, 9, 81), p[:, 1] + 0.012 * noise(p, 9, 82)
                pl = 0.5 * (np.sin(x * 2 * np.pi / 0.062) > 0.25) + 0.5 * (np.sin(y * 2 * np.pi / 0.062) > 0.25)
                th = 0.22 * ((np.sin(x * 2 * np.pi / 0.062 + 2.2) > 0.96) | (np.sin(y * 2 * np.pi / 0.062 + 2.2) > 0.96))
                s = s * (1 - 0.42 * pl + th)[:, None]
            dirt = sstep(-0.15, 0.5, f1[i] + 0.5 * f2[i])
            s = mix(s, s * srgb(0x8a7a62) * 1.05, (0.8 * dirt)[:, None])
            low = sstep(0.45, 0.05, p[:, 1])
            s = mix(s, srgb(0x4a4234), (0.6 * low * sstep(-0.4, 0.3, f1[i] + f2[i]))[:, None])
            worn = sstep(0.05, 0.2, cav[i])
            s = s * (1 + 0.16 * worn + 0.07 * f2[i])[:, None]
            col[i], rough[i], reg[i] = s, 0.9 - 0.06 * f2[i], 1
        i = mat == SHOE
        if i.any():
            s = mix(srgb(0x2a2420), srgb(0x5a4e40), sstep(-0.1, 0.5, f1[i] + f2[i])[:, None])
            sole = P[i][:, 1] < 0.024
            s[sole] = srgb(0x1d1b19)
            col[i] = s * (1 + 1.2 * sstep(0.04, 0.2, cav[i]))[:, None]
            rough[i] = 0.66 + 0.15 * f2[i]
        i = mat == BELT
        if i.any():
            p = P[i]
            s = mix(srgb(0x2b1f17), srgb(0x57402c), sstep(-0.2, 0.5, f2[i])[:, None])
            bk = (np.abs(p[:, 0]) < 0.026) & (np.abs(p[:, 1] - 0.985) < 0.022) & (p[:, 2] > 0.06)
            s[bk] = srgb(0x8b8474) * (0.8 + 0.3 * f2[i][bk])[:, None]
            col[i], rough[i] = s * (1 + 1.1 * sstep(0.04, 0.2, cav[i]))[:, None], np.where(bk, 0.4, 0.68)
        i = mat == TEETH
        if i.any():
            y = P[i][:, 1]
            col[i] = mix(srgb(0xd8caa0), srgb(0x6b5433), sstep(-0.2, 0.7, f2[i] + 0.4 * noise(P[i], 200, 5))[:, None])
            rough[i] = 0.42
        i = mat == HAIR
        if i.any():
            h = {'walker': (0x1c1613, 0x3a2c22), 'runner': (0x2a2622, 0x4d453b), 'brute': (0x171514, 0x2c2826)}[self.kind]
            col[i] = mix(srgb(h[0]), srgb(h[1]), (0.5 + 0.5 * noise(P[i], (330, 42, 330), 51))[:, None])
            rough[i] = 0.72
        # кровь: по коже и ткани, гуще в складках; глаза остаются чистыми
        b = chunked(self.blood, P) * np.isin(mat, (SKIN, SHIRT, PANTS, BELT, TEETH, SHOE))
        b = b * np.where(mat == TEETH, 0.28, 0.93)
        bc = mix(srgb(0x4d0c09), srgb(0x1f0505), sstep(-0.3, 0.5, f2 + f1)[:, None])
        # сила окраски ткани: доля самой ткани в смеси с кровью, иначе по краям пятен выходит светлая кайма
        fab = (1 - b) * col.mean(1)
        reg = reg * fab / np.maximum(fab + b * bc.mean(1), 1e-4)
        col = mix(col, bc, b[:, None])
        rough = mix(rough, 0.5 + 0.12 * f2, b * 0.8)
        # затенение целиком вложено в цвет: отдельной карты нет, прямой свет складки тоже не заливает
        col = col * mix(0.2, 1.0, ao ** 1.1)[:, None] * (1 + 0.5 * np.clip(cav, -0.35, 0.25))[:, None]
        i = mat == EYE
        if i.any():
            p = mirror(P[i] - V(*NECK)) - V(*EYE_C)
            r = np.sqrt((p[:, 0] + 0.001) ** 2 + (p[:, 1] + 0.001) ** 2)
            v = sstep(0.8, 0.97, ridged(P[i], 190, 2, 91))
            s = mix(srgb(0xffe9a0), srgb(0xd99a2e), sstep(0.002, 0.0068, r)[:, None])                         # радужка
            s = mix(s, srgb(0xc9b48c) * (1 - 0.45 * v)[:, None] * V(1, 0.85, 0.75), sstep(0.0062, 0.0074, r)[:, None])
            s = mix(s, srgb(0x120804), sstep(0.0034, 0.0022, r)[:, None])
            s = s * mix(0.35, 1.0, sstep(0.25, 0.8, ao[i]))[:, None]
            col[i], rough[i] = s, 0.0
        else:
            rough = np.maximum(rough, 0.3)
        rough = np.where(mat == EYE, 0.0, np.maximum(rough, 0.32))
        c['metal'] = reg * (mat == SHIRT)
        c['red'] = reg * (mat == PANTS)
        return col, rough, reg

    # ---------- куски сетки и веса костей ----------
    def pieces(self):
        """Куски сетки: имя, поле, коробка, шаг, треугольники, плотность текстуры."""
        k = self.kind == 'brute'
        lo, hi = (1.425, 1.462)

        def rim(P):     # высота границы головы и тела растёт от шеи к плечам
            return P[:, 1] - 1.1 * np.maximum(np.sqrt(P[:, 0] ** 2 + (P[:, 2] - 0.0) ** 2) - 0.07, 0)
        wr = lambda P, s: self.fr[s][2].local(P)[:, 1]

        def body(P):
            d = np.maximum(self.coarse(P), rim(P) - hi)
            for s in (1, -1):
                near = length(self.fr[s][2].local(P)) < 0.3
                d = np.maximum(d, np.where(near, -wr(P, s) - 0.012, -9))
            return d
        ext = 0.37 if not k else 0.45
        out = [('head', lambda P: np.maximum(self.coarse(P), lo - rim(P)), (-0.13, lo - 0.02, -0.15), (0.13, 1.80, 0.17), 0.0026, 2600, 2.2),
               ('body', body, (-ext, -0.01, -0.26), (ext, 1.62, 0.62), 0.0058, 3400, 1.0)]
        for s in (1, -1):
            c = self.fr[s][2].child((0, -0.08, 0)).o
            r = 0.135 if not k else 0.17
            out.append((f'hand{s}', lambda P, s=s: np.maximum(self.coarse(P), wr(P, s) - 0.018), tuple(c - r), tuple(c + r), 0.0028, 640, 1.35))
        return out

    BONES = ['hips', 'torso', 'chest', 'neck', 'jaw', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR']

    def bones(self):
        b = [
            ('hips', -1, (0, 0.9, 0), (0, 0, 0)), ('torso', 0, (0, 0, 0), (0, 0, 0)), ('chest', 1, (0, 0.22, 0), (0, 0, 0)),
            ('neck', 2, (NECK[0], NECK[1] - 1.12, NECK[2]), (0, 0, 0)), ('jaw', 3, JAW, (0, 0, 0)),
        ]
        for s, n in ((1, 'L'), (-1, 'R')):
            i = len(b)
            b += [(f'arm{n}', 2, (SH[0] * s, SH[1] - 1.12, SH[2]), (ARM_X, 0, ARM_Z * s)), (f'fore{n}', i, (0, -UP, 0), (ELB_X, 0, 0)), (f'hand{n}', i + 1, (0, -FO, 0), (WR_X, 0, 0))]
        for s, n in ((1, 'L'), (-1, 'R')):
            i = len(b)
            b += [(f'leg{n}', 0, (0.092 * s, 0, 0), (0, 0, 0)), (f'shin{n}', i, (0, -0.42, 0.004), (0, 0, 0)), (f'foot{n}', i + 1, (0, -0.4, -0.016), (0, 0, 0))]
        return b

    def weights(self, P, pid, names):
        W = np.zeros((len(P), 17), F)
        y = P[:, 1]
        # туловище
        t1, t2 = sstep(0.9, 1.02, y), sstep(1.06, 1.22, y)
        rad = np.sqrt(P[:, 0] ** 2 + (P[:, 2] - 0.005) ** 2)
        nk = sstep(1.45, 1.52, y) * np.where(y > 1.56, 1, sstep(0.12, 0.075, rad))
        W[:, 0], W[:, 1], W[:, 2] = 1 - t1, t1 * (1 - t2), t2 * (1 - nk)
        W[:, 3] = nk
        # ноги
        lg = sstep(0.95, 0.84, y)
        side = sstep(-0.018, 0.018, P[:, 0])
        sh, ft = sstep(0.53, 0.43, y), sstep(0.12, 0.07, y)
        W[:, 0] *= 1 - lg
        for j, w in ((11, side), (14, 1 - side)):
            W[:, j], W[:, j + 1], W[:, j + 2] = lg * w * (1 - sh), lg * w * sh * (1 - ft), lg * w * sh * ft
        # руки: по тому, что ближе — ось руки или рёбра
        core = capsule(P, (0, 1.0, -0.005), (0, 1.33, -0.005), 0.12 * self.t, 0.135 * self.t)
        for s, j in ((1, 5), (-1, 8)):
            a, e, h = (f.local(P) for f in self.fr[s])
            da = np.minimum(np.minimum(capsule(a, (0, -0.045, 0), (0, -UP, 0), 0.035), capsule(e, (0, 0, 0), (0, -FO, 0), 0.03)), capsule(h, (0, 0, 0), (0, -0.17, -0.02), 0.045))
            w = sstep(-0.035, 0.05, core - da) * (P[:, 0] * s > 0.02)
            w = w * sstep(1.0, 1.0 - 1e-3, np.where((y < 1.0) & (np.abs(P[:, 2]) < 0.12) & (da > 0.06), 2, 0))
            we, wh = sstep(0.035, -0.035, e[:, 1]), sstep(0.02, -0.02, h[:, 1])
            W *= (1 - w)[:, None]
            W[:, j], W[:, j + 1], W[:, j + 2] = w * (1 - we), w * we * (1 - wh), w * we * wh
        # голова и челюсть
        hd = np.array([names[i] == 'head' for i in pid])
        if hd.any():
            p = P[hd]
            q = p - V(*NECK)
            jw = sstep(0.006, -0.006, np.minimum(self.jaw(p), 9) - self.head(p)) * sstep(-0.005, 0.035, q[:, 2])
            # нижние зубы — к челюсти
            pj = (q - V(*JAW)) @ rot(0.3 if self.kind != 'runner' else 0.42)
            low = (self.teeth(p) < 0.002) & (np.abs(pj[:, 1] + 0.047) < 0.014) & (pj[:, 2] > 0.03) & (q[:, 1] < 0.088)
            jw = np.where(low, 1, jw)
            nkh = nk[hd]
            W[hd] = 0
            W[hd, 2] = 1 - nkh
            W[hd, 3] = nkh * (1 - jw)
            W[hd, 4] = nkh * jw
        for s, j in ((1, 7), (-1, 10)):
            i = np.array([names[q] == f'hand{s}' for q in pid])
            wh = sstep(0.02, -0.02, self.fr[s][2].local(P[i])[:, 1])
            W[i] = 0
            W[i, j], W[i, j - 1] = wh, 1 - wh
        return W


def main():
    kind = sys.argv[1]
    out, size = arg('out', '../models/z'), int(arg('size', 1024))
    z = Zombie(kind)
    t0 = time.time()
    ps, names = [], []
    for name, f, lo, hi, h, tris, dens in z.pieces():
        v, t = mesh_sdf(f, lo, hi, h, tris)
        v, t = open_cuts(z.coarse, v, t)
        ps.append((v, t, dens))
        names.append(name)
        print(f'{kind} {name}: {len(v)} вершин, {len(t)} треугольников, {time.time() - t0:.1f} с', flush=True)
    v, t, uv, pid, util = unwrap(ps, size)
    n = vertex_normals(v, t, pid)
    g = grad(z.coarse, v, 0.003)
    ok = np.einsum('ij,ij->i', n, g) > 0.3
    n[ok] = 0.35 * n[ok] + 0.65 * g[ok]
    n /= length(n)[:, None]
    print(f'{kind}: развёртка {len(v)} вершин, {len(t)} тр., заполнение {util:.2f}', flush=True)
    tex = bake(z, v, t, n, uv, size, 0.0009, 0.02, lambda s: print(kind, s, flush=True))
    b = write_bin(f'{out}-{kind}.bin', v, t, n, uv, {'body': [0, len(t) * 3]}, top4(z.weights(v, pid, names)),
                  dict(bones=[[n_, p, [round(float(x), 5) for x in o], [round(float(x), 5) for x in r]] for n_, p, o, r in z.bones()]))
    a = save_webp(f'{out}-{kind}-a.webp', tex['albedo'], 82)
    nn = save_webp(f'{out}-{kind}-n.webp', tex['normal'], 80)
    o = save_webp(f'{out}-{kind}-o.webp', tex['orm'], 80, size // 2)
    print(f'{kind}: сетка {b // 1024} КБ, цвет {a // 1024}, нормали {nn // 1024}, ORM {o // 1024} КБ; всего {time.time() - t0:.0f} с', flush=True)


if __name__ == '__main__':
    main()
