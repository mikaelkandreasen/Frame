'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');
const { exifDate, exifInfo } = require('../public/assets/exif.js');
const places = require('../src/places');
const qr = require('../public/assets/qr.js');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
const OWNER_PW = 'owner-password-1';
let app;
let base;
let tmp;
let owner = ''; // cookie of the owner

// ---- helpers
const call = (method, url, body, { cookie = owner, headers = {} } = {}) =>
  fetch(base + url, {
    method,
    redirect: 'manual',
    headers: { ...(cookie ? { cookie } : {}), ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined,
  });

async function login(name, password, url = base) {
  const r = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }) });
  return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], setCookie: r.headers.get('set-cookie') || '' };
}

async function makeUser(name, role, password = 'password-for-tests') {
  const r = await call('POST', '/api/users', { name, role, password });
  assert.equal(r.status, 201, `create ${name}`);
  return { ...(await r.json()), cookie: (await login(name, password)).cookie };
}

function jpegWithExif(dateStr) {
  const t = Buffer.alloc(64);
  t.write('MM', 0, 'latin1'); t.writeUInt16BE(42, 2); t.writeUInt32BE(8, 4);
  t.writeUInt16BE(1, 8); t.writeUInt16BE(0x8769, 10); t.writeUInt16BE(4, 12); t.writeUInt32BE(1, 14); t.writeUInt32BE(26, 18);
  t.writeUInt32BE(0, 22);
  t.writeUInt16BE(1, 26); t.writeUInt16BE(0x9003, 28); t.writeUInt16BE(2, 30); t.writeUInt32BE(20, 32); t.writeUInt32BE(44, 36);
  t.writeUInt32BE(0, 40);
  Buffer.from(`${dateStr}\0`, 'latin1').copy(t, 44);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const len = Buffer.alloc(2); len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, payload, Buffer.from([0xff, 0xda]), Buffer.alloc(100, 1)]);
}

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
  app = createApp({ port: 0, dataDir: path.join(tmp, 'data'), libraryDir: lib, password: OWNER_PW, heicConverter: 'none' });
  base = `http://127.0.0.1:${await app.listen()}`;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// ---------------------------------------------------------------------------------------------------------------
test('first start creates the owner from FRAME_PASSWORD; login works; sessions last by role', async () => {
  assert.equal((await call('GET', '/healthz', null, { cookie: '' })).status, 200);
  assert.equal((await call('GET', '/api/photos', null, { cookie: '' })).status, 401);
  assert.equal((await call('GET', '/photo/x', null, { cookie: '' })).status, 401);
  const page = await call('GET', '/', null, { cookie: '' });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/login');

  assert.equal((await login('owner', 'forkert')).status, 401);
  assert.equal((await login('nobody', OWNER_PW)).status, 401);
  const ok = await login('owner', OWNER_PW);
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /HttpOnly/);
  assert.match(ok.setCookie, /SameSite=Lax/);
  assert.match(ok.setCookie, /Max-Age=604800/); // owner: 7 days
  owner = ok.cookie;
  assert.deepEqual(await (await call('GET', '/api/me')).json(), { id: (await (await call('GET', '/api/me')).json()).id, name: 'owner', role: 'owner' });
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/admin')).status, 200);
});

test('passwords are stored with scrypt, never as plain text or a plain hash', () => {
  const rows = app.db.prepare('SELECT pw_hash FROM users').all();
  assert.ok(rows.length >= 1);
  for (const r of rows) assert.match(r.pw_hash, /^scrypt\$32768\$8\$1\$[\w+/=]+\$[\w+/=]+$/);
  assert.ok(!rows.some((r) => r.pw_hash.includes(OWNER_PW)));
});

test('library folder: only images, no hidden files or NAS system folders', async () => {
  const d = await (await call('GET', '/api/photos')).json();
  const names = d.photos.map((p) => `${p.folder}/${p.name}`).sort();
  assert.deepEqual(names, ['Ferie 2026/Strand/b.png', 'Ferie 2026/a.JPG']);
  const st = await (await call('GET', '/api/status')).json();
  assert.equal(st.library, 2);
  assert.equal(st.libraryMounted, true);
  assert.deepEqual(st.folders, [{ name: 'Ferie 2026', count: 2 }]);
  assert.ok(st.disk.total > 0);
  assert.equal(st.sync, null);
});

