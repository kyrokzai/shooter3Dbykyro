// «Мировой» слой: объекты, привязанные к комнате по гироскопу (3 степени свободы):
// летящие гранаты, вспышки и облака дыма. Игрок стоит в начале координат, глаза на высоте EYE.
import * as THREE from 'three';
import { SpriteBatch, TILE } from './sprites.js';

export const EYE = 1.35;
const GROUND = -EYE;
const G = 9.8;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

const SKY = new THREE.Color(0xdfe8ff), _c3 = new THREE.Color();

const SMOKE_PUFFS = 22;

export class World {
  constructor(armory, env) {
    this.armory = armory;
    this.scene = new THREE.Scene();
    this.scene.environment = env;
    this.hemi = new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 1.1);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.4);
    this.sun.position.set(-1, 3, 2);
    this.scene.add(this.hemi, this.sun);
    this.floor = new SpriteBatch(this.scene, 64, { ground: true, order: 1 });   // тени и лужи
    this.fx = new SpriteBatch(this.scene, 320);                                 // дым, вспышки, кровь
    this.layers = new Set();   // кто ещё рисует в пакеты: функции (fx, floor)
    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 80);
    this.nades = [];
    this.clouds = [];
    this.bursts = [];
    this.events = [];
    this.keepAlive = false;   // в сцене есть чужие объекты (зомби) — рисовать всегда
  }

  // k — яркость комнаты (1 — обычная), c — её оттенок
  setLight(k, c) {
    this.hemi.intensity = 1.1 * k;
    this.sun.intensity = 1.4 * k;
    this.scene.environmentIntensity = k;
    this.hemi.color.copy(SKY).multiply(c);
    this.sun.color.copy(c);
    this.fx.setLight(_c3.copy(c).multiplyScalar(0.25 + 0.75 * k));
    this.floor.setLight(_c3);
  }

  get active() { return this.keepAlive || this.nades.length > 0 || this.clouds.length > 0 || this.bursts.length > 0; }

  setView(quat, fovY, aspect) {
    this.camera.quaternion.copy(quat);
    if (Math.abs(this.camera.fov - fovY) > 0.01 || Math.abs(this.camera.aspect - aspect) > 0.001) {
      this.camera.fov = fovY;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  // pos, vel — в мировых координатах; fuse — секунды до срабатывания от броска
  throwNade(kind, pos, vel, fuse, id, life = 14) {
    const mesh = this.armory.grenade(kind, true).group;
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.nades.push({
      id, kind, mesh, pos: pos.clone(), vel: vel.clone(),
      spin: new THREE.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 18),
      t: 0, fuse, life, landed: false, bounces: 0,
    });
  }

  burst(pos, kind) {
    this.bursts.push({ x: pos.x, y: pos.y + 0.15, z: pos.z, flash: kind === 'flash', rot: Math.random() * 6, t: 0, life: kind === 'flash' ? 0.55 : 0.4 });
  }

  smoke(pos, life) {
    const puffs = [];
    const N = SMOKE_PUFFS;
    for (let i = 0; i < N; i++) {
      // равномерно по кругу и по высоте, чтобы облако не было кривым
      const a = ((i * 2.399963) % (Math.PI * 2)) + (Math.random() - 0.5) * 0.4;
      const r = Math.sqrt((i + 0.5) / N) * (0.85 + Math.random() * 0.15);
      puffs.push({
        x: Math.cos(a) * r, y: 0.12 + ((i * 7) % N) / N * 0.88, z: Math.sin(a) * r, tint: 0.74 + Math.random() * 0.2, tile: TILE.smoke + (i % 4),
        size: 1.25 + Math.random() * 0.75, rot: (Math.random() - 0.5) * 1.6, spin: (Math.random() - 0.5) * 0.2, delay: Math.random() * 0.9,
      });
    }
    this.clouds.push({ puffs, t: 0, life, R: 1.45, H: 1.95, x: pos.x, z: pos.z, center: new THREE.Vector3(pos.x, GROUND + 0.95, pos.z) });
  }

  update(dt) {
    for (let i = this.nades.length - 1; i >= 0; i--) {
      const n = this.nades[i];
      n.t += dt;
      if (!n.resting) {
        n.vel.y -= G * dt;
        n.pos.addScaledVector(n.vel, dt);
        if (n.pos.y <= GROUND + 0.03) {
          n.pos.y = GROUND + 0.03;
          if (!n.landed) { n.landed = true; this.events.push({ type: 'land', id: n.id, kind: n.kind, t: n.t }); }
          if (Math.abs(n.vel.y) > 1.2 && n.bounces < 3) {
            n.vel.y = -n.vel.y * 0.32;
            n.vel.x *= 0.45; n.vel.z *= 0.45;
            n.spin.multiplyScalar(0.5);
            n.bounces++;
            this.events.push({ type: 'bounce', id: n.id });
          } else {
            n.vel.set(n.vel.x * 0.2, 0, n.vel.z * 0.2);
            n.resting = true;
          }
        }
      } else {
        n.pos.x += n.vel.x * dt; n.pos.z += n.vel.z * dt;
        n.vel.multiplyScalar(Math.exp(-dt * 4));
        n.spin.multiplyScalar(Math.exp(-dt * 5));
      }
      n.mesh.position.copy(n.pos);
      n.mesh.rotation.x += n.spin.x * dt; n.mesh.rotation.y += n.spin.y * dt; n.mesh.rotation.z += n.spin.z * dt;
      if (n.landed && n.landT == null) n.landT = n.t;
      if (!n.detonated) {
        const ready = n.kind === 'smoke' ? n.landT != null && n.t >= n.landT + n.fuse : n.t >= n.fuse;
        if (ready) {
          n.detonated = n.t;
          this.events.push({ type: 'det', id: n.id, kind: n.kind, pos: n.pos.clone() });
          this.burst(n.pos, n.kind);
          if (n.kind === 'smoke') this.smoke(n.pos, n.life || 14);
          else { this.scene.remove(n.mesh); this.nades.splice(i, 1); continue; }
        }
      } else if (n.t > n.detonated + (n.life || 14)) {
        // дымовая шашка лежит, пока дымит
        this.scene.remove(n.mesh);
        this.nades.splice(i, 1);
      }
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.t += dt;
      if (b.t >= b.life) this.bursts.splice(i, 1);
    }
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i];
      c.t += dt;
      c.fade = c.t > c.life - 3 ? Math.max(0, (c.life - c.t) / 3) : 1;
      c.coverage = Math.min(1, c.t / 2.2) * c.fade;
      if (c.t >= c.life) this.clouds.splice(i, 1);
    }
  }

  // Собирает спрайты кадра; зовётся один раз прямо перед отрисовкой
  flush() {
    const { fx, floor } = this;
    fx.begin(); floor.begin();
    for (const b of this.bursts) {
      const k = b.t / b.life, s = 0.4 + 0.8 * Math.sqrt(k);
      if (b.flash) {
        fx.push(b.x, b.y, b.z, 4.5 * s, 1, 0.98, 0.95, 1 - k, 0, TILE.glow, 1);
        if (k < 0.35) fx.push(b.x, b.y, b.z, 2.2 * s, 1, 0.95, 0.85, 1 - k / 0.35, b.rot, TILE.star, 1);
        fx.push(b.x, b.y, b.z, 6.5 * Math.sqrt(k), 0.7, 0.75, 0.85, 0.5 * (1 - k), 0, TILE.ring, 1);
      } else fx.push(b.x, b.y, b.z, 1.3 * s, 0.8, 0.82, 0.78, (1 - k) * 0.8, b.rot, TILE.smoke + 1);
    }
    for (const c of this.clouds) {
      for (const p of c.puffs) {
        const local = c.t - p.delay;
        if (local <= 0) continue;
        const g = Math.min(1, local / 1.6), e = 1 - (1 - g) * (1 - g);
        fx.push(c.x + p.x * c.R * e, GROUND + p.y * c.H * e + 0.2 + Math.sin(c.t * 0.4 + p.delay * 5) * 0.06, c.z + p.z * c.R * e,
          p.size * (0.35 + 0.65 * e) * (1 + c.t * 0.015), p.tint, p.tint, p.tint * 0.98, 0.96 * Math.min(1, local / 0.5) * c.fade, p.rot + p.spin * c.t, p.tile);
      }
    }
    for (const n of this.nades) {
      const h = n.pos.y - GROUND;
      if (h < 0.8) floor.push(n.pos.x, GROUND + 0.01, n.pos.z, 0.16 + h * 0.2, 0, 0, 0, 0.55 * (1 - h / 0.8), 0, TILE.shadow);
    }
    for (const draw of this.layers) draw(fx, floor);
    floor.end(); fx.end(this.camera);
  }

  // Мировая точка → экран (px) и видна ли она
  project(p, W, H) {
    const v = _a.copy(p).project(this.camera);
    const behind = v.z > 1;
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, visible: !behind && Math.abs(v.x) <= 1.1 && Math.abs(v.y) <= 1.1 };
  }

  // Круги дыма на экране (для скрытия меток и наведения сквозь дым)
  smokeCircles(W, H) {
    const out = [];
    for (const c of this.clouds) {
      if ((c.coverage || 0) < 0.25) continue;
      const pc = _a.copy(c.center).project(this.camera);
      if (pc.z > 1) continue;
      const right = _c.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const edge = _b.copy(c.center).addScaledVector(right, c.R * 0.95).project(this.camera);
      const x = (pc.x * 0.5 + 0.5) * W, y = (-pc.y * 0.5 + 0.5) * H;
      const r = Math.abs((edge.x - pc.x) * 0.5 * W) * c.coverage;
      out.push({ x, y: y - r * 0.15, r });
    }
    return out;
  }

  // Направление камеры в горизонтальной плоскости {x, z} и наклон (рад, + вверх)
  heading() {
    const f = _a.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const h = Math.hypot(f.x, f.z) || 1;
    return { x: f.x / h, z: f.z / h, pitch: Math.atan2(f.y, h) };
  }

  clear() {
    for (const n of this.nades) this.scene.remove(n.mesh);
    this.nades = []; this.clouds = []; this.bursts = []; this.events = [];
  }
}
