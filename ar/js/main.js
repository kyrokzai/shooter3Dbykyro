// Dark Arena AR — управление экранами, матчем и стрельбой
import { Camera, cameraErrorText } from './camera.js';
import { Detector } from './detector.js';
import { View3D } from './view3d.js';
import { Hud } from './hud.js';
import { Sfx, vibrate } from './audio.js';
import { Net, normalizeCode } from './net.js';
import { WEAPONS, rollDamage } from './weapons.js';
import { identify } from './signature.js';
import { torsoSamplePoly } from './body.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');

const HIP_SPREAD = { rifle: 0.012, sniper: 0.07, pistol: 0.014 };
const TRAINING_HP = 200;

const video = $('cam');
const cam = new Camera(video);
const det = new Detector();
const hud = new Hud();
const sfx = new Sfx();
let view = null;

function getUid() {
  let id = sessionStorage.getItem('da_uid');
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem('da_uid', id);
  }
  return id;
}

function loadSig() {
  try { return JSON.parse(sessionStorage.getItem('da_sig') || 'null'); } catch { return null; }
}

const S = {
  screen: 'menu',
  uid: getUid(),
  name: localStorage.getItem('da_name') || '',
  mode: null,            // 'online' | 'training'
  net: null,
  isHost: false,
  code: null,
  lobby: { players: [], settings: {}, hostUid: null, phase: 'lobby' },
  sig: loadSig(),
  prepared: false,
  preparing: null,
  inGame: false,
  settings: null,
  endsAt: 0,
  players: new Map(),
  me: { hp: 200, max: 200, alive: true, protectedUntil: 0, respawnAt: 0 },
  weaponIdx: 0,
  ammo: WEAPONS.map((w) => w.mag),
  reloadUntil: 0,
  lastShot: 0,
  trigger: false,
  firedThisPress: false,
  ads: false,
  stats: { shots: 0, hits: 0, heads: 0 },
  training: { hp: TRAINING_HP, kills: 0, startedAt: 0 },
  tagIds: [],
  lastTagSig: 0,
  scan: { sig: null, good: 0 },
  lastResult: null,
  onTarget: false,
  zoom: 1,
  wakeLock: null,
};

// ================= Утилиты UI =================
let toastT = 0;
function toast(text, err = false, ms = 3600) {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('err', err);
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), ms);
}

function loading(text, progress) {
  const l = $('loading');
  if (text === false) { l.hidden = true; return; }
  l.hidden = false;
  if (text) $('loading-text').textContent = text;
  const bar = l.querySelector('.progress');
  bar.hidden = progress == null;
  if (progress != null) $('loading-bar').style.width = `${Math.round(progress * 100)}%`;
}

function showScreen(name) {
  S.screen = name;
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== `scr-${name}`;
  const game = name === 'game';
  hud.show(game);
  $('gl').classList.toggle('on', game);
  if (!game) { video.style.transform = ''; video.classList.remove('dead'); }
  $('scr-lobby').classList.toggle('see-through', S.prepared && cam.ready);
  checkOrientation();
}

function checkOrientation() {
  const portrait = window.innerHeight > window.innerWidth;
  $('rotate').hidden = !(S.screen === 'game' && portrait);
}

function weapon() { return WEAPONS[S.weaponIdx]; }
function nextWeapon() { return WEAPONS[(S.weaponIdx + 1) % WEAPONS.length]; }
function nameOf(uid) {
  if (uid === S.uid) return S.name || 'Вы';
  return S.players.get(uid)?.name || S.lobby.players.find((p) => p.uid === uid)?.name || 'Игрок';
}

async function requestWakeLock() {
  try { if ('wakeLock' in navigator) S.wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (S.screen === 'game' || S.screen === 'lobby')) requestWakeLock(); });

function tryFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
}

// ================= Подготовка камеры и модели =================
function ensureView() {
  if (!view) {
    view = new View3D($('gl'));
    view.setWeapon(weapon().id, false);
    view.resize(window.innerWidth, window.innerHeight);
  }
  return view;
}

async function prepare(onProgress = () => {}) {
  if (S.prepared && cam.ready && cam.facing === 'environment') return true;
  if (S.preparing) return S.preparing;
  S.preparing = (async () => {
    try {
      await cam.open('environment');
    } catch (e) {
      toast(cameraErrorText(e.code), true, 7000);
      return false;
    }
    video.classList.add('on');
    try {
      await det.init(onProgress);
    } catch (e) {
      console.error(e);
      toast('Не удалось загрузить распознавание людей. Проверьте интернет и обновите страницу.', true, 7000);
      return false;
    }
    try { ensureView(); } catch (e) {
      console.error(e);
      toast('Браузер не поддерживает WebGL — 3D-оружие не отобразится.', true);
    }
    S.prepared = true;
    return true;
  })();
  const ok = await S.preparing;
  S.preparing = null;
  return ok;
}

