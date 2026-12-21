'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  intervalSec: 15,
  transition: 'fade', // fade | slide | none
  fit: 'smart', // smart (whole photo on a blurred copy) | cover | contain
  order: 'shuffle', // shuffle | newest | name
  showClock: false,
  showCaption: false,
  captionPlace: false, // caption: show the place the photo was taken (GPS from the photo, name looked up at OpenStreetMap) instead of the folder
  captionBox: false, // caption on a dark label (true) or plain text (false)
  captionDate: 'month', // year | month | day
  hideDuplicates: false, // hide phone copies of photos that are also in the Jottacloud folder
  calendar: { enabled: true, feeds: [] }, // swipe up on the frame opens the calendar; feeds = iCalendar URLs
  favorites: 'off', // off | more (favourites are shown three times as often) | only
  display: 'single', // single | collage: several photos at once (a frame account can choose its own, see view.js)
  collageGroup: 'day', // day | folder | random: which photos are put together in a collage
  onThisDay: false, // show photos from today's date in earlier years first
  night: { enabled: false, from: '22:00', to: '07:00' },
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

const FEED_URL = /^(https?|webcal):\/\/[^\s]+$/i;
function normalizeCalendar(input, base) {
  const c = input && typeof input === 'object' ? input : {};
  let feeds = base.feeds;
  if (Array.isArray(c.feeds)) {
    feeds = c.feeds.filter((f) => f && typeof f.url === 'string' && FEED_URL.test(f.url.trim()) && f.url.length <= 600).slice(0, 6)
      .map((f) => ({ name: String(f.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Calendar', url: f.url.trim() }));
  }
  return { enabled: typeof c.enabled === 'boolean' ? c.enabled : base.enabled, feeds };
}

function normalize(input = {}, base = DEFAULTS) {
  const n = input.night || {};
  const b = base.night;
  const interval = Number(input.intervalSec ?? base.intervalSec);
  return {
    intervalSec: Number.isFinite(interval) ? Math.min(3600, Math.max(3, Math.round(interval))) : base.intervalSec,
    transition: pick(input.transition ?? base.transition, ['fade', 'slide', 'none'], DEFAULTS.transition),
    fit: pick(input.fit ?? base.fit, ['smart', 'cover', 'contain'], DEFAULTS.fit),
    order: pick(input.order ?? base.order, ['shuffle', 'newest', 'name'], DEFAULTS.order),
    showClock: typeof input.showClock === 'boolean' ? input.showClock : base.showClock,
    showCaption: typeof input.showCaption === 'boolean' ? input.showCaption : base.showCaption,
    captionPlace: typeof input.captionPlace === 'boolean' ? input.captionPlace : base.captionPlace,
    captionBox: typeof input.captionBox === 'boolean' ? input.captionBox : base.captionBox,
    captionDate: pick(input.captionDate ?? base.captionDate, ['year', 'month', 'day'], DEFAULTS.captionDate),
    hideDuplicates: typeof input.hideDuplicates === 'boolean' ? input.hideDuplicates : base.hideDuplicates,
    calendar: normalizeCalendar(input.calendar, base.calendar),
    favorites: pick(input.favorites ?? base.favorites, ['off', 'more', 'only'], DEFAULTS.favorites),
    display: pick(input.display ?? base.display, ['single', 'collage'], DEFAULTS.display),
    collageGroup: pick(input.collageGroup ?? base.collageGroup, ['day', 'folder', 'random'], DEFAULTS.collageGroup),
    onThisDay: typeof input.onThisDay === 'boolean' ? input.onThisDay : base.onThisDay,
    night: {
      enabled: typeof n.enabled === 'boolean' ? n.enabled : b.enabled,
      from: TIME.test(n.from) ? n.from : b.from,
      to: TIME.test(n.to) ? n.to : b.to,
    },
  };
}

function createSettings(dataDir) {
  const file = path.join(dataDir, 'settings.json');
  let current = DEFAULTS;
  try { current = normalize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* first start */ }
  return {
    get: () => current,
    set(input) {
      current = normalize(input, current);
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(current, null, 2));
      fs.renameSync(tmp, file);
      return current;
    },
  };
}

module.exports = { createSettings, normalize, DEFAULTS };
