// Процедурные 3D-зомби для режима «Против зомби» и их анимация (ходьба, удар, оглушение, смерть).
// Модель стоит ногами в начале координат, лицом к +Z; ZombieView поворачивает её к игроку.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/three/addons/RoundedBoxGeometry.js';
import { ZTYPES, ZRULES } from './zombies.js';

// приглушённые цвета: сцена светлая, а зомби должны читаться тёмным силуэтом на фоне комнаты
const SKIN = [0x56664f, 0x5d6653, 0x4a5a4b, 0x66664f, 0x455443];
const SHIRT = [0x2b3540, 0x432e26, 0x323a27, 0x363636, 0x545046, 0x26302d, 0x3f3138];
const PANTS = [0x1a1e26, 0x241d17, 0x1b1b1d, 0x22261d, 0x262a30];
const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];

const geo = {};
// Скруглённый брусок; kx, kz < 1 сужают его книзу (череп к подбородку, плечо к локтю).
// Мелким деталям хватает грубого скругления: так в модели втрое меньше треугольников
function boxGeo(w, h, d, r, kx = 1, kz = kx) {
  const key = `${w}|${h}|${d}|${r}|${kx}|${kz}`;
  if (geo[key]) return geo[key];
  const g = new RoundedBoxGeometry(w, h, d, r < 0.03 ? 1 : r < 0.065 ? 2 : 3, Math.min(r, w / 2, h / 2, d / 2));
  if (kx !== 1 || kz !== 1) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) / h + 0.5;
      p.setX(i, p.getX(i) * (kx + (1 - kx) * t));
      p.setZ(i, p.getZ(i) * (kz + (1 - kz) * t));
    }
    p.needsUpdate = true;
  }
  geo[key] = g;
  return g;
}

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _n = new THREE.Matrix3();
const WHITE = new THREE.Color(1, 1, 1), DARK = new THREE.Color(0x0e0a09), TEETH = new THREE.Color(0xa39a78);
// Кусок тела: геометрия, цвет и место внутри своей жёсткой группы (кость). Мешем не становится до склейки
const piece = (g, color, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => ({
  geo: g, color, flip: false,
  m: new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)),
});
const part = (w, h, d, r, color, kx = 1, kz = kx) => ({ geo: boxGeo(w, h, d, r, kx, kz), color, flip: false, m: new THREE.Matrix4() });
function put(p, x, y, z, rx = 0, ry = 0, rz = 0) {
  p.m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(1, 1, 1));
  return p;
}
// Склеивает куски одной кости в общую геометрию с цветом в вершинах:
// на зомби уходит около 19 вызовов отрисовки вместо 50 и один материал тела вместо шести
function weld(parts) {
  // скруглённые бруски приходят без индексов, плоскости и сферы — с индексами; на выходе всегда без них
  const count = (p) => (p.geo.index ? p.geo.index.count : p.geo.attributes.position.count);
  let nv = 0;
  for (const p of parts) nv += count(p);
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3);
  let v = 0;
  for (const p of parts) {
    const gp = p.geo.attributes.position, gn = p.geo.attributes.normal, gu = p.geo.attributes.uv, gi = p.geo.index;
    _n.getNormalMatrix(p.m);
    for (let k = 0, n = count(p); k < n; k++, v++) {
      const j = gi ? gi.getX(k) : k;
      _p.fromBufferAttribute(gp, j).applyMatrix4(p.m).toArray(pos, v * 3);
      _p.fromBufferAttribute(gn, j).applyMatrix3(_n).normalize().toArray(nor, v * 3);
      uv[v * 2] = p.flip ? 1 - gu.getX(j) : gu.getX(j);
      uv[v * 2 + 1] = gu.getY(j);
      p.color.toArray(col, v * 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

let shadowTex = null, splatTex = null, grimeTex = null, bloodTex = null;
function textures() {
  if (shadowTex) return;
  const canvas = (n) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };
  const tex = (c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
  const radial = (stops) => {
    const c = canvas(64), g = c.getContext('2d');
    const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    stops.forEach(([o, col]) => rg.addColorStop(o, col));
    g.fillStyle = rg;
    g.fillRect(0, 0, 64, 64);
    return tex(c);
  };
  shadowTex = radial([[0, 'rgba(0,0,0,0.62)'], [0.55, 'rgba(0,0,0,0.34)'], [1, 'rgba(0,0,0,0)']]);
  splatTex = radial([[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.7)'], [1, 'rgba(255,255,255,0)']]);

  // грязь и пятна: умножается на цвет кожи и одежды, чтобы поверхности не были ровным пластиком
  const c = canvas(128), g = c.getContext('2d');
  g.fillStyle = '#e2e2e2';
  g.fillRect(0, 0, 128, 128);
  const blot = (x, y, r, col) => {
    for (const [ox, oy] of [[0, 0], [128, 0], [-128, 0], [0, 128], [0, -128]]) {   // с переходом через край
      const rg = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  };
  for (let i = 0; i < 40; i++) blot(Math.random() * 128, Math.random() * 128, 8 + Math.random() * 26, `rgba(30,34,24,${0.12 + Math.random() * 0.2})`);
  for (let i = 0; i < 10; i++) blot(Math.random() * 128, Math.random() * 128, 6 + Math.random() * 14, `rgba(255,255,255,${0.1 + Math.random() * 0.12})`);
  for (let i = 0; i < 6; i++) blot(Math.random() * 128, Math.random() * 128, 5 + Math.random() * 10, `rgba(70,14,10,${0.25 + Math.random() * 0.25})`);
  g.fillStyle = 'rgba(18,18,12,0.3)';
  for (let i = 0; i < 220; i++) g.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
  grimeTex = tex(c);
  grimeTex.wrapS = grimeTex.wrapT = THREE.RepeatWrapping;

  // кровь: тёмная клякса с рваным краем и потёками вниз, прозрачный фон
  const c2 = canvas(128), g2 = c2.getContext('2d');
  const dot = (x, y, r) => { g2.beginPath(); g2.arc(x, y, r, 0, Math.PI * 2); g2.fill(); };
  g2.fillStyle = 'rgba(46,5,4,0.95)';
  for (let i = 0; i < 30; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.random() * 26;
    dot(64 + Math.cos(a) * d * 1.25, 36 + Math.sin(a) * d * 0.8, 3 + Math.random() * 9);
  }
  for (let i = 0; i < 6; i++) {
    const x = 36 + Math.random() * 56, w = 2.5 + Math.random() * 4.5, len = 18 + Math.random() * 64;
    g2.fillRect(x - w / 2, 38, w, len);
    dot(x, 38 + len, w * 0.72);
  }
  for (let i = 0; i < 40; i++) dot(Math.random() * 128, Math.random() * 112, 0.6 + Math.random() * 2.2);
  g2.fillStyle = 'rgba(84,10,7,0.3)';
  for (let i = 0; i < 12; i++) dot(64 + (Math.random() - 0.5) * 44, 36 + (Math.random() - 0.5) * 26, 2 + Math.random() * 5);
  bloodTex = tex(c2);
}

const SHADOW_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const DECAL_GEO = new THREE.PlaneGeometry(1, 1);
const EYE_BALL = new THREE.SphereGeometry(0.0115, 8, 6);
const EYES_GEO = weld([piece(EYE_BALL, WHITE, 0.045, 0.2, 0.104), piece(EYE_BALL, WHITE, -0.045, 0.2, 0.104)]); // оба глаза, общая на всех

// Сборка модели. type: 'walker' | 'runner' | 'brute'; seed 0..1 — одежда и повадки
export function buildZombie(type, seed = 0.5) {
  textures();
  const r = (k) => (Math.sin(seed * 9973 * (k + 1)) * 0.5 + 0.5); // разные «случайные» числа из одного seed
  const brute = type === 'brute', runner = type === 'runner';
  const skinC = new THREE.Color(pick(SKIN, r(1)));
  if (brute) skinC.multiplyScalar(0.8);
  const C = {
    skin: skinC,
    skinDark: skinC.clone().multiplyScalar(0.55),
    shirt: new THREE.Color(brute ? 0x26231f : pick(SHIRT, r(2))),
    pants: new THREE.Color(pick(PANTS, r(3))),
  };
  const M = {
    // цвет кожи и одежды лежит в вершинах, грязь умножается сверху
    body: new THREE.MeshStandardMaterial({ vertexColors: true, map: grimeTex, roughness: 0.93, metalness: 0, envMapIntensity: 0.3 }),
    // матовая: глянец на плоской наклейке под углом белел и читался как розовое пятно
    blood: new THREE.MeshStandardMaterial({ map: bloodTex, transparent: true, depthWrite: false, roughness: 0.95, metalness: 0, envMapIntensity: 0.1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    eye: new THREE.MeshBasicMaterial({ color: 0xe6ff6a, toneMapped: false }),
    glow: new THREE.SpriteMaterial({ map: splatTex, color: 0xb9f23c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.32 }),
  };
  const mats = [M.body, M.blood];
  const geos = [];                    // свои геометрии модели: освобождаются вместе с ней
  const mesh = (parts, mat = M.body) => {
    const g = weld(parts);
    geos.push(g);
    return new THREE.Mesh(g, mat);
  };
  const decal = (w, h, x, y, z, rz = 0, flip = false) => {
    const d = piece(DECAL_GEO, WHITE, x, y, z, 0, 0, rz, w, h, 1);
    d.flip = flip;
    return d;
  };

  const root = new THREE.Group();     // положение на полу и поворот к игроку
  const body = new THREE.Group();     // падает при смерти
  root.add(body);
  const hips = new THREE.Group();
  hips.position.y = 0.9;
  body.add(hips);

  // ноги
  const bareShin = runner || r(4) > 0.6;
  const leg = (side, bare) => {
    const g = new THREE.Group();
    g.position.set(0.092 * side, 0, 0);
    const knee = new THREE.Group();
    knee.position.y = -0.44;
    const lower = [
      put(part(0.13, 0.44, 0.14, 0.05, bare ? C.skin : C.pants, 0.7), 0, -0.2, 0),
      put(part(0.115, 0.08, 0.25, 0.035, DARK), 0, -0.42, 0.055),
    ];
    if (bare) lower.push(put(part(0.14, 0.065, 0.15, 0.02, C.pants), 0, 0, 0, 0, 0, 0.14 * side)); // оборванная штанина
    knee.add(mesh(lower));
    g.add(mesh([put(part(0.17, 0.47, 0.18, 0.06, C.pants, 0.78), 0, -0.22, 0)]), knee);
    hips.add(g);
    return { g, knee };
  };
  const legL = leg(1, runner), legR = leg(-1, bareShin);

  // торс: таз, живот, грудная клетка шире в плечах, обрубок шеи
  const torso = new THREE.Group();
  hips.add(torso);
  const top = brute ? C.skin : C.shirt;
  const trunk = [
    put(part(0.33, 0.19, 0.21, 0.07, C.pants), 0, 0.02, 0),
    put(part(0.335, 0.032, 0.215, 0.012, DARK), 0, 0.105, 0),                   // ремень
    put(part(0.31, 0.22, 0.195, 0.07, top), 0, 0.2, 0.004),
    put(part(0.41, 0.33, 0.235, 0.1, top, 0.8, 0.86), 0, 0.41, 0),
    put(part(0.1, 0.1, 0.1, 0.04, C.skin), 0, 0.58, 0.035),
  ];
  if (brute) {
    // остатки рубахи и раздутые плечи
    trunk.push(
      put(part(0.4, 0.17, 0.235, 0.05, C.shirt), 0.015, 0.2, 0, 0, 0, 0.14),
      put(part(0.2, 0.18, 0.23, 0.08, C.skinDark), 0.25, 0.52, -0.01),
      put(part(0.2, 0.18, 0.23, 0.08, C.skinDark), -0.25, 0.52, -0.01),
    );
  } else {
    trunk.push(put(part(0.17, 0.05, 0.16, 0.02, C.shirt), 0, 0.57, 0.012, 0.15));                               // ворот
    if (r(15) > 0.5) trunk.push(put(part(0.315, 0.05, 0.2, 0.02, C.skinDark), 0.012, 0.118, 0.004, 0, 0, 0.09)); // рубаха задралась
  }
  // кровь: потёки от рта по груди
  const stains = [decal(0.27, 0.3, (r(5) - 0.5) * 0.06, 0.39, 0.121, (r(6) - 0.5) * 0.5, r(7) > 0.5)];
  if (r(16) > 0.45) stains.push(decal(0.16, 0.18, (r(17) - 0.5) * 0.16, 0.2, 0.103, r(18) * 3, r(8) > 0.5));
  torso.add(mesh(trunk), mesh(stains, M.blood));

  // голова: череп сужается к подбородку, глазницы, зубы, отвисшая челюсть
  const neck = new THREE.Group();
  neck.position.set(0, 0.56, 0.035);
  torso.add(neck);
  const headG = new THREE.Group();
  headG.scale.setScalar(brute ? 0.88 : 1);                                       // у громилы голова меньше
  neck.add(headG);
  const glowL = new THREE.Sprite(M.glow), glowR = new THREE.Sprite(M.glow);
  glowL.position.set(0.045, 0.2, 0.116); glowR.position.set(-0.045, 0.2, 0.116);
  glowL.scale.setScalar(0.05); glowR.scale.setScalar(0.05);
  const jaw = new THREE.Group();                                                 // шарнир у ушей
  jaw.position.set(0, 0.085, -0.01);
  jaw.rotation.x = 0.36;
  jaw.add(mesh([
    put(part(0.125, 0.045, 0.125, 0.02, C.skinDark, 0.82), 0, -0.035, 0.05),
    put(part(0.085, 0.016, 0.014, 0.005, TEETH), 0, -0.008, 0.106),              // нижние зубы
  ]));
  const skull = [
    put(part(0.2, 0.26, 0.215, 0.085, C.skin, 0.66, 0.8), 0, 0.17, 0.005),      // череп
    put(part(0.064, 0.05, 0.03, 0.014, DARK), 0.045, 0.2, 0.089),               // глазницы
    put(part(0.064, 0.05, 0.03, 0.014, DARK), -0.045, 0.2, 0.089),
    put(part(0.085, 0.026, 0.04, 0.01, C.skinDark), 0.046, 0.235, 0.09, 0.2, 0, 0.36),   // брови сведены
    put(part(0.085, 0.026, 0.04, 0.01, C.skinDark), -0.046, 0.235, 0.09, 0.2, 0, -0.36),
    put(part(0.026, 0.04, 0.02, 0.008, DARK), 0, 0.152, 0.093),                 // провал носа
    put(part(0.03, 0.07, 0.02, 0.008, C.skinDark), 0.066, 0.125, 0.078, 0, 0, 0.3),     // впалые щёки
    put(part(0.03, 0.07, 0.02, 0.008, C.skinDark), -0.066, 0.125, 0.078, 0, 0, -0.3),
    put(part(0.1, 0.05, 0.03, 0.012, DARK), 0, 0.088, 0.077),                   // рот
    put(part(0.085, 0.016, 0.014, 0.005, TEETH), 0, 0.106, 0.088),              // верхние зубы
  ];
  if (r(10) > 0.4) skull.push(put(part(0.15, 0.035, 0.15, 0.015, DARK), (r(11) - 0.5) * 0.05, 0.297, -0.025, -0.1, r(12), 0.05)); // клок волос
  if (r(25) > 0.5) skull.push(put(part(0.03, 0.1, 0.15, 0.012, DARK), 0.092 * (r(26) > 0.5 ? 1 : -1), 0.23, -0.03));
  headG.add(
    mesh(skull), jaw, new THREE.Mesh(EYES_GEO, M.eye), glowL, glowR,
    mesh([decal(0.13, 0.13, 0.004, 0.07, 0.099, (r(9) - 0.5) * 0.6, r(24) > 0.5)], M.blood),  // кровь у рта
  );

  // руки
  const arm = (side, bare) => {
    const g = new THREE.Group();
    g.position.set(0.232 * side, 0.5, 0);
    const elbow = new THREE.Group();
    elbow.position.y = -0.29;
    const lower = [
      put(part(0.09, 0.28, 0.092, 0.04, C.skin, 0.72), 0, -0.13, 0),
      put(part(0.08, 0.09, 0.04, 0.015, C.skin), 0, -0.3, 0.004),                // ладонь
      put(part(0.021, 0.06, 0.024, 0.009, C.skinDark), 0.05 * side, -0.3, 0.012, 0, 0, 0.55 * side),
    ];
    for (const fx of [-0.028, 0, 0.028]) lower.push(put(part(0.021, 0.085, 0.024, 0.009, C.skinDark), fx, -0.372, 0.022, -0.6 - Math.abs(fx) * 6)); // скрюченные пальцы
    if (!bare) lower.push(put(part(0.112, 0.06, 0.118, 0.02, C.shirt), 0, -0.005, 0, 0, 0, 0.15 * side)); // рваный рукав
    elbow.add(mesh(lower));
    g.add(mesh([put(part(0.11, 0.31, 0.12, 0.05, bare ? C.skin : C.shirt, 0.8), 0, -0.14, 0)]), elbow);
    if (brute) g.scale.set(1.3, 1.08, 1.3);
    torso.add(g);
    return { g, elbow };
  };
  const armL = arm(1, brute || runner || r(13) > 0.6), armR = arm(-1, brute || runner || r(14) > 0.75);

  // пропорции
  const t = ZTYPES[type];
  const k = t.h / 1.75;
  body.scale.set(k * (brute ? 1.2 : runner ? 0.9 : 1), k, k * (brute ? 1.2 : runner ? 0.92 : 1));

  const shadow = new THREE.Mesh(SHADOW_GEO, new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0 }));
  shadow.scale.setScalar(t.r * 4.2);
  shadow.renderOrder = -1;

  return {
    root, body, hips, torso, neck, jaw, legL, legR, armL, armR, shadow, mats, geos, eye: M.eye, glow: M.glow, type,
    limp: type === 'walker' && r(19) > 0.5 ? (r(20) > 0.5 ? 1 : -1) : 0,   // подволакивает ногу
    tilt: (r(21) - 0.5) * 0.7,                                             // голова набок
    low: r(22) > 0.5 ? 1 : -1,                                             // какая рука ниже
    hunch: (r(23) - 0.5) * 0.16,                                           // одно плечо выше
    fade: 1,
  };
}

const ease = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Поза по состоянию зомби z (из ZombieGame). time — секунды с начала игры
export function poseZombie(m, z, time) {
  const t = ZTYPES[z.type];
  const p = z.phase, s = Math.sin(p), c = Math.cos(p);
  const runner = z.type === 'runner', brute = z.type === 'brute';
  const hit = Math.max(0, 1 - z.hitT / 0.22);           // дёргается от попадания
  let lean = runner ? 0.52 : brute ? 0.24 : 0.32;       // наклон вперёд
  // руки вытянуты к игроку: угол считается от наклонённого торса
  let armsUp = runner ? 0.35 : 1.5 + lean, armSwing = runner ? 0.95 : 0.13;
  let stride = runner ? 0.85 : brute ? 0.4 : 0.5;
  let headYaw = 0, headPitch = -lean * 0.55, bodyFall = 0, sink = 0, twist = s * 0.08, sway = m.hunch + c * (brute ? 0.09 : 0.06);
  let attackL = 0, attackR = 0, bob = Math.abs(c) * (runner ? 0.05 : 0.03);

  if (z.state === 'rise') {
    stride = 0; armSwing = 0; bob = 0;
    armsUp = 2.3;                                       // руки тянутся вверх из пола
    lean = 0.05;
    headPitch = -0.5;
    sway = Math.sin(time * 9 + z.seed * 10) * 0.06;
  } else if (z.state === 'stun') {
    stride = 0; armSwing = 0; bob = 0;
    armsUp = 0.25 + Math.sin(time * 5 + z.seed * 9) * 0.1;
    lean = -0.1;
    headYaw = Math.sin(time * 15 + z.seed * 5) * 0.45;
    headPitch = 0.35;
    sway = Math.sin(time * 3.2 + z.seed * 7) * 0.16;
    twist = 0;
  } else if (z.state === 'attack') {
    stride = 0; bob = 0;
    const wind = t.windup;
    if (z.wind > 0) {
      const k = ease(clamp01(1 - z.wind / wind));       // замах
      armsUp = 1.5 + lean + 1.0 * k;
      lean = lean - 0.3 * k;
    } else {
      const k = clamp01((t.cooldown - z.cd) / 0.22);    // удар и возврат
      const back = clamp01((t.cooldown - z.cd - 0.22) / 0.5);
      const l0 = lean;
      armsUp = 2.5 + l0 - 1.6 * ease(k) + 0.6 * ease(back);
      lean = l0 - 0.3 + 0.75 * ease(k) - 0.45 * ease(back);
      attackL = attackR = (1 - back) * 0.25;
    }
    sway = Math.sin(time * 2.4 + z.seed * 7) * 0.05;
    twist = 0;
  } else if (z.state === 'dead') {
    const k = clamp01(z.t / 0.5);
    bodyFall = (1 - (1 - k) * (1 - k)) * 1.5 + (k >= 1 ? Math.max(0, 0.07 - (z.t - 0.5) * 0.3) : 0);
    stride = 0; armSwing = 0; bob = 0; twist = 0; sway = 0;
    armsUp = (1.5 + lean) * (1 - k) - 0.6 * k;
    headPitch = 0.4 * k;
    const out = clamp01((z.t - (ZRULES.deadSec - 0.7)) / 0.7);
    sink = out * 0.22;
    m.fade = 1 - out;
  }

  m.body.rotation.x = -bodyFall;
  m.body.position.y = bob - sink;
  m.hips.rotation.y = twist;
  m.torso.rotation.set(lean - hit * 0.28, -twist * 1.6, sway);
  m.neck.rotation.set(headPitch - hit * 0.3, headYaw, m.tilt + sway * -0.8);

  // ноги: бедро вперёд — отрицательный угол, колено сгибается назад
  const limpL = m.limp === 1 ? 0.35 : 1, limpR = m.limp === -1 ? 0.35 : 1;
  m.legL.g.rotation.x = -s * stride * limpL;
  m.legR.g.rotation.x = s * stride * limpR;
  m.legL.knee.rotation.x = Math.max(0, c) * stride * 1.3 * limpL + (m.limp === 1 ? 0.15 : 0);
  m.legR.knee.rotation.x = Math.max(0, -c) * stride * 1.3 * limpR + (m.limp === -1 ? 0.15 : 0);
  if (z.state === 'dead') { m.legL.g.rotation.x = 0.12; m.legR.g.rotation.x = -0.1; }

  // руки: вытянуты вперёд (у бегуна машут)
  const lowK = z.state === 'walk' && !runner ? 0.75 : 0.1;   // одна рука ниже другой
  const lowL = m.low === 1 ? lowK : 0, lowR = m.low === -1 ? lowK : 0;
  m.armL.g.rotation.set(-(armsUp - lowL) + s * armSwing, 0, 0.1 + attackL);
  m.armR.g.rotation.set(-(armsUp - lowR) - s * armSwing, 0, -0.1 - attackR);
  const bend = runner && z.state === 'walk' ? -1.1 : -0.25 - 0.12 * Math.sin(p * 0.5 + z.seed * 6);
  m.armL.elbow.rotation.x = bend;
  m.armR.elbow.rotation.x = bend * 0.8;

  // попадание: короткая красная вспышка материала; глаза гаснут у оглушённых и мёртвых
  const e = hit * 0.035;                                // едва заметная: тело тёмное, и даже 0.1 красит его целиком
  m.mats[0].emissive.setRGB(e, e * 0.12, e * 0.06);
  const glow = z.state === 'dead' ? Math.max(0, 1 - z.t * 3) : z.state === 'stun' ? 0.35 : 1;
  m.eye.color.setRGB(0.9 * glow + 0.08, 1.0 * glow + 0.08, 0.42 * glow + 0.04);
  m.glow.opacity = 0.32 * glow * m.fade;
  // челюсть: щёлкает при ходьбе, распахнута в замахе, отвисает у мёртвого
  m.jaw.rotation.x = z.state === 'attack' ? 0.62 : z.state === 'dead' ? 0.7 : 0.3 + 0.14 * Math.sin(time * 3.1 + z.seed * 30);
}

// Связывает зомби из игры с моделями в сцене мира. ground — высота пола в сцене
export class ZombieView {
  constructor(world, ground) {
    textures();
    this.world = world;
    this.ground = ground;
    this.models = new Map();
    this.splats = [];
  }

  sync(game, dt) {
    const alive = new Set();
    for (const z of game.zombies) {
      alive.add(z.id);
      let m = this.models.get(z.id);
      if (!m) {
        m = buildZombie(z.type, z.seed);
        this.models.set(z.id, m);
        this.world.scene.add(m.root, m.shadow);
      }
      m.root.position.set(z.x, this.ground + (z.yOff || 0), z.z);
      m.root.rotation.y = Math.atan2(-z.x, -z.z);       // лицом к игроку
      poseZombie(m, z, game.time);
      if (m.fade < 1) for (const mat of m.mats) { mat.transparent = true; mat.opacity = m.fade; }
      const t = ZTYPES[z.type];
      const up = z.state === 'rise' ? clamp01(1 + (z.yOff || 0) / t.h) : 1;
      m.shadow.position.set(z.x, this.ground + 0.012, z.z);
      m.shadow.material.opacity = 0.85 * up * m.fade;
      if (z.state === 'dead') m.shadow.scale.set(t.r * 4.2, 1, t.r * 4.2 + Math.min(1, z.t / 0.5) * t.h * 0.9);
    }
    for (const [id, m] of this.models) {
      if (alive.has(id)) continue;
      this.remove(m);
      this.models.delete(id);
    }
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const s = this.splats[i];
      s.t += dt;
      const k = s.t / s.life;
      if (k >= 1) { this.world.scene.remove(s.sp); s.sp.material.dispose(); this.splats.splice(i, 1); continue; }
      s.v.y -= 4.5 * dt;
      s.sp.position.addScaledVector(s.v, dt);
      s.sp.scale.setScalar(s.size * (0.6 + 0.9 * k));
      s.sp.material.opacity = 0.9 * (1 - k * k);
    }
  }

  // Собирает шейдеры заранее, пока идёт отсчёт до первой волны: иначе первый зомби появляется с рывком
  prewarm(renderer, camera) {
    const m = buildZombie('walker', 0.5);
    this.world.scene.add(m.root, m.shadow);
    try { renderer.compile(this.world.scene, camera); } catch { /* не критично: соберутся при первом кадре */ }
    this.remove(m);
  }

  // Брызги в точке попадания (координаты сцены)
  splat(x, y, z, head = false) {
    const n = head ? 6 : 4;
    for (let i = 0; i < n; i++) {
      const mat = new THREE.SpriteMaterial({ map: splatTex, transparent: true, depthWrite: false, color: i % 3 ? 0x6e1510 : 0x3d4a1c });
      const sp = new THREE.Sprite(mat);
      sp.position.set(x, y, z);
      this.world.scene.add(sp);
      // разлетаются от игрока и в стороны
      const l = Math.hypot(x, z) || 1;
      const v = new THREE.Vector3((x / l) * 0.8 + (Math.random() - 0.5) * 1.6, 0.5 + Math.random() * 1.2, (z / l) * 0.8 + (Math.random() - 0.5) * 1.6);
      this.splats.push({ sp, v, t: 0, life: 0.32 + Math.random() * 0.2, size: (head ? 0.2 : 0.14) * (0.7 + Math.random() * 0.6) });
    }
  }

  remove(m) {
    this.world.scene.remove(m.root, m.shadow);
    for (const mat of m.mats) mat.dispose();
    for (const g of m.geos) g.dispose();
    m.eye.dispose();
    m.glow.dispose();
    m.shadow.material.dispose();
  }

  clear() {
    for (const m of this.models.values()) this.remove(m);
    this.models.clear();
    for (const s of this.splats) { this.world.scene.remove(s.sp); s.sp.material.dispose(); }
    this.splats = [];
  }

  // Верх головы зомби на экране (для метки громилы)
  headPoint(z) {
    return new THREE.Vector3(z.x, this.ground + ZTYPES[z.type].h + 0.12 + (z.yOff || 0), z.z);
  }
}
