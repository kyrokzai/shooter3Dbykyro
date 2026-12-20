// Процедурные 3D-модели оружия и рук (без внешних файлов).
// Оси: +X вправо, +Y вверх, −Z — направление ствола. Начало координат ≈ спусковой крючок.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/three/addons/RoundedBoxGeometry.js';
import { gripSocket } from './arms.js';

export function makeMaterials() {
  const std = (o) => new THREE.MeshStandardMaterial(o);
  return {
    metal: std({ color: 0x3a3f47, metalness: 0.85, roughness: 0.34 }),
    dark: std({ color: 0x16181c, metalness: 0.7, roughness: 0.45 }),
    polymer: std({ color: 0x24272c, metalness: 0.05, roughness: 0.72 }),
    tan: std({ color: 0x8a7656, metalness: 0.05, roughness: 0.78 }),
    accent: std({ color: 0xe2384d, metalness: 0.25, roughness: 0.42 }),
    black: std({ color: 0x050506, metalness: 0.2, roughness: 0.9 }),
    glass: std({ color: 0x3fa7a0, metalness: 1.0, roughness: 0.06, transparent: true, opacity: 0.38, envMapIntensity: 2.0 }),
    lensDark: std({ color: 0x0a1a24, metalness: 1.0, roughness: 0.05, envMapIntensity: 2.5 }),
    glove: std({ color: 0x2c2a27, metalness: 0.0, roughness: 0.88 }),
    glovePad: std({ color: 0x45413b, metalness: 0.0, roughness: 0.95 }),
    gloveTip: std({ color: 0x3a3631, metalness: 0.0, roughness: 0.92 }),
    sleeve: std({ color: 0x4a4d3c, metalness: 0.0, roughness: 0.96 }),
    sleeveDark: std({ color: 0x33352a, metalness: 0.0, roughness: 0.96 }),
    blade: std({ color: 0xb9bec6, metalness: 1.0, roughness: 0.22 }),
    flashBody: std({ color: 0x2f3338, metalness: 0.35, roughness: 0.55 }),
    smokeBody: std({ color: 0x5b6150, metalness: 0.15, roughness: 0.7 }),
    blue: std({ color: 0x3d8bff, metalness: 0.2, roughness: 0.45 }),
    white: std({ color: 0xe8e8e2, metalness: 0.05, roughness: 0.6 }),
    brass: std({ color: 0xd3a64a, metalness: 1.0, roughness: 0.28 }),
    dot: new THREE.MeshBasicMaterial({ color: 0xff2238 }),
  };
}

const rb = (w, h, d, r, mat, seg = 3) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2)), mat);
const box = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);

// Цилиндр вдоль Z: rRear — радиус сзади (+Z), rFront — спереди (−Z)
function cylZ(rRear, rFront, len, mat, seg = 28) {
  const g = new THREE.CylinderGeometry(rRear, rFront, len, seg);
  g.rotateX(Math.PI / 2);
  return new THREE.Mesh(g, mat);
}

// Толстостенная труба вдоль Z
function tubeZ(rIn, rOut, len, mat, seg = 40) {
  const h = len / 2;
  const pts = [
    new THREE.Vector2(rIn, -h), new THREE.Vector2(rOut, -h), new THREE.Vector2(rOut, h),
    new THREE.Vector2(rIn, h), new THREE.Vector2(rIn, -h),
  ];
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateX(Math.PI / 2);
  return new THREE.Mesh(g, mat);
}

function at(mesh, x, y, z, rx = 0, ry = 0, rz = 0) {
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

// Вертикальная передняя рукоять под цевьём (за неё держится левая рука)
function foregrip(group, M, z, yTop) {
  group.add(at(rb(0.03, 0.012, 0.05, 0.004, M.dark), 0, yTop - 0.004, z));
  const fg = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.0175, 0.085, 18), M.polymer);
  group.add(at(fg, 0, yTop - 0.048, z + 0.004, -0.12));
  for (let k = 0; k < 3; k++) group.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.0168, 0.0018, 6, 18), M.black), 0, yTop - 0.03 - k * 0.018, z + 0.002 + k * 0.002, Math.PI / 2 - 0.12));
  group.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.008, 18), M.accent), 0, yTop - 0.093, z + 0.01, -0.12));
}

