// Зомби режима «Против зомби»: запечённые модели со скелетом, материал, анимация, брызги и лужи.
// Модель стоит ногами в начале координат, лицом к +Z; ZombieView поворачивает её к игроку.
// Один зомби — один вызов отрисовки; тени, кровь и свечение глаз уходят в общие пакеты спрайтов мира.
import * as THREE from 'three';
import { loadModel, makeBones } from './assets.js';
import { TILE } from './sprites.js';
import { ZTYPES, ZRULES } from './zombies.js';

const MODELS = { walker: 'z-walker', runner: 'z-runner', brute: 'z-brute' };
const MODEL_H = 1.765;                         // рост запечённой модели, м
const POOL = { walker: 5, runner: 3, brute: 1 };
const WOUNDS = 4;

// Окраска ткани (умножается на запечённый рисунок), поэтому цвета ярче, чем получится в игре
const SHIRTS = [0x6a7f99, 0xa4523f, 0x76824f, 0x85827c, 0xab9468, 0x4f706c, 0x5f6588];
const PANTS = [0x4f6187, 0x7d6040, 0x4c4d54, 0x636b45, 0x6c7079];
const SKINS = [0xffffff, 0xe9efdc, 0xd9e6dc, 0xf6e4cf, 0xd6d2cc];
const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];
const ease = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

const src = {};   // тип → загруженная модель
const fetchType = async (type) => { src[type] ||= await loadModel(MODELS[type]); };

// Ждём только ходячего: бегун и громила появляются с 3-й и 5-й волны и догружаются, пока идёт игра.
// Можно звать заранее, пока открыто меню
export async function loadZombies() {
  await fetchType('walker');
  for (const type of ['runner', 'brute']) fetchType(type).catch((e) => console.warn(e));
  return src;
}

const VERT_HEAD = /* glsl */`#include <common>
varying vec3 vBind;
varying float vWorldY;`;
const VERT_POS = /* glsl */`#include <project_vertex>
vBind = position;
vWorldY = (modelMatrix * vec4(transformed, 1.0)).y;`;

const FRAG_HEAD = /* glsl */`#include <common>
varying vec3 vBind;
varying float vWorldY;
uniform vec3 uShirt, uPants, uSkin, uEye;
uniform vec4 uWound[${WOUNDS}];
uniform float uHit, uFade, uGround;
float zHash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float zNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(zHash(i), zHash(i + vec3(1, 0, 0)), f.x), mix(zHash(i + vec3(0, 1, 0)), zHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(zHash(i + vec3(0, 0, 1)), zHash(i + vec3(1, 0, 1)), f.x), mix(zHash(i + vec3(0, 1, 1)), zHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;
// карта: R — штаны, G — шероховатость (0 — глаз), B — рубашка
const FRAG_MAP = /* glsl */`#include <map_fragment>
vec3 zMask = texture2D(roughnessMap, vRoughnessMapUv).rgb;
float zEye = 1.0 - smoothstep(0.08, 0.2, zMask.g);
diffuseColor.rgb *= mix(mix(uSkin, vec3(1.0), max(zMask.r, zMask.b)), uShirt, zMask.b) * mix(vec3(1.0), uPants, zMask.r);
float zWound = 0.0;
for (int i = 0; i < ${WOUNDS}; i++) {
  vec3 d = vBind - uWound[i].xyz;
  zWound = max(zWound, uWound[i].w - length(d * vec3(1.0, 0.8, 0.45)));
}
if (zWound > -0.03) {
  zWound = smoothstep(-0.008, 0.02, zWound + 0.022 * (zNoise(vBind * 55.0) - 0.6)) * (1.0 - zEye);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.003, 0.003), zWound * 0.95);
}`;
const FRAG_ROUGH = /* glsl */`float roughnessFactor = mix(max(zMask.g, 0.3), 0.28, max(zEye, zWound * 0.7));`;
const FRAG_EMIT = /* glsl */`
float zRim = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
totalEmissiveRadiance += diffuseColor.rgb * uEye * zEye + vec3(0.75, 0.07, 0.03) * uHit * (0.03 + 0.8 * zRim * zRim);
#ifdef ZFX
  // из пола выходит только то, что выше пола; мёртвые истлевают
  if (vWorldY < uGround) discard;
  float zBurn = zNoise(vBind * 26.0) * 0.65 + zNoise(vBind * 71.0) * 0.35 - uFade * 1.15;
  if (zBurn < 0.0) discard;
  totalEmissiveRadiance += vec3(1.6, 0.42, 0.08) * smoothstep(0.07, 0.0, zBurn) * step(0.001, uFade);