// ================= Меню =================
$('in-name').value = S.name;
const roomParam = normalizeCode(params.get('room'));
if (roomParam) $('in-code').value = roomParam;

function readName() {
  const n = $('in-name').value.trim().slice(0, 16);
  if (!n) { toast('Введите имя — его увидят соперники'); $('in-name').focus(); return null; }
  S.name = n;
  localStorage.setItem('da_name', n);
  return n;
}

$('in-code').addEventListener('input', (e) => { e.target.value = normalizeCode(e.target.value); });

$('btn-create').addEventListener('click', async () => {
  const name = readName();
  if (!name) return;
  sfx.unlock();
  tryFullscreen();
  loading('Создаю комнату…');
  const net = makeNet();
  try {
    S.code = await net.host(name, S.sig);
    S.net = net;
    S.isHost = true;
    S.mode = 'online';
    loading(false);
    enterLobby();
  } catch (e) {
    console.error(e);
    net.close();
    loading(false);
    toast(netErrorText(e), true, 6000);
  }
});

$('btn-join').addEventListener('click', joinRoom);
$('in-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });

async function joinRoom() {
  const name = readName();
  if (!name) return;
  const code = normalizeCode($('in-code').value);
  if (code.length !== 4) { toast('Код комнаты — 4 символа'); return; }
  sfx.unlock();
  tryFullscreen();
  loading('Подключаюсь к комнате…');
  const net = makeNet();
  try {
    await net.join(code, name, S.sig);
    S.net = net;
    S.code = code;
    S.isHost = false;
    S.mode = 'online';
    loading(false);
    if (S.screen !== 'game') enterLobby();
  } catch (e) {
    console.error(e);
    net.close();
    loading(false);
    toast(e && e.type === 'not-found' ? 'Комната не найдена. Проверьте код.' : netErrorText(e), true, 6000);
  }
}

function netErrorText(e) {
  const t = e && (e.type || e.message);
  if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed' || t === 'timeout') return 'Нет связи с сервером комнат. Проверьте интернет и попробуйте ещё раз.';
  if (t === 'browser-incompatible') return 'Браузер не поддерживает WebRTC. Используйте Safari или Chrome.';
  return 'Не удалось подключиться. Попробуйте ещё раз.';
}

$('btn-training').addEventListener('click', async () => {
  sfx.unlock();
  tryFullscreen();
  loading('Включаю камеру и загружаю распознавание…', 0);
  const ok = await prepare((p) => loading(null, p));
  loading(false);
  if (!ok) return;
  startTraining();
});

// ================= Сеть =================
function makeNet() {
  return new Net({
    uid: S.uid,
    onMessage: onNetMessage,
    onStatus: (kind, info) => {
      if (kind === 'closed' || kind === 'lost') {
        if (!S.net) return;
        leaveRoom(false);
        toast('Связь с комнатой потеряна. Создатель комнаты вышел или пропал интернет.', true, 6000);
      } else if (kind === 'rejected') {
        leaveRoom(false);
        toast(info === 'full' ? 'В комнате уже 8 игроков.' : 'Подключение отклонено.', true);
      } else if (kind === 'peer-error') {
        console.warn('peer error', info);
      }
    },
  });
}

function leaveRoom(goMenu = true) {
  if (S.net) S.net.close();
  S.net = null;
  S.inGame = false;
  S.mode = null;
  S.isHost = false;
  S.players.clear();
  S.lobby = { players: [], settings: {}, hostUid: null, phase: 'lobby' };
  $('pause').hidden = true;
  showScreen('menu');
  if (goMenu) history.replaceState(null, '', location.pathname + (DEBUG ? '?debug' : ''));
}

function onNetMessage(msg) {
  if (!msg || typeof msg.t !== 'string') return;
  switch (msg.t) {
    case 'welcome':
      S.lobby.hostUid = msg.hostUid;
      if (S.prepared) S.net.send({ t: 'ready', ready: true });
      if (S.sig) S.net.send({ t: 'sig', sig: S.sig });
      break;
    case 'lobby':
      S.lobby = { players: msg.players, settings: msg.settings, hostUid: msg.hostUid, phase: msg.phase };
      for (const p of msg.players) {
        const mp = S.players.get(p.uid);
        if (mp) { mp.sig = p.sig; mp.name = p.name; }
      }
      if (S.screen === 'lobby') renderLobby();
      if (msg.phase === 'lobby' && S.inGame) { S.inGame = false; enterLobby(); }
      break;
    case 'start': enterMatch(msg); break;
    case 'state': onState(msg); break;
    case 'hit': onHitMsg(msg); break;
    case 'kill': onKillMsg(msg); break;
    case 'respawn': onRespawnMsg(msg); break;
    case 'end': showResults(msg); break;
    default: break;
  }
}

// ================= Лобби =================
function enterLobby() {
  showScreen('lobby');
  $('lobby-code').textContent = S.code || '····';
  const url = `${location.origin}${location.pathname}?room=${S.code}`;
  history.replaceState(null, '', `?room=${S.code}${DEBUG ? '&debug' : ''}`);
  $('btn-share').onclick = async () => {
    const text = `Заходи в Dark Arena AR, код комнаты ${S.code}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Dark Arena AR', text, url });
      else { await navigator.clipboard.writeText(`${text}: ${url}`); toast('Ссылка скопирована'); }
    } catch {}
  };
  requestWakeLock();
  renderLobby();
}

function renderLobby() {
  const L = S.lobby;
  const isHost = S.isHost;
  const players = L.players || [];
  $('lobby-count').textContent = `${players.length}/8`;
  $('lobby-players').innerHTML = players.map((p) => {
    const sw = p.sig && p.sig.swatches && p.sig.swatches[0];
    const av = sw ? `style="background:${sw}"` : '';
    const tags = [
      p.uid === L.hostUid ? '<span class="pl-tag host">создатель</span>' : '',
      p.ready ? '<span class="pl-tag ok">камера</span>' : '<span class="pl-tag">нет камеры</span>',
      p.sig ? '<span class="pl-tag ok">скан</span>' : '',
    ].join('');
    return `<li><div class="avatar" ${av}>${esc((p.name || '?')[0].toUpperCase())}</div><div class="pl-main"><div class="pl-name">${esc(p.name)}${p.uid === S.uid ? ' <span class="muted">(вы)</span>' : ''}</div><div class="pl-tags">${tags}</div></div></li>`;
  }).join('');

  // шаг: камера
  const prep = $('btn-prep');
  if (S.prepared) { prep.textContent = 'Готово'; prep.classList.add('done'); $('cam-status').textContent = 'Камера и распознавание работают'; }
  $('scr-lobby').classList.toggle('see-through', S.prepared && cam.ready);

  // шаг: скан
  if (S.sig) {
    $('scan-status').textContent = 'Одежда сохранена';
    $('btn-scan').textContent = 'Пересканировать';
    $('my-swatches').innerHTML = (S.sig.swatches || []).map((c) => `<i style="background:${c}"></i>`).join('');
  }
  const needScan = players.length >= 3;
  $('step-scan').style.borderColor = needScan && !S.sig ? 'rgba(255,191,71,.55)' : '';

  // настройки
  $('host-settings').hidden = !isHost;
  $('guest-settings').hidden = isHost;
  const st = L.settings || {};
  if (isHost) {
    $('set-duration').value = String(st.durationMin || 5);
    $('set-kills').value = String(st.killLimit || 10);
  } else {
    $('guest-settings').textContent = `${st.durationMin || 5} мин · до ${st.killLimit || 10} убийств`;
  }

  // старт
  const start = $('btn-start');
  start.hidden = !isHost;
  const notReady = players.filter((p) => !p.ready).map((p) => p.name);
  const noScan = needScan ? players.filter((p) => !p.sig).map((p) => p.name) : [];
  let note = '';
  if (L.phase === 'match') note = 'Матч уже идёт';
  else if (players.length < 2) note = 'Нужно минимум 2 игрока. Отправьте друзьям код комнаты.';
  else if (notReady.length) note = `Ждём камеру: ${notReady.join(', ')}`;
  else if (noScan.length) note = `Без скана одежды: ${noScan.join(', ')}. Попадания по ним могут не засчитываться.`;
  else if (!isHost) note = 'Все готовы. Ждём, когда создатель комнаты начнёт матч.';
  $('lobby-note').textContent = note;
  start.disabled = !(players.length >= 2 && notReady.length === 0 && L.phase !== 'match');
}

$('btn-prep').addEventListener('click', async () => {
  if (S.prepared) return;
  sfx.unlock();
  const bar = document.querySelector('#step-cam .progress');
  bar.hidden = false;
  $('cam-status').textContent = 'Загрузка распознавания…';
  const ok = await prepare((p) => { $('prep-bar').style.width = `${Math.round(p * 100)}%`; });
  bar.hidden = true;
  if (!ok) { $('cam-status').textContent = 'Не получилось — попробуйте ещё раз'; return; }
  S.net && S.net.send({ t: 'ready', ready: true });
  renderLobby();
});

$('set-duration').addEventListener('change', sendSettings);
$('set-kills').addEventListener('change', sendSettings);
function sendSettings() {
  S.net && S.net.send({ t: 'settings', settings: { durationMin: Number($('set-duration').value), killLimit: Number($('set-kills').value) } });
}

$('btn-start').addEventListener('click', () => {
  sfx.unlock();
  tryFullscreen();
  S.net && S.net.send({ t: 'start' });
});

$('btn-leave').addEventListener('click', () => leaveRoom());

// ================= Скан одежды =================
$('btn-scan').addEventListener('click', async () => {
  sfx.unlock();
  if (!det.ready) {
    loading('Загружаю распознавание…', 0);
    const ok = await prepare((p) => loading(null, p));
    loading(false);
    if (!ok) return;
    S.net && S.net.send({ t: 'ready', ready: true });
  }
  try {
    await cam.open('user');
  } catch (e) {
    toast(cameraErrorText(e.code), true);
    return;
  }
  S.scan = { sig: null, good: 0 };
  $('btn-scan-save').disabled = true;
  $('scan-swatches').innerHTML = '';
  $('scan-hint').textContent = 'Ищу вас в кадре…';
  showScreen('scan');
});

async function closeScan() {
  const ctx = $('scan-overlay').getContext('2d');
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  try { await cam.open('environment'); } catch (e) { toast(cameraErrorText(e.code), true); }
  enterLobby();
}

$('btn-scan-cancel').addEventListener('click', closeScan);
$('btn-scan-save').addEventListener('click', () => {
  if (!S.scan.sig) return;
  S.sig = { hist: S.scan.sig.hist, swatches: S.scan.sig.swatches };
  sessionStorage.setItem('da_sig', JSON.stringify(S.sig));
  S.net && S.net.send({ t: 'sig', sig: S.sig });
  toast('Одежда сохранена');
  closeScan();
});

function scanTick(now) {
  const W = window.innerWidth, H = window.innerHeight;
  if (!det.step(video, W, H, 1, now)) return;
  const c = $('scan-overlay');
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const body = det.bodies.slice().sort((a, b) => b.scale - a.scale)[0];
  if (!body) {
    S.scan.good = 0;
    $('scan-hint').textContent = 'Не вижу вас — отойдите чуть дальше, чтобы были видны плечи';
    $('btn-scan-save').disabled = true;
    return;
  }
  const poly = torsoSamplePoly(body);
  if (poly) {
    ctx.beginPath();
    poly.forEach((p, i) => {
      const v = det.toView(p, W, H);
      const x = W - v.x; // фронтальная камера отзеркалена
      if (i) ctx.lineTo(x, v.y); else ctx.moveTo(x, v.y);
    });
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#43d6a0';
    ctx.setLineDash([10, 8]);
    ctx.stroke();
  }
  const sig = det.signatureOf(body);
  if (sig) {
    S.scan.sig = sig;
    S.scan.good++;
    $('scan-swatches').innerHTML = sig.swatches.map((c2) => `<i style="background:${c2}"></i>`).join('');
    $('scan-hint').textContent = S.scan.good >= 3 ? 'Отлично, можно сохранять' : 'Держите телефон ровно…';
  }
  $('btn-scan-save').disabled = S.scan.good < 3;
}

// ================= Матч =================
function resetLoadout() {
  S.weaponIdx = 0;
  S.ammo = WEAPONS.map((w) => w.mag);
  S.reloadUntil = 0;
  S.trigger = false;
  S.ads = false;
  S.stats = { shots: 0, hits: 0, heads: 0 };
  if (view) { view.cancelReload(); view.setAds(false); view.setWeapon(weapon().id, false); view.hidden = false; }
  hud.setWeapon(weapon(), nextWeapon());
  hud.setAmmo(S.ammo[0], weapon().mag);
  hud.setAimActive(false);
}

async function enterMatch(msg) {
  if (!S.prepared || !cam.ready || cam.facing !== 'environment') {
    loading('Включаю камеру…', 0);
    const ok = await prepare((p) => loading(null, p));
    loading(false);
    if (!ok) return;
    S.net && S.net.send({ t: 'ready', ready: true });
  }
  S.mode = 'online';
  S.settings = msg.settings;
  S.endsAt = performance.now() + msg.remainingMs;
  S.players.clear();
  for (const p of msg.players) S.players.set(p.uid, { ...p });
  const me = S.players.get(S.uid);
  S.me = { hp: me ? me.hp : msg.settings.maxHp, max: msg.settings.maxHp, alive: me ? me.alive : true, protectedUntil: performance.now() + msg.settings.protectSec * 1000, respawnAt: 0 };
  resetLoadout();
  hud.reset();
  hud.setHp(S.me.hp, S.me.max);
  updateScoreHud();
  S.inGame = true;
  $('pause').hidden = true;
  showScreen('game');
  requestWakeLock();
  const n = S.players.size;
  hud.banner('Свободная игра', 'Бой!', `${n} ${plural(n, 'игрок', 'игрока', 'игроков')} · до ${msg.settings.killLimit} убийств`);
}

function startTraining() {
  S.mode = 'training';
  S.players.clear();
  S.me = { hp: TRAINING_HP, max: TRAINING_HP, alive: true, protectedUntil: 0, respawnAt: 0 };
  S.training = { hp: TRAINING_HP, kills: 0, startedAt: performance.now() };
  resetLoadout();
  hud.reset();
  hud.setHp(S.me.hp, S.me.max);
  hud.setTimerText('Тренировка');
  hud.setScore(0, 0, 'целей поражено', 0);
  S.inGame = true;
  showScreen('game');
  requestWakeLock();
  hud.banner('Тренировка', 'Цель — любой человек', 'Попросите кого-нибудь встать перед камерой');
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function ranking() {
  return [...S.players.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || (b.dmg || 0) - (a.dmg || 0));
}

function updateScoreHud() {
  if (S.mode !== 'online') return;
  const r = ranking();
  const me = S.players.get(S.uid);
  const place = r.findIndex((p) => p.uid === S.uid) + 1;
  hud.setScore(me ? me.kills : 0, S.settings.killLimit, place || 1, r.length);
}

function onState(msg) {
  if (!S.inGame || S.mode !== 'online') return;
  const remaining = performance.now() + msg.remainingMs;
  if (Math.abs(remaining - S.endsAt) > 800) S.endsAt = remaining;
  for (const p of msg.players) {
    const old = S.players.get(p.uid);
    S.players.set(p.uid, { ...(old || {}), ...p });
  }
  const me = S.players.get(S.uid);
  if (me) {
    S.me.hp = me.hp;
    if (me.alive && !S.me.alive) onRespawnMsg({ uid: S.uid, hp: me.hp, protectMs: 0 });
    hud.setHp(S.me.hp, S.me.max);
  }
  updateScoreHud();
}

function onHitMsg(msg) {
  const t = S.players.get(msg.target);
  if (t) t.hp = msg.hp;
  if (msg.target === S.uid) {
    if (!S.me.alive) return;
    S.me.hp = msg.hp;
    hud.setHp(S.me.hp, S.me.max);
    hud.hurt();
    sfx.hurt();
    vibrate(msg.zone === 'head' ? [60, 40, 60] : 70);
    hud.message(`${nameOf(msg.shooter)} попадает${msg.zone === 'head' ? ' в голову' : ''}: −${msg.dmg}`, { warn: true, ms: 1100 });
  }
}

function onKillMsg(msg) {
  const killer = S.players.get(msg.killer);
  const victim = S.players.get(msg.victim);
  if (killer) killer.kills = (killer.kills || 0) + 1; // точные числа сразу придут в state
  if (victim) { victim.alive = false; victim.hp = 0; }
  hud.feed(msg.killer, msg.victim, msg.weapon, msg.zone === 'head', S.uid, nameOf);
  if (msg.killer === S.uid) {
    hud.banner('Убийство', nameOf(msg.victim), msg.zone === 'head' ? 'В голову' : '');
    hud.hitmarker('kill');
    sfx.kill();
    vibrate([30, 40, 30]);
  }
  if (msg.victim === S.uid) {
    S.me.alive = false;
    S.me.hp = 0;
    S.me.respawnAt = performance.now() + msg.respawnMs;
    S.trigger = false;
    setAds(false);
    hud.setHp(0, S.me.max);
    hud.message('');
    hud.death(true, `Вас выбил ${nameOf(msg.killer)}${msg.zone === 'head' ? ' — в голову' : ''}`);
    video.classList.add('dead');
    if (view) view.hidden = true;
    sfx.death();
    vibrate(300);
  }
}

function onRespawnMsg(msg) {
  const p = S.players.get(msg.uid);
  if (p) { p.alive = true; p.hp = msg.hp; }
  if (msg.uid !== S.uid) return;
  S.me.alive = true;
  S.me.hp = msg.hp;
  S.me.protectedUntil = performance.now() + (msg.protectMs || 0);
  S.ammo = WEAPONS.map((w) => w.mag);
  S.reloadUntil = 0;
  if (view) { view.cancelReload(); view.hidden = false; }
  hud.setAmmo(S.ammo[S.weaponIdx], weapon().mag);
  hud.setHp(S.me.hp, S.me.max);
  hud.death(false);
  video.classList.remove('dead');
  sfx.respawn();
}

function showResults(msg) {
  S.inGame = false;
  S.trigger = false;
  S.lastResult = msg;
  const r = msg.ranking || [];
  const mine = r.find((x) => x.uid === S.uid);
  const title = $('res-title');
  const win = mine && mine.place === 1;
  title.textContent = win ? 'Победа' : mine ? `${mine.place} место` : 'Матч окончен';
  title.classList.toggle('win', !!win);
  const reason = msg.reason === 'kills' ? `${r[0] ? r[0].name : ''}: лимит ${S.settings.killLimit} ${plural(S.settings.killLimit, 'убийство', 'убийства', 'убийств')}` : 'время вышло';
  $('res-sub').textContent = `Свободная игра · ${r.length} ${plural(r.length, 'игрок', 'игрока', 'игроков')} · ${reason}`;
  $('res-list').innerHTML = r.map((p) => `<li class="${p.uid === S.uid ? 'me' : ''}"><span class="r-place">${p.place}</span><div><div class="r-name">${esc(p.name)}</div><div class="r-sub">смертей ${p.deaths} · урон ${p.dmg}</div></div><span class="r-kills">${p.kills}<small>убийств</small></span></li>`).join('');
  const acc = S.stats.shots ? Math.round((S.stats.hits / S.stats.shots) * 100) : 0;
  $('res-stats').textContent = `Ваши выстрелы: ${S.stats.shots} · попадания: ${S.stats.hits} (${acc}%) · в голову: ${S.stats.heads}`;
  $('btn-again').textContent = S.isHost ? 'Новый матч — в лобби' : 'В лобби';
  showScreen('result');
  if (win) sfx.kill();
}

$('btn-again').addEventListener('click', () => {
  if (S.isHost) S.net && S.net.send({ t: 'toLobby' });
  enterLobby();
});
$('btn-res-exit').addEventListener('click', () => leaveRoom());

// ================= Стрельба =================
function setAds(on) {
  S.ads = on;
  view && view.setAds(on);
  hud.setAimActive(on);
}

function startReload() {
  const w = weapon();
  if (S.reloadUntil || S.ammo[S.weaponIdx] >= w.mag || !S.me.alive || (view && view.swap)) return;
  S.reloadUntil = performance.now() + w.reload * 1000;
  setAds(false);
  view && view.startReload(w.reload);
  sfx.reload(w.reload);
  hud.message('Перезарядка', { ms: w.reload * 1000 });
}

function swapWeapon() {
  if (!S.me.alive) return;
  S.reloadUntil = 0;
  view && view.cancelReload();
  S.weaponIdx = (S.weaponIdx + 1) % WEAPONS.length;
  setAds(false);
  view && view.setWeapon(weapon().id);
  sfx.swap();
  hud.setWeapon(weapon(), nextWeapon());
  hud.setAmmo(S.ammo[S.weaponIdx], weapon().mag);
  hud.message('');
}

function tryFire(now) {
  const w = weapon();
  if (!S.me.alive || S.reloadUntil || (view && view.swap)) return;
  if (now - S.lastShot < 60000 / w.rpm) return;
  if (!w.auto && S.firedThisPress) return;
  if (S.ammo[S.weaponIdx] <= 0) {
    if (!S.firedThisPress) sfx.dry();
    S.firedThisPress = true;
    startReload();
    return;
  }
  S.firedThisPress = true;
  S.lastShot = now;
  S.ammo[S.weaponIdx]--;
  S.stats.shots++;
  hud.setAmmo(S.ammo[S.weaponIdx], w.mag);
  view && view.fire(w);
  sfx.shot(w.id);
  vibrate(w.id === 'sniper' ? 45 : 12);

  const W = window.innerWidth, H = window.innerHeight;
  const ads = view ? view.ads : (S.ads ? 1 : 0);
  const spread = (HIP_SPREAD[w.id] || 0.01) * (1 - ads);
  const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
  const nx = 0.5 + (Math.cos(a) * r * H) / W, ny = 0.5 + Math.sin(a) * r;
  const tgt = det.targetAt(nx, ny, w.id === 'sniper' ? 0.006 : 0.014);
  const sx = nx * W, sy = ny * H;
  if (tgt) onLocalHit(tgt, w, sx, sy);
  else hud.puff(sx, sy);

  const left = S.ammo[S.weaponIdx];
  if (left === 0) setTimeout(() => startReload(), w.id === 'sniper' ? 500 : 200);
  else if (left <= Math.ceil(w.mag * 0.2)) hud.message('Мало патронов', { warn: true, ms: 700 });
}

function resolveVictim(tgt) {
  const opps = [...S.players.values()].filter((p) => p.uid !== S.uid && p.connected !== false);
  if (!opps.length) return null;
  if (opps.length === 1) return opps[0].uid;
  const alive = opps.filter((p) => p.alive);
  const sig = det.signatureOf(tgt.body);
  const withSig = opps.filter((p) => p.sig);
  if (sig && withSig.length) {
    const best = identify(sig, opps.map((p) => ({ uid: p.uid, sig: p.sig })));
    if (best && best.sim >= 0.35) return best.uid;
  }
  return alive.length === 1 ? alive[0].uid : null;
}

function onLocalHit(tgt, w, x, y) {
  const dmg = rollDamage(w, tgt.zone);
  const head = tgt.zone === 'head';
  if (S.mode === 'training') {
    S.stats.hits++;
    if (head) S.stats.heads++;
    S.training.hp -= dmg;
    if (S.training.hp <= 0) {
      S.training.kills++;
      S.training.hp = TRAINING_HP;
      hud.banner('Цель поражена', `${S.training.kills}`, head ? 'В голову' : '');
      hud.hitmarker('kill');
      sfx.kill();
    } else hud.hitmarker(head ? 'head' : '');
    const acc = Math.round((S.stats.hits / S.stats.shots) * 100);
    hud.setScore(S.training.kills, 0, `целей · точность ${acc}%`, 0);
  } else {
    const victim = resolveVictim(tgt);
    if (!victim) {
      hud.message('Не узнал, кто это. Сканируйте одежду в лобби.', { ms: 1400 });
      hud.puff(x, y);
      return;
    }
    const vp = S.players.get(victim);
    if (!vp || !vp.alive) { hud.message(`${vp ? vp.name : 'Игрок'} уже выбыл`, { ms: 900 }); return; }
    S.stats.hits++;
    if (head) S.stats.heads++;
    S.net && S.net.send({ t: 'hit', target: victim, dmg, zone: tgt.zone, weapon: w.name });
    vp.hp = Math.max(0, vp.hp - dmg);
    hud.hitmarker(head ? 'head' : '');
  }
  hud.damageNumber(x, y, dmg, tgt.zone, head ? 'в голову' : '');
  if (head) sfx.headshot(); else sfx.hit();
  vibrate(18);
}

// ================= Метки над людьми =================
function updateTags(W, H) {
  const bodies = det.bodies.slice(0, 4);
  if (!bodies.length) { hud.tags([]); return; }
  let ids = [];
  if (S.mode === 'training') {
    ids = bodies.map(() => ({ name: 'Манекен', hp: S.training.hp, max: TRAINING_HP }));
  } else {
    const opps = [...S.players.values()].filter((p) => p.uid !== S.uid && p.connected !== false);
    if (opps.length === 1) {
      ids = bodies.map(() => ({ name: opps[0].name, hp: opps[0].hp, max: S.me.max, dead: !opps[0].alive }));
    } else if (opps.length > 1) {
      const now = performance.now();
      if (now - S.lastTagSig > 300 || S.tagIds.length !== bodies.length) {
        S.lastTagSig = now;
        const sigs = det.signaturesAll();
        S.tagIds = bodies.map((b, i) => {
          const best = sigs[i] && identify(sigs[i], opps.map((p) => ({ uid: p.uid, sig: p.sig })));
          return best && best.sim >= 0.35 ? best.uid : null;
        });
      }
      ids = bodies.map((b, i) => {
        const p = S.tagIds[i] && S.players.get(S.tagIds[i]);
        return p ? { name: p.name, hp: p.hp, max: S.me.max, dead: !p.alive } : { name: '?', hp: 0, max: 0, unknown: true };
      });
    }
  }
  hud.tags(bodies.map((b, i) => {
    const p = det.toView(b.tag, W, H, S.zoom);
    const d = ids[i] || { name: '', hp: 0, max: 0 };
    return { x: Math.min(W - 60, Math.max(60, p.x)), y: Math.max(96, p.y), name: d.dead ? `${d.name} · выбыл` : d.name, hp: d.hp, max: d.max, unknown: d.unknown || d.dead };
  }));
}

// ================= Игровой цикл =================
let last = performance.now();
let lastW = 0, lastH = 0;

function gameTick(now, dt) {
  const W = window.innerWidth, H = window.innerHeight;
  if (view && (W !== lastW || H !== lastH)) { view.resize(W, H); lastW = W; lastH = H; }
  const w = weapon();
  const ads = view ? view.ads : 0;
  const zoom = 1 + (w.adsZoom - 1) * ads;
  S.zoom = zoom;
  video.style.transform = zoom > 1.001 ? `scale(${zoom.toFixed(3)})` : '';

  if (det.step(video, W, H, zoom, now)) {
    updateTags(W, H);
    S.onTarget = !!det.targetAtCenter(0.006);
  } else if (!det.fresh(600)) {
    hud.tags([]);
    S.onTarget = false;
  }
  hud.crosshair(S.onTarget && S.me.alive, ads > 0.5 || !S.me.alive);
  hud.scope(w.scope && ads > 0.9 && S.me.alive);

  if (S.trigger) tryFire(now);

  if (S.reloadUntil && now >= S.reloadUntil) {
    S.reloadUntil = 0;
    S.ammo[S.weaponIdx] = w.mag;
    hud.setAmmo(w.mag, w.mag);
  }

  if (S.mode === 'online') {
    hud.setTimer(S.endsAt - now);
    if (!S.me.alive) hud.deathCountdown((S.me.respawnAt - now) / 1000);
    hud.protect(S.me.alive && now < S.me.protectedUntil);
  } else if (S.mode === 'training') {
    const s = Math.floor((now - S.training.startedAt) / 1000);
    hud.setTimerText(`${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
  }

  if (DEBUG) hud.debug(`${det.delegate} · ${Math.round(det.cost)}мс · ${Math.round(1000 / det.interval)}Гц · людей: ${det.bodies.length} · видео ${video.videoWidth}×${video.videoHeight}`);

  if (view) { view.update(dt); view.render(); }
}

function frame() {
  requestAnimationFrame(frame);
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  try {
    if (S.screen === 'game') gameTick(now, dt);
    else if (S.screen === 'scan') scanTick(now);
  } catch (e) {
    console.error(e);
  }
}
requestAnimationFrame(frame);

// ================= Управление =================
function bindHold(el, down, up) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    el.classList.add('pressed');
    down();
  });
  const release = () => { el.classList.remove('pressed'); up && up(); };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('lostpointercapture', release);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

