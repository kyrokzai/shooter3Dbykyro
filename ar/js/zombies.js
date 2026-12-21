// Одиночный режим «Против зомби»: волны, движение и удары зомби, попадания по ним.
// Чистая логика без рендера — тестируется в Node.
// Координаты: игрок стоит в начале координат, пол на y = 0, глаза на высоте eye (её передаёт вызывающий код).

export const ZTYPES = {
  walker: { name: 'Ходячий', many: 'Ходячие', hp: 100, speed: 0.85, dmg: 18, h: 1.75, r: 0.27, score: 100, windup: 0.55, cooldown: 1.3 },
  runner: { name: 'Бегун', many: 'Бегуны', hp: 60, speed: 2.1, dmg: 12, h: 1.65, r: 0.23, score: 150, windup: 0.35, cooldown: 0.9 },
  brute: { name: 'Громила', many: 'Громилы', hp: 450, speed: 0.6, dmg: 40, h: 2.05, r: 0.36, score: 400, windup: 0.8, cooldown: 1.7 },
};

export const ZRULES = {
  hp: 200,          // здоровье игрока
  waveHeal: 50,     // лечение за пройденную волну
  spawnMin: 8,      // на каком расстоянии появляются, м
  spawnMax: 11,
  reach: 1.15,      // с какого расстояния бьют
  firstBreak: 4,    // пауза перед первой волной, с
  breakSec: 6,      // пауза между волнами
  riseSec: 1.1,     // зомби поднимается из пола
  deadSec: 1.7,     // тело лежит и исчезает
  noGyroArc: 20,    // без датчиков движения зомби идут только спереди (половина сектора, градусы)
  headMult: 1.5,    // множитель очков за добивание в голову
  smokeSlow: 0.35,  // скорость в дыму
};

// Состав и темп волны n (с 1)
export function wavePlan(n) {
  const total = Math.min(40, 4 + n * 2);
  const brutes = n >= 5 ? Math.min(4, 1 + Math.floor((n - 5) / 3)) : 0;
  const share = n >= 3 ? Math.min(0.5, 0.2 + (n - 3) * 0.05) : 0;
  const runners = Math.round((total - brutes) * share);
  return {
    total, brutes, runners, walkers: total - brutes - runners,
    alive: Math.min(10, 3 + n),                   // сколько одновременно на поле
    gap: Math.max(0.55, 2.2 - n * 0.16),          // пауза между появлениями, с
    speed: Math.min(1.45, 1 + (n - 1) * 0.04),    // множитель скорости
    hp: Math.min(2, 1 + (n - 1) * 0.06),          // множитель здоровья
    arc: n === 1 ? 50 : n === 2 ? 100 : 180,      // половина сектора появления относительно взгляда, градусы
  };
}

// Очередь появления: типы вперемешку, громилы не в самом начале
export function waveQueue(plan, rand = Math.random) {
  const q = [];
  for (let i = 0; i < plan.walkers; i++) q.push('walker');
  for (let i = 0; i < plan.runners; i++) q.push('runner');
  for (let i = q.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [q[i], q[j]] = [q[j], q[i]];
  }
  for (let i = 0; i < plan.brutes; i++) {
    const from = Math.min(q.length, 2);
    q.splice(from + Math.floor(rand() * (q.length - from + 1)), 0, 'brute');
  }
  return q;
}

// Зоны попадания: голова — сфера, торс и ноги — вертикальные цилиндры. yOff — зомби ещё поднимается из пола
export function hitZones(z) {
  const t = ZTYPES[z.type];
  const k = t.h / 1.75;
  const y = z.yOff || 0;
  return {
    head: { y: y + t.h * 0.91, r: 0.16 * k },
    torso: { y0: y + t.h * 0.5, y1: y + t.h * 0.82, r: t.r },
    legs: { y0: y + t.h * 0.04, y1: y + t.h * 0.5, r: t.r * 0.8 },
  };
}

