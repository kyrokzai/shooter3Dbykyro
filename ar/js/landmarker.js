// Создание распознавателя поз. Нужен и в основном потоке, и в отдельном (js/detector-worker.js).
import { modelUrl } from './files.js';

export const WASM_DIR = new URL('../vendor/mediapipe/wasm', import.meta.url).href;

// Где на проверочной картинке нос, плечи и бёдра (доли кадра)
const CHECK = [[0, 0.5, 0.15], [11, 0.58, 0.22], [12, 0.42, 0.22], [23, 0.54, 0.45], [24, 0.46, 0.45]];

export function looksRight(landmarks, tol = 0.06) {
  const p = landmarks && landmarks[0];
  return !!p && CHECK.every(([i, x, y]) => p[i] && Math.hypot(p[i].x - x, p[i].y - y) <= tol);
}

// GPU, если он не просто запустился, а верно нашёл человека на проверочной картинке; иначе CPU.
// strict — без удачной проверки не запускать вовсе
export async function createLandmarker(model, strict = false) {
  const { FilesetResolver, PoseLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
  const [fileset, picture] = await Promise.all([
    FilesetResolver.forVisionTasks(WASM_DIR),
    fetch(modelUrl('selfcheck.webp')).then((r) => r.blob()).then((b) => createImageBitmap(b)).catch(() => null),
  ]);
  let lastErr = null;
  for (const [delegate, check] of [['GPU', true], ['CPU', true], ...(strict ? [] : [['CPU', false]])]) {
    let lm = null;
    try {
      lm = await PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate },
        runningMode: 'VIDEO',
        numPoses: 4,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
      if (check && picture && !looksRight(lm.detectForVideo(picture, 1).landmarks)) throw new Error(`${delegate}: проверочный кадр не распознан`);
      return { landmarker: lm, delegate, checked: !!picture };
    } catch (e) {
      lastErr = e;
      try { lm && lm.close(); } catch { /* уже закрыт */ }
    }
  }
  throw lastErr || new Error('pose init failed');
}
