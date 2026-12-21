'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

// Smaller copies of photos for the collage: a tile is a fraction of the screen, so the frame asks for the photo scaled to the
// size it is shown in (`/photo/<id>?w=<pixels of the long edge>`), which is a few hundred KB instead of 3 to 8 MB.
// The copies are made with ImageMagick (`magick` or `convert`, installed in the Docker image), once per photo and size,
// and kept in a cache folder. Sizes are rounded up to a few steps so one photo does not get a copy for every pixel width.
// Nothing is ever changed in the photo folders, and if the tool is missing or fails the original photo is sent instead.
// IMAGE_RESIZER=none turns it off, IMAGE_RESIZER=/path/to/tool uses another ImageMagick.
const STEPS = [400, 640, 960, 1440, 2160, 3200];
const MAX_AGE = 90 * 86400000;

function onPath(name) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    const f = path.join(dir, name);
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch { /* not here */ }
  }
  return null;
}

function detect(override) {
  if (override === 'none') return null;
  if (override) return { bin: override, name: path.basename(override) };
  for (const n of ['magick', 'convert']) {
    const b = onPath(n);
    if (b) return { bin: b, name: n };
  }
  return null;
}

// the smallest step that is at least `w`; null = ask for the original (no number, or larger than the biggest step)
const snap = (w) => {
  const n = Math.ceil(Number(w));
  if (!Number.isFinite(n) || n <= 0) return null;
  return STEPS.find((s) => s >= n) || null;
};

function createThumbs({ dir, tool: override, limit = 2 }) {
  fs.mkdirSync(dir, { recursive: true });
  const tool = detect(override);
  const inflight = new Map();
  let running = 0;
  const waiting = [];

  const slot = () => new Promise((resolve) => {
    if (running < limit) { running++; resolve(); } else waiting.push(resolve);
  });
  const release = () => { const next = waiting.shift(); if (next) next(); else running--; };

  const keyOf = (id, size, mtime, w) => crypto.createHash('sha1').update(`${id}|${size}|${mtime}|${w}`).digest('hex');
  const fileOf = (key) => path.join(dir, `${key}.jpg`);

  const run = (src, out, w) => new Promise((resolve, reject) => {
    // jpeg:size lets the decoder skip detail we throw away, which makes big photos much faster
    const args = ['-define', `jpeg:size=${w * 2}x${w * 2}`, `${src}[0]`, '-auto-orient', '-resize', `${w}x${w}>`,
      '-background', 'white', '-alpha', 'remove', '-alpha', 'off', '-strip', '-interlace', 'Plane', '-quality', '82', `jpg:${out}`];
    execFile(tool.bin, args, { timeout: 60000, maxBuffer: 1 << 20 }, (err) => {
      if (err) return reject(err);
      let ok = false;
      try { ok = fs.statSync(out).size > 0; } catch { /* missing */ }
      ok ? resolve() : reject(new Error('no output'));
    });
  });

  return {
    available: () => !!tool,
    name: tool?.name || null,
    snap,
    STEPS,
    // Path of the copy of `src` scaled to step `w` (made now if it does not exist yet). Rejects if it cannot be made.
    async get(src, id, size, mtime, w) {
      if (!tool) throw new Error('no resize tool');
      const key = keyOf(id, size, mtime, w);
      const out = fileOf(key);
      try {
        const st = fs.statSync(out);
        if (Date.now() - st.mtimeMs > 7 * 86400000) fs.utimesSync(out, new Date(), new Date()); // used: keep it
        return out;
      } catch { /* not made yet */ }
      if (inflight.has(key)) return inflight.get(key);
      const job = (async () => {
        await slot();
        const tmp = path.join(dir, `${key}.${process.pid}.tmp.jpg`);
        try {
          await run(src, tmp, w);
          fs.renameSync(tmp, out);
          return out;
        } catch (e) {
          try { fs.unlinkSync(tmp); } catch { /* none */ }
          throw e;
        } finally { release(); }
      })();
      inflight.set(key, job);
      try { return await job; } finally { inflight.delete(key); }
    },
    // copies nobody has asked for in a long time (the photo was deleted, or the size is no longer used)
    prune(maxAge = MAX_AGE) {
      let n = 0;
      try {
        for (const f of fs.readdirSync(dir)) {
          const abs = path.join(dir, f);
          try {
            if (Date.now() - fs.statSync(abs).mtimeMs > maxAge || /\.tmp\.jpg$/.test(f) && Date.now() - fs.statSync(abs).mtimeMs > 3600000) { fs.unlinkSync(abs); n++; }
          } catch { /* gone */ }
        }
      } catch { /* no folder */ }
      return n;
    },
  };
}

module.exports = { createThumbs, snap, STEPS };