test('photos are served unchanged, with ETag; library photos cannot be deleted', async () => {
  const { photos } = await (await call('GET', '/api/photos')).json();
  const r = await call('GET', `/photo/${encodeURIComponent(photos[0].id)}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^image\//);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(JPEG));
  const again = await call('GET', `/photo/${encodeURIComponent(photos[0].id)}`, null, { headers: { 'If-None-Match': r.headers.get('etag') } });
  assert.equal(again.status, 304);
  assert.equal((await call('DELETE', `/api/photos/${encodeURIComponent(photos[0].id)}`)).status, 403);
});

test('path traversal is refused', async () => {
  const evil = (rel) => `library~${Buffer.from(rel).toString('base64url')}`;
  for (const rel of ['../data/frame.db', '../../etc/passwd', 'Ferie 2026/../../data/frame.db']) {
    assert.equal((await call('GET', `/photo/${encodeURIComponent(evil(rel))}`)).status, 404, rel);
  }
  assert.equal((await call('GET', '/assets/..%2Fsrc%2Fserver.js')).status, 404);
  assert.equal((await call('GET', '/assets/%2e%2e/package.json')).status, 404);
});

test('upload: validates, records who added it and the date taken, serves, deletes', async () => {
  assert.equal((await call('PUT', '/api/upload?name=a.jpg', Buffer.from('this is not an image at all'))).status, 400);
  assert.equal((await call('PUT', '/api/upload?name=a.heic', Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.alloc(20)]))).status, 415); // no converter installed in this test app
  assert.equal((await call('PUT', '/api/upload?name=a.jpg', JPEG, { cookie: '' })).status, 401);

  const taken = Date.UTC(2020, 5, 1, 12, 0, 0);
  const up = await call('PUT', `/api/upload?name=${encodeURIComponent('Børnenes billede (1).HEIC.jpg')}&taken=${taken}`, JPEG);
  assert.equal(up.status, 201);
  const { id, name } = await up.json();
  assert.match(name, /^\d{8}-[0-9a-f]{6}-[\p{L}\p{N}_-]+\.jpg$/u);

  const list = await (await call('GET', '/api/uploads')).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].by, 'owner');
  const all = (await (await call('GET', '/api/photos')).json()).photos;
  const mine = all.find((p) => p.id === id);
  assert.equal(mine.date, taken); // date taken is kept as the file date
  assert.equal(mine.by, 'owner');
  const img = await call('GET', `/photo/${encodeURIComponent(id)}`);
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(JPEG));

  assert.equal((await call('DELETE', `/api/photos/${encodeURIComponent(id)}`)).status, 200);
  assert.equal((await (await call('GET', '/api/uploads')).json()).length, 0);
});

test('duplicate upload is skipped; after a delete the photo can be added again', async () => {
  const other = Buffer.concat([JPEG, Buffer.from('different')]);
  const first = await (await call('PUT', '/api/upload?name=one.jpg', other)).json();
  const again = await call('PUT', '/api/upload?name=renamed.jpg', other);
  assert.equal(again.status, 200);
  const j = await again.json();
  assert.equal(j.duplicate, true);
  assert.equal(j.id, first.id);
  await call('DELETE', `/api/photos/${encodeURIComponent(first.id)}`);
  const re = await call('PUT', '/api/upload?name=one.jpg', other);
  assert.equal(re.status, 201);
  await call('DELETE', `/api/photos/${encodeURIComponent((await re.json()).id)}`);
});

test('thumbnails: 404 until the browser stores one, then served; cleanup removes orphans', async () => {
  const up = await (await call('PUT', '/api/upload?name=t.jpg', Buffer.concat([JPEG, Buffer.from('thumb')]))).json();
  const enc = encodeURIComponent(up.id);
  assert.equal((await call('GET', `/thumb/${enc}`)).status, 404);
  assert.equal((await call('PUT', `/api/thumb/${enc}`, Buffer.from('not a jpeg at all, sorry'))).status, 400);
  assert.equal((await call('PUT', `/api/thumb/${enc}`, JPEG, { cookie: '' })).status, 401);
  assert.equal((await call('PUT', `/api/thumb/${enc}`, JPEG)).status, 200);
  const r = await call('GET', `/thumb/${enc}`);
  assert.equal(r.status, 200);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(JPEG));
  // an orphan file in the thumbnail folder is removed by the cleanup (rescan)
  const orphan = path.join(tmp, 'data', 'thumbs', 'deadbeef.jpg');
  fs.writeFileSync(orphan, JPEG);
  await call('POST', '/api/rescan');
  assert.equal(fs.existsSync(orphan), false);
  assert.equal((await call('GET', `/thumb/${enc}`)).status, 200); // the real thumbnail stays
  await call('DELETE', '/api/uploads');
});

test('delete all uploads: clears uploads and duplicate index, leaves the library alone', async () => {
  const a = Buffer.concat([JPEG, Buffer.from('a')]);
  const b = Buffer.concat([JPEG, Buffer.from('b')]);
  await call('PUT', '/api/upload?name=a.jpg', a);
  await call('PUT', '/api/upload?name=b.jpg', b);
  assert.equal((await call('DELETE', '/api/uploads', null, { cookie: '' })).status, 401);
  const r = await (await call('DELETE', '/api/uploads')).json();
  assert.equal(r.deleted, 2);
  assert.equal((await (await call('GET', '/api/uploads')).json()).length, 0);
  assert.equal((await (await call('GET', '/api/status')).json()).library, 2);
  assert.equal((await call('PUT', '/api/upload?name=a.jpg', a)).status, 201);
  await call('DELETE', '/api/uploads');
});

test('settings are validated and kept', async () => {
  const d = await (await call('GET', '/api/settings')).json();
  assert.equal(d.intervalSec, 15);
  assert.equal(d.onThisDay, false);
  const s = await (await call('PUT', '/api/settings', { intervalSec: 1, transition: 'spin', fit: 'cover', showClock: true, onThisDay: true, night: { enabled: true, from: '23:30', to: 'xx' } })).json();
  assert.equal(s.intervalSec, 3);
  assert.equal(s.transition, 'fade');
  assert.equal(s.fit, 'cover');
  assert.equal(s.onThisDay, true);
  assert.deepEqual(s.night, { enabled: true, from: '23:30', to: '07:00' });
  assert.equal((await (await call('GET', '/api/photos')).json()).settings.fit, 'cover');
});

// ---------------------------------------------------------------------------------------------------------------
test('roles: owner, admin, family and the frame screen get exactly their permissions', async () => {
  const admin = await makeUser('Anna admin', 'admin');
  const family = await makeUser('Far', 'family');
  const viewer = await makeUser('Stuen', 'viewer');

  // sessions last by role
  const v = await login('Stuen', 'password-for-tests');
  assert.match(v.setCookie, /Max-Age=31536000/); // the frame: 365 days
  assert.match((await login('Far', 'password-for-tests')).setCookie, /Max-Age=2592000/); // family: 30 days

  // the frame screen only shows photos
  assert.equal((await call('GET', '/api/photos', null, { cookie: viewer.cookie })).status, 200);
  assert.equal((await call('GET', '/', null, { cookie: viewer.cookie })).status, 200);
  const sneak = await call('GET', '/admin', null, { cookie: viewer.cookie });
  assert.equal(sneak.status, 302);
  assert.equal(sneak.headers.get('location'), '/');
  for (const [m, u, b] of [['PUT', '/api/upload?name=x.jpg', JPEG], ['GET', '/api/status'], ['GET', '/api/users'], ['PUT', '/api/settings', { fit: 'cover' }], ['GET', '/api/audit'], ['GET', '/api/uploads']]) {
    assert.equal((await call(m, u, b, { cookie: viewer.cookie })).status, 403, `viewer ${m} ${u}`);
  }

  // family may add photos and delete their own, nothing else
  const mine = await (await call('PUT', '/api/upload?name=far.jpg', Buffer.concat([JPEG, Buffer.from('far')]), { cookie: family.cookie })).json();
  const ownersPhoto = await (await call('PUT', '/api/upload?name=owner.jpg', Buffer.concat([JPEG, Buffer.from('own')]))).json();
  const seen = await (await call('GET', '/api/uploads', null, { cookie: family.cookie })).json();
  assert.deepEqual(seen.map((p) => p.by), ['Far']); // family only sees their own uploads
  assert.equal((await call('DELETE', `/api/photos/${encodeURIComponent(ownersPhoto.id)}`, null, { cookie: family.cookie })).status, 403);
  assert.equal((await call('DELETE', `/api/photos/${encodeURIComponent(mine.id)}`, null, { cookie: family.cookie })).status, 200);
  for (const [m, u, b] of [['GET', '/api/status'], ['GET', '/api/users'], ['PUT', '/api/settings', { fit: 'cover' }], ['DELETE', '/api/uploads'], ['POST', '/api/rescan'], ['POST', '/api/users', { name: 'xx', role: 'family', password: 'long-enough-pw' }]]) {
    assert.equal((await call(m, u, b, { cookie: family.cookie })).status, 403, `family ${m} ${u}`);
  }
  assert.equal((await call('GET', '/gallery', null, { cookie: family.cookie })).status, 200);

  // admin manages settings and lower roles, but not owners or other admins
  assert.equal((await call('PUT', '/api/settings', { fit: 'smart' }, { cookie: admin.cookie })).status, 200);
  assert.equal((await call('POST', '/api/users', { name: 'Ny admin', role: 'admin', password: 'long-enough-pw' }, { cookie: admin.cookie })).status, 403);
  assert.equal((await call('POST', '/api/users', { name: 'Ny familie', role: 'family', password: 'long-enough-pw' }, { cookie: admin.cookie })).status, 201);
  const ownerId = (await (await call('GET', '/api/me')).json()).id;
  assert.equal((await call('PATCH', `/api/users/${ownerId}`, { password: 'hijack-hijack-1' }, { cookie: admin.cookie })).status, 403);
  assert.equal((await call('PATCH', `/api/users/${admin.id}`, { role: 'owner' }, { cookie: admin.cookie })).status, 403); // admins cannot promote, not even themselves

  await call('DELETE', '/api/uploads');
});

test('users: password rules, unique names, last owner, disabling and resetting end sessions', async () => {
  assert.equal((await call('POST', '/api/users', { name: 'Kort', role: 'family', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/users', { name: 'a', role: 'family', password: 'long-enough-pw' })).status, 400);
  assert.equal((await call('POST', '/api/users', { name: 'Far', role: 'family', password: 'long-enough-pw' })).status, 409);
  assert.equal((await call('POST', '/api/users', { name: 'far', role: 'family', password: 'long-enough-pw' })).status, 409); // case-insensitive
  assert.equal((await call('POST', '/api/users', { name: 'Bad', role: 'god', password: 'long-enough-pw' })).status, 400);

  const ownerId = (await (await call('GET', '/api/me')).json()).id;
  assert.equal((await call('PATCH', `/api/users/${ownerId}`, { active: false })).status, 409); // own account / last owner

  const kid = await makeUser('Barn', 'family');
  assert.equal((await call('GET', '/api/me', null, { cookie: kid.cookie })).status, 200);
  // a new password signs the user out everywhere
  assert.equal((await call('PATCH', `/api/users/${kid.id}`, { password: 'brand-new-password' })).status, 200);
  assert.equal((await call('GET', '/api/me', null, { cookie: kid.cookie })).status, 401);
  assert.equal((await login('Barn', 'password-for-tests')).status, 401);
  const again = await login('Barn', 'brand-new-password');
  assert.equal(again.status, 200);
  // a disabled user cannot sign in, and the open session stops working
  await call('PATCH', `/api/users/${kid.id}`, { active: false });
  assert.equal((await call('GET', '/api/me', null, { cookie: again.cookie })).status, 401);
  assert.equal((await login('Barn', 'brand-new-password')).status, 401);
  await call('PATCH', `/api/users/${kid.id}`, { active: true });
  assert.equal((await login('Barn', 'brand-new-password')).status, 200);

  // a second owner makes it possible to demote the first
  const second = await makeUser('Samantha', 'viewer');
  assert.equal((await call('PATCH', `/api/users/${second.id}`, { role: 'owner' })).status, 200);
  assert.equal((await call('PATCH', `/api/users/${second.id}`, { active: false })).status, 200);
  await call('PATCH', `/api/users/${second.id}`, { active: true, role: 'viewer' });
});

test('own password change needs the current password', async () => {
  const u = await makeUser('Pw test', 'family');
  assert.equal((await call('POST', '/api/me/password', { current: 'wrong', next: 'another-long-password' }, { cookie: u.cookie })).status, 403);
  assert.equal((await call('POST', '/api/me/password', { current: 'password-for-tests', next: 'short' }, { cookie: u.cookie })).status, 400);
  assert.equal((await call('POST', '/api/me/password', { current: 'password-for-tests', next: 'another-long-password' }, { cookie: u.cookie })).status, 200);
  assert.equal((await login('Pw test', 'another-long-password')).status, 200);
  assert.equal((await login('Pw test', 'password-for-tests')).status, 401);
});

test('devices: list, sign one out, admins may sign out others but not owners', async () => {
  const f = await makeUser('Enhed', 'family');
  const a = await makeUser('Enhedsadmin', 'admin');
  const list = await (await call('GET', '/api/sessions', null, { cookie: f.cookie })).json();
  assert.ok(list.length >= 1 && list.every((s) => s.name === 'Enhed')); // family only sees their own
  assert.ok(list.some((s) => s.current));
  const all = await (await call('GET', '/api/sessions')).json();
  assert.ok(new Set(all.map((s) => s.name)).size > 1);
  const ownerSession = all.find((s) => s.name === 'owner');
  assert.equal((await call('DELETE', `/api/sessions/${ownerSession.id}`, null, { cookie: a.cookie })).status, 403);
  assert.equal((await call('DELETE', `/api/sessions/${list[0].id}`, null, { cookie: a.cookie })).status, 200); // admin signs out a family device
  assert.equal((await call('GET', '/api/me', null, { cookie: f.cookie })).status, 401);
  // logout removes the session
  const l = await login('Enhedsadmin', 'password-for-tests');
  await call('POST', '/api/logout', null, { cookie: l.cookie });
  assert.equal((await call('GET', '/api/me', null, { cookie: l.cookie })).status, 401);
});

test('audit log records who did what, and is for admins only', async () => {
  const rows = await (await call('GET', '/api/audit?limit=500')).json();
  const actions = new Set(rows.map((r) => r.action));
  for (const a of ['login', 'login_fail', 'upload', 'delete_photo', 'delete_all_uploads', 'settings', 'user_create', 'user_update', 'password_change', 'session_revoke']) {
    assert.ok(actions.has(a), `audit has ${a}`);
  }
  assert.ok(rows.every((r) => !JSON.stringify(r).includes('password-for-tests')));
  const fail = rows.find((r) => r.action === 'login_fail');
  assert.ok(fail.ip);
});

test('CSRF: requests from other sites are refused, our own origin works', async () => {
  const origin = base;
  const ok = await call('PUT', '/api/settings', { fit: 'smart' }, { headers: { Origin: origin } });
  assert.equal(ok.status, 200);
  const evil = await call('PUT', '/api/settings', { fit: 'cover' }, { headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  assert.equal((await evil.json()).error, 'bad_origin');
  assert.equal((await call('PUT', '/api/settings', { fit: 'cover' }, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await call('POST', '/api/logout', null, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call('PUT', '/api/settings', { fit: 'smart' }, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
  assert.equal((await (await call('GET', '/api/settings')).json()).fit, 'smart'); // nothing was changed by the refused calls
});

// ---------------------------------------------------------------------------------------------------------------
test('EXIF: the date taken is read from JPEG files (shared parser) and used for library photos', async () => {
  assert.equal(exifDate(jpegWithExif('2019:07:14 10:30:00')), new Date(2019, 6, 14, 10, 30, 0).getTime());
  assert.equal(exifDate(jpegWithExif('0000:00:00 00:00:00')), null);
  assert.equal(exifDate(jpegWithExif('2099:01:01 00:00:00')), null); // in the future: ignored
  assert.equal(exifDate(JPEG), null);
  assert.equal(exifDate(Buffer.from('not a jpeg at all, nope')), null);
  assert.equal(exifDate(jpegWithExif('2019:07:14 10:30:00').subarray(0, 30)), null); // cut off: no crash

  const dir = path.join(app.cfg.libraryDir, 'Sommer');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'exif.jpg'), jpegWithExif('2019:07:14 10:30:00'));
  await call('POST', '/api/rescan');
  const want = new Date(2019, 6, 14, 10, 30, 0).getTime();
  let date;
  for (let i = 0; i < 40; i++) { // the dates are read in the background
    const ph = (await (await call('GET', '/api/photos')).json()).photos.find((p) => p.name === 'exif.jpg');
    date = ph.date;
    if (date === want) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(date, want);
  const other = (await (await call('GET', '/api/photos')).json()).photos.find((p) => p.name === 'a.JPG');
  assert.equal(other.date, other.mtime); // no EXIF: file date
  fs.rmSync(dir, { recursive: true });
  await call('POST', '/api/rescan');
});

test('sync status from the jotta-sync service is shown', async () => {
  const f = path.join(app.cfg.libraryDir, '.sync-status.json');
  fs.writeFileSync(f, JSON.stringify({ ok: true, at: 1700000100, lastOk: 1700000100, files: 321 }));
  const s = (await (await call('GET', '/api/status')).json()).sync;
  assert.deepEqual(s, { ok: true, at: 1700000100000, lastOk: 1700000100000, files: 321 });
  assert.equal((await (await call('GET', '/api/photos')).json()).photos.length, 2); // the status file is not a photo
  fs.rmSync(f);
});

test('every i18n key used by the pages exists in en and da', () => {
  const en = require('../public/i18n/en.json');
  const da = require('../public/i18n/da.json');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(da).sort());
  const used = new Set();
  const dir = path.join(__dirname, '..', 'public');
  for (const f of ['pages/login.html', 'pages/frame.html', 'pages/admin.html', 'pages/gallery.html', 'pages/guest.html', 'assets/guest.js', 'assets/calendar.js', 'assets/gallery.js', 'assets/admin.js', 'assets/frame.js', 'assets/login.js', 'assets/common.js']) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/data-i18n(?:-aria|-placeholder)?="([^"]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/\bt\('([\w.]+)'/g)) used.add(m[1]);
  }
  assert.deepEqual([...used].filter((k) => !(k in en)), []);
  for (const prefix of ['admin.transition', 'admin.fit', 'admin.order', 'role']) {
    assert.ok(Object.keys(en).some((k) => k.startsWith(`${prefix}.`)), prefix);
  }
  for (const r of ['owner', 'admin', 'family', 'viewer']) { assert.ok(en[`role.${r}`] && en[`role.${r}.help`], r); }
});

// ---------------------------------------------------------------------------------------------------------------
test('login throttling: counted in the database (survives a restart) and not fooled by a fake IP header', async () => {
  const dataDir = path.join(tmp, 'throttle');
  let a = createApp({ port: 0, dataDir, libraryDir: path.join(tmp, 'none'), password: OWNER_PW });
  let url = `http://127.0.0.1:${await a.listen()}`;
  const tryLogin = (pw, headers = {}) => fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ name: 'owner', password: pw }) });
  for (let i = 0; i < 8; i++) assert.equal((await tryLogin('wrong', { 'CF-Connecting-IP': `10.0.0.${i}`, 'X-Forwarded-For': `10.1.1.${i}` })).status, 401);
  // faking a new IP in a header does not help: the proxy headers are not trusted by default
  assert.equal((await tryLogin('wrong', { 'CF-Connecting-IP': '9.9.9.9' })).status, 429);
  assert.equal((await tryLogin(OWNER_PW, { 'X-Forwarded-For': '8.8.8.8' })).status, 429); // even the right password waits
  await a.close();
  a = createApp({ port: 0, dataDir, libraryDir: path.join(tmp, 'none'), password: OWNER_PW });
  url = `http://127.0.0.1:${await a.listen()}`;
  assert.equal((await tryLogin(OWNER_PW)).status, 429); // still blocked after a restart
  await a.close();
});