function raySphere(o, d, cx, cy, cz, R) {
  const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - R * R;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t = -b - s;
  if (t >= 0) return t;
  return -b + s >= 0 ? 0 : null;
}

// Луч и вертикальный цилиндр [y0, y1] радиуса R вокруг (cx, cz); d — единичный вектор
function rayCylinder(o, d, cx, cz, y0, y1, R) {
  const ox = o.x - cx, oz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;
  if (a < 1e-9) return null;
  const b = ox * d.x + oz * d.z;
  const c = ox * ox + oz * oz - R * R;
  const disc = b * b - a * c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  let t0 = (-b - s) / a;
  const t1 = (-b + s) / a;
  if (t1 < 0) return null;
  if (t0 < 0) t0 = 0;
  const ya = o.y + d.y * t0, yb = o.y + d.y * t1;
  if ((ya < y0 && yb < y0) || (ya > y1 && yb > y1)) return null;
  if (ya >= y0 && ya <= y1) return t0;
  // луч входит через торец
  const cap = ya < y0 ? y0 : y1;
  return (cap - o.y) / d.y;
}

let seq = 0;

export class ZombieGame {
  constructor(rand = Math.random) {
    this.rand = rand;
    this.reset();
  }

  reset() {
    this.wave = 0;
    this.phase = 'break';            // 'break' | 'wave' | 'over'
    this.breakLeft = ZRULES.firstBreak;
    this.plan = null;
    this.queue = [];
    this.spawnIn = 0;
    this.zombies = [];
    this.hp = ZRULES.hp;
    this.max = ZRULES.hp;
    this.kills = 0;
    this.score = 0;
    this.heads = 0;
    this.knifeKills = 0;
    this.taken = 0;
    this.byType = { walker: 0, runner: 0, brute: 0 };
    this.time = 0;
    this.events = [];
  }

  drain() { const e = this.events; this.events = []; return e; }

  // живые (не лежащие) зомби
  get active() { return this.zombies.filter((z) => z.state !== 'dead'); }
  // сколько осталось убить в текущей волне
  get left() { return this.queue.length + this.active.length; }

  startWave() {
    this.wave++;
    this.phase = 'wave';
    this.plan = wavePlan(this.wave);
    this.queue = waveQueue(this.plan, this.rand);
    this.spawnIn = 0.4;
    this.events.push({ type: 'wave', n: this.wave, plan: this.plan });
  }

  // heading — куда смотрит игрок {x, z}; gyro — можно ли поворачиваться (иначе зомби идут только спереди)
  spawn(type, heading, gyro = true) {
    const t = ZTYPES[type];
    const plan = this.plan || wavePlan(Math.max(1, this.wave));
    const arc = ((gyro ? plan.arc : Math.min(plan.arc, ZRULES.noGyroArc)) * Math.PI) / 180;
    let x = 0, z = 0;
    for (let tries = 0; tries < 6; tries++) {
      const a = (this.rand() * 2 - 1) * arc;
      const d = ZRULES.spawnMin + this.rand() * (ZRULES.spawnMax - ZRULES.spawnMin);
      const c = Math.cos(a), s = Math.sin(a);
      x = (heading.x * c - heading.z * s) * d;
      z = (heading.z * c + heading.x * s) * d;
      if (!this.zombies.some((o) => o.state !== 'dead' && Math.hypot(o.x - x, o.z - z) < 1.3)) break;
    }
    const hp = Math.round(t.hp * plan.hp);
    const zb = {
      id: ++seq, type, x, z, hp, max: hp, state: 'rise', t: 0, yOff: -t.h,
      speed: t.speed * plan.speed * (0.88 + this.rand() * 0.24),
      phase: this.rand() * 6.28, seed: this.rand(), weave: (this.rand() - 0.5) * 0.9,
      stun: 0, cd: 0, wind: 0, hitT: 9, dist: Math.hypot(x, z), slow: false,
    };
    this.zombies.push(zb);
    this.events.push({ type: 'spawn', z: zb });
    return zb;
  }

