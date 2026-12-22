// Запуск: node --test ar/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { Governor, roomLight } from '../js/quality.js';
import { looksRight } from '../js/landmarker.js';
import { Detector } from '../js/detector.js';
import { buildBody, hitZone, pickTarget, torsoSamplePoly } from '../js/body.js';
import { computeSignature, similarity, identify } from '../js/signature.js';
import { HostLogic, INFECTED } from '../js/hostlogic.js';
import { ZombieGame, ZTYPES, ZRULES, wavePlan, waveQueue, hitZones, bearing, betterRun } from '../js/zombies.js';
import {
  KNIFE, NADES, estimateDistance, viewFovY, nadeStrength, flashDuration, groundPos, throwDistance,
  launchVelocity, flightTime, selfFlash, knifeReach,
} from '../js/tactical.js';

const W = 480, H = 270;

// Стоящий человек в центре кадра (нормализованные координаты, как у MediaPipe)
function person({ cx = 0.5, s = 1, hips = true, vis = 0.95 } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const set = (i, x, y, v = vis) => { lm[i] = { x: cx + x * s, y: 0.5 + y * s, visibility: v }; };
  set(0, 0, -0.3); set(2, -0.012, -0.315); set(5, 0.012, -0.315); set(7, -0.03, -0.3); set(8, 0.03, -0.3);
  set(11, -0.06, -0.18); set(12, 0.06, -0.18);
  set(13, -0.09, -0.02); set(14, 0.09, -0.02); set(15, -0.1, 0.12); set(16, 0.1, 0.12);
  set(23, -0.04, 0.12, hips ? vis : 0.05); set(24, 0.04, 0.12, hips ? vis : 0.05);
  set(25, -0.045, 0.3, hips ? vis : 0.05); set(26, 0.045, 0.3, hips ? vis : 0.05);
  set(27, -0.05, 0.45, hips ? vis : 0.05); set(28, 0.05, 0.45, hips ? vis : 0.05);
  return lm;
}

test('голова, торс, рука, промах', () => {
  const b = buildBody(person(), W, H);
  assert.ok(b);
  assert.equal(hitZone(b, 0.5 * W, 0.2 * H), 'head');
  assert.equal(hitZone(b, 0.5 * W, 0.47 * H), 'body');
  assert.equal(hitZone(b, 0.405 * W, 0.55 * H), 'limb');   // предплечье
  assert.equal(hitZone(b, 0.5 * W, 0.84 * H), null);       // между ног
  assert.equal(hitZone(b, 0.2 * W, 0.5 * H), null);
});

test('таз не виден — торс достраивается вниз', () => {
  const b = buildBody(person({ hips: false }), W, H);
  assert.ok(b.torso);
  assert.equal(hitZone(b, 0.5 * W, 0.5 * H), 'body');
  assert.ok(b.torso[2].y > b.torso[0].y, 'достроенный таз ниже плеч');
});

test('выбирается ближайший (крупный) человек', () => {
  const far = buildBody(person({ s: 0.6 }), W, H);
  const near = buildBody(person({ s: 1.2 }), W, H);
  const t = pickTarget([far, near], 0.5 * W, 0.45 * H);
  assert.equal(t.index, 1);
});

test('слишком маленькая поза отбрасывается', () => {
  assert.equal(buildBody(person({ s: 0.01 }), W, H), null);
});

function shirtImage(rgb, w = 120, h = 90, noise = 10) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let k = 0; k < 3; k++) data[i * 4 + k] = rgb[k] + (Math.random() - 0.5) * noise * 2;
    data[i * 4 + 3] = 255;
  }
  return data;
}
const fullPoly = [{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 110, y: 80 }, { x: 10, y: 80 }];
const sigOf = (rgb) => computeSignature(shirtImage(rgb), 120, 90, fullPoly);

test('цветовая подпись различает одежду и терпит смену яркости', () => {
  const red = sigOf([200, 30, 40]), red2 = sigOf([160, 25, 35]), blue = sigOf([30, 60, 200]);
  const black = sigOf([20, 20, 22]), white = sigOf([235, 235, 235]), grey = sigOf([128, 128, 130]);
  assert.ok(similarity(red, red2) > 0.8, `red~red2 ${similarity(red, red2)}`);
  assert.ok(similarity(red, blue) < 0.2, `red~blue ${similarity(red, blue)}`);
  assert.ok(similarity(black, white) < 0.2, `black~white ${similarity(black, white)}`);
  assert.ok(similarity(grey, white) < 0.6, `grey~white ${similarity(grey, white)}`);
  assert.equal(identify(sigOf([140, 140, 142]), [{ uid: 'w', sig: white }, { uid: 'g', sig: grey }]).uid, 'g');
  assert.equal(identify(sigOf([215, 215, 215]), [{ uid: 'g', sig: grey }, { uid: 'w', sig: white }]).uid, 'w');
  const who = identify(sigOf([190, 35, 45]), [{ uid: 'b', sig: blue }, { uid: 'r', sig: red }, { uid: 'w', sig: white }]);
  assert.equal(who.uid, 'r');
  assert.equal(red.swatches.length >= 1, true);
});

test('полигон замера одежды лежит внутри торса', () => {
  const b = buildBody(person(), W, H);
  const p = torsoSamplePoly(b);
  assert.equal(p.length, 4);
  for (const q of p) assert.equal(hitZone(b, q.x, q.y), 'body');
});