#endif`;

function makeMaterial(model, U, fx) {
  const mat = new THREE.MeshStandardMaterial({ map: model.map, normalMap: model.normalMap, roughnessMap: model.orm, roughness: 1, metalness: 0, envMapIntensity: 0.55 });
  mat.normalScale.set(1.1, 1.1);
  if (fx) mat.defines.ZFX = 1;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', VERT_HEAD).replace('#include <project_vertex>', VERT_POS);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', FRAG_HEAD).replace('#include <map_fragment>', FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', FRAG_ROUGH).replace('#include <emissivemap_fragment>', FRAG_EMIT);
  };
  mat.customProgramCacheKey = () => (fx ? 'zombie-fx' : 'zombie');   // программа общая, значения у каждого свои
  return mat;
}

// Каркас зомби без внешности: внешность (рост, цвета, походку) задаёт dress()
export function buildZombie(type, model) {
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const U = {
    uShirt: { value: new THREE.Color() }, uPants: { value: new THREE.Color() }, uSkin: { value: new THREE.Color() }, uEye: { value: new THREE.Color() },
    uWound: { value: Array.from({ length: WOUNDS }, () => new THREE.Vector4()) },
    uHit: { value: 0 }, uFade: { value: 0 }, uGround: { value: -1e3 },
  };
  const mats = [makeMaterial(model, U, false), makeMaterial(model, U, true)];
  const { bones, byName: b, rest, inverses } = makeBones(model.head);
  const mesh = new THREE.SkinnedMesh(model.geometry, mats[0]);
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2);   // с запасом на вытянутые руки и падение
  body.add(mesh);
  return { type, root, body, mesh, mats, U, b, rest, bones, inverses, wound: 0, fx: false };
}

export function dress(m, seed) {
  const r = (k) => (Math.sin(seed * 9973 * (k + 1)) * 0.5 + 0.5);   // разные «случайные» числа из одного seed
  const h = ZTYPES[m.type].h;
  m.scale = (h / MODEL_H) * (0.97 + r(3) * 0.06);
  m.body.scale.set(m.scale * (0.96 + r(4) * 0.1), m.scale, m.scale * (0.96 + r(4) * 0.1));
  m.U.uShirt.value.setHex(pick(SHIRTS, r(1))).multiplyScalar(1.15);
  m.U.uPants.value.setHex(pick(PANTS, r(2))).multiplyScalar(1.15);
  m.U.uSkin.value.setHex(pick(SKINS, r(5)));
  for (const w of m.U.uWound.value) w.set(0, -9, 0, 0);
  m.wound = 0;
  m.U.uHit.value = 0;
  m.U.uFade.value = 0;
  m.seed = seed;
  m.limp = m.type === 'walker' && r(19) > 0.5 ? (r(20) > 0.5 ? 1 : -1) : 0;   // подволакивает ногу
  m.tilt = (r(21) - 0.5) * 0.7;                                              // голова набок
  m.low = r(22) > 0.5 ? 1 : -1;                                              // какая рука ниже
  m.hunch = (r(23) - 0.5) * 0.16;                                            // одно плечо выше
  m.fall = (r(24) - 0.5) * 0.7;                                              // куда заваливается
  m.fade = 1;
  return m;
}