function rail(group, M, y, z0, z1) {
  const len = Math.abs(z1 - z0), zc = (z0 + z1) / 2;
  group.add(at(box(0.026, 0.01, len, M.dark), 0, y, zc));
  for (let z = Math.max(z0, z1) - 0.01; z > Math.min(z0, z1); z -= 0.021) group.add(at(box(0.032, 0.006, 0.0095, M.dark), 0, y + 0.007, z));
}

// ---------- Текстуры вспышки ----------
let flashTex = null, starTex = null;
function makeFlashTextures() {
  if (flashTex) return;
  const c1 = document.createElement('canvas');
  c1.width = 64; c1.height = 256;
  let g = c1.getContext('2d');
  const grd = g.createRadialGradient(32, 236, 2, 32, 200, 120);
  grd.addColorStop(0, 'rgba(255,255,230,1)');
  grd.addColorStop(0.25, 'rgba(255,200,90,0.9)');
  grd.addColorStop(0.6, 'rgba(255,110,30,0.35)');
  grd.addColorStop(1, 'rgba(255,60,0,0)');
  g.fillStyle = grd;
  g.beginPath();
  g.moveTo(32, 256); g.bezierCurveTo(64, 180, 44, 60, 32, 0); g.bezierCurveTo(20, 60, 0, 180, 32, 256);
  g.fill();
  flashTex = new THREE.CanvasTexture(c1);

  const c2 = document.createElement('canvas');
  c2.width = c2.height = 128;
  g = c2.getContext('2d');
  g.translate(64, 64);
  for (let i = 0; i < 7; i++) {
    g.rotate((Math.PI * 2) / 7 + Math.random() * 0.3);
    const l = 40 + Math.random() * 22;
    const sg = g.createLinearGradient(0, 0, 0, -l);
    sg.addColorStop(0, 'rgba(255,230,160,1)');
    sg.addColorStop(1, 'rgba(255,120,20,0)');
    g.fillStyle = sg;
    g.beginPath(); g.moveTo(-7, 0); g.lineTo(0, -l); g.lineTo(7, 0); g.fill();
  }
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, 30);
  rg.addColorStop(0, 'rgba(255,255,240,1)');
  rg.addColorStop(1, 'rgba(255,170,60,0)');
  g.fillStyle = rg;
  g.beginPath(); g.arc(0, 0, 30, 0, Math.PI * 2); g.fill();
  starTex = new THREE.CanvasTexture(c2);
  flashTex.colorSpace = starTex.colorSpace = THREE.SRGBColorSpace;
}

