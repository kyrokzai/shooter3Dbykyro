// Авторитетная логика матча. Работает на телефоне создателя комнаты.
// Без DOM и сети — только сообщения, поэтому тестируется в Node.
import { NADES, KNIFE, flashDuration } from './tactical.js';

export const DEFAULT_SETTINGS = { mode: 'ffa', durationMin: 5, killLimit: 10, maxHp: 200, respawnSec: 6, protectSec: 2 };
const LIMITS = { durationMin: [1, 30], killLimit: [1, 100] };
// ffa — каждый за себя; teams — две команды (a, b); infection — заражение (h — выжившие, z — заражённые)
export const MODES = ['ffa', 'teams', 'infection'];
// Заражённый: больше здоровья, быстро возвращается, бьёт только ножом — с одного удара и с рывка (reach, м)
export const INFECTED = { hp: 300, respawnSec: 3, dmg: 200, reach: 2.6 };
const MAX_PLAYERS = 8;
const MAX_HIT = 400;
const SMOKE_MS = 2600;           // сколько держится «в дыму» после последнего подтверждения
const FX_WINDOW = { flash: 6000, smoke: 22000 };

const freshNades = () => Object.fromEntries(Object.entries(NADES).map(([k, n]) => [k, n.count]));

export class HostLogic {
  constructor({ hostUid, send, broadcast, now = () => Date.now(), rand = Math.random }) {
    this.hostUid = hostUid;
    this.rand = rand;
    this.send = send;
    this.broadcast = broadcast;
    this.now = now;
    this.players = new Map();
    this.phase = 'lobby';
    this.settings = { ...DEFAULT_SETTINGS };
    this.endsAt = 0;
    this.lastStateAt = 0;
  }

  // ---------- подключение ----------
  join(uid, name, sig) {
    let p = this.players.get(uid);
    if (!p) {
      const active = [...this.players.values()].filter((x) => x.connected).length;
      if (active >= MAX_PLAYERS) return { ok: false, reason: 'full' };
      p = { uid, name: '', sig: null, ready: false, team: null, hp: this.settings.maxHp, kills: 0, deaths: 0, dmg: 0, hits: 0, alive: true, respawnAt: 0, protectedUntil: 0, connected: true, lastSeen: this.now(), nades: freshNades(), throws: new Map(), smokedUntil: 0 };
      this.players.set(uid, p);
      if (this.phase === 'match') this.lateJoin(p);
    }
    p.name = cleanName(name) || 'Игрок';
    if (sig) p.sig = sanitizeSig(sig);
    p.connected = true;
    p.lastSeen = this.now();
    this.send(uid, { t: 'welcome', uid, hostUid: this.hostUid, phase: this.phase });
    if (this.phase === 'match') {
      this.send(uid, this.startMsg());
      this.send(uid, this.stateMsg());
    }
    this.pushLobby();
    return { ok: true };
  }

  leave(uid) {
    const p = this.players.get(uid);
    if (!p) return;
    if (this.phase === 'lobby') this.players.delete(uid);
    else p.connected = false;
    this.pushLobby();
    if (this.phase === 'match') this.pushState();
  }

  // ---------- сообщения от игроков ----------
  handle(uid, msg) {
    const p = this.players.get(uid);
    if (!p || !msg || typeof msg.t !== 'string') return;
    p.lastSeen = this.now();
    switch (msg.t) {
      case 'ping': return;
      case 'sig': p.sig = sanitizeSig(msg.sig); this.pushLobby(); return;
      case 'ready': p.ready = !!msg.ready; this.pushLobby(); return;
      case 'name': p.name = cleanName(msg.name) || p.name; this.pushLobby(); return;
      case 'settings': if (uid === this.hostUid && this.phase === 'lobby') this.applySettings(msg.settings); return;
      case 'start': if (uid === this.hostUid) this.start(); return;
      case 'toLobby': if (uid === this.hostUid) this.toLobby(); return;
      case 'hit': this.onHit(p, msg); return;
      case 'nade': this.onNade(p, msg); return;
      case 'fx': this.onFx(p, msg); return;
      default: return;
    }
  }

