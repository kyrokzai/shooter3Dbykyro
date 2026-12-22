// Подстройка под телефон и комнату: разрешение 3D-слоя по частоте кадров и свет по картинке с камеры.

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// Держит 60 кадров/с: если телефон не успевает, снижает разрешение 3D-слоя, если есть запас — возвращает.
// Когда снижение не помогает (упёрлись не в видеочип или стоит ограничение 30 кадров/с), отменяет его.
export class Governor {
  constructor({ min = 0.55, step = 0.15, slow = 21, fast = 18.2, size = 45 } = {}) {
    Object.assign(this, { min, step, slow, fast, size });
    this.scale = 1;
    this.frames = [];
    this.bad = 0;
    this.good = 0;
    this.trial = null;       // проверяем, помогло ли снижение
    this.holdDown = 0;       // сколько окон не снижать
    this.holdUp = 0;         // сколько окон не поднимать
  }

  // ms — время между кадрами. Возвращает true, если scale изменился
  tick(ms) {
    if (!(ms > 0) || ms > 150) return false;   // вкладку сворачивали
    this.frames.push(ms);
    if (this.frames.length < this.size) return false;
    const m = median(this.frames);
    this.frames.length = 0;
    this.holdDown = Math.max(0, this.holdDown - 1);
    this.holdUp = Math.max(0, this.holdUp - 1);

    if (this.trial) {
      const t = this.trial;
      this.trial = null;
      if (m > t.before * 0.93) { this.holdDown = 30; this.bad = 0; return this._set(t.from); }
      this.holdUp = 40;
    }
    if (m > this.slow) { this.bad++; this.good = 0; } else if (m < this.fast) { this.good++; this.bad = 0; } else { this.good = this.bad = 0; }
    if (this.bad >= 2 && !this.holdDown && this.scale > this.min) {
      this.bad = 0;
      this.trial = { before: m, from: this.scale };
      return this._set(this.scale - this.step);
    }
    if (this.good >= 8 && !this.holdUp && this.scale < 1) {
      this.good = 0;
      return this._set(this.scale + this.step);
    }
    return false;
  }

  _set(v) {
    const s = Math.round(Math.max(this.min, Math.min(1, v)) * 100) / 100;
    if (s === this.scale) return false;
    this.scale = s;
    return true;
  }
}

const LIN = new Float32Array(256).map((_, i) => ((i / 255) <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Свет комнаты по уменьшенному кадру (RGBA, w×h): сила, оттенок и с какой стороны светлее
export function roomLight(data, w, h) {
  let r = 0, g = 0, b = 0, left = 0, right = 0;
  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++, o += 4) {
      const R = LIN[data[o]], G = LIN[data[o + 1]], B = LIN[data[o + 2]];
      r += R; g += G; b += B;
      const l = 0.21 * R + 0.72 * G + 0.07 * B;
      if (x < w / 2) left += l; else right += l;
    }
  }
  const n = w * h, lum = (left + right) / n;
  if (lum < 1e-4) return { k: 0.4, tint: [1, 1, 1], side: 0 };
  // оттенок берём наполовину: крупный цветной предмет в кадре — ещё не цвет света
  const t = [r, g, b].map((c) => clamp(1 + (c / n / lum - 1) * 0.5, 0.78, 1.25));
  return { k: clamp((lum / 0.17) ** 0.65, 0.4, 1.3), tint: t, side: clamp((right - left) / (right + left), -0.6, 0.6) };
}

export class RoomLight {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 24; this.canvas.height = 14;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.next = 0;
    this.goal = { k: 1, tint: [1, 1, 1], side: 0 };
    this.now = { k: 1, tint: [1, 1, 1], side: 0 };
    this.first = true;
  }

  // Раз в кадр; сам кадр камеры читается раз в 0,6 с. Возвращает текущий сглаженный свет
  update(video, t, dt) {
    if (t >= this.next && video.videoWidth) {
      this.next = t + 600;
      try {
        const { width: w, height: h } = this.canvas;
        this.ctx.drawImage(video, 0, 0, w, h);
        this.goal = roomLight(this.ctx.getImageData(0, 0, w, h).data, w, h);
      } catch { /* кадр ещё не готов */ }
    }
    const a = this.first && this.next ? 1 : 1 - Math.exp(-dt * 2.2), n = this.now, g = this.goal;
    this.first = false;
    n.k += (g.k - n.k) * a;
    n.side += (g.side - n.side) * a;
    for (let i = 0; i < 3; i++) n.tint[i] += (g.tint[i] - n.tint[i]) * a;
    return n;
  }
}
