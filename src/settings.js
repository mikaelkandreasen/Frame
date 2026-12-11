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
  hideDuplicates: false, // hide phone copies of photos that are also in the Jottacloud folder
  favorites: 'off', // off | more (favourites are shown three times as often) | only
  onThisDay: false, // show photos from today's date in earlier years first
  night: { enabled: false, from: '22:00', to: '07:00' },
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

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
    hideDuplicates: typeof input.hideDuplicates === 'boolean' ? input.hideDuplicates : base.hideDuplicates,
    favorites: pick(input.favorites ?? base.favorites, ['off', 'more', 'only'], DEFAULTS.favorites),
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
