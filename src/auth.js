'use strict';
const { normalizeAlbum } = require('./album');
const { normalizeView } = require('./view');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const U = require('./util');

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'frame_session';
const ROLES = ['owner', 'admin', 'family', 'viewer'];
// How long a login lasts. The frame itself (viewer) stays signed in for a year.
const LIFETIME_DAYS = { owner: 7, admin: 7, family: 30, viewer: 365 };
const MIN_PASSWORD = 10;
const SCRYPT = { N: 32768, r: 8, p: 1 };
const MAXMEM = 96 * 1024 * 1024;

// scrypt (memory-hard, built into Node) instead of a plain hash. Format: scrypt$N$r$p$salt$hash
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, { ...SCRYPT, maxmem: MAXMEM });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(hash, 'base64');
  const got = await scrypt(password, Buffer.from(salt, 'base64'), want.length, { N: +N, r: +r, p: +p, maxmem: MAXMEM });
  return crypto.timingSafeEqual(want, got);
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const publicUser = (u) => {
  let album = null;
  try { album = normalizeAlbum(JSON.parse(u.album)); } catch { /* no selection */ }
  let view = null;
  try { view = JSON.parse(u.view); } catch { /* default */ }
  return { id: u.id, name: u.name, role: u.role, active: !!u.active, createdAt: u.created_at, createdBy: u.created_by, album, view: normalizeView(view) };
};

