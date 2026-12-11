'use strict';

// Minimal iCalendar reader for the calendar view: events, all-day events, time zones, the common recurrence rules
// (DAILY / WEEKLY with BYDAY / MONTHLY by day or "2nd Tuesday" / YEARLY, INTERVAL, COUNT, UNTIL), EXDATE and changed or
// moved single occurrences (RECURRENCE-ID). Not supported: BYSETPOS, RDATE, alarms, attendees. No dependencies.
const DAY_MS = 86400000;
const WD = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 0 };
const MAX_ITER = 3000;

function validTz(tz) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } }

const fmtCache = new Map();
function tzOffset(ts, tz) { // milliseconds the zone is ahead of UTC at ts
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); fmtCache.set(tz, f); }
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000;
}
// wall-clock time in a zone -> UTC milliseconds
function zonedToUtc(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let ts = guess - tzOffset(guess, tz);
  ts = guess - tzOffset(ts, tz);
  return ts;
}
const dayKey = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

function unfold(text) { return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/); }
function unescapeText(s) { return String(s || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim(); }

function parseLine(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const left = line.slice(0, i);
  const value = line.slice(i + 1);
  const [name, ...ps] = left.split(';');
  const params = {};
  for (const p of ps) { const [k, v] = p.split('='); if (k) params[k.toUpperCase()] = (v || '').replace(/^"|"$/g, ''); }
  return { name: name.toUpperCase(), params, value };
}

// "20261211T093000Z", "20261211T093000" (+TZID) or "20261211" (all day)
function parseDate(value, params, defTz) {
  const m = String(value).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (m[4] === undefined) return { allDay: true, y, mo, d, h: 0, mi: 0, s: 0, tz: defTz, ms: zonedToUtc(y, mo, d, 0, 0, 0, defTz) };
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6])];
  if (m[7] === 'Z') return { allDay: false, y, mo, d, h, mi, s, tz: 'UTC', ms: Date.UTC(y, mo - 1, d, h, mi, s) };
  const tz = params.TZID && validTz(params.TZID) ? params.TZID : defTz;
  return { allDay: false, y, mo, d, h, mi, s, tz, ms: zonedToUtc(y, mo, d, h, mi, s, tz) };
}

function parseRrule(v) {
  const r = {};
  for (const part of String(v).split(';')) { const [k, val] = part.split('='); if (k) r[k.toUpperCase()] = val; }
  return r;
}

function parseIcs(text, defTz) {
  const events = [];
  let cur = null;
  for (const raw of unfold(String(text))) {
    const l = parseLine(raw);
    if (!l) continue;
    if (l.name === 'BEGIN' && l.value === 'VEVENT') { cur = { exdates: [] }; continue; }
    if (l.name === 'END' && l.value === 'VEVENT') {
      if (cur && cur.start && cur.status !== 'CANCELLED') events.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    switch (l.name) {
      case 'DTSTART': cur.start = parseDate(l.value, l.params, defTz); break;
      case 'DTEND': cur.end = parseDate(l.value, l.params, defTz); break;
      case 'DURATION': { const m = l.value.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/); if (m) cur.durMs = ((+m[1] || 0) * 7 + (+m[2] || 0)) * DAY_MS + ((+m[3] || 0) * 3600 + (+m[4] || 0) * 60 + (+m[5] || 0)) * 1000; break; }
      case 'SUMMARY': cur.title = unescapeText(l.value); break;
      case 'LOCATION': cur.location = unescapeText(l.value); break;
      case 'UID': cur.uid = l.value; break;
      case 'STATUS': cur.status = l.value.toUpperCase(); break;
      case 'RRULE': cur.rrule = parseRrule(l.value); break;
      case 'EXDATE': for (const v of l.value.split(',')) { const d = parseDate(v, l.params, defTz); if (d) cur.exdates.push(d.allDay ? dayKey(d.y, d.mo, d.d) : d.ms); } break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseDate(l.value, l.params, defTz); break;
      default: break;
    }
  }
  return events;
}

