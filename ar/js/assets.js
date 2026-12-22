// Загрузка запечённых моделей: сетка со скелетом (.bin) и текстуры (.webp).
// Готовятся скриптами из tools/. Картинки декодируются вне главного потока (createImageBitmap).
import * as THREE from 'three';
import { modelUrl } from './files.js';

const TYPES = { position: [Int16Array, 4], normal: [Int8Array, 4], uv: [Uint16Array, 2], skinIndex: [Uint8Array, 4], skinWeight: [Uint8Array, 4], index: [Uint16Array, 1] };
const cache = new Map();
const half = (navigator.deviceMemory || 4) < 3;   // мало памяти: текстуры вдвое меньше

// Мобильная сеть часто теряет один запрос: пробуем трижды, прежде чем сдаться
async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`);
      return r;
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((ok) => setTimeout(ok, 400 * i));
    }
  }
}

export function parseModel(buf) {
  const hl = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  const base = 4 + hl;
  const a = {};
  for (const [name, [off, n]] of Object.entries(head.attrs)) a[name] = new TYPES[name][0](buf, base + off, n);
  const g = new THREE.BufferGeometry();
  const N = head.verts, q = a.position, [cx, cy, cz] = head.center, s = head.scale / 32767;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = q[i * 4] * s + cx;
    pos[i * 3 + 1] = q[i * 4 + 1] * s + cy;
    pos[i * 3 + 2] = q[i * 4 + 2] * s + cz;
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2, true));
  if (a.skinIndex) {
    g.setAttribute('skinIndex', new THREE.BufferAttribute(a.skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(a.skinWeight, 4, true));
  }
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  return { head, geometry: g };
}

async function loadTexture(url, srgb) {
  const blob = await (await get(url)).blob();
  let img;
  if (typeof createImageBitmap === 'function') {
    img = await createImageBitmap(blob);
    if (half && img.width > 512) {
      try { const small = await createImageBitmap(img, { resizeWidth: img.width >> 1, resizeHeight: img.height >> 1, resizeQuality: 'high' }); img.close(); img = small; } catch { /* останется полный размер */ }
    }
  } else {
    img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
  }
  const t = new THREE.Texture(img);
  t.flipY = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

export const loadImageTexture = (file, srgb) => loadTexture(modelUrl(file), srgb);

// name — например 'z-walker'. Возвращает { head, geometry, map, normalMap, orm }; повторный вызов берёт готовое
export function loadModel(name) {
  if (!cache.has(name)) {
    const p = Promise.all([
      get(modelUrl(`${name}.bin`)).then((r) => r.arrayBuffer()).then(parseModel),
      loadImageTexture(`${name}-a.webp`, true),
      loadImageTexture(`${name}-n.webp`, false),
      loadImageTexture(`${name}-o.webp`, false),
    ]).then(([m, map, normalMap, orm]) => ({ ...m, map, normalMap, orm }));
    p.catch(() => cache.delete(name));   // не вышло — в следующий раз попробуем снова
    cache.set(name, p);
  }
  return cache.get(name);
}

// Кости из заголовка модели. inverses — обратные матрицы позы покоя, rest — её повороты
export function makeBones(head) {
  const bones = [], byName = {}, rest = {};
  for (const [name, parent, o, r] of head.bones) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.fromArray(o);
    b.rotation.set(r[0], r[1], r[2]);
    if (parent >= 0) bones[parent].add(b);
    bones.push(b);
    byName[name] = b;
    rest[name] = b.rotation.clone();
  }
  head.bones.forEach(([, parent], i) => { if (parent < 0) bones[i].updateMatrixWorld(true); });
  return { bones, byName, rest, inverses: bones.map((b) => b.matrixWorld.clone().invert()) };
}