function createAuth(db) {
  const q = {
    byName: db.prepare('SELECT * FROM users WHERE name = ?'),
    byId: db.prepare('SELECT * FROM users WHERE id = ?'),
    count: db.prepare('SELECT COUNT(*) AS n FROM users'),
    all: db.prepare('SELECT * FROM users ORDER BY created_at'),
    activeOwners: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1"),
    session: db.prepare(`SELECT s.id AS sid, s.last_seen, u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
                         WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`),
  };
  // Dummy hash so that an unknown user name takes as long to reject as a wrong password.
  let dummy = null;

  async function createUser({ name, role, password, by = null }) {
    name = String(name || '').trim();
    if (!/^[\p{L}\p{N}_. -]{2,32}$/u.test(name)) throw U.httpError(400, 'invalid_name');
    if (!ROLES.includes(role)) throw U.httpError(400, 'invalid_role');
    if (String(password || '').length < MIN_PASSWORD) throw U.httpError(400, 'password_too_short');
    if (q.byName.get(name)) throw U.httpError(409, 'name_taken');
    const id = crypto.randomBytes(8).toString('hex');
    db.prepare('INSERT INTO users (id, name, role, pw_hash, active, created_at, created_by) VALUES (?, ?, ?, ?, 1, ?, ?)')
      .run(id, name, role, await hashPassword(password), Date.now(), by);
    return publicUser(q.byId.get(id));
  }

  // First start only: the owner gets the password from FRAME_PASSWORD (any length, it was the old login).
  async function bootstrapOwner(name, password) {
    const id = crypto.randomBytes(8).toString('hex');
    db.prepare('INSERT INTO users (id, name, role, pw_hash, active, created_at, created_by) VALUES (?, ?, ?, ?, 1, ?, ?)')
      .run(id, name, 'owner', await hashPassword(password), Date.now(), 'setup');
    return publicUser(q.byId.get(id));
  }

  async function login(name, password, meta = {}) {
    const user = q.byName.get(String(name || '').trim());
    if (!dummy) dummy = await hashPassword('dummy-password-for-timing');
    const ok = await verifyPassword(String(password || ''), user ? user.pw_hash : dummy);
    if (!user || !user.active || !ok) return null;
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const maxAge = LIFETIME_DAYS[user.role] * 86400;
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare('INSERT INTO sessions (id, token_hash, user_id, created_at, last_seen, expires_at, ua, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(crypto.randomBytes(8).toString('hex'), sha(token), user.id, now, now, now + maxAge * 1000, String(meta.ua || '').slice(0, 200), meta.ip || '');
    return { token, maxAge, user: publicUser(user) };
  }

  const tokenOf = (cookieHeader) => {
    const m = (cookieHeader || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
    return m ? m.slice(COOKIE.length + 1) : null;
  };

  function session(cookieHeader) {
    const token = tokenOf(cookieHeader);
    if (!token) return null;
    const now = Date.now();
    const r = q.session.get(sha(token), now);
    if (!r) return null;
    if (now - r.last_seen > 60000) db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(now, r.sid);
    return { sid: r.sid, user: { id: r.id, name: r.name, role: r.role } };
  }

  function logout(cookieHeader) {
    const token = tokenOf(cookieHeader);
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
  }

  const ownersLeft = (exceptId) => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1 AND id <> ?").get(exceptId).n;

  async function updateUser(id, patch) {
    const u = q.byId.get(id);
    if (!u) throw U.httpError(404, 'not_found');
    const role = patch.role ?? u.role;
    const active = patch.active === undefined ? u.active : patch.active ? 1 : 0;
    if (!ROLES.includes(role)) throw U.httpError(400, 'invalid_role');
    if (u.role === 'owner' && (role !== 'owner' || !active) && ownersLeft(id) === 0) throw U.httpError(409, 'last_owner');
    let hash = u.pw_hash;
    if (patch.password !== undefined) {
      if (String(patch.password).length < MIN_PASSWORD) throw U.httpError(400, 'password_too_short');
      hash = await hashPassword(patch.password);
    }
    const album = patch.album === undefined ? u.album : JSON.stringify(normalizeAlbum(patch.album));
    const view = patch.view === undefined ? u.view : JSON.stringify(normalizeView(patch.view));
    db.prepare('UPDATE users SET role = ?, active = ?, pw_hash = ?, album = ?, view = ? WHERE id = ?').run(role, active, hash, album, view, id);
    // a new password, a lower role or a disabled account ends all sessions of that user
    if (patch.password !== undefined || role !== u.role || !active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return publicUser(q.byId.get(id));
  }

  async function changeOwnPassword(id, current, next) {
    const u = q.byId.get(id);
    if (!u || !(await verifyPassword(String(current || ''), u.pw_hash))) throw U.httpError(403, 'wrong_password');
    if (String(next || '').length < MIN_PASSWORD) throw U.httpError(400, 'password_too_short');
    db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(await hashPassword(next), id);
  }

  function listSessions(userId) {
    const rows = db.prepare(`SELECT s.id, s.created_at, s.last_seen, s.expires_at, s.ua, s.ip, u.id AS user_id, u.name, u.role
                             FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.expires_at > ? ${userId ? 'AND u.id = ?' : ''}
                             ORDER BY s.last_seen DESC`).all(...(userId ? [Date.now(), userId] : [Date.now()]));
    return rows.map((r) => ({ id: r.id, userId: r.user_id, name: r.name, role: r.role, createdAt: r.created_at, lastSeen: r.last_seen, expiresAt: r.expires_at, ua: r.ua, ip: r.ip }));
  }
  const sessionOwner = (sid) => db.prepare('SELECT user_id FROM sessions WHERE id = ?').get(sid)?.user_id ?? null;
  const revoke = (sid) => db.prepare('DELETE FROM sessions WHERE id = ?').run(sid).changes > 0;

  return {
    cookieName: COOKIE,
    createUser, bootstrapOwner, login, session, logout, updateUser, changeOwnPassword, listSessions, sessionOwner, revoke,
    userCount: () => q.count.get().n,
    getUser: (id) => (q.byId.get(id) ? publicUser(q.byId.get(id)) : null),
    listUsers: () => q.all.all().map(publicUser),
  };
}

module.exports = { createAuth, ROLES, LIFETIME_DAYS, MIN_PASSWORD, hashPassword, verifyPassword };