function makeHost() {
  let t = 1_000_000;
  const out = [];
  const host = new HostLogic({
    hostUid: 'A',
    now: () => t,
    send: (uid, msg) => out.push({ to: uid, msg }),
    broadcast: (msg) => out.push({ to: '*', msg }),
  });
  return { host, out, advance: (ms) => { t += ms; }, last: (type) => [...out].reverse().find((o) => o.msg.t === type)?.msg };
}

test('матч: урон, убийство, возрождение, конец по лимиту', () => {
  const { host, advance, last } = makeHost();
  host.join('A', 'Макс');
  host.join('B', 'Артём');
  host.handle('B', { t: 'start' });                 // не хост — игнор
  assert.equal(host.phase, 'lobby');
  host.applySettings({ killLimit: 2 });
  host.handle('A', { t: 'start' });
  assert.equal(host.phase, 'match');

  host.handle('A', { t: 'hit', target: 'B', dmg: 50, zone: 'body' });
  assert.equal(host.players.get('B').hp, 200, 'защита после старта');
  advance(2500);

  host.handle('A', { t: 'hit', target: 'A', dmg: 50 });   // в себя — нельзя
  assert.equal(host.players.get('A').hp, 200);
  host.handle('A', { t: 'hit', target: 'B', dmg: 99999, zone: 'head' });
  assert.equal(host.players.get('B').hp, 0, 'урон обрезан до 400, а HP до 0');
  assert.equal(last('kill').victim, 'B');
  assert.equal(host.players.get('A').kills, 1);

  host.handle('A', { t: 'hit', target: 'B', dmg: 50 });   // по мёртвому — игнор
  assert.equal(host.players.get('A').dmg, 200);

  advance(6100); host.tick();
  assert.equal(last('respawn').uid, 'B');
  assert.equal(host.players.get('B').hp, 200);
  host.handle('A', { t: 'hit', target: 'B', dmg: 300 });  // защита после возрождения
  assert.equal(host.players.get('B').hp, 200);
  advance(2100);
  host.handle('A', { t: 'hit', target: 'B', dmg: 300 });
  assert.equal(host.phase, 'ended');
  const end = last('end');
  assert.equal(end.reason, 'kills');
  assert.equal(end.ranking[0].uid, 'A');
  assert.equal(end.ranking[0].kills, 2);
});

test('матч заканчивается по времени; отключившийся игрок', () => {
  const { host, advance, last } = makeHost();
  host.join('A', 'A'); host.join('B', 'B'); host.join('C', 'C');
  host.applySettings({ durationMin: 1 });
  host.start();
  host.leave('C');
  assert.equal(host.players.get('C').connected, false);
  advance(2500);
  host.handle('A', { t: 'hit', target: 'C', dmg: 50 });
  assert.equal(host.players.get('C').hp, 200, 'по отключённому не засчитывается');
  advance(60_000); host.tick();
  assert.equal(last('end').reason, 'time');
  host.handle('A', { t: 'toLobby' });
  assert.equal(host.phase, 'lobby');
  assert.equal(host.players.has('C'), false);
});

test('переподключение сохраняет статистику, имя очищается', () => {
  const { host } = makeHost();
  host.join('A', 'A'); host.join('B', '<b>Хакер</b>');
  assert.equal(host.players.get('B').name, 'bХакер/b');
  host.start();
  host.players.get('B').kills = 3;
  host.leave('B');
  host.join('B', 'Хакер');
  assert.equal(host.players.get('B').kills, 3);
  assert.equal(host.players.get('B').connected, true);
});


// ---------- нож и гранаты ----------
test('расстояние до человека по масштабу позы', () => {
  // видео 1920×1080, экран 844×390 (кроп по ширине), кадр детекции 480×222
  const vw = 1920, vh = 1080, W = 844, H = 390, fh = 222;
  const near = estimateDistance(110, fh, vw, vh, W, H);
  const far = estimateDistance(22, fh, vw, vh, W, H);
  assert.ok(near > 0.4 && near < 1.6, `вплотную: ${near}`);
  assert.ok(far > 3.5 && far < 8, `далеко: ${far}`);
  assert.ok(Math.abs(far / near - 5) < 0.01, 'обратно пропорционально масштабу');
  assert.equal(estimateDistance(0, fh, vw, vh, W, H), Infinity);
  assert.ok(knifeReach(near) && !knifeReach(far));
  // угол обзора экрана: с зумом уже
  const f1 = viewFovY(vw, vh, W, H, 1), f2 = viewFovY(vw, vh, W, H, 2);
  assert.ok(f1 > 20 && f1 < 40, `fov ${f1}`);
  assert.ok(f2 < f1 * 0.55);
});

test('сила вспышки и дыма по расстоянию', () => {
  assert.equal(nadeStrength('flash', 1), 1);
  assert.equal(nadeStrength('flash', NADES.flash.zero), 0);
  assert.equal(nadeStrength('flash', 20), 0);
  const mid = nadeStrength('flash', 3.4);
  assert.ok(mid > 0.2 && mid < 0.8, `середина ${mid}`);
  assert.ok(nadeStrength('flash', 2) > nadeStrength('flash', 3));
  assert.equal(nadeStrength('smoke', 1), 1);
  assert.equal(nadeStrength('smoke', 3), 0);
  assert.equal(nadeStrength('nope', 1), 0);
  assert.equal(flashDuration(0), 0);
  assert.ok(flashDuration(1) > 4 && flashDuration(1) < 5);
  assert.ok(selfFlash(2, true) > selfFlash(2, false));
  assert.equal(selfFlash(9, true), 0);
});