test('behind a trusted proxy (TRUST_PROXY) the real client IP is used', async () => {
  const dataDir = path.join(tmp, 'proxy');
  const a = createApp({ port: 0, dataDir, libraryDir: path.join(tmp, 'none'), password: OWNER_PW, trustProxy: true });
  const url = `http://127.0.0.1:${await a.listen()}`;
  const tryLogin = (pw, ip, name = 'owner') => fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify({ name, password: pw }) });
  for (let i = 0; i < 8; i++) assert.equal((await tryLogin('wrong', '1.2.3.4')).status, 401);
  assert.equal((await tryLogin('wrong', '1.2.3.4')).status, 429);
  assert.equal((await tryLogin('wrong', '5.6.7.8', 'other')).status, 401); // another client, another name: not affected
  const rows = a.db.prepare("SELECT ip FROM audit WHERE action = 'login_fail' LIMIT 1").all();
  assert.equal(rows[0].ip, '1.2.3.4');
  await a.close();
});

test('upgrade from v0.2.1: photos, uploads, settings and duplicate index are kept; owner is created from FRAME_PASSWORD', async () => {
  const dataDir = path.join(tmp, 'old');
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'thumbs'));
  const photo = Buffer.concat([JPEG, Buffer.from('old upload')]);
  const oldName = '20261201-abc123-gammelt.jpg';
  fs.writeFileSync(path.join(dataDir, 'uploads', oldName), photo);
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ intervalSec: 42, transition: 'slide', fit: 'cover', order: 'newest', showClock: true, showCaption: false, night: { enabled: true, from: '21:00', to: '06:30' } }));
  fs.writeFileSync(path.join(dataDir, 'secret.key'), 'old-secret'); // the old cookie key: simply no longer used
  const lib = path.join(tmp, 'oldlib');
  fs.mkdirSync(lib);
  fs.writeFileSync(path.join(lib, 'x.jpg'), JPEG);

  const a = createApp({ port: 0, dataDir, libraryDir: lib, password: 'the-old-frame-password' });
  const url = `http://127.0.0.1:${await a.listen()}`;
  const ck = (await login('owner', 'the-old-frame-password', url)).cookie;
  assert.ok(ck, 'the old password now belongs to the owner account');
  const get = (u) => fetch(url + u, { headers: { cookie: ck } }).then((r) => r.json());
  const d = await get('/api/photos');
  assert.equal(d.photos.length, 2);
  assert.deepEqual(d.settings, { intervalSec: 42, transition: 'slide', fit: 'cover', order: 'newest', showClock: true, showCaption: false, captionPlace: false, captionBox: false, captionDate: 'month', hideDuplicates: false, calendar: { enabled: true, feeds: [] }, favorites: 'off', display: 'single', collageGroup: 'day', onThisDay: false, night: { enabled: true, from: '21:00', to: '06:30' } });
  assert.equal((await get('/api/uploads'))[0].by, null); // uploaded before users existed
  // the old upload is still protected by the duplicate check
  const dup = await fetch(`${url}/api/upload?name=again.jpg`, { method: 'PUT', headers: { cookie: ck }, body: photo });
  assert.equal(dup.status, 200);
  assert.equal((await dup.json()).duplicate, true);
  await a.close();

  // restart: the users stay, FRAME_PASSWORD is not used again
  const b = createApp({ port: 0, dataDir, libraryDir: lib, password: 'something-else-entirely' });
  const url2 = `http://127.0.0.1:${await b.listen()}`;
  assert.equal((await login('owner', 'something-else-entirely', url2)).status, 401);
  assert.equal((await login('owner', 'the-old-frame-password', url2)).status, 200);
  await b.close();
});

test('without FRAME_PASSWORD a password is generated once and kept in the data folder', async () => {
  const dataDir = path.join(tmp, 'gen');
  const a = createApp({ port: 0, dataDir, libraryDir: path.join(tmp, 'none'), password: '' });
  const url = `http://127.0.0.1:${await a.listen()}`;
  const pw = fs.readFileSync(path.join(dataDir, 'initial-password.txt'), 'utf8').trim();
  assert.ok(pw.length >= 10);
  assert.equal((await login('owner', pw, url)).status, 200);
  await a.close();
});

// ---------------------------------------------------------------------------------------------------------------
test('QR codes: right size per version, finder patterns, too long text is refused', () => {
  const m = qr.matrix('https://frame.saem.dk/g/abc');
  assert.equal(m.length, 25); // version 2
  for (const [x, y] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]]) {
    assert.ok(m[y][x] && m[y][x + 6] && m[y + 6][x] && m[y + 6][x + 6] && !m[y + 1][x + 1] && m[y + 3][x + 3]);
  }
  assert.equal(qr.matrix('x'.repeat(230)).length, 53); // largest supported: version 9
  assert.throws(() => qr.matrix('x'.repeat(231)));
  assert.match(qr.svg('hello'), /^<svg[^>]+viewBox="0 0 29 29"/);
});

