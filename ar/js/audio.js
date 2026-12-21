// Звуки синтезируются на лету (WebAudio) — без аудиофайлов.
export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noise = null;
    this.enabled = true;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      // «заглушка» после вспышки: всё звучит как через вату
      this.muffle = this.ctx.createBiquadFilter();
      this.muffle.type = 'lowpass';
      this.muffle.frequency.value = 20000;
      this.muffle.Q.value = 0.5;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.master.connect(this.muffle).connect(comp).connect(this.ctx.destination);
      // звон в ушах идёт мимо заглушки
      this.ring = this.ctx.createGain();
      this.ring.gain.value = 1;
      this.ring.connect(comp);
      const len = this.ctx.sampleRate * 1.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  get ok() { return this.enabled && this.ctx && this.ctx.state === 'running'; }

  noiseBurst({ t = 0, dur = 0.2, gain = 0.5, type = 'lowpass', freq = 2000, freqEnd = null, q = 0.7, attack = 0.002, out = null }) {
    const c = this.ctx, now = c.currentTime + t;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, now);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, now + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(f).connect(g).connect(out || this.master);
    src.start(now, Math.random() * 0.5);
    src.stop(now + dur + 0.05);
  }

  tone({ t = 0, dur = 0.15, gain = 0.3, type = 'sine', freq = 440, freqEnd = null, attack = 0.003, out = null }) {
    const c = this.ctx, now = c.currentTime + t;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, now);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, now + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g).connect(out || this.master);
    o.start(now);
    o.stop(now + dur + 0.05);
  }

  shot(id) {
    if (!this.ok) return;
    if (id === 'sniper') {
      this.noiseBurst({ dur: 0.08, gain: 1.0, type: 'highpass', freq: 1200, attack: 0.001 });
      this.noiseBurst({ dur: 0.9, gain: 0.75, freq: 1800, freqEnd: 140, attack: 0.002 });
      this.tone({ dur: 0.35, gain: 0.7, freq: 110, freqEnd: 38 });
      this.noiseBurst({ t: 0.45, dur: 0.12, gain: 0.12, type: 'bandpass', freq: 2600, q: 4 });
      this.noiseBurst({ t: 0.62, dur: 0.1, gain: 0.12, type: 'bandpass', freq: 1900, q: 4 });
    } else if (id === 'pistol') {
      this.noiseBurst({ dur: 0.05, gain: 0.8, type: 'highpass', freq: 1800, attack: 0.001 });
      this.noiseBurst({ dur: 0.28, gain: 0.55, freq: 2600, freqEnd: 300 });
      this.tone({ dur: 0.12, gain: 0.45, freq: 180, freqEnd: 60 });
    } else {
      this.noiseBurst({ dur: 0.04, gain: 0.75, type: 'highpass', freq: 1500, attack: 0.001 });
      this.noiseBurst({ dur: 0.22, gain: 0.6, freq: 2200, freqEnd: 220 });
      this.tone({ dur: 0.14, gain: 0.5, freq: 140, freqEnd: 45 });
    }
  }

  dry() { if (this.ok) this.noiseBurst({ dur: 0.04, gain: 0.25, type: 'bandpass', freq: 3200, q: 3 }); }

  reload(dur) {
    if (!this.ok) return;
    this.noiseBurst({ t: 0.05, dur: 0.06, gain: 0.3, type: 'bandpass', freq: 1500, q: 3 });
    this.noiseBurst({ t: dur * 0.55, dur: 0.07, gain: 0.35, type: 'bandpass', freq: 2200, q: 3 });
    this.noiseBurst({ t: dur * 0.85, dur: 0.09, gain: 0.35, type: 'bandpass', freq: 2800, q: 2 });
  }

  swap() { if (this.ok) this.noiseBurst({ dur: 0.12, gain: 0.18, type: 'bandpass', freq: 900, q: 1.5 }); }

  hit() { if (this.ok) this.tone({ dur: 0.07, gain: 0.22, type: 'square', freq: 1650, freqEnd: 1400 }); }

  headshot() {
    if (!this.ok) return;
    this.tone({ dur: 0.18, gain: 0.25, type: 'triangle', freq: 2100 });
    this.tone({ t: 0.03, dur: 0.22, gain: 0.18, type: 'sine', freq: 3150 });
  }

  kill() {
    if (!this.ok) return;
    this.tone({ dur: 0.12, gain: 0.25, type: 'triangle', freq: 880 });
    this.tone({ t: 0.1, dur: 0.25, gain: 0.25, type: 'triangle', freq: 1320 });
  }

  hurt() {
    if (!this.ok) return;
    this.tone({ dur: 0.22, gain: 0.5, freq: 95, freqEnd: 50 });
    this.noiseBurst({ dur: 0.18, gain: 0.25, freq: 700, freqEnd: 200 });
  }

  death() {
    if (!this.ok) return;
    this.tone({ dur: 0.9, gain: 0.4, type: 'sawtooth', freq: 220, freqEnd: 55 });
    this.noiseBurst({ dur: 0.8, gain: 0.2, freq: 900, freqEnd: 120 });
  }

  respawn() {
    if (!this.ok) return;
    this.noiseBurst({ dur: 0.5, gain: 0.25, type: 'bandpass', freq: 400, freqEnd: 3000, q: 1.2, attack: 0.25 });
  }

  click() { if (this.ok) this.tone({ dur: 0.05, gain: 0.12, type: 'triangle', freq: 1200 }); }

  // ---------- нож и гранаты ----------
  knifeSwing() {
    if (!this.ok) return;
    this.noiseBurst({ t: 0.12, dur: 0.16, gain: 0.32, type: 'bandpass', freq: 900, freqEnd: 3800, q: 1.3, attack: 0.05 });
  }

  knifeHit() {
    if (!this.ok) return;
    this.noiseBurst({ dur: 0.09, gain: 0.55, freq: 900, freqEnd: 200 });
    this.tone({ dur: 0.12, gain: 0.35, freq: 160, freqEnd: 70 });
  }

  pin() {
    if (!this.ok) return;
    this.tone({ dur: 0.05, gain: 0.16, type: 'triangle', freq: 2600, freqEnd: 2300 });
    this.noiseBurst({ t: 0.04, dur: 0.05, gain: 0.14, type: 'bandpass', freq: 4200, q: 4 });
  }

  throwNade() {
    if (!this.ok) return;
    this.noiseBurst({ dur: 0.22, gain: 0.25, type: 'bandpass', freq: 600, freqEnd: 1800, q: 1, attack: 0.06 });
    this.tone({ t: 0.02, dur: 0.06, gain: 0.08, type: 'triangle', freq: 1900 }); // отлетевшая скоба
  }

  bounce(vol = 1) {
    if (!this.ok) return;
    this.tone({ dur: 0.07, gain: 0.12 * vol, type: 'square', freq: 520 + Math.random() * 120, freqEnd: 300 });
    this.noiseBurst({ dur: 0.05, gain: 0.12 * vol, type: 'bandpass', freq: 2400, q: 3 });
  }

  // Хлопок вспышки на расстоянии (0..1 — громкость по близости)
  flashbang(vol = 1) {
    if (!this.ok) return;
    const v = Math.max(0.25, Math.min(1, vol));
    this.noiseBurst({ dur: 0.06, gain: 1.0 * v, type: 'highpass', freq: 900, attack: 0.001 });
    this.noiseBurst({ dur: 1.1, gain: 0.8 * v, freq: 2600, freqEnd: 90, attack: 0.002 });
    this.tone({ dur: 0.45, gain: 0.7 * v, freq: 90, freqEnd: 32 });
  }

  // Ослепление: хлопок, затем звон в ушах и приглушённый мир на dur секунд
  deafen(k, dur) {
    if (!this.ok) return;
    const c = this.ctx, now = c.currentTime;
    this.flashbang(1);
    const f = this.muffle.frequency;
    f.cancelScheduledValues(now);
    f.setValueAtTime(Math.max(260, 900 - 600 * k), now + 0.05);
    f.setValueAtTime(Math.max(260, 900 - 600 * k), now + dur * 0.55);
    f.exponentialRampToValueAtTime(20000, now + dur + 0.6);
    this.tone({ t: 0.04, dur: dur + 0.4, gain: 0.05 + 0.07 * k, freq: 3650, attack: 0.08, out: this.ring });
    this.tone({ t: 0.04, dur: dur * 0.7, gain: 0.025 * k, freq: 5100, attack: 0.1, out: this.ring });
  }

  smokePop() {
    if (!this.ok) return;
    this.noiseBurst({ dur: 0.12, gain: 0.35, freq: 1400, freqEnd: 300 });
    this.noiseBurst({ t: 0.05, dur: 2.6, gain: 0.16, type: 'highpass', freq: 2600, freqEnd: 1600, attack: 0.25 });
  }

  nadeWarn() {
    if (!this.ok) return;
    this.tone({ dur: 0.09, gain: 0.2, type: 'square', freq: 1250 });
    this.tone({ t: 0.14, dur: 0.09, gain: 0.2, type: 'square', freq: 1250 });
  }

  // ---------- зомби ----------
  // Узел со смещением звука влево/вправо (−1..1): слышно, с какой стороны зомби
  panOut(pan = 0) {
    const c = this.ctx;
    if (!c.createStereoPanner) return this.master;
    const p = c.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(this.master);
    setTimeout(() => { try { p.disconnect(); } catch {} }, 2500);
    return p;
  }

  // Хрип зомби: vol 0..1 — по близости, pitch — ниже у громилы, выше у бегуна
  groan(pan = 0, vol = 1, pitch = 1) {
    if (!this.ok) return;
    const out = this.panOut(pan);
    const v = Math.max(0.12, Math.min(1, vol));
    const f = (62 + Math.random() * 26) * pitch;
    const dur = 0.55 + Math.random() * 0.5;
    this.tone({ dur, gain: 0.2 * v, type: 'sawtooth', freq: f, freqEnd: f * (0.72 + Math.random() * 0.5), attack: 0.08, out });
    this.tone({ dur: dur * 0.9, gain: 0.1 * v, type: 'square', freq: f * 1.51, freqEnd: f * 1.2, attack: 0.1, out });
    this.noiseBurst({ dur, gain: 0.16 * v, type: 'bandpass', freq: 520 * pitch, freqEnd: 300 * pitch, q: 2.2, attack: 0.12, out });
  }

  // Замах перед ударом: короткий рык
  snarl(pan = 0, pitch = 1) {
    if (!this.ok) return;
    const out = this.panOut(pan);
    this.tone({ dur: 0.3, gain: 0.26, type: 'sawtooth', freq: 120 * pitch, freqEnd: 210 * pitch, attack: 0.03, out });
    this.noiseBurst({ dur: 0.28, gain: 0.22, type: 'bandpass', freq: 900 * pitch, freqEnd: 1600 * pitch, q: 1.6, attack: 0.04, out });
  }

  zombieDown(pan = 0, pitch = 1) {
    if (!this.ok) return;
    const out = this.panOut(pan);
    this.tone({ dur: 0.4, gain: 0.26, type: 'sawtooth', freq: 150 * pitch, freqEnd: 48 * pitch, attack: 0.01, out });
    this.noiseBurst({ t: 0.32, dur: 0.16, gain: 0.3, freq: 480, freqEnd: 110, out });
    this.tone({ t: 0.32, dur: 0.16, gain: 0.3, freq: 82, freqEnd: 40, out });
  }

  rise(pan = 0) {
    if (!this.ok) return;
    this.noiseBurst({ dur: 0.7, gain: 0.14, type: 'bandpass', freq: 240, freqEnd: 700, q: 0.9, attack: 0.2, out: this.panOut(pan) });
  }

  waveStart() {
    if (!this.ok) return;
    this.tone({ dur: 1.5, gain: 0.3, type: 'sawtooth', freq: 55, freqEnd: 49, attack: 0.3 });
    this.tone({ dur: 1.3, gain: 0.14, type: 'triangle', freq: 110, freqEnd: 165, attack: 0.5 });
    this.noiseBurst({ dur: 1.3, gain: 0.1, type: 'bandpass', freq: 300, freqEnd: 1200, q: 1.5, attack: 0.6 });
  }

  waveClear() {
    if (!this.ok) return;
    this.tone({ dur: 0.16, gain: 0.22, type: 'triangle', freq: 660 });
    this.tone({ t: 0.13, dur: 0.16, gain: 0.22, type: 'triangle', freq: 880 });
    this.tone({ t: 0.26, dur: 0.4, gain: 0.24, type: 'triangle', freq: 1320 });
  }
}

export const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };

// Отклик на важные события (в вас попали, гибель, вспышка). Android — вибрация.
// iPhone: Safari не умеет вибрировать, но с iOS 17.4 переключатель <input type=checkbox switch>
// даёт системный «тик» при нажатии. Это неофициальный приём: на части версий iOS может не сработать.
const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
const touchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
let tickEl = null;
function iosTick() {
  try {
    if (!tickEl) {
      tickEl = document.createElement('label');
      tickEl.setAttribute('aria-hidden', 'true');
      tickEl.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;z-index:-1';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.setAttribute('switch', '');
      inp.tabIndex = -1;
      tickEl.appendChild(inp);
      document.body.appendChild(tickEl);
    }
    tickEl.click();
    // нажатие переводит фокус на скрытый переключатель — возвращаем
    const inp = tickEl.firstChild;
    if (document.activeElement === inp) inp.blur();
  } catch {}
}
export function buzz(p) {
  if (canVibrate) { vibrate(p); return; }
  if (!touchDevice) return;
  const pulses = Math.min(3, Array.isArray(p) ? Math.ceil(p.length / 2) : 1);
  for (let i = 0; i < pulses; i++) setTimeout(iosTick, i * 110);
}
