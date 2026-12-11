'use strict';
const fs = require('node:fs');
const { exifDate } = require('../public/assets/exif.js');

// The date a photo was taken. Photos in the library folder: read from the EXIF block once and cached in the
// database (keyed by file size and modification date), in the background so a big folder never blocks the app.
// Uploaded photos get their date as file date when they are added, so the file date is already right.
function createDates(db, lib, heic) {
  const sel = db.prepare('SELECT size, mtime, taken FROM photo_dates WHERE id = ?');
  const put = db.prepare('INSERT OR REPLACE INTO photo_dates (id, size, mtime, taken) VALUES (?, ?, ?, ?)');
  let running = false;

  const lookup = (p) => {
    const r = sel.get(p.id);
    return r && r.size === p.size && r.mtime === p.mtime ? r.taken || null : undefined;
  };

  async function enrich() {
    if (running) return;
    running = true;
    try {
      const isH = (p) => /\.(heic|heif)$/i.test(p.name);
      // HEIC photos are read from their converted JPEG, once it exists (it keeps the EXIF block)
      const hKey = (p) => heic.keyOf(p.id, p.size, p.mtime);
      const todo = lib.all().filter((p) => p.source === 'library' && (/\.jpe?g$/i.test(p.name) || (isH(p) && heic?.cached(hKey(p)))) && lookup(p) === undefined);
      const buf = Buffer.alloc(131072);
      for (let i = 0; i < todo.length; i++) {
        const p = todo[i];
        let taken = 0;
        try {
          const hit = lib.resolve(p.id);
          const fd = fs.openSync(isH(p) ? heic.cached(hKey(p)) : hit.abs, 'r');
          const n = fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);
          taken = exifDate(buf.subarray(0, n)) || 0;
        } catch { /* unreadable now, try the file again next time it changes */ }
        put.run(p.id, p.size, p.mtime, taken);
        if (i % 50 === 49) await new Promise((r) => setImmediate(r));
      }
    } finally { running = false; }
  }

  // Library photos that have a real EXIF date, by the second they were taken.
  function takenIndex() {
    const idx = new Map();
    for (const p of lib.all()) {
      if (p.source !== 'library') continue;
      const t = lookup(p);
      if (!t) continue;
      const k = Math.floor(t / 1000);
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push(p);
    }
    return idx;
  }

  return {
    enrich,
    takenIndex,
    dateOf: (p) => (p.source === 'library' ? lookup(p) : null) || p.mtime,
  };
}

module.exports = { createDates };