test('guest links: invalid link, upload waits in the inbox, approve/reject, limits, expiry, revoke', async () => {
  // a made-up link tells nothing and is counted
  assert.equal((await call('GET', `/api/guest/${'a'.repeat(32)}`, null, { cookie: '' })).status, 404);
  assert.equal((await call('GET', `/g/${'a'.repeat(32)}`, null, { cookie: '' })).status, 200); // the page itself is public, the data is not
  const fam = await makeUser('Gæstefar', 'family');
  assert.equal((await call('POST', '/api/invites', { label: 'X' }, { cookie: fam.cookie })).status, 403);
  assert.equal((await call('POST', '/api/invites', { label: '  ' })).status, 400);

  const inv = await (await call('POST', '/api/invites', { label: 'Børnefødselsdag', days: 2, maxFiles: 3 })).json();
  assert.match(inv.token, /^[\w-]{32}$/);
  const row = app.db.prepare('SELECT * FROM invites WHERE id = ?').get(inv.id);
  assert.notEqual(row.token_hash, inv.token); // only a hash is stored
  assert.ok(!JSON.stringify(await (await call('GET', '/api/invites')).json()).includes(inv.token));

  const g = (suffix, method = 'GET', body) => call(method, `/api/guest/${inv.token}${suffix}`, body, { cookie: '' });
  const info = await (await g('')).json();
  assert.deepEqual([info.label, info.remaining], ['Børnefødselsdag', 3]);
  assert.equal((await g('/upload?guest=Mormor', 'PUT', Buffer.from('not an image at all, sorry'))).status, 400);

  const a = Buffer.concat([JPEG, Buffer.from('guest-a')]);
  assert.equal((await g('/upload?guest=Mormor&taken=1600000000000', 'PUT', a)).status, 201);
  assert.equal((await (await g('/upload', 'PUT', a)).json()).duplicate, true); // same photo twice
  assert.equal((await g('/upload', 'PUT', Buffer.concat([JPEG, Buffer.from('guest-b')]))).status, 201);

  // nothing is visible on the frame yet
  assert.equal((await (await call('GET', '/api/photos')).json()).photos.filter((p) => p.source === 'upload').length, 0);
  const inbox = await (await call('GET', '/api/pending')).json();
  assert.equal(inbox.length, 2);
  assert.equal(inbox[0].guest, 'Mormor');
  assert.equal((await call('GET', '/api/pending', null, { cookie: fam.cookie })).status, 403);
  assert.equal((await call('GET', `/pending/${inbox[0].id}`, null, { cookie: '' })).status, 401);
  const prev = await call('GET', `/pending/${inbox[0].id}`);
  assert.ok(Buffer.from(await prev.arrayBuffer()).equals(a));
  assert.equal((await call('GET', '/api/status')).status, 200);
  assert.equal((await (await call('GET', '/api/status')).json()).pending, 2);

  // approve one, reject one
  assert.equal((await call('POST', `/api/pending/${inbox[0].id}/approve`)).status, 200);
  assert.equal((await call('DELETE', `/api/pending/${inbox[1].id}`)).status, 200);
  const ups = (await (await call('GET', '/api/photos')).json()).photos.filter((p) => p.source === 'upload');
  assert.equal(ups.length, 1);
  assert.equal(ups[0].by, 'Mormor · Børnefødselsdag');
  assert.equal(ups[0].date, 1600000000000); // date taken kept
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'data', 'pending')), []);
  // the approved photo is now covered by the duplicate check
  assert.equal((await (await call('PUT', '/api/upload?name=x.jpg', a)).json()).duplicate, true);
  assert.equal((await (await g('/upload', 'PUT', a)).json()).duplicate, true);

  // the limit counts photos sent: 2 of 3 used, one more allowed
  assert.equal((await g('/upload', 'PUT', Buffer.concat([JPEG, Buffer.from('guest-c')]))).status, 201);
  assert.equal((await g('/upload', 'PUT', Buffer.concat([JPEG, Buffer.from('guest-d')]))).status, 403);
  assert.equal((await (await call('POST', '/api/pending/approve-all')).json()).approved, 1);

  // revoked or expired links stop working
  assert.equal((await call('DELETE', `/api/invites/${inv.id}`)).status, 200);
  assert.equal((await g('')).status, 404);
  const inv2 = await (await call('POST', '/api/invites', { label: 'Kort', days: 1 })).json();
  app.db.prepare('UPDATE invites SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, inv2.id);
  assert.equal((await call('GET', `/api/guest/${inv2.token}`, null, { cookie: '' })).status, 404);
  const actions = new Set((await (await call('GET', '/api/audit?limit=500')).json()).map((r) => r.action));
  for (const a2 of ['invite_create', 'invite_revoke', 'guest_upload', 'pending_approve', 'pending_reject']) assert.ok(actions.has(a2), a2);
  await call('DELETE', '/api/uploads');
});

test('guest links: bad guesses are throttled, the inbox has a cap', async () => {
  const dataDir = path.join(tmp, 'guestlimits');
  const a = createApp({ port: 0, dataDir, libraryDir: path.join(tmp, 'none'), password: OWNER_PW });
  const url = `http://127.0.0.1:${await a.listen()}`;
  for (let i = 0; i < 20; i++) assert.equal((await fetch(`${url}/api/guest/${String(i).padStart(32, 'z')}`)).status, 404);
  assert.equal((await fetch(`${url}/api/guest/${'q'.repeat(32)}`)).status, 429);
  await a.close();
});

test('upgrade to v0.4 keeps everything: the database is copied before migration 2', async () => {
  const dataDir = path.join(tmp, 'v03');
  const a = createApp({ port: 0, dataDir, libraryDir: path.join(tmp, 'none'), password: OWNER_PW });
  await a.listen();
  a.db.exec('DROP TABLE invites; DROP TABLE pending; DELETE FROM schema_migrations WHERE version = 2'); // as a v0.3.0 database looks
  await a.close();
  const b = createApp({ port: 0, dataDir, libraryDir: path.join(tmp, 'none'), password: '' });
  const url = `http://127.0.0.1:${await b.listen()}`;
  assert.ok(fs.existsSync(path.join(dataDir, 'frame.db.before-v2')));
  assert.equal((await login('owner', OWNER_PW, url)).status, 200);
  assert.equal(b.db.prepare('SELECT COUNT(*) AS n FROM invites').get().n, 0);
  await b.close();
});

test('favourites: marked by family/admin, shown in the photo list, setting validated, removed with the photo', async () => {
  const viewer = await makeUser('Favvis', 'viewer');
  const photo = await (await call('PUT', '/api/upload?name=fav.jpg', Buffer.concat([JPEG, Buffer.from('fav')]))).json();
  assert.equal((await call('PUT', '/api/favorite', { id: photo.id, on: true }, { cookie: viewer.cookie })).status, 403);
  assert.equal((await call('PUT', '/api/favorite', { id: 'upload~bm9wZQ', on: true })).status, 404);
  assert.equal((await call('PUT', '/api/favorite', { id: photo.id, on: true })).status, 200);
  const find = async () => (await (await call('GET', '/api/photos')).json()).photos.find((p) => p.id === photo.id);
  assert.equal((await find()).fav, true);
  assert.equal((await (await call('PUT', '/api/settings', { favorites: 'only' })).json()).favorites, 'only');
  assert.equal((await (await call('PUT', '/api/settings', { favorites: 'bogus' })).json()).favorites, 'off'); // invalid value falls back to the default
  await call('PUT', '/api/settings', { favorites: 'off' });
  await call('DELETE', `/api/photos/${encodeURIComponent(photo.id)}`);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM favorites').get().n, 0);
});

test('possible duplicates: a phone copy with the same date taken as a Jottacloud photo is found, hidden on request and removable', async () => {
  const dir = path.join(app.cfg.libraryDir, 'Dup');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'orig.jpg'), jpegWithExif('2018:05:06 07:08:09'));
  const taken = new Date(2018, 4, 6, 7, 8, 9).getTime();
  await call('POST', '/api/rescan');
  for (let i = 0; i < 40; i++) { // EXIF dates are read in the background
    if ((await (await call('GET', '/api/photos')).json()).photos.find((p) => p.name === 'orig.jpg')?.date === taken) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const copy = await (await call('PUT', `/api/upload?name=copy.jpg&taken=${taken}`, Buffer.concat([JPEG, Buffer.from('dupcopy')]))).json();
  const other = await (await call('PUT', `/api/upload?name=other.jpg&taken=${taken + 600000}`, Buffer.concat([JPEG, Buffer.from('other')]))).json();
  assert.equal((await call('GET', '/api/duplicates', null, { cookie: (await makeUser('Dupfam', 'family')).cookie })).status, 403);
  const dups = await (await call('GET', '/api/duplicates')).json();
  assert.equal(dups.length, 1);
  assert.equal(dups[0].upload.id, copy.id);
  assert.equal(dups[0].library.name, 'orig.jpg');
  const ids = async () => (await (await call('GET', '/api/photos')).json()).photos.map((p) => p.id);
  assert.ok((await ids()).includes(copy.id));
  await call('PUT', '/api/settings', { hideDuplicates: true });
  assert.ok(!(await ids()).includes(copy.id) && (await ids()).includes(other.id)); // hidden on the frame, the other photo stays
  await call('PUT', '/api/settings', { hideDuplicates: false });
  assert.equal((await (await call('DELETE', '/api/duplicates')).json()).deleted, 1);
  const left = await ids();
  assert.ok(!left.includes(copy.id) && left.includes(other.id));
  assert.ok(fs.existsSync(path.join(dir, 'orig.jpg'))); // the Jottacloud copy is never touched
  fs.rmSync(dir, { recursive: true });
  await call('DELETE', '/api/uploads');
  await call('POST', '/api/rescan');
});

test('frame selection: a frame account only gets its chosen folders and/or phone photos in the slideshow', async () => {
  const dir = path.join(app.cfg.libraryDir, 'Ferie 2026');
  fs.mkdirSync(path.join(app.cfg.libraryDir, 'Jul'), { recursive: true });
  fs.writeFileSync(path.join(app.cfg.libraryDir, 'Jul', 'j.jpg'), Buffer.concat([JPEG, Buffer.from('jul')]));
  const phone = await (await call('PUT', '/api/upload?name=p.jpg', Buffer.concat([JPEG, Buffer.from('phone')]))).json();
  await call('POST', '/api/rescan');
  const tv = await makeUser('Selskærm', 'viewer');
  const names = async (u = '/api/photos?frame=1') => (await (await call('GET', u, null, { cookie: tv.cookie })).json()).photos.map((p) => p.name).sort();
  const all = await names();
  assert.ok(all.includes('j.jpg') && all.includes('a.JPG') && all.includes(phone.name));

  const set = (album) => call('PATCH', `/api/users/${tv.id}`, { album });
  assert.equal((await set({ folders: ['Jul'], uploads: false })).status, 200);
  assert.deepEqual(await names(), ['j.jpg']);
  assert.deepEqual((await names('/api/photos')).length, all.length); // the gallery still sees everything
  await set({ folders: ['Jul'], uploads: true });
  assert.deepEqual(await names(), ['j.jpg', phone.name].sort());
  await set({ folders: [], uploads: false });
  assert.deepEqual(await names(), []); // an empty selection shows nothing
  assert.deepEqual((await (await call('GET', '/api/users')).json()).find((u) => u.id === tv.id).album, { folders: [], uploads: false });
  await set({ folders: ['x', 5, '', 'x'], uploads: 1 });
  assert.deepEqual((await (await call('GET', '/api/users')).json()).find((u) => u.id === tv.id).album, { folders: ['x'], uploads: true });
  await set(null);
  assert.equal((await names()).length, all.length); // null = everything again
  const folders = await (await call('GET', '/api/folders')).json();
  assert.ok(folders.folders.some((f) => f.name === 'Jul' && f.count === 1) && folders.uploads >= 1);
  assert.equal((await call('GET', '/api/folders', null, { cookie: tv.cookie })).status, 403);
  assert.ok(dir);
  fs.rmSync(path.join(app.cfg.libraryDir, 'Jul'), { recursive: true });
  await call('DELETE', '/api/uploads');
  await call('POST', '/api/rescan');
});

// ---------------------------------------------------------------------------------------------------------------
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(40, 1)]);

async function heicApp(name, script) {
  const base = path.join(tmp, name);
  fs.mkdirSync(path.join(base, 'lib', 'iPhone'), { recursive: true });
  const fake = path.join(base, 'fake-convert.sh');
  fs.writeFileSync(path.join(base, 'fixture.jpg'), jpegWithExif('2017:03:04 05:06:07'));
  fs.writeFileSync(fake, script(base), { mode: 0o755 });
  const a = createApp({ port: 0, dataDir: path.join(base, 'data'), libraryDir: path.join(base, 'lib'), password: OWNER_PW, heicConverter: fake });
  const url = `http://127.0.0.1:${await a.listen()}`;
  const ck = (await login('owner', OWNER_PW, url)).cookie;
  const get = (u, extra = {}) => fetch(url + u, { headers: { cookie: ck, ...extra } });
  return { a, url, ck, base, get };
}

