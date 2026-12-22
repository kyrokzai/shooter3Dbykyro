// Оружие, нож и гранаты: сборка из запечённых моделей (models/w-*). Одна подвижная деталь — одна отрисовка.
// Оси: +X вправо, +Y вверх, −Z — направление ствола. Начало координат ≈ спусковой крючок.
import * as THREE from 'three';
import { gripSocket } from './arms.js';

// Где лежат вещи в общем файле снаряжения (см. OFF в tools/guns.py)
const GEAR_X = { knife: 0, flash: 1, flashSpoon: 1, smoke: 2, smokeSpoon: 2, pin: 3 };

// Деталь модели как отдельная сетка: вершины общие, свой только отрезок индексов
function part(model, name, material) {
  const g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(model.geometry.attributes)) g.setAttribute(k, a);
  g.setIndex(model.geometry.index);
  g.setDrawRange(...model.head.parts[name]);
  const mesh = new THREE.Mesh(g, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  return mesh;
}

const surface = (m) => new THREE.MeshStandardMaterial({
  map: m.map, normalMap: m.normalMap, roughnessMap: m.orm, metalnessMap: m.orm, aoMap: m.orm, roughness: 1, metalness: 1,
});

const point = (parent, x, y, z) => {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  parent.add(o);
  return o;
};

// Подвижная деталь: группа стоит в своей оси, сетка внутри возвращена на место
function moving(parent, mesh, x = 0, y = 0, z = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  mesh.position.set(-x, -y, -z);
  g.add(mesh);
  parent.add(g);
  return g;
}

function buildRifle(A) {
  const g = new THREE.Group(), mat = surface(A.rifle);
  g.add(part(A.rifle, 'body', mat));
  const mag = moving(g, part(A.rifle, 'mag', mat), 0, -0.06, -0.075);
  // линза и марка коллиматора
  const SY = 0.13, SZ = -0.06;
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.021, 32), A.glass);
  glass.position.set(0, SY, SZ - 0.025);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0017, 10, 8), A.dot);
  dot.position.set(0, SY, SZ - 0.024);
  g.add(glass, dot);
  return {
    group: g, mag, muzzle: point(g, 0, 0.04, -0.735), eject: point(g, 0.03, 0.05, -0.03), flash: 1, sight: new THREE.Vector3(0, SY, SZ),
    hip: { pos: [0.11, -0.145, -0.5], rot: [0.06, 0.13, 0.08] }, adsDist: 0.27, shell: 0.022,
    sockets: {
      gripR: gripSocket([0, -0.066, 0.056], [0, 0.97, 0.22], [0.96, 0, 0.28]),
      supportL: gripSocket([0, -0.042, -0.354], [0, 0.97, 0.18], [0.96, 0, -0.2], { left: true, r: 0.031, pose: 'wrap' }),
      magL: gripSocket([0, -0.115, -0.062], [0, 0.95, 0.3], [1, 0, 0.15], { left: true, r: 0.036, pose: 'mag' }),
    },
  };
}

function buildSniper(A) {
  const g = new THREE.Group(), mat = surface(A.sniper);
  g.add(part(A.sniper, 'body', mat));
  const mag = moving(g, part(A.sniper, 'mag', mat), 0, -0.04, -0.06);
  // затвор: рукоять поворачивается вверх и ходит назад
  const bolt = new THREE.Group();
  bolt.position.set(0.026, 0.05, 0.06);
  g.add(bolt);
  const boltArm = new THREE.Group();
  bolt.add(boltArm);
  const arm = part(A.sniper, 'bolt', mat);
  arm.position.set(-0.026, -0.05, -0.06);
  boltArm.add(arm);
  const SY = 0.128;
  return {
    group: g, mag, muzzle: point(g, 0, 0.045, -1.035), eject: point(g, 0.03, 0.05, 0), flash: 1.5, sight: new THREE.Vector3(0, SY, 0.14),
    bolt, boltArm, knob: point(boltArm, 0.044, -0.016, 0),
    hip: { pos: [0.125, -0.158, -0.61], rot: [0.05, 0.11, 0.07] }, adsDist: 0.2, shell: 0.03,
    sockets: {
      gripR: gripSocket([0, -0.061, 0.071], [0, 0.97, 0.22], [0.96, 0, 0.28]),
      supportL: gripSocket([0, -0.041, -0.414], [0, 0.97, 0.18], [0.96, 0, -0.2], { left: true, r: 0.031, pose: 'wrap' }),
      magL: gripSocket([0, -0.075, -0.06], [0, 0.95, 0.3], [1, 0, 0.15], { left: true, r: 0.04, pose: 'mag' }),
    },
  };
}

