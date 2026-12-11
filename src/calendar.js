'use strict';
const { parseIcs, eventsInRange, zonedToUtc, validTz } = require('./ical');

const TTL_MS = 10 * 60 * 1000;
const MAX_BYTES = 5 * 1024 * 1024;

// Reads the calendar feeds (iCalendar URLs, e.g. Google "secret address in iCal format" or an iCloud shared calendar)
// that the admin has set up. Fetched by the server, cached for 10 minutes, the last good copy is used if a feed fails.
function createCalendar({ settings, tz }) {
  const zone = validTz(tz) ? tz : 'Europe/Copenhagen';
  const cache = new Map(); // url -> { at, parsed, ok }

  async function load(url) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < TTL_MS) return hit;
    let entry = hit || { at: 0, parsed: [], ok: false };
    try {
      const u = new URL(url.replace(/^webcal:/i, 'https:'));
      if (!/^https?:$/.test(u.protocol)) throw new Error('protocol');
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 10000);
      try {
        const res = await fetch(u, { signal: ctl.signal, headers: { Accept: 'text/calendar' } });
        if (!res.ok) throw new Error(`http ${res.status}`);
        const text = await res.text();
        if (text.length > MAX_BYTES) throw new Error('too large');
        entry = { at: Date.now(), parsed: parseIcs(text, zone), ok: true };
      } finally { clearTimeout(to); }
    } catch {
      entry = { ...entry, at: Date.now() - TTL_MS + 60000, ok: false }; // keep the old copy, try again in a minute
    }
    cache.set(url, entry);
    return entry;
  }

  return {
    zone,
    dayStartMs: (y, m, d) => zonedToUtc(y, m, d, 0, 0, 0, zone),
    async events(fromMs, toMs) {
      const feeds = settings.get().calendar.feeds;
      const results = await Promise.all(feeds.map((f) => load(f.url)));
      const events = [];
      results.forEach((r, i) => { for (const e of eventsInRange(r.parsed, fromMs, toMs, zone)) events.push({ ...e, feed: i }); });
      events.sort((a, b) => a.start - b.start);
      return { events: events.slice(0, 1500), feeds: feeds.map((f, i) => ({ name: f.name, ok: results[i].ok })) };
    },
    forget() { cache.clear(); },
  };
}

module.exports = { createCalendar };
