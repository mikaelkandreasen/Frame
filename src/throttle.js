'use strict';

// Login throttling kept in the database, so a restart does not reset it. Three counters over 10 minutes:
// per IP + user name, per IP and per user name. The user-name counter still works when a client fakes its IP.
const WINDOW_MS = 10 * 60 * 1000;
const LIMITS = { pair: 8, ip: 30, name: 30 };

function createThrottle(db) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM login_fail WHERE k = ? AND at > ?');
  const insert = db.prepare('INSERT INTO login_fail (k, at) VALUES (?, ?)');
  const keys = (ip, name) => {
    const n = String(name || '').trim().toLowerCase().slice(0, 40);
    return { pair: `pair:${ip}|${n}`, ip: `ip:${ip}`, name: `name:${n}` };
  };
  let inserts = 0;
  return {
    blocked(ip, name) {
      const since = Date.now() - WINDOW_MS;
      const k = keys(ip, name);
      return Object.entries(LIMITS).some(([kind, max]) => count.get(k[kind], since).n >= max);
    },
    fail(ip, name) {
      const now = Date.now();
      const k = keys(ip, name);
      for (const key of Object.values(k)) insert.run(key, now);
      if (++inserts % 100 === 0) db.prepare('DELETE FROM login_fail WHERE at < ?').run(now - 3600000);
    },
    // generic counter for other public endpoints (guest links): max `max` events per key in 10 minutes
    over(key, max) { return count.get(key, Date.now() - WINDOW_MS).n >= max; },
    hit(key) { insert.run(key, Date.now()); },
    ok(ip, name) { db.prepare('DELETE FROM login_fail WHERE k = ?').run(keys(ip, name).pair); },
  };
}

module.exports = { createThrottle };
