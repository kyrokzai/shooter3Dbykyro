// Игровой интерфейс поверх камеры
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
    };
    this.blind = { t0: 0, dur: 0, k: 0 };
    this.fogK = 0;
    this.warnUntil = 0;
    this.tagEls = [];
    this.msgTimer = 0;
    this.pipCount = 0;
  }

  show(on) { this.el.root.hidden = !on; }

  setHp(hp, max) {
    this.el.hpNum.textContent = Math.max(0, Math.round(hp));
    const k = Math.max(0, Math.min(1, hp / max));
    this.el.hpFill.style.height = `${k * 100}%`;
    this.el.hpFill.classList.toggle('low', k <= 0.3);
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
      this.el.flash.style.opacity = Math.min(1, white * 1.05).toFixed(3);
      this.el.after.style.opacity = after.toFixed(3);
      if (u >= 1) { this.blind = { t0: 0, dur: 0, k: 0 }; this.el.flash.style.opacity = 0; this.el.after.style.opacity = 0; }
    }
    const ft = this.fogTarget || 0;
    this.fogK += (ft - this.fogK) * (1 - Math.exp(-dt * (ft > this.fogK ? 2.2 : 0.9)));
    if (this.fogK < 0.004 && !ft) this.fogK = 0;
    this.el.fog.style.opacity = this.fogK.toFixed(3);
    if (!this.el.warn.hidden && now > this.warnUntil) this.el.warn.hidden = true;
  }

  setWeapon(w, next) {
    this.el.wname.textContent = `${w.name} · ${w.kind}`;
    this.el.swapName.textContent = next.name;
  }

  setTimer(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    this.el.timer.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  setTimerText(t) { this.el.timer.textContent = t; }

  setScore(kills, limit, place, total) {
    this.el.kills.textContent = kills;
    this.el.limit.textContent = limit ? `/${limit}` : '';
    this.el.place.textContent = total ? `${place} место из ${total}` : place;
  }

  crosshair(onTarget, hidden) {
    this.el.cross.classList.toggle('on', !!onTarget);
    this.el.cross.classList.toggle('hide', !!hidden);
  }

  scope(on) { this.el.scope.hidden = !on; }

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

  hurt() {
    const v = this.el.vignette;
    v.classList.add('hurt');
    clearTimeout(this.hurtT);
    this.hurtT = setTimeout(() => v.classList.remove('hurt'), 90);
  }

  protect(on) { this.el.protect.classList.toggle('on', on); }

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
    it.className = 'feed-item';
    const n = (uid) => `<span class="${uid === meUid ? 'me' : ''}">${esc(names(uid))}</span>`;
    it.innerHTML = `${n(killer)}<span class="w">${esc(weapon)}</span>${n(victim)}${head ? '<span class="hs">в голову</span>' : ''}`;
    this.el.feed.prepend(it);
    while (this.el.feed.children.length > 4) this.el.feed.lastChild.remove();
    setTimeout(() => it.remove(), 6000);
  }

  death(on, by) {
    this.el.death.hidden = !on;
    if (by !== undefined) this.el.deathBy.textContent = by;
  }

  deathCountdown(sec) { this.el.deathSec.textContent = Math.max(0, Math.ceil(sec)); }

  // tags: [{x, y, name, hp, max, unknown}]
  tags(list) {
    while (this.tagEls.length < list.length) {
      const t = document.createElement('div');
      t.className = 'tag';
      t.innerHTML = '<div class="tag-name"></div><div class="tag-bar"><i></i></div>';
      this.el.tags.appendChild(t);
      this.tagEls.push({ el: t, name: t.firstChild, bar: t.lastChild.firstChild, x: 0, y: 0, shown: false });
    }
    this.tagEls.forEach((t, i) => {
      const d = list[i];
      if (!d) { if (t.shown) { t.el.style.opacity = 0; t.shown = false; } return; }
      if (!t.shown) { t.x = d.x; t.y = d.y; }
      t.x += (d.x - t.x) * 0.5;
      t.y += (d.y - t.y) * 0.5;
      t.el.style.left = `${t.x}px`;
      t.el.style.top = `${t.y}px`;
      t.el.style.opacity = 1;
      t.el.classList.toggle('unknown', !!d.unknown);
      t.el.classList.toggle('smoked', !!d.smoked);
      if (t.name.textContent !== d.name) t.name.textContent = d.name;
      t.bar.style.width = `${Math.max(0, Math.min(1, d.hp / d.max)) * 100}%`;
      t.bar.parentElement.style.display = d.max ? '' : 'none';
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
    this.el.flash.style.opacity = 0;
    this.el.after.style.opacity = 0;
    this.fogTarget = 0;
    this.fogK = 0;
    this.el.fog.style.opacity = 0;
    this.el.warn.hidden = true;
  }
}