test('HEIC: library photos are converted to JPEG once (cached), dated from EXIF and uploads are stored as JPEG', async () => {
  const h = await heicApp('heic1', (b) => `#!/bin/sh\necho x >> "${b}/calls.log"\ncp "${b}/fixture.jpg" "$2"\n`);
  fs.writeFileSync(path.join(h.base, 'lib', 'iPhone', 'IMG_0001.HEIC'), HEIC);
  const list = async () => (await (await h.get('/api/photos')).json()).photos;
  const photo = (await list()).find((p) => p.name === 'IMG_0001.HEIC');
  assert.ok(photo, 'HEIC file is in the library when a converter exists');
  const r = await h.get(`/photo/${encodeURIComponent(photo.id)}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(fs.readFileSync(path.join(h.base, 'fixture.jpg'))));
  assert.equal((await h.get(`/photo/${encodeURIComponent(photo.id)}`, { 'If-None-Match': r.headers.get('etag') })).status, 304);
  await h.get(`/photo/${encodeURIComponent(photo.id)}`);
  assert.equal(fs.readFileSync(path.join(h.base, 'calls.log'), 'utf8').trim().split('\n').length, 1); // converted only once
  // the date is read from the converted JPEG
  await h.get('/api/status');
  let date;
  for (let i = 0; i < 40; i++) { date = (await list()).find((p) => p.name === 'IMG_0001.HEIC').date; if (date === new Date(2017, 2, 4, 5, 6, 7).getTime()) break; await new Promise((x) => setTimeout(x, 50)); }
  assert.equal(date, new Date(2017, 2, 4, 5, 6, 7).getTime());
  assert.equal((await (await h.get('/api/status')).json()).heic.available, true);

  // an uploaded HEIC is converted at once and stored as JPEG
  const up = await fetch(`${h.url}/api/upload?name=${encodeURIComponent('IMG_9.HEIC')}`, { method: 'PUT', headers: { cookie: h.ck }, body: HEIC });
  assert.equal(up.status, 201);
  const { name } = await up.json();
  assert.match(name, /\.jpg$/);
  assert.ok(fs.readFileSync(path.join(h.base, 'data', 'uploads', name)).subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])));
  assert.deepEqual(fs.readdirSync(path.join(h.base, 'data', 'heic')).filter((f) => /\.(in\.heic|out\.jpg)$/.test(f)), []); // no temp files left

  // the cache is cleaned when the HEIC file is gone
  fs.rmSync(path.join(h.base, 'lib', 'iPhone', 'IMG_0001.HEIC'));
  await h.get('/api/status'); await fetch(`${h.url}/api/rescan`, { method: 'POST', headers: { cookie: h.ck } });
  assert.deepEqual(fs.readdirSync(path.join(h.base, 'data', 'heic')).filter((f) => /^[0-9a-f]{40}\.jpg$/.test(f)), []);
  await h.a.close();
});

test('HEIC: a failing converter gives a clear error and stores nothing; no converter hides HEIC files', async () => {
  const h = await heicApp('heic2', () => '#!/bin/sh\nexit 1\n');
  fs.writeFileSync(path.join(h.base, 'lib', 'iPhone', 'bad.heic'), HEIC);
  const up = await fetch(`${h.url}/api/upload?name=x.heic`, { method: 'PUT', headers: { cookie: h.ck }, body: HEIC });
  assert.equal(up.status, 422);
  assert.equal((await up.json()).error, 'heic_failed');
  assert.deepEqual(fs.readdirSync(path.join(h.base, 'data', 'uploads')), []);
  const p = (await (await h.get('/api/photos')).json()).photos.find((x) => x.name === 'bad.heic');
  assert.equal((await h.get(`/photo/${encodeURIComponent(p.id)}`)).status, 422);
  await h.a.close();
  // without a converter the HEIC file is not listed (the frame would only show errors)
  const none = (await (await call('GET', '/api/photos')).json()).photos;
  assert.ok(!none.some((x) => /heic$/i.test(x.name)));
});

test('HEIC: the real ImageMagick (if installed) is called correctly (a PNG with a .heic name stands in, no HEIC decoder needed)', async (t) => {
  const im = ['magick', 'convert'].find((n) => (process.env.PATH || '').split(path.delimiter).some((d) => fs.existsSync(path.join(d, n))));
  if (!im) return t.skip('ImageMagick not installed');
  const base = path.join(tmp, 'heic3');
  fs.mkdirSync(path.join(base, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(base, 'lib', 'png-as.heic'), PNG1);
  const a = createApp({ port: 0, dataDir: path.join(base, 'data'), libraryDir: path.join(base, 'lib'), password: OWNER_PW }); // auto-detect
  const url = `http://127.0.0.1:${await a.listen()}`;
  const ck = (await login('owner', OWNER_PW, url)).cookie;
  const p = (await (await fetch(`${url}/api/photos`, { headers: { cookie: ck } })).json()).photos[0];
  const r = await fetch(`${url}/photo/${encodeURIComponent(p.id)}`, { headers: { cookie: ck } });
  assert.equal(r.status, 200);
  assert.deepEqual([...Buffer.from(await r.arrayBuffer()).subarray(0, 3)], [0xff, 0xd8, 0xff]);
  await a.close();
});

// ---------------------------------------------------------------------------------------------------------------
const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VEVENT', 'UID:a1', 'DTSTART;TZID=Europe/Copenhagen:20261207T170000', 'DTEND;TZID=Europe/Copenhagen:20261207T180000', 'SUMMARY:Fodbold U11',
  'RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6', 'EXDATE;TZID=Europe/Copenhagen:20261210T170000', 'LOCATION:Virring Stadion', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:b1', 'DTSTART;VALUE=DATE:20261212', 'DTEND;VALUE=DATE:20261214', 'SUMMARY:Kobberbryllup', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:c1', 'DTSTART:20261215T080000Z', 'SUMMARY:Møde\\, vigtigt', 'RRULE:FREQ=MONTHLY;BYDAY=3TU', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:a1', 'RECURRENCE-ID;TZID=Europe/Copenhagen:20261214T170000', 'DTSTART;TZID=Europe/Copenhagen:20261214T183000', 'DTEND;TZID=Europe/Copenhagen:20261214T193000', 'SUMMARY:Fodbold U11 (rykket)', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:d1', 'DTSTART:20261216T100000Z', 'SUMMARY:Aflyst', 'STATUS:CANCELLED', 'END:VEVENT',
  'END:VCALENDAR', '',
].join('\r\n');

test('iCalendar reader: time zones, all-day, weekly/monthly rules, exceptions, moved and cancelled events', () => {
  const { parseIcs, eventsInRange, zonedToUtc } = require('../src/ical');
  const tz = 'Europe/Copenhagen';
  const ev = eventsInRange(parseIcs(ICS, tz), zonedToUtc(2026, 12, 1, 0, 0, 0, tz), zonedToUtc(2027, 1, 1, 0, 0, 0, tz), tz);
  const at = (e) => new Date(e.start).toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16);
  assert.deepEqual(ev.filter((e) => e.title === 'Fodbold U11').map(at), ['2026-12-07 17:00', '2026-12-17 17:00', '2026-12-21 17:00', '2026-12-24 17:00']); // Dec 10 excluded, Dec 14 moved
  assert.equal(at(ev.find((e) => e.title === 'Fodbold U11 (rykket)')), '2026-12-14 18:30');
  assert.deepEqual(ev.filter((e) => e.allDay).map((e) => [e.startDay, e.endDay]), [['2026-12-12', '2026-12-13']]);
  assert.equal(at(ev.find((e) => e.title === 'Møde, vigtigt')), '2026-12-15 09:00'); // 08:00 UTC = 09:00 in Copenhagen; 3rd Tuesday
  assert.ok(!ev.some((e) => e.title === 'Aflyst'));
  assert.equal(ev.find((e) => e.title === 'Fodbold U11').location, 'Virring Stadion');
  // summer time: the same wall-clock time stays 17:00 across the change
  const summer = eventsInRange(parseIcs(['BEGIN:VEVENT', 'DTSTART;TZID=Europe/Copenhagen:20260323T170000', 'SUMMARY:x', 'RRULE:FREQ=WEEKLY;COUNT=3', 'END:VEVENT'].join('\n'), tz), zonedToUtc(2026, 3, 1, 0, 0, 0, tz), zonedToUtc(2026, 5, 1, 0, 0, 0, tz), tz);
  assert.deepEqual(summer.map(at), ['2026-03-23 17:00', '2026-03-30 17:00', '2026-04-06 17:00']);
});

