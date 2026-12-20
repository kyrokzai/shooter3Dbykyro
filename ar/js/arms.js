// Руки от первого лица: процедурные кисти в перчатках с пальцами по позам и рукава.
// Кисть ставится в «гнездо» (рукоять, цевьё, магазин, нож, граната), предплечье продолжает
// ось кисти назад к плечу — так запястье не ломается ни в одной анимации.
//
// Система координат кисти (правая рука): начало — центр запястья, −Z — к костяшкам,
// −X — ладонь, +X — тыльная сторона, +Y — сторона большого пальца.
// Левая рука — зеркальная копия правой (scale.x = −1).
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/three/addons/RoundedBoxGeometry.js';

// Сгибание фаланг (рад): [указательный, средний, безымянный, мизинец] × 3 фаланги,
// thumb: [отведение, сгиб1, сгиб2], spread — веер пальцев
export const POSES = {
  grip: { f: [[0.35, 1.05, 0.55], [1.25, 1.45, 0.85], [1.32, 1.45, 0.85], [1.38, 1.4, 0.8]], thumb: [0.55, 0.55, 0.5], spread: 0.25 },
  support: { f: [[0.95, 1.0, 0.55], [1.0, 1.05, 0.6], [1.05, 1.05, 0.6], [1.1, 1.0, 0.55]], thumb: [0.15, 0.2, 0.15], spread: 0.6 },
  wrap: { f: [[1.15, 1.2, 0.7], [1.25, 1.25, 0.75], [1.3, 1.25, 0.75], [1.35, 1.2, 0.7]], thumb: [0.7, 0.5, 0.4], spread: 0.15 },
  fist: { f: [[1.45, 1.55, 0.9], [1.5, 1.55, 0.9], [1.52, 1.55, 0.9], [1.55, 1.5, 0.85]], thumb: [0.9, 0.7, 0.5], spread: 0 },
  nade: { f: [[0.85, 0.8, 0.5], [0.95, 0.85, 0.55], [1.0, 0.85, 0.55], [1.05, 0.85, 0.5]], thumb: [0.75, 0.35, 0.3], spread: 0.55 },
  mag: { f: [[1.05, 1.1, 0.6], [1.15, 1.15, 0.65], [1.2, 1.15, 0.65], [1.25, 1.1, 0.6]], thumb: [0.45, 0.35, 0.3], spread: 0.2 },
  open: { f: [[0.15, 0.2, 0.1], [0.2, 0.22, 0.12], [0.25, 0.24, 0.14], [0.3, 0.26, 0.15]], thumb: [0.2, 0.1, 0.1], spread: 1 },
  claw: { f: [[0.55, 0.85, 0.7], [0.6, 0.9, 0.75], [0.65, 0.9, 0.75], [0.7, 0.85, 0.7]], thumb: [0.45, 0.35, 0.3], spread: 0.95 },
};

const FINGERS = [
  // y, z (костяшка), длины фаланг, радиус основания, веер (рад при spread=1)
  { y: 0.029, z: -0.093, len: [0.041, 0.025, 0.019], r: 0.0098, fan: 0.07 },
  { y: 0.0095, z: -0.096, len: [0.045, 0.028, 0.02], r: 0.0101, fan: 0.02 },
  { y: -0.0095, z: -0.094, len: [0.042, 0.026, 0.019], r: 0.0096, fan: -0.03 },
  { y: -0.028, z: -0.087, len: [0.033, 0.021, 0.017], r: 0.0086, fan: -0.09 },
];

const capsuleCache = new Map();
function phalanxGeo(r, len) {
  const key = `${r.toFixed(4)}_${len.toFixed(4)}`;
  let g = capsuleCache.get(key);
  if (!g) {
    g = new THREE.CapsuleGeometry(r, len, 4, 10);
    g.rotateX(-Math.PI / 2);      // ось капсулы: +Y → −Z
    g.translate(0, 0, -len / 2);  // сустав в начале координат, кончик в z = −len
    capsuleCache.set(key, g);
  }
  return g;
}

const rbox = (w, h, d, r, mat) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2)), mat);