  // dt — секунды; opts: { gyro, clouds: [{x, z, r}] } — облака дыма замедляют
  update(dt, heading, opts = {}) {
    if (this.phase === 'over') {
      // тела дотлевают, остальные стоят
      this.zombies = this.zombies.filter((z) => z.state !== 'dead' || (z.t += dt) < ZRULES.deadSec);
      return;
    }
    this.time += dt;
    const gyro = opts.gyro !== false;
    const clouds = opts.clouds || [];

    if (this.phase === 'break') {
      this.breakLeft -= dt;
      if (this.breakLeft <= 0) this.startWave();
    } else if (this.queue.length) {
      this.spawnIn -= dt;
      if (this.spawnIn <= 0 && this.active.length < this.plan.alive) {
        this.spawn(this.queue.shift(), heading, gyro);
        this.spawnIn = this.plan.gap * (0.75 + this.rand() * 0.5);
      }
    }

    for (const z of this.zombies) {
      const t = ZTYPES[z.type];
      z.t += dt;
      z.hitT += dt;
      z.dist = Math.hypot(z.x, z.z);
      if (z.state === 'dead') continue;
      if (z.state === 'rise') {
        const k = Math.min(1, z.t / ZRULES.riseSec);
        z.yOff = -t.h * (1 - k) * (1 - k);
        if (k >= 1) { z.state = 'walk'; z.t = 0; z.yOff = 0; }
        continue;
      }
      if (z.stun > 0) {
        z.stun -= dt;
        z.wind = 0;
        if (z.stun <= 0) { z.state = 'walk'; z.t = 0; }
        continue;
      }
      z.cd = Math.max(0, z.cd - dt);
      const stop = ZRULES.reach + (t.r - 0.27);
      if (z.dist > stop) {
        z.state = 'walk';
        z.wind = 0;
        z.slow = clouds.some((c) => Math.hypot(z.x - c.x, z.z - c.z) < c.r);
        const v = z.speed * (z.slow ? ZRULES.smokeSlow : 1);
        const ux = -z.x / z.dist, uz = -z.z / z.dist;
        // шатается из стороны в сторону, пока далеко
        const w = z.dist > 2.5 ? Math.sin(this.time * 0.9 + z.seed * 20) * z.weave : 0;
        const step = Math.min(v * dt, z.dist - stop);
        z.x += (ux - uz * w) * step;
        z.z += (uz + ux * w) * step;
        z.phase += dt * (3.2 + v * 3.4);
      } else if (z.wind > 0) {
        z.wind -= dt;
        if (z.wind <= 0) {
          z.wind = 0;
          z.cd = t.cooldown;
          this.hurt(t.dmg, z);
        }
      } else if (z.cd <= 0) {
        z.state = 'attack';
        z.t = 0;
        z.wind = t.windup;
        this.events.push({ type: 'windup', z });
      } else if (z.state !== 'attack') { z.state = 'attack'; z.t = 0; }
    }

    // не дают друг другу слипаться
    const live = this.active;
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const dx = b.x - a.x, dz = b.z - a.z;
      const d = Math.hypot(dx, dz) || 0.001;
      const min = ZTYPES[a.type].r + ZTYPES[b.type].r + 0.12;
      if (d < min) {
        const push = (min - d) / 2 / d;
        a.x -= dx * push; a.z -= dz * push;
        b.x += dx * push; b.z += dz * push;
      }
    }

    this.zombies = this.zombies.filter((z) => z.state !== 'dead' || z.t < ZRULES.deadSec);

