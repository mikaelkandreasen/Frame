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
  let view = { mode: 'single', group: 'day' };
  let col = null; // the collage on screen: { set, tiles: [{el, photo}], key, replaced, queue }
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
    if (!paused && order.length) timer = setTimeout(() => (isCollage() ? collageTick() : advance(1)), settings.intervalSec * 1000);
  }

  // ---- collage: several photos at once, changing one at a time (the logic is in collage.js)
  const isCollage = () => view.mode === 'collage' && photos.length >= 2;

  function loadImg(p) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      const to = setTimeout(() => reject(new Error('timeout')), 30000);
      im.onload = () => { clearTimeout(to); im.decode().then(() => resolve(im), () => resolve(im)); };
      im.onerror = () => { clearTimeout(to); reject(new Error('load')); };
      im.src = urlOf(p);
    });
  }

  function setTile(tile, p, im) {
    im.alt = '';
    tile.el.append(im);
    requestAnimationFrame(() => {
      im.classList.add('show');
      for (const old of tile.el.querySelectorAll('img')) if (old !== im) old.classList.remove('show');
      setTimeout(() => { for (const old of tile.el.querySelectorAll('img')) if (old !== im) old.remove(); }, 1500);
    });
    tile.photo = p;
  }

  async function showCollage(dir) {
    clearTimeout(timer);
    const P = window.FRcollagePure;
    for (let tries = 0; tries < 3; tries++) {
      const step = col ? Math.max(1, col.tiles.length) : 1;
      pos = ((pos < 0 ? -dir : pos) + dir * step + order.length * 8) % order.length;
      if (pos < step && dir > 0 && settings.order === 'shuffle' && order.length > 1) order = makeOrder();
      const batch = P.pickBatch(order, pos, view.group);
      const loaded = await Promise.allSettled(batch.photos.map(loadImg));
      const ok = batch.photos.map((p, i) => ({ p, im: loaded[i].value })).filter((x) => x.im);
      if (!ok.length) continue;
      const layout = P.chooseLayout(ok.map((x) => ({ ar: (x.im.naturalWidth || 4) / (x.im.naturalHeight || 3) })), innerWidth / innerHeight);
      const set = document.createElement('div');
      set.className = 'cset';
      const tiles = layout.tiles.map((t2) => {
        const el = document.createElement('div');
        el.className = 'tile';
        const [x, y, w, h] = t2.rect;
        el.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%`;
        set.append(el);
        const tile = { el, photo: null };
        setTile(tile, ok[t2.index].p, ok[t2.index].im);
        return tile;
      });
      const old = col;
      col = { set, tiles, key: batch.key, replaced: 0, queue: shuffle(tiles.map((_, i) => i)) };
      $('collage').append(set);
      requestAnimationFrame(() => { set.classList.add('show'); if (old) old.set.classList.remove('show'); });
      if (old) setTimeout(() => old.set.remove(), 1600);
      shown = ok[0].p;
      caption(shown);
      schedule();
      return;
    }
    timer = setTimeout(() => showCollage(1), 10000);
  }

  // every interval one tile changes; when every tile has changed once, a new collage replaces the old one
  async function collageTick() {
    if (window.FRcal?.isOpen) { timer = setTimeout(collageTick, 2000); return; }
    if (!col) return showCollage(1);
    if (col.replaced >= col.tiles.length) return showCollage(1);
    const P = window.FRcollagePure;
    const idx = col.queue[col.replaced];
    const p = P.pickReplacement(order, col.tiles.map((t2) => t2.photo), view.group, col.key, Math.floor(Math.random() * order.length));
    if (!p) return showCollage(1);
    try { setTile(col.tiles[idx], p, await loadImg(p)); col.replaced++; } catch { col.replaced++; }
    schedule();
  }

  // switches between the one-photo and the collage display (also when the photos or the account's view setting change)
  function applyMode() {
    const on = isCollage();
    if (body.classList.contains('mode-collage') === on) return false;
    body.classList.toggle('mode-collage', on);
    if (on) { for (const l of layers) l.classList.remove('show'); active = -1; }
    else { $('collage').replaceChildren(); col = null; }
    return true;
  }

  async function advance(dir) {
    clearTimeout(timer);
    if (window.FRcal?.isOpen) return; // the slideshow waits while the calendar is open
    if (!order.length) return;
    if (isCollage()) return showCollage(dir);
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
    const prevView = `${view.mode}:${view.group}`;
    view = d.view || view;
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
    const modeChanged = applyMode();
    if (!photos.length) { started = false; clearTimeout(timer); }
    else if (!started) { started = true; advance(1); }
    else if (modeChanged || (isCollage() && prevView !== `${view.mode}:${view.group}`)) advance(1);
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