  applySettings(s = {}) {
    if (MODES.includes(s.mode)) this.settings.mode = s.mode;
    for (const k of Object.keys(LIMITS)) {
      const v = Number(s[k]);
      if (Number.isFinite(v)) this.settings[k] = Math.round(Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], v)));
    }
    this.pushLobby();
  }

  connectedPlayers() { return [...this.players.values()].filter((p) => p.connected); }

  canStart() { return this.phase !== 'match' && this.connectedPlayers().length >= 2; }

  start() {
    if (!this.canStart()) return false;
    for (const [uid, p] of this.players) if (!p.connected) this.players.delete(uid);
    for (const p of this.players.values()) {
      Object.assign(p, { team: null, kills: 0, deaths: 0, dmg: 0, hits: 0, alive: true, respawnAt: 0, protectedUntil: this.now() + this.settings.protectSec * 1000, throws: new Map(), smokedUntil: 0 });
    }
    this.assignTeams();
    for (const p of this.players.values()) this.refill(p);
    this.phase = 'match';
    this.endsAt = this.now() + this.settings.durationMin * 60000;
    this.broadcast(this.startMsg());
    this.pushState();
    return true;
  }

  toLobby() {
    this.phase = 'lobby';
    for (const [uid, p] of this.players) if (!p.connected) this.players.delete(uid);
    this.pushLobby();
  }

  onHit(shooter, msg) {
    if (this.phase !== 'match' || !shooter.alive) return;
    const target = this.players.get(msg.target);
    if (!target || target === shooter || !target.connected || !target.alive) return;
    if (this.now() < target.protectedUntil) return;
    if (this.sameTeam(shooter, target)) {
      this.send(shooter.uid, { t: 'blocked', target: target.uid, reason: 'team' });
      return;
    }
    const melee = msg.weapon === KNIFE.name;
    const zombie = shooter.team === 'z';
    if (zombie && !melee) return; // у заражённого только нож
    // сквозь дым не видно: попадания из оружия по тем, кто в облаке, не засчитываются (нож — можно)
    if (!melee && this.now() < target.smokedUntil) {
      this.send(shooter.uid, { t: 'blocked', target: target.uid, reason: 'smoke' });
      return;
    }
    const zone = ['head', 'body', 'limb'].includes(msg.zone) ? msg.zone : 'body';
    const cap = zombie ? INFECTED.dmg : melee ? KNIFE.dmg : MAX_HIT;
    const dmg = Math.round(Math.min(cap, Math.max(1, Number(msg.dmg) || 0)));
    const applied = Math.min(dmg, target.hp);
    target.hp -= applied;
    shooter.dmg += applied;
    shooter.hits++;
    this.broadcast({ t: 'hit', shooter: shooter.uid, target: target.uid, dmg: applied, zone, weapon: String(msg.weapon || ''), hp: target.hp });
    if (target.hp <= 0) {
      target.alive = false;
      target.deaths++;
      shooter.kills++;
      // заражённый возвращается быстрее; выживший, убитый заражённым, сам становится заражённым
      const wasZombie = target.team === 'z';
      const infected = zombie && target.team === 'h';
      if (infected) target.team = 'z';
      const respawnMs = (wasZombie ? INFECTED.respawnSec : this.settings.respawnSec) * 1000;
      target.respawnAt = this.now() + respawnMs;
      this.broadcast({ t: 'kill', killer: shooter.uid, victim: target.uid, weapon: String(msg.weapon || ''), zone, respawnMs, ...(infected ? { infected: true } : {}) });
      this.pushState();
      this.checkEnd();
    }
  }

  // Бросок гранаты: проверка запаса, предупреждение тем, кого может задеть
  onNade(p, msg) {
    if (this.phase !== 'match' || !p.alive || p.team === 'z') return;
    const kind = msg.kind;
    if (!NADES[kind] || !(p.nades[kind] > 0)) return;
    const id = String(msg.id || '').slice(0, 40);
    if (!id || p.throws.has(id)) return;
    p.nades[kind]--;
    const now = this.now();
    for (const [k, v] of p.throws) if (now - v.at > 30000) p.throws.delete(k);
    p.throws.set(id, { kind, at: now, done: false });
    const warn = Array.isArray(msg.warn) ? msg.warn.slice(0, 8) : [];
    for (const uid of new Set(warn)) {
      const t = this.players.get(uid);
      if (t && t !== p && t.connected && t.alive) this.send(uid, { t: 'nadeWarn', from: p.uid, kind });
    }
  }

  // Срабатывание гранаты: кого и насколько задело (оценивает телефон бросившего)
  onFx(p, msg) {
    if (this.phase !== 'match') return;
    const kind = msg.kind;
    const th = p.throws.get(String(msg.id || ''));
    if (!th || th.kind !== kind) return;
    const now = this.now();
    if (now - th.at > FX_WINDOW[kind]) return;
    if (kind === 'flash') { if (th.done) return; th.done = true; }
    const list = Array.isArray(msg.targets) ? msg.targets.slice(0, 8) : [];
    const seen = new Set();
    for (const it of list) {
      if (!it || seen.has(it.uid)) continue;
      seen.add(it.uid);
      const t = this.players.get(it.uid);
      if (!t || !t.connected || !t.alive) continue;
      const k = Math.round(Math.max(0, Math.min(1, Number(it.k) || 0)) * 100) / 100;
      if (k <= 0) continue;
      if (kind === 'flash') {
        if (t === p || now < t.protectedUntil) continue;
        this.broadcast({ t: 'fx', kind, from: p.uid, target: t.uid, k, ms: Math.round(flashDuration(k) * 1000) });
      } else {
        t.smokedUntil = now + SMOKE_MS;
        this.broadcast({ t: 'fx', kind, from: p.uid, target: t.uid, k, ms: SMOKE_MS });
      }
    }
  }

  tick() {
    const now = this.now();
    if (this.phase !== 'match') return;
    for (const p of this.players.values()) {
      if (p.connected && p.uid !== this.hostUid && now - p.lastSeen > 10000) {
        p.connected = false;
        this.pushLobby();
      }
      if (!p.alive && now >= p.respawnAt) {
        p.alive = true;
        this.refill(p);
        p.protectedUntil = now + this.settings.protectSec * 1000;
        p.smokedUntil = 0;
        this.broadcast({ t: 'respawn', uid: p.uid, hp: p.hp, max: p.hp, team: p.team, protectMs: this.settings.protectSec * 1000 });
      }
    }
    if (this.settings.mode === 'infection') this.balanceInfection();
    if (this.phase !== 'match') return;
    if (now >= this.endsAt) return this.end('time');
    if (now - this.lastStateAt >= 1000) this.pushState();
  }

  ranking() {
    return [...this.players.values()]
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.dmg - a.dmg)
      .map((p, i) => ({ place: i + 1, uid: p.uid, name: p.name, team: p.team, startTeam: p.startTeam, kills: p.kills, deaths: p.deaths, dmg: p.dmg, hits: p.hits }));
  }

  // ---------- режимы ----------
  sameTeam(a, b) { return this.settings.mode !== 'ffa' && !!a.team && a.team === b.team; }

  // Здоровье и гранаты по роли
  refill(p) {
    const z = p.team === 'z';
    p.hp = z ? INFECTED.hp : this.settings.maxHp;
    p.nades = z ? { flash: 0, smoke: 0 } : freshNades();
  }

  // Состав команд на старте: случайно и поровну; в заражении — 1 заражённый (2, если игроков 6+)
  assignTeams() {
    const list = [...this.players.values()];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    const mode = this.settings.mode;
    const zombies = list.length >= 6 ? 2 : 1;
    list.forEach((p, i) => {
      p.team = mode === 'teams' ? (i % 2 ? 'b' : 'a') : mode === 'infection' ? (i < zombies ? 'z' : 'h') : null;
      p.startTeam = p.team;
    });
  }

  // Новый игрок во время матча: в меньшую команду; в заражении — заражённым
  lateJoin(p) {
    const mode = this.settings.mode;
    if (mode === 'teams') {
      const n = (t) => [...this.players.values()].filter((x) => x !== p && x.connected && x.team === t).length;
      p.team = n('a') <= n('b') ? 'a' : 'b';
    } else if (mode === 'infection') p.team = 'z';
    p.startTeam = p.team;
    this.refill(p);
    p.protectedUntil = this.now() + this.settings.protectSec * 1000;
  }

  teamKills(team) {
    let n = 0;
    for (const p of this.players.values()) if (p.team === team) n += p.kills;
    return n;
  }

  // Заражение: если заражённые ушли из игры — заражается случайный выживший; выживших не осталось — конец
  balanceInfection() {
    const on = this.connectedPlayers();
    const humans = on.filter((p) => p.team === 'h');
    if (!humans.length) return this.end('infected');
    if (!on.some((p) => p.team === 'z') && humans.length >= 2) {
      const p = humans[Math.floor(this.rand() * humans.length)];
      p.team = 'z';
      p.startTeam = 'z'; // новый «нулевой» заражённый
      this.refill(p);
      this.broadcast({ t: 'team', uid: p.uid, team: 'z', hp: p.hp, max: p.hp });
      this.pushState();
    }
  }

  checkEnd() {
    const mode = this.settings.mode;
    if (mode === 'infection') return this.balanceInfection();
    if (mode === 'teams') {
      if (this.teamKills('a') >= this.settings.killLimit || this.teamKills('b') >= this.settings.killLimit) this.end('kills');
      return;
    }
    if ([...this.players.values()].some((p) => p.kills >= this.settings.killLimit)) this.end('kills');
  }

  winner() {
    const mode = this.settings.mode;
    if (mode === 'teams') {
      const a = this.teamKills('a'), b = this.teamKills('b');
      return a > b ? 'a' : b > a ? 'b' : 'draw';
    }
    if (mode === 'infection') return this.connectedPlayers().some((p) => p.team === 'h') ? 'h' : 'z';
    return this.ranking()[0]?.uid || null;
  }

  end(reason) {
    if (this.phase !== 'match') return;
    this.phase = 'ended';
    const msg = { t: 'end', reason, mode: this.settings.mode, winner: this.winner(), ranking: this.ranking() };
    if (this.settings.mode === 'teams') msg.teams = { a: this.teamKills('a'), b: this.teamKills('b') };
    this.broadcast(msg);
    this.pushLobby();
  }

  // ---------- снимки состояния ----------
  startMsg() {
    return { t: 'start', settings: { ...this.settings }, remainingMs: Math.max(0, this.endsAt - this.now()), players: this.publicPlayers() };
  }

  publicPlayers() {
    return [...this.players.values()].map((p) => ({
      uid: p.uid, name: p.name, team: p.team, hp: p.hp, max: p.team === 'z' ? INFECTED.hp : this.settings.maxHp,
      kills: p.kills, deaths: p.deaths, dmg: p.dmg, alive: p.alive, connected: p.connected, sig: p.sig, ready: p.ready,
    }));
  }

  stateMsg() {
    return { t: 'state', remainingMs: Math.max(0, this.endsAt - this.now()), players: this.publicPlayers().map(({ sig, ...rest }) => rest) };
  }

  pushState() {
    this.lastStateAt = this.now();
    this.broadcast(this.stateMsg());
  }

  pushLobby() {
    this.broadcast({
      t: 'lobby', phase: this.phase, hostUid: this.hostUid, settings: { ...this.settings },
      players: [...this.players.values()].filter((p) => p.connected).map((p) => ({ uid: p.uid, name: p.name, ready: p.ready, sig: p.sig })),
    });
  }
}

function cleanName(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
}

function sanitizeSig(sig) {
  if (!sig || !Array.isArray(sig.hist) || sig.hist.length > 64) return null;
  return {
    hist: sig.hist.map((v) => Math.max(0, Math.min(1, Number(v) || 0))),
    swatches: Array.isArray(sig.swatches) ? sig.swatches.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 3) : [],
  };
}
