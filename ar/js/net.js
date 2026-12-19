// Сеть: PeerJS (WebRTC). Создатель комнаты — хост, остальные подключаются к нему по коду.
import { HostLogic } from './hostlogic.js';

const PREFIX = 'darkarena-ar-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeCode(len = 4) {
  let s = '';
  const a = new Uint32Array(len);
  crypto.getRandomValues(a);
  for (const v of a) s += ALPHABET[v % ALPHABET.length];
  return s;
}

export function normalizeCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

// ?peer=host:port — свой сигнальный сервер (для тестов). По умолчанию — облако PeerJS.
function peerOptions() {
  const q = new URLSearchParams(location.search).get('peer');
  const opts = { debug: 1 };
  if (q) {
    const [host, port] = q.split(':');
    Object.assign(opts, { host, port: Number(port) || 9000, path: '/', secure: location.protocol === 'https:' && host !== 'localhost' });
  }
  return opts;
}

const later = (fn) => setTimeout(fn, 0);

export class Net {
  constructor({ uid, onMessage, onStatus }) {
    this.uid = uid;
    this.onMessage = onMessage;
    this.onStatus = onStatus || (() => {});
    this.peer = null;
    this.role = null;
    this.code = null;
    this.conns = new Map();   // uid -> DataConnection (хост)
    this.hostConn = null;     // клиент
    this.logic = null;
    this.timers = [];
    this.lastFromHost = 0;
  }

  // ---------- Хост ----------
  async host(name, sig) {
    const Peer = window.Peer;
    if (!Peer) throw new Error('PeerJS не загрузился');
    this.role = 'host';
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeCode();
      try {
        this.peer = await openPeer(Peer, PREFIX + code, peerOptions());
        this.code = code;
        break;
      } catch (e) {
        if (e && e.type === 'unavailable-id') continue;
        throw e;
      }
    }
    if (!this.code) throw new Error('Не удалось создать комнату');

    this.logic = new HostLogic({
      hostUid: this.uid,
      send: (uid, msg) => this.sendTo(uid, msg),
      broadcast: (msg) => this.broadcast(msg),
    });

    this.peer.on('connection', (conn) => this.acceptConn(conn));
    this.peer.on('disconnected', () => { if (!this.peer.destroyed) this.peer.reconnect(); });
    this.peer.on('error', (e) => this.onStatus('peer-error', e));

    this.timers.push(setInterval(() => this.logic.tick(), 250));
    this.logic.join(this.uid, name, sig);
    return this.code;
  }

  acceptConn(conn) {
    let uid = null;
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'hello') {
        if (typeof msg.uid !== 'string' || msg.uid.length > 64 || msg.uid === this.uid) return conn.close();
        uid = msg.uid;
        const old = this.conns.get(uid);
        if (old && old !== conn) old.close();
        this.conns.set(uid, conn);
        const r = this.logic.join(uid, msg.name, msg.sig);
        if (!r.ok) { conn.send({ t: 'reject', reason: r.reason }); setTimeout(() => conn.close(), 300); }
        return;
      }
      if (uid) this.logic.handle(uid, msg);
    });
    const gone = () => {
      if (uid && this.conns.get(uid) === conn) {
        this.conns.delete(uid);
        this.logic.leave(uid);
      }
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  sendTo(uid, msg) {
    if (uid === this.uid) return later(() => this.onMessage(msg));
    const c = this.conns.get(uid);
    if (c && c.open) c.send(msg);
  }

  broadcast(msg) {
    for (const [, c] of this.conns) if (c.open) c.send(msg);
    later(() => this.onMessage(msg));
  }

  // ---------- Клиент ----------
  async join(code, name, sig) {
    const Peer = window.Peer;
    if (!Peer) throw new Error('PeerJS не загрузился');
    this.role = 'client';
    this.code = normalizeCode(code);
    this.peer = await openPeer(Peer, undefined, peerOptions());
    this.peer.on('disconnected', () => { if (!this.peer.destroyed) this.peer.reconnect(); });

    await new Promise((resolve, reject) => {
      const conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
      const timer = setTimeout(() => reject(new Error('timeout')), 15000);
      const onErr = (e) => {
        if (e && e.type === 'peer-unavailable') { clearTimeout(timer); reject(Object.assign(new Error('not-found'), { type: 'not-found' })); }
      };
      this.peer.on('error', onErr);
      conn.on('open', () => {
        clearTimeout(timer);
        this.hostConn = conn;
        this.lastFromHost = Date.now();
        conn.send({ t: 'hello', uid: this.uid, name, sig });
        resolve();
      });
      conn.on('data', (msg) => {
        this.lastFromHost = Date.now();
        if (msg && msg.t === 'reject') this.onStatus('rejected', msg.reason);
        else this.onMessage(msg);
      });
      conn.on('close', () => { if (this.hostConn === conn) this.onStatus('closed'); });
      conn.on('error', () => { if (this.hostConn === conn) this.onStatus('closed'); });
    });

    this.timers.push(setInterval(() => {
      this.send({ t: 'ping' });
      if (Date.now() - this.lastFromHost > 9000) this.onStatus('lost');
    }, 2000));
  }

  // ---------- Общее ----------
  send(msg) {
    if (this.role === 'host') return later(() => this.logic.handle(this.uid, msg));
    if (this.hostConn && this.hostConn.open) this.hostConn.send(msg);
  }

  close() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    try { for (const [, c] of this.conns) c.close(); } catch {}
    try { this.hostConn && this.hostConn.close(); } catch {}
    try { this.peer && this.peer.destroy(); } catch {}
    this.peer = null;
    this.hostConn = null;
    this.conns.clear();
    this.logic = null;
  }
}

function openPeer(Peer, id, opts) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, opts) : new Peer(opts);
    const timer = setTimeout(() => { peer.destroy(); reject(Object.assign(new Error('network'), { type: 'network' })); }, 15000);
    const onError = (e) => { clearTimeout(timer); peer.off('open', onOpen); peer.destroy(); reject(e); };
    const onOpen = () => { clearTimeout(timer); peer.off('error', onError); resolve(peer); };
    peer.on('open', onOpen);
    peer.on('error', onError);
  });
}