class Hand {
  constructor(M, mirror) {
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.mirror = mirror;
    const g = new THREE.Group();
    if (mirror) g.scale.x = -1;
    this.root.add(g);
    this.inner = g;

    // ладонь и тыльная сторона
    const palm = rbox(0.03, 0.082, 0.094, 0.012, M.glove);
    palm.position.set(0, 0, -0.05);
    g.add(palm);
    const back = rbox(0.012, 0.07, 0.05, 0.005, M.glovePad);
    back.position.set(0.0135, 0.002, -0.066);
    g.add(back);
    const knuckles = rbox(0.016, 0.074, 0.016, 0.006, M.glovePad);
    knuckles.position.set(0.006, 0.001, -0.09);
    g.add(knuckles);
    const heel = rbox(0.02, 0.05, 0.03, 0.01, M.glove);
    heel.position.set(-0.008, -0.012, -0.02);
    g.add(heel);
    // манжета перчатки
    const cuffGeo = new THREE.CylinderGeometry(0.033, 0.031, 0.045, 20);
    cuffGeo.rotateX(Math.PI / 2);
    const cuff = new THREE.Mesh(cuffGeo, M.glovePad);
    cuff.position.set(0.0, 0, 0.012);
    cuff.scale.set(0.85, 1.05, 1);
    g.add(cuff);
    const strap = rbox(0.008, 0.05, 0.014, 0.003, M.accent);
    strap.position.set(0.028, 0, 0.012);
    g.add(strap);

    // пальцы
    this.fingers = FINGERS.map((F) => {
      const base = new THREE.Group();
      base.position.set(-0.002, F.y, F.z);
      g.add(base);
      const joints = [];
      let parent = base;
      F.len.forEach((L, i) => {
        const j = new THREE.Group();
        if (i > 0) j.position.z = -F.len[i - 1];
        const r = F.r * [1, 0.93, 0.86][i];
        const m = new THREE.Mesh(phalanxGeo(r, L), i === 2 ? M.gloveTip : M.glove);
        j.add(m);
        parent.add(j);
        joints.push(j);
        parent = j;
      });
      return { base, joints, fan: F.fan };
    });

    // большой палец: пястная кость + 2 фаланги
    const tBase = new THREE.Group();
    tBase.position.set(-0.009, 0.03, -0.028);
    g.add(tBase);
    const tDir = new THREE.Vector3(-0.32, 0.52, -0.79).normalize();
    tBase.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), tDir);
    const tMeta = new THREE.Group();
    tBase.add(tMeta);
    tMeta.add(new THREE.Mesh(phalanxGeo(0.0125, 0.034), M.glove));
    const t1 = new THREE.Group(); t1.position.z = -0.034; tMeta.add(t1);
    t1.add(new THREE.Mesh(phalanxGeo(0.0108, 0.03), M.glove));
    const t2 = new THREE.Group(); t2.position.z = -0.03; t1.add(t2);
    t2.add(new THREE.Mesh(phalanxGeo(0.0098, 0.022), M.gloveTip));
    this.thumb = { base: tBase, meta: tMeta, j1: t1, j2: t2 };

    this.pose = clonePose(POSES.grip);
    this.applyPose(this.pose);
  }

  applyPose(p) {
    this.fingers.forEach((fi, i) => {
      fi.base.rotation.set(fi.fan * p.spread, 0, 0);
      fi.joints.forEach((j, k) => { j.rotation.y = p.f[i][k]; });
    });
    const t = this.thumb;
    t.meta.rotation.set(0, p.thumb[0], 0);
    t.j1.rotation.y = p.thumb[1];
    t.j2.rotation.y = p.thumb[2];
  }
}

function clonePose(p) { return { f: p.f.map((a) => a.slice()), thumb: p.thumb.slice(), spread: p.spread }; }

function lerpPose(out, a, b, t) {
  for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) out.f[i][k] = a.f[i][k] + (b.f[i][k] - a.f[i][k]) * t;
  for (let k = 0; k < 3; k++) out.thumb[k] = a.thumb[k] + (b.thumb[k] - a.thumb[k]) * t;
  out.spread = a.spread + (b.spread - a.spread) * t;
  return out;
}

// Отрезок (рукав) между двумя точками: цилиндр с осью +Y, растягивается по длине
function segMesh(r1, r2, mat) {
  const g = new THREE.CylinderGeometry(r2, r1, 1, 22, 1, true);
  g.translate(0, 0.5, 0);
  const m = new THREE.Mesh(g, mat);
  m.matrixAutoUpdate = false;
  return m;
}

const Y = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
function placeSeg(mesh, a, b) {
  _d.subVectors(b, a);
  const len = _d.length();
  _q.setFromUnitVectors(Y, _d.multiplyScalar(1 / (len || 1)));
  _s.set(1, len, 1);
  mesh.matrix.compose(a, _q, _s);
}

