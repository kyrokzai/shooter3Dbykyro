// 3D-слой поверх камеры: оружие в руках, движение (шаги, инерция, спринт), отдача, вспышки,
// гильзы, перезарядка руками, затвор снайперки, нож, бросок гранаты.
// Плюс «мировой» слой: гранаты и дым, привязанные к комнате по гироскопу.
import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/three/addons/RoomEnvironment.js';
import { Armory } from './models.js';
import { Arms, handQuat, gripSocket } from './arms.js';
import { World } from './world.js';
import { SpriteBatch, TILE } from './sprites.js';
import { loadModel } from './assets.js';

const SKY = new THREE.Color(0xdfe8ff);
const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (p, a, b) => clamp01((p - a) / (b - a));
// «Колокол»: 0 → 1 на [a, b], держится до c, спадает к d
const bell = (p, a, b, c, d) => (p < b ? ease(seg(p, a, b)) : p < c ? 1 : 1 - ease(seg(p, c, d)));

function keys(list) {
  return list.map((k) => ({ t: k.t, pos: new THREE.Vector3(...k.pos), quat: handQuat(k.fwd, k.thumb) }));
}
function sampleKeys(K, t, outPos, outQuat) {
  if (t <= K[0].t) { outPos.copy(K[0].pos); outQuat.copy(K[0].quat); return; }
  for (let i = 1; i < K.length; i++) {
    if (t <= K[i].t) {
      const a = K[i - 1], b = K[i];
      const u = ease((t - a.t) / (b.t - a.t));
      outPos.lerpVectors(a.pos, b.pos, u);
      outQuat.slerpQuaternions(a.quat, b.quat, u);
      return;
    }
  }
  const l = K[K.length - 1];
  outPos.copy(l.pos); outQuat.copy(l.quat);
}

// Ключевые положения левой кисти (пространство камеры). thumb — сторона большого пальца:
// у ножа это направление клинка, у гранаты — запал.
const KNIFE_KEYS = keys([
  { t: 0.12, pos: [0.13, -0.04, -0.4], fwd: [-0.2, 0.2, -0.96], thumb: [0.4, 0.88, 0.2] },
  { t: 0.24, pos: [0.0, -0.09, -0.45], fwd: [-0.15, -0.1, -0.98], thumb: [-0.7, 0.68, -0.1] },
  { t: 0.34, pos: [-0.19, -0.17, -0.4], fwd: [-0.35, -0.45, -0.82], thumb: [-0.9, 0.1, 0.4] },
  { t: 0.48, pos: [-0.24, -0.44, -0.3], fwd: [-0.35, -0.45, -0.82], thumb: [-0.9, 0.1, 0.4] },
]);
const THROW_KEYS = keys([
  { t: 0.16, pos: [-0.12, -0.14, -0.32], fwd: [0.2, 0.9, -0.35], thumb: [0.15, 0.4, -0.9] },
  { t: 0.27, pos: [-0.125, -0.13, -0.315], fwd: [0.2, 0.9, -0.35], thumb: [0.15, 0.4, -0.9] },
  { t: 0.34, pos: [-0.135, -0.15, -0.3], fwd: [0.2, 0.9, -0.35], thumb: [0.15, 0.4, -0.9] },
  { t: 0.46, pos: [-0.25, -0.01, -0.3], fwd: [0.15, 0.55, -0.82], thumb: [0.1, 0.8, 0.55] },
  { t: 0.58, pos: [-0.07, -0.01, -0.5], fwd: [0.15, 0.25, -0.96], thumb: [0.2, 0.95, 0.15] },
  { t: 0.7, pos: [0.02, -0.19, -0.47], fwd: [0.3, -0.35, -0.88], thumb: [0.2, 0.9, -0.3] },
  { t: 0.86, pos: [-0.1, -0.44, -0.3], fwd: [0.3, -0.35, -0.88], thumb: [0.2, 0.9, -0.3] },
]);

// Заражённый: оружия нет, левая кисть держит нож, правая — растопыренные пальцы
const MELEE_L = { pos: new THREE.Vector3(-0.16, -0.135, -0.36), quat: handQuat([0.15, 0.35, -0.92], [0.35, 0.9, 0.25]) };
const MELEE_R = { pos: new THREE.Vector3(0.19, -0.14, -0.38), quat: handQuat([-0.2, 0.35, -0.91], [-0.85, 0.3, 0.1]) };

