/* Collage logic for the frame. The pure functions (layouts, grouping) have no DOM access, so they are unit tested in Node. */
(function (root) {
  'use strict';

  // Cell rectangles as fractions of the screen (x, y, w, h) for a landscape screen. A portrait screen uses the transposed layout.
  const LAYOUTS = [
    { name: 'two', cells: [[0, 0, .5, 1], [.5, 0, .5, 1]] },
    { name: 'three', cells: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]] },
    { name: 'big-two', cells: [[0, 0, .62, 1], [.62, 0, .38, .5], [.62, .5, .38, .5]] },
    { name: 'grid4', cells: [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]] },
    { name: 'big-four', cells: [[0, 0, .5, 1], [.5, 0, .25, .5], [.75, 0, .25, .5], [.5, .5, .25, .5], [.75, .5, .25, .5]] },
    { name: 'grid6', cells: [[0, 0, 1 / 3, .5], [1 / 3, 0, 1 / 3, .5], [2 / 3, 0, 1 / 3, .5], [0, .5, 1 / 3, .5], [1 / 3, .5, 1 / 3, .5], [2 / 3, .5, 1 / 3, .5]] },
  ];

  const transpose = (c) => [c[1], c[0], c[3], c[2]];

  function cellsFor(layout, screenAr) {
    return screenAr >= 1 ? layout.cells : layout.cells.map(transpose);
  }

  // All assignments of n photos to n cells (n <= 6 gives at most 720).
  function* perms(n) {
    const a = Array.from({ length: n }, (_, i) => i);
    function* rec(k) {
      if (k === n) { yield a.slice(); return; }
      for (let i = k; i < n; i++) {
        [a[k], a[i]] = [a[i], a[k]];
        yield* rec(k + 1);
        [a[k], a[i]] = [a[i], a[k]];
      }
    }
    yield* rec(0);
  }

  // How much of a photo is cropped when it fills a cell (cover): 0 = none. ar = width / height.
  function cropCost(photoAr, cellAr) {
    return Math.abs(Math.log(photoAr / cellAr));
  }

  /**
   * Best layout for these photos on a screen. photos: [{ar}] (width/height). Returns { name, tiles: [{index, rect:[x,y,w,h]}], cost }
   * where tiles[i] shows photos[index]. A portrait photo ends up in a tall cell, a landscape photo in a wide one.
   */
  function chooseLayout(photos, screenAr) {
    const n = photos.length;
    if (n === 1) return { name: 'one', cost: 0, tiles: [{ index: 0, rect: [0, 0, 1, 1] }] };
    let best = null;
    for (const layout of LAYOUTS) {
      if (layout.cells.length !== n) continue;
      const cells = cellsFor(layout, screenAr);
      const cellAr = cells.map((c) => (c[2] * screenAr) / c[3]);
      for (const perm of perms(n)) {
        let cost = 0;
        for (let i = 0; i < n; i++) cost += cropCost(photos[perm[i]].ar, cellAr[i]);
        // the large cell of a layout should get the photo that matters most: the first one (cells are ordered big first)
        if (!best || cost < best.cost - 1e-9) best = { name: layout.name, cost, tiles: perm.map((index, i) => ({ index, rect: cells[i] })) };
      }
    }
    return best;
  }

  /** How many photos fit the screen and the photo pool. */
  function pickCount(available, rng = Math.random) {
    const options = [2, 3, 3, 4, 5, 6].filter((n) => n <= available);
    if (!options.length) return Math.min(available, 1);
    return options[Math.floor(rng() * options.length)];
  }

  const dayKey = (p) => { const d = new Date(p.date); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  const groupKey = (p, group) => (group === 'day' ? dayKey(p) : group === 'folder' ? `${p.source}:${p.folder}` : 'all');

  /**
   * Chooses the photos for a new collage. order: the slideshow order (favourites and "on this day" already in it),
   * seed: index in the order of the first photo. The others come from the same day or folder if there are enough; otherwise the
   * collage gets fewer photos (never unrelated ones). group "random" simply continues in the order.
   * Returns { photos, key } (key = the group, so a replaced tile can be taken from the same group).
   */
  function pickBatch(order, seed, group, rng = Math.random) {
    const first = order[seed];
    if (!first) return { photos: [], key: null };
    const key = groupKey(first, group);
    let pool;
    if (group === 'random') {
      pool = [];
      for (let i = 1; i < order.length && pool.length < 5; i++) {
        const p = order[(seed + i) % order.length];
        if (p.id !== first.id && !pool.some((q) => q.id === p.id)) pool.push(p);
      }
    } else {
      pool = order.filter((p) => p.id !== first.id && groupKey(p, group) === key);
      pool = pool.filter((p, i) => pool.findIndex((q) => q.id === p.id) === i); // a photo can be in the order several times
      // the order is a shuffle: the first photos of the pool are already a fair sample, but their number is limited by the group
    }
    const n = pickCount(1 + pool.length, rng);
    const chosen = [first, ...pool.slice(0, Math.max(0, n - 1))];
    // a day or folder with a single photo still gets a collage: it is topped up with the next photos of the order
    for (let i = 1; chosen.length < 2 && i < order.length; i++) {
      const p = order[(seed + i) % order.length];
      if (!chosen.some((c) => c.id === p.id)) chosen.push(p);
    }
    return { photos: chosen, key };
  }

  /** A photo from the same group that is not on screen yet (for a replaced tile). null when there is none. */
  function pickReplacement(order, onScreen, group, key, startAt) {
    const used = new Set(onScreen.map((p) => p.id));
    for (let i = 0; i < order.length; i++) {
      const p = order[(startAt + i) % order.length];
      if (!used.has(p.id) && (group === 'random' || groupKey(p, group) === key)) return p;
    }
    return null;
  }

  const api = { LAYOUTS, chooseLayout, pickCount, pickBatch, pickReplacement, groupKey, cropCost };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FRcollagePure = api;
})(typeof window !== 'undefined' ? window : globalThis);
