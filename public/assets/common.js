/* Shared helpers: i18n (en/da), DOM builder, API calls, SAEM header. No dependencies. */
(() => {
  const LANGS = ['en', 'da'];
  let lang = 'en';
  let dict = {};

  const stored = (() => { try { return localStorage.getItem('frame.lang'); } catch { return null; } })();
  lang = LANGS.includes(stored) ? stored : (navigator.language || 'en').toLowerCase().startsWith('da') ? 'da' : 'en';

  function t(key, vars) {
    let s = dict[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
    return s;
  }

  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
    return el;
  }

  function applyI18n(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); el.title = t(el.dataset.i18nAria); });
    document.documentElement.lang = lang;
  }

  // Logos and fonts live in public/brand and public/fonts (copied from the SAEM kit).
  // If a logo file is missing, show the word SAEM instead of a broken image.
  function brandFallback(root = document) {
    root.querySelectorAll('img[data-brand]').forEach((img) => {
      const swap = () => { img.replaceWith(h('span', { class: 'wordmark' }, 'SAEM')); };
      if (img.complete && img.naturalWidth === 0) swap();
      else img.addEventListener('error', swap, { once: true });
    });
  }

  async function api(path, opts = {}) {
    const init = { method: opts.method || 'GET', headers: { ...(opts.headers || {}) }, body: opts.body };
    if (opts.json !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.json); }
    const res = await fetch(path, init);
    if (res.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/guest')) { location.href = '/login'; throw new Error('unauthorized'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'error'), { code: data.error || 'server_error', status: res.status });
    return data;
  }

  // Thumbnails: the server has no image library, so the browser makes them once and stores them on the server.
  const thumbQueue = [];
  let thumbRunning = 0;
  async function renderThumb(id) {
    const blob = await (await fetch(`/photo/${encodeURIComponent(id)}`)).blob();
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('thumb'))), 'image/jpeg', 0.8));
  }
  function pumpThumbs() {
    while (thumbRunning < 3 && thumbQueue.length) {
      const job = thumbQueue.shift();
      thumbRunning++;
      job().finally(() => { thumbRunning--; pumpThumbs(); });
    }
  }
  function thumb(img, id) {
    const enc = encodeURIComponent(id);
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      if (img.dataset.gen) return;
      img.dataset.gen = '1';
      thumbQueue.push(async () => {
        try {
          const blob = await renderThumb(id);
          img.src = URL.createObjectURL(blob);
          fetch(`/api/thumb/${enc}`, { method: 'PUT', body: blob }).catch(() => {});
        } catch { img.src = `/photo/${enc}`; }
      });
      pumpThumbs();
    }, { once: true });
    img.src = `/thumb/${enc}`;
    return img;
  }

  async function init() {
    try { dict = await (await fetch(`/i18n/${lang}.json`)).json(); } catch { dict = {}; }
    applyI18n();
    brandFallback();
  }

  let meCache = null;
  async function me() {
    if (!meCache) meCache = await api('/api/me');
    return meCache;
  }
  function err(e) {
    const key = `error.${e && e.code}`;
    return t(key) !== key ? t(key) : t('error.server_error');
  }

  async function header(active) {
    const u = await me();
    const admin = u.role === 'owner' || u.role === 'admin';
    const sel = h('select', { 'aria-label': 'Language', onchange: () => { try { localStorage.setItem('frame.lang', sel.value); } catch { /* private mode */ } location.reload(); } },
      LANGS.map((l) => h('option', { value: l, selected: l === lang }, l === 'da' ? 'Dansk' : 'English')));
    const themeBtn = h('button', { type: 'button', class: 'theme' }, '');
    const themeLabel = () => { themeBtn.textContent = t(`theme.${window.saemTheme ? saemTheme.get() : 'system'}`); };
    themeBtn.addEventListener('click', () => { if (window.saemTheme) { saemTheme.next(); themeLabel(); } });
    themeLabel();
    const bar = h('header', { class: 'top' },
      h('a', { class: 'brand', href: '/admin' }, h('img', { src: '/brand/SAEM_logo_reverse.svg', alt: 'SAEM', 'data-brand': true }), h('span', { class: 'product' }, t('app.name'))),
      h('nav', {},
        h('a', { href: '/' }, t('nav.frame')),
        u.role !== 'viewer' ? h('a', { href: '/gallery', 'aria-current': active === 'gallery' ? 'page' : false }, t('nav.gallery')) : null,
        u.role !== 'viewer' ? h('a', { href: '/captions', 'aria-current': active === 'captions' ? 'page' : false }, t('nav.captions')) : null,
        u.role !== 'viewer' ? h('a', { href: '/admin', 'aria-current': active === 'admin' ? 'page' : false }, admin ? t('nav.admin') : t('nav.upload')) : null),
      h('span', { class: 'who' }, `${u.name} · ${t(`role.${u.role}`)}`),
      sel,
      themeBtn,
      h('button', { type: 'button', onclick: async () => { await fetch('/api/logout', { method: 'POST' }); location.href = '/login'; } }, t('nav.logout')));
    document.getElementById('top')?.replaceWith(bar);
    brandFallback(bar);
  }

  // Shrinks a photo in the browser (max 2560 px) and re-encodes it as JPEG: removes GPS and other metadata and applies
  // the rotation. The date taken (EXIF, else the file's date) and the GPS position, if there is one, are returned separately. Needs /assets/exif.js.
  async function prepare(file, maxSide = 2560) {
    let taken = file.lastModified;
    let geo = null;
    if (/jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name)) {
      try {
        const info = window.FRexif ? FRexif.exifInfo(new Uint8Array(await file.slice(0, 131072).arrayBuffer())) : {};
        taken = info.taken || taken;
        if (typeof info.lat === 'number' && typeof info.lon === 'number') geo = { lat: info.lat, lon: info.lon };
      } catch { /* keep file date */ }
    }
    if (file.type === 'image/gif' || file.type === 'image/avif') return { blob: file, name: file.name, taken, geo };
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
      return blob ? { blob, name: file.name.replace(/\.[^.]*$/, '') + '.jpg', taken, geo } : { blob: file, name: file.name, taken, geo };
    } catch {
      return { blob: file, name: file.name, taken, geo }; // the browser cannot decode it (e.g. HEIC): the server will say no
    }
  }

  window.FR = { t, h, api, init, header, thumb, me, err, prepare, applyI18n, brandFallback, get lang() { return lang; } };
})();
