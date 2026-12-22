// Dark Arena AR — управление экранами, матчем и стрельбой
import { Camera, cameraErrorText } from './camera.js';
import { Detector } from './detector.js';
import { View3D, loadViewModels } from './view3d.js';
import { Hud } from './hud.js';
import { Sfx, vibrate, buzz } from './audio.js';
import { Net, normalizeCode } from './net.js';
import { WEAPONS, rollDamage } from './weapons.js';
import { identify } from './signature.js';
import { torsoSamplePoly } from './body.js';
import * as THREE from 'three';
import { Motion } from './motion.js';
import { EYE } from './world.js';
import { INFECTED } from './hostlogic.js';
import { ZombieGame, ZTYPES, bearing, betterRun } from './zombies.js';
import { ZombieView, loadZombies } from './zombiemodel.js';
import { loadSprites } from './sprites.js';
import { Governor, RoomLight } from './quality.js';
import {
  KNIFE, NADES, estimateDistance, viewFovY, viewFocal, nadeStrength, flashDuration, groundPos,
  throwDistance, launchVelocity, flightTime, selfFlash, SMOKE_SELF_R,
} from './tactical.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');

const HIP_SPREAD = { rifle: 0.012, sniper: 0.07, pistol: 0.014 };
const TRAINING_HP = 200;
const MODE_NAME = { ffa: 'Каждый за себя', teams: 'Командный бой', infection: 'Заражение' };
const MODE_HINT = {
  ffa: 'Каждый сам за себя. Побеждает тот, кто первым наберёт лимит убийств.',
  teams: 'Две команды, состав случайный. Своих ранить нельзя, убийства считаются на команду.',
  infection: 'Один игрок заражён, у него только нож. Кого он убьёт, тот тоже становится заражённым. Выжившим нужно продержаться до конца времени.',
};
const TEAM_NAME = { a: 'Альфа', b: 'Браво', h: 'Выжившие', z: 'Заражённые' };
const DIR_MS = 1600;     // сколько держится дуга «откуда стреляют»
const ZPAD = { rifle: 0.012, sniper: 0.004, pistol: 0.012 };   // против зомби: допуск наведения, рад
const EYE_O = { x: 0, y: EYE, z: 0 };                          // глаза игрока в координатах логики зомби (пол на y = 0)
const SEEN_MS = 20000;   // направление на игрока, которого видели в кадре не раньше этого, считаем известным

const video = $('cam');
const cam = new Camera(video);
const det = new Detector();
det.allowWorker = params.get('det') !== 'main';   // ?det=main — распознавание в основном потоке
const governor = new Governor(), roomLight = new RoomLight();
const hud = new Hud();
const sfx = new Sfx();
const motion = new Motion();
const IDQ = new THREE.Quaternion();
let view = null;

const freshNades = () => Object.fromEntries(Object.entries(NADES).map(([k, n]) => [k, n.count]));
const hyp = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Датчики движения: iOS спрашивает разрешение только синхронно в нажатии
function askMotion() { try { motion.request(); } catch {} }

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
  mode: null,            // 'online' | 'training' | 'zombies'
  zb: null,              // одиночный режим против зомби: игра, модели, служебное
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
  me: { hp: 200, max: 200, alive: true, protectedUntil: 0, respawnAt: 0, team: null },
  melee: false,           // заражённый: только нож
  turned: false,          // меня заразили, после возвращения покажем, кто я теперь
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
  nades: freshNades(),
  nadeSeq: 0,
  myNades: new Map(),     // свои гранаты в полёте и дымы: id → {kind, land, cands, ...}
  lastKnife: 0,
  smokeUntil: 0,          // я внутри облака дыма
  seen: new Map(),        // uid → {x, z, t}: в какой стороне комнаты игрока последний раз видели в кадре
  hitFrom: new Map(),     // uid → время последнего попадания по мне от этого игрока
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
  if (name === 'menu') renderBest();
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

// ---------- режимы ----------
function gameMode() { return (S.mode === 'online' && S.settings && S.settings.mode) || 'ffa'; }
function teamOf(uid) { return uid === S.uid ? S.me.team : S.players.get(uid)?.team || null; }
// свой: в командных режимах та же команда
function isMate(uid) { return gameMode() !== 'ffa' && uid !== S.uid && !!S.me.team && teamOf(uid) === S.me.team; }
function isZombie() { return gameMode() === 'infection' && S.me.team === 'z'; }
function mateText(uid) {
  const n = nameOf(uid);
  if (gameMode() === 'infection') return S.me.team === 'z' ? `${n} тоже заражённый` : `${n} тоже выживший, не стреляйте`;
  return `${n} из вашей команды, не стреляйте`;
}
function modeLine(st) {
  const m = st.mode || 'ffa';
  const min = `${st.durationMin || 5} мин`;
  if (m === 'infection') return `${MODE_NAME[m]}, ${min}`;
  const k = st.killLimit || 10;
  return `${MODE_NAME[m]}, ${min}, до ${k} ${plural(k, 'убийства', 'убийств', 'убийств')}${m === 'teams' ? ' команды' : ''}`;
}

