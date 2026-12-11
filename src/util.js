'use strict';

function httpError(status, code) {
  const e = new Error(code);
  e.status = status;
  e.code = code;
  return e;
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
  });
  res.end(body);
}

async function readBody(req, max) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > max) throw httpError(413, 'too_large');
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > max) throw httpError(413, 'too_large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, max = 64 * 1024) {
  const buf = await readBody(req, max);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw httpError(400, 'invalid_json'); }
}

// Detects the image type from magic bytes. Only formats every modern browser can show.
// HEIC is recognised here; the server converts it to JPEG (see heic.js).
function imageKind(buf) {
  if (buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.subarray(0, 3).toString('latin1') === 'GIF') return 'gif';
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp' && buf.subarray(8, 12).toString('latin1') === 'avif') return 'avif';
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(buf.subarray(8, 12).toString('latin1'))) return 'heic';
  return null;
}

function safeName(name) {
  const base = String(name || 'photo').replace(/\.[^.]*$/, '');
  const cleaned = base.normalize('NFKD').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return cleaned || 'photo';
}

function limiter(max, windowMs) {
  const hits = new Map();
  return {
    blocked(key) {
      const h = hits.get(key);
      return !!h && h.until > Date.now() && h.count >= max;
    },
    fail(key) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || h.until <= now) hits.set(key, { count: 1, until: now + windowMs });
      else h.count += 1;
    },
    reset(key) { hits.delete(key); },
  };
}

module.exports = { httpError, sendJson, readBody, readJson, imageKind, safeName, limiter };
