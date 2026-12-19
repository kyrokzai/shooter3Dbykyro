// «Цветовая подпись» одежды: грубая HSV-гистограмма торса.
// Нужна, чтобы при 3+ игроках понять, в кого именно попали.
import { pointInPolygon } from './body.js';

const HUE_BINS = 12;
const CHROMA = HUE_BINS * 2;      // 12 оттенков × 2 уровня насыщенности
export const BINS = CHROMA + 4;   // + чёрный, тёмно-серый, светло-серый, белый

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

export function binOf(r, g, b) {
  const [h, s, v] = rgbToHsv(r, g, b);
  if (v < 0.16) return CHROMA;                       // чёрный
  if (s < 0.22 || v < 0.26) return CHROMA + (v < 0.42 ? 1 : v < 0.72 ? 2 : 3);
  const hb = Math.floor(h / (360 / HUE_BINS)) % HUE_BINS;
  return hb * 2 + (s < 0.5 ? 0 : 1);
}

function smooth(hist) {
  const out = new Array(BINS).fill(0);
  for (let i = 0; i < CHROMA; i++) {
    const hb = i >> 1, sb = i & 1;
    const w = hist[i];
    if (!w) continue;
    out[i] += w * 0.6;
    out[((hb + 1) % HUE_BINS) * 2 + sb] += w * 0.12;
    out[((hb + HUE_BINS - 1) % HUE_BINS) * 2 + sb] += w * 0.12;
    out[hb * 2 + (1 - sb)] += w * 0.16;
  }
  for (let i = 0; i < 4; i++) {
    const w = hist[CHROMA + i];
    if (!w) continue;
    out[CHROMA + i] += w * 0.8;
    if (i > 0) out[CHROMA + i - 1] += w * 0.1; else out[CHROMA + i] += w * 0.1;
    if (i < 3) out[CHROMA + i + 1] += w * 0.1; else out[CHROMA + i] += w * 0.1;
  }
  return out;
}

const hex = (r, g, b) => '#' + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');

// data: Uint8ClampedArray RGBA, w×h; poly — в координатах этого изображения
export function computeSignature(data, w, h, poly) {
  if (!poly || poly.length < 3) return null;
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(w - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)));
  if (x1 <= x0 || y1 <= y0) return null;
  const area = (x1 - x0) * (y1 - y0);
  const step = Math.max(1, Math.floor(Math.sqrt(area / 1600)));
  const hist = new Array(BINS).fill(0);
  const sums = Array.from({ length: BINS }, () => [0, 0, 0]);
  let n = 0;
  for (let y = y0; y <= y1; y += step) {
    for (let x = x0; x <= x1; x += step) {
      if (!pointInPolygon(x, y, poly)) continue;
      const i = (y * w + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const k = binOf(r, g, b);
      hist[k]++;
      sums[k][0] += r; sums[k][1] += g; sums[k][2] += b;
      n++;
    }
  }
  if (n < 25) return null;
  const sm = smooth(hist.map((c) => c / n));
  const total = sm.reduce((a, b) => a + b, 0) || 1;
  const norm = sm.map((v) => Math.round((v / total) * 1000) / 1000);
  const swatches = hist
    .map((c, k) => ({ c, k }))
    .filter((o) => o.c / n > 0.08)
    .sort((a, b) => b.c - a.c)
    .slice(0, 3)
    .map((o) => hex(sums[o.k][0] / o.c, sums[o.k][1] / o.c, sums[o.k][2] / o.c));
  return { hist: norm, swatches, n };
}

// Коэффициент Бхаттачарии: 1 — одинаковые, 0 — ничего общего
export function similarity(a, b) {
  if (!a || !b) return 0;
  const ha = a.hist || a, hb = b.hist || b;
  let s = 0;
  for (let i = 0; i < BINS; i++) s += Math.sqrt((ha[i] || 0) * (hb[i] || 0));
  return s;
}

// candidates: [{uid, sig}]. Возвращает {uid, sim, margin} лучшего совпадения.
export function identify(sig, candidates) {
  let best = null, second = 0;
  for (const c of candidates) {
    const sim = c.sig ? similarity(sig, c.sig) : 0.3;
    if (!best || sim > best.sim) { if (best) second = Math.max(second, best.sim); best = { uid: c.uid, sim }; }
    else second = Math.max(second, sim);
  }
  if (best) best.margin = best.sim - second;
  return best;
}
