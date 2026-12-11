'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

// HEIC / HEIF (iPhone photos). Browsers other than Safari cannot show them, so the server converts them to JPEG with an
// external tool and keeps the result in a cache folder. The tool is looked up on PATH in this order: heif-convert
// (package libheif-tools, installed in the Docker image), magick / convert (ImageMagick with HEIC support).
// HEIC_CONVERTER=/path/to/tool overrides it; the tool is called as `tool <input> <output.jpg>`.
const HEIC_EXT = new Set(['.heic', '.heif']);
const BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);

const isHeicBuffer = (buf) => buf.length >= 16 && buf.subarray(4, 8).toString('latin1') === 'ftyp' && BRANDS.has(buf.subarray(8, 12).toString('latin1'));

function onPath(name) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    const f = path.join(dir, name);
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch { /* not here */ }
  }
  return null;
}

function detect(override) {
  if (override === 'none') return null; // tests and installations that want no conversion
  if (override) return { bin: override, args: (i, o) => [i, o], name: path.basename(override) };
  const hc = onPath('heif-convert');
  if (hc) return { bin: hc, args: (i, o) => ['-q', '90', i, o], name: 'heif-convert' };
  for (const n of ['magick', 'convert']) {
    const b = onPath(n);
    if (b) return { bin: b, args: (i, o) => [i, '-auto-orient', '-quality', '90', o], name: n };
  }
  return null;
}

function createHeic({ dir, converter }) {
  fs.mkdirSync(dir, { recursive: true });
  const tool = detect(converter);
  let chain = Promise.resolve(); // one conversion at a time: it is heavy and the server may be a small box

  const run = (src, out) => new Promise((resolve, reject) => {
    execFile(tool.bin, tool.args(src, out), { timeout: 90000, maxBuffer: 1 << 20 }, (err) => {
      if (err) return reject(err);
      let ok = false;
      try { ok = fs.statSync(out).size > 0; } catch { /* missing */ }
      ok ? resolve() : reject(new Error('no output'));
    });
  });

  const queue = (fn) => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  };

  const keyOf = (id, size, mtime) => crypto.createHash('sha1').update(`${id}|${size}|${mtime}`).digest('hex');
  const cacheFile = (key) => path.join(dir, `${key}.jpg`);

  return {
    available: () => !!tool,
    name: tool?.name || null,
    keyOf,
    cached: (key) => (fs.existsSync(cacheFile(key)) ? cacheFile(key) : null),
    // Converts the file at `src` and returns the path of the cached JPEG.
    convertFile(src, key) {
      if (!tool) return Promise.reject(Object.assign(new Error('no converter'), { code: 'heic_unsupported', status: 415 }));
      const out = cacheFile(key);
      if (fs.existsSync(out)) return Promise.resolve(out);
      return queue(async () => {
        if (fs.existsSync(out)) return out;
        const tmp = path.join(dir, `${key}.${process.pid}.tmp.jpg`);
        try {
          await run(src, tmp);
          fs.renameSync(tmp, out);
        } catch (e) {
          try { fs.unlinkSync(tmp); } catch { /* none */ }
          throw Object.assign(new Error('conversion failed'), { code: 'heic_failed', status: 422 });
        }
        return out;
      });
    },
    // Converts an uploaded HEIC (in memory) and returns the JPEG bytes. Nothing is kept in the cache.
    async convertBuffer(buf) {
      if (!tool) throw Object.assign(new Error('no converter'), { code: 'heic_unsupported', status: 415 });
      const id = crypto.randomBytes(8).toString('hex');
      const src = path.join(dir, `${id}.in.heic`);
      const out = path.join(dir, `${id}.out.jpg`);
      fs.writeFileSync(src, buf);
      try {
        await queue(() => run(src, out));
        return fs.readFileSync(out);
      } catch { throw Object.assign(new Error('conversion failed'), { code: 'heic_failed', status: 422 }); } finally {
        for (const f of [src, out]) try { fs.unlinkSync(f); } catch { /* gone */ }
      }
    },
    // Removes cached files that no current photo uses.
    prune(validKeys) {
      let n = 0;
      for (const f of fs.readdirSync(dir)) {
        const m = f.match(/^([0-9a-f]{40})\.jpg$/);
        const stale = m ? !validKeys.has(m[1]) : /\.(tmp\.jpg|in\.heic|out\.jpg)$/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 3600000;
        if (stale) { try { fs.unlinkSync(path.join(dir, f)); n++; } catch { /* gone */ } }
      }
      return n;
    },
  };
}

module.exports = { createHeic, isHeicBuffer, HEIC_EXT };
