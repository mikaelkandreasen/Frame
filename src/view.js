'use strict';

// How a frame account shows its photos: as the slideshow settings say (default), or its own choice: one at a time, or a collage.
// group: which photos are put together in one collage: the same day, the same folder, or random ones.
const MODES = ['default', 'single', 'collage']; // default: as chosen in the slideshow settings
const GROUPS = ['day', 'folder', 'random'];
const DEFAULT_VIEW = { mode: 'default', group: 'day' };

function normalizeView(input) {
  const v = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return {
    mode: MODES.includes(v.mode) ? v.mode : DEFAULT_VIEW.mode,
    group: GROUPS.includes(v.group) ? v.group : DEFAULT_VIEW.group,
  };
}

module.exports = { normalizeView, DEFAULT_VIEW, MODES, GROUPS };
