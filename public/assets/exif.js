/* Reads the date a photo was taken from the EXIF block of a JPEG. One file, used by the browser (before a photo is
   shrunk and EXIF is removed) and by the server (for photos in the Jottacloud folder). Only the first bytes of
   the file are needed. Result: milliseconds since epoch in local time, or null. */
(function (root) {
  function str(dv, at, n) {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(at + i));
    return s;
  }

  function parseDate(s) {
    const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s || '');
    if (!m) return null;
    const [y, mo, d, h, mi, se] = m.slice(1).map(Number);
    if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const t = new Date(y, mo - 1, d, h, mi, se).getTime();
    return Number.isFinite(t) && t < Date.now() + 86400000 ? t : null;
  }

  function readTiff(dv, base, end) {
    const sig = dv.getUint16(base);
    const le = sig === 0x4949;
    if (!le && sig !== 0x4d4d) return null;
    const r16 = (o) => dv.getUint16(base + o, le);
    const r32 = (o) => dv.getUint32(base + o, le);
    if (r16(2) !== 42) return null;
    const inRange = (o, n) => o >= 0 && base + o + n <= end;

    const ifd = (off) => {
      const out = new Map();
      if (off < 8 || !inRange(off, 2)) return out;
      const n = r16(off);
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12;
        if (!inRange(e, 12)) break;
        out.set(r16(e), { type: r16(e + 2), count: r32(e + 4), value: e + 8 });
      }
      return out;
    };
    const ascii = (en) => {
      if (!en || en.type !== 2 || en.count < 19) return null;
      const at = en.count > 4 ? r32(en.value) : en.value;
      return inRange(at, 19) ? str(dv, base + at, 19) : null;
    };

    const ifd0 = ifd(r32(4));
    const ptr = ifd0.get(0x8769);
    const exif = ptr ? ifd(r32(ptr.value)) : new Map();
    return parseDate(ascii(exif.get(0x9003))) ?? parseDate(ascii(exif.get(0x9004))) ?? parseDate(ascii(ifd0.get(0x0132)));
  }

  function exifDate(bytes) {
    try {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (bytes.length < 12 || dv.getUint16(0) !== 0xffd8) return null;
      let off = 2;
      while (off + 4 <= bytes.length) {
        if (bytes[off] !== 0xff) return null;
        const marker = bytes[off + 1];
        if (marker === 0xda || marker === 0xd9) return null; // image data starts: no EXIF
        const len = dv.getUint16(off + 2);
        if (marker === 0xe1 && str(dv, off + 4, 6) === 'Exif\0\0') {
          return readTiff(dv, off + 10, Math.min(bytes.length, off + 2 + len));
        }
        off += 2 + len;
      }
    } catch { /* damaged file: no date */ }
    return null;
  }

  const api = { exifDate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FRexif = api;
})(typeof window !== 'undefined' ? window : globalThis);
