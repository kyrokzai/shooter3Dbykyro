// Запуск: node --test ar/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBody, hitZone, pickTarget, torsoSamplePoly } from '../js/body.js';
import { computeSignature, similarity, identify } from '../js/signature.js';
import { HostLogic, INFECTED } from '../js/hostlogic.js';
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
