'use strict';
const fs = require('node:fs');
const path = require('node:path');

const EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);
const SKIP = /^(\.|@eaDir$|#recycle$|\$RECYCLE)/i; // hidden files and NAS system folders
const MAX_FILES = 50000;
const TTL_MS = 20000;

const enc = (s) => Buffer.from(s, 'utf8').toString('base64url');

// Two sources: "upload" (photos sent from phones, stored in the data volume) and
// "library" (a read-only folder, normally a Jottacloud folder synced by the rclone sidecar).
function createLibrary({ uploadsDir, libraryDir, extraExt = [] }) {
  const EXTS = new Set([...EXT, ...extraExt]);
  const roots = { upload: uploadsDir, library: libraryDir };
  let cache = null;
  let cachedAt = 0;

  function walk(source, root) {
    const out = [];
    if (!root || !fs.existsSync(root)) return out;
    const stack = [''];
    while (stack.length && out.length < MAX_FILES) {
      const rel = stack.pop();
      let entries;
      try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
      for (const d of entries) {
        if (SKIP.test(d.name)) continue;
        const childRel = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) { stack.push(childRel); continue; }
        if (!d.isFile() || !EXTS.has(path.extname(d.name).toLowerCase())) continue;
        let st;
        try { st = fs.statSync(path.join(root, childRel)); } catch { continue; }
        out.push({ id: `${source}~${enc(childRel)}`, name: d.name, folder: rel, mtime: Math.round(st.mtimeMs), size: st.size, source });
      }
    }
    return out;
  }

  function all() {
    if (!cache || Date.now() - cachedAt > TTL_MS) {
      cache = [...walk('upload', roots.upload), ...walk('library', roots.library)];
      cachedAt = Date.now();
    }
    return cache;
  }

  function resolve(id) {
    const i = String(id).indexOf('~');
    if (i < 0) return null;
    const source = id.slice(0, i);
    const root = roots[source];
    if (!root) return null;
    const rel = Buffer.from(id.slice(i + 1), 'base64url').toString('utf8');
    if (!rel || rel.includes('\0')) return null;
    const base = path.resolve(root);
    const abs = path.resolve(base, rel);
    if (!abs.startsWith(base + path.sep)) return null; // no path traversal
    if (!EXTS.has(path.extname(abs).toLowerCase())) return null;
    let st;
    try { st = fs.statSync(abs); } catch { return null; }
    if (!st.isFile()) return null;
    return { abs, st, source, rel };
  }

  return {
    all,
    resolve,
    invalidate() { cache = null; },
    idFor: (source, rel) => `${source}~${enc(rel)}`,
    libraryMounted: () => !!libraryDir && fs.existsSync(libraryDir),
  };
}

module.exports = { createLibrary, EXT };