test('calendar on the frame: feeds are read by the server, the addresses stay secret, bad feeds are reported', async () => {
  const feed = require('node:http').createServer((req, res) => {
    if (req.url === '/ok.ics') { res.writeHead(200, { 'Content-Type': 'text/calendar' }); res.end(ICS); } else { res.writeHead(500); res.end(); }
  });
  await new Promise((r) => feed.listen(0, '127.0.0.1', r));
  const fp = feed.address().port;
  const viewer = await makeUser('Kalenderskærm', 'viewer');
  try {
    const bad = await (await call('PUT', '/api/settings', { calendar: { enabled: true, feeds: [{ name: 'Familie', url: `http://127.0.0.1:${fp}/ok.ics` }, { name: 'Død', url: `http://127.0.0.1:${fp}/down.ics` }, { name: 'x', url: 'javascript:alert(1)' }, { name: 'y', url: 'ftp://x/y.ics' }] } })).json();
    assert.deepEqual(bad.calendar.feeds.map((f) => f.name), ['Familie', 'Død']); // only http(s) and webcal addresses are kept

    const get = (q, cookie = viewer.cookie) => call('GET', `/api/calendar?${q}`, null, { cookie });
    assert.equal((await get('from=2026-12-01')).status, 400);
    assert.equal((await get('from=2026-12-01&to=2027-06-01')).status, 400); // more than 70 days
    assert.equal((await call('GET', '/api/calendar?from=2026-12-01&to=2026-12-31', null, { cookie: '' })).status, 401);
    const r = await (await get('from=2026-12-01&to=2027-01-01')).json();
    assert.equal(r.events.filter((e) => e.feed === 0).length, 7);
    assert.deepEqual(r.feeds, [{ name: 'Familie', ok: true }, { name: 'Død', ok: false }]);
    assert.ok(r.events.every((e) => 'title' in e && 'start' in e && !('description' in e)));

    // the frame (viewer) learns the calendar is on, but never sees the feed addresses
    const seen = (await (await call('GET', '/api/photos', null, { cookie: viewer.cookie })).json()).settings.calendar;
    assert.deepEqual(seen, { enabled: true, feeds: [{ name: 'Familie' }, { name: 'Død' }] });
    assert.ok(!JSON.stringify(seen).includes('127.0.0.1'));
    assert.ok((await (await call('GET', '/api/settings')).json()).calendar.feeds[0].url.includes(`:${fp}/ok.ics`)); // admins can see and edit them
    const audit = JSON.stringify(await (await call('GET', '/api/audit?limit=50')).json());
    assert.ok(!audit.includes('ok.ics')); // not written to the activity log

    await call('PUT', '/api/settings', { calendar: { enabled: false } });
    assert.equal((await get('from=2026-12-01&to=2026-12-08')).status, 404);
    assert.equal((await (await call('GET', '/api/photos', null, { cookie: viewer.cookie })).json()).settings.calendar.enabled, false);
  } finally {
    await call('PUT', '/api/settings', { calendar: { enabled: true, feeds: [] } });
    feed.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
test('sync script: several cloud sources, one folder each, status per source, an empty remote never wipes the copy', () => {
  const { spawnSync } = require('node:child_process');
  const base = path.join(tmp, 'sync');
  const bin = path.join(base, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const d of ['drive/sub', 'dropbox']) fs.mkdirSync(path.join(base, 'remote', d), { recursive: true });
  fs.mkdirSync(path.join(base, 'photos'), { recursive: true });
  fs.mkdirSync(path.join(base, 'conf'), { recursive: true });
  fs.writeFileSync(path.join(base, 'conf', 'rclone.conf'), '');
  fs.writeFileSync(path.join(base, 'remote', 'drive', 'sub', 'a.jpg'), 'a');
  fs.writeFileSync(path.join(base, 'remote', 'dropbox', 'b.heic'), 'b');
  // a stand-in for rclone: remotes are "x:<local folder>"
  fs.writeFileSync(path.join(bin, 'rclone'), `#!/bin/sh
cmd=$1; remote=\${2#*:}
case "$cmd" in
  lsf) [ -d "$remote" ] && (cd "$remote" && find . -type f | sed 's|^\\./||') ;;
  sync) case "$remote" in *broken*) exit 1;; esac; rm -rf "$3"/*; cp -r "$remote"/. "$3"/ ;;
esac
`, { mode: 0o755 });
  const run = (sources) => spawnSync('sh', [path.join(__dirname, '..', 'scripts', 'sync.sh')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RCLONE_CONFIG: path.join(base, 'conf', 'rclone.conf'), PHOTOS_DIR: path.join(base, 'photos'), SYNC_ONCE: '1', SYNC_SOURCES: sources, JOTTA_PATH: '' }, encoding: 'utf8',
  });
  const status = () => JSON.parse(fs.readFileSync(path.join(base, 'photos', '.sync-status.json'), 'utf8'));
  const R = path.join(base, 'remote');
  run(`Drive=gdrive:${R}/drive,Dropbox=dbx:${R}/dropbox,Kaput=x:${R}/broken,Bad/Name=x:/y,NoColon=nocolon`);
  assert.ok(fs.existsSync(path.join(base, 'photos', 'Drive', 'sub', 'a.jpg')));
  assert.ok(fs.existsSync(path.join(base, 'photos', 'Dropbox', 'b.heic')));
  const s = status();
  assert.equal(s.ok, false);
  assert.equal(s.lastOk, 0);
  assert.deepEqual(s.sources.map((x) => [x.name, x.ok, x.error]), [['Drive', true, null], ['Dropbox', true, null], ['Kaput', false, 'failed'], ['Bad/Name', false, 'bad_name'], ['NoColon', false, 'bad_remote']]);
  assert.equal(s.files, 2);
  // a remote that suddenly lists nothing leaves the local copy alone
  fs.rmSync(path.join(R, 'drive', 'sub', 'a.jpg'));
  run(`Drive=gdrive:${R}/drive`);
  assert.equal(status().sources[0].error, 'empty_remote');
  assert.ok(fs.existsSync(path.join(base, 'photos', 'Drive', 'sub', 'a.jpg')));
  // all fine again: lastOk is set
  fs.writeFileSync(path.join(R, 'drive', 'new.png'), 'n');
  run(`Drive=gdrive:${R}/drive`);
  assert.equal(status().ok, true);
  assert.ok(status().lastOk > 0);
  assert.ok(!fs.existsSync(path.join(base, 'photos', 'Drive', 'sub', 'a.jpg'))); // removed in the cloud, removed in the copy
  // the server reads the per-source status
});

test('sync status per source is passed to the management page', async () => {
  const f = path.join(app.cfg.libraryDir, '.sync-status.json');
  fs.writeFileSync(f, JSON.stringify({ ok: false, at: 1700000100, lastOk: 1700000000, files: 5, sources: [{ name: 'Drive', ok: true, files: 3, error: null }, { name: 'Dropbox', ok: false, files: 2, error: 'failed', secret: 'x' }] }));
  const s = (await (await call('GET', '/api/status')).json()).sync;
  assert.deepEqual(s.sources, [{ name: 'Drive', ok: true, files: 3, error: null }, { name: 'Dropbox', ok: false, files: 2, error: 'failed' }]);
  fs.rmSync(f);
});

// ---------------------------------------------------------------------------------------------------------------
test('collage: the display mode is stored per frame account, validated, and sent with the slideshow list', async () => {
  const tv = await makeUser('Collageskærm', 'viewer');
  const view = async () => (await (await call('GET', '/api/users')).json()).find((u) => u.id === tv.id).view;
  assert.deepEqual(await view(), { mode: 'default', group: 'day' }); // default: as the slideshow settings say
  assert.equal((await call('PATCH', `/api/users/${tv.id}`, { view: { mode: 'collage', group: 'folder' } })).status, 200);
  assert.deepEqual(await view(), { mode: 'collage', group: 'folder' });
  const d = await (await call('GET', '/api/photos?frame=1', null, { cookie: tv.cookie })).json();
  assert.deepEqual(d.view, { mode: 'collage', group: 'folder' });
  await call('PATCH', `/api/users/${tv.id}`, { view: { mode: 'x', group: 7 } });
  assert.deepEqual(await view(), { mode: 'default', group: 'day' }); // junk becomes the defaults
  await call('PATCH', `/api/users/${tv.id}`, { view: { mode: 'collage', group: 'random' } });
  await call('PATCH', `/api/users/${tv.id}`, { album: null }); // other changes keep the view
  assert.deepEqual(await view(), { mode: 'collage', group: 'random' });
  assert.equal((await call('PATCH', `/api/users/${tv.id}`, { view: { mode: 'collage' } }, { cookie: tv.cookie })).status, 403);
});

test('collage logic: layouts follow the photo orientation, groups follow the day or folder', () => {
  const C = require('../public/assets/collage.js');
  const wide = 16 / 9;
  assert.equal(C.chooseLayout([{ ar: .75 }, { ar: .75 }, { ar: .75 }], wide).name, 'three'); // portrait photos side by side
  assert.equal(C.chooseLayout([{ ar: 1.5 }, { ar: .75 }, { ar: .75 }], wide).name, 'big-two');
  assert.equal(C.chooseLayout([{ ar: .75 }, { ar: .75 }], wide).name, 'two');
  assert.equal(C.chooseLayout([{ ar: 1.5 }, { ar: 1.5 }], 9 / 16).name, 'two'); // portrait screen: stacked
  assert.equal(C.chooseLayout([{ ar: 1.5 }, { ar: 1.5 }], 9 / 16).tiles[0].rect[2], 1); // full width, half height
  const one = C.chooseLayout([{ ar: 1 }], wide);
  assert.deepEqual(one.tiles[0].rect, [0, 0, 1, 1]);
  for (const n of [2, 3, 4, 5, 6]) {
    const r = C.chooseLayout(Array.from({ length: n }, (_, i) => ({ ar: 0.7 + i * 0.2 })), wide);
    assert.equal(r.tiles.length, n);
    assert.deepEqual(r.tiles.map((x) => x.index).sort(), Array.from({ length: n }, (_, i) => i)); // every photo exactly once
    const area = r.tiles.reduce((s, x) => s + x.rect[2] * x.rect[3], 0);
    assert.ok(Math.abs(area - 1) < 1e-9); // the cells fill the screen
  }
  const day = (d, i) => ({ id: `${d}-${i}`, date: new Date(2026, 5, d, 12).getTime(), folder: d < 5 ? 'A' : 'B', source: 'library' });
  const order = [day(3, 1), day(9, 1), day(3, 2), day(3, 3), day(9, 2), day(4, 1)];
  const b = C.pickBatch(order, 0, 'day', () => 0.99);
  assert.ok(b.photos.length >= 2 && b.photos.every((p) => p.id.startsWith('3-'))); // only 3 June
  const f = C.pickBatch(order, 1, 'folder', () => 0.99);
  assert.ok(f.photos.every((p) => p.folder === 'B'));
  const r = C.pickBatch(order, 4, 'random');
  assert.ok(r.photos.length >= 2 && new Set(r.photos.map((p) => p.id)).size === r.photos.length);
  const lonely = C.pickBatch([day(3, 1), day(9, 1), day(10, 1)], 0, 'day');
  assert.equal(lonely.photos.length, 2); // a day with one photo is topped up
  const rep = C.pickReplacement(order, [order[0], order[2]], 'day', b.key, 0);
  assert.equal(rep.id, '3-3');
  assert.equal(C.pickReplacement(order, [order[0], order[2], order[3]], 'day', b.key, 0), null); // none left: a new collage
});

// ---------------------------------------------------------------------------------------------------------------
test('rotation and reactions: stored per photo, also settable from a frame account, validated, removed with the photo', async () => {
  const tv = await makeUser('Reaktionsskærm', 'viewer');
  const list = async () => (await (await call('GET', '/api/photos?frame=1', null, { cookie: tv.cookie })).json()).photos;
  const phone = await (await call('PUT', '/api/upload?name=meta.jpg', Buffer.concat([JPEG, Buffer.from('meta-test')]))).json();
  const get = async () => (await list()).find((p) => p.id === phone.id);
  assert.deepEqual([(await get()).rot, (await get()).react], [0, null]);
  const put = (body, opts) => call('PUT', '/api/photo-meta', { id: phone.id, ...body }, opts);
  assert.equal((await put({ rot: 90 }, { cookie: tv.cookie })).status, 200); // the frame itself may do it
  assert.equal((await put({ react: 'heart' }, { cookie: tv.cookie })).status, 200);
  assert.deepEqual([(await get()).rot, (await get()).react], [90, 'heart']);
  assert.equal((await put({ react: 'down' })).status, 200);
  assert.deepEqual([(await get()).rot, (await get()).react], [90, 'down']); // the rotation is kept
  assert.equal((await put({ rot: 45 })).status, 400);
  assert.equal((await put({ react: 'angry' })).status, 400);
  assert.equal((await call('PUT', '/api/photo-meta', { id: 'upload~bm9wZQ', rot: 90 })).status, 404);
  assert.equal((await put({ react: null })).status, 200);
  assert.deepEqual([(await get()).rot, (await get()).react], [90, null]);
  await put({ rot: 0 });
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM photo_meta WHERE id = ?').get(phone.id).n, 0); // nothing left to remember
  await put({ rot: 270, react: 'up' });
  assert.equal((await call('DELETE', `/api/photos/${encodeURIComponent(phone.id)}`)).status, 200);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM photo_meta WHERE id = ?').get(phone.id).n, 0); // gone with the photo
});

test('slideshow settings: collage can be chosen for all frames, validated', async () => {
  assert.equal((await call('PUT', '/api/settings', { display: 'collage', collageGroup: 'folder' })).status, 200);
  const tv = await makeUser('Fællesskærm', 'viewer');
  const d = await (await call('GET', '/api/photos?frame=1', null, { cookie: tv.cookie })).json();
  assert.equal(d.settings.display, 'collage');
  assert.equal(d.settings.collageGroup, 'folder');
  assert.deepEqual(d.view, { mode: 'default', group: 'day' }); // the account follows the slideshow settings
  const r = await (await call('PUT', '/api/settings', { display: 'cube', collageGroup: 'x' })).json();
  assert.deepEqual([r.display, r.collageGroup], ['single', 'day']); // junk becomes the defaults, like the other settings
  await call('PUT', '/api/settings', { display: 'single', collageGroup: 'day' });
});

// ---------------------------------------------------------------------------------------------------------------
// A JPEG whose EXIF block has a date and a GPS position (big-endian TIFF).
function jpegWithGps(dateStr, lat, lon) {
  const t = Buffer.alloc(178);
  t.write('MM', 0, 'latin1'); t.writeUInt16BE(42, 2); t.writeUInt32BE(8, 4);
  const entry = (at, tag, type, count, value) => { t.writeUInt16BE(tag, at); t.writeUInt16BE(type, at + 2); t.writeUInt32BE(count, at + 4); if (typeof value === 'number') t.writeUInt32BE(value, at + 8); else value.copy(t, at + 8); };
  t.writeUInt16BE(2, 8); entry(10, 0x8769, 4, 1, 38); entry(22, 0x8825, 4, 1, 56);
  t.writeUInt16BE(1, 38); entry(40, 0x9003, 2, 20, 158);
  t.writeUInt16BE(4, 56);
  entry(58, 1, 2, 2, Buffer.from(lat < 0 ? 'S\0' : 'N\0', 'latin1')); entry(70, 2, 5, 3, 110);
  entry(82, 3, 2, 2, Buffer.from(lon < 0 ? 'W\0' : 'E\0', 'latin1')); entry(94, 4, 5, 3, 134);
  const dms = (v, at) => { const a = Math.abs(v); const d = Math.floor(a); const m = Math.floor((a - d) * 60); const s = Math.round(((a - d) * 60 - m) * 60 * 100); [[d, 1], [m, 1], [s, 100]].forEach(([n, den], i) => { t.writeUInt32BE(n, at + i * 8); t.writeUInt32BE(den, at + i * 8 + 4); }); };
  dms(lat, 110); dms(lon, 134);
  Buffer.from(`${dateStr}\0`, 'latin1').copy(t, 158);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const len = Buffer.alloc(2); len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, payload, Buffer.from([0xff, 0xda]), Buffer.alloc(100, 1)]);
}

