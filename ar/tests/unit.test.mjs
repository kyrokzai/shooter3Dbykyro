// Запуск: node --test ar/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBody, hitZone, pickTarget, torsoSamplePoly } from '../js/body.js';
import { computeSignature, similarity, identify } from '../js/signature.js';
import { HostLogic } from '../js/hostlogic.js';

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