// Роль игрока: заражённый дерётся только ножом
function applyRole() {
  const z = isZombie();
  S.melee = z;
  if (view) view.setMelee(z);
  hud.setMelee(z);
  if (z) { S.trigger = false; S.reloadUntil = 0; setAds(false); S.nades = { flash: 0, smoke: 0 }; hud.setNades(S.nades); }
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
async function ensureView() {
  const models = view ? null : await loadViewModels();
  if (!view) {
    view = new View3D($('gl'), models);
    view.motion = motion;
    view.setWeapon(weapon().id, false);
    view.resize(window.innerWidth, window.innerHeight, governor.scale);
    view.prewarm();
  }
  return view;
}

async function prepare(onProgress = () => {}) {
  if (S.prepared && cam.ready && cam.facing === 'environment') return true;
  if (S.preparing) return S.preparing;
  loadViewModels().catch(() => {});   // качаются, пока человек разрешает камеру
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
    try { await ensureView(); } catch (e) {
      console.error(e);
      toast('3D-оружие не загрузилось. Проверьте интернет и обновите страницу.', true);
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
  askMotion();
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
  askMotion();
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
  askMotion();
  sfx.unlock();
  tryFullscreen();
  loading('Включаю камеру и загружаю распознавание…', 0);
  const ok = await prepare((p) => loading(null, p));
  loading(false);
  if (!ok) return;
  startTraining();
});

$('btn-zombies').addEventListener('click', () => {
  askMotion();
  sfx.unlock();
  tryFullscreen();
  launchZombies();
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
  clearWorld();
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
    case 'fx': onFxMsg(msg); break;
    case 'nadeWarn': onNadeWarn(msg); break;
    case 'blocked':
      if (msg.reason === 'smoke') hud.message(`${nameOf(msg.target)} в дыму — попадание не засчитано`, { ms: 1100 });
      else if (msg.reason === 'team') hud.message(mateText(msg.target), { ms: 1100 });
      break;
    case 'team': onTeamMsg(msg); break;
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
  $('step-scan').classList.toggle('need', needScan && !S.sig);
  $('step-scan').classList.toggle('ok', !!S.sig);
  $('step-cam').classList.toggle('ok', !!S.prepared);

  // настройки
  $('host-settings').hidden = !isHost;
  $('guest-settings').hidden = isHost;
  const st = L.settings || {};
  const mode = st.mode || 'ffa';
  if (isHost) {
    $('set-mode').value = mode;
    $('set-duration').value = String(st.durationMin || 5);
    $('set-kills').value = String(st.killLimit || 10);
    $('lbl-kills').hidden = mode === 'infection';
    $('kills-label').textContent = mode === 'teams' ? 'Убийств на команду' : 'Убийств до победы';
  } else {
    $('guest-settings').textContent = modeLine(st);
  }
  $('mode-hint').textContent = MODE_HINT[mode] || '';

  // старт
  const start = $('btn-start');
  start.hidden = !isHost;
  const notReady = players.filter((p) => !p.ready).map((p) => p.name);
  const noScan = needScan ? players.filter((p) => !p.sig).map((p) => p.name) : [];
  let note = '';
  if (L.phase === 'match') note = 'Матч уже идёт';
  else if (players.length < 2) note = 'Нужно минимум 2 игрока. Отправьте друзьям код комнаты.';
  else if (notReady.length) note = `Ждём камеру: ${notReady.join(', ')}`;
  else if (noScan.length) note = `Без скана одежды: ${noScan.join(', ')}. ${mode === 'ffa' ? 'Попадания по ним могут не засчитываться.' : 'Их не получится отличить от своих, попадания могут не засчитываться.'}`;
  else if (!isHost) note = 'Все готовы. Ждём, когда создатель комнаты начнёт матч.';
  $('lobby-note').textContent = note;
  start.disabled = !(players.length >= 2 && notReady.length === 0 && L.phase !== 'match');
}

$('btn-prep').addEventListener('click', async () => {
  askMotion();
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

$('set-mode').addEventListener('change', sendSettings);
$('set-duration').addEventListener('change', sendSettings);
$('set-kills').addEventListener('change', sendSettings);
function sendSettings() {
  S.net && S.net.send({ t: 'settings', settings: { mode: $('set-mode').value, durationMin: Number($('set-duration').value), killLimit: Number($('set-kills').value) } });
}

$('btn-start').addEventListener('click', () => {
  askMotion();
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
  S.nades = freshNades();
  S.smokeUntil = 0;
  S.myNades.clear();
  S.lastKnife = 0;
  if (view) { view.cancelReload(); view.action = null; view.world.clear(); view.setAds(false); view.setWeapon(weapon().id, false); view.hidden = false; }
  hud.setNades(S.mode === 'training' ? null : S.nades);
  hud.setWeapon(weapon(), nextWeapon());
  hud.setAmmo(S.ammo[0], weapon().mag);
  hud.setAimActive(false);
  applyRole();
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
  S.me = {
    hp: me ? me.hp : msg.settings.maxHp, max: (me && me.max) || msg.settings.maxHp, alive: me ? me.alive : true,
    protectedUntil: performance.now() + msg.settings.protectSec * 1000, respawnAt: 0, team: me ? me.team || null : null,
  };
  S.turned = false;
  S.seen.clear();
  S.hitFrom.clear();
  resetLoadout();
  hud.reset();
  hud.setHp(S.me.hp, S.me.max);
  updateScoreHud();
  S.inGame = true;
  $('pause').hidden = true;
  showScreen('game');
  requestWakeLock();
  matchBanner(msg.settings);
}

function matchBanner(st) {
  const all = [...S.players.values()];
  const n = all.length;
  const k = st.killLimit;
  const names = (list) => list.map((p) => p.name).join(', ');
  const mode = st.mode || 'ffa';
  if (mode === 'teams') {
    const mates = all.filter((p) => p.uid !== S.uid && p.team === S.me.team);
    hud.banner(MODE_NAME.teams, `Команда ${TEAM_NAME[S.me.team] || ''}`, mates.length ? `Свои: ${names(mates)}` : `До ${k} ${plural(k, 'убийства', 'убийств', 'убийств')} команды`);
  } else if (mode === 'infection') {
    const zs = all.filter((p) => p.team === 'z' && p.uid !== S.uid);
    if (S.me.team === 'z') hud.banner(MODE_NAME.infection, 'Вы заражённый', 'Догоните и ударьте ножом: каждый убитый станет заражённым');
    else hud.banner(MODE_NAME.infection, 'Выживите', `${zs.length > 1 ? 'Заражённые' : 'Заражённый'}: ${names(zs)}. Продержитесь ${st.durationMin} мин`);
  } else {
    hud.banner(MODE_NAME.ffa, 'Бой!', `${n} ${plural(n, 'игрок', 'игрока', 'игроков')}, до ${k} ${plural(k, 'убийства', 'убийств', 'убийств')}`);
  }
}

function startTraining() {
  S.mode = 'training';
  S.players.clear();
  S.me = { hp: TRAINING_HP, max: TRAINING_HP, alive: true, protectedUntil: 0, respawnAt: 0, team: null };
  S.training = { hp: TRAINING_HP, kills: 0, startedAt: performance.now(), smokeUntil: 0 };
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

function teamKills(team) {
  let n = 0;
  for (const p of S.players.values()) if (p.team === team) n += p.kills || 0;
  return n;
}

function updateScoreHud() {
  if (S.mode !== 'online') return;
  const mode = gameMode();
  if (mode === 'teams') {
    const my = S.me.team || 'a', other = my === 'a' ? 'b' : 'a';
    hud.setTeamScore(teamKills(my), teamKills(other), `${TEAM_NAME[my]}, до ${S.settings.killLimit}`);
    return;
  }
  if (mode === 'infection') {
    const on = [...S.players.values()].filter((p) => p.connected !== false);
    const humans = on.filter((p) => p.team === 'h').length;
    hud.setScore(humans, on.length, S.me.team === 'z' ? 'выживших осталось' : 'выживших, включая вас', 0);
    return;
  }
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
    if (me.max) S.me.max = me.max;
    if (me.team !== undefined && me.team !== S.me.team) { S.me.team = me.team; applyRole(); }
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
    const head = msg.zone === 'head';
    const k = Math.min(1, (msg.dmg || 0) / 80 + (head ? 0.3 : 0));
    hud.hurt(k);
    if (view) view.flinch(k);
    S.hitFrom.set(msg.shooter, performance.now());
    sfx.hurt();
    buzz(head ? [40, 30, 40] : 30);
    hud.message(`${nameOf(msg.shooter)} попадает${msg.zone === 'head' ? ' в голову' : ''}: −${msg.dmg}`, { warn: true, ms: 1100 });
  }
}

function onKillMsg(msg) {
  const killer = S.players.get(msg.killer);
  const victim = S.players.get(msg.victim);
  if (killer) killer.kills = (killer.kills || 0) + 1; // точные числа сразу придут в state
  if (victim) { victim.alive = false; victim.hp = 0; if (msg.infected) victim.team = 'z'; }
  hud.feed(msg.killer, msg.victim, msg.weapon, msg.zone === 'head', S.uid, nameOf);
  if (msg.infected && msg.victim !== S.uid && msg.killer !== S.uid && S.me.team === 'h') {
    const left = [...S.players.values()].filter((p) => p.connected !== false && p.team === 'h').length;
    hud.message(`${nameOf(msg.victim)} заражён. Выживших: ${left}`, { warn: true, ms: 1800 });
  }
  if (msg.killer === S.uid) {
    hud.banner(msg.infected ? 'Заражение' : 'Убийство', nameOf(msg.victim), msg.infected ? 'Теперь заражённый' : msg.zone === 'head' ? 'В голову' : '');
    hud.hitmarker('kill');
    sfx.kill();
    buzz([30, 40, 30]);
  }
  if (msg.victim === S.uid) {
    S.me.alive = false;
    S.me.hp = 0;
    S.me.respawnAt = performance.now() + msg.respawnMs;
    S.trigger = false;
    S.smokeUntil = 0;
    setAds(false);
    hud.setHp(0, S.me.max);
    hud.message('');
    if (msg.infected) {
      S.me.team = 'z';
      S.turned = true;
      hud.death(true, `Заразил игрок ${nameOf(msg.killer)}`, 'Вы заражены', 'до возвращения заражённым');
    } else hud.death(true, `От игрока ${nameOf(msg.killer)}${msg.zone === 'head' ? ', выстрел в голову' : ''}`);
    video.classList.add('dead');
    if (view) view.hidden = true;
    sfx.death();
    buzz([140, 60, 140, 60, 140]);
  }
}

function onRespawnMsg(msg) {
  const p = S.players.get(msg.uid);
  if (p) { p.alive = true; p.hp = msg.hp; if (msg.team !== undefined) p.team = msg.team; if (msg.max) p.max = msg.max; }
  if (msg.uid !== S.uid) return;
  S.me.alive = true;
  S.me.hp = msg.hp;
  if (msg.max) S.me.max = msg.max;
  if (msg.team !== undefined) S.me.team = msg.team;
  S.me.protectedUntil = performance.now() + (msg.protectMs || 0);
  S.ammo = WEAPONS.map((w) => w.mag);
  S.reloadUntil = 0;
  S.nades = freshNades();
  hud.setNades(S.nades);
  applyRole();
  if (S.turned && isZombie()) {
    S.turned = false;
    hud.banner(MODE_NAME.infection, 'Вы заражённый', 'Только нож, удар убивает с одного раза');
  }
  if (view) { view.cancelReload(); view.action = null; view.hidden = false; }
  hud.setAmmo(S.ammo[S.weaponIdx], weapon().mag);
  hud.setHp(S.me.hp, S.me.max);
  hud.death(false);
  video.classList.remove('dead');
  sfx.respawn();
}

// Заражённый вышел из игры — хост заразил другого
function onTeamMsg(msg) {
  const p = S.players.get(msg.uid);
  if (p) { p.team = msg.team; p.hp = msg.hp; p.max = msg.max; }
  if (msg.uid === S.uid) {
    S.me.team = msg.team;
    S.me.hp = msg.hp;
    S.me.max = msg.max;
    hud.setHp(S.me.hp, S.me.max);
    applyRole();
    hud.banner(MODE_NAME.infection, 'Вы заражённый', 'Прежний заражённый вышел из игры. Теперь охотитесь вы');
  } else if (msg.team === 'z') {
    hud.message(`${nameOf(msg.uid)} теперь заражённый`, { warn: S.me.team === 'h', ms: 1800 });
  }
  updateScoreHud();
}

function clearWorld() {
  S.myNades.clear();
  S.smokeUntil = 0;
  stopZombies();
  if (view) { view.world.clear(); view.action = null; }
}

function showResults(msg) {
  S.inGame = false;
  S.trigger = false;
  clearWorld();
  S.lastResult = msg;
  const r = msg.ranking || [];
  const mine = r.find((x) => x.uid === S.uid);
  const title = $('res-title');
  const mode = msg.mode || 'ffa';
  const myTeam = mine ? mine.team : S.me.team;
  const lim = S.settings.killLimit;
  let win, text, sub;
  if (mode === 'teams') {
    const t = msg.teams || { a: 0, b: 0 };
    const other = myTeam === 'a' ? 'b' : 'a';
    win = msg.winner === myTeam;
    text = msg.winner === 'draw' ? 'Ничья' : win ? 'Победа' : 'Поражение';
    const head = `${TEAM_NAME[myTeam] || 'Ваша команда'} ${t[myTeam] || 0} : ${t[other] || 0} ${TEAM_NAME[other]}`;
    sub = `${head}. ${msg.reason === 'kills' ? `Набран лимит: ${lim} ${plural(lim, 'убийство', 'убийства', 'убийств')}` : 'Время матча вышло'}.`;
  } else if (mode === 'infection') {
    // выжившие побеждают, если кто-то продержался; заражённые — если заразили всех.
    // Заражённый по ходу матча не выжил: для него это поражение
    win = msg.winner === 'h' ? myTeam === 'h' : (mine ? mine.startTeam : myTeam) === 'z';
    text = win ? 'Победа' : 'Поражение';
    const alive = r.filter((p) => p.team === 'h').map((p) => p.name);
    sub = msg.winner === 'h' ? `Время вышло, выжившие продержались: ${alive.join(', ')}.` : 'Выживших не осталось, заражены все.';
  } else {
    win = mine && mine.place === 1;
    text = win ? 'Победа' : mine ? `${mine.place} место` : 'Матч окончен';
    const reason = msg.reason === 'kills' ? `Набран лимит: ${lim} ${plural(lim, 'убийство', 'убийства', 'убийств')}` : 'Время матча вышло';
    sub = `${reason}. Игроков в матче: ${r.length}.`;
  }
  document.querySelector('.result-wrap').classList.remove('solo');
  title.textContent = text;
  title.classList.toggle('win', !!win);
  $('res-sub').textContent = sub;
  const dot = (p) => {
    if (mode === 'teams') return `<i class="tdot ${p.team === myTeam ? 'mate' : 'foe'}"></i>`;
    if (mode === 'infection') return `<i class="tdot ${p.team === 'z' ? 'z' : 'h'}" title="${p.team === 'z' ? 'Заражённый' : 'Выживший'}"></i>`;
    return '';
  };
  $('res-list').innerHTML = r.map((p) => `<li class="res-row${p.uid === S.uid ? ' me' : ''}"><span class="r-place">${p.place}</span><span class="r-name">${dot(p)}${esc(p.name)}${p.uid === S.uid ? ' <span class="muted">(вы)</span>' : ''}</span><span class="r-kills">${p.kills}</span><span class="r-num">${p.deaths}</span><span class="r-num">${p.dmg}</span></li>`).join('');
  const acc = S.stats.shots ? Math.round((S.stats.hits / S.stats.shots) * 100) : 0;
  const cell = (v, label) => `<div><b>${v}</b><span>${label}</span></div>`;
  // без выстрелов (заражённый с ножом) точность ничего не говорит — показываем бой целиком
  $('res-stats').innerHTML = S.stats.shots || !mine
    ? cell(`${S.stats.hits}/${S.stats.shots}`, 'Попадания') + cell(`${acc}%`, 'Точность') + cell(S.stats.heads, 'В голову')
    : cell(mine.kills, mode === 'infection' && myTeam === 'z' ? 'Заражено' : 'Убийства') + cell(mine.deaths, 'Смерти') + cell(mine.dmg, 'Урон');
  $('btn-again').textContent = S.isHost ? 'Собрать новый матч' : 'В лобби';
  showScreen('result');
  if (win) sfx.kill();
}

$('btn-again').addEventListener('click', () => {
  if (S.lastResult && S.lastResult.solo) { askMotion(); sfx.unlock(); launchZombies(); return; }
  if (S.isHost) S.net && S.net.send({ t: 'toLobby' });
  enterLobby();
});
$('btn-res-exit').addEventListener('click', () => {
  if (S.lastResult && S.lastResult.solo) { showScreen('menu'); return; }
  leaveRoom();
});

// ================= Стрельба =================
function setAds(on) {
  if (S.melee) on = false;
  S.ads = on;
  view && view.setAds(on);
  hud.setAimActive(on);
}

function startReload() {
  const w = weapon();
  if (S.melee || S.reloadUntil || S.ammo[S.weaponIdx] >= w.mag || !S.me.alive || (view && (view.swap || view.action))) return;
  S.reloadUntil = performance.now() + w.reload * 1000;
  setAds(false);
  view && view.startReload(w.reload);
  sfx.reload(w.reload);
  hud.message('Перезарядка', { ms: w.reload * 1000 });
}

function swapWeapon() {
  if (S.melee || !S.me.alive || (view && view.action)) return;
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
  if (S.melee) { knife(); return; } // у заражённого кнопка огня — удар ножом
  const w = weapon();
  if (!S.me.alive || S.reloadUntil || (view && (view.swap || view.action))) return;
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
  const sx = nx * W, sy = ny * H;
  if (S.mode === 'zombies') zombieShot(w, nx, ny, sx, sy);
  else {
    const tgt = det.targetAt(nx, ny, w.id === 'sniper' ? 0.006 : 0.014);
    if (tgt) applyHit(tgt, { dmg: rollDamage(w, tgt.zone), zone: tgt.zone, weapon: w.name }, sx, sy);
    else hud.puff(sx, sy);
  }

  const left = S.ammo[S.weaponIdx];
  if (left === 0) setTimeout(() => startReload(), w.id === 'sniper' ? 500 : 200);
  else if (left <= Math.ceil(w.mag * 0.2)) hud.message('Мало патронов', { warn: true, ms: 700 });
}

function victimOf(body) {
  const opps = [...S.players.values()].filter((p) => p.uid !== S.uid && p.connected !== false);
  if (!opps.length) return null;
  if (opps.length === 1) return opps[0].uid;
  const alive = opps.filter((p) => p.alive);
  const sig = det.signatureOf(body);
  const withSig = opps.filter((p) => p.sig);
  if (sig && withSig.length) {
    const best = identify(sig, opps.map((p) => ({ uid: p.uid, sig: p.sig })));
    if (best && best.sim >= 0.35) return best.uid;
  }
  return alive.length === 1 ? alive[0].uid : null;
}

// Попадание по человеку под прицелом: hit = {dmg, zone, weapon, melee}
function applyHit(tgt, hit, x, y) {
  const { dmg, zone, melee } = hit;
  const head = zone === 'head';
  const now = performance.now();
  if (S.mode === 'training') {
    if (!melee && now < S.training.smokeUntil) { hud.message('Цель в дыму — не видно', { ms: 900 }); hud.puff(x, y); return; }
    if (!melee) { S.stats.hits++; if (head) S.stats.heads++; }
    S.training.hp -= dmg;
    if (S.training.hp <= 0) {
      S.training.kills++;
      S.training.hp = TRAINING_HP;
      hud.banner('Цель поражена', `${S.training.kills}`, melee ? 'Ножом' : head ? 'В голову' : '');
      hud.hitmarker('kill');
      sfx.kill();
    } else hud.hitmarker(head ? 'head' : '');
    const acc = S.stats.shots ? Math.round((S.stats.hits / S.stats.shots) * 100) : null;
    hud.setScore(S.training.kills, 0, acc == null ? 'целей поражено' : `точность ${acc}%`, 0);
  } else {
    const victim = victimOf(tgt.body);
    if (!victim) {
      hud.message('Не узнал, кто это. Сканируйте одежду в лобби.', { ms: 1400 });
      hud.puff(x, y);
      return;
    }
    const vp = S.players.get(victim);
    if (isMate(victim)) { hud.message(mateText(victim), { ms: 1000 }); if (!melee) hud.puff(x, y); return; }
    if (!vp || !vp.alive) { hud.message(`${vp ? vp.name : 'Игрок'} уже выбыл`, { ms: 900 }); return; }
    if (!melee && now < (vp.smokeUntil || 0)) { hud.message(`${vp.name} в дыму — не видно`, { ms: 900 }); hud.puff(x, y); return; }
    if (!melee) { S.stats.hits++; if (head) S.stats.heads++; }
    S.net && S.net.send({ t: 'hit', target: victim, dmg, zone, weapon: hit.weapon });
    vp.hp = Math.max(0, vp.hp - dmg);
    hud.hitmarker(head ? 'head' : '');
  }
  hud.damageNumber(x, y, dmg, zone, melee ? (S.melee ? 'заражение' : 'нож') : head ? 'в голову' : '');
  if (melee) sfx.knifeHit(); else if (head) sfx.headshot(); else sfx.hit();
  vibrate(melee ? 40 : 18);
}

// ================= Нож и гранаты =================
function distOf(body) {
  return estimateDistance(body.scale, det.frameH, video.videoWidth, video.videoHeight, window.innerWidth, window.innerHeight);
}

function canAct() { return S.inGame && S.me.alive && view && !view.action && !view.swap; }

function knife() {
  if (!canAct()) return;
  const now = performance.now();
  if (now - S.lastKnife < KNIFE.cooldown * 1000) return;
  S.lastKnife = now;
  S.trigger = false;
  S.reloadUntil = 0;
  setAds(false);
  if (view.startAction('knife')) sfx.knifeSwing();
}

// Момент удара (середина взмаха): кто вплотную под прицелом
function knifeStrike() {
  if (!S.me.alive) return;
  const W = window.innerWidth, H = window.innerHeight;
  if (S.mode === 'zombies') { zombieKnife(W, H); return; }
  const tgt = det.targetAt(0.5, 0.5, 0.12, 500);
  if (!tgt) return;
  const d = distOf(tgt.body);
  const reach = S.melee ? INFECTED.reach : KNIFE.range; // заражённый бьёт с рывка
  if (d > reach) { hud.message(`Слишком далеко для ножа (~${d.toFixed(1)} м)`, { ms: 900 }); return; }
  applyHit(tgt, { dmg: S.melee ? INFECTED.dmg : KNIFE.dmg, zone: 'body', weapon: KNIFE.name, melee: true }, W / 2, H / 2);
}

function throwNade(kind) {
  if (S.melee || !canAct() || !NADES[kind]) return;
  const unlimited = S.mode === 'training';
  if (!unlimited && !(S.nades[kind] > 0)) { hud.message(`${NADES[kind].name}: нет в запасе`, { ms: 900 }); sfx.dry(); return; }
  S.trigger = false;
  S.reloadUntil = 0;
  setAds(false);
  if (!view.startAction('throw', kind)) return;
  if (!unlimited) { S.nades[kind]--; hud.setNades(S.nades); }
}

// Люди в кадре → положение на полу (вид сверху, игрок в начале координат) и кто это
function scanPeople(h) {
  if (!det.fresh(600) || !video.videoWidth) return [];
  const W = window.innerWidth, H = window.innerHeight;
  const f = viewFocal(video.videoWidth, video.videoHeight, W, H, 1);
  const out = [];
  for (const b of det.bodies.slice(0, 6)) {
    const d = distOf(b);
    if (!Number.isFinite(d)) continue;
    const p = det.toView(b.tag, W, H, 1);
    out.push({ gp: groundPos(h, p.x - W / 2, f, d), d, uid: S.mode === 'online' ? victimOf(b) : 'dummy' });
  }
  return out;
}

// Граната вылетела из руки: точка падения — у ног цели под прицелом или по наклону телефона
function releaseNade(kind, camPos) {
  const world = view.world;
  const start = camPos.clone().applyQuaternion(world.camera.quaternion);
  const h = world.heading();
  const tgt = det.targetAt(0.5, 0.5, 0.03, 500);
  let tgtDist = tgt ? distOf(tgt.body) : null;
  if (S.mode === 'zombies' && S.zb) {
    // к ногам ближайшего зомби в той стороне, куда смотрит игрок
    const zt = S.zb.game.meleeTarget(h, Infinity, 14);
    if (zt) tgtDist = zt.dist;
  }
  const dist = throwDistance(h.pitch, tgtDist, EYE);
  const land = new THREE.Vector3(h.x * dist, -EYE + 0.03, h.z * dist);
  const v = launchVelocity(start, land, flightTime(dist));
  const id = `${S.uid.slice(0, 6)}${Date.now().toString(36).slice(-4)}${++S.nadeSeq}`;
  const n = NADES[kind];
  world.throwNade(kind, start, new THREE.Vector3(v.x, v.y, v.z), n.fuse, id, n.life || 14);
  sfx.throwNade();
  const cands = scanPeople(h);
  S.myNades.set(id, { kind, land, cands, at: performance.now() });
  if (S.mode === 'online' && S.net) {
    const warn = [...new Set(cands.filter((c) => c.uid && hyp(c.gp, land) < n.zero + 0.5).map((c) => c.uid))];
    S.net.send({ t: 'nade', id, kind, warn });
  }
}

function blindMe(k, dur = flashDuration(k)) {
  hud.flash(k, dur, video);
  sfx.deafen(k, dur);
  buzz([120, 40, 200]);
}

// Кого задело: свежий кадр, если место взрыва в кадре, иначе — кто был виден при броске
function affected(kind, n, pos, minK) {
  const W = window.innerWidth, H = window.innerHeight;
  const scr = view.world.project(pos, W, H);
  const people = scr.visible && det.fresh(500) ? scanPeople(view.world.heading()) : n.cands;
  const best = new Map();
  for (const p of people) {
    if (!p.uid) continue;
    const k = nadeStrength(kind, hyp(p.gp, pos));
    if (k >= minK && k > (best.get(p.uid) || 0)) best.set(p.uid, k);
  }
  return { list: [...best].map(([uid, k]) => ({ uid, k })), onScreen: scr.visible };
}

function onNadeDet(e) {
  const n = S.myNades.get(e.id);
  if (!n) return;
  const pos = e.pos;
  const own = Math.hypot(pos.x, pos.z);
  if (e.kind === 'flash') {
    S.myNades.delete(e.id);
    const { list, onScreen } = affected('flash', n, pos, 0.05);
    sfx.flashbang(1 - own / 14);
    const kSelf = S.me.alive ? selfFlash(own, onScreen) : 0;
    if (kSelf > 0.05) blindMe(kSelf);
    if (S.mode === 'zombies') {
      const stunned = S.zb ? S.zb.game.flash({ x: pos.x, z: pos.z }, (d) => nadeStrength('flash', d), flashDuration) : 0;
      if (stunned) { hud.hitmarker(''); hud.message(`Оглушено зомби: ${stunned}`, { ms: 1500 }); }
      else hud.message('Вспышка никого не задела', { ms: 1200 });
    } else if (S.mode === 'training') {
      const k = list.length ? list[0].k : 0;
      if (k > 0) { hud.hitmarker(''); hud.message(`Манекен ослеплён на ${flashDuration(k).toFixed(1)} с`, { ms: 1600 }); }
      else hud.message('Вспышка никого не задела', { ms: 1200 });
    } else if (S.net) {
      const targets = list.filter((x) => x.uid !== S.uid);
      if (targets.length) S.net.send({ t: 'fx', id: e.id, kind: 'flash', targets });
      else hud.message('Вспышка никого не задела', { ms: 1200 });
    }
  } else {
    sfx.smokePop();
    n.detAt = performance.now();
    n.pos = pos.clone();
    n.self = own <= SMOKE_SELF_R;
    n.lastSent = 0;
    n.last = affected('smoke', n, pos, 0.5).list;
    smokeSend(e.id, n);
  }
}

// Дым: подтверждаем раз в секунду, кто внутри облака (кто вышел — через пару секунд видит снова)
function smokeSend(id, n) {
  const now = performance.now();
  n.lastSent = now;
  const until = now + 2600;
  if (n.self) S.smokeUntil = Math.max(S.smokeUntil, until);
  if (S.mode === 'training') {
    if (n.last.length) S.training.smokeUntil = until;
    return;
  }
  const targets = n.last.filter((x) => x.uid !== S.uid);
  if (n.self) targets.push({ uid: S.uid, k: 1 });
  if (targets.length && S.net) S.net.send({ t: 'fx', id, kind: 'smoke', targets });
}

function updateSmokes(now) {
  const W = window.innerWidth, H = window.innerHeight;
  for (const [id, n] of S.myNades) {
    if (now - n.at > 30000) { S.myNades.delete(id); continue; }
    if (n.kind !== 'smoke' || !n.detAt) continue;
    if (now - n.detAt > (NADES.smoke.life - 1.5) * 1000) { S.myNades.delete(id); continue; }
    if (now - n.lastSent < 1000) continue;
    // облако в кадре — пересчитываем, кто внутри; нет — считаем, что там те же
    if (view.world.project(n.pos, W, H).visible && det.fresh(500)) n.last = affected('smoke', n, n.pos, 0.5).list;
    smokeSend(id, n);
  }
}

function onFxMsg(msg) {
  const now = performance.now();
  const p = S.players.get(msg.target);
  if (msg.kind === 'smoke') {
    if (p) p.smokeUntil = now + (msg.ms || 2600);
    if (msg.target === S.uid) S.smokeUntil = Math.max(S.smokeUntil, now + (msg.ms || 2600));
    return;
  }
  if (msg.kind !== 'flash') return;
  if (msg.target === S.uid && S.me.alive) {
    blindMe(msg.k, (msg.ms || 2000) / 1000);
    hud.message(`Вспышка от игрока ${nameOf(msg.from)}`, { warn: true, ms: 1600 });
  } else if (msg.from === S.uid) {
    hud.hitmarker('');
    hud.message(`Вспышка задела: ${nameOf(msg.target)}`, { ms: 1300 });
  }
}

function onNadeWarn(msg) {
  if (!S.inGame || !S.me.alive) return;
  hud.nadeWarn(`${msg.kind === 'flash' ? 'Флешка' : 'Дым'} от ${nameOf(msg.from)}`);
  sfx.nadeWarn();
  buzz([40, 60, 40]);
}

function handleViewEvents() {
  if (!view) return;
  for (const e of view.drainEvents()) {
    if (e.type === 'strike') knifeStrike();
    else if (e.type === 'pin') sfx.pin();
    else if (e.type === 'release') releaseNade(e.kind, e.pos);
  }
  const we = view.world.events;
  if (we.length) {
    view.world.events = [];
    for (const e of we) {
      if (e.type === 'land') sfx.bounce(1);
      else if (e.type === 'bounce') sfx.bounce(0.6);
      else if (e.type === 'det') onNadeDet(e);
    }
  }
}

// ================= Метки над людьми =================
function updateTags(W, H, now) {
  const bodies = det.bodies.slice(0, 4);
  if (!bodies.length) { hud.tags([]); return; }
  let ids = [];
  if (S.mode === 'training') {
    const smoked = now < S.training.smokeUntil;
    ids = bodies.map(() => ({ name: 'Манекен', status: smoked ? 'в дыму' : '', hp: S.training.hp, max: TRAINING_HP, smoked }));
  } else {
    const opps = [...S.players.values()].filter((p) => p.uid !== S.uid && p.connected !== false);
    const mode = gameMode();
    const info = (p) => {
      const smoked = now < (p.smokeUntil || 0);
      const mate = isMate(p.uid);
      const zombie = mode === 'infection' && p.team === 'z';
      const role = mode === 'infection' ? (zombie ? 'заражённый' : mate ? 'выживший' : '') : mate ? 'свой' : '';
      const shooter = now - (S.hitFrom.get(p.uid) || -1e9) < 1300;
      return { uid: p.uid, name: p.name, status: !p.alive ? 'выбыл' : smoked ? 'в дыму' : role, hp: p.hp, max: p.max || S.settings.maxHp, dead: !p.alive, smoked, mate, zombie, shooter };
    };
    if (opps.length === 1) {
      ids = bodies.map(() => info(opps[0]));
    } else if (opps.length > 1) {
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
        return p ? info(p) : { name: '?', hp: 0, max: 0, unknown: true };
      });
    }
  }
  // своё облако дыма закрывает людей за ним и в нём
  const clouds = view ? view.world.smokeCircles(W, H) : [];
  const out = [];
  const head = view ? view.world.heading() : null;
  const f = viewFocal(video.videoWidth, video.videoHeight, W, H, S.zoom);
  bodies.forEach((b, i) => {
    const p = det.toView(b.tag, W, H, S.zoom);
    // запоминаем, в какой стороне комнаты этот игрок (для дуги «откуда стреляют»)
    const who = ids[i] && ids[i].uid;
    if (who && head && video.videoWidth) {
      const g = groundPos(head, p.x - W / 2, f, 1);
      S.seen.set(who, { x: g.x, z: g.z, t: now });
    }
    const chest = p.y + (b.scale * H * S.zoom) / det.frameH;
    if (clouds.some((c) => Math.hypot(p.x - c.x, chest - c.y) < c.r)) return;
    const d = ids[i];
    if (!d) return; // некого подписать (соперников нет на связи)
    out.push({ x: Math.min(W - 60, Math.max(60, p.x)), y: Math.max(132, p.y), name: d.name, status: d.status, hp: d.hp, max: d.max, unknown: d.unknown || d.dead, dead: d.dead, smoked: d.smoked, mate: d.mate, zombie: d.zombie, shooter: d.shooter });
  });
  hud.tags(out);
}

// Дуги «откуда стреляют»: направление на стрелка, где его последний раз видели в кадре,
// относительно того, куда телефон смотрит сейчас (поворачивается вместе с телефоном)
function updateDamageDirs(now) {
  if (!S.hitFrom.size) { if (hud.dirEls.size) hud.damageDirs([]); return; }
  const h = view ? view.world.heading() : null;
  const out = [];
  for (const [uid, t] of S.hitFrom) {
    const age = now - t;
    if (age > DIR_MS) { S.hitFrom.delete(uid); continue; }
    const s = S.seen.get(uid);
    if (!h || !s || t - s.t > SEEN_MS) continue;
    out.push({ id: uid, angle: Math.atan2(h.x * s.z - h.z * s.x, h.x * s.x + h.z * s.z), a: age < 250 ? 1 : 1 - (age - 250) / (DIR_MS - 250) });
  }
  hud.damageDirs(out);
}

function inSmokeCircle(x, y, W, H) {
  return view ? view.world.smokeCircles(W, H).some((c) => Math.hypot(x - c.x, y - c.y) < c.r) : false;
}

// ================= Одиночный режим «Против зомби» =================
const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
const points = (n) => `${fmt(n)} ${plural(n, 'очко', 'очка', 'очков')}`;
function loadBest() {
  try {
    const b = JSON.parse(localStorage.getItem('da_zbest') || 'null');
    return b && Number.isFinite(b.score) && Number.isFinite(b.wave) ? b : null;
  } catch { return null; }
}
function renderBest() {
  const b = loadBest();
  $('zbest').hidden = !b;
  if (b) $('zbest').textContent = `Рекорд: волна ${b.wave}, ${points(b.score)}`;
}

// Камера и 3D-сцена. Распознавание людей здесь не нужно: зомби нарисованные, 20 МБ модели не грузим
async function prepareSolo() {
  loadViewModels().catch(() => {});   // качаются, пока человек разрешает камеру
  try {
    await cam.open('environment');
  } catch (e) {
    toast(cameraErrorText(e.code), true, 7000);
    return false;
  }
  video.classList.add('on');
  try { await ensureView(); } catch (e) {
    console.error(e);
    toast('Не удалось запустить 3D. Проверьте интернет и обновите страницу.', true, 7000);
    return false;
  }
  return true;
}

async function launchZombies() {
  loading('Включаю камеру…');
  const models = Promise.all([loadZombies(), loadSprites()]).then((r) => r[0], (e) => { console.error(e); return null; });
  const ok = await prepareSolo();
  if (ok) loading('Загружаю зомби…');
  const src = ok && await models;
  loading(false);
  if (ok && !src) toast('Не удалось загрузить модели зомби. Проверьте интернет и попробуйте ещё раз.', true, 6000);
  if (src) startZombies(src);
}

function startZombies(src) {
  stopZombies();
  S.mode = 'zombies';
  S.players.clear();
  const game = new ZombieGame();
  S.zb = {
    game, zview: new ZombieView(view.world, -EYE, src), hitDirs: new Map(), warned: new Set(),
    paused: false, overAt: 0, groanAt: 0, startedAt: performance.now(), gyroNote: false, best: loadBest(), scoreKey: '',
  };
  S.zb.zview.prewarm(view.renderer, view.world.camera);
  view.world.keepAlive = true;
  S.me = { hp: game.hp, max: game.max, alive: true, protectedUntil: 0, respawnAt: 0, team: null };
  resetLoadout();
  hud.reset();
  hud.setSolo(true);
  hud.setHp(S.me.hp, S.me.max);
  hud.setTimerText('Волна 1');
  S.inGame = true;
  $('pause').hidden = true;
  showScreen('game');
  requestWakeLock();
  hud.banner('Против зомби', 'Приготовьтесь', 'Зомби идут к вам. Поворачивайтесь вместе с телефоном');
}

function stopZombies() {
  if (!S.zb) return;
  S.zb.zview.clear();
  if (view) view.world.keepAlive = false;
  hud.setSolo(false);
  hud.damageDirs([]);
  S.zb = null;
}

// Направление взгляда через точку экрана (0..1) в мировых координатах
const aimV = new THREE.Vector3();
function aimDir(nx, ny) {
  aimV.set(nx * 2 - 1, 1 - ny * 2, 0.5).unproject(view.world.camera).normalize();
  return { x: aimV.x, y: aimV.y, z: aimV.z };
}

const zPitch = (z) => (z.type === 'brute' ? 0.7 : z.type === 'runner' ? 1.35 : 1);
const zPan = (h, z) => Math.sin(bearing(h, z.x, z.z));

function zombieShot(w, nx, ny, sx, sy) {
  if (!S.zb) return;
  const hit = S.zb.game.rayHit(EYE_O, aimDir(nx, ny), ZPAD[w.id] || 0.01);
  if (!hit) { hud.puff(sx, sy); return; }
  zombieHit(hit.z, rollDamage(w, hit.zone), hit.zone, 'gun', hit.point, sx, sy);
}

function zombieKnife(W, H) {
  if (!S.zb) return;
  const z = S.zb.game.meleeTarget(view.world.heading(), KNIFE.range);
  if (!z) return;
  zombieHit(z, KNIFE.dmg, 'body', 'knife', { x: z.x * 0.88, y: ZTYPES[z.type].h * 0.7, z: z.z * 0.88 }, W / 2, H / 2);
}

function zombieHit(z, dmg, zone, how, point, sx, sy) {
  const zb = S.zb;
  const head = zone === 'head';
  const res = zb.game.damage(z, dmg, zone, how);
  if (!res.dmg) return;
  if (how === 'gun') { S.stats.hits++; if (head) S.stats.heads++; }
  if (point) zb.zview.splat(point.x, point.y - EYE, point.z, head, z.id);
  hud.hitmarker(res.killed ? 'kill' : head ? 'head' : '');
  hud.damageNumber(sx, sy, res.dmg, zone, how === 'knife' ? 'нож' : head ? 'в голову' : '');
  if (how === 'knife') sfx.knifeHit(); else if (head) sfx.headshot(); else sfx.hit();
  vibrate(how === 'knife' ? 40 : 18);
}

function onZombieEvent(e, h, now) {
  const zb = S.zb, game = zb.game;
  if (e.type === 'wave') {
    hud.setTimerText(`Волна ${e.n}`);
    const n = e.plan.total;
    const sub = e.n === 1 ? 'Первые идут спереди, дальше пойдут со всех сторон'
      : e.n === 3 ? 'Появились бегуны: быстрые, но слабые'
        : e.n === 5 ? 'Идёт громила: стреляйте в голову'
          : e.n === 2 ? `${n} зомби, теперь и с боков`
            : `${n} зомби со всех сторон`;
    hud.banner('Против зомби', `Волна ${e.n}`, sub);
    sfx.waveStart();
    buzz(30);
  } else if (e.type === 'spawn') {
    sfx.rise(zPan(h, e.z));
  } else if (e.type === 'windup') {
    sfx.snarl(zPan(h, e.z), zPitch(e.z));
  } else if (e.type === 'attack') {
    S.me.hp = game.hp;
    hud.setHp(S.me.hp, S.me.max);
    const k = Math.min(1, e.dmg / 45);
    hud.hurt(k);
    view.flinch(k);
    sfx.hurt();
    buzz(e.dmg >= 40 ? [50, 30, 50] : 35);
    zb.hitDirs.set(e.z.id, { x: e.z.x, z: e.z.z, t: now });
  } else if (e.type === 'death') {
    sfx.zombieDown(zPan(h, e.z), zPitch(e.z));
    if (e.z.type === 'brute') hud.banner('Громила повержен', `+${fmt(e.score)}`, e.head ? 'В голову' : '');
  } else if (e.type === 'clear') {
    S.me.hp = game.hp;
    hud.setHp(S.me.hp, S.me.max);
    S.nades = freshNades();
    hud.setNades(S.nades);
    hud.banner(`Волна ${e.n} пройдена`, `+${fmt(e.bonus)}`, e.heal > 0 ? `Здоровье +${e.heal}, гранаты пополнены` : 'Гранаты пополнены');
    sfx.waveClear();
    buzz([30, 40, 30]);
  } else if (e.type === 'over') {
    S.me.alive = false;
    S.me.hp = 0;
    S.trigger = false;
    setAds(false);
    hud.setHp(0, S.me.max);
    hud.message('');
    video.classList.add('dead');
    view.hidden = true;
    sfx.death();
    buzz([140, 60, 140, 60, 140]);
    hud.banner('Против зомби', 'Вы погибли', `Волна ${e.wave}`);
    zb.overAt = now + 2600;
  }
}

// Хрипы с той стороны, где зомби, и предупреждение о тех, кто подошёл вне кадра
function zombieAmbient(now, h, fovHalf) {
  const zb = S.zb;
  const live = zb.game.active.filter((z) => z.state !== 'rise');
  for (const z of live) {
    if (z.dist > 3.2 || zb.warned.has(z.id)) continue;
    const a = bearing(h, z.x, z.z);
    if (Math.abs(a) < fovHalf + 0.15) continue;
    zb.warned.add(z.id);
    if (!S.me.alive) continue;
    hud.message(Math.abs(a) > 2.2 ? 'Зомби сзади' : a > 0 ? 'Зомби справа' : 'Зомби слева', { warn: true, ms: 1100 });
    sfx.groan(Math.sin(a), 1, zPitch(z));
    buzz(20);
  }
  if (now < zb.groanAt || !live.length) return;
  zb.groanAt = now + 1500 + Math.random() * 2600;
  // чаще слышно ближних
  const near = live.slice().sort((a, b) => a.dist - b.dist).slice(0, 3);
  const z = near[Math.floor(Math.random() * near.length)];
  sfx.groan(zPan(h, z), 1 - z.dist / 13, zPitch(z));
}

function zombieTick(now, dt, W, H, blind) {
  const zb = S.zb, game = zb.game;
  const h = view.world.heading();
  const cam3 = view.world.camera;
  const fovHalf = Math.atan(Math.tan((cam3.fov * Math.PI) / 360) * cam3.aspect);
  if (!zb.paused) {
    const clouds = view.world.clouds.filter((c) => (c.coverage || 0) > 0.25).map((c) => ({ x: c.center.x, z: c.center.z, r: c.R }));
    game.update(dt, h, { gyro: motion.hasOrientation, clouds });
    for (const e of game.drain()) onZombieEvent(e, h, now);
    zb.zview.sync(game, dt);
    zombieAmbient(now, h, fovHalf);
    if (!zb.gyroNote && now - zb.startedAt > 3200) {
      zb.gyroNote = true;
      if (!motion.hasOrientation) hud.message('Датчики движения недоступны: зомби идут только спереди', { warn: true, ms: 3600 });
    }
  }

  S.onTarget = !blind && S.me.alive && !!game.rayHit(EYE_O, aimDir(0.5, 0.5), 0.006);

  // полоски здоровья: над громилами всегда, над остальными — пока по ним стреляют
  const tags = [];
  if (!blind) {
    for (const z of game.zombies) {
      if (z.state === 'dead' || z.state === 'rise' || (z.type !== 'brute' && z.hitT > 1.2)) continue;
      const p = view.world.project(zb.zview.headPoint(z), W, H);
      if (!p.visible) continue;
      tags.push({ x: Math.min(W - 60, Math.max(60, p.x)), y: Math.max(132, p.y), name: ZTYPES[z.type].name, status: z.state === 'stun' ? 'оглушён' : '', hp: z.hp, max: z.max, zombie: true, d: z.dist });
    }
    tags.sort((a, b) => a.d - b.d);
  }
  hud.tags(tags.slice(0, 4));

  hud.radar(game.active.map((z) => ({ a: bearing(h, z.x, z.z), d: z.dist, type: z.type, state: z.state, near: z.dist < 2.2 })), fovHalf);

  // откуда ударили
  const dirs = [];
  for (const [id, s] of zb.hitDirs) {
    const age = now - s.t;
    if (age > DIR_MS) { zb.hitDirs.delete(id); continue; }
    dirs.push({ id: `z${id}`, angle: bearing(h, s.x, s.z), a: age < 250 ? 1 : 1 - (age - 250) / (DIR_MS - 250) });
  }
  if (dirs.length || hud.dirEls.size) hud.damageDirs(dirs);

  const sub = game.phase === 'over' ? `убито зомби: ${game.kills}`
    : game.phase === 'break' ? `${game.wave ? 'следующая волна' : 'первая волна'} через ${Math.max(1, Math.ceil(game.breakLeft))} с`
      : `осталось зомби: ${game.left}`;
  const key = `${game.score}|${sub}`;
  if (key !== zb.scoreKey) { zb.scoreKey = key; hud.setScore(fmt(game.score), 0, sub, 0); }

  if (zb.overAt && now >= zb.overAt) showZombieResults();
}

function showZombieResults() {
  const zb = S.zb, g = zb.game;
  const run = { wave: g.wave, kills: g.kills, score: g.score };
  const prev = zb.best;
  const record = g.score > 0 && betterRun(run, prev);
  if (record) { try { localStorage.setItem('da_zbest', JSON.stringify(run)); } catch {} }
  const acc = S.stats.shots ? Math.round((S.stats.hits / S.stats.shots) * 100) : 0;
  const rows = [
    ['Очки', fmt(g.score)],
    ['Пройдено волн', Math.max(0, g.wave - 1)],
    ...Object.keys(ZTYPES).filter((t) => g.byType[t] || t === 'walker').map((t) => [ZTYPES[t].many, g.byType[t]]),
    ['Убито ножом', g.knifeKills],
    ['Получено урона', g.taken],
  ];
  S.inGame = false;
  S.trigger = false;
  clearWorld();
  S.mode = null;
  S.lastResult = { solo: true, ...run, record };
  document.querySelector('.result-wrap').classList.add('solo');
  const title = $('res-title');
  title.textContent = `Волна ${g.wave}`;
  title.classList.toggle('win', record);
  $('res-sub').textContent = `Вы погибли на волне ${g.wave}. ` + (record
    ? (prev ? `Новый рекорд: ${points(g.score)}. Прошлый был ${fmt(prev.score)}.` : `Первый рекорд записан: ${points(g.score)}.`)
    : prev ? `Набрано ${points(g.score)}, до рекорда не хватило ${fmt(prev.score - g.score + 1)}.` : 'Очков пока нет: убейте хотя бы одного зомби.');
  const cell = (v, label) => `<div><b>${v}</b><span>${label}</span></div>`;
  $('res-stats').innerHTML = cell(g.kills, 'Убито зомби') + cell(`${acc}%`, 'Точность') + cell(g.heads, 'В голову');
  $('res-list').innerHTML = rows.map(([k, v]) => `<li class="res-row"><span>${k}</span><span>${v}</span></li>`).join('');
  $('btn-again').textContent = 'Ещё раз';
  showScreen('result');
  if (record) sfx.kill();
}

// ================= Игровой цикл =================
let last = performance.now();
let lastW = 0, lastH = 0, lastScale = '', skipped = 0;

function gameTick(now, dt, draw = true) {
  const W = window.innerWidth, H = window.innerHeight;
  if (view && (W !== lastW || H !== lastH)) { view.resize(W, H, governor.scale); hud.resized(); lastW = W; lastH = H; skipped = -1; }
  const w = weapon();
  const ads = view ? view.ads : 0;
  const zoom = 1 + (w.adsZoom - 1) * ads;
  S.zoom = zoom;
  const scale = zoom > 1.001 ? `scale(${zoom.toFixed(3)})` : '';
  if (scale !== lastScale) { lastScale = scale; video.style.transform = scale; }

  // датчики: покачивание оружия и привязка гранат/дыма к комнате
  motion.update(dt);
  if (view) view.setWorldView(motion.hasOrientation ? motion.quat : IDQ, viewFovY(video.videoWidth, video.videoHeight, W, H, zoom), W / H);

  const meSmoked = now < S.smokeUntil;
  hud.fog(meSmoked && S.me.alive);
  hud.update(dt, now);
  const blind = hud.blindness(now) > 0.45 || hud.fogK > 0.55;

  if (S.mode === 'zombies') {
    if (S.zb && view) zombieTick(now, dt, W, H, blind);
  } else if (det.step(video, W, H, zoom, now)) {
    if (blind) hud.tags([]); else updateTags(W, H, now);
    S.onTarget = !blind && !!det.targetAtCenter(0.006) && !inSmokeCircle(W / 2, H / 2, W, H);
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
  hud.setReload(S.reloadUntil ? 1 - (S.reloadUntil - now) / (w.reload * 1000) : null);

  if (S.mode === 'online') {
    updateDamageDirs(now);
    hud.setTimer(S.endsAt - now);
    if (!S.me.alive) hud.deathCountdown((S.me.respawnAt - now) / 1000);
    hud.protect(S.me.alive && now < S.me.protectedUntil);
  } else if (S.mode === 'training') {
    const s = Math.floor((now - S.training.startedAt) / 1000);
    hud.setTimerText(`${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
  }

  if (DEBUG) hud.debug(`${det.delegate} · ${Math.round(det.cost)}мс · ${Math.round(1000 / det.interval)}Гц · людей: ${det.bodies.length} · видео ${video.videoWidth}×${video.videoHeight} · 3D ${Math.round(governor.scale * 100)}%`);

  if (view) {
    view.update(dt);
    handleViewEvents();
    updateSmokes(now);
    view.setRoomLight(roomLight.update(video, now, dt));
    // на паузе картинка стоит: рисуем изредка, телефон меньше греется
    if (draw && (!S.zb || !S.zb.paused || ++skipped % 10 === 0)) view.render();
  }
}

let manual = false; // пошаговый режим для автотестов
function frame() {
  requestAnimationFrame(frame);
  if (manual) return;
  const now = performance.now();
  const ms = now - last;
  const dt = Math.min(0.1, ms / 1000);
  last = now;
  try {
    if (S.screen === 'game') {
      if (view && governor.tick(ms)) { view.resize(lastW, lastH, governor.scale); skipped = -1; }   // холст очищен: рисуем сразу
      gameTick(now, dt);
    }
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
bindHold($('btn-knife'), () => { sfx.unlock(); knife(); });
bindHold($('btn-flash'), () => { sfx.unlock(); throwNade('flash'); });
bindHold($('btn-smoke'), () => { sfx.unlock(); throwNade('smoke'); });
// разрешение на датчики, если его ещё не дали: любое касание в игре или лобби (touchend — это «жест» для iOS)
document.addEventListener('touchend', () => { if (motion.permission === 'unknown' && (S.screen === 'game' || S.screen === 'lobby')) askMotion(); }, { passive: true });

$('btn-pause').addEventListener('click', () => {
  S.trigger = false;
  const board = $('pause-board');
  if (S.mode === 'online') {
    const mode = gameMode();
    const dot = (p) => mode === 'teams' ? `<i class="tdot ${p.team === S.me.team ? 'mate' : 'foe'}"></i>` : mode === 'infection' ? `<i class="tdot ${p.team === 'z' ? 'z' : 'h'}"></i>` : '';
    board.innerHTML = `<div class="pb-row pb-head"><span>${esc(modeLine(S.settings))}</span><span>Убийства</span><span>Смерти</span></div>` +
      ranking().map((p) => `<div class="pb-row${p.uid === S.uid ? ' me' : ''}"><span>${dot(p)}${esc(p.name)}${p.uid === S.uid ? ' (вы)' : ''}</span><span>${p.kills}</span><span>${p.deaths}</span></div>`).join('');
    $('btn-quit').textContent = S.isHost ? 'Выйти (комната закроется для всех)' : 'Выйти из матча';
  } else if (S.mode === 'zombies' && S.zb) {
    const g = S.zb.game;
    S.zb.paused = true;   // одиночная игра на паузе действительно стоит
    board.innerHTML = `<div class="pb-row"><span>Волна</span><span></span><span>${g.wave || 1}</span></div><div class="pb-row"><span>Убито зомби</span><span></span><span>${g.kills}</span></div><div class="pb-row"><span>Очки</span><span></span><span>${fmt(g.score)}</span></div>`;
    $('btn-quit').textContent = 'Выйти в меню';
  } else {
    board.innerHTML = `<div class="pb-row"><span>Целей поражено</span><span></span><span>${S.training.kills}</span></div><div class="pb-row"><span>Попадания из выстрелов</span><span></span><span>${S.stats.hits}/${S.stats.shots}</span></div>`;
    $('btn-quit').textContent = 'Выйти из тренировки';
  }
  $('pause').hidden = false;
});
$('btn-resume').addEventListener('click', () => { $('pause').hidden = true; if (S.zb) S.zb.paused = false; });
$('btn-quit').addEventListener('click', () => {
  $('pause').hidden = true;
  clearWorld();
  if (S.mode === 'training' || S.mode === 'zombies') { S.inGame = false; S.mode = null; showScreen('menu'); return; }
  leaveRoom();
});

// клавиатура (для проверки на компьютере)
window.addEventListener('keydown', (e) => {
  if (S.screen !== 'game' || e.repeat) return;
  if (e.code === 'Space') { e.preventDefault(); sfx.unlock(); S.trigger = true; S.firedThisPress = false; tryFire(performance.now()); }
  else if (e.code === 'KeyR') startReload();
  else if (e.code === 'KeyQ' || e.code === 'Tab') { e.preventDefault(); swapWeapon(); }
  else if (e.code === 'KeyE' || e.code === 'ShiftLeft') setAds(!S.ads);
  else if (e.code === 'KeyV') knife();
  else if (e.code === 'KeyG') throwNade('flash');
  else if (e.code === 'KeyH') throwNade('smoke');
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') S.trigger = false; });

window.addEventListener('resize', checkOrientation);
window.addEventListener('orientationchange', () => setTimeout(checkOrientation, 200));
document.addEventListener('gesturestart', (e) => e.preventDefault());

window.addEventListener('beforeunload', () => { try { S.net && S.net.close(); } catch {} });

// отладочный доступ (используется в автотестах)
window.__da = {
  S, det, hud, get view() { return view; }, cam, motion, tryFire, swapWeapon, setAds, startReload, prepare, knife, throwNade, onNetMessage, launchZombies, aimDir,
  // автотесты: остановить цикл и прокрутить игру на sec секунд фиксированными шагами
  step(sec, dt = 1 / 30) { manual = true; for (let i = 0, n = Math.round(sec / dt); i < n; i++) gameTick(performance.now(), dt, i === n - 1); },
  resume() { manual = false; last = performance.now(); },
};

// ================= iPhone: панели Safari =================
// Страница не может скрыть их сама; на весь экран игра открывается только с экрана «Домой».
const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
if (isIOS && !standalone) {
  $('btn-install').hidden = false;
  // в первый раз показываем инструкцию сразу
  if (localStorage.getItem('da_hint') !== 'seen') { $('install-sheet').hidden = false; localStorage.setItem('da_hint', 'seen'); }
}
$('btn-install').addEventListener('click', () => { $('install-sheet').hidden = false; });
$('btn-install-close').addEventListener('click', () => { $('install-sheet').hidden = true; });

// ================= Загрузка впрок =================
// Пока открыто меню, спокойно качаем модели и сохраняем файлы для следующих запусков
const net0 = navigator.connection || {};
if (!net0.saveData && !/2g/.test(net0.effectiveType || '')) {
  setTimeout(async () => {
    try { await loadViewModels(); await loadSprites(); await loadZombies(); } catch { /* загрузится при входе в игру */ }
  }, 1200);
}
if ('serviceWorker' in navigator && !params.has('nosw')) navigator.serviceWorker.register('sw.js').catch(() => {});

if (roomParam) setTimeout(() => $('in-name').value ? $('btn-join').focus() : $('in-name').focus(), 50);
renderBest();