test('EXIF: the GPS position is read (N/S and E/W), and a photo without one gives none', () => {
  const g = exifInfo(jpegWithGps('2026:08:02 12:00:00', 55.266667, -8.233333));
  assert.ok(Math.abs(g.lat - 55.266667) < 0.0005 && Math.abs(g.lon + 8.233333) < 0.0005, JSON.stringify(g));
  assert.equal(g.taken, new Date(2026, 7, 2, 12, 0, 0).getTime());
  const s = exifInfo(jpegWithGps('2026:08:02 12:00:00', -33.8688, 151.2093));
  assert.ok(s.lat < -33.8 && s.lon > 151.2);
  assert.deepEqual(exifInfo(jpegWithExif('2019:07:14 10:30:00')).lat, undefined);
  assert.equal(exifInfo(JPEG).lat, undefined);
  assert.equal(exifInfo(JPEG).taken ?? null, null);
  assert.equal(exifInfo(jpegWithGps('2026:08:02 12:00:00', 55.2, -8.2).subarray(0, 60)).lat, undefined); // cut off: no crash
  assert.equal(exifDate(jpegWithGps('2026:08:02 12:00:00', 55.2, -8.2)), new Date(2026, 7, 2, 12, 0, 0).getTime());
});

test('places: the answer of the geocoder becomes "Place, Country"', () => {
  assert.equal(places.format({ address: { island: 'Tory Island', county: 'Donegal', country: 'Ireland' } }), 'Tory Island, Ireland');
  assert.equal(places.format({ address: { town: 'Skanderborg', municipality: 'Skanderborg Kommune', country: 'Danmark' } }), 'Skanderborg, Danmark');
  assert.equal(places.format({ address: { country: 'Danmark' } }), 'Danmark');
  assert.equal(places.format({}), '');
  assert.equal(places.keyOf(55.2667, -8.2333), '55.27,-8.23');
});