function makeFlash(scale = 1) {
  makeFlashTextures();
  const grp = new THREE.Group();
  const side = new THREE.MeshBasicMaterial({ map: flashTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  for (let i = 0; i < 2; i++) {
    const g = new THREE.PlaneGeometry(0.075 * scale, 0.24 * scale);
    g.translate(0, 0.12 * scale, 0);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, side);
    m.rotation.z = i * Math.PI / 2;
    grp.add(m);
  }
  const star = new THREE.Mesh(new THREE.PlaneGeometry(0.13 * scale, 0.13 * scale),
    new THREE.MeshBasicMaterial({ map: starTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  star.position.z = -0.01;
  grp.add(star);
  grp.userData.star = star;
  grp.visible = false;
  return grp;
}

// ---------- Оружие ----------
function buildRifle(M) {
  const g = new THREE.Group();
  g.add(at(rb(0.056, 0.05, 0.2, 0.006, M.dark), 0, 0.0, -0.02));
  g.add(at(rb(0.05, 0.05, 0.075, 0.006, M.dark), 0, -0.035, -0.075));
  g.add(at(rb(0.054, 0.05, 0.27, 0.006, M.metal), 0, 0.048, -0.03));
  rail(g, M, 0.078, 0.1, -0.52);
  g.add(at(rb(0.068, 0.07, 0.35, 0.014, M.polymer), 0, 0.038, -0.345));
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) g.add(at(box(0.004, 0.014, 0.045, M.black), s * 0.034, 0.03, -0.24 - k * 0.07));
  g.add(at(rb(0.07, 0.072, 0.014, 0.006, M.accent), 0, 0.038, -0.512));
  foregrip(g, M, -0.36, 0.003);
  g.add(at(cylZ(0.0115, 0.0115, 0.14, M.dark), 0, 0.04, -0.59));
  g.add(at(cylZ(0.019, 0.019, 0.075, M.dark), 0, 0.04, -0.69));
  for (const z of [-0.672, -0.698]) g.add(at(box(0.04, 0.005, 0.01, M.black), 0, 0.04, z));
  // магазин
  const mag = new THREE.Group();
  mag.add(at(rb(0.034, 0.1, 0.068, 0.006, M.polymer), 0, -0.04, 0, 0.1));
  mag.add(at(rb(0.034, 0.08, 0.066, 0.006, M.polymer), 0, -0.115, 0.012, 0.28));
  mag.add(at(rb(0.04, 0.014, 0.074, 0.004, M.accent), 0, -0.157, 0.026, 0.28));
  mag.position.set(0, -0.06, -0.075);
  g.add(mag);
  // рукоять, скоба, крючок
  g.add(at(rb(0.034, 0.1, 0.046, 0.01, M.polymer), 0, -0.065, 0.055, -0.38));
  g.add(at(box(0.008, 0.005, 0.07, M.dark), 0, -0.042, 0.005));
  g.add(at(rb(0.006, 0.025, 0.008, 0.002, M.metal), 0, -0.026, 0.0, 0.3));
  // приклад
  g.add(at(cylZ(0.015, 0.015, 0.14, M.dark), 0, 0.035, 0.16));
  g.add(at(rb(0.048, 0.07, 0.16, 0.014, M.polymer), 0, 0.02, 0.26));
  g.add(at(rb(0.044, 0.05, 0.09, 0.012, M.polymer), 0, -0.025, 0.3, 0.25));
  g.add(at(rb(0.05, 0.11, 0.018, 0.006, M.dark), 0, 0.0, 0.345));
  g.add(at(rb(0.044, 0.01, 0.018, 0.003, M.accent), 0, 0.072, 0.095));
  g.add(at(box(0.003, 0.02, 0.06, M.black), 0.0275, 0.05, -0.03));
  // коллиматор
  const SY = 0.13, SZ = -0.06;
  g.add(at(rb(0.036, 0.014, 0.06, 0.004, M.dark), 0, 0.095, SZ));
  g.add(at(box(0.02, 0.014, 0.05, M.dark), 0, 0.106, SZ));
  g.add(at(tubeZ(0.021, 0.027, 0.055, M.dark), 0, SY, SZ));
  g.add(at(cylZ(0.008, 0.008, 0.016, M.dark), 0.03, SY, SZ, 0, Math.PI / 2, 0));
  g.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.021, 32), M.glass), 0, SY, SZ - 0.025));
  const dot = at(new THREE.Mesh(new THREE.SphereGeometry(0.0017, 10, 8), M.dot), 0, SY, SZ - 0.024);
  g.add(dot);

  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.04, -0.735); g.add(muzzle);
  const eject = new THREE.Object3D(); eject.position.set(0.03, 0.05, -0.03); g.add(eject);
  const flash = makeFlash(1); muzzle.add(flash);

  return {
    group: g, mag, muzzle, eject, flash, sight: new THREE.Vector3(0, SY, SZ),
    hip: { pos: [0.11, -0.145, -0.5], rot: [0.06, 0.13, 0.08] }, adsDist: 0.27, shell: 0.022,
    sockets: {
      gripR: gripSocket([0, -0.066, 0.056], [0, 0.97, 0.22], [0.96, 0, 0.28]),
      supportL: gripSocket([0, -0.042, -0.354], [0, 0.97, 0.18], [0.96, 0, -0.2], { left: true, r: 0.031, pose: 'wrap' }),
      magL: gripSocket([0, -0.115, -0.062], [0, 0.95, 0.3], [1, 0, 0.15], { left: true, r: 0.036, pose: 'mag' }),
    },
  };
}

