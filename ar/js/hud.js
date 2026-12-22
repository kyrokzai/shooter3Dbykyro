// Игровой интерфейс поверх камеры
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SVGNS = 'http://www.w3.org/2000/svg';

// силуэт оружия по id или по названию из ленты убийств
const SIL = { rifle: 'w-rifle', sniper: 'w-sniper', pistol: 'w-pistol', 'VX-9': 'w-rifle', 'LR-2': 'w-sniper', 'P-17': 'w-pistol' };
const icon = (id, cls) => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;

// Сегменты кольца вокруг кнопки огня: n дуг радиуса r с зазором gap (в градусах)
export function ringArcs(n, r = 45, gap = null) {
  const step = 360 / n;
  const g = gap ?? Math.min(6, Math.max(1.6, step * 0.18));
  const out = [];
  for (let i = 0; i < n; i++) {
    const a0 = (-90 + i * step + g / 2) * Math.PI / 180;
    const a1 = (-90 + (i + 1) * step - g / 2) * Math.PI / 180;
    const p = (a) => `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
    out.push(`M${p(a0)}A${r} ${r} 0 ${step - g > 180 ? 1 : 0} 1 ${p(a1)}`);
  }
  return out;
}

// Записи в DOM только при изменении: повторная запись того же текста заново считает раскладку
const text = (el, v) => { v = String(v); if (el._v !== v || el.textContent !== v) { el._v = v; el.textContent = v; } };
const fade = (el, v) => {
  const o = v <= 0 ? '0' : Math.min(1, v).toFixed(3);
  if (el._o === o) return;
  el._o = o;
  el.style.opacity = o;
  el.style.visibility = o === '0' ? 'hidden' : '';   // невидимый слой не участвует в сборке кадра
};
const flag = (el, name, on) => { if (el.classList.contains(name) !== on) el.classList.toggle(name, on); };
const hide = (el, on) => { if (el.hidden !== on) el.hidden = on; };

export class Hud {
  constructor() {
    this.el = {
      root: $('hud'), vignette: $('vignette'), protect: $('protect'), scope: $('scope'), tags: $('tags'), fx: $('fx'),
      cross: $('crosshair'), hit: $('hitmarker'), timer: $('timer'), kills: $('score-kills'), limit: $('score-limit'),
      place: $('score-place'), feed: $('feed'), hpNum: $('hp-num'), hpFill: $('hp-fill'), ammoNum: $('ammo-num'),
      ammoMag: $('ammo-mag'), pips: $('ammo-pips'), wname: $('weapon-name'), msg: $('center-msg'), banner: $('banner'),
      swapName: $('swap-name'), death: $('death'), deathBy: $('death-by'), deathSec: $('death-sec'), debug: $('debug'),
      aim: $('btn-aim'), ammoCount: document.querySelector('.ammo-count'),
      flash: $('flash'), after: $('afterimage'), fog: $('fog'), warn: $('nade-warn'), warnText: $('nade-warn-text'),
      nadeBtn: { flash: $('btn-flash'), smoke: $('btn-smoke') }, nadeCnt: { flash: $('cnt-flash'), smoke: $('cnt-smoke') },
      wkind: $('weapon-kind'), wsil: document.querySelector('#wpn-sil use'), swapSil: $('swap-sil'), ring: $('fire-ring'),
      fireIco: $('fire-ico'), fireLabel: $('fire-label'), fireBtn: $('btn-fire'), infected: $('infected'),
      deathTitle: $('death-title'), deathNote: $('death-note'), hurt: $('hurt'), dirs: $('dmg-dirs'), radar: $('radar'),
    };
    this.dirEls = new Map();
    this.ring = { n: -1, mag: 0, reload: null, segs: [] };
    this.blind = { t0: 0, dur: 0, k: 0 };
    this.fogK = 0;
    this.radarAt = 0;
    this.radarCss = 0;
    this.warnUntil = 0;
    this.tagEls = [];
    this.msgTimer = 0;
    this.pipCount = 0;
  }

  show(on) { this.el.root.hidden = !on; }

  setHp(hp, max) {
    this.el.hpNum.textContent = Math.max(0, Math.round(hp));
    const k = Math.max(0, Math.min(1, hp / max));
    this.el.hpFill.style.width = `${k * 100}%`;
    this.el.hpFill.classList.toggle('low', k <= 0.3);
    this.el.hpNum.classList.toggle('low', k <= 0.3);
    this.el.vignette.classList.toggle('low', k > 0 && k <= 0.3);
  }

  setAmmo(n, mag) {
    this.el.ammoNum.textContent = n;
    this.el.ammoMag.textContent = `/${mag}`;
    this.el.ammoCount.classList.toggle('low', n <= Math.ceil(mag * 0.2));
    const pips = this.el.pips;
    if (this.pipCount !== mag) {
      pips.innerHTML = '<i></i>'.repeat(mag);
      pips.classList.toggle('big', mag <= 12);
      this.pipCount = mag;
    }
    const kids = pips.children;
    for (let i = 0; i < kids.length; i++) kids[i].classList.toggle('off', i >= n);
    this.ring.n = n;
    this.ring.mag = mag;
    this.drawRing();
  }

  // Ход перезарядки 0..1 (null — не перезаряжается): кольцо заполняется янтарём
  setReload(p) {
    const q = p == null ? null : Math.round(Math.max(0, Math.min(1, p)) * 40) / 40;
    if (q === this.ring.reload) return;
    this.ring.reload = q;
    this.drawRing();
  }

  drawRing() {
    const R = this.ring, svg = this.el.ring;
    if (!svg || !R.mag) return;
    if (R.segs.length !== R.mag) {
      svg.innerHTML = '';
      const bg = document.createElementNS(SVGNS, 'circle');
      bg.setAttribute('class', 'bg'); bg.setAttribute('r', '45');
      svg.appendChild(bg);
      R.segs = ringArcs(R.mag).map((d) => {
        const p = document.createElementNS(SVGNS, 'path');
        p.setAttribute('d', d);
        svg.appendChild(p);
        return p;
      });
    }
    const rl = R.reload;
    R.segs.forEach((p, i) => {
      const on = rl == null ? i < R.n : i < Math.round(rl * R.mag);
      p.setAttribute('class', `${on ? '' : 'off'}${rl != null && on ? ' rl' : ''}`.trim());
    });
    svg.classList.toggle('low', rl == null && R.n <= Math.ceil(R.mag * 0.2));
  }

  // Запас гранат; null — без ограничений (тренировка)
  setNades(counts) {
    for (const k of ['flash', 'smoke']) {
      const n = counts ? counts[k] : null;
      this.el.nadeCnt[k].textContent = n == null ? '∞' : n;
      this.el.nadeBtn[k].classList.toggle('empty', n === 0);
    }
  }

  // Ослепление вспышкой: k — сила 0..1, dur — секунды; video — для «отпечатка» картинки на сетчатке
  flash(k, dur, video) {
    const now = performance.now();
    // более слабая вспышка не сокращает текущую
    const left = this.blind.dur ? this.blind.t0 + this.blind.dur * 1000 - now : 0;
    if (left > dur * 1000 && this.blind.k >= k) return;
    this.blind = { t0: now, dur, k };
    const c = this.el.after;
    try {
      if (video && video.videoWidth) {
        const W = window.innerWidth, H = window.innerHeight;
        const sc = Math.min(1, 640 / Math.max(W, H));
        c.width = Math.round(W * sc); c.height = Math.round(H * sc);
        const s2 = Math.max(c.width / video.videoWidth, c.height / video.videoHeight);
        const w = video.videoWidth * s2, h = video.videoHeight * s2;
        c.getContext('2d').drawImage(video, (c.width - w) / 2, (c.height - h) / 2, w, h);
      }
    } catch {}
  }

  // Насколько сейчас ничего не видно (0..1)
  blindness(now = performance.now()) {
    const b = this.blind;
    if (!b.dur) return 0;
    const u = (now - b.t0) / (b.dur * 1000);
    if (u >= 1) { this.blind = { t0: 0, dur: 0, k: 0 }; return 0; }
    return b.k * (u < 0.4 ? 1 : 1 - (u - 0.4) / 0.6);
  }

  // Дым вокруг игрока: on — внутри облака
  fog(on) { this.fogTarget = on ? 1 : 0; }

  nadeWarn(text, ms = 1800) {
    this.el.warnText.textContent = text;
    this.el.warn.hidden = false;
    this.warnUntil = performance.now() + ms;
  }

  // Раз в кадр: плавные эффекты
  update(dt, now = performance.now()) {
    const b = this.blind;
    if (b.dur) {
      const u = (now - b.t0) / (b.dur * 1000);
      const white = u < 0.4 ? b.k : b.k * Math.max(0, 1 - (u - 0.4) / 0.45);
      const after = u < 0.15 ? 0 : Math.max(0, 0.75 * b.k * (1 - (u - 0.15) / 0.85));
      fade(this.el.flash, white * 1.05);
      fade(this.el.after, after);
      if (u >= 1) { this.blind = { t0: 0, dur: 0, k: 0 }; fade(this.el.flash, 0); fade(this.el.after, 0); }
    }
    const ft = this.fogTarget || 0;
    this.fogK += (ft - this.fogK) * (1 - Math.exp(-dt * (ft > this.fogK ? 2.2 : 0.9)));
    if (this.fogK < 0.004 && !ft) this.fogK = 0;
    fade(this.el.fog, this.fogK);
    if (!this.el.warn.hidden && now > this.warnUntil) this.el.warn.hidden = true;
  }

  setWeapon(w, next) {
    this.el.wname.textContent = w.name;
    this.el.wkind.textContent = w.kind;
    this.el.wsil.setAttribute('href', `#${SIL[w.id] || 'w-rifle'}`);
    this.el.swapSil.setAttribute('href', `#${SIL[next.id] || 'w-rifle'}`);
    this.el.swapName.textContent = next.name;
  }

  setTimer(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    text(this.el.timer, `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
  }

  setTimerText(t) { text(this.el.timer, t); }

  setScore(kills, limit, place, total) {
    this.el.kills.textContent = kills;
    this.el.limit.textContent = limit ? `/${limit}` : '';
    this.el.place.textContent = total ? `${place} место из ${total}` : place;
  }

  // Командный счёт: своя команда слева
  setTeamScore(mine, theirs, sub) {
    this.el.kills.innerHTML = `<span class="sc-mate">${Number(mine)}</span><span class="sc-sep">:</span><span class="sc-foe">${Number(theirs)}</span>`;
    this.el.limit.textContent = '';
    this.el.place.textContent = sub;
  }

  // Заражённый: только нож, кнопка огня бьёт ножом
  setMelee(on) {
    this.el.root.classList.toggle('melee', !!on);
    this.el.infected.classList.toggle('on', !!on);
    this.el.fireIco.setAttribute('href', on ? '#i-knife' : '#i-fire');
    this.el.fireLabel.textContent = on ? 'Удар' : 'Огонь';
    this.el.fireBtn.setAttribute('aria-label', on ? 'Удар ножом' : 'Огонь');
  }

  // Одиночный режим против зомби: радар вместо ленты убийств
  setSolo(on) {
    this.el.root.classList.toggle('zombies', !!on);
    this.el.radar.hidden = !on;
    this.radarAt = 0;
  }

  resized() { this.radarCss = 0; }

  // Радар: игрок в центре, взгляд вверх. list: [{a (рад, 0 — прямо, + вправо), d (м), type, state}], fovHalf — половина угла обзора, рад
  radar(list, fovHalf, range = 12) {
    const now = performance.now();
    if (now - this.radarAt < 30) return;   // 30 раз в секунду достаточно
    this.radarAt = now;
    const c = this.el.radar;
    this.radarCss ||= c.clientWidth || 92;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.round(this.radarCss * dpr);
    if (c.width !== px) { c.width = px; c.height = px; }
    const g = this.radarCtx ||= c.getContext('2d');
    const R = px / 2 - dpr * 1.5, cx = px / 2, cy = px / 2;
    g.clearRect(0, 0, px, px);
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2);
    g.fillStyle = 'rgba(16, 20, 14, .5)'; g.fill();
    // сектор обзора
    g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, -Math.PI / 2 - fovHalf, -Math.PI / 2 + fovHalf); g.closePath();
    g.fillStyle = 'rgba(244, 241, 230, .13)'; g.fill();
    g.lineWidth = dpr;
    g.strokeStyle = 'rgba(244, 241, 230, .22)';
    g.beginPath(); g.arc(cx, cy, R / 2, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(244, 241, 230, .55)';
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
    for (const z of list) {
      const far = z.d > range;
      const r = (Math.min(z.d, range) / range) * (R - dpr * 3);
      const x = cx + Math.sin(z.a) * r, y = cy - Math.cos(z.a) * r;
      const size = (z.type === 'brute' ? 4.6 : z.type === 'runner' ? 2.6 : 3.3) * dpr * (far ? 0.7 : 1);
      g.globalAlpha = z.state === 'stun' ? 0.5 : z.state === 'rise' ? 0.65 : 1;
      g.beginPath(); g.arc(x, y, size, 0, Math.PI * 2);
      if (z.state === 'rise') { g.lineWidth = dpr * 1.3; g.strokeStyle = '#f0533f'; g.stroke(); }
      else { g.fillStyle = z.near ? '#ffd9d2' : '#f0533f'; g.fill(); }
    }
    g.globalAlpha = 1;
    // игрок
    g.fillStyle = '#f2a71b';
    g.beginPath(); g.moveTo(cx, cy - 5 * dpr); g.lineTo(cx + 3.6 * dpr, cy + 3.6 * dpr); g.lineTo(cx - 3.6 * dpr, cy + 3.6 * dpr); g.closePath(); g.fill();
  }

  crosshair(onTarget, hidden) {
    flag(this.el.cross, 'on', !!onTarget);
    flag(this.el.cross, 'hide', !!hidden);
  }

  scope(on) { hide(this.el.scope, !on); }

  setAimActive(on) { this.el.aim.classList.toggle('active', on); }

  hitmarker(kind) {
    const h = this.el.hit;
    h.className = '';
    void h.offsetWidth;
    h.className = `show ${kind || ''}`;
  }

  damageNumber(x, y, dmg, zone, label) {
    const d = document.createElement('div');
    d.className = `dmg ${zone}`;
    d.style.left = `${x + (Math.random() - 0.5) * 50}px`;
    d.style.top = `${y - 30 + (Math.random() - 0.5) * 20}px`;
    d.innerHTML = `${dmg}${label ? `<small>${esc(label)}</small>` : ''}`;
    this.el.fx.appendChild(d);
    setTimeout(() => d.remove(), 950);
  }

  puff(x, y) {
    const p = document.createElement('div');
    p.className = 'puff';
    p.style.left = `${x + (Math.random() - 0.5) * 10}px`;
    p.style.top = `${y + (Math.random() - 0.5) * 10}px`;
    this.el.fx.appendChild(p);
    setTimeout(() => p.remove(), 500);
  }

  // В вас попали: красные края экрана, k — сила 0..1 (по урону)
  hurt(k = 0.6) {
    const h = this.el.hurt;
    h.style.transition = 'none';
    h.style.opacity = Math.min(1, 0.45 + k * 0.55).toFixed(2);
    void h.offsetWidth;
    h.style.transition = 'opacity .75s ease-out';
    h.style.opacity = '0';
  }

  // Откуда стреляют: [{id, angle (рад, 0 — прямо, + вправо), a (непрозрачность 0..1)}]
  damageDirs(list) {
    const seen = new Set();
    for (const d of list) {
      seen.add(d.id);
      let el = this.dirEls.get(d.id);
      if (!el) {
        const gid = `dg${this.dirEls.size}${Math.random().toString(36).slice(2, 6)}`;
        el = document.createElementNS(SVGNS, 'svg');
        el.setAttribute('class', 'dmg-dir');
        el.setAttribute('viewBox', '-100 -100 200 200');
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = `<defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="-42" y1="0" x2="42" y2="0">`
          + '<stop offset="0" stop-color="#f0533f" stop-opacity="0"/><stop offset=".3" stop-color="#f0533f"/><stop offset=".7" stop-color="#f0533f"/><stop offset="1" stop-color="#f0533f" stop-opacity="0"/></linearGradient></defs>'
          + `<path d="M -39.05 -87.7 A 96 96 0 0 1 39.05 -87.7" stroke="url(#${gid})" stroke-width="11"/>`
          + `<path d="M -20.32 -81.5 A 84 84 0 0 1 20.32 -81.5" stroke="url(#${gid})" stroke-width="4" opacity=".75"/>`;
        this.el.dirs.appendChild(el);
        this.dirEls.set(d.id, el);
      }
      el.style.transform = `rotate(${(d.angle * 180 / Math.PI).toFixed(1)}deg)`;
      el.style.opacity = Math.max(0, Math.min(1, d.a)).toFixed(2);
    }
    for (const [id, el] of this.dirEls) if (!seen.has(id)) { el.remove(); this.dirEls.delete(id); }
  }

  protect(on) { flag(this.el.protect, 'on', !!on); }

  message(text, { warn = false, ms = 1200 } = {}) {
    const m = this.el.msg;
    if (!text) { m.classList.remove('show'); return; }
    m.textContent = text;
    m.classList.toggle('warn', warn);
    m.classList.add('show');
    clearTimeout(this.msgTimer);
    if (ms) this.msgTimer = setTimeout(() => m.classList.remove('show'), ms);
  }

  banner(top, main, sub) {
    const b = this.el.banner;
    b.innerHTML = `<div class="b-top">${esc(top)}</div><div class="b-main">${esc(main)}</div>${sub ? `<div class="b-sub">${esc(sub)}</div>` : ''}`;
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
  }

  feed(killer, victim, weapon, head, meUid, names) {
    const it = document.createElement('div');
    it.className = `feed-item${killer === meUid || victim === meUid ? ' mine' : ''}`;
    const n = (uid) => `<span class="${uid === meUid ? 'me' : ''}">${esc(names(uid))}</span>`;
    const w = SIL[weapon] ? icon(SIL[weapon], 'w-ico') : weapon === 'Нож' ? icon('i-knife', 'k-ico') : `<span class="muted">${esc(weapon)}</span>`;
    it.innerHTML = `${n(killer)}${w}${n(victim)}${head ? icon('i-head', 'hs') : ''}`;
    it.title = `${names(killer)}: ${weapon}${head ? ', в голову' : ''}`;
    this.el.feed.prepend(it);
    while (this.el.feed.children.length > 4) this.el.feed.lastChild.remove();
    setTimeout(() => it.remove(), 6000);
  }

  death(on, by, title = 'Вы выбыли', note = 'до возвращения в бой') {
    this.el.death.hidden = !on;
    if (by !== undefined) this.el.deathBy.textContent = by;
    if (on) { this.el.deathTitle.textContent = title; this.el.deathNote.textContent = note; }
  }

  deathCountdown(sec) { text(this.el.deathSec, Math.max(0, Math.ceil(sec))); }

  // tags: [{x, y, name, status, hp, max, unknown, dead, smoked, mate, zombie}]
  tags(list) {
    while (this.tagEls.length < list.length) {
      const t = document.createElement('div');
      t.className = 'tag';
      t.innerHTML = '<div class="tag-name"></div><div class="tag-bar"><i></i></div><div class="tag-status"></div>';
      this.el.tags.appendChild(t);
      this.tagEls.push({ el: t, name: t.children[0], bar: t.children[1].firstChild, status: t.children[2], x: 0, y: 0, shown: false });
    }
    this.tagEls.forEach((t, i) => {
      const d = list[i];
      if (!d) { if (t.shown) { t.el.style.opacity = 0; t.shown = false; } return; }
      if (!t.shown) { t.x = d.x; t.y = d.y; }
      t.x += (d.x - t.x) * 0.5;
      t.y += (d.y - t.y) * 0.5;
      // двигаем через transform: без пересчёта раскладки
      t.el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, -100%)`;
      if (!t.shown) t.el.style.opacity = 1;
      for (const k of ['unknown', 'smoked', 'dead', 'mate', 'zombie', 'shooter']) flag(t.el, k, !!d[k]);
      text(t.name, d.name);
      text(t.status, d.status || '');
      const w = `${Math.round(Math.max(0, Math.min(1, d.hp / d.max)) * 100)}%`;
      if (d.max && t.w !== w) { t.w = w; t.bar.style.width = w; }
      const show = d.max ? '' : 'none';
      if (t.barOn !== show) { t.barOn = show; t.bar.parentElement.style.display = show; }
      t.shown = true;
    });
  }

  clearTags() { this.tags([]); }

  debug(text) {
    this.el.debug.hidden = !text;
    if (text) this.el.debug.textContent = text;
  }

  reset() {
    this.el.fx.innerHTML = '';
    this.el.feed.innerHTML = '';
    this.clearTags();
    this.death(false);
    this.protect(false);
    this.scope(false);
    this.message('');
    this.el.vignette.className = '';
    this.blind = { t0: 0, dur: 0, k: 0 };
    fade(this.el.flash, 0);
    fade(this.el.after, 0);
    this.fogTarget = 0;
    this.fogK = 0;
    fade(this.el.fog, 0);
    this.el.warn.hidden = true;
    this.setReload(null);
    this.el.hurt.style.transition = 'none';
    this.el.hurt.style.opacity = '0';
    this.damageDirs([]);
  }
}