test('бросок: точка падения, полёт, положение людей на полу', () => {
  assert.ok(Math.abs(throwDistance(0, 4) - 3.68) < 0.01, 'к ногам цели под прицелом');
  assert.equal(throwDistance(0.2, null), 8, 'прицел выше горизонта — далеко');
  assert.ok(Math.abs(throwDistance(-Math.PI / 4, null) - 1.35) < 0.01, 'в пол под 45° — на высоту глаз');
  assert.equal(throwDistance(-1.5, null), 1, 'под ноги — не ближе метра');
  const start = { x: 0.1, y: -0.2, z: -0.4 }, land = { x: 0, y: -1.32, z: -5 };
  const T = flightTime(5);
  const v = launchVelocity(start, land, T);
  const at = (t) => ({ x: start.x + v.x * t, y: start.y + v.y * t - 4.9 * t * t, z: start.z + v.z * t });
  const p = at(T);
  assert.ok(Math.abs(p.x - land.x) < 1e-9 && Math.abs(p.y - land.y) < 1e-9 && Math.abs(p.z - land.z) < 1e-9);
  assert.ok(at(T / 2).y > start.y, 'летит дугой');
  // человек в центре кадра — прямо по направлению взгляда; правее — смещён вправо (по часовой)
  const h = { x: 0, z: -1 };
  const c = groundPos(h, 0, 500, 3);
  assert.ok(Math.abs(c.x) < 1e-9 && Math.abs(c.z + 3) < 1e-9);
  const r = groundPos(h, 500, 500, 3);
  assert.ok(r.x > 2 && r.z < -2, `правее: ${JSON.stringify(r)}`);
});

function matchHost(n = 3) {
  const h = makeHost();
  const ids = ['A', 'B', 'C', 'D'].slice(0, n);
  ids.forEach((u) => h.host.join(u, u));
  h.host.handle('A', { t: 'start' });
  h.advance(5000); // защита после старта прошла
  return h;
}

test('нож: урон 110, два удара выбивают, больше 110 не бывает', () => {
  const { host, last } = matchHost(2);
  host.handle('A', { t: 'hit', target: 'B', dmg: 400, zone: 'head', weapon: KNIFE.name });
  assert.equal(last('hit').dmg, KNIFE.dmg);
  assert.equal(host.players.get('B').hp, 200 - KNIFE.dmg);
  host.handle('A', { t: 'hit', target: 'B', dmg: KNIFE.dmg, zone: 'body', weapon: KNIFE.name });
  assert.equal(last('kill').victim, 'B');
  assert.equal(last('kill').weapon, 'Нож');
});

test('гранаты: запас, предупреждение, вспышка один раз, чужой id не принимается', () => {
  const { host, out, advance, last } = matchHost(3);
  host.handle('A', { t: 'nade', id: 'f1', kind: 'flash', warn: ['B', 'A', 'B'] });
  const warns = out.filter((o) => o.msg.t === 'nadeWarn');
  assert.deepEqual(warns.map((o) => o.to), ['B'], 'предупреждаем один раз и не себя');
  host.handle('A', { t: 'fx', id: 'f1', kind: 'flash', targets: [{ uid: 'B', k: 0.8 }, { uid: 'A', k: 1 }, { uid: 'C', k: 0 }, { uid: 'Z', k: 1 }] });
  let fx = out.filter((o) => o.msg.t === 'fx');
  assert.equal(fx.length, 1);
  assert.equal(fx[0].msg.target, 'B');
  assert.equal(fx[0].msg.ms, Math.round(flashDuration(0.8) * 1000));
  host.handle('A', { t: 'fx', id: 'f1', kind: 'flash', targets: [{ uid: 'B', k: 1 }] });
  assert.equal(out.filter((o) => o.msg.t === 'fx').length, 1, 'повтор той же вспышки не проходит');
  host.handle('B', { t: 'fx', id: 'f1', kind: 'flash', targets: [{ uid: 'C', k: 1 }] });
  host.handle('A', { t: 'fx', id: 'nope', kind: 'flash', targets: [{ uid: 'C', k: 1 }] });
  assert.equal(out.filter((o) => o.msg.t === 'fx').length, 1, 'чужая или несуществующая граната');
  // запас: 2 флешки
  host.handle('A', { t: 'nade', id: 'f2', kind: 'flash' });
  host.handle('A', { t: 'nade', id: 'f3', kind: 'flash' });
  host.handle('A', { t: 'fx', id: 'f3', kind: 'flash', targets: [{ uid: 'C', k: 1 }] });
  assert.equal(out.filter((o) => o.msg.t === 'fx').length, 1, 'третьей флешки нет');
  // поздний отчёт не принимается
  advance(7000);
  host.handle('A', { t: 'fx', id: 'f2', kind: 'flash', targets: [{ uid: 'C', k: 1 }] });
  assert.equal(out.filter((o) => o.msg.t === 'fx').length, 1);
  assert.equal(last('fx').target, 'B');
});

