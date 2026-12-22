// Распознавание людей в кадре (MediaPipe Pose Landmarker), всё на устройстве.
// Детекция идёт по видимой на экране области (с учётом зума прицела),
// поэтому координаты кадра детекции = координаты экрана, а прицел = центр кадра.
// Нейросеть работает в отдельном потоке; если он не завёлся или замолчал — в основном.
import { buildBody, pickTarget, torsoSamplePoly } from './body.js';
import { computeSignature } from './signature.js';
import { createLandmarker, WASM_DIR } from './landmarker.js';
import { modelUrl } from './files.js';

const MODEL_URL = modelUrl('pose_landmarker_lite.task');
const SIZES = { wasm: 13_800_000, model: 5_780_000 };
// Детекция всегда идёт по всему видимому кадру без зума: детектору позы нужна голова в кадре,
// а при зуме прицела человек вблизи в кадр не помещается. Зум — только визуальный.
const MAX_DET_ZOOM = 1;
const WORKER_INIT_MS = 20000, WORKER_SILENT_MS = 4000;

async function fetchWithProgress(url, expected, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  if (!res.body || !res.body.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onBytes(buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(got);
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

export class Detector {
  constructor() {
    this.landmarker = null;   // в основном потоке
    this.worker = null;       // или в отдельном
    this.allowWorker = true;
    this.delegate = null;
    // два кадра: по одному уже есть ответ (из него берутся цвета одежды), второй ждёт ответа
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.back = document.createElement('canvas');
    this.backCtx = this.back.getContext('2d');
    this.pending = null;
    this.arrived = false;
    this.frameId = 0;
    this.bodies = [];
    this.time = 0;
    this.lastRun = 0;
    this.lastTs = 1;   // 1 занята проверочным кадром
    this.interval = 70;
    this.cost = 30;
    this.rhythm = 0;
    this.frameW = 0;
    this.frameH = 0;
    this.errors = 0;
    this.runs = 0;
    this.viewZoom = 1;
    this.detZoom = 1;
  }

  get ready() { return !!(this.landmarker || this.worker); }

  async init(onProgress = () => {}) {
    if (this.ready) return;
    let wasmGot = 0, modelGot = 0;
    const report = () => onProgress(Math.min(1, (wasmGot + modelGot) / (SIZES.wasm + SIZES.model)));
    // Прогреваем HTTP-кэш wasm (MediaPipe потом возьмёт его из кэша) и качаем модель с прогрессом
    const [, model] = await Promise.all([
      fetchWithProgress(`${WASM_DIR}/vision_wasm_internal.wasm`, SIZES.wasm, (n) => { wasmGot = n; report(); }).catch(() => null),
      fetchWithProgress(MODEL_URL, SIZES.model, (n) => { modelGot = n; report(); }),
    ]);
    if (this.allowWorker && typeof Worker === 'function' && typeof createImageBitmap === 'function') {
      try { await this._startWorker(model); } catch (e) { console.warn('Распознавание в отдельном потоке недоступно:', e.message); }
    }
    if (!this.worker) await this._startLocal(model);
    onProgress(1);
  }

  async _startLocal(model) {
    const r = await createLandmarker(model);
    this.landmarker = r.landmarker;
    this.delegate = r.delegate;
  }

  _startWorker(model) {
    return new Promise((ok, fail) => {
      const w = new Worker(new URL('detector-worker.js', import.meta.url));
      const stop = (msg) => { clearTimeout(timer); w.terminate(); fail(new Error(msg)); };
      const timer = setTimeout(() => stop('долгий запуск'), WORKER_INIT_MS);
      w.onerror = (e) => stop(e.message || 'ошибка запуска');
      w.onmessage = ({ data }) => {
        if (data.type !== 'ready') { stop(data.error || 'ошибка запуска'); return; }
        clearTimeout(timer);
        this.worker = w;
        this.delegate = `${data.delegate}, поток`;
        w.onerror = () => this._leaveWorker();
        w.onmessage = (e) => this._onWorker(e.data);
        ok();
      };
      const copy = model.slice().buffer;
      w.postMessage({ type: 'init', model: copy }, [copy]);
    });
  }

  // Поток замолчал или упал посреди игры: дальше считаем в основном
  async _leaveWorker() {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.pending = null;
    try {
      const r = await fetch(MODEL_URL);
      await this._startLocal(new Uint8Array(await r.arrayBuffer()));
    } catch (e) { console.error(e); }
  }

  _onWorker(m) {
    const p = this.pending;
    if (!p || m.id !== p.id) return;
    this.pending = null;
    if (m.type !== 'people') { if (++this.errors > 5) this._leaveWorker(); return; }
    this.errors = 0;
    const people = [], d = m.data;
    for (let o = 0; o < d.length;) {
      const lm = [];
      for (let i = 0; i < m.points; i++, o += 4) lm.push({ x: d[o], y: d[o + 1], z: d[o + 2], visibility: d[o + 3] });
      people.push(lm);
    }
    [this.canvas, this.back, this.ctx, this.backCtx] = [this.back, this.canvas, this.backCtx, this.ctx];
    this.cost = this.cost * 0.8 + m.cost * 0.2;
    this.interval = Math.min(160, Math.max(50, this.cost * 1.3));
    this._accept(people, p);
    this.arrived = true;
  }

  _accept(people, f) {
    // сколько прожили прошлые данные до замены: сразу растёт, спадает плавно; паузы не считаются
    const lived = performance.now() - this.time;
    if (lived < 3000) this.rhythm = Math.max(lived, this.rhythm * 0.8 + lived * 0.2);
    this.bodies = people.map((lm) => buildBody(lm, f.W, f.H)).filter(Boolean);
    this.frameW = f.W;
    this.frameH = f.H;
    this.viewZoom = f.zoom;
    this.detZoom = f.detZoom;
    this.time = f.now;
    this.runs++;
  }

  nextTs(now) {
    const ts = Math.max(Math.round(now), this.lastTs + 1);
    this.lastTs = ts;
    return ts;
  }

  // Видимая на экране часть видео (object-fit: cover + зум)
  static crop(vw, vh, viewW, viewH, zoom = 1) {
    const s = Math.max(viewW / vw, viewH / vh) * zoom;
    const cw = viewW / s, ch = viewH / s;
    return { sx: (vw - cw) / 2, sy: (vh - ch) / 2, cw, ch };
  }

  // Раз в кадр. true — появились новые данные о людях
  step(video, viewW, viewH, zoom, now, force = false) {
    if (!this.ready || !video.videoWidth || !viewW || !viewH) return false;
    const news = this.arrived;
    this.arrived = false;
    if (this.pending) {
      if (performance.now() - this.pending.sent > WORKER_SILENT_MS) this._leaveWorker();
      return news;
    }
    if (!force && now - this.lastRun < this.interval) return news;
    this.lastRun = now;
    const detZoom = Math.min(zoom, MAX_DET_ZOOM);
    const { sx, sy, cw, ch } = Detector.crop(video.videoWidth, video.videoHeight, viewW, viewH, detZoom);
    const long = 480;
    const W = viewW >= viewH ? long : Math.round((long * viewW) / viewH);
    const H = viewW >= viewH ? Math.round((long * viewH) / viewW) : long;
    const f = { W, H, zoom, detZoom, now };
    const [canvas, ctx] = this.worker ? [this.back, this.backCtx] : [this.canvas, this.ctx];
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.drawImage(video, sx, sy, cw, ch, 0, 0, W, H);

    if (this.worker) {
      const id = ++this.frameId, ts = this.nextTs(now), w = this.worker;
      this.pending = { ...f, id, sent: performance.now() };
      createImageBitmap(canvas).then((image) => {
        if (this.worker === w) w.postMessage({ type: 'frame', id, ts, image }, [image]); else image.close();
      }, () => { if (this.pending && this.pending.id === id) { this.pending = null; if (++this.errors > 5) this._leaveWorker(); } });
      return news;
    }

    const t0 = performance.now();
    let res;
    try {
      res = this.landmarker.detectForVideo(canvas, this.nextTs(now));
    } catch (e) {
      this.errors++;
      return false;
    }
    this.cost = this.cost * 0.8 + (performance.now() - t0) * 0.2;
    this.interval = Math.min(160, Math.max(55, this.cost * 2.2));
    this._accept(res.landmarks || [], f);
    return true;
  }

  // Данные ещё свежие? На слабом телефоне они приходят реже, поэтому срок считается от их обычного ритма
  fresh(maxAge = 400) { return performance.now() - this.time <= Math.max(maxAge, Math.min(1500, this.rhythm * 1.2 + 60)); }

  // Кто под прицелом (центр кадра). tolFrac — допуск в долях высоты кадра.
  targetAtCenter(tolFrac = 0.015, maxAge = 400) { return this.targetAt(0.5, 0.5, tolFrac, maxAge); }

  // nx, ny — точка в долях экрана (0..1)
  targetAt(nx, ny, tolFrac = 0.015, maxAge = 400) {
    if (!this.fresh(maxAge) || !this.bodies.length) return null;
    const k = this.viewZoom / this.detZoom;
    const fx = 0.5 + (nx - 0.5) / k, fy = 0.5 + (ny - 0.5) / k;
    return pickTarget(this.bodies, this.frameW * fx, this.frameH * fy, (this.frameH * tolFrac) / k);
  }

  // Цветовая подпись одежды человека из последнего кадра
  signatureOf(body) {
    const poly = torsoSamplePoly(body);
    if (!poly || !this.frameW) return null;
    try {
      const img = this.ctx.getImageData(0, 0, this.frameW, this.frameH);
      return computeSignature(img.data, this.frameW, this.frameH, poly);
    } catch {
      return null;
    }
  }

  // Подписи для всех людей в кадре разом (один getImageData)
  signaturesAll() {
    if (!this.bodies.length || !this.frameW) return [];
    let img;
    try { img = this.ctx.getImageData(0, 0, this.frameW, this.frameH); } catch { return []; }
    return this.bodies.map((b) => computeSignature(img.data, this.frameW, this.frameH, torsoSamplePoly(b)));
  }

  // Точка кадра детекции -> пиксели экрана при текущем зуме экрана
  toView(p, viewW, viewH, zoomNow = this.viewZoom) {
    const k = zoomNow / this.detZoom;
    return { x: viewW / 2 + (p.x / this.frameW - 0.5) * viewW * k, y: viewH / 2 + (p.y / this.frameH - 0.5) * viewH * k };
  }

  close() {
    try { this.landmarker && this.landmarker.close(); } catch {}
    this.landmarker = null;
    if (this.worker) { this.worker.terminate(); this.worker = null; this.pending = null; }
  }
}
