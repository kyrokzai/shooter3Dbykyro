// Пакет спрайтов: дым, кровь, искры, вспышки, тени на полу — всё одним вызовом отрисовки на пакет.
// Каждый кадр список собирается заново: begin() → push(...) → end(camera).
import * as THREE from 'three';
import { loadImageTexture } from './assets.js';

// Номера клеток атласа models/fx.webp
export const TILE = { smoke: 0, splat: 4, mist: 6, drops: 7, glow: 8, star: 9, flame: 11, shadow: 12, pool: 13, streak: 14, ring: 15 };

const VERT = /* glsl */`
attribute vec4 aPos;    // центр и размер
attribute vec4 aCol;    // цвет и непрозрачность
attribute vec4 aMisc;   // поворот, клетка атласа, сложение света (0..1), вытянутость
varying vec2 vUv;
varying vec4 vCol;
varying float vAdd;
void main() {
  float s = sin(aMisc.x), c = cos(aMisc.x);
  vec2 q = vec2(position.x * aPos.w, position.y * aPos.w * aMisc.w);
  q = vec2(q.x * c - q.y * s, q.x * s + q.y * c);
  #ifdef GROUND
    vec4 mv = modelViewMatrix * vec4(aPos.x + q.x, aPos.y, aPos.z + q.y, 1.0);
    float near = 1.0;
  #else
    vec4 mv = modelViewMatrix * vec4(aPos.xyz, 1.0);
    mv.xy += q;
    float near = smoothstep(NEAR0, NEAR1, -mv.z);   // вплотную к камере спрайт тает, а не хлопает на весь экран
  #endif
  gl_Position = projectionMatrix * mv;
  vec2 cell = vec2(mod(aMisc.y, 4.0), floor(aMisc.y / 4.0));
  vUv = (cell + 0.5 + position.xy * vec2(1.0, -1.0) * 0.98) / 4.0;
  vCol = vec4(aCol.rgb, aCol.a * near);
  vAdd = aMisc.z;
}`;

const FRAG = /* glsl */`
uniform sampler2D map;
uniform vec3 uLight;
varying vec2 vUv;
varying vec4 vCol;
varying float vAdd;
#include <common>
void main() {
  vec3 t = texture2D(map, vUv).rgb;       // освещённость, плотность, жар
  float a = t.g * vCol.a;
  if (a < 0.004) discard;
  vec3 lit = vCol.rgb * uLight * (0.35 + 0.75 * t.r);
  vec3 hot = vCol.rgb * mix(vec3(1.0, 0.42, 0.12), vec3(1.0, 0.93, 0.8), t.b) * (0.6 + 1.8 * t.b);
  gl_FragColor = vec4(mix(lit, hot, vAdd), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - vAdd));
}`;

let atlas = null;
const waiting = new Set();
// Атлас грузится один раз; пока его нет, пакеты просто ничего не рисуют
export function loadSprites() {
  atlas ||= loadImageTexture('fx.webp', false).then((t) => {
    for (const b of waiting) b.setMap(t);
    waiting.clear();
    return t;
  });
  atlas.catch(() => { atlas = null; });
  return atlas;
}

export class SpriteBatch {
  constructor(scene, max = 256, { ground = false, near = [0.12, 0.6], order = 10 } = {}) {
    this.max = max;
    this.n = 0;
    this.ground = ground;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex(ground ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
    this.raw = new Float32Array(max * 12);
    this.key = new Float32Array(max);
    this.order = new Uint16Array(max);
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(max * 12), 12);
    this.buf.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', new THREE.InterleavedBufferAttribute(this.buf, 4, 0));
    g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(this.buf, 4, 4));
    g.setAttribute('aMisc', new THREE.InterleavedBufferAttribute(this.buf, 4, 8));
    g.instanceCount = 0;
    this.uniforms = { map: { value: null }, uLight: { value: new THREE.Color(1, 1, 1) } };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      defines: ground ? { GROUND: 1 } : { NEAR0: near[0].toFixed(3), NEAR1: near[1].toFixed(3) },
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
    scene.add(this.mesh);
    waiting.add(this);
    loadSprites().then((t) => this.setMap(t), () => {});
  }

  setMap(t) { this.uniforms.map.value = t; }
  setLight(c) { this.uniforms.uLight.value.copy(c); }

  begin() { this.n = 0; }

  // add = 1 — светится (складывается с фоном), 0 — закрывает фон
  push(x, y, z, size, r, g, b, a, rot = 0, tile = 0, add = 0, stretch = 1) {
    if (this.n >= this.max || a <= 0.003) return;
    const o = this.n * 12, d = this.raw;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = size;
    d[o + 4] = r; d[o + 5] = g; d[o + 6] = b; d[o + 7] = a;
    d[o + 8] = rot; d[o + 9] = tile; d[o + 10] = add; d[o + 11] = stretch;
    this.n++;
  }

  end(camera) {
    const n = this.n, g = this.mesh.geometry;
    this.mesh.visible = n > 0 && !!this.uniforms.map.value;
    if (!this.mesh.visible) return;
    const out = this.buf.array, d = this.raw;
    if (this.ground || !camera) out.set(n === this.max ? d : d.subarray(0, n * 12));
    else {
      // дальние рисуются первыми
      const e = camera.matrixWorld.elements, key = this.key, ord = this.order;
      for (let i = 0; i < n; i++) {
        const o = i * 12;
        key[i] = -(e[8] * d[o] + e[9] * d[o + 1] + e[10] * d[o + 2]);
        let j = i;
        while (j > 0 && key[ord[j - 1]] < key[i]) { ord[j] = ord[j - 1]; j--; }
        ord[j] = i;
      }
      for (let i = 0; i < n; i++) {
        const s = ord[i] * 12, o = i * 12;
        for (let k = 0; k < 12; k++) out[o + k] = d[s + k];
      }
    }
    this.buf.clearUpdateRanges();
    this.buf.addUpdateRange(0, n * 12);
    this.buf.needsUpdate = true;
    g.instanceCount = n;
  }
}