test('дым: по тем, кто в облаке, пули не проходят, нож проходит; после смерти запас обновляется', () => {
  const { host, out, advance, last } = matchHost(3);
  host.handle('A', { t: 'nade', id: 's1', kind: 'smoke' });
  host.handle('A', { t: 'nade', id: 's2', kind: 'smoke' });
  host.handle('A', { t: 'fx', id: 's2', kind: 'smoke', targets: [{ uid: 'B', k: 1 }] });
  assert.equal(out.filter((o) => o.msg.t === 'fx').length, 0, 'вторая дымовая не выдана');
  host.handle('A', { t: 'fx', id: 's1', kind: 'smoke', targets: [{ uid: 'B', k: 1 }, { uid: 'A', k: 1 }] });
  assert.equal(out.filter((o) => o.msg.t === 'fx').length, 2, 'дым можно и на себя');
  host.handle('C', { t: 'hit', target: 'B', dmg: 30, zone: 'body', weapon: 'VX-9' });
  assert.equal(host.players.get('B').hp, 200);
  assert.deepEqual(last('blocked'), { t: 'blocked', target: 'B', reason: 'smoke' });
  host.handle('C', { t: 'hit', target: 'B', dmg: 110, zone: 'body', weapon: KNIFE.name });
  assert.equal(host.players.get('B').hp, 90);
  // дым подтверждается раз в секунду; без подтверждения через 2,6 с цель снова видна
  advance(3000);
  host.handle('C', { t: 'hit', target: 'B', dmg: 30, zone: 'body', weapon: 'VX-9' });
  assert.equal(host.players.get('B').hp, 60);
  // гибель и возрождение — запас снова полный
  host.handle('C', { t: 'hit', target: 'A', dmg: 200, zone: 'head', weapon: 'VX-9' });
  assert.equal(host.players.get('A').nades.smoke, 0);
  advance(7000);
  host.tick();
  assert.equal(host.players.get('A').alive, true);
  assert.deepEqual(host.players.get('A').nades, { flash: 2, smoke: 1 });
});

function modeHost(mode, n, opts = {}) {
  const h = makeHost();
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, n);
  ids.forEach((u) => h.host.join(u, u));
  h.host.applySettings({ mode, ...opts });
  h.host.rand = () => 0; // перемешивание предсказуемое
  h.host.handle('A', { t: 'start' });
  h.advance(5000);
  const team = (u) => h.host.players.get(u).team;
  // все на связи: пинг после паузы, чтобы хост не счёл игроков отключившимися
  const keep = () => { for (const p of h.host.players.values()) if (p.connected) h.host.handle(p.uid, { t: 'ping' }); };
  return { ...h, team, keep };
}

test('режим: неизвестный не принимается', () => {
  const { host } = makeHost();
  host.applySettings({ mode: 'battle-royale' });
  assert.equal(host.settings.mode, 'ffa');
  host.applySettings({ mode: 'teams' });
  assert.equal(host.settings.mode, 'teams');
});

test('командный бой: команды поровну, своих не ранить, победа по сумме убийств', () => {
  const { host, team, last, out } = modeHost('teams', 4, { killLimit: 2 });
  const a = ['A', 'B', 'C', 'D'].filter((u) => team(u) === 'a');
  const b = ['A', 'B', 'C', 'D'].filter((u) => team(u) === 'b');
  assert.equal(a.length, 2);
  assert.equal(b.length, 2);
  assert.equal(last('start').players.find((p) => p.uid === a[0]).team, 'a', 'команды уходят игрокам');
  host.handle(a[0], { t: 'hit', target: a[1], dmg: 100, zone: 'body', weapon: 'VX-9' });
  assert.equal(host.players.get(a[1]).hp, 200, 'по своим урона нет');
  assert.deepEqual(last('blocked'), { t: 'blocked', target: a[1], reason: 'team' });
  host.handle(a[0], { t: 'hit', target: b[0], dmg: 200, zone: 'head', weapon: 'VX-9' });
  assert.equal(host.phase, 'match');
  host.handle(a[1], { t: 'hit', target: b[1], dmg: 200, zone: 'head', weapon: 'VX-9' });
  assert.equal(host.phase, 'ended', 'лимит набран командой, а не одним игроком');
  const end = last('end');
  assert.equal(end.mode, 'teams');
  assert.equal(end.winner, 'a');
  assert.deepEqual(end.teams, { a: 2, b: 0 });
  assert.ok(end.ranking.every((r) => r.team === 'a' || r.team === 'b'));
  assert.ok(out.length);
});

test('командный бой: опоздавший идёт в меньшую команду, ничья по времени', () => {
  const { host, team, advance, last, keep } = modeHost('teams', 3, { durationMin: 1 });
  const small = ['A', 'B', 'C'].filter((u) => team(u) === 'b').length === 1 ? 'b' : 'a';
  host.join('D', 'D');
  assert.equal(team('D'), small);
  advance(60_000); keep(); host.tick();
  assert.equal(last('end').winner, 'draw');
});

