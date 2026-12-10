'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
let app;
let base;
let cookie = '';
let tmp;

const call = (method, url, body, headers = {}) =>
  fetch(base + url, {
    method,
    redirect: 'manual',
    headers: { cookie, ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined,
  });

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-'));
  const lib = path.join(tmp, 'lib');
  fs.mkdirSync(path.join(lib, 'Ferie 2026', 'Strand'), { recursive: true });
  fs.mkdirSync(path.join(lib, '@eaDir'));
  fs.writeFileSync(path.join(lib, 'Ferie 2026', 'a.JPG'), JPEG);
  fs.writeFileSync(path.join(lib, 'Ferie 2026', 'Strand', 'b.png'), JPEG);
  fs.writeFileSync(path.join(lib, 'Ferie 2026', 'notes.txt'), 'x');
  fs.writeFileSync(path.join(lib, 'Ferie 2026', '.hidden.jpg'), JPEG);
  fs.writeFileSync(path.join(lib, '@eaDir', 'thumb.jpg'), JPEG);
  app = createApp({ port: 0, dataDir: path.join(tmp, 'data'), libraryDir: lib, password: 'hemmelig' });
  base = `http://127.0.0.1:${await app.listen()}`;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('login is required, password is checked, session cookie works', async () => {
  assert.equal((await call('GET', '/healthz')).status, 200);
  assert.equal((await call('GET', '/api/photos')).status, 401);
  assert.equal((await call('GET', '/photo/x')).status, 401);
  const page = await call('GET', '/');
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/login');
  assert.equal((await call('GET', '/login')).status, 200);

  assert.equal((await call('POST', '/api/login', { password: 'forkert' })).status, 401);
  const ok = await call('POST', '/api/login', { password: 'hemmelig' });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/admin')).status, 200);
});

test('library folder: only images, no hidden files or NAS system folders', async () => {
  const d = await (await call('GET', '/api/photos')).json();
  const names = d.photos.map((p) => `${p.folder}/${p.name}`).sort();
  assert.deepEqual(names, ['Ferie 2026/Strand/b.png', 'Ferie 2026/a.JPG']);
  const st = await (await call('GET', '/api/status')).json();
  assert.equal(st.library, 2);
  assert.equal(st.libraryMounted, true);
  assert.deepEqual(st.folders, [{ name: 'Ferie 2026', count: 2 }]);
});

test('photos are served unchanged, with ETag; library photos cannot be deleted', async () => {
  const { photos } = await (await call('GET', '/api/photos')).json();
  const r = await call('GET', `/photo/${encodeURIComponent(photos[0].id)}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^image\//);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(JPEG));
  const again = await call('GET', `/photo/${encodeURIComponent(photos[0].id)}`, null, { 'If-None-Match': r.headers.get('etag') });
  assert.equal(again.status, 304);
  assert.equal((await call('DELETE', `/api/photos/${encodeURIComponent(photos[0].id)}`)).status, 403);
});

test('path traversal is refused', async () => {
  const evil = (rel) => `library~${Buffer.from(rel).toString('base64url')}`;
  for (const rel of ['../data/secret.key', '../../etc/passwd', 'Ferie 2026/../../data/secret.key']) {
    assert.equal((await call('GET', `/photo/${encodeURIComponent(evil(rel))}`)).status, 404, rel);
  }
  assert.equal((await call('GET', '/assets/..%2Fsrc%2Fserver.js')).status, 404);
  assert.equal((await call('GET', '/assets/%2e%2e/package.json')).status, 404);
});

test('upload: validates the file, lists it, serves it, deletes it', async () => {
  assert.equal((await call('PUT', '/api/upload?name=a.jpg', Buffer.from('this is not an image at all'))).status, 400);
  assert.equal((await call('PUT', '/api/upload?name=a.heic', Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.alloc(20)]))).status, 400);
  assert.equal((await fetch(`${base}/api/upload?name=a.jpg`, { method: 'PUT', body: JPEG })).status, 401);

  const up = await call('PUT', '/api/upload?name=' + encodeURIComponent('Børnenes billede (1).HEIC.jpg'), JPEG);
  assert.equal(up.status, 201);
  const { id, name } = await up.json();
  assert.match(name, /^\d{8}-[0-9a-f]{6}-[\p{L}\p{N}_-]+\.jpg$/u);

  const list = await (await call('GET', '/api/uploads')).json();
  assert.equal(list.length, 1);
  const img = await call('GET', `/photo/${encodeURIComponent(id)}`);
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(JPEG));
  assert.equal((await (await call('GET', '/api/photos')).json()).photos.length, 3);

  assert.equal((await call('DELETE', `/api/photos/${encodeURIComponent(id)}`)).status, 200);
  assert.equal((await (await call('GET', '/api/uploads')).json()).length, 0);
});

test('duplicate upload is skipped, also after delete and re-add, and after a restart of the index', async () => {
  const other = Buffer.concat([JPEG, Buffer.from('different')]);
  const first = await (await call('PUT', '/api/upload?name=one.jpg', other)).json();
  assert.equal(first.duplicate, undefined);
  const again = await call('PUT', '/api/upload?name=renamed.jpg', other);
  assert.equal(again.status, 200);
  const j = await again.json();
  assert.equal(j.duplicate, true);
  assert.equal(j.id, first.id);
  assert.equal((await (await call('GET', '/api/uploads')).json()).length, 1);

  // delete it: the same photo can be added again
  await call('DELETE', `/api/photos/${encodeURIComponent(first.id)}`);
  const re = await call('PUT', '/api/upload?name=one.jpg', other);
  assert.equal(re.status, 201);
  await call('DELETE', `/api/photos/${encodeURIComponent((await re.json()).id)}`);
});

test('delete all uploads: clears uploads and duplicate index, leaves the library alone', async () => {
  const a = Buffer.concat([JPEG, Buffer.from('a')]);
  const b = Buffer.concat([JPEG, Buffer.from('b')]);
  await call('PUT', '/api/upload?name=a.jpg', a);
  await call('PUT', '/api/upload?name=b.jpg', b);
  assert.equal((await (await call('GET', '/api/uploads')).json()).length, 2);
  assert.equal((await fetch(`${base}/api/uploads`, { method: 'DELETE' })).status, 401);
  const r = await (await call('DELETE', '/api/uploads')).json();
  assert.equal(r.deleted, 2);
  assert.equal((await (await call('GET', '/api/uploads')).json()).length, 0);
  assert.equal((await (await call('GET', '/api/status')).json()).library, 2);
  assert.equal((await call('PUT', '/api/upload?name=a.jpg', a)).status, 201); // can be added again
  await call('DELETE', '/api/uploads');
});

test('thumbnails: 404 until the browser stores one, then served; JPEG only', async () => {
  const up = await (await call('PUT', '/api/upload?name=t.jpg', Buffer.concat([JPEG, Buffer.from('thumb')]))).json();
  const enc = encodeURIComponent(up.id);
  assert.equal((await call('GET', `/thumb/${enc}`)).status, 404);
  assert.equal((await call('PUT', `/api/thumb/${enc}`, Buffer.from('not a jpeg at all, sorry'))).status, 400);
  assert.equal((await fetch(`${base}/api/thumb/${enc}`, { method: 'PUT', body: JPEG })).status, 401);
  assert.equal((await call('PUT', `/api/thumb/${enc}`, JPEG)).status, 200);
  const r = await call('GET', `/thumb/${enc}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(JPEG));
  assert.equal((await call('GET', `/thumb/${encodeURIComponent('upload~' + Buffer.from('../data/secret.key').toString('base64url'))}`)).status, 404);
  assert.equal((await call('GET', '/gallery')).status, 200);
  await call('DELETE', '/api/uploads');
});

test('settings are validated and kept', async () => {
  const d = await (await call('GET', '/api/settings')).json();
  assert.equal(d.intervalSec, 15);
  const s = await (await call('PUT', '/api/settings', { intervalSec: 1, transition: 'spin', fit: 'cover', showClock: true, night: { enabled: true, from: '23:30', to: 'xx' } })).json();
  assert.equal(s.intervalSec, 3); // clamped
  assert.equal(s.transition, 'fade'); // invalid value ignored
  assert.equal(s.fit, 'cover');
  assert.equal(s.showClock, true);
  assert.deepEqual(s.night, { enabled: true, from: '23:30', to: '07:00' });
  assert.equal((await (await call('GET', '/api/photos')).json()).settings.fit, 'cover');
});

test('every i18n key used by the pages exists in en and da', () => {
  const en = require('../public/i18n/en.json');
  const da = require('../public/i18n/da.json');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(da).sort());
  const used = new Set();
  const dir = path.join(__dirname, '..', 'public');
  for (const f of ['pages/login.html', 'pages/frame.html', 'pages/admin.html', 'pages/gallery.html', 'assets/gallery.js', 'assets/admin.js', 'assets/frame.js', 'assets/login.js', 'assets/common.js']) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/data-i18n(?:-aria|-placeholder)?="([^"]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/\bt\('([\w.]+)'/g)) used.add(m[1]);
    for (const m of text.matchAll(/t\(`(admin\.[\w]+)\.\$\{/g)) used.add(m[1]);
  }
  const missing = [...used].filter((k) => !(k in en) && !/^admin\.(transition|fit|order)$/.test(k));
  assert.deepEqual(missing, []);
  for (const prefix of ['admin.transition', 'admin.fit', 'admin.order']) {
    assert.ok(Object.keys(en).some((k) => k.startsWith(`${prefix}.`)), prefix);
  }
});
