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
    };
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
  }
}