test('заражение: один заражённый, у него только нож, удар заражает с одного раза', () => {
  const { host, team, advance, last, keep } = modeHost('infection', 3);
  const zs = ['A', 'B', 'C'].filter((u) => team(u) === 'z');
  assert.equal(zs.length, 1);
  const z = zs[0];
  const [h1, h2] = ['A', 'B', 'C'].filter((u) => u !== z);
  assert.equal(host.players.get(z).hp, INFECTED.hp);
  assert.deepEqual(host.players.get(z).nades, { flash: 0, smoke: 0 });
  assert.equal(last('state').players.find((p) => p.uid === z).max, INFECTED.hp);
  // оружие заражённому не засчитывается, гранат нет
  host.handle(z, { t: 'hit', target: h1, dmg: 100, zone: 'body', weapon: 'VX-9' });
  assert.equal(host.players.get(h1).hp, 200);
  host.handle(z, { t: 'nade', id: 'z1', kind: 'flash' });
  host.handle(z, { t: 'fx', id: 'z1', kind: 'flash', targets: [{ uid: h1, k: 1 }] });
  assert.notEqual(last('fx')?.from, z);
  // заражённые друг друга не бьют, выжившие тоже
  host.handle(h1, { t: 'hit', target: h2, dmg: 50, zone: 'body', weapon: 'VX-9' });
  assert.equal(host.players.get(h2).hp, 200);
  // нож заражённого — с одного удара, выживший становится заражённым
  host.handle(z, { t: 'hit', target: h1, dmg: 9999, zone: 'body', weapon: KNIFE.name });
  assert.equal(host.players.get(h1).hp, 0);
  assert.equal(last('kill').infected, true);
  assert.equal(team(h1), 'z');
  advance(6100); keep(); host.tick();
  const rs = last('respawn');
  assert.equal(rs.uid, h1);
  assert.equal(rs.team, 'z');
  assert.equal(rs.hp, INFECTED.hp);
  assert.equal(host.phase, 'match');
  // выживший убивает заражённого: тот возвращается через 3 с и остаётся заражённым
  host.handle(h2, { t: 'hit', target: z, dmg: 400, zone: 'head', weapon: 'LR-2' });
  host.handle(h2, { t: 'hit', target: z, dmg: 400, zone: 'head', weapon: 'LR-2' });
  assert.equal(last('kill').victim, z);
  assert.equal(last('kill').infected, undefined);
  assert.equal(last('kill').respawnMs, INFECTED.respawnSec * 1000);
  advance(2000); // защита только что вернувшегося h1 прошла
  host.handle(h1, { t: 'hit', target: h2, dmg: INFECTED.dmg, zone: 'body', weapon: KNIFE.name });
  assert.equal(host.phase, 'ended', 'выживших не осталось');
  const end = last('end');
  assert.equal(end.reason, 'infected');
  assert.equal(end.winner, 'z');
  assert.equal(end.ranking.find((r) => r.uid === z).startTeam, 'z');
  assert.equal(end.ranking.find((r) => r.uid === h1).startTeam, 'h', 'заражённый по ходу матча начинал выжившим');
});

test('заражение: время вышло — выжившие победили; заражённый ушёл — заражается другой', () => {
  const { host, team, advance, last, keep } = modeHost('infection', 3, { durationMin: 1 });
  const z = ['A', 'B', 'C'].find((u) => team(u) === 'z');
  host.leave(z);
  host.tick();
  const tm = last('team');
  assert.ok(tm && tm.team === 'z' && tm.uid !== z);
  assert.equal(host.players.get(tm.uid).hp, INFECTED.hp);
  assert.equal(host.phase, 'match');
  advance(60_000); keep(); host.tick();
  assert.equal(last('end').reason, 'time');
  assert.equal(last('end').winner, 'h');
});

test('заражение: 6 игроков — двое заражённых; опоздавший — заражённый', () => {
  const { host, team } = modeHost('infection', 6);
  assert.equal(['A', 'B', 'C', 'D', 'E', 'F'].filter((u) => team(u) === 'z').length, 2);
  host.join('G', 'G');
  assert.equal(team('G'), 'z');
});

// ---------- одиночный режим «Против зомби» ----------
const FWD = { x: 0, z: -1 };            // игрок смотрит вдоль −Z
const EYE_Y = 1.35;
// генератор с заданной последовательностью (по кругу)
const seqRand = (...v) => { let i = 0; return () => v[i++ % v.length]; };
// прокрутить игру: шаги по 1/30 с
function run(game, sec, heading = FWD, opts = {}) {
  for (let i = 0, n = Math.round(sec * 30); i < n; i++) game.update(1 / 30, heading, opts);
}
const aimAt = (x, y, z) => {
  const dx = x, dy = y - EYE_Y, dz = z, l = Math.hypot(dx, dy, dz);
  return { x: dx / l, y: dy / l, z: dz / l };
};
const EYE_O = { x: 0, y: EYE_Y, z: 0 };

test('зомби: состав волн растёт, бегуны с 3-й, громилы с 5-й', () => {
  const w1 = wavePlan(1), w3 = wavePlan(3), w5 = wavePlan(5), w30 = wavePlan(30);
  assert.deepEqual([w1.total, w1.runners, w1.brutes, w1.arc], [6, 0, 0, 50]);
  assert.ok(w3.runners > 0 && w3.brutes === 0 && w3.arc === 180);
  assert.equal(w5.brutes, 1);
  assert.equal(w5.walkers + w5.runners + w5.brutes, w5.total);
  assert.ok(w30.total <= 40 && w30.alive <= 10 && w30.speed <= 1.45 && w30.hp <= 2 && w30.gap >= 0.55, 'рост ограничен');
  const q = waveQueue(w5, seqRand(0.3, 0.9, 0.1));
  assert.equal(q.length, w5.total);
  assert.equal(q.filter((t) => t === 'brute').length, 1);
  assert.ok(q.indexOf('brute') >= 2, 'громила не первый');
});

test('зомби: первая волна после паузы, появляются в секторе перед игроком', () => {
  const g = new ZombieGame(seqRand(0.5, 0.2, 0.8, 0.35, 0.65));
  assert.equal(g.phase, 'break');
  run(g, ZRULES.firstBreak - 0.2);
  assert.equal(g.wave, 0);
  run(g, 0.4);
  assert.equal(g.wave, 1);
  assert.equal(g.drain().find((e) => e.type === 'wave').n, 1);
  run(g, 3);
  assert.ok(g.zombies.length >= 1);
  for (const z of g.zombies) {
    const a = Math.abs(bearing(FWD, z.x, z.z)) * 180 / Math.PI;
    assert.ok(a <= 51, `в секторе ±50° (${a.toFixed(0)}°)`);
  }
  assert.ok(g.active.length <= g.plan.alive);
  assert.equal(g.left, 6);
});

