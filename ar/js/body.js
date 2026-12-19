// Геометрия попаданий по позе MediaPipe (33 точки BlazePose).
// Все координаты — в пикселях кадра детекции (кадр = видимая область экрана),
// поэтому прицел всегда в центре: (W/2, H/2).

const I = {
  nose: 0, lEye: 2, rEye: 5, lEar: 7, rEar: 8,
  lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16,
  lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28,
};

const VIS_CORE = 0.3;   // голова, плечи, таз
const VIS_LIMB = 0.5;   // руки, ноги

const ARMS = [[I.lSh, I.lEl], [I.lEl, I.lWr], [I.rSh, I.rEl], [I.rEl, I.rWr]];
const LEGS = [[I.lHip, I.lKn], [I.lKn, I.lAn], [I.rHip, I.rKn], [I.rKn, I.rAn]];

function pt(lm, i, W, H) {
  const p = lm[i];
  if (!p) return null;
  return { x: p.x * W, y: p.y * H, v: p.visibility ?? 1 };
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });

export function distToSegment(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

export function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distToPolygon(px, py, poly) {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, distToSegment(px, py, poly[i], poly[j]));
  return d;
}

function scalePoly(poly, k) {
  const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
  const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
  return poly.map((p) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k }));
}

// Строит упрощённую «хитбокс-модель» человека из точек позы.
export function buildBody(lm, W, H) {
  const P = (i) => pt(lm, i, W, H);
  const ok = (p, th) => p && p.v >= th;

  const nose = P(I.nose), lEar = P(I.lEar), rEar = P(I.rEar), lEye = P(I.lEye), rEye = P(I.rEye);
  const lSh = P(I.lSh), rSh = P(I.rSh), lHip = P(I.lHip), rHip = P(I.rHip);

  const shoulders = ok(lSh, VIS_CORE) && ok(rSh, VIS_CORE);
  const hips = ok(lHip, VIS_CORE) && ok(rHip, VIS_CORE);
  const ears = ok(lEar, VIS_CORE) && ok(rEar, VIS_CORE);
  const eyes = ok(lEye, VIS_CORE) && ok(rEye, VIS_CORE);

  const shoulderW = shoulders ? dist(lSh, rSh) : 0;
  const torsoH = shoulders && hips ? dist(mid(lSh, rSh), mid(lHip, rHip)) : 0;
  const headW = ears ? dist(lEar, rEar) : eyes ? dist(lEye, rEye) * 2.1 : 0;
  // одиночные точки (человек боком)
  const sideTorso = !shoulders && (ok(lSh, VIS_CORE) || ok(rSh, VIS_CORE)) && (ok(lHip, VIS_CORE) || ok(rHip, VIS_CORE))
    ? dist(ok(lSh, VIS_CORE) ? lSh : rSh, ok(lHip, VIS_CORE) ? lHip : rHip) : 0;

  const scale = Math.max(shoulderW, torsoH * 0.7, headW * 2.0, sideTorso * 0.7);
  if (!(scale > 6)) return null;

  // Голова
  const headPts = [nose, lEar, rEar, lEye, rEye].filter((p) => ok(p, VIS_CORE));
  let head = null;
  if (headPts.length) {
    const hx = headPts.reduce((s, p) => s + p.x, 0) / headPts.length;
    const hy = headPts.reduce((s, p) => s + p.y, 0) / headPts.length;
    const r = Math.max(headW * 0.62, scale * 0.3);
    head = { x: hx, y: hy - r * 0.15, r };
  }

  // Торс
  let torso = null;
  let torsoCapsule = null;
  if (shoulders) {
    let lh = lHip, rh = rHip;
    if (!hips) {
      // таз не виден — достраиваем вниз перпендикулярно линии плеч, в сторону от головы
      let nx = -(rSh.y - lSh.y), ny = rSh.x - lSh.x;
      const n = Math.hypot(nx, ny) || 1;
      nx /= n; ny /= n;
      const ms = mid(lSh, rSh);
      if (head && (head.x - ms.x) * nx + (head.y - ms.y) * ny > 0) { nx = -nx; ny = -ny; }
      if (!head && ny < 0) { nx = -nx; ny = -ny; }
      const len = scale * 1.45;
      lh = { x: lSh.x + nx * len, y: lSh.y + ny * len };
      rh = { x: rSh.x + nx * len, y: rSh.y + ny * len };
      lh = { x: lh.x + (rh.x - lh.x) * 0.08, y: lh.y + (rh.y - lh.y) * 0.08 };
      rh = { x: rh.x + (lh.x - rh.x) * 0.08, y: rh.y + (lh.y - rh.y) * 0.08 };
    }
    torso = [lSh, rSh, rh, lh].map((p) => ({ x: p.x, y: p.y }));
  } else if (sideTorso) {
    const s = ok(lSh, VIS_CORE) ? lSh : rSh;
    const h = ok(lHip, VIS_CORE) ? lHip : rHip;
    torsoCapsule = { a: s, b: h, r: scale * 0.38 };
  }

  const torsoHit = torso ? scalePoly(torso, 1.18) : null;

  // Шея
  let neck = null;
  if (head && shoulders) neck = { a: head, b: mid(lSh, rSh), r: scale * 0.16 };

  // Конечности
  const limbs = [];
  for (const [a, b] of ARMS) {
    const pa = P(a), pb = P(b);
    if (ok(pa, VIS_LIMB) && ok(pb, VIS_LIMB)) limbs.push({ a: pa, b: pb, r: scale * 0.13 });
  }
  for (const [a, b] of LEGS) {
    const pa = P(a), pb = P(b);
    if (ok(pa, VIS_LIMB) && ok(pb, VIS_LIMB)) limbs.push({ a: pa, b: pb, r: scale * 0.16 });
  }

  // Точка для подписи над головой
  let tag;
  if (head) tag = { x: head.x, y: head.y - head.r * 1.5 };
  else if (torso) tag = { x: (torso[0].x + torso[1].x) / 2, y: Math.min(torso[0].y, torso[1].y) - scale * 0.7 };
  else tag = { x: torsoCapsule.a.x, y: torsoCapsule.a.y - scale * 0.7 };

  return { scale, head, torso, torsoHit, torsoCapsule, neck, limbs, tag };
}