// Поза по состоянию зомби z (из ZombieGame). time — секунды с начала игры
export function poseZombie(m, z, time) {
  const t = ZTYPES[z.type], b = m.b;
  const p = z.phase, s = Math.sin(p), c = Math.cos(p);
  const runner = z.type === 'runner', brute = z.type === 'brute';
  const hit = Math.max(0, 1 - z.hitT / 0.22);           // дёргается от попадания
  let lean = runner ? 0.52 : brute ? 0.24 : 0.32;       // наклон вперёд
  // руки вытянуты к игроку: угол считается от наклонённого торса
  let armsUp = runner ? 0.35 : 1.4 + lean, armSwing = runner ? 0.95 : 0.13;
  let stride = runner ? 0.85 : brute ? 0.4 : 0.5;
  let headYaw = 0, headPitch = -lean * 0.75, bodyFall = 0, sink = 0, twist = s * 0.1, sway = m.hunch + c * (brute ? 0.09 : 0.06);
  let grab = 0, bob = Math.abs(c) * (runner ? 0.05 : 0.03), buckle = 0, shift = s * (runner ? 0.01 : 0.022);

  if (z.state === 'rise') {
    stride = 0; armSwing = 0; bob = 0; shift = 0;
    armsUp = 2.3;                                       // руки тянутся вверх из пола
    lean = 0.05;
    headPitch = -0.5;
    sway = Math.sin(time * 9 + z.seed * 10) * 0.06;
  } else if (z.state === 'stun') {
    stride = 0; armSwing = 0; bob = 0; shift = 0;
    armsUp = 0.25 + Math.sin(time * 5 + z.seed * 9) * 0.1;
    lean = -0.1;
    headYaw = Math.sin(time * 15 + z.seed * 5) * 0.45;
    headPitch = 0.35;
    sway = Math.sin(time * 3.2 + z.seed * 7) * 0.16;
    twist = 0;
  } else if (z.state === 'attack') {
    stride = 0; bob = 0; shift = 0;
    if (z.wind > 0) {
      const k = ease(clamp01(1 - z.wind / t.windup));   // замах
      armsUp = 1.5 + lean + 1.0 * k;
      lean -= 0.3 * k;
    } else {
      const k = clamp01((t.cooldown - z.cd) / 0.22);    // удар и возврат
      const back = clamp01((t.cooldown - z.cd - 0.22) / 0.5);
      const l0 = lean;
      armsUp = 2.5 + l0 - 1.6 * ease(k) + 0.6 * ease(back);
      lean = l0 - 0.3 + 0.75 * ease(k) - 0.45 * ease(back);
      grab = (1 - back) * 0.25;
    }
    sway = Math.sin(time * 2.4 + z.seed * 7) * 0.05;
    twist = 0;
  } else if (z.state === 'dead') {
    const k = clamp01(z.t / 0.5);
    bodyFall = (1 - (1 - k) * (1 - k)) * 1.5 + (k >= 1 ? Math.max(0, 0.07 - (z.t - 0.5) * 0.3) : 0);
    stride = 0; armSwing = 0; bob = 0; twist = m.fall * 0.5 * k; sway = m.fall * 0.3 * k; shift = 0;
    armsUp = (1.5 + lean) * (1 - k) - 0.6 * k;
    lean *= 1 - k;
    headPitch = 0.4 * k;
    headYaw = m.fall * k;
    buckle = Math.sin(k * Math.PI) * 0.9 + 0.12 * k;
    sink = Math.sin(k * Math.PI) * 0.12;
    m.fade = 1 - clamp01((z.t - (ZRULES.deadSec - 0.9)) / 0.9);
  }

  m.body.rotation.set(-bodyFall, 0, 0);
  m.body.position.set(shift, bob - sink, 0);
  b.hips.rotation.y = twist;
  // наклон делят поясница и грудь — спина гнётся, а не ломается в поясе
  const back = lean - hit * 0.28;
  b.torso.rotation.set(back * 0.55, -twist * 0.8, sway * 0.5);
  b.chest.rotation.set(back * 0.45, -twist * 0.9, sway * 0.5);
  b.neck.rotation.set(headPitch - hit * 0.3, headYaw, m.tilt * 0.8 + sway * -0.8);

  // ноги: бедро вперёд — отрицательный угол, колено сгибается назад, стопа остаётся почти ровной
  leg(b.legL, b.shinL, b.footL, -s, c, stride, m.limp === 1, buckle, 0.03);
  leg(b.legR, b.shinR, b.footR, s, -c, stride, m.limp === -1, buckle * 0.7, -0.03);
  if (z.state === 'dead') { b.legL.rotation.z = 0.12; b.legR.rotation.z = -0.1; }

  // руки: вытянуты вперёд (у бегуна машут)
  const lowK = z.state === 'walk' && !runner ? 0.65 : 0.1;   // одна рука ниже другой
  const lowL = m.low === 1 ? lowK : 0, lowR = m.low === -1 ? lowK : 0;
  const open = 0.12 + (brute ? 0.1 : 0);
  b.armL.rotation.set(-(armsUp - lowL) + s * armSwing, 0, open + grab);
  b.armR.rotation.set(-(armsUp - lowR) - s * armSwing, 0, -open - grab);
  const bend = runner && z.state === 'walk' ? -1.1 : -0.3 - 0.12 * Math.sin(p * 0.5 + z.seed * 6);
  b.foreL.rotation.set(bend, 0, -0.08);
  b.foreR.rotation.set(bend * 0.8, 0, 0.08);
  const claw = Math.sin(time * 2.3 + z.seed * 40) * 0.12;
  b.handL.rotation.set(0.25 + claw, 0, 0.1);
  b.handR.rotation.set(0.25 - claw, 0, -0.1);

  m.U.uHit.value = hit;
  const glow = z.state === 'dead' ? Math.max(0, 1 - z.t * 3) : z.state === 'stun' ? 0.35 : 1;
  m.glow = glow;
  m.U.uEye.value.setRGB(2.6 * glow, 2.2 * glow, 1.2 * glow);
  // челюсть: щёлкает при ходьбе, распахнута в замахе, отвисает у мёртвого. Модель слеплена с приоткрытым ртом
  b.jaw.rotation.x = z.state === 'attack' ? 0.4 : z.state === 'dead' ? 0.45 : 0.02 + 0.16 * Math.sin(time * 3.1 + z.seed * 30);
}

