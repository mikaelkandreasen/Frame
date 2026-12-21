'use strict';
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

// Same pattern as Photobooth: numbered migrations, a copy of the database file before each upgrade.
const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        role TEXT NOT NULL CHECK (role IN ('owner','admin','family','viewer')),
        pw_hash TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        created_by TEXT
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        ua TEXT,
        ip TEXT
      );
      CREATE TABLE audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        user_name TEXT,
        role TEXT,
        ip TEXT,
        action TEXT NOT NULL,
        detail TEXT
      );
      CREATE TABLE login_fail (k TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX login_fail_k ON login_fail (k, at);
      CREATE TABLE photo_dates (id TEXT PRIMARY KEY, size INTEGER, mtime INTEGER, taken INTEGER);
      CREATE TABLE uploads (file TEXT PRIMARY KEY, user_id TEXT, user_name TEXT, at INTEGER);
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE invites (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        max_files INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        revoked INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE pending (
        id TEXT PRIMARY KEY,
        file TEXT NOT NULL,
        invite_id TEXT NOT NULL,
        label TEXT NOT NULL,
        guest TEXT,
        hash TEXT NOT NULL,
        size INTEGER NOT NULL,
        taken INTEGER,
        at INTEGER NOT NULL,
        ip TEXT
      );
    `,
  },
  {
    version: 3,
    sql: `CREATE TABLE favorites (id TEXT PRIMARY KEY, by TEXT, at INTEGER NOT NULL);`,
  },
  {
    version: 4,
    sql: `ALTER TABLE users ADD COLUMN album TEXT;`, // JSON, see album.js; NULL = all photos
  },
  {
    version: 5,
    sql: `ALTER TABLE users ADD COLUMN view TEXT;`, // JSON, see view.js; NULL = one photo at a time
  },
  {
    version: 6,
    // what was decided about a photo on the frame: how it is rotated (the file itself is never changed) and a reaction
    sql: `CREATE TABLE photo_meta (
      id TEXT PRIMARY KEY,
      rotation INTEGER NOT NULL DEFAULT 0,
      reaction TEXT,
      by TEXT,
      at INTEGER
    );`,
  },
  {
    version: 7,
    // where a photo was taken (GPS from the EXIF block) and the place names looked up for it. Uploaded photos keep their
    // position here too, because the browser removes the GPS data from the file itself.
    sql: `
      ALTER TABLE photo_dates ADD COLUMN lat REAL;
      ALTER TABLE photo_dates ADD COLUMN lon REAL;
      ALTER TABLE photo_dates ADD COLUMN geo INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE upload_geo (file TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL);
      CREATE TABLE places (k TEXT NOT NULL, lang TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (k, lang));
    `,
  },
  {
    version: 8,
    // a caption typed in by hand (city, country, year) for a photo; it is kept here, the photo file itself is never changed
    sql: `CREATE TABLE photo_caption (id TEXT PRIMARY KEY, city TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', year INTEGER, by TEXT, at INTEGER NOT NULL);`,
  },
  {
    version: 9,
    // place names are kept as city and country too (they fill the caption form); old rows are NULL and are looked up once more
    sql: `ALTER TABLE places ADD COLUMN city TEXT; ALTER TABLE places ADD COLUMN country TEXT;`,
  },
];

function openDb(file) {
  const existed = fs.existsSync(file);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, at INTEGER NOT NULL)');
  const done = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    if (existed && done.size > 0) fs.copyFileSync(file, `${file}.before-v${m.version}`);
    db.exec('BEGIN');
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, at) VALUES (?, ?)').run(m.version, Date.now());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return db;
}

module.exports = { openDb };