test('caption place: off by default; when on, positions are rounded, looked up once per spot and kept; uploads keep their position', async () => {
  const dataDir = path.join(tmp, 'geo-data');
  const libDir = path.join(tmp, 'geo-lib');
  fs.mkdirSync(path.join(libDir, 'Irland'), { recursive: true });
  fs.writeFileSync(path.join(libDir, 'Irland', 'tory1.jpg'), jpegWithGps('2026:08:02 12:00:00', 55.266667, -8.233333));
  fs.writeFileSync(path.join(libDir, 'Irland', 'tory2.jpg'), jpegWithGps('2026:08:02 12:05:00', 55.267, -8.2335)); // same spot, rounded
  fs.writeFileSync(path.join(libDir, 'Irland', 'nopos.jpg'), jpegWithExif('2026:08:03 09:00:00'));
  const asked = [];
  const geocoderFetch = async (u, init) => {
    asked.push({ url: String(u), ua: init.headers['User-Agent'] });
    const lang = new URL(u).searchParams.get('accept-language');
    return { ok: true, status: 200, json: async () => ({ address: { island: 'Tory Island', county: 'Donegal', country: lang === 'da' ? 'Irland' : 'Ireland' } }) };
  };
  const a = createApp({ port: 0, dataDir, libraryDir: libDir, password: OWNER_PW, heicConverter: 'none', geocoderFetch, geocoderGapMs: 0 });
  const url = `http://127.0.0.1:${await a.listen()}`;
  try {
    const ck = (await login('owner', OWNER_PW, url)).cookie;
    const c = (m, p, b) => fetch(url + p, { method: m, headers: { cookie: ck, ...(b && !Buffer.isBuffer(b) ? { 'Content-Type': 'application/json' } : {}) }, body: b ? (Buffer.isBuffer(b) ? b : JSON.stringify(b)) : undefined });
    const photos = async (q = '') => (await (await c('GET', `/api/photos${q}`)).json()).photos;
    const wait = async (fn) => { for (let i = 0; i < 60; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } return null; };

    // off by default: nothing is sent anywhere
    await wait(async () => (await photos()).find((p) => p.name === 'tory1.jpg'));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(asked.length, 0);
    assert.equal((await photos()).find((p) => p.name === 'tory1.jpg').place, undefined);
    assert.equal((await photos()).find((p) => p.name === 'tory1.jpg').gps, true); // the page learns that there is a position, never which
    assert.equal((await photos()).find((p) => p.name === 'nopos.jpg').gps, undefined);
    assert.equal(JSON.stringify(await photos()).includes('55.26'), false);

    assert.equal((await c('PUT', '/api/settings', { captionPlace: true, captionDate: 'year' })).status, 200);
    const got = await wait(async () => (await photos('?lang=da')).find((p) => p.name === 'tory1.jpg' && p.place));
    assert.equal(got.place, 'Tory Island, Irland');
    assert.deepEqual(got.loc, { city: 'Tory Island', country: 'Irland' }); // kept apart: they fill the caption form
    const list = await photos('?lang=da');
    assert.equal(list.find((p) => p.name === 'tory2.jpg').place, 'Tory Island, Irland'); // same spot: one lookup for both
    assert.equal(list.find((p) => p.name === 'nopos.jpg').place, undefined); // no position: the folder name is used
    assert.equal(asked.length, 1);
    const q = new URL(asked[0].url).searchParams;
    assert.equal(q.get('lat'), '55.27'); assert.equal(q.get('lon'), '-8.23'); // rounded, nothing else about the photo is sent
    assert.match(asked[0].ua, /^SAEM-Frame\//);
    // a name stored before city and country were kept apart is shown at once and looked up once more
    a.db.prepare('UPDATE places SET city = NULL, country = NULL').run();
    const old = (await photos('?lang=da')).find((p) => p.name === 'tory1.jpg');
    assert.equal(old.place, 'Tory Island, Irland');
    const again = await wait(async () => (await photos('?lang=da')).find((p) => p.name === 'tory1.jpg' && p.loc && p.loc.country === 'Irland'));
    assert.ok(again);
    assert.equal(asked.length, 2);
    assert.equal((await c('GET', '/api/settings').then((r) => r.json())).captionDate, 'year');

    // an upload: the browser strips the GPS from the file and sends the position separately
    const up = await c('PUT', '/api/upload?name=hav&taken=1785000000000&lat=55.27&lon=-8.23', Buffer.concat([JPEG, Buffer.from('upload-1')]));
    assert.equal(up.status, 201);
    const uploaded = await wait(async () => (await photos('?lang=da')).find((p) => p.source === 'upload' && p.place));
    assert.equal(uploaded.place, 'Tory Island, Irland');
    assert.equal(asked.length, 2); // cached: no new lookup for the upload
    assert.equal((await c('PUT', '/api/upload?name=ingen&lat=999&lon=1', Buffer.concat([JPEG, Buffer.from('upload-2')]))).status, 201);
    const none = (await photos('?lang=da')).find((p) => p.source === 'upload' && p.name.includes('ingen'));
    assert.equal(none.place, undefined); // an impossible position is ignored
    // deleting the photo removes its position
    assert.equal((await c('DELETE', `/api/photos/${encodeURIComponent(uploaded.id)}`)).status, 200);
    assert.equal(a.db.prepare('SELECT COUNT(*) n FROM upload_geo').get().n, 0);
  } finally { await a.close(); }
});

// ---------------------------------------------------------------------------------------------------------------
function jpegSize(buf) { // width and height from the first SOF marker
  let o = 2;
  while (o < buf.length) {
    if (buf[o] !== 0xff) return null;
    const m = buf[o + 1];
    const len = buf.readUInt16BE(o + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: buf.readUInt16BE(o + 5), w: buf.readUInt16BE(o + 7) };
    o += 2 + len;
  }
  return null;
}

test('collage photos: ?w= sends a scaled copy once and keeps it; no w, a huge w or a tiny file sends the original', async () => {
  const { createThumbs } = require('../src/thumbs');
  assert.equal(createThumbs({ dir: path.join(tmp, 'th-none'), tool: 'none' }).available(), false);
  const probe = createThumbs({ dir: path.join(tmp, 'th-probe') });
  if (!probe.available()) return; // no ImageMagick on this machine: nothing to test
  const dataDir = path.join(tmp, 'thumb-data');
  const libDir = path.join(tmp, 'thumb-lib');
  fs.mkdirSync(libDir, { recursive: true });
  require('node:child_process').execFileSync(probe.name === 'magick' ? 'magick' : 'convert', ['-size', '3000x2000', 'xc:', '+noise', 'Random', '-quality', '90', path.join(libDir, 'big.jpg')]);
  fs.writeFileSync(path.join(libDir, 'small.jpg'), JPEG);
  const a = createApp({ port: 0, dataDir, libraryDir: libDir, password: OWNER_PW, heicConverter: 'none' });
  const url = `http://127.0.0.1:${await a.listen()}`;
  try {
    const ck = (await login('owner', OWNER_PW, url)).cookie;
    const get = (p) => fetch(url + p, { headers: { cookie: ck } });
    const ids = (await (await get('/api/photos')).json()).photos;
    const bigId = encodeURIComponent(ids.find((p) => p.name === 'big.jpg').id);
    const smallId = encodeURIComponent(ids.find((p) => p.name === 'small.jpg').id);
    const orig = Buffer.from(await (await get(`/photo/${bigId}`)).arrayBuffer());
    assert.deepEqual(jpegSize(orig), { w: 3000, h: 2000 });
    const r = await get(`/photo/${bigId}?w=500`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    const t = Buffer.from(await r.arrayBuffer());
    assert.deepEqual(jpegSize(t), { w: 640, h: 427 }); // 500 is rounded up to the step 640, long side
    assert.ok(t.length < orig.length / 5, `${t.length} vs ${orig.length}`);
    const etag = r.headers.get('etag');
    assert.equal((await fetch(`${url}/photo/${bigId}?w=500`, { headers: { cookie: ck, 'if-none-match': etag } })).status, 304);
    assert.equal(fs.readdirSync(path.join(dataDir, 'thumbs')).filter((f) => f.endsWith('.jpg')).length, 1);
    await get(`/photo/${bigId}?w=630`); // same step: the same copy
    assert.equal(fs.readdirSync(path.join(dataDir, 'thumbs')).filter((f) => f.endsWith('.jpg')).length, 1);
    assert.deepEqual(jpegSize(Buffer.from(await (await get(`/photo/${bigId}?w=1000`)).arrayBuffer())), { w: 1440, h: 960 });
    // larger than the biggest step, junk, or no w: the original
    for (const q of ['?w=99999', '?w=abc', '?w=-5', '']) assert.equal(Buffer.from(await (await get(`/photo/${bigId}${q}`)).arrayBuffer()).length, orig.length, q);
    // a small file is not worth scaling
    assert.equal(Buffer.from(await (await get(`/photo/${smallId}?w=400`)).arrayBuffer()).length, JPEG.length);
    assert.equal((await fetch(`${url}/photo/${bigId}?w=500`)).status, 401); // still behind the login
  } finally { await a.close(); }
});

test('typed caption: city, country and year per photo or a list of photos, in the database, never in the photo file', async () => {
  const dataDir = path.join(tmp, 'cap-data');
  const libDir = path.join(tmp, 'cap-lib');
  fs.mkdirSync(path.join(libDir, 'Rejse'), { recursive: true });
  for (const n of ['a', 'b']) fs.writeFileSync(path.join(libDir, 'Rejse', `${n}.jpg`), Buffer.concat([JPEG, Buffer.from(n)]));
  const before = fs.readFileSync(path.join(libDir, 'Rejse', 'a.jpg'));
  const a = createApp({ port: 0, dataDir, libraryDir: libDir, password: OWNER_PW, heicConverter: 'none' });
  const url = `http://127.0.0.1:${await a.listen()}`;
  try {
    const ck = (await login('owner', OWNER_PW, url)).cookie;
    const c = (m, p, b) => fetch(url + p, { method: m, headers: { cookie: ck, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined });
    const photos = async () => (await (await c('GET', '/api/photos')).json()).photos;
    let list = await photos();
    assert.equal(list.every((p) => p.cap === undefined), true);
    const ids = list.map((p) => p.id);

    assert.equal((await fetch(`${url}/api/photo-caption`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, city: 'X' }) })).status, 401);
    // one photo
    let r = await c('PUT', '/api/photo-caption', { id: ids[0], city: ' Dublin ', country: 'Irland<b>', year: '2026' });
    assert.equal(r.status, 200);
    list = await photos();
    assert.deepEqual(list.find((p) => p.id === ids[0]).cap, { city: 'Dublin', country: 'Irlandb', year: 2026 }); // trimmed, the characters < and > removed
    assert.equal(list.find((p) => p.id === ids[1]).cap, undefined);
    // a whole folder at once, only a year
    r = await c('PUT', '/api/photo-caption', { ids, year: 1999 });
    assert.equal((await r.json()).changed, 2);
    list = await photos();
    assert.deepEqual(list.map((p) => p.cap), [{ city: '', country: '', year: 1999 }, { city: '', country: '', year: 1999 }]);
    // bad input
    assert.equal((await c('PUT', '/api/photo-caption', { id: ids[0], year: 1700 })).status, 400);
    assert.equal((await c('PUT', '/api/photo-caption', { id: ids[0], year: 'abc' })).status, 400);
    assert.equal((await c('PUT', '/api/photo-caption', { id: ids[0], city: 5 })).status, 400);
    assert.equal((await c('PUT', '/api/photo-caption', { id: 'library~nope', city: 'X' })).status, 404);
    assert.equal((await c('PUT', '/api/photo-caption', { id: ids[0], city: 'x'.repeat(200) }).then((x) => x.status)), 200);
    assert.equal((await photos()).find((p) => p.id === ids[0]).cap.city.length, 60);
    // empty removes it
    await c('PUT', '/api/photo-caption', { ids, city: '', country: '', year: null });
    assert.equal((await photos()).every((p) => p.cap === undefined), true);
    assert.equal(a.db.prepare('SELECT COUNT(*) n FROM photo_caption').get().n, 0);
    // the photo file is untouched
    assert.deepEqual(fs.readFileSync(path.join(libDir, 'Rejse', 'a.jpg')), before);
    // an uploaded photo takes its caption with it when it is deleted
    const up = await fetch(`${url}/api/upload?name=hav&taken=1785000000000`, { method: 'PUT', headers: { cookie: ck }, body: Buffer.concat([JPEG, Buffer.from('up')]) });
    assert.equal(up.status, 201);
    const upId = (await photos()).find((p) => p.source === 'upload').id;
    await c('PUT', '/api/photo-caption', { id: upId, city: 'Roskilde' });
    assert.equal(a.db.prepare('SELECT COUNT(*) n FROM photo_caption').get().n, 1);
    assert.equal((await c('DELETE', `/api/photos/${encodeURIComponent(upId)}`)).status, 200);
    assert.equal(a.db.prepare('SELECT COUNT(*) n FROM photo_caption').get().n, 0);
  } finally { await a.close(); }
});

test('captions page: for owner and family only; photos carry the date they were added', async () => {
  const dataDir = path.join(tmp, 'cl-data');
  const libDir = path.join(tmp, 'cl-lib');
  fs.mkdirSync(libDir, { recursive: true });
  fs.writeFileSync(path.join(libDir, 'old.jpg'), Buffer.concat([JPEG, Buffer.from('old')]));
  const old = new Date('2020-05-05T10:00:00Z');
  fs.utimesSync(path.join(libDir, 'old.jpg'), old, old);
  const a = createApp({ port: 0, dataDir, libraryDir: libDir, password: OWNER_PW, heicConverter: 'none' });
  const url = `http://127.0.0.1:${await a.listen()}`;
  try {
    const ck = (await login('owner', OWNER_PW, url)).cookie;
    const page = await fetch(`${url}/captions`, { headers: { cookie: ck }, redirect: 'manual' });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /captions\.js/);
    assert.equal((await fetch(`${url}/captions`, { redirect: 'manual' })).status, 302); // not signed in: to the login
    const before = Date.now();
    assert.equal((await fetch(`${url}/api/upload?name=ny&taken=1500000000000`, { method: 'PUT', headers: { cookie: ck }, body: Buffer.concat([JPEG, Buffer.from('new')]) })).status, 201);
    const photos = (await (await fetch(`${url}/api/photos`, { headers: { cookie: ck } })).json()).photos;
    const lib = photos.find((p) => p.source === 'library');
    const up = photos.find((p) => p.source === 'upload');
    assert.equal(lib.added, old.getTime()); // a synced file: its modified date
    assert.ok(up.added >= before && up.added <= Date.now()); // an upload: when it was uploaded, not the date it was taken
    assert.equal(up.date, 1500000000000);
  } finally { await a.close(); }
});

test('VERSION file matches package.json', () => {
  const fs = require('node:fs'), path = require('node:path');
  const root = path.join(__dirname, '..');
  assert.equal(fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim(), require('../package.json').version);
});