// All occurrences of one event that touch [fromMs, toMs).
function expand(ev, fromMs, toMs, defTz) {
  const s = ev.start;
  let durMs;
  if (s.allDay) {
    const days = ev.end?.allDay ? Math.max(1, Math.round((ev.end.ms - s.ms) / DAY_MS)) : ev.durMs ? Math.max(1, Math.round(ev.durMs / DAY_MS)) : 1;
    durMs = days;
  } else durMs = ev.end ? Math.max(0, ev.end.ms - s.ms) : ev.durMs || 0;

  const make = (y, mo, d) => { // occurrence starting on this wall-clock date
    if (s.allDay) {
      const startMs = zonedToUtc(y, mo, d, 0, 0, 0, defTz);
      const last = new Date(Date.UTC(y, mo - 1, d + durMs - 1));
      return { allDay: true, ms: startMs, endMs: startMs + durMs * DAY_MS, startDay: dayKey(y, mo, d), endDay: dayKey(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate()) };
    }
    const ms = zonedToUtc(y, mo, d, s.h, s.mi, s.s, s.tz);
    return { allDay: false, ms, endMs: ms + durMs };
  };
  const key = (o) => (o.allDay ? o.startDay : o.ms);
  const out = [];
  const push = (o) => {
    if (ev.exdates.includes(key(o))) return;
    if (ev.overridden?.has(key(o))) return; // replaced by a changed occurrence
    if (o.endMs > fromMs && o.ms < toMs) out.push(o);
  };

  if (!ev.rrule) { push(make(s.y, s.mo, s.d)); return out; }
  const r = ev.rrule;
  const interval = Math.max(1, parseInt(r.INTERVAL, 10) || 1);
  const count = parseInt(r.COUNT, 10) || Infinity;
  const until = r.UNTIL ? parseDate(r.UNTIL, {}, defTz) : null;
  const untilMs = until ? (until.allDay ? until.ms + DAY_MS : until.ms + 1) : Infinity;
  let n = 0;
  const emit = (y, mo, d) => { // false = stop
    const o = make(y, mo, d);
    if (o.ms < s.ms - 1 && !s.allDay) return true; // before the first occurrence (weekly BYDAY in the first week)
    if (o.ms >= untilMs || n >= count) return false;
    n++;
    push(o);
    return o.ms < toMs;
  };
  const byday = r.BYDAY ? r.BYDAY.split(',').map((x) => { const m = x.match(/^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/); return m ? { n: m[1] ? parseInt(m[1], 10) : 0, wd: WD[m[2]] } : null; }).filter(Boolean) : [];
  const startDow = new Date(Date.UTC(s.y, s.mo - 1, s.d)).getUTCDay();

  for (let i = 0; i < MAX_ITER; i++) {
    if (r.FREQ === 'DAILY') {
      const d = new Date(Date.UTC(s.y, s.mo - 1, s.d + i * interval));
      if (!emit(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())) break;
    } else if (r.FREQ === 'WEEKLY') {
      const wds = (byday.length ? byday.map((b) => b.wd) : [startDow]).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      const mondayOff = (startDow + 6) % 7;
      let stop = false;
      for (const wd of wds) {
        const d = new Date(Date.UTC(s.y, s.mo - 1, s.d - mondayOff + i * 7 * interval + ((wd + 6) % 7)));
        if (!emit(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())) { stop = true; break; }
      }
      if (stop) break;
    } else if (r.FREQ === 'MONTHLY') {
      const first = new Date(Date.UTC(s.y, s.mo - 1 + i * interval, 1));
      const y = first.getUTCFullYear();
      const mo = first.getUTCMonth() + 1;
      const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      let days = [];
      if (byday.length && byday[0].n) {
        for (const b of byday) {
          const all = [];
          for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === b.wd) all.push(d);
          const pick = b.n > 0 ? all[b.n - 1] : all[all.length + b.n];
          if (pick) days.push(pick);
        }
      } else if (r.BYMONTHDAY) days = r.BYMONTHDAY.split(',').map((x) => { const v = parseInt(x, 10); return v < 0 ? dim + 1 + v : v; });
      else days = [s.d];
      days = days.filter((d) => d >= 1 && d <= dim).sort((a, b) => a - b);
      let stop = false;
      for (const d of days) if (!emit(y, mo, d)) { stop = true; break; }
      if (stop) break;
    } else if (r.FREQ === 'YEARLY') {
      const y = s.y + i * interval;
      if (new Date(Date.UTC(y, s.mo - 1, s.d)).getUTCMonth() === s.mo - 1 && !emit(y, s.mo, s.d)) break;
    } else { push(make(s.y, s.mo, s.d)); break; } // unknown rule: show the first occurrence only
  }
  return out;
}

// parsed: events from parseIcs. Returns display events in [fromMs, toMs), sorted.
function eventsInRange(parsed, fromMs, toMs, defTz) {
  const overrides = new Map(); // uid -> Set of replaced occurrence keys
  for (const e of parsed) {
    if (e.recurrenceId && e.uid) {
      if (!overrides.has(e.uid)) overrides.set(e.uid, new Set());
      overrides.get(e.uid).add(e.recurrenceId.allDay ? dayKey(e.recurrenceId.y, e.recurrenceId.mo, e.recurrenceId.d) : e.recurrenceId.ms);
    }
  }
  const out = [];
  for (const e of parsed) {
    if (!e.recurrenceId && e.uid) e.overridden = overrides.get(e.uid);
    for (const o of expand(e, fromMs, toMs, defTz)) {
      out.push({ title: e.title || '', location: e.location || '', allDay: o.allDay, start: o.ms, end: o.endMs, ...(o.allDay ? { startDay: o.startDay, endDay: o.endDay } : {}) });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

module.exports = { parseIcs, eventsInRange, zonedToUtc, validTz };
