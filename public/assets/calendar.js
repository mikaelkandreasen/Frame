/* Calendar overlay for the frame: swipe up (or the calendar button / key C) opens it, swipe down, the close button,
   Escape or 2 minutes without touching it closes it. Shows a month with week numbers, and the day's events. */
(() => {
  const { t, h, api } = window.FR;
  const root = document.getElementById('cal');
  if (!root) return;
  const IDLE_MS = 120000;
  let enabled = true;
  let isOpen = false;
  let idleTimer = null;
  let month = firstOfMonth(new Date());
  let selected = startOfDay(new Date());
  let events = []; // for the shown grid
  let upcoming = [];
  let feedInfo = { feeds: [], failed: [] };
  let seq = 0;

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function firstOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  function gridStart(m) { const off = (m.getDay() + 6) % 7; return addDays(m, -off); } // Monday first
  function isoWeek(d) {
    const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
    return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  }
  const fmtTime = (ms) => new Date(ms).toLocaleTimeString(window.FR.lang, { hour: '2-digit', minute: '2-digit' });

  // the local days an event touches, as yyyy-mm-dd
  function daysOf(e) {
    const out = [];
    if (e.allDay) {
      let d = new Date(`${e.startDay}T00:00:00`);
      const last = new Date(`${e.endDay}T00:00:00`);
      for (let i = 0; d <= last && i < 62; i++, d = addDays(d, 1)) out.push(ymd(d));
    } else {
      const s = new Date(e.start);
      const en = new Date(Math.max(e.start, e.end - 1));
      for (let d = startOfDay(s), i = 0; d <= en && i < 62; i++, d = addDays(d, 1)) out.push(ymd(d));
    }
    return out;
  }
  function byDay(list) {
    const m = new Map();
    for (const e of list) for (const k of daysOf(e)) { if (!m.has(k)) m.set(k, []); m.get(k).push(e); }
    return m;
  }

  async function load() {
    const my = ++seq;
    const gs = gridStart(month);
    const ge = addDays(gs, 42);
    const today = startOfDay(new Date());
    try {
      const [grid, up] = await Promise.all([
        api(`/api/calendar?from=${ymd(gs)}&to=${ymd(ge)}`),
        api(`/api/calendar?from=${ymd(today)}&to=${ymd(addDays(today, 8))}`),
      ]);
      if (my !== seq) return;
      events = grid.events;
      upcoming = up.events;
      feedInfo = { feeds: grid.feeds, failed: grid.feeds.filter((f) => !f.ok).map((f) => f.name) };
    } catch { if (my !== seq) return; events = []; upcoming = []; feedInfo = { feeds: [], failed: [] }; }
    render();
  }

  function eventRow(e, withDay) {
    const when = e.allDay ? t('cal.all_day') : `${fmtTime(e.start)}${e.end > e.start ? `–${fmtTime(e.end)}` : ''}`;
    const day = withDay ? `${new Date(e.allDay ? `${e.startDay}T00:00:00` : e.start).toLocaleDateString(window.FR.lang, { weekday: 'short', day: 'numeric', month: 'short' })} · ` : '';
    return h('li', {}, h('span', { class: `dot f${e.feed % 6}` }), h('span', { class: 'when' }, day + when),
      h('span', { class: 'ttl' }, e.title || '—'), e.location ? h('span', { class: 'loc' }, e.location) : null);
  }

  function render() {
    const days = byDay(events);
    const gs = gridStart(month);
    const today = startOfDay(new Date());
    const head = [h('div', { class: 'wk' }, t('cal.week'))];
    for (let i = 0; i < 7; i++) head.push(h('div', { class: 'wd' }, addDays(new Date(2024, 0, 1), i).toLocaleDateString(window.FR.lang, { weekday: 'short' })));
    const cells = [];
    for (let w = 0; w < 6; w++) {
      const first = addDays(gs, w * 7);
      cells.push(h('div', { class: 'wk' }, String(isoWeek(addDays(first, 3)))));
      for (let i = 0; i < 7; i++) {
        const d = addDays(first, i);
        const list = days.get(ymd(d)) || [];
        const feeds = [...new Set(list.map((e) => e.feed % 6))].slice(0, 4);
        cells.push(h('button', { type: 'button', class: `day${d.getMonth() !== month.getMonth() ? ' other' : ''}${sameDay(d, today) ? ' today' : ''}${sameDay(d, selected) ? ' sel' : ''}`,
          'aria-label': d.toLocaleDateString(window.FR.lang, { weekday: 'long', day: 'numeric', month: 'long' }), onclick: () => { selected = d; render(); touch(); } },
        h('span', { class: 'n' }, String(d.getDate())), h('span', { class: 'dots' }, feeds.map((f) => h('span', { class: `dot f${f}` })), list.length > 4 ? h('span', { class: 'more' }, `+${list.length - 4}`) : null)));
      }
    }
    const sel = days.get(ymd(selected)) || [];
    const noFeeds = feedInfo.feeds.length === 0;
    root.replaceChildren(
      h('div', { class: 'cal-head' },
        h('button', { type: 'button', 'aria-label': t('cal.prev_month'), onclick: () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); load(); touch(); } }, '‹'),
        h('h2', {}, month.toLocaleDateString(window.FR.lang, { month: 'long', year: 'numeric' })),
        h('button', { type: 'button', 'aria-label': t('cal.next_month'), onclick: () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); load(); touch(); } }, '›'),
        h('button', { type: 'button', onclick: () => { month = firstOfMonth(today); selected = today; load(); touch(); } }, t('cal.today')),
        h('span', { class: 'sp' }),
        h('button', { type: 'button', class: 'x', 'aria-label': t('cal.close'), onclick: close }, '×')),
      h('div', { class: 'cal-body' },
        h('div', { class: 'cal-grid' }, head, cells),
        h('div', { class: 'cal-agenda' },
          h('h3', {}, selected.toLocaleDateString(window.FR.lang, { weekday: 'long', day: 'numeric', month: 'long' })),
          sel.length ? h('ul', {}, sel.map((e) => eventRow(e, false))) : h('p', { class: 'muted' }, noFeeds ? t('cal.no_feeds') : t('cal.none')),
          upcoming.length ? [h('h3', {}, t('cal.upcoming')), h('ul', {}, upcoming.slice(0, 12).map((e) => eventRow(e, true)))] : null,
          feedInfo.failed.length ? h('p', { class: 'error' }, t('cal.error', { names: feedInfo.failed.join(', ') })) : null)));
  }

  function touch() {
    clearTimeout(idleTimer);
    if (isOpen) idleTimer = setTimeout(close, IDLE_MS);
  }
  function open() {
    if (!enabled || isOpen) return;
    isOpen = true;
    const today = startOfDay(new Date());
    month = firstOfMonth(today); selected = today;
    root.hidden = false;
    document.body.classList.add('cal-open');
    render(); load(); touch();
    window.dispatchEvent(new Event('cal:open'));
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    root.hidden = true;
    document.body.classList.remove('cal-open');
    clearTimeout(idleTimer);
    window.dispatchEvent(new Event('cal:close'));
  }

  // swipe up on the picture opens, swipe down on the calendar's top edge (or anywhere outside the grid) closes
  let down = null;
  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.controls, a, select, input')) { down = null; return; }
    down = { x: e.clientX, y: e.clientY, at: Date.now(), inCal: !!e.target.closest('.cal-grid, .cal-agenda') };
    if (isOpen) touch();
  });
  document.addEventListener('pointerup', (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    const fast = Date.now() - down.at < 900;
    const d = down;
    down = null;
    if (!fast || Math.abs(dy) < 70 || Math.abs(dy) < 1.5 * Math.abs(dx)) return;
    if (!isOpen && dy < 0) open();
    else if (isOpen && dy > 0 && !d.inCal) close();
  });
  document.addEventListener('pointercancel', () => { down = null; });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) (isOpen ? close : open)();
  });
  const btn = document.getElementById('calbtn');
  if (btn) btn.addEventListener('click', () => (isOpen ? close : open)());

  window.FRcal = {
    setEnabled(v) { enabled = !!v; if (btn) btn.hidden = !enabled; if (!enabled) close(); },
    open, close, get isOpen() { return isOpen; },
  };
})();