function leg(thigh, shin, foot, s, lift, stride, limp, buckle, out) {
  const k = limp ? 0.35 : 1;
  const a = s * stride * k - buckle * 0.8;
  const n = Math.max(0, lift) * stride * 1.3 * k + (limp ? 0.15 : 0.06) + buckle * 1.5;
  thigh.rotation.set(a, limp ? out * 6 : 0, out);
  shin.rotation.x = n;
  foot.rotation.x = -(a + n) * 0.65;
}

const WOUND_BONES = ['chest', 'torso', 'neck', 'legL', 'legR', 'shinL', 'shinR', 'armL', 'armR'];
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _w4 = new THREE.Matrix4();
const seen = new Set();

// Связывает зомби из игры с моделями в сцене мира. ground — высота пола в сцене
export class ZombieView {
  constructor(world, ground, models) {
    this.world = world;
    this.ground = ground;
    this.src = models;
    this.models = new Map();
    this.pool = { walker: [], runner: [], brute: [] };
    this.drops = [];
    this.warmed = new Set();
    this.jobs = [];          // подготовка догруженных моделей: по одному делу за кадр
    this.draw = (fx, floor) => this._draw(fx, floor);
    world.layers.add(this.draw);
  }

  _take(type, seed) {
    const m = this.pool[type].pop() || this._make(type);
    m.root.visible = true;
    return dress(m, seed);
  }

  _make(type) {
    // модель ещё качается — выйдет ходячий в росте нужного типа, в запас он не пойдёт
    const m = buildZombie(type, this.src[type] || this.src.walker);
    m.standIn = !this.src[type];
    m.U.uGround.value = this.ground + 0.004;
    this.world.scene.add(m.root);
    return m;
  }

