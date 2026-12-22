// Руки от первого лица: перчатка и рукав одной сеткой на костях, пальцы сгибаются по позам.
// Кисть ставится в «гнездо» (рукоять, цевьё, магазин, нож, граната), предплечье продолжает
// ось кисти назад к плечу — так запястье не ломается ни в одной анимации.
//
// Система координат кисти (правая рука): начало — центр запястья, −Z — к костяшкам,
// −X — ладонь, +X — тыльная сторона, +Y — сторона большого пальца.
// Левая рука — зеркальная копия правой (scale.x = −1).
import * as THREE from 'three';
import { makeBones } from './assets.js';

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

const FAN = [0.07, 0.02, -0.03, -0.09];   // веер пальцев (рад при spread = 1)

// Кисть: место в сцене (root), зеркало для левой (inner) и кости пальцев. Нож и гранаты цепляются к inner
class Hand {
  constructor(bones, mirror) {
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.inner = new THREE.Group();
    if (mirror) this.inner.scale.x = -1;
    this.root.add(this.inner);
    this.inner.add(bones.hand);
    this.b = bones;
    this.pose = clonePose(POSES.grip);
    this.applyPose(this.pose);
  }

  applyPose(p) {
    const b = this.b;
    for (let i = 0; i < 4; i++) {
      b[`f${i}b`].rotation.x = FAN[i] * p.spread;
      for (let k = 0; k < 3; k++) b[`f${i}${k}`].rotation.y = p.f[i][k];
    }
    for (let k = 0; k < 3; k++) b[`t${k}`].rotation.y = p.thumb[k];
  }
}

function clonePose(p) { return { f: p.f.map((a) => a.slice()), thumb: p.thumb.slice(), spread: p.spread }; }

function lerpPose(out, a, b, t) {
  for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) out.f[i][k] = a.f[i][k] + (b.f[i][k] - a.f[i][k]) * t;
  for (let k = 0; k < 3; k++) out.thumb[k] = a.thumb[k] + (b.thumb[k] - a.thumb[k]) * t;
  out.spread = a.spread + (b.spread - a.spread) * t;
  return out;
}

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _m = new THREE.Matrix4();

class Arm {
  constructor(model, material, side) {
    this.side = side; // +1 правая, −1 левая
    this.group = new THREE.Group();
    const { bones, byName, inverses } = makeBones(model.head);
    this.hand = new Hand(byName, side < 0);
    this.fore = byName.fore;
    this.upper = byName.upper;
    this.fore.matrixAutoUpdate = this.upper.matrixAutoUpdate = false;
    // вся рука — одна сетка на костях; левая — та же сетка в зеркале
    const mesh = new THREE.SkinnedMesh(model.geometry, material);
    mesh.scale.x = side;
    mesh.frustumCulled = false;
    mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
    this.mesh = mesh;
    this.group.add(this.hand.root, this.fore, this.upper, mesh);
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

  // Ставит кость рукава: начало at, ось +Z вдоль dir, поворот вокруг оси — как у кисти
  _segment(bone, at, dir) {
    _x.crossVectors(_y.set(0, 1, 0).applyQuaternion(this.target.quat), dir).normalize();
    _y.crossVectors(dir, _x);
    _q.setFromRotationMatrix(_m.makeBasis(_x, _y, dir));
    bone.matrix.compose(at, _q, _s.set(this.side, 1, 1));
    bone.matrixWorldNeedsUpdate = true;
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
    this._segment(this.fore, this.wrist, back);
    this._segment(this.upper, this.elbowPos, _d.subVectors(this.shoulder, this.elbowPos).normalize());
  }
}

export class Arms {
  constructor(model) {
    const mat = new THREE.MeshStandardMaterial({ map: model.map, normalMap: model.normalMap, roughnessMap: model.orm, aoMap: model.orm, roughness: 1, metalness: 0, envMapIntensity: 0.8 });
    this.right = new Arm(model, mat, 1);
    this.left = new Arm(model, mat, -1);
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
