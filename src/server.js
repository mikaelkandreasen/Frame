'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const U = require('./util');
const { openDb } = require('./db');
const { createAuth, ROLES } = require('./auth');
const { createSettings } = require('./settings');
const { createLibrary } = require('./library');
const { createDates } = require('./dates');
const { createPlaces } = require('./places');
const { createHeic } = require('./heic');
const { createThumbs } = require('./thumbs');
const { createCalendar } = require('./calendar');
const { createThrottle } = require('./throttle');
const { inAlbum, topFolder } = require('./album');
const pkg = require('../package.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};
const UPLOAD_MAX = 30 * 1024 * 1024;
const STATIC_DIRS = new Set(['assets', 'i18n', 'brand', 'fonts']);
const PENDING_MAX_FILES = 300; // guest photos waiting for approval, at most
const PENDING_MAX_BYTES = 1.5 * 1024 * 1024 * 1024;
const IMG = /\.(jpe?g|png|webp|gif|avif)$/i;

// Who may do what. viewer = the frame screen itself, family = may add photos, admin = manages, owner = everything.
const ALL = ['owner', 'admin', 'family', 'viewer'];
const MEDIA = ['owner', 'admin', 'family'];
const ADMIN = ['owner', 'admin'];
const LOWER = ['family', 'viewer']; // roles an admin may manage

function createApp(opts = {}) {
  const env = (k, d = '') => opts[k] ?? process.env[k] ?? d;
  const cfg = {
    port: Number(opts.port ?? process.env.PORT ?? 3000),
    dataDir: opts.dataDir || process.env.DATA_DIR || path.join(process.cwd(), 'data'),
    libraryDir: opts.libraryDir ?? process.env.LIBRARY_DIR ?? '/photos',
    password: opts.password ?? process.env.FRAME_PASSWORD ?? '',
    ownerName: String(env('FRAME_OWNER', 'owner')),
    trustProxy: ['1', 'true', 'yes'].includes(String(opts.trustProxy ?? process.env.TRUST_PROXY ?? '').toLowerCase()),
    allowedOrigins: String(env('ALLOWED_ORIGINS')).split(',').map((s) => s.trim()).filter(Boolean)
      .map((s) => { try { return new URL(s.includes('://') ? s : `https://${s}`).host; } catch { return s; } }),
    publicDir: path.join(__dirname, '..', 'public'),
  };
  const uploadsDir = path.join(cfg.dataDir, 'uploads');
  const thumbsDir = path.join(cfg.dataDir, 'thumbs');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(thumbsDir, { recursive: true });
  const pendingDir = path.join(cfg.dataDir, 'pending');
  fs.mkdirSync(pendingDir, { recursive: true });

  const db = openDb(path.join(cfg.dataDir, 'frame.db'));
  const auth = createAuth(db);
  const throttle = createThrottle(db);
  const settings = createSettings(cfg.dataDir);
  // HEIC (iPhone) photos are converted to JPEG by an external tool; without one they are left out of the library.
  const heic = createHeic({ dir: path.join(cfg.dataDir, 'heic'), converter: opts.heicConverter ?? process.env.HEIC_CONVERTER });
  const thumbs = createThumbs({ dir: path.join(cfg.dataDir, 'thumbs'), tool: opts.imageResizer ?? process.env.IMAGE_RESIZER });
  thumbs.prune();
  setInterval(() => thumbs.prune(), 86400000).unref();
  const lib = createLibrary({ uploadsDir, libraryDir: cfg.libraryDir, extraExt: heic.available() ? ['.heic', '.heif'] : [] });
  const dates = createDates(db, lib, heic);
  // GEOCODER_URL: where positions are turned into place names (default OpenStreetMap Nominatim; empty = never look up)
  const places = createPlaces({
    db, url: String(env('GEOCODER_URL', 'https://nominatim.openstreetmap.org/reverse')),
    userAgent: `SAEM-Frame/${require('../package.json').version} (self-hosted photo frame)`,
    enabled: () => !!settings.get().captionPlace,
    fetchFn: opts.geocoderFetch || globalThis.fetch, gapMs: opts.geocoderGapMs ?? 1100,
  });
  const calendar = createCalendar({ settings, tz: process.env.TZ || 'Europe/Copenhagen' });
  const isHeic = (hit) => /\.(heic|heif)$/i.test(hit.abs);
  const heicKey = (id, hit) => heic.keyOf(id, hit.st.size, Math.round(hit.st.mtimeMs));
  let warming = false;
  // Converts the HEIC photos of the library one by one in the background, so the slideshow never waits for a conversion.
  async function warmHeic() {
    if (warming || !heic.available()) return;
    warming = true;
    try {
      for (const p of lib.all().filter((x) => x.source === 'library' && /\.(heic|heif)$/i.test(x.name))) {
        const hit = lib.resolve(p.id);
        if (!hit) continue;
        try { await heic.convertFile(hit.abs, heicKey(p.id, hit)); } catch { /* unreadable file: skipped, tried again later */ }
      }
    } finally { warming = false; }
    dates.enrich().catch(() => {});
  }

  // ---- first start: the owner account gets the password from FRAME_PASSWORD (the old single login)
  const ready = (async () => {
    if (auth.userCount() > 0) {
      if (cfg.password) console.log('[frame] Users exist, FRAME_PASSWORD is only used on the very first start. Change passwords in the app.');
      return;
    }
    let password = cfg.password;
    if (!password) {
      const f = path.join(cfg.dataDir, 'initial-password.txt');
      try { password = fs.readFileSync(f, 'utf8').trim(); } catch { /* none yet */ }
      if (!password) {
        password = crypto.randomBytes(9).toString('base64url');
        fs.writeFileSync(f, `${password}\n`, { mode: 0o600 });
        console.log(`[frame] FRAME_PASSWORD is not set. Owner "${cfg.ownerName}" gets the generated password ${password} (saved in ${f}). Change it after signing in.`);
      }
    }
    await auth.bootstrapOwner(cfg.ownerName, password);
    console.log(`[frame] Created owner account "${cfg.ownerName}".`);
  })();

  // ---- audit log
  let auditCount = 0;
  function audit(actor, action, detail, ip) {
    db.prepare('INSERT INTO audit (at, user_name, role, ip, action, detail) VALUES (?, ?, ?, ?, ?, ?)')
      .run(Date.now(), actor?.name ?? null, actor?.role ?? null, ip ?? null, action, detail == null ? null : String(detail).slice(0, 300));
    if (++auditCount % 200 === 0) db.prepare('DELETE FROM audit WHERE id <= (SELECT MAX(id) FROM audit) - 5000').run();
  }

  // ---- duplicate check for uploads: SHA-256 of every uploaded file, kept in an index file
  const hashFile = path.join(cfg.dataDir, 'upload-hashes.json');
  let fileHash = null; // file name -> sha256
  let byHash = new Map(); // sha256 -> file name
  const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  function saveHashes() {
    const tmp = `${hashFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fileHash));
    fs.renameSync(tmp, hashFile);
  }
  function ensureHashes() {
    if (fileHash) return;
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(hashFile, 'utf8')); } catch { /* first start */ }
    fileHash = {};
    byHash = new Map();
    let changed = false;
    for (const f of fs.readdirSync(uploadsDir)) {
      if (!IMG.test(f)) continue;
      let h = saved[f];
      if (!h) { h = sha(fs.readFileSync(path.join(uploadsDir, f))); changed = true; }
      fileHash[f] = h;
      byHash.set(h, f);
    }
    if (changed || Object.keys(saved).length !== Object.keys(fileHash).length) saveHashes();
  }

  // ---- thumbnails: made by the browser (no image library on the server), cached here
  const thumbName = (id, size, mtime) => `${crypto.createHash('sha1').update(`${id}:${size}:${mtime}`).digest('hex')}.jpg`;
  const thumbPath = (hit, id) => path.join(thumbsDir, thumbName(id, hit.st.size, Math.round(hit.st.mtimeMs)));
  const rmQuiet = (f) => { try { fs.unlinkSync(f); } catch { /* already gone */ } };

  // Removes thumbnails of photos that are gone or changed. Skipped when no photos are found at all
  // (for example while the library volume is not mounted), so a hiccup can never empty the cache.
  function cleanThumbs() {
    const all = lib.all();
    if (!all.length) return 0;
    const keep = new Set(all.map((p) => thumbName(p.id, p.size, p.mtime)));
    heic.prune(new Set(all.filter((p) => p.source === 'library' && /\.(heic|heif)$/i.test(p.name)).map((p) => heic.keyOf(p.id, p.size, p.mtime))));
    let removed = 0;
    for (const f of fs.readdirSync(thumbsDir)) {
      if (!keep.has(f)) { rmQuiet(path.join(thumbsDir, f)); removed++; }
    }
    return removed;
  }

  // ---- helpers
  const clientIp = (req) => (cfg.trustProxy
    ? req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress
    : req.socket.remoteAddress);
  const secure = (req) => req.headers['x-forwarded-proto'] === 'https';

  // CSRF: cookies are SameSite=Lax, and every request that changes something must come from our own site.
  function checkOrigin(req) {
    const site = req.headers['sec-fetch-site'];
    if (site === 'cross-site') throw U.httpError(403, 'bad_origin');
    const origin = req.headers.origin;
    if (!origin || site === 'same-origin') return;
    let host;
    try { host = new URL(origin).host; } catch { throw U.httpError(403, 'bad_origin'); }
    const allowed = [req.headers.host, cfg.trustProxy && req.headers['x-forwarded-host'], ...cfg.allowedOrigins].filter(Boolean);
    if (!allowed.includes(host)) throw U.httpError(403, 'bad_origin');
  }

  function headers(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  }

  function sendFile(res, abs, extra = {}) {
    let data;
    try { data = fs.readFileSync(abs); } catch { throw U.httpError(404, 'not_found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream', ...extra });
    res.end(data);
  }

  function serveStatic(res, dir, file) {
    if (!STATIC_DIRS.has(dir) || !/^[\w][\w. -]*$/.test(file) || file.includes('..')) throw U.httpError(404, 'not_found');
    const cache = dir === 'fonts' || dir === 'brand' ? 'public, max-age=86400' : 'no-cache';
    sendFile(res, path.join(cfg.publicDir, dir, file), { 'Cache-Control': cache });
  }

  // a cached file, with an ETag, sent in pieces
  function sendCached(req, res, file, kind) {
    const st = fs.statSync(file);
    const tag = `"${kind}${st.size}-${Math.round(st.mtimeMs)}"`;
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, { ETag: tag }); res.end(); return; }
    res.writeHead(200, { ETag: tag, 'Cache-Control': 'private, max-age=604800', 'Content-Type': 'image/jpeg', 'Content-Length': st.size });
    const rs = fs.createReadStream(file);
    rs.on('error', () => res.destroy());
    rs.pipe(res);
  }

  async function servePhoto(req, res, id, wParam) {
    const hit = lib.resolve(id);
    if (!hit) throw U.httpError(404, 'not_found');
    // converted copy of a HEIC photo (the original is then the converted JPEG)
    const heicJpg = isHeic(hit) ? await heic.convertFile(hit.abs, heicKey(id, hit)) : null;
    // ?w=<pixels>: the photo scaled down to the size it is shown in (collage tiles). Small files and photos that are
    // already smaller are sent as they are, and if scaling fails the original is sent.
    const w = thumbs.available() ? thumbs.snap(wParam) : null;
    const src = heicJpg || hit.abs;
    if (w && /\.(jpe?g|png|webp)$/i.test(src) && (heicJpg ? fs.statSync(heicJpg).size : hit.st.size) > 150 * 1024) {
      try {
        return sendCached(req, res, await thumbs.get(src, id, hit.st.size, Math.round(hit.st.mtimeMs), w), `t${w}-`);
      } catch { /* send the original instead */ }
    }
    if (heicJpg) return sendCached(req, res, heicJpg, 'h');
    const etag = `"${hit.st.size}-${Math.round(hit.st.mtimeMs)}"`;
    const base = { ETag: etag, 'Cache-Control': 'private, max-age=604800' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, base); res.end(); return; }
    res.writeHead(200, {
      ...base,
      'Content-Type': MIME[path.extname(hit.abs).toLowerCase()] || 'application/octet-stream',
      'Content-Length': hit.st.size,
    });
    const stream = fs.createReadStream(hit.abs);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  function readSyncStatus() {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(cfg.libraryDir, '.sync-status.json'), 'utf8'));
      const out = { ok: !!j.ok, at: Number(j.at) * 1000 || null, lastOk: Number(j.lastOk) * 1000 || null, files: Number(j.files) || 0 };
      if (Array.isArray(j.sources)) {
        out.sources = j.sources.slice(0, 20).map((s) => ({ name: String(s.name || '').slice(0, 60), ok: !!s.ok, files: Number(s.files) || 0, error: s.error ? String(s.error).slice(0, 30) : null }));
      }
      return out;
    } catch { return null; }
  }

  function dirSize(dir) {
    let n = 0;
    let bytes = 0;
    try { for (const f of fs.readdirSync(dir)) { n++; bytes += fs.statSync(path.join(dir, f)).size; } } catch { /* empty */ }
    return { files: n, bytes };
  }

  function status() {
    const list = lib.all();
    const folders = new Map();
    let newest = 0;
    let libBytes = 0;
    let upBytes = 0;
    for (const p of list) {
      if (p.source === 'library') {
        const top = p.folder.split('/')[0] || '/';
        folders.set(top, (folders.get(top) || 0) + 1);
        libBytes += p.size;
      } else upBytes += p.size;
      if (p.mtime > newest) newest = p.mtime;
    }
    let disk = null;
    try { const s = fs.statfsSync(cfg.dataDir); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { /* not supported */ }
    return {
      version: pkg.version,
      total: list.length,
      uploads: list.filter((p) => p.source === 'upload').length,
      library: list.filter((p) => p.source === 'library').length,
      libraryMounted: lib.libraryMounted(),
      newest: newest || null,
      folders: [...folders].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 40),
      bytes: { library: libBytes, uploads: upBytes, thumbs: dirSize(thumbsDir).bytes },
      disk,
      sync: readSyncStatus(),
      pending: db.prepare('SELECT COUNT(*) AS n FROM pending').get().n,
      heic: { available: heic.available(), converter: heic.name },
    };
  }

  // Phone copies of photos that are also in the Jottacloud folder. Phone uploads are shrunk and re-encoded, so the bytes
  // never match; instead the date taken (EXIF, kept as file date on upload) is compared to the second. Bursts shot in the
  // same second can match by mistake, which is why this only suggests and the admin decides.
  function findDuplicates() {
    const idx = dates.takenIndex();
    if (!idx.size) return [];
    const out = [];
    for (const u of lib.all()) {
      if (u.source !== 'upload') continue;
      const hit = idx.get(Math.floor(u.mtime / 1000));
      if (hit) out.push({ upload: u, library: hit[0] });
    }
    return out;
  }

  // Calendar feed addresses can contain a secret: only admins get them. The frame only learns whether the calendar is on.
  function publicSettings(role) {
    const s = settings.get();
    if (ADMIN.includes(role)) return s;
    return { ...s, calendar: { enabled: s.calendar.enabled, feeds: s.calendar.feeds.map((f) => ({ name: f.name })) } };
  }

  const parseBody = async (req) => U.readJson(req);
  const uploaderOf = (file) => db.prepare('SELECT user_id, user_name FROM uploads WHERE file = ?').get(file);

  async function handle(req, res) {
    headers(res);
    const url = new URL(req.url, 'http://frame');
    const p = url.pathname;
    const m = req.method;
    const ip = clientIp(req);
    if (m !== 'GET' && m !== 'HEAD') checkOrigin(req);

    // ---- public
    if (m === 'GET' && p === '/healthz') return U.sendJson(res, 200, { ok: true, version: pkg.version });
    if (m === 'GET' && p === '/login') return sendFile(res, path.join(cfg.publicDir, 'pages', 'login.html'), { 'Cache-Control': 'no-cache' });
    if (m === 'GET' && p === '/favicon.ico') { res.writeHead(302, { Location: '/brand/SAEM_ikon_navy.svg' }); return res.end(); }
    const st = p.match(/^\/(assets|i18n|brand|fonts)\/([^/]+)$/);
    if (m === 'GET' && st) return serveStatic(res, st[1], decodeURIComponent(st[2]));

    // ---- guest upload links (no login): a secret link lets someone send photos, which wait for approval
    if (m === 'GET' && /^\/g\/[\w-]{20,64}$/.test(p)) return sendFile(res, path.join(cfg.publicDir, 'pages', 'guest.html'), { 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer' });
    const gm = p.match(/^\/api\/guest\/([\w-]{20,64})(\/upload)?$/);
    if (gm) {
      if (throttle.over(`gtok:${ip}`, 20)) throw U.httpError(429, 'too_many_attempts');
      const inv = db.prepare('SELECT * FROM invites WHERE token_hash = ?').get(sha(gm[1]));
      if (!inv || inv.revoked || inv.expires_at < Date.now()) { throttle.hit(`gtok:${ip}`); throw U.httpError(404, 'invalid_link'); }
      const left = inv.max_files - inv.used;
      if (m === 'GET' && !gm[2]) return U.sendJson(res, 200, { label: inv.label, remaining: Math.max(0, left), expiresAt: inv.expires_at });
      if (m === 'PUT' && gm[2]) {
        if (left <= 0) throw U.httpError(403, 'invite_full');
        if (throttle.over(`gup:${ip}`, 150)) throw U.httpError(429, 'too_many_attempts');
        throttle.hit(`gup:${ip}`);
        const inbox = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM pending').get();
        if (inbox.n >= PENDING_MAX_FILES || inbox.bytes >= PENDING_MAX_BYTES) throw U.httpError(507, 'inbox_full');
        let buf = await U.readBody(req, UPLOAD_MAX);
        let kind = U.imageKind(buf);
        if (!kind) throw U.httpError(400, 'invalid_image');
        if (kind === 'heic') { buf = await heic.convertBuffer(buf); kind = 'jpg'; }
        ensureHashes();
        const h = sha(buf);
        if ((byHash.has(h) && fs.existsSync(path.join(uploadsDir, byHash.get(h)))) || db.prepare('SELECT 1 FROM pending WHERE hash = ?').get(h)) {
          return U.sendJson(res, 200, { duplicate: true });
        }
        const id = crypto.randomBytes(8).toString('hex');
        const file = `${id}.${kind}`;
        fs.writeFileSync(path.join(pendingDir, file), buf);
        const taken = Number(url.searchParams.get('taken'));
        const guest = String(url.searchParams.get('guest') || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || null;
        db.prepare('INSERT INTO pending (id, file, invite_id, label, guest, hash, size, taken, at, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, file, inv.id, inv.label, guest, h, buf.length, Number.isFinite(taken) && taken > 0 ? taken : null, Date.now(), ip);
        db.prepare('UPDATE invites SET used = used + 1 WHERE id = ?').run(inv.id);
        audit({ name: `guest: ${inv.label}`, role: 'guest' }, 'guest_upload', guest, ip);
        return U.sendJson(res, 201, { ok: true, remaining: left - 1 });
      }
      throw U.httpError(404, 'not_found');
    }

    if (m === 'POST' && p === '/api/login') {
      const body = await parseBody(req);
      const name = String(body.name || '').trim();
      if (throttle.blocked(ip, name)) throw U.httpError(429, 'too_many_attempts');
      const r = await auth.login(name, body.password, { ua: req.headers['user-agent'], ip });
      if (!r) {
        throttle.fail(ip, name);
        audit({ name: name.slice(0, 40) || null }, 'login_fail', null, ip);
        throw U.httpError(401, 'wrong_password');
      }
      throttle.ok(ip, name);
      audit(r.user, 'login', null, ip);
      res.setHeader('Set-Cookie', `${auth.cookieName}=${r.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${r.maxAge}${secure(req) ? '; Secure' : ''}`);
      return U.sendJson(res, 200, { ok: true, user: { name: r.user.name, role: r.user.role } });
    }
    if (m === 'POST' && p === '/api/logout') {
      const s = auth.session(req.headers.cookie);
      auth.logout(req.headers.cookie);
      if (s) audit(s.user, 'logout', null, ip);
      res.setHeader('Set-Cookie', `${auth.cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return U.sendJson(res, 200, { ok: true });
    }

    // ---- everything below needs a login
    const sess = auth.session(req.headers.cookie);
    const me = sess?.user;
    const PAGES = { '/': ['frame.html', ALL], '/admin': ['admin.html', MEDIA], '/gallery': ['gallery.html', MEDIA], '/captions': ['captions.html', MEDIA] };
    if (m === 'GET' && PAGES[p]) {
      if (!me) { res.writeHead(302, { Location: '/login' }); return res.end(); }
      if (!PAGES[p][1].includes(me.role)) { res.writeHead(302, { Location: '/' }); return res.end(); }
      return sendFile(res, path.join(cfg.publicDir, 'pages', PAGES[p][0]), { 'Cache-Control': 'no-cache' });
    }
    if (!me) throw U.httpError(401, 'unauthorized');
    const need = (roles) => { if (!roles.includes(me.role)) throw U.httpError(403, 'forbidden'); };

    if (m === 'GET' && p === '/api/me') return U.sendJson(res, 200, me);
    if (m === 'POST' && p === '/api/me/password') {
      const b = await parseBody(req);
      await auth.changeOwnPassword(me.id, b.current, b.next);
      audit(me, 'password_change', null, ip);
      return U.sendJson(res, 200, { ok: true });
    }

    // ---- photos
    if (m === 'GET' && p.startsWith('/photo/')) { need(ALL); return servePhoto(req, res, decodeURIComponent(p.slice(7)), url.searchParams.get('w')); }

    if (m === 'GET' && p === '/api/photos') {
      need(ALL);
      dates.enrich().catch(() => {});
      warmHeic();
      const by = new Map(db.prepare('SELECT file, user_name FROM uploads').all().map((r) => [r.file, r.user_name]));
      const addedAt = new Map(db.prepare('SELECT file, at FROM uploads').all().map((r) => [r.file, r.at]));
      // The slideshow asks with ?frame=1 and then only gets the photos selected for this frame account (see album.js).
      const frameUser = url.searchParams.get('frame') ? auth.getUser(me.id) : null;
      const album = frameUser?.album || null;
      const hideSet = settings.get().hideDuplicates ? new Set(findDuplicates().map((d) => d.upload.id)) : null;
      const favs = new Set(db.prepare('SELECT id FROM favorites').all().map((r) => r.id));
      const meta = new Map(db.prepare('SELECT id, rotation, reaction FROM photo_meta').all().map((r) => [r.id, r]));
      const placeLang = url.searchParams.get('lang') === 'da' ? 'da' : 'en';
      const wantPlace = !!settings.get().captionPlace;
      const caps = new Map(db.prepare('SELECT id, city, country, year FROM photo_caption').all().map((r) => [r.id, r]));
      const toLookUp = [];
      const out = lib.all().filter((x) => (!hideSet || !hideSet.has(x.id)) && (!album || inAlbum(album, x))).map((x) => {
        const g = dates.geoOf(x); // a photo has a GPS position (only the fact is sent to the page, never the position)
        const hit = g && wantPlace ? places.nameFor(g.lat, g.lon, placeLang) : null;
        if (g && wantPlace && (!hit || hit.stale)) toLookUp.push(g);
        return {
          id: x.id, name: x.name, folder: x.folder, mtime: x.mtime, date: dates.dateOf(x), source: x.source,
          // when it was added: the upload time of a phone photo, else the file's modified date (a synced cloud file keeps its date)
          added: x.source === 'upload' ? addedAt.get(x.name) || x.mtime : x.mtime,
          by: x.source === 'upload' ? by.get(x.name) || null : null,
          fav: favs.has(x.id),
          rot: meta.get(x.id)?.rotation || 0,
          react: meta.get(x.id)?.reaction || null,
          ...(g ? { gps: true } : {}),
          ...(hit ? { place: hit.name, loc: { city: hit.city, country: hit.country } } : {}),
          ...(caps.has(x.id) ? { cap: { city: caps.get(x.id).city, country: caps.get(x.id).country, year: caps.get(x.id).year } } : {}),
        };
      });
      if (toLookUp.length) places.want(toLookUp, placeLang);
      return U.sendJson(res, 200, {
        version: pkg.version,
        settings: publicSettings(me.role),
        view: frameUser ? frameUser.view : undefined,
        photos: out,
      });
    }

    const th = p.match(/^\/(?:api\/)?thumb\/(.+)$/);
    if (th) {
      need(MEDIA);
      const id = decodeURIComponent(th[1]);
      const hit = lib.resolve(id);
      if (!hit) throw U.httpError(404, 'not_found');
      if (m === 'GET' && p.startsWith('/thumb/')) {
        let data;
        try { data = fs.readFileSync(thumbPath(hit, id)); } catch { throw U.httpError(404, 'not_found'); }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Length': data.length });
        return res.end(data);
      }
      if (m === 'PUT' && p.startsWith('/api/thumb/')) {
        const buf = await U.readBody(req, 400 * 1024);
        if (U.imageKind(buf) !== 'jpg') throw U.httpError(400, 'invalid_image');
        fs.writeFileSync(thumbPath(hit, id), buf);
        return U.sendJson(res, 200, { ok: true });
      }
    }

    if (m === 'GET' && p === '/api/uploads') {
      need(MEDIA);
      const own = me.role === 'family' ? me.id : null;
      const by = new Map(db.prepare('SELECT file, user_id, user_name FROM uploads').all().map((r) => [r.file, r]));
      const list = lib.all().filter((x) => x.source === 'upload')
        .filter((x) => !own || by.get(x.name)?.user_id === own)
        .map((x) => ({ ...x, by: by.get(x.name)?.user_name || null }))
        .sort((a, b) => b.mtime - a.mtime).slice(0, 500);
      return U.sendJson(res, 200, list);
    }

    if (m === 'PUT' && p === '/api/upload') {
      need(MEDIA);
      let buf = await U.readBody(req, UPLOAD_MAX);
      let kind = U.imageKind(buf);
      if (!kind) throw U.httpError(400, 'invalid_image');
      if (kind === 'heic') { buf = await heic.convertBuffer(buf); kind = 'jpg'; }
      ensureHashes();
      const h = sha(buf);
      const same = byHash.get(h);
      if (same && fs.existsSync(path.join(uploadsDir, same))) {
        return U.sendJson(res, 200, { duplicate: true, id: lib.idFor('upload', same), name: same });
      }
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const file = `${stamp}-${crypto.randomBytes(3).toString('hex')}-${U.safeName(url.searchParams.get('name'))}.${kind}`;
      const abs = path.join(uploadsDir, file);
      fs.writeFileSync(abs, buf);
      // The browser sends the date the photo was taken (EXIF or the phone's file date): keep it as file date.
      const taken = Number(url.searchParams.get('taken'));
      if (Number.isFinite(taken) && taken > Date.UTC(1990, 0, 1) && taken < Date.now() + 86400000) {
        try { fs.utimesSync(abs, taken / 1000, taken / 1000); } catch { /* keep upload time */ }
      }
      db.prepare('INSERT OR REPLACE INTO uploads (file, user_id, user_name, at) VALUES (?, ?, ?, ?)').run(file, me.id, me.name, Date.now());
      // The browser removes the GPS data from the photo itself; it sends the position separately, to be kept for the caption.
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      if (url.searchParams.get('lat') && url.searchParams.get('lon') && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0)) {
        db.prepare('INSERT OR REPLACE INTO upload_geo (file, lat, lon) VALUES (?, ?, ?)').run(file, Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6);
      }
      fileHash[file] = h;
      byHash.set(h, file);
      saveHashes();
      lib.invalidate();
      audit(me, 'upload', file, ip);
      return U.sendJson(res, 201, { id: lib.idFor('upload', file), name: file });
    }

    // Rotation and reaction (heart, thumbs up, thumbs down) of one photo. Frame accounts may set them too: it is done on the frame.
    if (m === 'PUT' && p === '/api/photo-meta') {
      need(ALL);
      const b = await parseBody(req);
      const id = String(b.id || '');
      if (!lib.resolve(id)) throw U.httpError(404, 'not_found');
      const cur = db.prepare('SELECT rotation, reaction FROM photo_meta WHERE id = ?').get(id) || { rotation: 0, reaction: null };
      let { rotation, reaction } = cur;
      if (b.rot !== undefined) {
        if (![0, 90, 180, 270].includes(b.rot)) throw U.httpError(400, 'invalid_rotation');
        rotation = b.rot;
      }
      if (b.react !== undefined) {
        if (b.react !== null && !['heart', 'up', 'down'].includes(b.react)) throw U.httpError(400, 'invalid_reaction');
        reaction = b.react;
      }
      if (!rotation && !reaction) db.prepare('DELETE FROM photo_meta WHERE id = ?').run(id);
      else db.prepare('INSERT OR REPLACE INTO photo_meta (id, rotation, reaction, by, at) VALUES (?, ?, ?, ?, ?)').run(id, rotation, reaction, me.name, Date.now());
      return U.sendJson(res, 200, { ok: true, rot: rotation, react: reaction });
    }

    // A caption typed in by hand: city, country and year, for one photo or for a list of photos (a whole folder). It is kept in the
    // database; the photo file is never changed (a cloud sync would overwrite it anyway). All three empty removes the caption.
    if (m === 'PUT' && p === '/api/photo-caption') {
      need(MEDIA);
      const b = await parseBody(req);
      const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(String).slice(0, 1000);
      const text = (v) => {
        if (v === undefined || v === null || v === '') return '';
        if (typeof v !== 'string') throw U.httpError(400, 'invalid_caption');
        return v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 60);
      };
      const city = text(b.city);
      const country = text(b.country);
      let year = null;
      if (b.year !== undefined && b.year !== null && b.year !== '') {
        year = Number(b.year);
        if (!Number.isInteger(year) || year < 1800 || year > 2100) throw U.httpError(400, 'invalid_year');
      }
      const known = ids.filter((id) => lib.resolve(id));
      if (!known.length) throw U.httpError(404, 'not_found');
      const put = db.prepare('INSERT OR REPLACE INTO photo_caption (id, city, country, year, by, at) VALUES (?, ?, ?, ?, ?, ?)');
      const del = db.prepare('DELETE FROM photo_caption WHERE id = ?');
      db.exec('BEGIN');
      try {
        for (const id of known) { if (!city && !country && year === null) del.run(id); else put.run(id, city, country, year, me.name, Date.now()); }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      audit(me, 'photo_caption', `${known.length} photo${known.length === 1 ? '' : 's'}`, ip);
      return U.sendJson(res, 200, { ok: true, changed: known.length });
    }

    if (m === 'PUT' && p === '/api/favorite') {
      need(MEDIA);
      const b = await parseBody(req);
      const id = String(b.id || '');
      if (!lib.resolve(id)) throw U.httpError(404, 'not_found');
      if (b.on) db.prepare('INSERT OR REPLACE INTO favorites (id, by, at) VALUES (?, ?, ?)').run(id, me.name, Date.now());
      else db.prepare('DELETE FROM favorites WHERE id = ?').run(id);
      audit(me, b.on ? 'favorite_on' : 'favorite_off', id.slice(0, 80), ip);
      return U.sendJson(res, 200, { ok: true, fav: !!b.on });
    }

    const del = p.match(/^\/api\/photos\/(.+)$/);
    if (m === 'DELETE' && del) {
      need(MEDIA);
      const id = decodeURIComponent(del[1]);
      const hit = lib.resolve(id);
      if (!hit) throw U.httpError(404, 'not_found');
      // Photos in the library folder belong to Jottacloud; the frame never deletes them.
      if (hit.source !== 'upload') throw U.httpError(403, 'library_read_only');
      const file = path.basename(hit.abs);
      if (me.role === 'family' && uploaderOf(file)?.user_id !== me.id) throw U.httpError(403, 'forbidden');
      ensureHashes();
      rmQuiet(thumbPath(hit, id));
      fs.unlinkSync(hit.abs);
      if (byHash.get(fileHash[file]) === file) byHash.delete(fileHash[file]);
      delete fileHash[file];
      saveHashes();
      db.prepare('DELETE FROM uploads WHERE file = ?').run(file);
      db.prepare('DELETE FROM upload_geo WHERE file = ?').run(file);
      db.prepare('DELETE FROM favorites WHERE id = ?').run(id);
      db.prepare('DELETE FROM photo_meta WHERE id = ?').run(id);
      db.prepare('DELETE FROM photo_caption WHERE id = ?').run(id);
      lib.invalidate();
      audit(me, 'delete_photo', file, ip);
      return U.sendJson(res, 200, { ok: true });
    }
    if (m === 'DELETE' && p === '/api/uploads') {
      need(ADMIN);
      // Removes every photo added from phones (never touches the Jottacloud folder).
      ensureHashes();
      let deleted = 0;
      for (const file of fs.readdirSync(uploadsDir)) {
        if (!IMG.test(file)) continue;
        const id = lib.idFor('upload', file);
        const hit = lib.resolve(id);
        if (hit) rmQuiet(thumbPath(hit, id));
        rmQuiet(path.join(uploadsDir, file));
        deleted++;
      }
      fileHash = {};
      byHash = new Map();
      saveHashes();
      db.prepare('DELETE FROM uploads').run();
      db.prepare('DELETE FROM upload_geo').run();
      db.prepare("DELETE FROM favorites WHERE id LIKE 'upload~%'").run();
      db.prepare("DELETE FROM photo_meta WHERE id LIKE 'upload~%'").run();
      db.prepare("DELETE FROM photo_caption WHERE id LIKE 'upload~%'").run();
      lib.invalidate();
      audit(me, 'delete_all_uploads', `${deleted} photos`, ip);
      return U.sendJson(res, 200, { deleted });
    }


    // ---- guest links and the approval inbox (admin)
    if (m === 'GET' && p === '/api/invites') {
      need(ADMIN);
      const now = Date.now();
      return U.sendJson(res, 200, db.prepare('SELECT id, label, created_by AS createdBy, created_at AS createdAt, expires_at AS expiresAt, max_files AS maxFiles, used, revoked FROM invites ORDER BY created_at DESC LIMIT 100')
        .all().map((r) => ({ ...r, revoked: !!r.revoked, active: !r.revoked && r.expiresAt > now && r.used < r.maxFiles })));
    }
    if (m === 'POST' && p === '/api/invites') {
      need(ADMIN);
      const b = await parseBody(req);
      const label = String(b.label || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
      if (!label) throw U.httpError(400, 'invalid_label');
      const days = Math.min(30, Math.max(1, Math.round(Number(b.days) || 7)));
      const maxFiles = Math.min(200, Math.max(1, Math.round(Number(b.maxFiles) || 50)));
      const token = crypto.randomBytes(24).toString('base64url');
      const id = crypto.randomBytes(6).toString('hex');
      db.prepare('INSERT INTO invites (id, token_hash, label, created_by, created_at, expires_at, max_files) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, sha(token), label, me.name, Date.now(), Date.now() + days * 86400000, maxFiles);
      audit(me, 'invite_create', `${label}, ${days} days, ${maxFiles} photos`, ip);
      return U.sendJson(res, 201, { id, token, path: `/g/${token}` }); // the token is shown only now, the server keeps just its hash
    }
    const im = p.match(/^\/api\/invites\/(\w+)$/);
    if (m === 'DELETE' && im) {
      need(ADMIN);
      const r = db.prepare('UPDATE invites SET revoked = 1 WHERE id = ?').run(im[1]);
      if (!r.changes) throw U.httpError(404, 'not_found');
      audit(me, 'invite_revoke', im[1], ip);
      return U.sendJson(res, 200, { ok: true });
    }
    if (m === 'GET' && p === '/api/pending') {
      need(ADMIN);
      return U.sendJson(res, 200, db.prepare('SELECT id, label, guest, size, taken, at FROM pending ORDER BY at').all());
    }
    const pv = p.match(/^\/pending\/(\w+)$/);
    if (m === 'GET' && pv) {
      need(ADMIN);
      const row = db.prepare('SELECT file FROM pending WHERE id = ?').get(pv[1]);
      if (!row) throw U.httpError(404, 'not_found');
      return sendFile(res, path.join(pendingDir, row.file), { 'Cache-Control': 'private, max-age=3600' });
    }
    function approvePending(row) {
      ensureHashes();
      const src = path.join(pendingDir, row.file);
      if (byHash.has(row.hash) && fs.existsSync(path.join(uploadsDir, byHash.get(row.hash)))) { rmQuiet(src); db.prepare('DELETE FROM pending WHERE id = ?').run(row.id); return false; }
      const kind = path.extname(row.file).slice(1);
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const file = `${stamp}-${crypto.randomBytes(3).toString('hex')}-${U.safeName(row.label)}.${kind}`;
      fs.renameSync(src, path.join(uploadsDir, file));
      if (row.taken && row.taken > Date.UTC(1990, 0, 1) && row.taken < Date.now() + 86400000) {
        try { fs.utimesSync(path.join(uploadsDir, file), row.taken / 1000, row.taken / 1000); } catch { /* keep time */ }
      }
      db.prepare('INSERT OR REPLACE INTO uploads (file, user_id, user_name, at) VALUES (?, NULL, ?, ?)').run(file, `${row.guest || 'Guest'} · ${row.label}`.slice(0, 80), Date.now());
      fileHash[file] = row.hash;
      byHash.set(row.hash, file);
      db.prepare('DELETE FROM pending WHERE id = ?').run(row.id);
      return true;
    }
    const pa = p.match(/^\/api\/pending\/(\w+)\/approve$/);
    if (m === 'POST' && (pa || p === '/api/pending/approve-all')) {
      need(ADMIN);
      const rows = pa ? [db.prepare('SELECT * FROM pending WHERE id = ?').get(pa[1])].filter(Boolean) : db.prepare('SELECT * FROM pending ORDER BY at').all();
      if (pa && !rows.length) throw U.httpError(404, 'not_found');
      let approved = 0;
      for (const r of rows) if (approvePending(r)) approved++;
      saveHashes();
      lib.invalidate();
      audit(me, 'pending_approve', `${approved} of ${rows.length}`, ip);
      return U.sendJson(res, 200, { approved, skipped: rows.length - approved });
    }
    const pr = p.match(/^\/api\/pending\/(\w+)$/);
    if (m === 'DELETE' && (pr || p === '/api/pending')) {
      need(ADMIN);
      const rows = pr ? [db.prepare('SELECT * FROM pending WHERE id = ?').get(pr[1])].filter(Boolean) : db.prepare('SELECT * FROM pending').all();
      if (pr && !rows.length) throw U.httpError(404, 'not_found');
      for (const r of rows) { rmQuiet(path.join(pendingDir, r.file)); db.prepare('DELETE FROM pending WHERE id = ?').run(r.id); }
      audit(me, 'pending_reject', `${rows.length} photos`, ip);
      return U.sendJson(res, 200, { rejected: rows.length });
    }

    if (m === 'GET' && p === '/api/calendar') {
      need(ALL);
      if (!settings.get().calendar.enabled) throw U.httpError(404, 'not_found');
      const f = url.searchParams.get('from');
      const t = url.searchParams.get('to');
      const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
      if (!ok(f) || !ok(t)) throw U.httpError(400, 'invalid_range');
      const [fy, fm, fd] = f.split('-').map(Number);
      const [ty, tm, td] = t.split('-').map(Number);
      const fromMs = calendar.dayStartMs(fy, fm, fd);
      const toMs = calendar.dayStartMs(ty, tm, td);
      if (!(toMs > fromMs) || toMs - fromMs > 70 * 86400000) throw U.httpError(400, 'invalid_range');
      return U.sendJson(res, 200, { tz: calendar.zone, ...(await calendar.events(fromMs, toMs)) });
    }
    if (m === 'GET' && p === '/api/folders') {
      need(ADMIN);
      const f = new Map();
      for (const x of lib.all()) if (x.source === 'library') f.set(topFolder(x), (f.get(topFolder(x)) || 0) + 1);
      return U.sendJson(res, 200, { uploads: lib.all().filter((x) => x.source === 'upload').length, folders: [...f].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name)) });
    }
    if (m === 'GET' && p === '/api/duplicates') {
      need(ADMIN);
      dates.enrich().catch(() => {});
      return U.sendJson(res, 200, findDuplicates().map((d) => ({
        upload: { id: d.upload.id, name: d.upload.name, by: uploaderOf(d.upload.name)?.user_name || null },
        library: { id: d.library.id, name: d.library.name, folder: d.library.folder },
      })));
    }
    if (m === 'DELETE' && p === '/api/duplicates') {
      // Removes only the phone copies; the Jottacloud folder is never touched.
      need(ADMIN);
      ensureHashes();
      const dups = findDuplicates();
      for (const d of dups) {
        const file = path.basename(d.upload.name);
        const hit = lib.resolve(d.upload.id);
        if (hit) rmQuiet(thumbPath(hit, d.upload.id));
        rmQuiet(path.join(uploadsDir, file));
        if (byHash.get(fileHash[file]) === file) byHash.delete(fileHash[file]);
        delete fileHash[file];
        db.prepare('DELETE FROM uploads WHERE file = ?').run(file);
        db.prepare('DELETE FROM upload_geo WHERE file = ?').run(file);
        db.prepare('DELETE FROM favorites WHERE id = ?').run(d.upload.id);
        db.prepare('DELETE FROM photo_meta WHERE id = ?').run(d.upload.id);
        db.prepare('DELETE FROM photo_caption WHERE id = ?').run(d.upload.id);
      }
      saveHashes();
      lib.invalidate();
      audit(me, 'delete_duplicates', `${dups.length} phone copies`, ip);
      return U.sendJson(res, 200, { deleted: dups.length });
    }

    // ---- management
    if (m === 'GET' && p === '/api/status') { need(ADMIN); return U.sendJson(res, 200, status()); }
    if (m === 'POST' && p === '/api/rescan') {
      need(ADMIN);
      lib.invalidate();
      const removed = cleanThumbs();
      audit(me, 'rescan', `${removed} old thumbnails removed`, ip);
      return U.sendJson(res, 200, status());
    }
    if (m === 'GET' && p === '/api/settings') { need(ADMIN); return U.sendJson(res, 200, settings.get()); }
    if (m === 'PUT' && p === '/api/settings') {
      need(ADMIN);
      const s = settings.set(await parseBody(req));
      calendar.forget();
      audit(me, 'settings', JSON.stringify({ ...s, calendar: { enabled: s.calendar.enabled, feeds: s.calendar.feeds.length } }), ip); // feed addresses can be secret: not logged
      return U.sendJson(res, 200, s);
    }

    // ---- users, sessions, audit
    if (m === 'GET' && p === '/api/users') { need(ADMIN); return U.sendJson(res, 200, auth.listUsers()); }
    if (m === 'POST' && p === '/api/users') {
      need(ADMIN);
      const b = await parseBody(req);
      if (me.role !== 'owner' && !LOWER.includes(b.role)) throw U.httpError(403, 'forbidden');
      const u = await auth.createUser({ name: b.name, role: b.role, password: b.password, by: me.name });
      audit(me, 'user_create', `${u.name} (${u.role})`, ip);
      return U.sendJson(res, 201, u);
    }
    const um = p.match(/^\/api\/users\/([\w]+)$/);
    if (m === 'PATCH' && um) {
      need(ADMIN);
      const target = auth.getUser(um[1]);
      if (!target) throw U.httpError(404, 'not_found');
      const b = await parseBody(req);
      if (me.role !== 'owner' && (!LOWER.includes(target.role) || (b.role !== undefined && !LOWER.includes(b.role)))) throw U.httpError(403, 'forbidden');
      if (target.id === me.id && (b.role !== undefined || b.active !== undefined)) throw U.httpError(409, 'own_account');
      const u = await auth.updateUser(target.id, { role: b.role, active: b.active, password: b.password, album: b.album, view: b.view });
      audit(me, 'user_update', `${u.name}: ${[b.role !== undefined && `role ${u.role}`, b.active !== undefined && (u.active ? 'enabled' : 'disabled'), b.password !== undefined && 'new password', (b.album !== undefined || b.view !== undefined) && 'photo selection'].filter(Boolean).join(', ')}`, ip);
      return U.sendJson(res, 200, u);
    }

    if (m === 'GET' && p === '/api/sessions') {
      const list = auth.listSessions(ADMIN.includes(me.role) ? null : me.id);
      return U.sendJson(res, 200, list.map((s) => ({ ...s, current: s.id === sess.sid })));
    }
    const sm = p.match(/^\/api\/sessions\/([\w]+)$/);
    if (m === 'DELETE' && sm) {
      const owner = auth.sessionOwner(sm[1]);
      if (!owner) throw U.httpError(404, 'not_found');
      const targetUser = auth.getUser(owner);
      const allowed = owner === me.id || me.role === 'owner' || (me.role === 'admin' && targetUser.role !== 'owner');
      if (!allowed) throw U.httpError(403, 'forbidden');
      auth.revoke(sm[1]);
      audit(me, 'session_revoke', targetUser.name, ip);
      return U.sendJson(res, 200, { ok: true });
    }

    if (m === 'GET' && p === '/api/audit') {
      need(ADMIN);
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
      return U.sendJson(res, 200, db.prepare('SELECT id, at, user_name AS user, role, ip, action, detail FROM audit ORDER BY id DESC LIMIT ?').all(limit));
    }

    throw U.httpError(404, 'not_found');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.destroy();
      const status = e.status || 500;
      if (status === 500) console.error('[frame]', e);
      U.sendJson(res, status, { error: e.code || 'server_error' });
    });
  });

  const timers = [];
  return {
    server,
    cfg,
    db,
    listen: async () => {
      await ready;
      timers.push(setInterval(() => { try { cleanThumbs(); } catch { /* try again tomorrow */ } }, 24 * 3600 * 1000));
      timers.forEach((t) => t.unref());
      return new Promise((r) => server.listen(cfg.port, env('FRAME_LISTEN', '0.0.0.0'), () => r(server.address().port)));
    },
    close: () => new Promise((r) => { timers.forEach(clearInterval); server.close(() => { db.close(); r(); }); }),
  };
}

if (require.main === module) {
  const app = createApp();
  app.listen().then((port) => console.log(`[frame] v${pkg.version} listening on :${port}, library: ${app.cfg.libraryDir}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => app.close().then(() => process.exit(0)));
}

module.exports = { createApp, ROLES };
