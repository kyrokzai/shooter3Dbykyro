// Распознавание людей в отдельном потоке: игра не ждёт нейросеть.
// Обычный (не module) воркер: загрузчику MediaPipe нужен importScripts.
let lm = null;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const { createLandmarker } = await import('./landmarker.js');
      const r = await createLandmarker(data.model, true);
      if (!r.checked) throw new Error('нет проверочного кадра');
      lm = r.landmarker;
      self.postMessage({ type: 'ready', delegate: r.delegate });
    } catch (e) {
      self.postMessage({ type: 'fail', error: String(e && e.message || e) });
    }
    return;
  }
  const { id, ts, image } = data;
  const t0 = performance.now();
  try {
    const people = lm.detectForVideo(image, ts).landmarks || [];
    const n = people.length ? people[0].length : 0;
    const out = new Float32Array(people.length * n * 4);
    let o = 0;
    for (const p of people) for (const q of p) { out[o++] = q.x; out[o++] = q.y; out[o++] = q.z; out[o++] = q.visibility ?? 1; }
    self.postMessage({ type: 'people', id, points: n, data: out, cost: performance.now() - t0 }, [out.buffer]);
  } catch (e) {
    self.postMessage({ type: 'error', id, error: String(e && e.message || e) });
  } finally {
    image.close();
  }
};
