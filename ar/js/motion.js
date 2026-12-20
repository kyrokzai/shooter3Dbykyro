// Датчики телефона: ходьба/бег (покачивание оружия), повороты (инерция оружия)
// и ориентация в пространстве (гранаты и дым остаются на месте, когда телефон поворачивают).
import * as THREE from 'three';

const DEG = Math.PI / 180;
const Z = new THREE.Vector3(0, 0, 1);
const Q_BACK = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // камера смотрит из задней стороны телефона

export function screenAngle() {
  const a = screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : window.orientation;
  return Number(a) || 0;
}

// alpha, beta, gamma (градусы) + угол экрана → ориентация камеры в мире (Y вверх)
export function orientationQuat(alpha, beta, gamma, orientDeg, out = new THREE.Quaternion()) {
  const e = new THREE.Euler(beta * DEG, alpha * DEG, -gamma * DEG, 'YXZ');
  out.setFromEuler(e);
  out.multiply(Q_BACK);
  out.multiply(new THREE.Quaternion().setFromAxisAngle(Z, -orientDeg * DEG));
  return out;
}

export class Motion {
  constructor() {
    this.permission = 'unknown';
    this.quat = new THREE.Quaternion();
    this.hasOrientation = false;
    this.ang = new THREE.Vector3();   // угловая скорость в осях камеры, рад/с (x — вверх/вниз, y — влево/вправо)
    this.energy = 0;
    this.move = 0;                    // 0..1 — насколько активно игрок идёт/бежит
    this.phase = 0;                   // фаза шага для покачивания
    this.sprint = 0;                  // 0..1
    this.sim = null;                  // { move, yaw, pitch } — подмена датчиков в тестах
    this._prevQ = new THREE.Quaternion();
    this._prevT = 0;
    this._rawAng = new THREE.Vector3();
    this._sprintHold = 0;
    this._bound = false;
    this._pending = null;
    this._dq = new THREE.Quaternion();
  }

  // Вызывать синхронно в обработчике нажатия: iOS спрашивает разрешение только по жесту пользователя.
  // Если вызов пришёлся не на жест (iOS отклоняет его ошибкой), следующий жест спросит снова.
  request() {
    if (this.permission === 'granted' || this.permission === 'denied' || this.permission === 'unsupported') return Promise.resolve(this.permission);
    if (this._pending) return this._pending;
    const DM = window.DeviceMotionEvent, DO = window.DeviceOrientationEvent;
    // на iOS это одно разрешение «Движение и ориентация» — спрашиваем один раз
    const ask = DM && typeof DM.requestPermission === 'function' ? DM.requestPermission.bind(DM)
      : DO && typeof DO.requestPermission === 'function' ? DO.requestPermission.bind(DO) : null;
    if (!ask) {
      this.permission = DM || DO ? 'granted' : 'unsupported';
      if (this.permission === 'granted') this.bind();
      return Promise.resolve(this.permission);
    }
    let req;
    try { req = ask(); } catch (e) { req = Promise.reject(e); }
    this._pending = Promise.resolve(req).then((r) => (r === 'granted' ? 'granted' : 'denied'), (e) => (e && e.name === 'NotAllowedError' ? 'unknown' : 'denied')).then((r) => {
      this._pending = null;
      this.permission = r;
      if (r === 'granted') this.bind();
      return r;
    });
    return this._pending;
  }

  bind() {
    if (this._bound) return;
    this._bound = true;
    window.addEventListener('deviceorientation', (e) => this._onOri(e));
    window.addEventListener('devicemotion', (e) => this._onMotion(e));
  }

  _onOri(e) {
    if (e.alpha == null && e.beta == null) return;
    const q = orientationQuat(e.alpha || 0, e.beta || 0, e.gamma || 0, screenAngle(), this.quat);
    const t = performance.now();
    if (this.hasOrientation && this._prevT) {
      const dt = Math.max(0.008, (t - this._prevT) / 1000);
      // поворот за кадр в осях камеры
      this._dq.copy(this._prevQ).invert().multiply(q);
      if (this._dq.w < 0) { this._dq.x *= -1; this._dq.y *= -1; this._dq.z *= -1; this._dq.w *= -1; }
      const s = Math.sqrt(Math.max(0, 1 - this._dq.w * this._dq.w));
      const angle = 2 * Math.acos(Math.min(1, this._dq.w));
      if (s > 1e-6 && angle < 1.2) {
        const k = angle / s / dt;
        this._rawAng.set(this._dq.x * k, this._dq.y * k, this._dq.z * k).clampLength(0, 9);
      } else this._rawAng.set(0, 0, 0);
    }
    this._prevQ.copy(q);
    this._prevT = t;
    this.hasOrientation = true;
  }

  _onMotion(e) {
    const a = e.acceleration;
    if (!a || a.x == null) return;
    const m2 = a.x * a.x + a.y * a.y + a.z * a.z;
    let dt = Number(e.interval) || 16;
    if (dt < 1) dt *= 1000; // Safari отдаёт секунды
    dt = Math.min(0.1, dt / 1000);
    this.energy += (Math.min(m2, 400) - this.energy) * (1 - Math.exp(-dt / 0.4));
  }

  // Раз в кадр: сглаживание и производные величины
  update(dt) {
    let move, yaw, pitch;
    if (this.sim) {
      move = this.sim.move || 0;
      this._rawAng.set(this.sim.pitch || 0, this.sim.yaw || 0, 0);
    } else {
      move = Math.min(1, Math.max(0, (Math.sqrt(this.energy) - 0.45) / 2.6));
      if (performance.now() - this._prevT > 250) this._rawAng.multiplyScalar(Math.exp(-dt * 10));
    }
    this.move += (move - this.move) * (1 - Math.exp(-dt * 6));
    this.ang.lerp(this._rawAng, 1 - Math.exp(-dt * 14));
    if (this.move > 0.02) this.phase += dt * Math.PI * 2 * (1.55 + 1.1 * this.move);
    // спринт: сильное движение дольше 0,35 с
    this._sprintHold = this.move > 0.68 ? this._sprintHold + dt : Math.max(0, this._sprintHold - dt * 2);
    const want = this._sprintHold > 0.35 ? 1 : 0;
    this.sprint += (want - this.sprint) * (1 - Math.exp(-dt * (want ? 6 : 10)));
    return this;
  }
}
