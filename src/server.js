'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const U = require('./util');
const { createAuth } = require('./auth');
const { createSettings } = require('./settings');
const { createLibrary } = require('./library');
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

function createApp(opts = {}) {
  const cfg = {
    port: Number(opts.port ?? process.env.PORT ?? 3000),
    dataDir: opts.dataDir || process.env.DATA_DIR || path.join(process.cwd(), 'data'),
    libraryDir: opts.libraryDir ?? process.env.LIBRARY_DIR ?? '/photos',
    password: opts.password ?? process.env.FRAME_PASSWORD ?? '',
    publicDir: path.join(__dirname, '..', 'public'),
  };
  const uploadsDir = path.join(cfg.dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  // Password: from FRAME_PASSWORD, otherwise generated once and kept in the data volume.
  let password = cfg.password;
  if (!password) {
    const f = path.join(cfg.dataDir, 'initial-password.txt');
    try { password = fs.readFileSync(f, 'utf8').trim(); } catch { /* first start */ }
    if (!password) {
      password = crypto.randomBytes(9).toString('base64url');
      fs.writeFileSync(f, `${password}\n`, { mode: 0o600 });
      console.log(`[frame] FRAME_PASSWORD is not set. Generated password: ${password} (saved in ${f})`);
    }
  }
  // Cookie signing key, kept in the data volume so logins survive restarts.
  const keyFile = path.join(cfg.dataDir, 'secret.key');
  let secret;
  try { secret = fs.readFileSync(keyFile); } catch {
    secret = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, secret, { mode: 0o600 });
  }

  const auth = createAuth({ password, secret });
  const settings = createSettings(cfg.dataDir);
  const lib = createLibrary({ uploadsDir, libraryDir: cfg.libraryDir });
  const loginLimit = U.limiter(10, 10 * 60 * 1000);

  const secure = (req) => req.headers['x-forwarded-proto'] === 'https';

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

  function servePhoto(req, res, id) {
    const hit = lib.resolve(id);
    if (!hit) throw U.httpError(404, 'not_found');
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

  function status() {
    const list = lib.all();
    const folders = new Map();
    let newest = 0;
    for (const p of list) {
      if (p.source === 'library') {
        const top = p.folder.split('/')[0] || '/';
        folders.set(top, (folders.get(top) || 0) + 1);
      }
      if (p.mtime > newest) newest = p.mtime;
    }
    return {
      version: pkg.version,
      total: list.length,
      uploads: list.filter((p) => p.source === 'upload').length,
      library: list.filter((p) => p.source === 'library').length,
      libraryMounted: lib.libraryMounted(),
      newest: newest || null,
      folders: [...folders].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 40),
    };
  }

  async function handle(req, res) {
    headers(res);
    const url = new URL(req.url, 'http://frame');
    const p = url.pathname;
    const m = req.method;
    const ip = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;

    // ---- public
    if (m === 'GET' && p === '/healthz') return U.sendJson(res, 200, { ok: true, version: pkg.version });
    if (m === 'GET' && p === '/login') return sendFile(res, path.join(cfg.publicDir, 'pages', 'login.html'), { 'Cache-Control': 'no-cache' });
    if (m === 'GET' && p === '/favicon.ico') { res.writeHead(302, { Location: '/brand/SAEM_ikon_navy.svg' }); return res.end(); }
    const st = p.match(/^\/(assets|i18n|brand|fonts)\/([^/]+)$/);
    if (m === 'GET' && st) return serveStatic(res, st[1], decodeURIComponent(st[2]));

    if (m === 'POST' && p === '/api/login') {
      if (loginLimit.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
      const body = await U.readJson(req);
      if (!auth.checkPassword(body.password)) { loginLimit.fail(ip); throw U.httpError(401, 'wrong_password'); }
      loginLimit.reset(ip);
      res.setHeader('Set-Cookie', `${auth.cookieName}=${auth.makeToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${auth.maxAge}${secure(req) ? '; Secure' : ''}`);
      return U.sendJson(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/logout') {
      res.setHeader('Set-Cookie', `${auth.cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return U.sendJson(res, 200, { ok: true });
    }

    // ---- everything below needs the login
    const authed = auth.verify(req.headers.cookie);
    if (m === 'GET' && (p === '/' || p === '/admin')) {
      if (!authed) { res.writeHead(302, { Location: '/login' }); return res.end(); }
      return sendFile(res, path.join(cfg.publicDir, 'pages', p === '/' ? 'frame.html' : 'admin.html'), { 'Cache-Control': 'no-cache' });
    }
    if (!authed) throw U.httpError(401, 'unauthorized');

    if (m === 'GET' && p.startsWith('/photo/')) return servePhoto(req, res, decodeURIComponent(p.slice(7)));

    if (m === 'GET' && p === '/api/photos') {
      return U.sendJson(res, 200, {
        version: pkg.version,
        settings: settings.get(),
        photos: lib.all().map(({ id, name, folder, mtime }) => ({ id, name, folder, mtime })),
      });
    }
    if (m === 'GET' && p === '/api/status') return U.sendJson(res, 200, status());
    if (m === 'POST' && p === '/api/rescan') { lib.invalidate(); return U.sendJson(res, 200, status()); }
    if (m === 'GET' && p === '/api/settings') return U.sendJson(res, 200, settings.get());
    if (m === 'PUT' && p === '/api/settings') return U.sendJson(res, 200, settings.set(await U.readJson(req)));

    if (m === 'GET' && p === '/api/uploads') {
      return U.sendJson(res, 200, lib.all().filter((x) => x.source === 'upload').sort((a, b) => b.mtime - a.mtime).slice(0, 500));
    }
    if (m === 'PUT' && p === '/api/upload') {
      const buf = await U.readBody(req, UPLOAD_MAX);
      const kind = U.imageKind(buf);
      if (!kind) throw U.httpError(400, 'invalid_image');
      const d = new Date();
      const stamp = d.toISOString().slice(0, 10).replace(/-/g, '');
      const file = `${stamp}-${crypto.randomBytes(3).toString('hex')}-${U.safeName(url.searchParams.get('name'))}.${kind}`;
      fs.writeFileSync(path.join(uploadsDir, file), buf);
      lib.invalidate();
      return U.sendJson(res, 201, { id: lib.idFor('upload', file), name: file });
    }
    const del = p.match(/^\/api\/photos\/(.+)$/);
    if (m === 'DELETE' && del) {
      const hit = lib.resolve(decodeURIComponent(del[1]));
      if (!hit) throw U.httpError(404, 'not_found');
      // Photos in the library folder belong to Jottacloud; the frame never deletes them.
      if (hit.source !== 'upload') throw U.httpError(403, 'library_read_only');
      fs.unlinkSync(hit.abs);
      lib.invalidate();
      return U.sendJson(res, 200, { ok: true });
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

  return {
    server,
    cfg,
    listen: () => new Promise((r) => server.listen(cfg.port, '0.0.0.0', () => r(server.address().port))),
    close: () => new Promise((r) => server.close(r)),
  };
}

if (require.main === module) {
  const app = createApp();
  app.listen().then((port) => console.log(`[frame] v${pkg.version} listening on :${port}, library: ${app.cfg.libraryDir}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => app.close().then(() => process.exit(0)));
}

module.exports = { createApp };