test('зомби: без датчиков движения идут только спереди', () => {
  const g = new ZombieGame(seqRand(0.01, 0.99, 0.5, 0.2, 0.8));
  g.startWave(); g.wave = 6; g.plan = wavePlan(6);
  for (let i = 0; i < 12; i++) {
    const z = g.spawn('walker', FWD, false);
    assert.ok(Math.abs(bearing(FWD, z.x, z.z)) * 180 / Math.PI <= ZRULES.noGyroArc + 0.5);
    const d = Math.hypot(z.x, z.z);
    assert.ok(d >= ZRULES.spawnMin - 0.01 && d <= ZRULES.spawnMax + 0.01);
  }
  const back = new ZombieGame(() => 0.99);
  back.startWave(); back.wave = 6; back.plan = wavePlan(6);
  const z = back.spawn('walker', FWD, true);
  assert.ok(Math.abs(bearing(FWD, z.x, z.z)) > Math.PI / 2, 'с датчиками могут зайти со спины');
});

test('зомби: поднимается из пола, идёт к игроку, бьёт и отнимает здоровье', () => {
  const g = new ZombieGame(() => 0.5);
  g.startWave(); g.queue = [];
  const z = g.spawn('walker', FWD);
  assert.equal(z.state, 'rise');
  assert.ok(z.yOff < -1, 'сначала под полом');
  const d0 = Math.hypot(z.x, z.z);
  run(g, ZRULES.riseSec + 0.1);
  assert.equal(z.state, 'walk');
  assert.equal(z.yOff, 0);
  run(g, 2);
  assert.ok(Math.hypot(z.x, z.z) < d0 - 1, 'приблизился');
  run(g, d0 / z.speed + 1);
  assert.ok(Math.abs(Math.hypot(z.x, z.z) - ZRULES.reach) < 0.05, 'остановился на расстоянии удара');
  assert.ok(g.hp < ZRULES.hp, 'ударил');
  const hits = g.drain().filter((e) => e.type === 'attack');
  assert.ok(hits.length >= 1 && hits[0].dmg === ZTYPES.walker.dmg);
  assert.equal(g.taken, ZRULES.hp - g.hp);
});

test('зомби: попадание лучом — голова, торс, ноги, промах; ближний заслоняет дальнего', () => {
  const g = new ZombieGame(() => 0.5);
  g.startWave(); g.queue = [];
  const z = g.spawn('walker', FWD);
  z.x = 0; z.z = -6; z.state = 'walk'; z.yOff = 0; z.dist = 6;
  const zn = hitZones(z);
  assert.equal(g.rayHit(EYE_O, aimAt(0, zn.head.y, -6)).zone, 'head');
  assert.equal(g.rayHit(EYE_O, aimAt(0, (zn.torso.y0 + zn.torso.y1) / 2, -6)).zone, 'body');
  assert.equal(g.rayHit(EYE_O, aimAt(0, 0.4, -6)).zone, 'limb');
  assert.equal(g.rayHit(EYE_O, aimAt(0.8, 1.2, -6)), null, 'мимо');
  assert.equal(g.rayHit(EYE_O, aimAt(0, 3, -6)), null, 'выше головы');
  assert.equal(g.rayHit(EYE_O, aimAt(0, 1.2, 6)), null, 'зомби сзади, стреляем вперёд');
  assert.equal(g.rayHit(EYE_O, aimAt(0.33, 1.1, -6)), null, 'рядом с плечом без допуска');
  assert.ok(g.rayHit(EYE_O, aimAt(0.33, 1.1, -6), 0.015), 'с допуском наведения засчитано');
  const hit = g.rayHit(EYE_O, aimAt(0, 1.2, -6));
  assert.ok(Math.abs(hit.t - (6 - ZTYPES.walker.r)) < 0.1, 'расстояние до поверхности');
  const near = g.spawn('runner', FWD);
  near.x = 0; near.z = -3; near.state = 'walk'; near.yOff = 0; near.dist = 3;
  assert.equal(g.rayHit(EYE_O, aimAt(0, 1.1, -6)).z, near);
  // пока поднимается, видна только верхняя часть
  z.x = 3; z.z = -6; z.state = 'rise'; z.yOff = -1.0;
  assert.equal(g.rayHit(EYE_O, aimAt(3, 1.2, -6)), null);
  assert.equal(g.rayHit(EYE_O, aimAt(3, hitZones(z).head.y, -6)).zone, 'head');
});

test('зомби: урон, смерть, очки, добивание в голову и ножом', () => {
  const g = new ZombieGame(() => 0.5);
  g.startWave(); g.queue = [];
  const a = g.spawn('walker', FWD), b = g.spawn('runner', FWD), c = g.spawn('walker', FWD);
  for (const z of [a, b, c]) { z.state = 'walk'; z.yOff = 0; }
  assert.deepEqual(g.damage(a, 40, 'body'), { killed: false, dmg: 40 });
  assert.equal(a.hp, 60);
  const k = g.damage(a, 500, 'head');
  assert.ok(k.killed && k.dmg === 60 && k.score === 150, 'урон не больше остатка, очки за голову ×1,5');
  assert.equal(a.state, 'dead');
  assert.deepEqual(g.damage(a, 50), { killed: false, dmg: 0 }, 'мёртвого не добить дважды');
  assert.equal(g.damage(b, 110, 'body', 'knife').score, 150);
  assert.deepEqual([g.kills, g.heads, g.knifeKills, g.score], [2, 1, 1, 300]);
  assert.deepEqual(g.byType, { walker: 1, runner: 1, brute: 0 });
  assert.equal(g.rayHit(EYE_O, aimAt(a.x, 1.2, a.z))?.z === a, false, 'по лежащему не попасть');
  run(g, ZRULES.deadSec + 0.2);
  assert.ok(!g.zombies.includes(a), 'тело исчезло');
  assert.equal(g.left, 1);
});

