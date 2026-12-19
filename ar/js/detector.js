// Распознавание людей в кадре (MediaPipe Pose Landmarker), всё на устройстве.
// Детекция идёт по видимой на экране области (с учётом зума прицела),
// поэтому координаты кадра детекции = координаты экрана, а прицел = центр кадра.
import { buildBody, pickTarget, torsoSamplePoly } from './body.js';
import { computeSignature } from './signature.js';

const ROOT = new URL('..', import.meta.url);
const WASM_DIR = new URL('vendor/mediapipe/wasm', ROOT).href;
const MODEL_URL = new URL('models/pose_landmarker_lite.task', ROOT).href;
const SIZES = { wasm: 13_800_000, model: 5_780_000 };
// Детекция всегда идёт по всему видимому кадру без зума: детектору позы нужна голова в кадре,
// а при зуме прицела человек вблизи в кадр не помещается. Зум — только визуальный.
const MAX_DET_ZOOM = 1;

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
    this.landmarker = null;
    this.delegate = null;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.bodies = [];
    this.time = 0;
    this.lastRun = 0;
    this.lastTs = 0;
    this.interval = 70;
    this.cost = 30;
    this.frameW = 0;
    this.frameH = 0;
    this.errors = 0;
    this.runs = 0;
    this.viewZoom = 1;
    this.detZoom = 1;
  }

  get ready() { return !!this.landmarker; }

  async init(onProgress = () => {}) {
    if (this.landmarker) return;
    let wasmGot = 0, modelGot = 0;
    const report = () => onProgress(Math.min(1, (wasmGot + modelGot) / (SIZES.wasm + SIZES.model)));
    // Прогреваем HTTP-кэш wasm (MediaPipe потом возьмёт его из кэша) и качаем модель с прогрессом
    const [, model] = await Promise.all([
      fetchWithProgress(`${WASM_DIR}/vision_wasm_internal.wasm`, SIZES.wasm, (n) => { wasmGot = n; report(); }).catch(() => null),
      fetchWithProgress(MODEL_URL, SIZES.model, (n) => { modelGot = n; report(); }),
    ]);
    const { FilesetResolver, PoseLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
    const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
    let lastErr = null;
    for (const delegate of ['GPU', 'CPU']) {
      try {
        this.landmarker = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate },
          runningMode: 'VIDEO',
          numPoses: 4,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
        this.delegate = delegate;
        // пробный прогон — на некоторых устройствах GPU падает только при первом кадре
        this.canvas.width = 64; this.canvas.height = 64;
        this.ctx.fillRect(0, 0, 64, 64);
        this.landmarker.detectForVideo(this.canvas, this.nextTs(performance.now()));
        break;
      } catch (e) {
        lastErr = e;
        try { this.landmarker && this.landmarker.close(); } catch {}
        this.landmarker = null;
      }
    }
    if (!this.landmarker) throw lastErr || new Error('pose init failed');
    onProgress(1);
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

  step(video, viewW, viewH, zoom, now, force = false) {
    if (!this.landmarker || !video.videoWidth || !viewW || !viewH) return false;
    if (!force && now - this.lastRun < this.interval) return false;
    this.lastRun = now;
    const detZoom = Math.min(zoom, MAX_DET_ZOOM);
    const { sx, sy, cw, ch } = Detector.crop(video.videoWidth, video.videoHeight, viewW, viewH, detZoom);
    const long = 480;
    const W = viewW >= viewH ? long : Math.round((long * viewW) / viewH);
    const H = viewW >= viewH ? Math.round((long * viewH) / viewW) : long;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.ctx.drawImage(video, sx, sy, cw, ch, 0, 0, W, H);
    const t0 = performance.now();
    let res;
    try {
      res = this.landmarker.detectForVideo(this.canvas, this.nextTs(now));
    } catch (e) {
      this.errors++;
      return false;
    }
    const cost = performance.now() - t0;
    this.cost = this.cost * 0.8 + cost * 0.2;
    this.interval = Math.min(160, Math.max(55, this.cost * 2.2));
    this.bodies = (res.landmarks || []).map((lm) => buildBody(lm, W, H)).filter(Boolean);
    this.frameW = W;
    this.frameH = H;
    this.viewZoom = zoom;
    this.detZoom = detZoom;
    this.time = now;
    this.runs++;
    return true;
  }

  fresh(maxAge = 400) { return performance.now() - this.time <= maxAge; }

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
  }
}
