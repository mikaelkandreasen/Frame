/* The frame: fullscreen slideshow with crossfade, preloading, wake lock and night mode. */
(async () => {
  await FR.init();
  const { t, api } = FR;
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const layers = [$('layerA'), $('layerB')];
  // the frame account (role viewer) only shows photos: no link to the management pages
  FR.me().then((u) => { if (u.role === 'viewer') document.querySelectorAll('a[href="/admin"]').forEach((a) => { a.hidden = true; }); }).catch(() => {});

  let settings = null;
  let version = null;
  let photos = [];
  let order = [];
  let listSig = '';
  let pos = -1;
  let active = -1;
  let shown = null;
  let paused = false;
  let started = false;
  let timer = null;
  let uiTimer = null;
  let wakeLock = null;
  const cache = new Map();

  const urlOf = (p) => `/photo/${encodeURIComponent(p.id)}`;

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function makeOrder() {
    let list = photos.slice();
    const favs = list.filter((p) => p.fav);
    if (settings.favorites === 'only' && favs.length) list = favs;
    else if (settings.favorites === 'more' && favs.length && settings.order === 'shuffle') list.push(...favs, ...favs);
    if (settings.order === 'newest') list.sort((a, b) => b.date - a.date);
    else if (settings.order === 'name') list.sort((a, b) => `${a.folder}/${a.name}`.localeCompare(`${b.folder}/${b.name}`, undefined, { numeric: true }));
    else shuffle(list);
    if (settings.onThisDay) {
      // photos taken on today's date in an earlier year come first
      const now = new Date();
      const hit = (p) => { const d = new Date(p.date); return d.getMonth() === now.getMonth() && d.getDate() === now.getDate() && d.getFullYear() < now.getFullYear(); };
      list = [...shuffle(list.filter(hit)), ...list.filter((p) => !hit(p))];
    }
    return list;
  }

  function buildOrder(keepId) {
    order = makeOrder();
    pos = keepId ? order.findIndex((p) => p.id === keepId) : -1;
  }

  function load(p) {
    if (cache.has(p.id)) return cache.get(p.id);
    const pr = new Promise((resolve, reject) => {
      const im = new Image();
      const to = setTimeout(() => reject(new Error('timeout')), 30000);
      im.onload = () => { clearTimeout(to); im.decode().then(() => resolve(im), () => resolve(im)); };
      im.onerror = () => { clearTimeout(to); reject(new Error('load')); };
      im.src = urlOf(p);
    });
    pr.catch(() => cache.delete(p.id));
    cache.set(p.id, pr);
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    return pr;
  }

  function caption(p) {
    const el = $('caption');
    if (!settings.showCaption) { el.hidden = true; return; }
    const folder = p.folder.split('/').pop();
    const date = new Date(p.date).toLocaleDateString(FR.lang, { month: 'long', year: 'numeric' });
    el.textContent = folder ? `${folder} · ${date}` : date;
    el.hidden = false;
  }

  function show(p) {
    const next = layers[(active + 1) % 2];
    const prev = active >= 0 ? layers[active] : null;
    for (const img of next.querySelectorAll('img')) img.src = urlOf(p);
    active = (active + 1) % 2;
    requestAnimationFrame(() => { next.classList.add('show'); if (prev) prev.classList.remove('show'); });
    shown = p;
    caption(p);
  }

  function schedule() {
    clearTimeout(timer);
    if (!paused && order.length) timer = setTimeout(() => advance(1), settings.intervalSec * 1000);
  }

  async function advance(dir) {
    clearTimeout(timer);
    if (window.FRcal?.isOpen) return; // the slideshow waits while the calendar is open
    if (!order.length) return;
    for (let tries = 0; tries < Math.min(order.length, 5); tries++) {
      pos = (pos + dir + order.length) % order.length;
      if (pos === 0 && dir > 0 && settings.order === 'shuffle' && order.length > 1) {
        const last = shown?.id;
        order = makeOrder();
        if (order[0].id === last) [order[0], order[1]] = [order[1], order[0]];
      }
      const p = order[pos];
      try {
        await load(p);
        show(p);
        schedule();
        load(order[(pos + 1) % order.length]).catch(() => {}); // preload the next one
        return;
      } catch { /* unreadable file: try the next */ }
    }
    timer = setTimeout(() => advance(1), 10000);
  }

  function applySettings() {
    body.className = body.className.replace(/\b(fit|tr)-\S+/g, '').trim();
    body.classList.add(`fit-${settings.fit}`, `tr-${settings.transition}`);
    document.documentElement.style.setProperty('--tdur', settings.transition === 'none' ? '0s' : '1.2s');
    $('clock').hidden = !settings.showClock;
    window.FRcal?.setEnabled(settings.calendar?.enabled !== false);
    if (shown) caption(shown);
    updateClock();
    checkNight();
  }

  function updateClock() {
    if (settings?.showClock) $('clock').textContent = new Date().toLocaleTimeString(FR.lang, { hour: '2-digit', minute: '2-digit' });
  }

  function checkNight() {
    const n = settings?.night;
    let night = false;
    if (n?.enabled) {
      const d = new Date();
      const now = d.getHours() * 60 + d.getMinutes();
      const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
      const from = mins(n.from);
      const to = mins(n.to);
      night = from <= to ? now >= from && now < to : now >= from || now < to;
    }
    body.classList.toggle('is-night', night);
  }

  async function refresh() {
    const d = await api('/api/photos?frame=1');
    if (version && d.version !== version) { location.reload(); return; }
    version = d.version;
    const prevOrder = settings?.order;
    const prevOtd = `${settings?.onThisDay}${settings?.favorites}`;
    settings = d.settings;
    applySettings();
    const sig = `${d.photos.length}:${d.photos.reduce((m, p) => Math.max(m, p.mtime, p.date), 0)}:${d.photos.reduce((s, p) => s + (p.date % 1000), 0)}:${d.photos.filter((p) => p.fav).length}`;
    if (sig !== listSig || prevOrder !== settings.order || prevOtd !== `${settings.onThisDay}${settings.favorites}`) {
      photos = d.photos;
      listSig = sig;
      buildOrder(shown?.id);
    }
    $('empty').hidden = photos.length > 0;
    if (!photos.length) { started = false; clearTimeout(timer); }
    else if (!started) { started = true; advance(1); }
    else if (!timer) schedule();
  }

  // ---- controls, fullscreen, wake lock
  function showUI() {
    body.classList.add('show-ui');
    body.classList.remove('hide-cursor');
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => { body.classList.remove('show-ui'); body.classList.add('hide-cursor'); }, 4000);
  }
  function setPaused(p) {
    paused = p;
    const b = $('toggle');
    b.innerHTML = p ? '&#9654;' : '&#10074;&#10074;';
    FR.applyI18n(); // refreshes the aria-label below
    b.setAttribute('aria-label', t(p ? 'frame.play' : 'frame.pause'));
    b.title = b.getAttribute('aria-label');
    if (p) clearTimeout(timer); else schedule();
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }
  async function lock() {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* needs https and a visible page */ }
  }

  $('prev').addEventListener('click', () => { advance(-1); showUI(); });
  $('next').addEventListener('click', () => { advance(1); showUI(); });
  $('toggle').addEventListener('click', () => { setPaused(!paused); showUI(); });
  $('full').addEventListener('click', toggleFullscreen);
  document.addEventListener('pointermove', showUI);
  document.addEventListener('pointerdown', () => { showUI(); if (!wakeLock) lock(); });
  document.addEventListener('dblclick', toggleFullscreen);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lock(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') advance(1);
    else if (e.key === 'ArrowLeft') advance(-1);
    else if (e.key === ' ') { e.preventDefault(); setPaused(!paused); }
    else if (e.key.toLowerCase() === 'f') toggleFullscreen();
    showUI();
  });

  window.addEventListener('cal:close', () => { if (!paused) advance(1); });
  setInterval(updateClock, 10000);
  setInterval(checkNight, 30000);
  setInterval(() => refresh().catch(() => {}), 60000);
  lock();
  showUI();
  try { await refresh(); } catch { /* login redirect or server down: retry on the next tick */ }
})();