test('зомби: волна пройдена — бонус, лечение, пауза, следующая волна', () => {
  const g = new ZombieGame(() => 0.5);
  g.startWave(); g.queue = [];
  const z = g.spawn('walker', FWD);
  z.state = 'walk'; z.yOff = 0;
  g.hp = 100;
  g.damage(z, 999, 'body');
  run(g, 0.1);
  const clear = g.drain().find((e) => e.type === 'clear');
  assert.deepEqual([clear.n, clear.bonus, clear.heal], [1, 250, ZRULES.waveHeal]);
  assert.equal(g.hp, 150);
  assert.equal(g.score, 100 + 250);
  assert.equal(g.phase, 'break');
  g.hp = 190;
  run(g, ZRULES.breakSec + 0.2);
  assert.equal(g.wave, 2);
  assert.equal(g.left, wavePlan(2).total);
  // лечение не выше максимума
  g.queue = [];
  for (const o of g.active) g.damage(o, 9999);
  run(g, 0.1);
  assert.equal(g.hp, ZRULES.hp);
});

test('зомби: вспышка оглушает ближних, дым замедляет', () => {
  const g = new ZombieGame(() => 0.5);
  g.startWave(); g.queue = [];
  const near = g.spawn('walker', FWD), far = g.spawn('walker', FWD);
  near.x = 0; near.z = -3; far.x = 0; far.z = -10;
  for (const z of [near, far]) { z.state = 'walk'; z.yOff = 0; z.weave = 0; }
  const n = g.flash({ x: 0, z: -3.5 }, (d) => nadeStrength('flash', d), flashDuration);
  assert.equal(n, 1);
  assert.equal(near.state, 'stun');
  run(g, 1);
  assert.ok(Math.abs(near.z + 3) < 0.01, 'оглушённый стоит');
  assert.ok(far.z > -10 + 0.5, 'дальний идёт');
  run(g, 5);
  assert.notEqual(near.state, 'stun', 'оглушение прошло');
  // дым
  const s = new ZombieGame(() => 0.5);
  s.startWave(); s.queue = [];
  const a = s.spawn('walker', FWD), b = s.spawn('walker', FWD);
  a.x = -3; a.z = -8; b.x = 3; b.z = -8;
  for (const z of [a, b]) { z.state = 'walk'; z.yOff = 0; z.weave = 0; z.speed = 1; }
  run(s, 1, FWD, { clouds: [{ x: -3, z: -8, r: 1.5 }] });
  const da = Math.hypot(-3, -8) - Math.hypot(a.x, a.z), db = Math.hypot(3, -8) - Math.hypot(b.x, b.z);
  assert.ok(Math.abs(db - 1) < 0.05 && Math.abs(da - ZRULES.smokeSlow) < 0.05, `в дыму медленнее (${da.toFixed(2)} против ${db.toFixed(2)})`);
});

test('зомби: нож достаёт только ближнего перед игроком', () => {
  const g = new ZombieGame(() => 0.5);
  g.startWave(); g.queue = [];
  const front = g.spawn('walker', FWD), side = g.spawn('walker', FWD), far = g.spawn('walker', FWD);
  front.x = 0.3; front.z = -1.6; side.x = 1.4; side.z = 0.2; far.x = 0; far.z = -3.5;
  assert.equal(g.meleeTarget(FWD, KNIFE.range), front);
  front.state = 'dead';
  assert.equal(g.meleeTarget(FWD, KNIFE.range), null, 'сбоку и далеко не достаёт');
  assert.equal(g.meleeTarget({ x: 1, z: 0 }, KNIFE.range), side, 'повернулся — достал');
});

test('зомби: здоровье кончилось — игра окончена, удары больше не считаются', () => {
  const g = new ZombieGame(() => 0.5);
  g.startWave(); g.queue = [];
  const z = g.spawn('brute', FWD);
  z.x = 0; z.z = -1.2; z.state = 'walk'; z.yOff = 0;
  g.hp = 30;
  run(g, 3);
  assert.equal(g.hp, 0);
  assert.equal(g.phase, 'over');
  const ev = g.drain();
  assert.equal(ev.filter((e) => e.type === 'over').length, 1);
  assert.equal(ev.filter((e) => e.type === 'attack').length, 1);
  run(g, 5);
  assert.equal(g.drain().length, 0);
  assert.deepEqual(g.damage(z, 50), { killed: false, dmg: 0 });
  assert.ok(betterRun({ score: 500 }, null) && betterRun({ score: 500 }, { score: 400 }) && !betterRun({ score: 300 }, { score: 400 }));
});

