// 3D-слой поверх камеры: оружие в руках, отдача, вспышки, гильзы, перезарядка.
import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/three/addons/RoomEnvironment.js';
import { makeMaterials, buildWeaponModels } from './models.js';

const ease = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

export class View3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.01, 20);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-0.6, 1.2, 0.8);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xffd2b0, 0.6);
    rim.position.set(1, 0.2, -1);
    this.scene.add(rim);

    this.muzzleLight = new THREE.PointLight(0xffa24a, 0, 1.4, 2);
    this.scene.add(this.muzzleLight);

    this.M = makeMaterials();
    this.models = buildWeaponModels(this.M);
    this.rig = new THREE.Group();
    this.scene.add(this.rig);
    for (const m of Object.values(this.models)) {
      m.group.visible = false;
      m.magBase = m.mag.position.clone();
      this.rig.add(m.group);
    }

    // гильзы
    this.shells = [];
    const shellGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 1, 10);
    for (let i = 0; i < 14; i++) {
      const s = new THREE.Mesh(shellGeo, this.M.brass);
      s.visible = false;
      s.userData = { v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 };
      this.scene.add(s);
      this.shells.push(s);
    }
    this.shellIdx = 0;

    this.cur = null;
    this.curId = null;
    this.ads = 0;
    this.adsTarget = 0;
    this.recoil = { z: 0, pitch: 0, yaw: 0, roll: 0 };
    this.reload = null;   // {t0, dur}
    this.swap = null;     // {t0, dur, to}
    this.flashUntil = 0;
    this.time = 0;
    this.hidden = false;
    this.tmpV = new THREE.Vector3();
    this.tmpQ = new THREE.Quaternion();
  }

  resize(w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // в портрете уводим оружие ниже и уменьшаем FOV-эффект
    this.camera.fov = w >= h ? 52 : 70;
    this.camera.updateProjectionMatrix();
  }

  setWeapon(id, animate = true) {
    if (id === this.curId && !this.swap) return;
    if (!this.cur || !animate) {
      this._show(id);
      return;
    }
    this.reload = null;
    this.swap = { t0: this.time, dur: 0.5, to: id, swapped: false };
  }

  _show(id) {
    for (const [k, m] of Object.entries(this.models)) m.group.visible = k === id;
    this.cur = this.models[id];
    this.curId = id;
    this.cur.mag.position.copy(this.cur.magBase);
  }

  setAds(on) { this.adsTarget = on ? 1 : 0; }

  get busy() { return !!this.reload || !!this.swap; }

  startReload(dur) {
    if (!this.cur) return;
    this.reload = { t0: this.time, dur };
  }

  cancelReload() {
    this.reload = null;
    if (this.cur) this.cur.mag.position.copy(this.cur.magBase);
  }

  fire(w) {
    if (!this.cur) return;
    const k = this.ads > 0.5 ? 0.55 : 1;
    this.recoil.z += w.recoil.kick * k;
    this.recoil.pitch += w.recoil.pitch * k;
    this.recoil.yaw += (Math.random() - 0.5) * w.recoil.pitch * 0.4;
    this.recoil.roll += (Math.random() - 0.5) * w.recoil.pitch * 0.5;
    this.flashUntil = this.time + (w.id === 'sniper' ? 0.07 : 0.045);
    const f = this.cur.flash;
    f.rotation.z = Math.random() * Math.PI;
    f.scale.setScalar(0.8 + Math.random() * 0.45);
    f.userData.star.rotation.z = Math.random() * Math.PI;
    this.spawnShell(w.id === 'sniper' ? 0.45 : 0);
  }

  spawnShell(delay = 0) {
    const s = this.shells[this.shellIdx++ % this.shells.length];
    this.cur.eject.getWorldPosition(s.position);
    s.scale.set(1, this.cur.shell, 1);
    s.rotation.set(Math.random() * 3, Math.random() * 3, Math.PI / 2);
    s.userData.v.set(0.7 + Math.random() * 0.35, 0.55 + Math.random() * 0.3, 0.15 + Math.random() * 0.2);
    s.userData.w.set(Math.random() * 20, Math.random() * 20, Math.random() * 20);
    s.userData.life = 0.9 + delay;
    s.userData.delay = delay;
    s.visible = delay <= 0;
  }

  update(dt) {
    this.time += dt;
    const t = this.time;

    this.ads += (this.adsTarget - this.ads) * Math.min(1, dt * 12);
    if (Math.abs(this.ads - this.adsTarget) < 0.002) this.ads = this.adsTarget;

    const r = this.recoil;
    const kz = Math.exp(-dt * 13), kp = Math.exp(-dt * 10);
    r.z *= kz; r.pitch *= kp; r.yaw *= kp; r.roll *= kp;

    if (!this.cur) return;
    const m = this.cur;
    const a = ease(this.ads);

    // ADS: центр прицела на оси камеры
    const adsPos = [-m.sight.x, -m.sight.y, -m.adsDist - m.sight.z];
    const swayK = 1 - a * 0.8;
    const bx = Math.sin(t * 1.1) * 0.004 * swayK;
    const by = Math.sin(t * 2.2) * 0.003 * swayK;

    let px = lerp(m.hip.pos[0], adsPos[0], a) + bx;
    let py = lerp(m.hip.pos[1], adsPos[1], a) + by;
    let pz = lerp(m.hip.pos[2], adsPos[2], a) + r.z;
    let rx = lerp(m.hip.rot[0], 0, a) + r.pitch;
    let ry = lerp(m.hip.rot[1], 0, a) + r.yaw;
    let rz = lerp(m.hip.rot[2], 0, a) + r.roll;

    // перезарядка
    if (this.reload) {
      const p = (t - this.reload.t0) / this.reload.dur;
      if (p >= 1) this.cancelReload();
      else {
        const tilt = Math.sin(Math.min(1, p * 1.15) * Math.PI);
        py -= 0.05 * tilt;
        rz += 0.55 * tilt;
        rx += 0.22 * tilt;
        let off = 0;
        if (p > 0.15 && p < 0.45) off = ease((p - 0.15) / 0.3);
        else if (p >= 0.45 && p < 0.55) off = 1;
        else if (p >= 0.55 && p < 0.8) off = 1 - ease((p - 0.55) / 0.25);
        m.mag.position.set(m.magBase.x, m.magBase.y - off * 0.3, m.magBase.z + off * 0.05);
        m.mag.visible = off < 0.95;
      }
    } else m.mag.visible = true;

    // смена оружия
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

    const mm = this.cur;
    mm.group.position.set(px, py, pz);
    mm.group.rotation.set(rx, ry, rz);
    // снайперский прицел: в полном прицеливании модель скрыта, работает оверлей
    mm.group.visible = !this.hidden && !(this.curId === 'sniper' && this.ads > 0.9);

    // вспышка
    const flashOn = t < this.flashUntil;
    mm.flash.visible = flashOn;
    if (flashOn) {
      mm.muzzle.getWorldPosition(this.tmpV);
      this.muzzleLight.position.copy(this.tmpV);
      this.muzzleLight.intensity = this.curId === 'sniper' ? 6 : 3.5;
    } else this.muzzleLight.intensity = 0;

    // гильзы (в пространстве камеры, гравитация вниз)
    for (const s of this.shells) {
      const u = s.userData;
      if (u.life <= 0) continue;
      u.life -= dt;
      if (u.delay > 0) { u.delay -= dt; if (u.delay <= 0) s.visible = true; continue; }
      u.v.y -= 3.2 * dt;
      s.position.addScaledVector(u.v, dt);
      s.rotation.x += u.w.x * dt; s.rotation.y += u.w.y * dt; s.rotation.z += u.w.z * dt;
      if (u.life <= 0) s.visible = false;
    }
  }

  render() { this.renderer.render(this.scene, this.camera); }
}