function buildSniper(M) {
  const g = new THREE.Group();
  g.add(at(rb(0.05, 0.055, 0.26, 0.008, M.metal), 0, 0.045, -0.02));
  g.add(at(rb(0.058, 0.045, 0.4, 0.01, M.tan), 0, 0.005, -0.12));
  g.add(at(rb(0.062, 0.062, 0.3, 0.014, M.tan), 0, 0.035, -0.44));
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) g.add(at(box(0.004, 0.012, 0.05, M.black), s * 0.031, 0.03, -0.35 - k * 0.08));
  foregrip(g, M, -0.42, 0.004);
  g.add(at(cylZ(0.012, 0.015, 0.42, M.dark), 0, 0.045, -0.75));
  g.add(at(rb(0.034, 0.03, 0.08, 0.006, M.dark), 0, 0.045, -0.99));
  for (const z of [-0.97, -0.99, -1.01]) g.add(at(box(0.036, 0.006, 0.008, M.black), 0, 0.045, z));
  const mag = new THREE.Group();
  mag.add(at(rb(0.04, 0.06, 0.085, 0.006, M.dark), 0, -0.02, 0));
  mag.add(at(rb(0.044, 0.012, 0.09, 0.004, M.accent), 0, -0.052, 0));
  mag.position.set(0, -0.04, -0.06);
  g.add(mag);
  g.add(at(rb(0.034, 0.1, 0.046, 0.01, M.polymer), 0, -0.06, 0.07, -0.38));
  g.add(at(box(0.008, 0.005, 0.07, M.dark), 0, -0.03, 0.015));
  g.add(at(rb(0.006, 0.025, 0.008, 0.002, M.metal), 0, -0.018, 0.01, 0.3));
  g.add(at(rb(0.05, 0.09, 0.24, 0.012, M.tan), 0, 0.01, 0.27));
  g.add(at(rb(0.046, 0.02, 0.12, 0.006, M.polymer), 0, 0.065, 0.25));
  g.add(at(rb(0.054, 0.12, 0.02, 0.006, M.polymer), 0, 0.0, 0.4));
  // затвор (рукоять поворачивается вверх и ходит назад)
  const bolt = new THREE.Group();
  bolt.position.set(0.026, 0.05, 0.06);
  const boltArm = new THREE.Group();
  bolt.add(boltArm);
  boltArm.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.05, 12), M.metal), 0.019, -0.006, 0, 0, 0, Math.PI / 2 - 0.4));
  boltArm.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), M.accent), 0.044, -0.016, 0));
  const knob = new THREE.Object3D();
  knob.position.set(0.044, -0.016, 0);
  boltArm.add(knob);
  bolt.add(at(cylZ(0.011, 0.011, 0.05, M.metal), -0.002, 0, 0));
  g.add(bolt);
  rail(g, M, 0.077, 0.1, -0.2);
  // прицел
  const SY = 0.128;
  for (const z of [-0.12, 0.03]) g.add(at(rb(0.034, 0.05, 0.018, 0.004, M.dark), 0, 0.1, z));
  g.add(at(cylZ(0.019, 0.019, 0.22, M.dark), 0, SY, -0.04));
  g.add(at(cylZ(0.019, 0.033, 0.06, M.dark), 0, SY, -0.18));
  g.add(at(tubeZ(0.028, 0.034, 0.012, M.dark), 0, SY, -0.214));
  g.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.029, 32), M.glass), 0, SY, -0.212, 0, Math.PI, 0));
  g.add(at(cylZ(0.027, 0.019, 0.07, M.dark), 0, SY, 0.105));
  g.add(at(new THREE.Mesh(new THREE.CircleGeometry(0.025, 32), M.lensDark), 0, SY, 0.141));
  g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.03, 20), M.metal), 0, SY + 0.03, -0.04));
  g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.03, 20), M.metal), 0.03, SY, -0.04, 0, 0, Math.PI / 2));
  g.add(at(cylZ(0.0205, 0.0205, 0.008, M.accent), 0, SY, 0.06));

  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.045, -1.035); g.add(muzzle);
  const eject = new THREE.Object3D(); eject.position.set(0.03, 0.05, 0.0); g.add(eject);
  const flash = makeFlash(1.5); muzzle.add(flash);

  return {
    group: g, mag, muzzle, eject, flash, bolt, boltArm, knob, sight: new THREE.Vector3(0, SY, 0.14),
    hip: { pos: [0.125, -0.158, -0.61], rot: [0.05, 0.11, 0.07] }, adsDist: 0.2, shell: 0.03,
    sockets: {
      gripR: gripSocket([0, -0.061, 0.071], [0, 0.97, 0.22], [0.96, 0, 0.28]),
      supportL: gripSocket([0, -0.041, -0.414], [0, 0.97, 0.18], [0.96, 0, -0.2], { left: true, r: 0.031, pose: 'wrap' }),
      magL: gripSocket([0, -0.075, -0.06], [0, 0.95, 0.3], [1, 0, 0.15], { left: true, r: 0.04, pose: 'mag' }),
    },
  };
}