class Arm {
  constructor(M, side) {
    this.side = side; // +1 правая, −1 левая
    this.hand = new Hand(M, side < 0);
    this.group = new THREE.Group();
    this.group.add(this.hand.root);
    this.fore = segMesh(0.031, 0.044, M.sleeve);
    this.upper = segMesh(0.046, 0.052, M.sleeve);
    const cuffGeo = new THREE.TorusGeometry(0.034, 0.008, 8, 22);
    this.sleeveCuff = new THREE.Mesh(cuffGeo, M.sleeveDark);
    this.sleeveCuff.matrixAutoUpdate = false;
    this.elbow = new THREE.Mesh(new THREE.SphereGeometry(0.046, 18, 12), M.sleeve);
    this.group.add(this.fore, this.upper, this.sleeveCuff, this.elbow);
    // плечо в пространстве камеры (за кадром снизу)
    this.shoulder = new THREE.Vector3(0.21 * side, -0.36, 0.1);
    this.wrist = new THREE.Vector3();
    this.elbowPos = new THREE.Vector3();
    this.foreLen = 0.27;
    this.shoulderBias = 0.22; // 0 — предплечье строго по оси кисти, 1 — строго к плечу
    this.target = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.poseFrom = clonePose(POSES.grip);
    this.poseTo = POSES.grip;
    this.poseT = 1;
    this.poseDur = 0.12;
  }

  setPose(name, dur = 0.12) {
    const p = POSES[name] || POSES.grip;
    if (p === this.poseTo) return;
    this.poseFrom = clonePose(this.hand.pose);
    this.poseTo = p;
    this.poseT = 0;
    this.poseDur = Math.max(0.001, dur);
  }

  update(dt) {
    // пальцы
    if (this.poseT < 1) {
      this.poseT = Math.min(1, this.poseT + dt / this.poseDur);
      const t = this.poseT * this.poseT * (3 - 2 * this.poseT);
      lerpPose(this.hand.pose, this.poseFrom, this.poseTo, t);
      this.hand.applyPose(this.hand.pose);
    }
    // кисть
    const { pos, quat } = this.target;
    this.hand.root.matrix.compose(pos, quat, _s.set(1, 1, 1));
    this.hand.root.matrixWorldNeedsUpdate = true;
    // запястье и направление предплечья: ось кисти назад (+Z) с небольшим доворотом к плечу
    this.wrist.set(0, 0, 0.03).applyQuaternion(quat).add(pos);
    const back = _v.set(0, 0, 1).applyQuaternion(quat);
    _d.subVectors(this.shoulder, this.wrist).normalize();
    back.multiplyScalar(1 - this.shoulderBias).addScaledVector(_d, this.shoulderBias).normalize();
    this.elbowPos.copy(this.wrist).addScaledVector(back, this.foreLen);
    placeSeg(this.fore, this.wrist, this.elbowPos);
    placeSeg(this.upper, this.elbowPos, this.shoulder);
    this.elbow.position.copy(this.elbowPos);
    // отворот рукава у запястья
    const cuffAt = _s.copy(this.wrist).addScaledVector(back, 0.035);
    _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), back);
    this.sleeveCuff.matrix.compose(cuffAt, _q, new THREE.Vector3(1, 1, 1));
  }
}

export class Arms {
  constructor(M) {
    this.right = new Arm(M, 1);
    this.left = new Arm(M, -1);
    this.group = new THREE.Group();
    this.group.add(this.right.group, this.left.group);
  }

  update(dt) {
    this.right.update(dt);
    this.left.update(dt);
  }
}

// Ориентация кисти по двум направлениям: fwd — от запястья к костяшкам, thumb — сторона большого пальца
export function handQuat(fwd, thumb, out = new THREE.Quaternion()) {
  const z = new THREE.Vector3(...fwd).normalize().negate();
  const y = new THREE.Vector3(...thumb);
  y.addScaledVector(z, -y.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

// Гнездо: позиция запястья + ориентация (в системе родителя)
export function socket(pos, fwd, thumb, extra = {}) {
  return { pos: new THREE.Vector3(...pos), quat: handQuat(fwd, thumb), ...extra };
}

// Гнездо «кисть обхватывает рукоять»: center — центр рукояти, axis — куда смотрит линия костяшек
// (вдоль рукояти, к указательному), back — куда смотрит тыльная сторона (для левой — ладонь), r — толщина
export function gripSocket(center, axis, back, { left = false, r = 0.03, depth = 0.08, pose = 'grip' } = {}) {
  const Yv = new THREE.Vector3(...axis).normalize();
  const Xv = new THREE.Vector3(...back);
  Xv.addScaledVector(Yv, -Xv.dot(Yv)).normalize();
  const Zv = new THREE.Vector3().crossVectors(Xv, Yv);
  const hx = (left ? 1 : -1) * r, hz = -depth;
  const wrist = new THREE.Vector3(...center).addScaledVector(Xv, -hx).addScaledVector(Zv, -hz);
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(Xv, Yv, Zv));
  return { pos: wrist, quat, pose };
}