export const ACTION_DUR = { knife: 0.62, throw: 1.0 };
export const THROW_RELEASE = 0.58;

let assets = null;
// Модели рук и оружия. Можно звать заранее, пока открыто меню
export function loadViewModels() {
  assets ||= Promise.all(['arm', 'w-rifle', 'w-sniper', 'w-pistol', 'w-gear'].map(loadModel))
    .then(([arm, rifle, sniper, pistol, gear]) => ({ arm, rifle, sniper, pistol, gear }));
  assets.catch(() => { assets = null; });
  return assets;
}

export class View3D {
  constructor(canvas, models) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 20);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();

    this.hemi = new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 0.9);
    this.scene.add(this.hemi);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-0.6, 1.2, 0.8);
    this.scene.add(key);
    this.key = key;
    const rim = new THREE.DirectionalLight(0xffd2b0, 0.6);
    rim.position.set(1, 0.2, -1);
    this.scene.add(rim);

    this.muzzleLight = new THREE.PointLight(0xffa24a, 0, 1.4, 2);
    this.scene.add(this.muzzleLight);

    this.armory = new Armory(models);
    this.models = this.armory.weapons;
    this.rig = new THREE.Group();
    this.scene.add(this.rig);
    for (const m of Object.values(this.models)) {
      m.group.visible = false;
      m.magBase = m.mag.position.clone();
      if (m.bolt) m.boltBase = m.bolt.position.clone();
      if (m.slide) m.slideBase = m.slide.position.clone();
      this.rig.add(m.group);
    }

    // руки
    this.arms = new Arms(models.arm);
    this.scene.add(this.arms.group);
    this.knife = this.armory.knife();
    this.knife.position.set(-0.031, 0.0, -0.052);
    this.knife.visible = false;
    this.arms.left.hand.inner.add(this.knife);
    this.handNades = {};
    for (const kind of ['flash', 'smoke']) {
      const n = this.armory.grenade(kind);
      n.group.position.set(-0.04, -0.005, -0.06);
      n.group.visible = false;
      this.arms.left.hand.inner.add(n.group);
      this.handNades[kind] = n;
    }
    this.pinFly = null;

    // мир (гранаты и дым)
    this.world = new World(this.armory, this.env);

    // вспышка, дым из ствола, искры — один вызов отрисовки
    this.vfx = new SpriteBatch(this.scene, 48, { near: [0.03, 0.12], order: 5 });
    this.puffs = [];

    // гильзы — тоже один вызов
    this.shells = [];
    this.shellMesh = new THREE.InstancedMesh(new THREE.LatheGeometry([
      [0, -0.5], [0.0046, -0.5], [0.0046, -0.45], [0.0037, -0.43], [0.0037, -0.4], [0.0045, -0.38], [0.0044, 0.5], [0.0036, 0.5], [0.0036, 0.1], [0, 0.1],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 10), this.armory.brass, 14);
    this.shellMesh.frustumCulled = false;
    this.shellMesh.visible = false;
    this.scene.add(this.shellMesh);
    for (let i = 0; i < 14; i++) this.shells.push({ pos: new THREE.Vector3(), rot: new THREE.Euler(), v: new THREE.Vector3(), w: new THREE.Vector3(), len: 0.02, life: 0, delay: 0 });
    this.shellIdx = 0;

    this.cur = null;
    this.curId = null;
    this.ads = 0;
    this.adsTarget = 0;
    this.recoil = { z: 0, pitch: 0, yaw: 0, roll: 0 };
    this.sway = { x: 0, y: 0, rx: 0, ry: 0, rz: 0 };
    this.reload = null;   // {t0, dur}
    this.swap = null;     // {t0, dur, to}
    this.action = null;   // {type: 'knife'|'throw', t0, dur, kind, fired}
    this.bolt = null;     // {t0}
    this.slideKick = 0;
    this.sprintBlock = 0;
    this.sprintW = 0;
    this.flashUntil = 0;
    this.time = 0;
    this.hidden = false;
    this.melee = false;   // заражённый: только нож
    this._mo = new THREE.Vector3();
    this.events = [];
    this.motion = null;

    this._tint = new THREE.Color();
    this.tmpV = new THREE.Vector3();
    this.tmpQ = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._m = new THREE.Matrix4();
    this._kp = new THREE.Vector3();
    this._kq = new THREE.Quaternion();
  }

  // quality — доля полного разрешения (см. Governor)
  resize(w, h, quality = 1) {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * quality);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w >= h ? 52 : 70;
    this.camera.updateProjectionMatrix();
  }

  // Свет комнаты с камеры: в тёмной комнате темнеют и зомби, и оружие (оружие слабее, чтобы было видно)
  setRoomLight({ k, tint, side }) {
    const own = 0.35 + 0.65 * k, c = this._tint.setRGB(tint[0], tint[1], tint[2]);
    this.scene.environmentIntensity = 0.75 * own;
    this.hemi.intensity = 0.9 * own;
    this.key.intensity = 1.6 * own;
    this.key.position.x = -0.6 + side * 1.6;
    this.hemi.color.copy(SKY).multiply(c);
    this.key.color.copy(c);
    this.world.setLight(k, c);
    this.vfx.setLight(c);
  }

  // Шейдеры и текстуры готовятся до боя: без рывка при первой смене оружия и первом выстреле
  prewarm() {
    const shown = [...Object.values(this.models).map((m) => m.group), this.knife, ...Object.values(this.handNades).map((n) => n.group), this.shellMesh];
    const was = shown.map((o) => o.visible);
    for (const o of shown) o.visible = true;
    this.renderer.compile(this.scene, this.camera);
    this.scene.traverse((o) => {
      const m = o.material;
      if (m) for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) this.renderer.initTexture(t);
    });
    shown.forEach((o, i) => { o.visible = was[i]; });
  }

  setWeapon(id, animate = true) {
    if (id === this.curId && !this.swap) return;
    if (!this.cur || !animate) { this._show(id); return; }
    this.reload = null;
    this.swap = { t0: this.time, dur: 0.5, to: id, swapped: false };
  }

  _show(id) {
    for (const [k, m] of Object.entries(this.models)) m.group.visible = k === id;
    this.cur = this.models[id];
    this.curId = id;
    this.cur.mag.position.copy(this.cur.magBase);
    this.cur.mag.visible = true;
    this.bolt = null;
  }

  setAds(on) { this.adsTarget = on && !this.melee ? 1 : 0; }

  // Попадание по игроку: оружие дёргает в случайную сторону (k — сила 0..1)
  flinch(k = 0.5) {
    const s = 0.5 + k;
    const r = this.recoil;
    r.pitch += 0.045 * s;
    r.yaw += (Math.random() - 0.5) * 0.09 * s;
    r.roll += (Math.random() - 0.5) * 0.12 * s;
    r.z += 0.012 * s;
    this.sprintBlock = Math.max(this.sprintBlock, 0.4);
  }

  setMelee(on) {
    this.melee = !!on;
    if (on) { this.cancelReload(); this.swap = null; this.bolt = null; this.adsTarget = 0; }
  }

  get busy() { return !!this.reload || !!this.swap || !!this.action; }

  startReload(dur) {
    if (!this.cur) return;
    this.reload = { t0: this.time, dur };
    this.bolt = null;
  }

  cancelReload() {
    this.reload = null;
    if (this.cur) { this.cur.mag.position.copy(this.cur.magBase); this.cur.mag.visible = true; }
  }

  // Быстрый удар ножом / бросок гранаты
  startAction(type, kind) {
    if (!this.cur || this.action) return false;
    this.cancelReload();
    this.bolt = null;
    this.action = { type, kind, t0: this.time, dur: ACTION_DUR[type], fired: false, pin: false };
    this.sprintBlock = Math.max(this.sprintBlock, ACTION_DUR[type] + 0.3);
    return true;
  }

  fire(w) {
    if (!this.cur) return;
    const k = this.ads > 0.5 ? 0.55 : 1;
    this.recoil.z += w.recoil.kick * k;
    this.recoil.pitch += w.recoil.pitch * k;
    this.recoil.yaw += (Math.random() - 0.5) * w.recoil.pitch * 0.4;
    this.recoil.roll += (Math.random() - 0.5) * w.recoil.pitch * 0.5;
    this.flashUntil = this.time + (w.id === 'sniper' ? 0.07 : 0.045);
    this.flash = { rot: Math.random() * 6, k: (0.8 + Math.random() * 0.45) * this.cur.flash, tile: TILE.star + (Math.random() < 0.5 ? 0 : 1) };
    if (this.puffs.length > 10) this.puffs.shift();
    this.puffs.push({ t: -0.03, life: 0.55 + Math.random() * 0.3, k: this.cur.flash, rot: Math.random() * 6, tile: TILE.smoke + ((Math.random() * 4) | 0), pos: null, dx: (Math.random() - 0.5) * 0.08 });
    this.sprintBlock = Math.max(this.sprintBlock, 0.7);
    if (w.id === 'sniper') this.bolt = { t0: this.time + 0.12 };
    if (w.id === 'pistol') this.slideKick = 1;
    this.spawnShell(w.id === 'sniper' ? 0.5 : 0);
  }

  spawnShell(delay = 0) {
    const s = this.shells[this.shellIdx++ % this.shells.length];
    const rnd = Math.random;
    this.cur.eject.getWorldPosition(s.pos);
    s.len = this.cur.shell;
    s.rot.set(rnd() * 3, rnd() * 3, Math.PI / 2);
    s.v.set(0.7 + rnd() * 0.35, 0.55 + rnd() * 0.3, 0.15 + rnd() * 0.2);
    s.w.set(rnd() * 20, rnd() * 20, rnd() * 20);
    s.life = 0.9 + delay;
    s.delay = delay;
  }

  drainEvents() { const e = this.events; this.events = []; return e; }

  // Гнездо оружия → пространство камеры
  _socketCam(sock, outPos, outQuat, local = null) {
    const g = this.cur.group;
    outPos.copy(sock.pos);
    if (local) outPos.add(local);
    outPos.applyMatrix4(g.matrixWorld);
    g.getWorldQuaternion(this._q);
    outQuat.copy(this._q).multiply(sock.quat);
  }

  update(dt) {
    this.time += dt;
    const t = this.time;
    const mo = this.motion;

    this.ads += (this.adsTarget - this.ads) * Math.min(1, dt * 12);
    if (Math.abs(this.ads - this.adsTarget) < 0.002) this.ads = this.adsTarget;

    const r = this.recoil;
    const kz = Math.exp(-dt * 13), kp = Math.exp(-dt * 10);
    r.z *= kz; r.pitch *= kp; r.yaw *= kp; r.roll *= kp;
    this.slideKick *= Math.exp(-dt * 22);
    this.sprintBlock = Math.max(0, this.sprintBlock - dt);

    this._updateShells(dt);
    this._updatePin(dt);
    this.world.update(dt);
    if (!this.cur) return;

    const m = this.cur;
    const a = ease(this.ads);
    const free = 1 - a * 0.85;

    // ---------- базовая поза: от бедра ↔ прицел ----------
    const adsPos = [-m.sight.x, -m.sight.y, -m.adsDist - m.sight.z];
    let px = lerp(m.hip.pos[0], adsPos[0], a);
    let py = lerp(m.hip.pos[1], adsPos[1], a);
    let pz = lerp(m.hip.pos[2], adsPos[2], a) + r.z;
    let rx = lerp(m.hip.rot[0], 0, a) + r.pitch;
    let ry = lerp(m.hip.rot[1], 0, a) + r.yaw;
    let rz = lerp(m.hip.rot[2], 0, a) + r.roll;

    // дыхание
    px += Math.sin(t * 1.1) * 0.0035 * free;
    py += Math.sin(t * 2.2) * 0.0028 * free;
    rx += Math.sin(t * 1.7) * 0.004 * free;

    // шаги: «восьмёрка»
    const move = mo ? mo.move : 0;
    if (move > 0.001) {
      const ph = mo.phase;
      const A = (0.007 + 0.012 * move) * move * free;
      px += Math.sin(ph) * A;
      py += -Math.abs(Math.cos(ph)) * A * 1.1 + A * 0.5;
      rz += Math.sin(ph) * A * 2.2;
      rx += Math.cos(ph * 2) * A * 0.8;
    }

    // инерция при поворотах телефона
    const ang = mo ? mo.ang : null;
    const sw = this.sway;
    const k = 1 - Math.exp(-dt * 10);
    const ty = ang ? ang.y : 0, tx = ang ? ang.x : 0;
    const lim = (v, l) => Math.max(-l, Math.min(l, v));
    sw.x += (lim(ty * 0.011, 0.028) - sw.x) * k;
    sw.y += (lim(-tx * 0.011, 0.024) - sw.y) * k;
    sw.ry += (lim(-ty * 0.05, 0.13) - sw.ry) * k;
    sw.rx += (lim(-tx * 0.05, 0.11) - sw.rx) * k;
    sw.rz += (lim(ty * 0.035, 0.09) - sw.rz) * k;
    const swk = 1 - a * 0.75;
    px += sw.x * swk; py += sw.y * swk;
    rx += sw.rx * swk; ry += sw.ry * swk; rz += sw.rz * swk;

    // спринт: оружие опущено и развёрнуто
    const sprintWant = mo && !this.action && !this.reload && this.sprintBlock <= 0 && this.adsTarget === 0 ? mo.sprint : 0;
    this.sprintW += (sprintWant - this.sprintW) * (1 - Math.exp(-dt * (sprintWant > this.sprintW ? 7 : 16)));
    const s = ease(clamp01(this.sprintW));
    if (s > 0.001) {
      const ph = mo ? mo.phase : 0;
      px += -0.05 * s + Math.sin(ph) * 0.018 * s;
      py += -0.035 * s - Math.abs(Math.cos(ph)) * 0.02 * s;
      pz += 0.03 * s;
      rx += -0.38 * s;
      ry += 0.7 * s;
      rz += 0.5 * s + Math.sin(ph) * 0.06 * s;
    }

    // ---------- действия ----------
    let reloadP = -1, actionP = -1;
    if (this.reload) {
      reloadP = (t - this.reload.t0) / this.reload.dur;
      if (reloadP >= 1) { this.cancelReload(); reloadP = -1; } else {
        const tilt = bell(reloadP, 0, 0.18, 0.8, 1);
        px -= 0.025 * tilt;
        py += 0.035 * tilt;
        pz += 0.02 * tilt;
        rz -= 0.38 * tilt;
        rx += 0.12 * tilt;
        ry += 0.1 * tilt;
      }
    }
    if (this.swap) {
      const p = (t - this.swap.t0) / this.swap.dur;
      if (p >= 0.5 && !this.swap.swapped) { this._show(this.swap.to); this.swap.swapped = true; }
      if (p >= 1) this.swap = null;
      else {
        const d = Math.sin(p * Math.PI);
        py -= 0.32 * d;
        rx -= 0.6 * d;
      }
    }
    const act = this.action;
    if (act) {
      actionP = (t - act.t0) / act.dur;
      if (actionP >= 1) { this.action = null; actionP = -1; } else if (act.type === 'knife') {
        const w = bell(actionP, 0, 0.1, 0.48, 0.66);
        py -= 0.09 * w; px += 0.03 * w;
        rx -= 0.4 * w; ry -= 0.28 * w; rz -= 0.25 * w;
        if (!act.fired && actionP * act.dur >= 0.24) { act.fired = true; this.events.push({ type: 'strike' }); }
      } else if (act.type === 'throw') {
        const w = bell(actionP, 0, 0.14, 0.78, 1);
        py -= 0.07 * w; px += 0.035 * w;
        rx -= 0.22 * w; rz -= 0.32 * w;
        if (!act.pin && actionP >= 0.3) { act.pin = true; this._launchPin(act.kind); this.events.push({ type: 'pin', kind: act.kind }); }
      }
    }

    const mm = this.cur;
    mm.group.position.set(px, py, pz);
    mm.group.rotation.set(rx, ry, rz);
    const scopeHide = this.curId === 'sniper' && this.ads > 0.9;
    mm.group.visible = !this.hidden && !scopeHide && !this.melee;
    this.arms.group.visible = !this.hidden && !scopeHide;
    mm.group.updateMatrixWorld(true);

    // затвор пистолета
    if (mm.slide) mm.slide.position.z = mm.slideBase.z + 0.026 * this.slideKick;

    // ---------- кисти ----------
    const R = this.arms.right, L = this.arms.left;
    const sk = mm.sockets;
    this._socketCam(sk.gripR, R.target.pos, R.target.quat);
    this._socketCam(sk.supportL, L.target.pos, L.target.quat);
    let rPose = 'grip', lPose = sk.supportL.pose || 'support';
    if (this.melee) {
      // кисти держатся там же, где было бы оружие: качание, шаги и спринт сохраняются
      const o = this._mo.set(px - m.hip.pos[0], py - m.hip.pos[1], pz - m.hip.pos[2]);
      R.target.pos.copy(MELEE_R.pos).add(o); R.target.quat.copy(MELEE_R.quat);
      L.target.pos.copy(MELEE_L.pos).add(o); L.target.quat.copy(MELEE_L.quat);
      rPose = 'claw'; lPose = 'fist';
    }

    // перезарядка: левая рука к магазину, тянет вниз, вставляет новый
    if (reloadP >= 0) {
      let off = 0;
      if (reloadP < 0.14) off = 0;
      else if (reloadP < 0.38) off = -0.32 * ease(seg(reloadP, 0.14, 0.38));
      else if (reloadP < 0.56) off = -0.32;
      else if (reloadP < 0.78) off = -0.32 * (1 - ease(seg(reloadP, 0.56, 0.78)));
      else if (reloadP < 0.84) off = 0.006 * Math.sin(seg(reloadP, 0.78, 0.84) * Math.PI);
      const magV = this.tmpV.set(0, off, -off * 0.12);
      m.mag.position.copy(m.magBase).add(magV);
      m.mag.visible = off > -0.3;
      const wMag = reloadP < 0.14 ? ease(seg(reloadP, 0.02, 0.14)) : reloadP < 0.84 ? 1 : 1 - ease(seg(reloadP, 0.84, 0.97));
      if (wMag > 0) {
        this._socketCam(sk.magL, this._kp, this._kq, magV);
        L.target.pos.lerp(this._kp, wMag);
        L.target.quat.slerp(this._kq, wMag);
        lPose = wMag > 0.5 ? 'mag' : lPose;
      }
    } else if (!this.reload && m.mag.position.y !== m.magBase.y) m.mag.position.copy(m.magBase);

    // затвор снайперки: правая рука дёргает рукоять
    R.shoulderBias = 0.22;
    if (this.bolt && mm.bolt) {
      const bp = (t - this.bolt.t0) / 0.9;
      if (bp >= 1) { this.bolt = null; mm.bolt.position.copy(mm.boltBase); mm.boltArm.rotation.z = 0; }
      else if (bp > 0) {
        const lift = bell(bp, 0.14, 0.28, 0.7, 0.82);
        const back = bell(bp, 0.28, 0.45, 0.5, 0.68);
        mm.boltArm.rotation.z = 1.05 * lift;
        mm.bolt.position.z = mm.boltBase.z + 0.075 * back;
        const wb = bell(bp, 0.0, 0.14, 0.82, 1.0);
        if (wb > 0 && mm.knob) {
          mm.group.updateMatrixWorld(true);
          const kl = mm.group.worldToLocal(mm.knob.getWorldPosition(this.tmpV));
          const ks = gripSocket(kl.toArray(), [0, 0.88, 0.47], [0.95, 0.14, -0.26], { r: 0.02, depth: 0.072, pose: 'wrap' });
          this._socketCam(ks, this._kp, this._kq);
          R.target.pos.lerp(this._kp, wb);
          R.target.quat.slerp(this._kq, wb);
          R.shoulderBias = 0.22 + 0.3 * wb;
          if (wb > 0.5) rPose = 'wrap';
        }
      }
    }

    // нож и граната: левая кисть по ключевым точкам
    L.shoulderBias = 0.22;
    this.knife.visible = this.melee;
    for (const n of Object.values(this.handNades)) n.group.visible = false;
    if (act && actionP >= 0) {
      const tt = actionP * act.dur;
      const K = act.type === 'knife' ? KNIFE_KEYS : THROW_KEYS;
      const tEnd = act.type === 'knife' ? 0.48 : 0.86;
      const w = tt < K[0].t ? ease(seg(tt, 0, K[0].t)) : tt <= tEnd ? 1 : 1 - ease(seg(tt, tEnd, act.dur));
      sampleKeys(K, tt, this._kp, this._kq);
      L.target.pos.lerp(this._kp, w);
      L.target.quat.slerp(this._kq, w);
      L.shoulderBias = 0.22 + 0.5 * w;
      if (act.type === 'knife') {
        this.knife.visible = this.melee || (tt > 0.05 && tt < 0.52);
        if (w > 0.4) lPose = 'fist';
      } else {
        const n = this.handNades[act.kind];
        if (n) {
          n.group.visible = tt > 0.06 && tt < THROW_RELEASE;
          n.pin.visible = tt < 0.3 * act.dur;
        }
        if (tt >= THROW_RELEASE && !act.fired) {
          act.fired = true;
          const hn = this.handNades[act.kind];
          hn.group.getWorldPosition(this.tmpV);
          this.events.push({ type: 'release', kind: act.kind, pos: this.tmpV.clone() });
        }
        if (w > 0.4) lPose = tt < THROW_RELEASE ? 'nade' : 'open';
      }
    }
    R.setPose(rPose, 0.1);
    L.setPose(lPose, act ? 0.07 : 0.12);
    this.arms.update(dt);

    // вспышка
    this._updateFlash(dt, t < this.flashUntil && mm.group.visible);
  }

  _updateFlash(dt, on) {
    const fx = this.vfx, m = this.cur, at = this.tmpV;
    fx.begin();
    this.muzzleLight.intensity = 0;
    if (on || this.puffs.length) m.muzzle.getWorldPosition(at);
    if (on) {
      const { rot, k, tile } = this.flash;
      // язык пламени тянется по стволу: направление ствола на экране
      const d = this._p.set(0, 0, -1).transformDirection(m.group.matrixWorld);
      const z = -at.z, sx = d.x + at.x / z * d.z, sy = d.y + at.y / z * d.z, len = Math.hypot(sx, sy);
      const L = 0.2 * k;
      fx.push(at.x, at.y, at.z, 0.42 * k, 1, 0.75, 0.45, 0.5, 0, TILE.glow, 1);
      fx.push(at.x + sx * L * 0.45, at.y + sy * L * 0.45, at.z, L, 1, 0.9, 0.7, 1, Math.atan2(sy, sx) - Math.PI / 2, TILE.flame, 1, Math.max(0.5, Math.min(1.4, len * 2)));
      fx.push(at.x, at.y, at.z + 0.004, 0.26 * k, 1, 0.92, 0.75, 1, rot, tile, 1);
      this.muzzleLight.position.copy(at);
      this.muzzleLight.intensity = this.curId === 'sniper' ? 6 : 3.5;
    }
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.t += dt;
      if (p.t >= p.life) { this.puffs.splice(i, 1); continue; }
      if (p.t <= 0) continue;
      p.pos ||= at.clone();
      const q = p.t / p.life;
      fx.push(p.pos.x + p.dx * q, p.pos.y + 0.09 * q, p.pos.z - 0.05 * q, (0.05 + 0.16 * Math.sqrt(q)) * p.k, 0.8, 0.8, 0.78, 0.3 * (1 - q) * (1 - q), p.rot + q * 0.5, p.tile);
    }
    fx.end(null);
  }

  _updateShells(dt) {
    let n = 0;
    for (const s of this.shells) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.delay > 0) {
        s.delay -= dt;
        if (this.cur) this.cur.eject.getWorldPosition(s.pos);
        continue;
      }
      s.v.y -= 3.2 * dt;
      s.pos.addScaledVector(s.v, dt);
      s.rot.x += s.w.x * dt; s.rot.y += s.w.y * dt; s.rot.z += s.w.z * dt;
      this.shellMesh.setMatrixAt(n++, this._m.compose(s.pos, this._q.setFromEuler(s.rot), this._p.set(1, s.len, 1)));
    }
    this.shellMesh.count = n;
    this.shellMesh.visible = n > 0 && !this.hidden;
    if (n) this.shellMesh.instanceMatrix.needsUpdate = true;
  }

  _launchPin(kind) {
    const n = this.handNades[kind];
    if (!n) return;
    const pin = n.pin.clone();
    n.pin.getWorldPosition(pin.position);
    n.pin.getWorldQuaternion(pin.quaternion);
    this.scene.add(pin);
    this.pinFly = { obj: pin, v: new THREE.Vector3(0.35, 0.5, 0.25), w: new THREE.Vector3(9, 4, 12), life: 0.7 };
  }

  _updatePin(dt) {
    const p = this.pinFly;
    if (!p) return;
    p.life -= dt;
    p.v.y -= 3 * dt;
    p.obj.position.addScaledVector(p.v, dt);
    p.obj.rotation.x += p.w.x * dt; p.obj.rotation.y += p.w.y * dt; p.obj.rotation.z += p.w.z * dt;
    if (p.life <= 0) { this.scene.remove(p.obj); this.pinFly = null; }
  }

  // Ориентация и угол обзора «мира» (совпадает с видео камеры)
  setWorldView(quat, fovY, aspect) { this.world.setView(quat, fovY, aspect); }

  render() {
    const r = this.renderer;
    r.clear();
    if (this.world.active) {
      this.world.flush();
      r.render(this.world.scene, this.world.camera);
      r.clearDepth();
    }
    r.render(this.scene, this.camera);
  }
}