function buildPistol(M) {
  const g = new THREE.Group();
  const slide = new THREE.Group();
  g.add(slide);
  slide.add(at(rb(0.032, 0.036, 0.2, 0.005, M.metal), 0, 0.05, -0.05));
  for (const s of [-1, 1]) for (let k = 0; k < 5; k++) slide.add(at(box(0.002, 0.024, 0.004, M.dark), s * 0.0162, 0.05, 0.035 - k * 0.008));
  slide.add(at(box(0.002, 0.006, 0.08, M.accent), 0.0162, 0.04, -0.1));
  g.add(at(rb(0.03, 0.026, 0.17, 0.005, M.polymer), 0, 0.02, -0.045));
  g.add(at(cylZ(0.008, 0.008, 0.012, M.dark), 0, 0.05, -0.153));
  slide.add(at(box(0.006, 0.008, 0.008, M.dark), 0, 0.072, -0.14));
  slide.add(at(box(0.003, 0.003, 0.003, M.dot), 0, 0.0745, -0.136));
  for (const s of [-1, 1]) slide.add(at(box(0.009, 0.01, 0.01, M.dark), s * 0.009, 0.072, 0.04));
  g.add(at(box(0.006, 0.005, 0.055, M.polymer), 0, -0.014, -0.04));
  g.add(at(rb(0.006, 0.022, 0.007, 0.002, M.metal), 0, -0.002, -0.03, 0.25));
  const mag = new THREE.Group();
  mag.add(at(rb(0.034, 0.012, 0.05, 0.004, M.accent), 0, 0, 0, -0.28));
  mag.position.set(0, -0.092, 0.045);
  g.add(mag);
  g.add(at(rb(0.03, 0.1, 0.048, 0.01, M.polymer), 0, -0.04, 0.03, -0.28));

  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.05, -0.162); g.add(muzzle);
  const eject = new THREE.Object3D(); eject.position.set(0.02, 0.06, -0.02); g.add(eject);
  const flash = makeFlash(0.75); muzzle.add(flash);

  return {
    group: g, mag, muzzle, eject, flash, slide, sight: new THREE.Vector3(0, 0.075, 0.04),
    hip: { pos: [0.11, -0.13, -0.36], rot: [0.1, 0.28, 0.06] }, adsDist: 0.33, shell: 0.017,
    sockets: {
      gripR: gripSocket([0, -0.04, 0.031], [0, 0.96, 0.27], [0.96, 0, 0.28]),
      supportL: gripSocket([-0.018, -0.052, 0.03], [0, 0.96, 0.27], [0.9, 0, -0.42], { left: true, r: 0.05, depth: 0.085, pose: 'wrap' }),
      magL: gripSocket([0, -0.105, 0.05], [0, 0.95, 0.3], [1, 0, 0.15], { left: true, r: 0.032, pose: 'mag' }),
    },
  };
}