  _give(m) {
    if (m.standIn) { this._drop(m); return; }
    m.root.visible = false;
    this.pool[m.type].push(m);
  }

  _drop(m) {
    this.world.scene.remove(m.root);
    for (const mat of m.mats) mat.dispose();
    m.mesh.skeleton.dispose();
  }

  // Текстуры — в видеопамять, модели — в запас
  _warm(type) {
    this.warmed.add(type);
    const jobs = ['map', 'normalMap', 'orm'].map((k) => () => this.renderer.initTexture(this.src[type][k]));
    for (let i = 0; i < POOL[type]; i++) jobs.push(() => { if (this.pool[type].length < POOL[type]) this._give(dress(this._make(type), 0.5)); });
    return jobs;
  }

  sync(game, dt) {
    if (this.renderer) {
      for (const type in this.src) if (!this.warmed.has(type)) this.jobs.push(...this._warm(type));
      if (this.jobs.length) this.jobs.shift()();
    }
    seen.clear();
    for (const z of game.zombies) {
      seen.add(z.id);
      let m = this.models.get(z.id);
      if (!m) this.models.set(z.id, m = this._take(z.type, z.seed));
      m.z = z;
      m.root.position.set(z.x, this.ground + (z.yOff || 0), z.z);
      m.root.rotation.y = Math.atan2(-z.x, -z.z);       // лицом к игроку
      poseZombie(m, z, game.time);
      const fx = z.state === 'rise' || m.fade < 1;       // отсечение по полу и тление дороже, включаем только на время
      if (fx !== m.fx) { m.fx = fx; m.mesh.material = m.mats[fx ? 1 : 0]; }
      m.U.uFade.value = 1 - m.fade;
    }
    for (const [id, m] of this.models) {
      if (seen.has(id)) continue;
      this._give(m);
      this.models.delete(id);
    }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const s = this.drops[i];
      s.t += dt;
      if (s.t >= s.life) { this.drops[i] = this.drops[this.drops.length - 1]; this.drops.pop(); continue; }
      s.vy -= s.g * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    }
  }

  // Собирает модели, шейдеры и текстуры заранее, пока идёт отсчёт до первой волны: иначе зомби появляются с рывком
  prewarm(renderer, camera) {
    this.renderer = renderer;
    for (const type in this.src) for (const job of this._warm(type)) job();
    const m = this.pool.walker[0];
    m.root.visible = true;
    try {
      for (const mat of [m.mats[1], m.mats[0]]) { m.mesh.material = mat; renderer.compile(this.world.scene, camera); }
    } catch { /* не критично: соберутся при первом кадре */ }
    m.root.visible = false;
  }

  // Попадание в точке (координаты сцены): брызги и рана на теле
  splat(x, y, z, head = false, id = null) {
    const n = head ? 9 : 6;
    const l = Math.hypot(x, z) || 1;
    for (let i = 0; i < n; i++) {
      const mist = i < (head ? 3 : 2);
      const sp = mist ? 0.5 : 1.7;
      this.drops.push({
        x, y, z, t: 0, mist,
        // разлетаются от игрока и в стороны
        vx: (x / l) * sp + (Math.random() - 0.5) * sp * 1.5, vy: (mist ? 0.25 : 0.7) + Math.random() * sp * 0.7, vz: (z / l) * sp + (Math.random() - 0.5) * sp * 1.5,
        g: mist ? 1.2 : 7, life: (mist ? 0.4 : 0.42) + Math.random() * 0.2,
        size: (mist ? (head ? 0.42 : 0.3) : (head ? 0.2 : 0.15)) * (0.7 + Math.random() * 0.6),
        rot: Math.random() * 6.28, tile: mist ? TILE.mist : Math.random() < 0.5 ? TILE.drops : TILE.splat + (Math.random() < 0.5 ? 1 : 0),
      });
    }
    const m = id != null && this.models.get(id);
    if (m) this._wound(m, x, y, z, head);
  }

  _wound(m, x, y, z, head) {
    // точку переносим в позу покоя через ближайшую кость: там живут координаты текстуры
    let best = null, bd = 1e9;
    for (const n of WOUND_BONES) {
      const d = _w.setFromMatrixPosition(m.b[n].matrixWorld).distanceToSquared(_v.set(x, y, z));
      if (d < bd) { bd = d; best = m.b[n]; }
    }
    const i = m.bones.indexOf(best);
    _m4.copy(m.inverses[i]).invert().multiply(_w4.copy(best.matrixWorld).invert());
    _v.set(x, y, z).applyMatrix4(_m4);
    m.U.uWound.value[m.wound++ % WOUNDS].set(_v.x, _v.y, _v.z, head ? 0.045 : 0.05 + Math.random() * 0.02);
  }

  _draw(fx, floor) {
    const gy = this.ground + 0.012;
    for (const m of this.models.values()) {
      const z = m.z, t = ZTYPES[m.type];
      const up = z.state === 'rise' ? clamp01(1 + (z.yOff || 0) / t.h) : 1;
      const dead = z.state === 'dead', k = dead ? Math.min(1, z.t / 0.5) : 0;
      // тень: у лежащего вытягивается вдоль тела
      const l = Math.hypot(z.x, z.z) || 1, dx = z.x / l, dz = z.z / l;
      const a = 0.62 * up * m.fade, len = t.r * 4.4 + k * t.h * 0.8;
      floor.push(z.x + dx * k * t.h * 0.45, gy, z.z + dz * k * t.h * 0.45, t.r * 4.4, 0, 0, 0, a, Math.atan2(-dx, dz), TILE.shadow, 0, len / (t.r * 4.4));
      if (dead && z.t > 0.45) {
        const g = 1 - Math.exp(-(z.t - 0.45) * 1.4);
        floor.push(z.x + dx * t.h * 0.55, gy + 0.002, z.z + dz * t.h * 0.55, (0.35 + 0.75 * g) * t.h * 0.7, 0.16, 0.012, 0.01, 0.9 * Math.min(1, g * 3) * m.fade, m.seed * 6.28, TILE.pool);
      }
      if (z.state === 'rise') {
        for (let i = 0; i < 4; i++) {
          const q = (z.t * 1.3 + i * 0.25) % 1, an = i * 1.7 + m.seed * 9;
          fx.push(z.x + Math.cos(an) * (0.15 + 0.35 * q), gy + 0.05 + 0.3 * q, z.z + Math.sin(an) * (0.15 + 0.35 * q), 0.35 + 0.5 * q, 0.42, 0.38, 0.33, 0.5 * (1 - q) * Math.min(1, q * 5), an + q, TILE.smoke + i);
        }
      }
      if (m.glow > 0.05 && m.mesh.visible) {
        const e = m.b.neck.matrixWorld;
        for (const s of [0.0325, -0.0325]) {
          _v.set(s, 0.169, 0.088).applyMatrix4(e);
          fx.push(_v.x, _v.y, _v.z, 0.105 * m.scale, 1, 0.78, 0.25, 0.32 * m.glow * up, 0, TILE.glow, 1);
        }
      }
    }
    for (const s of this.drops) {
      const k = s.t / s.life;
      const g = s.mist ? 0.6 + 1.1 * k : 0.7 + 0.5 * k;
      fx.push(s.x, s.y, s.z, s.size * g, 0.36, 0.02, 0.015, (s.mist ? 0.6 : 0.95) * (1 - k * k), s.rot, s.tile);
    }
  }

  // Модели и материалы свои; сетки и текстуры общие и остаются загруженными до следующей игры
  clear() {
    this.world.layers.delete(this.draw);
    for (const m of [...this.models.values(), ...Object.values(this.pool).flat()]) this._drop(m);
    this.models.clear();
    this.jobs = [];
    this.pool = { walker: [], runner: [], brute: [] };
    this.drops = [];
  }

  // Верх головы зомби на экране (для метки громилы)
  headPoint(z) {
    return _v.set(z.x, this.ground + ZTYPES[z.type].h + 0.12 + (z.yOff || 0), z.z);
  }
}
