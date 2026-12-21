(async () => {
  await FR.init();
  const { t, h, api } = FR;
  FR.header('captions');
  const $ = (id) => document.getElementById(id);
  const PAGE = 100;

  let all = [];
  let rows = []; // what the filters let through, in the chosen order
  let shown = 0;
  const edit = new Map(); // id -> {city, country, year}: typed on this page and not saved yet
  const sel = new Set(); // ids of the ticked rows
  const cells = new Map(); // id -> {tr, city, country, year, box} for the rows on screen
  let lastTick = -1;

  const fmt = (ms) => new Date(ms).toLocaleDateString(FR.lang, { day: 'numeric', month: 'short', year: 'numeric' });
  const yearOf = (p) => new Date(p.date).getFullYear();
  // what a row shows: what is being typed, else the saved caption, else what Frame found in the photo (shown grey)
  const valuesOf = (p) => edit.get(p.id)
    || (p.cap ? { city: p.cap.city, country: p.cap.country, year: p.cap.year || '' } : { city: p.loc?.city || '', country: p.loc?.country || '', year: yearOf(p) });
  const isAuto = (p) => !edit.has(p.id) && !p.cap;

  // ---- the list: filter, sort, paint
  function build() {
    const hide = $('hide').value;
    const folder = $('folder').value;
    rows = all.filter((p) => (folder === 'all' || folder === `f:${p.folder}`)
      && !(hide !== 'none' && (p.cap || (hide === 'any' && p.loc)) && !edit.has(p.id)));
    const [key, dir] = $('sort').value.split('-');
    const sign = dir === 'asc' ? 1 : -1;
    if (key === 'name') rows.sort((a, b) => (a.folder + '/' + a.name).localeCompare(b.folder + '/' + b.name, FR.lang, { numeric: true }));
    else rows.sort((a, b) => sign * ((key === 'added' ? a.added - b.added : a.date - b.date) || a.name.localeCompare(b.name)));
    shown = 0;
    cells.clear();
    lastTick = -1;
    $('body').replaceChildren();
    $('none').hidden = rows.length > 0;
    more();
    refresh();
  }

  function more() {
    const slice = rows.slice(shown, shown + PAGE);
    $('body').append(...slice.map((p, i) => row(p, shown + i)));
    shown += slice.length;
    $('more').hidden = shown >= rows.length;
  }
  $('more').addEventListener('click', more);
  new IntersectionObserver((e) => { if (e[0].isIntersecting && !$('more').hidden) more(); }, { rootMargin: '600px' }).observe($('more'));

  function row(p, idx) {
    const v = valuesOf(p);
    const input = (name, type, extra) => h('input', { type, 'aria-label': t(`captions.col_${name}`), maxlength: type === 'text' ? '60' : null, autocomplete: 'off', ...extra });
    const box = h('input', { type: 'checkbox', 'aria-label': p.name, onclick: (e) => tick(idx, e.shiftKey) });
    box.checked = sel.has(p.id);
    const c = { city: input('city', 'text'), country: input('country', 'text'), year: input('year', 'number', { min: '1800', max: '2100', inputmode: 'numeric' }) };
    for (const k of ['city', 'country', 'year']) {
      c[k].value = v[k] ?? '';
      c[k].addEventListener('input', () => { setValues(p, { city: c.city.value, country: c.country.value, year: c.year.value }, false); });
      c[k].addEventListener('keydown', (e) => { // Ctrl+D: fill down, as in a spreadsheet
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); const above = rows[idx - 1]; if (above) setValues(p, valuesOf(above), true); }
      });
    }
    const down = h('button', { type: 'button', class: 'cap-down', title: t('captions.down'), 'aria-label': t('captions.down'), onclick: () => { const next = rows[idx + 1]; if (next) setValues(next, valuesOf(p), true); } }, '\u2193');
    const tr = h('tr', {},
      h('td', { class: 'cap-sel' }, box),
      h('td', { class: 'cap-photo' }, FR.thumb(h('img', { alt: '' }), p.id),
        h('span', {}, h('b', {}, `${p.folder ? `${p.folder} / ` : ''}${p.name}`),
          h('small', { class: 'muted' }, `${t('captions.added')} ${fmt(p.added)} \u00b7 ${t('captions.taken')} ${fmt(p.date)}`))),
      h('td', {}, c.city), h('td', {}, c.country), h('td', {}, c.year), h('td', {}, down));
    cells.set(p.id, { tr, box, ...c });
    paint(p);
    return tr;
  }

  const paint = (p) => {
    const c = cells.get(p.id);
    if (!c) return;
    c.tr.classList.toggle('auto', isAuto(p));
    c.tr.classList.toggle('dirty', edit.has(p.id));
  };

  // set the values of a row; `show` = also write them into the inputs (when they were not typed there)
  function setValues(p, v, show) {
    const cur = { city: String(v.city ?? ''), country: String(v.country ?? ''), year: v.year === null || v.year === undefined ? '' : String(v.year) };
    const base = p.cap ? { city: p.cap.city, country: p.cap.country, year: String(p.cap.year || '') } : null;
    if (base && base.city === cur.city && base.country === cur.country && base.year === cur.year) edit.delete(p.id); // back to what is saved
    else edit.set(p.id, cur);
    if (show) { const c = cells.get(p.id); if (c) { c.city.value = cur.city; c.country.value = cur.country; c.year.value = cur.year; } }
    paint(p);
    refresh();
  }

  // ---- ticking rows (shift+click ticks a range) and applying one text to all ticked rows
  function tick(idx, range) {
    const on = cells.get(rows[idx].id).box.checked;
    const [a, b] = range && lastTick >= 0 ? [Math.min(lastTick, idx), Math.max(lastTick, idx)] : [idx, idx];
    for (let i = a; i <= b; i++) {
      if (on) sel.add(rows[i].id); else sel.delete(rows[i].id);
      const c = cells.get(rows[i].id);
      if (c) c.box.checked = on;
    }
    lastTick = idx;
    refresh();
  }
  $('selall').addEventListener('change', () => {
    for (const p of rows) { if ($('selall').checked) sel.add(p.id); else sel.delete(p.id); const c = cells.get(p.id); if (c) c.box.checked = $('selall').checked; }
    refresh();
  });
  $('apply').addEventListener('click', () => {
    const v = { city: $('fcity').value.trim(), country: $('fcountry').value.trim(), year: $('fyear').value };
    for (const p of rows.filter((x) => sel.has(x.id))) {
      const cur = valuesOf(p);
      setValues(p, { city: v.city || cur.city, country: v.country || cur.country, year: v.year || cur.year }, true);
    }
  });

  function refresh() {
    const nSel = rows.filter((p) => sel.has(p.id)).length;
    $('selalltext').textContent = nSel ? t('captions.selected', { n: nSel }) : t('captions.select_all', { n: rows.length });
    $('selall').checked = rows.length > 0 && nSel === rows.length;
    $('apply').disabled = nSel === 0;
    $('count').textContent = t('captions.count', { n: rows.length, total: all.length });
    $('savebar').hidden = edit.size === 0;
    $('changed').textContent = t('captions.changed', { n: edit.size });
  }

  // ---- saving: rows with the same text are sent together
  $('save').addEventListener('click', async () => {
    const groups = new Map();
    for (const [id, v] of edit) {
      const key = JSON.stringify([v.city.trim(), v.country.trim(), v.year === '' ? null : Number(v.year)]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(id);
    }
    $('save').disabled = true;
    try {
      for (const [key, ids] of groups) {
        const [city, country, year] = JSON.parse(key);
        for (let i = 0; i < ids.length; i += 500) await api('/api/photo-caption', { method: 'PUT', json: { ids: ids.slice(i, i + 500), city, country, year } });
      }
    } catch (e) { alert(FR.err(e)); $('save').disabled = false; return; }
    $('save').disabled = false;
    edit.clear();
    await load();
    $('count').textContent = `${t('captions.saved')} \u00b7 ${$('count').textContent}`;
  });
  $('discard').addEventListener('click', () => { edit.clear(); build(); });
  addEventListener('beforeunload', (e) => { if (edit.size) { e.preventDefault(); e.returnValue = t('captions.leave'); } });

  for (const id of ['sort', 'hide', 'folder']) $(id).addEventListener('change', build);

  async function load() {
    const d = await api(`/api/photos?lang=${FR.lang}`);
    all = d.photos;
    const folders = new Map();
    for (const p of all) folders.set(p.folder, (folders.get(p.folder) || 0) + 1);
    const keep = $('folder').value || 'all';
    $('folder').replaceChildren(h('option', { value: 'all' }, t('captions.all_folders')),
      ...[...folders].sort((a, b) => a[0].localeCompare(b[0], FR.lang)).map(([f, n]) => h('option', { value: `f:${f}` }, `${f || t('captions.no_folder')} (${n})`)));
    $('folder').value = keep === 'all' || folders.has(keep.slice(2)) ? keep : 'all';
    sel.clear();
    build();
  }
  await load();
})();