bindHold($('btn-fire'), () => { sfx.unlock(); S.trigger = true; S.firedThisPress = false; tryFire(performance.now()); }, () => { S.trigger = false; });
bindHold($('btn-aim'), () => { if (S.me.alive) setAds(!S.ads); });
bindHold($('btn-reload'), () => startReload());
bindHold($('btn-swap'), () => swapWeapon());

$('btn-pause').addEventListener('click', () => {
  S.trigger = false;
  const board = $('pause-board');
  if (S.mode === 'online') {
    board.innerHTML = ranking().map((p) => `<div><span>${esc(p.name)}${p.uid === S.uid ? ' (вы)' : ''}</span><span>${p.kills} / ${p.deaths}</span></div>`).join('');
    $('btn-quit').textContent = S.isHost ? 'Выйти (комната закроется для всех)' : 'Выйти из матча';
  } else {
    board.innerHTML = `<div><span>Целей поражено</span><span>${S.training.kills}</span></div><div><span>Выстрелов / попаданий</span><span>${S.stats.shots} / ${S.stats.hits}</span></div>`;
    $('btn-quit').textContent = 'Выйти из тренировки';
  }
  $('pause').hidden = false;
});
$('btn-resume').addEventListener('click', () => { $('pause').hidden = true; });
$('btn-quit').addEventListener('click', () => {
  $('pause').hidden = true;
  if (S.mode === 'training') { S.inGame = false; S.mode = null; showScreen('menu'); return; }
  leaveRoom();
});

// клавиатура (для проверки на компьютере)
window.addEventListener('keydown', (e) => {
  if (S.screen !== 'game' || e.repeat) return;
  if (e.code === 'Space') { e.preventDefault(); sfx.unlock(); S.trigger = true; S.firedThisPress = false; tryFire(performance.now()); }
  else if (e.code === 'KeyR') startReload();
  else if (e.code === 'KeyQ' || e.code === 'Tab') { e.preventDefault(); swapWeapon(); }
  else if (e.code === 'KeyE' || e.code === 'ShiftLeft') setAds(!S.ads);
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') S.trigger = false; });

window.addEventListener('resize', checkOrientation);
window.addEventListener('orientationchange', () => setTimeout(checkOrientation, 200));
document.addEventListener('gesturestart', (e) => e.preventDefault());

window.addEventListener('beforeunload', () => { try { S.net && S.net.close(); } catch {} });

// отладочный доступ (используется в автотестах)
window.__da = { S, det, hud, get view() { return view; }, cam, tryFire, swapWeapon, setAds, startReload, prepare };

if (roomParam) setTimeout(() => $('in-name').value ? $('btn-join').focus() : $('in-name').focus(), 50);