// Возвращает 'head' | 'body' | 'limb' | null
export function hitZone(body, x, y, tol = 0) {
  if (!body) return null;
  if (body.head && Math.hypot(x - body.head.x, y - body.head.y) <= body.head.r + tol) return 'head';
  if (body.torsoHit && (pointInPolygon(x, y, body.torsoHit) || distToPolygon(x, y, body.torsoHit) <= tol)) return 'body';
  if (body.torsoCapsule && distToSegment(x, y, body.torsoCapsule.a, body.torsoCapsule.b) <= body.torsoCapsule.r + tol) return 'body';
  if (body.neck && distToSegment(x, y, body.neck.a, body.neck.b) <= body.neck.r + tol) return 'body';
  for (const l of body.limbs) if (distToSegment(x, y, l.a, l.b) <= l.r + tol) return 'limb';
  return null;
}

// Выбирает ближайшего (самого крупного) человека под прицелом.
export function pickTarget(bodies, x, y, tol = 0) {
  let best = null;
  bodies.forEach((b, index) => {
    const zone = hitZone(b, x, y, tol);
    if (zone && (!best || b.scale > best.body.scale)) best = { index, zone, body: b };
  });
  return best;
}

// Полигон для замера цвета одежды (центр груди/живота, без краёв)
export function torsoSamplePoly(body) {
  if (!body) return null;
  if (body.torso) return scalePoly(body.torso, 0.62);
  if (body.torsoCapsule) {
    const { a, b, r } = body.torsoCapsule;
    const k = 0.45;
    return [
      { x: a.x - r * k, y: a.y + (b.y - a.y) * 0.15 }, { x: a.x + r * k, y: a.y + (b.y - a.y) * 0.15 },
      { x: b.x + r * k, y: b.y - (b.y - a.y) * 0.15 }, { x: b.x - r * k, y: b.y - (b.y - a.y) * 0.15 },
    ];
  }
  return null;
}