test('зомби: направление на зомби относительно взгляда', () => {
  assert.ok(Math.abs(bearing(FWD, 0, -5)) < 1e-9, 'прямо');
  assert.ok(Math.abs(bearing(FWD, 5, 0) - Math.PI / 2) < 1e-9, 'справа');
  assert.ok(Math.abs(bearing(FWD, -5, 0) + Math.PI / 2) < 1e-9, 'слева');
  assert.ok(Math.abs(Math.abs(bearing(FWD, 0, 5)) - Math.PI) < 1e-9, 'сзади');
  assert.ok(Math.abs(bearing({ x: 1, z: 0 }, 0, 5) - Math.PI / 2) < 1e-9, 'смотрим на +X, +Z справа');
});

// ---------- Подстройка под телефон и комнату ----------
const feed = (g, ms, windows) => { let n = 0; for (let i = 0; i < windows * 45; i++) if (g.tick(typeof ms === 'function' ? ms(g.scale) : ms)) n++; return n; };

test('разрешение: снижается, когда видеочип не успевает, и останавливается на 60 кадрах', () => {
  const g = new Governor();
  feed(g, (s) => 12 + 18 * s * s, 40);              // полное разрешение — 30 мс, 0,55 — 17,4 мс
  assert.ok(g.scale < 0.75 && g.scale >= 0.55, String(g.scale));
});

test('разрешение: при ограничении 30 кадров/с картинка остаётся полной', () => {
  const g = new Governor();
  feed(g, 33.3, 20);
  assert.equal(g.scale, 1);
});

test('разрешение: возвращается, когда появился запас; паузы не считаются', () => {
  const g = new Governor();
  feed(g, (s) => 12 + 18 * s * s, 12);
  assert.ok(g.scale < 1);
  assert.equal(g.tick(4000), false);
  feed(g, 16.7, 150);
  assert.equal(g.scale, 1);
});

test('свет комнаты: сила, оттенок и сторона', () => {
  const img = (f) => { const d = new Uint8ClampedArray(24 * 14 * 4); for (let i = 0; i < 24 * 14; i++) d.set([...f(i % 24), 255], i * 4); return roomLight(d, 24, 14); };
  const day = img(() => [118, 118, 118]), night = img(() => [30, 30, 30]), lamp = img(() => [160, 120, 70]), side = img((x) => (x > 11 ? [200, 200, 200] : [60, 60, 60]));
  assert.ok(Math.abs(day.k - 1) < 0.15, String(day.k));
  assert.equal(night.k, 0.4);
  assert.ok(lamp.tint[0] > 1.05 && lamp.tint[2] < 0.95, String(lamp.tint));
  assert.ok(side.side > 0.3 && Math.abs(day.side) < 1e-6);
  assert.deepEqual(img(() => [0, 0, 0]).tint, [1, 1, 1]);
});

test('проверочный кадр: верная поза принимается, пустая и чужая — нет', () => {
  const p = Array.from({ length: 33 }, () => ({ x: 0, y: 0 }));
  Object.assign(p[0], { x: 0.5, y: 0.15 }); Object.assign(p[11], { x: 0.58, y: 0.22 }); Object.assign(p[12], { x: 0.42, y: 0.22 });
  Object.assign(p[23], { x: 0.54, y: 0.45 }); Object.assign(p[24], { x: 0.46, y: 0.45 });
  assert.equal(looksRight([p]), true);
  assert.equal(looksRight([]), false);
  assert.equal(looksRight([p.map((q) => ({ x: q.x, y: q.y + 0.2 }))]), false);
});

test('свежесть данных: у медленного телефона срок длиннее, но не бесконечный', () => {
  const run = (period, age) => {
    const d = Object.create(Detector.prototype);
    Object.assign(d, { rhythm: 0, time: 0, runs: 0 });
    for (let i = 0; i < 6; i++) { d.time = performance.now() - period; d._accept([], { W: 480, H: 222, zoom: 1, detZoom: 1, now: performance.now() }); }
    d.time = performance.now() - age;
    return d.fresh(400);
  };
  assert.equal(run(90, 380), true);
  assert.equal(run(90, 450), false, 'быстрый телефон: 450 мс — уже старые');
  assert.equal(run(1000, 1150), true, 'медленный: ждём следующий кадр');
  assert.equal(run(2500, 1600), false, 'дольше полутора секунд не ждём');
});

// ---------- Файлы ----------
const AR = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, AR));
const mark = (f) => createHash('sha1').update(read(f)).digest('hex').slice(0, 8);

test('отпечатки моделей и three.min.js совпадают с файлами (tools/stamp.py)', () => {
  const src = read('js/files.js').toString();
  for (const f of readdirSync(new URL('models/', AR)).filter((n) => !n.startsWith('.'))) assert.ok(src.includes(`'${f}': '${mark(`models/${f}`)}'`), f);
  const page = read('index.html').toString();
  const h = [...page.matchAll(/three\.min\.js\?h=(\w+)/g)].map((m) => m[1]);
  assert.ok(h.length === 2 && h.every((x) => x === mark('vendor/three/three.min.js')));
});

test('в three.min.js есть всё, что использует игра (tools/build-three.sh)', async () => {
  const three = await import('../vendor/three/three.min.js');
  for (const f of readdirSync(new URL('js/', AR))) {
    for (const [, name] of read(`js/${f}`).toString().matchAll(/THREE\.([A-Z]\w*)/g)) assert.ok(name in three, `${f}: THREE.${name}`);
  }
});

test('все модули предзагружаются в index.html', () => {
  const page = read('index.html').toString();
  for (const f of readdirSync(new URL('js/', AR)).filter((n) => !['main.js', 'detector-worker.js'].includes(n))) assert.ok(page.includes(`modulepreload" href="js/${f}"`), f);
});
