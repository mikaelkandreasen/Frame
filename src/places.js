'use strict';

// Turns the GPS position of a photo into a place name for the caption ("Tory Island, Ireland").
// Privacy: only used when the owner switches "Show place" on. The position is rounded to two decimals (about 1 km) before it
// leaves the server, one lookup is made per rounded spot, and the answer is kept in the database for good, so a holiday
// with 300 photos costs a handful of lookups. The service is OpenStreetMap's Nominatim by default (GEOCODER_URL can point to
// your own server; an empty GEOCODER_URL switches lookups off). Requests are sent one at a time, at most one per 1.1 seconds,
// as the service's usage policy asks.
const LOCAL = ['island', 'village', 'hamlet', 'town', 'city', 'municipality', 'suburb', 'county', 'state'];

const keyOf = (lat, lon) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

const clean = (x) => String(x).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80);

// the smallest named place of the answer ("Tory Island") and the country ("Ireland"), kept apart so they can fill the caption form
function parts(json) {
  const a = (json && json.address) || {};
  const local = LOCAL.map((k) => a[k]).find((v) => typeof v === 'string' && v.trim());
  const country = typeof a.country === 'string' ? clean(a.country) : '';
  const city = local ? clean(local) : '';
  return { city: city === country ? '' : city, country };
}

// "Tory Island, Ireland"
const join = (c) => [c.city, c.country].filter(Boolean).join(', ');
const format = (json) => join(parts(json));

function createPlaces({ db, url, userAgent, enabled, fetchFn = globalThis.fetch, gapMs = 1100 }) {
  const sel = db.prepare('SELECT name, city, country FROM places WHERE k = ? AND lang = ?');
  const put = db.prepare('INSERT OR REPLACE INTO places (k, lang, name, city, country, at) VALUES (?, ?, ?, ?, ?, ?)');
  // rows from before the name was kept in two parts have no city or country yet: they are looked up again once
  const complete = (r) => !!r && r.city !== null && r.country !== null;
  const todo = new Map(); // `lang|key` -> {lat, lon, lang}
  const retryAt = new Map(); // key -> when to try again after a failure
  let running = false;

  const LANGS = ['en', 'da'];
  const langOf = (l) => (LANGS.includes(l) ? l : 'en');

  // {name, city, country, stale} of a known spot, or null
  const nameFor = (lat, lon, lang) => {
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    const r = sel.get(keyOf(lat, lon), langOf(lang));
    return r && r.name ? { name: r.name, city: r.city || '', country: r.country || '', stale: !complete(r) } : null;
  };

  async function lookup(lat, lon, lang) {
    const u = new URL(url);
    u.searchParams.set('format', 'jsonv2');
    u.searchParams.set('lat', lat.toFixed(2));
    u.searchParams.set('lon', lon.toFixed(2));
    u.searchParams.set('zoom', '12');
    u.searchParams.set('addressdetails', '1');
    u.searchParams.set('accept-language', lang);
    const r = await fetchFn(u, { headers: { 'User-Agent': userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 429 || r.status >= 500) throw Object.assign(new Error('busy'), { slow: true });
    if (!r.ok) throw new Error(`geocoder ${r.status}`);
    return parts(await r.json());
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      while (todo.size && enabled() && url) {
        const [tk, pos] = todo.entries().next().value;
        todo.delete(tk);
        const { lang } = pos;
        const k = keyOf(pos.lat, pos.lon);
        if (complete(sel.get(k, lang))) continue;
        try {
          const got = await lookup(pos.lat, pos.lon, lang);
          const name = join(got);
          if (name) put.run(k, lang, name, got.city, got.country, Date.now());
          else retryAt.set(tk, Date.now() + 30 * 86400000); // nothing to name here (open sea): ask again in a month
        } catch (e) {
          retryAt.set(tk, Date.now() + (e.slow ? 15 * 60000 : 3600000));
        }
        await new Promise((r) => setTimeout(r, gapMs));
      }
    } finally { running = false; }
  }

  return {
    nameFor,
    // Remember that these positions need a name; they are looked up in the background.
    want(points, langIn) {
      if (!enabled() || !url) return;
      const lang = langOf(langIn);
      const now = Date.now();
      for (const { lat, lon } of points) {
        if (typeof lat !== 'number' || typeof lon !== 'number') continue;
        const k = keyOf(lat, lon);
        const tk = `${lang}|${k}`;
        if (todo.has(tk) || (retryAt.get(tk) || 0) > now || complete(sel.get(k, lang))) continue;
        todo.set(tk, { lat, lon, lang });
      }
      if (todo.size) run().catch(() => {});
    },
    pending: () => todo.size,
  };
}

module.exports = { createPlaces, format, parts, keyOf };
