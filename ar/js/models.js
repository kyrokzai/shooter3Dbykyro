// Процедурные 3D-модели оружия и рук (без внешних файлов).
// Оси: +X вправо, +Y вверх, −Z — направление ствола. Начало координат ≈ спусковой крючок.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/three/addons/RoundedBoxGeometry.js';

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
    sleeve: std({ color: 0x2a2e33, metalness: 0.0, roughness: 0.95 }),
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

// Цилиндр между двумя точками (для предплечий)
function limb(a, b, r1, r2, mat) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r2, r1, len, 20, 1);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(A).add(B).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  return m;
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

// ---------- Руки ----------
function rightHand(M, grip, tilt) {
  // grip: [x,y,z] центр рукояти
  const g = new THREE.Group();
  const [x, y, z] = grip;
  g.add(at(rb(0.062, 0.078, 0.07, 0.024, M.glove), x + 0.01, y - 0.004, z + 0.012, tilt, 0, 0));
  g.add(at(rb(0.02, 0.07, 0.06, 0.009, M.glovePad), x - 0.026, y - 0.006, z - 0.004, tilt, 0, 0)); // пальцы слева
  g.add(at(rb(0.018, 0.02, 0.058, 0.008, M.glove), x + 0.028, y + 0.036, z - 0.02, 0.15, 0, 0));  // большой палец
  g.add(at(rb(0.014, 0.014, 0.045, 0.006, M.glove), x - 0.012, y + 0.028, z - 0.062, 0.35, 0, 0)); // указательный
  g.add(at(rb(0.07, 0.03, 0.07, 0.012, M.glovePad), x + 0.012, y - 0.05, z + 0.03, tilt, 0, 0));    // манжета
  g.add(limb([x + 0.014, y - 0.05, z + 0.04], [x + 0.17, y - 0.31, z + 0.36], 0.036, 0.046, M.sleeve));
  return g;
}

function leftHandUnder(M, at3, width = 0.068) {
  const g = new THREE.Group();
  const [x, y, z] = at3;
  g.add(at(rb(width + 0.02, 0.04, 0.085, 0.018, M.glove), x, y - 0.03, z));
  g.add(at(rb(0.014, 0.05, 0.08, 0.007, M.glovePad), x + width / 2 + 0.006, y - 0.005, z, 0, 0, -0.08)); // пальцы справа
  g.add(at(rb(0.016, 0.03, 0.07, 0.007, M.glove), x - width / 2 - 0.006, y - 0.002, z + 0.01, 0, 0, 0.12)); // большой
  g.add(at(rb(0.07, 0.03, 0.06, 0.012, M.glovePad), x - 0.01, y - 0.06, z + 0.06));
  g.add(limb([x - 0.01, y - 0.06, z + 0.06], [x - 0.24, y - 0.28, z + 0.36], 0.034, 0.046, M.sleeve));
  return g;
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

  g.add(rightHand(M, [0, -0.065, 0.055], -0.38));
  g.add(leftHandUnder(M, [0, 0.01, -0.37]));

  return {
    group: g, mag, muzzle, eject, flash, sight: new THREE.Vector3(0, SY, SZ),
    hip: { pos: [0.13, -0.19, -0.46], rot: [0.1, 0.22, 0.06] }, adsDist: 0.27, shell: 0.022,
  };
}

function buildSniper(M) {
  const g = new THREE.Group();
  g.add(at(rb(0.05, 0.055, 0.26, 0.008, M.metal), 0, 0.045, -0.02));
  g.add(at(rb(0.058, 0.045, 0.4, 0.01, M.tan), 0, 0.005, -0.12));
  g.add(at(rb(0.062, 0.062, 0.3, 0.014, M.tan), 0, 0.035, -0.44));
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) g.add(at(box(0.004, 0.012, 0.05, M.black), s * 0.031, 0.03, -0.35 - k * 0.08));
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
  // затвор
  g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.05, 12), M.metal), 0.045, 0.05, 0.06, 0, 0, Math.PI / 2 - 0.4));
  g.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), M.accent), 0.07, 0.04, 0.06));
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

  g.add(rightHand(M, [0, -0.06, 0.07], -0.38));
  g.add(leftHandUnder(M, [0, 0.008, -0.42], 0.062));

  return {
    group: g, mag, muzzle, eject, flash, sight: new THREE.Vector3(0, SY, 0.14),
    hip: { pos: [0.15, -0.21, -0.6], rot: [0.07, 0.16, 0.04] }, adsDist: 0.2, shell: 0.03,
  };
}

function buildPistol(M) {
  const g = new THREE.Group();
  g.add(at(rb(0.032, 0.036, 0.2, 0.005, M.metal), 0, 0.05, -0.05));
  for (const s of [-1, 1]) for (let k = 0; k < 5; k++) g.add(at(box(0.002, 0.024, 0.004, M.dark), s * 0.0162, 0.05, 0.035 - k * 0.008));
  g.add(at(box(0.002, 0.006, 0.08, M.accent), 0.0162, 0.04, -0.1));
  g.add(at(rb(0.03, 0.026, 0.17, 0.005, M.polymer), 0, 0.02, -0.045));
  g.add(at(cylZ(0.008, 0.008, 0.012, M.dark), 0, 0.05, -0.153));
  g.add(at(box(0.006, 0.008, 0.008, M.dark), 0, 0.072, -0.14));
  g.add(at(box(0.003, 0.003, 0.003, M.dot), 0, 0.0745, -0.136));
  for (const s of [-1, 1]) g.add(at(box(0.009, 0.01, 0.01, M.dark), s * 0.009, 0.072, 0.04));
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

  g.add(rightHand(M, [0, -0.04, 0.03], -0.28));
  // левая рука обхватывает правую
  const lh = new THREE.Group();
  lh.add(at(rb(0.03, 0.075, 0.075, 0.014, M.glove), -0.032, -0.05, 0.02, -0.28));
  lh.add(at(rb(0.06, 0.02, 0.06, 0.009, M.glovePad), -0.008, -0.02, -0.01, -0.1));
  lh.add(limb([-0.035, -0.09, 0.05], [-0.2, -0.3, 0.34], 0.036, 0.046, M.sleeve));
  g.add(lh);

  return {
    group: g, mag, muzzle, eject, flash, sight: new THREE.Vector3(0, 0.075, 0.04),
    hip: { pos: [0.11, -0.13, -0.36], rot: [0.1, 0.28, 0.06] }, adsDist: 0.33, shell: 0.017,
  };
}

export function buildWeaponModels(M) {
  return { rifle: buildRifle(M), sniper: buildSniper(M), pistol: buildPistol(M) };
}
