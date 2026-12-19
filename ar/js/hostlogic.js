// Авторитетная логика матча. Работает на телефоне создателя комнаты.
// Без DOM и сети — только сообщения, поэтому тестируется в Node.

export const DEFAULT_SETTINGS = { durationMin: 5, killLimit: 10, maxHp: 200, respawnSec: 6, protectSec: 2 };
const LIMITS = { durationMin: [1, 30], killLimit: [1, 100] };
const MAX_PLAYERS = 8;
const MAX_HIT = 400;

export class HostLogic {
  constructor({ hostUid, send, broadcast, now = () => Date.now() }) {
    this.hostUid = hostUid;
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
      p = { uid, name: '', sig: null, ready: false, hp: this.settings.maxHp, kills: 0, deaths: 0, dmg: 0, hits: 0, alive: true, respawnAt: 0, protectedUntil: 0, connected: true, lastSeen: this.now() };
      this.players.set(uid, p);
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
      default: return;
    }
  }

  applySettings(s = {}) {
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
      Object.assign(p, { hp: this.settings.maxHp, kills: 0, deaths: 0, dmg: 0, hits: 0, alive: true, respawnAt: 0, protectedUntil: this.now() + this.settings.protectSec * 1000 });
    }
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
    const zone = ['head', 'body', 'limb'].includes(msg.zone) ? msg.zone : 'body';
    const dmg = Math.round(Math.min(MAX_HIT, Math.max(1, Number(msg.dmg) || 0)));
    const applied = Math.min(dmg, target.hp);
    target.hp -= applied;
    shooter.dmg += applied;
    shooter.hits++;
    this.broadcast({ t: 'hit', shooter: shooter.uid, target: target.uid, dmg: applied, zone, weapon: String(msg.weapon || ''), hp: target.hp });
    if (target.hp <= 0) {
      target.alive = false;
      target.deaths++;
      shooter.kills++;
      target.respawnAt = this.now() + this.settings.respawnSec * 1000;
      this.broadcast({ t: 'kill', killer: shooter.uid, victim: target.uid, weapon: String(msg.weapon || ''), zone, respawnMs: this.settings.respawnSec * 1000 });
      this.pushState();
      if (shooter.kills >= this.settings.killLimit) this.end('kills');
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
        p.hp = this.settings.maxHp;
        p.protectedUntil = now + this.settings.protectSec * 1000;
        this.broadcast({ t: 'respawn', uid: p.uid, hp: p.hp, protectMs: this.settings.protectSec * 1000 });
      }
    }
    if (now >= this.endsAt) return this.end('time');
    if (now - this.lastStateAt >= 1000) this.pushState();
  }

  ranking() {
    return [...this.players.values()]
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.dmg - a.dmg)
      .map((p, i) => ({ place: i + 1, uid: p.uid, name: p.name, kills: p.kills, deaths: p.deaths, dmg: p.dmg, hits: p.hits }));
  }

  end(reason) {
    if (this.phase !== 'match') return;
    this.phase = 'ended';
    this.broadcast({ t: 'end', reason, ranking: this.ranking() });
    this.pushLobby();
  }

  // ---------- снимки состояния ----------
  startMsg() {
    return { t: 'start', settings: { ...this.settings }, remainingMs: Math.max(0, this.endsAt - this.now()), players: this.publicPlayers() };
  }

  publicPlayers() {
    return [...this.players.values()].map((p) => ({
      uid: p.uid, name: p.name, hp: p.hp, kills: p.kills, deaths: p.deaths, dmg: p.dmg, alive: p.alive, connected: p.connected,
      sig: p.sig, ready: p.ready,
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