    if (this.phase === 'wave' && !this.queue.length && !this.active.length) {
      const bonus = 250 * this.wave;
      const before = this.hp;
      this.score += bonus;
      this.hp = Math.min(this.max, this.hp + ZRULES.waveHeal);
      this.phase = 'break';
      this.breakLeft = ZRULES.breakSec;
      this.events.push({ type: 'clear', n: this.wave, bonus, heal: this.hp - before });
    }
  }

  // удар по игроку
  hurt(dmg, z) {
    if (this.phase === 'over') return;
    this.hp = Math.max(0, this.hp - dmg);
    this.taken += dmg;
    this.events.push({ type: 'attack', z, dmg });
    if (this.hp <= 0) {
      this.phase = 'over';
      this.events.push({ type: 'over', wave: this.wave });
    }
  }

  // Ближайшее попадание луча из o по направлению d (единичный). pad — допуск наведения в радианах
  rayHit(o, d, pad = 0) {
    let best = null;
    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      const extra = pad * Math.max(1, z.dist);
      const zn = hitZones(z);
      const th = raySphere(o, d, z.x, zn.head.y, z.z, zn.head.r + extra);
      const tb = rayCylinder(o, d, z.x, z.z, zn.torso.y0, zn.torso.y1, zn.torso.r + extra);
      const tl = rayCylinder(o, d, z.x, z.z, zn.legs.y0, zn.legs.y1, zn.legs.r + extra);
      // у одного зомби голова важнее торса, торс важнее ног
      const zone = th != null ? 'head' : tb != null ? 'body' : tl != null ? 'limb' : null;
      if (!zone) continue;
      const t = zone === 'head' ? th : zone === 'body' ? tb : tl;
      if (!best || t < best.t) best = { z, zone, t, point: { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t } };
    }
    return best;
  }

  // Кого достаёт нож: ближайший зомби перед игроком (в секторе ±half градусов) не дальше reach
  meleeTarget(heading, reach, half = 32) {
    const cos = Math.cos((half * Math.PI) / 180);
    let best = null;
    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      const d = Math.hypot(z.x, z.z) || 0.001;
      if (d - ZTYPES[z.type].r > reach) continue;
      if ((z.x * heading.x + z.z * heading.z) / d < cos) continue;
      if (!best || d < best.dist) best = z;
    }
    return best;
  }

  // Урон по зомби. zone: 'head' | 'body' | 'limb'; how: 'gun' | 'knife'
  damage(z, dmg, zone = 'body', how = 'gun') {
    if (!z || z.state === 'dead' || this.phase === 'over') return { killed: false, dmg: 0 };
    const real = Math.min(z.hp, Math.max(0, Math.round(dmg)));
    z.hp -= real;
    z.hitT = 0;
    if (z.hp > 0) return { killed: false, dmg: real };
    z.state = 'dead';
    z.t = 0;
    z.wind = 0;
    z.yOff = 0;
    const head = zone === 'head';
    const pts = Math.round(ZTYPES[z.type].score * (head ? ZRULES.headMult : 1));
    this.kills++;
    this.byType[z.type]++;
    if (head) this.heads++;
    if (how === 'knife') this.knifeKills++;
    this.score += pts;
    this.events.push({ type: 'death', z, head, how, score: pts });
    return { killed: true, dmg: real, score: pts };
  }

  // Светошумовая: strength(dist) → 0..1, duration(k) → секунды. Возвращает число оглушённых
  flash(pos, strength, duration) {
    let n = 0;
    for (const z of this.zombies) {
      if (z.state === 'dead' || z.state === 'rise') continue;
      const k = strength(Math.hypot(z.x - pos.x, z.z - pos.z));
      if (k <= 0.05) continue;
      z.stun = Math.max(z.stun, duration(k));
      z.state = 'stun';
      z.t = 0;
      z.wind = 0;
      n++;
    }
    return n;
  }
}

// Угол на точку относительно взгляда: 0 — прямо, + вправо (рад)
export function bearing(heading, x, z) {
  return Math.atan2(heading.x * z - heading.z * x, heading.x * x + heading.z * z);
}

// Лучший результат: новый лучше, если больше очков
export function betterRun(a, b) {
  if (!b) return true;
  return a.score > b.score;
}