export function buildWeaponModels(M) {
  return { rifle: buildRifle(M), sniper: buildSniper(M), pistol: buildPistol(M) };
}

// ---------- Нож ----------
// Рукоять вдоль +Y (по оси «большой палец» кисти), клинок продолжает её вверх.
export function buildKnife(M) {
  const g = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(0, -0.011);
  s.lineTo(0.105, -0.011);
  s.quadraticCurveTo(0.14, -0.008, 0.158, 0.006);
  s.lineTo(0.118, 0.0105);
  s.lineTo(0.0, 0.0105);
  s.lineTo(0, -0.011);
  const bg = new THREE.ExtrudeGeometry(s, { depth: 0.0024, bevelEnabled: true, bevelThickness: 0.0011, bevelSize: 0.0012, bevelSegments: 2, curveSegments: 10 });
  bg.translate(0, 0, -0.0012);
  bg.rotateZ(Math.PI / 2);
  const blade = new THREE.Mesh(bg, M.blade);
  blade.position.y = 0.064;
  g.add(blade);
  g.add(at(box(0.0026, 0.1, 0.0035, M.dark), 0.0, 0.11, 0.0)); // дол
  g.add(at(rb(0.05, 0.01, 0.016, 0.004, M.dark), 0, 0.058, 0));    // гарда
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0135, 0.11, 18), M.polymer);
  g.add(handle);
  for (let k = 0; k < 5; k++) g.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.0132, 0.0016, 6, 18), M.black), 0, -0.04 + k * 0.02, 0, Math.PI / 2));
  g.add(at(rb(0.03, 0.014, 0.03, 0.006, M.accent), 0, -0.06, 0)); // навершие
  g.scale.setScalar(1);
  return g;
}

// ---------- Гранаты ----------
// kind: 'flash' | 'smoke'. Ось корпуса — Y. pin — кольцо чеки (улетает при выдёргивании).
export function buildGrenade(M, kind) {
  const g = new THREE.Group();
  const flash = kind === 'flash';
  const r = flash ? 0.023 : 0.026, h = flash ? 0.1 : 0.11;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24), flash ? M.flashBody : M.smokeBody);
  g.add(body);
  if (flash) {
    for (let k = 0; k < 3; k++) for (let a = 0; a < 6; a++) {
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.004, 10), M.black);
      const ang = (a / 6) * Math.PI * 2 + k * 0.5;
      hole.position.set(Math.cos(ang) * r, -0.03 + k * 0.028, Math.sin(ang) * r);
      hole.rotation.set(0, -ang, Math.PI / 2);
      g.add(hole);
    }
    g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(r + 0.0008, r + 0.0008, 0.012, 24), M.blue), 0, 0.03, 0));
  } else {
    g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(r + 0.0008, r + 0.0008, 0.016, 24), M.white), 0, 0.02, 0));
    g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.6, 0.004, 16), M.black), 0, -h / 2 - 0.001, 0));
  }
  // запал, рычаг, чека
  g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.022, 16), M.metal), 0, h / 2 + 0.01, 0));
  const spoon = at(rb(0.012, 0.08, 0.005, 0.002, M.metal), 0, h / 2 - 0.02, r + 0.004, 0.08);
  g.add(spoon);
  const pin = new THREE.Group();
  pin.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0019, 8, 22), M.metal), 0.022, 0, 0, 0, Math.PI / 2));
  pin.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.03, 6), M.metal), 0.006, 0, 0, 0, 0, Math.PI / 2));
  pin.position.set(0, h / 2 + 0.008, 0);
  g.add(pin);
  return { group: g, pin, spoon };
}