function buildPistol(A) {
  const g = new THREE.Group(), mat = surface(A.pistol);
  g.add(part(A.pistol, 'body', mat));
  const slide = moving(g, part(A.pistol, 'slide', mat));
  const mag = moving(g, part(A.pistol, 'mag', mat), 0, -0.092, 0.045);
  return {
    group: g, mag, slide, muzzle: point(g, 0, 0.05, -0.162), eject: point(g, 0.02, 0.06, -0.02), flash: 0.75, sight: new THREE.Vector3(0, 0.075, 0.04),
    hip: { pos: [0.11, -0.13, -0.36], rot: [0.1, 0.28, 0.06] }, adsDist: 0.33, shell: 0.017,
    sockets: {
      gripR: gripSocket([0, -0.04, 0.031], [0, 0.96, 0.27], [0.96, 0, 0.28]),
      supportL: gripSocket([-0.018, -0.052, 0.03], [0, 0.96, 0.27], [0.9, 0, -0.42], { left: true, r: 0.05, depth: 0.085, pose: 'wrap' }),
      magL: gripSocket([0, -0.105, 0.05], [0, 0.95, 0.3], [1, 0, 0.15], { left: true, r: 0.032, pose: 'mag' }),
    },
  };
}

// Весь арсенал. models — { rifle, sniper, pistol, gear } из loadModel
export class Armory {
  constructor(models) {
    this.glass = new THREE.MeshStandardMaterial({ color: 0x3fa7a0, metalness: 1, roughness: 0.06, transparent: true, opacity: 0.3, envMapIntensity: 2 });
    this.dot = new THREE.MeshBasicMaterial({ color: 0xff2238, toneMapped: false });
    this.brass = new THREE.MeshStandardMaterial({ color: 0xd3a64a, metalness: 1, roughness: 0.28 });
    this.gear = models.gear;
    this.gearMat = surface(models.gear);
    const A = { ...models, glass: this.glass, dot: this.dot };
    this.weapons = { rifle: buildRifle(A), sniper: buildSniper(A), pistol: buildPistol(A) };
  }

  _gear(name) {
    const m = part(this.gear, name, this.gearMat);
    m.position.x = -GEAR_X[name];
    return m;
  }

  // Рукоять вдоль +Y (по оси «большой палец» кисти), лезвие — от ладони
  knife() {
    const g = new THREE.Group(), turn = new THREE.Group();
    turn.rotation.y = Math.PI;
    turn.add(this._gear('knife'));
    g.add(turn);
    return g;
  }

  // kind: 'flash' | 'smoke'. Ось корпуса — Y. pin — чека с кольцом, улетает при выдёргивании
  grenade(kind, armed = false) {
    const g = new THREE.Group();
    g.add(this._gear(kind));
    if (armed) return { group: g };   // брошенная: без чеки и рычага
    const spoon = this._gear(`${kind}Spoon`);
    const pin = new THREE.Group();
    pin.add(this._gear('pin'));
    pin.position.set(0, kind === 'flash' ? 0.064 : 0.0695, 0);
    g.add(spoon, pin);
    return { group: g, pin, spoon };
  }
}
