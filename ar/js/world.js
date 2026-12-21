// «Мировой» слой: объекты, привязанные к комнате по гироскопу (3 степени свободы):
// летящие гранаты, вспышки и облака дыма. Игрок стоит в начале координат, глаза на высоте EYE.
import * as THREE from 'three';
import { buildGrenade } from './models.js';

export const EYE = 1.35;
const GROUND = -EYE;
const G = 9.8;

let smokeTex = null, glowTex = null;
function textures() {
  if (smokeTex) return;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 22; i++) {
    const x = 64 + (Math.random() - 0.5) * 50, y = 64 + (Math.random() - 0.5) * 50, r = 18 + Math.random() * 30;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const a = 0.12 + Math.random() * 0.16;
    grd.addColorStop(0, `rgba(255,255,255,${a})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  }
  // мягкий край
  const id = g.getImageData(0, 0, 128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const d = Math.hypot(x - 64, y - 64) / 64;
    const k = Math.max(0, 1 - d * d);
    id.data[(y * 128 + x) * 4 + 3] *= k;
  }
  g.putImageData(id, 0, 0);
  smokeTex = new THREE.CanvasTexture(c);
  smokeTex.colorSpace = THREE.SRGBColorSpace;

  const c2 = document.createElement('canvas');
  c2.width = c2.height = 64;
  const g2 = c2.getContext('2d');
  const rg = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
  rg.addColorStop(0, 'rgba(255,255,255,1)');
  rg.addColorStop(0.25, 'rgba(255,250,235,0.85)');
  rg.addColorStop(1, 'rgba(255,240,210,0)');
  g2.fillStyle = rg;
  g2.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c2);
  glowTex.colorSpace = THREE.SRGBColorSpace;
}

export class World {
  constructor(M, env) {
    textures();
    this.M = M;
    this.scene = new THREE.Scene();
    this.scene.environment = env;
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(-1, 3, 2);
    this.scene.add(key);
    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 80);
    this.nades = [];
    this.clouds = [];
    this.bursts = [];
    this.events = [];
    this.keepAlive = false;   // в сцене есть чужие объекты (зомби) — рисовать всегда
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
    const model = buildGrenade(this.M, kind);
    model.group.remove(model.pin);
    model.group.remove(model.spoon);
    model.group.position.copy(pos);
    this.scene.add(model.group);
    this.nades.push({
      id, kind, mesh: model.group, pos: pos.clone(), vel: vel.clone(),
      spin: new THREE.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 18),
      t: 0, fuse, life, landed: false, bounces: 0,
    });
  }

  burst(pos, kind) {
    const mat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: kind === 'flash' ? 0xffffff : 0xcfd6c8 });
    const s = new THREE.Sprite(mat);
    s.position.copy(pos).setY(pos.y + 0.15);
    this.scene.add(s);
    this.bursts.push({ s, t: 0, life: kind === 'flash' ? 0.55 : 0.4, size: kind === 'flash' ? 4.5 : 1.2 });
  }

  smoke(pos, life) {
    const group = new THREE.Group();
    group.position.set(pos.x, GROUND, pos.z);
    this.scene.add(group);
    const puffs = [];
    const N = 30;
    for (let i = 0; i < N; i++) {
      const tint = 0.78 + Math.random() * 0.16;
      const mat = new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0, color: new THREE.Color(tint, tint, tint * 0.98) });
      mat.rotation = Math.random() * Math.PI * 2;
      const s = new THREE.Sprite(mat);
      // равномерно по кругу и по высоте, чтобы облако не было кривым
      const a = ((i * 2.399963) % (Math.PI * 2)) + (Math.random() - 0.5) * 0.4;
      const r = Math.sqrt((i + 0.5) / N) * (0.85 + Math.random() * 0.15);
      puffs.push({
        s, dir: new THREE.Vector3(Math.cos(a) * r, 0.12 + ((i * 7) % N) / N * 0.88, Math.sin(a) * r),
        size: 0.9 + Math.random() * 0.7, spin: (Math.random() - 0.5) * 0.25, delay: Math.random() * 0.9,
      });
      group.add(s);
    }
    this.clouds.push({ group, puffs, t: 0, life, R: 1.45, H: 1.95, center: new THREE.Vector3(pos.x, GROUND + 0.95, pos.z) });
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
      const k = b.t / b.life;
      if (k >= 1) { this.scene.remove(b.s); b.s.material.dispose(); this.bursts.splice(i, 1); continue; }
      b.s.scale.setScalar(b.size * (0.4 + 0.8 * Math.sqrt(k)));
      b.s.material.opacity = 1 - k;
    }

    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i];
      c.t += dt;
      const grow = Math.min(1, c.t / 2.2);
      const fade = c.t > c.life - 3 ? Math.max(0, (c.life - c.t) / 3) : 1;
      c.puffs.forEach((p) => {
        const local = Math.max(0, c.t - p.delay);
        const g = Math.min(1, local / 1.6);
        const e = 1 - (1 - g) * (1 - g);
        p.s.position.set(p.dir.x * c.R * e, p.dir.y * c.H * e + 0.2, p.dir.z * c.R * e);
        p.s.position.y += Math.sin(c.t * 0.4 + p.delay * 5) * 0.06;
        p.s.scale.setScalar(p.size * (0.35 + 0.65 * e) * (1 + c.t * 0.015));
        p.s.material.rotation += p.spin * dt;
        p.s.material.opacity = 0.88 * Math.min(1, local / 0.5) * fade;
      });
      c.coverage = grow * fade;
      if (c.t >= c.life) {
        c.puffs.forEach((p) => p.s.material.dispose());
        this.scene.remove(c.group);
        this.clouds.splice(i, 1);
      }
    }
  }

  // Мировая точка → экран (px) и видна ли она
  project(p, W, H) {
    const v = p.clone().project(this.camera);
    const behind = v.z > 1;
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, visible: !behind && Math.abs(v.x) <= 1.1 && Math.abs(v.y) <= 1.1 };
  }

  // Круги дыма на экране (для скрытия меток и наведения сквозь дым)
  smokeCircles(W, H) {
    const out = [];
    for (const c of this.clouds) {
      if ((c.coverage || 0) < 0.25) continue;
      const pc = c.center.clone().project(this.camera);
      if (pc.z > 1) continue;
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const edge = c.center.clone().addScaledVector(right, c.R * 0.95).project(this.camera);
      const x = (pc.x * 0.5 + 0.5) * W, y = (-pc.y * 0.5 + 0.5) * H;
      const r = Math.abs((edge.x - pc.x) * 0.5 * W) * c.coverage;
      out.push({ x, y: y - r * 0.15, r });
    }
    return out;
  }

  // Направление камеры в горизонтальной плоскости {x, z} и наклон (рад, + вверх)
  heading() {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const h = Math.hypot(f.x, f.z) || 1;
    return { x: f.x / h, z: f.z / h, pitch: Math.atan2(f.y, h) };
  }

  clear() {
    for (const n of this.nades) this.scene.remove(n.mesh);
    for (const c of this.clouds) this.scene.remove(c.group);
    for (const b of this.bursts) this.scene.remove(b.s);
    this.nades = []; this.clouds = []; this.bursts = []; this.events = [];
  }
}
