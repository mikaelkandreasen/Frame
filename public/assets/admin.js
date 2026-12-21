(async () => {
  await FR.init();
  const { t, h, api } = FR;
  FR.header('admin');
  const me = await FR.me();
  const isAdmin = me.role === 'owner' || me.role === 'admin';
  const $ = (id) => document.getElementById(id);

  // each section is shown only to the roles that may use it (the server checks again)
  document.querySelectorAll('[data-role="admin"]').forEach((el) => { if (!isAdmin) el.remove(); });

  // ---- side menu: one category at a time, the menu slides over the page (no scrolling up and down)
  const CATS = ['overview', 'photos', 'slideshow', 'users', 'account'];
  const cats = CATS.filter((c) => document.querySelector(`[data-cat="${c}"]`));
  const menuBtn = h('button', { type: 'button', class: 'menu-btn', 'aria-controls': 'sidemenu', 'aria-expanded': 'false' });
  const backdrop = h('div', { class: 'side-backdrop', hidden: true });
  const side = h('nav', { id: 'sidemenu', class: 'sidemenu', 'aria-label': t('menu.label') },
    h('div', { class: 'side-head' }, h('strong', {}, t('menu.label')), h('button', { type: 'button', class: 'side-close', 'aria-label': t('gallery.close') }, '×')),
    cats.map((c) => h('a', { href: `#${c}`, 'data-go': c }, t(`cat.${c}`))));
  document.querySelector('main').before(menuBtn);
  document.body.append(backdrop, side);
  const setMenu = (open) => {
    side.classList.toggle('open', open);
    backdrop.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) side.querySelector('a[aria-current]')?.focus(); else if (document.activeElement && side.contains(document.activeElement)) menuBtn.focus();
  };
  function showCat(c) {
    if (!cats.includes(c)) c = cats[0];
    for (const el of document.querySelectorAll('[data-cat]')) el.hidden = el.dataset.cat !== c;
    for (const a of side.querySelectorAll('a')) { if (a.dataset.go === c) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    menuBtn.textContent = `\u2630  ${t(`cat.${c}`)}`;
    if (location.hash !== `#${c}`) history.replaceState(null, '', `#${c}`);
    window.scrollTo(0, 0);
  }
  menuBtn.addEventListener('click', () => setMenu(!side.classList.contains('open')));
  backdrop.addEventListener('click', () => setMenu(false));
  side.querySelector('.side-close').addEventListener('click', () => setMenu(false));
  side.addEventListener('click', (e) => { const a = e.target.closest('a[data-go]'); if (!a) return; e.preventDefault(); showCat(a.dataset.go); setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  window.addEventListener('hashchange', () => showCat(location.hash.slice(1)));
  showCat(location.hash.slice(1));

  const fmtDate = (ms) => new Date(ms).toLocaleString(FR.lang, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fmtBytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} kB`);
  const deviceName = (ua) => {
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '?';
    const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
    return `${os}${br ? ` · ${br}` : ''}`;
  };

  const syncError = (code) => t({ failed: 'admin.sync_err.failed', empty_remote: 'admin.sync_err.empty_remote', bad_name: 'admin.sync_err.bad_name', bad_remote: 'admin.sync_err.bad_remote' }[code] || 'admin.sync_err.failed');

  // ---- status
  async function renderStatus(data) {
    const s = data || await api('/api/status');
    $('ver').textContent = `SAEM Frame v${s.version}`;
    if (!isAdmin) return;
    const sync = s.sync;
    const syncLine = !sync ? h('p', { class: 'muted' }, t('admin.sync_none'))
      : sync.ok ? h('p', { class: 'ok' }, t('admin.sync_ok', { date: fmtDate(sync.lastOk || sync.at), n: sync.files }))
        : h('p', { class: 'error' }, t('admin.sync_failed', { date: fmtDate(sync.at), ok: sync.lastOk ? fmtDate(sync.lastOk) : t('admin.never') }));
    $('status').replaceChildren(...[
      h('div', { class: 'row between' }, h('h2', {}, t('admin.status')),
        h('button', { type: 'button', onclick: async () => { renderStatus(await api('/api/rescan', { method: 'POST' })); loadUploads(); } }, t('admin.rescan'))),
      h('p', {}, h('strong', {}, t('admin.total', { n: s.total }))),
      h('p', { class: 'muted' }, t('admin.from_uploads', { n: s.uploads }), ' · ', t('admin.from_library', { n: s.library })),
      s.newest ? h('p', { class: 'muted' }, t('admin.newest', { date: new Date(s.newest).toLocaleDateString(FR.lang, { day: 'numeric', month: 'long', year: 'numeric' }) })) : null,
      !s.libraryMounted ? h('p', { class: 'error' }, t('admin.library_missing')) : null,
      h('p', { class: s.heic.available ? 'muted' : 'error' }, s.heic.available ? t('admin.heic_ok', { tool: s.heic.converter }) : t('admin.heic_missing')),
      h('h3', {}, t('admin.sync')), syncLine,
      sync?.sources?.length ? h('ul', { class: 'muted' }, sync.sources.map((x) => h('li', { class: x.ok ? '' : 'error' }, `${x.name || t('admin.sync_root')}: `, x.ok ? t('admin.sync_files', { n: x.files }) : syncError(x.error)))) : null,
      s.disk ? h('p', { class: 'muted' }, t('admin.disk', { free: fmtBytes(s.disk.free), total: fmtBytes(s.disk.total) })) : null,
      h('p', { class: 'muted' }, t('admin.sizes', { lib: fmtBytes(s.bytes.library), up: fmtBytes(s.bytes.uploads), th: fmtBytes(s.bytes.thumbs) })),
      s.folders.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('admin.folders')), h('th', {}, '#'))),
        h('tbody', {}, s.folders.map((f) => h('tr', {}, h('td', {}, f.name), h('td', {}, String(f.count)))))) : null,
    ].filter(Boolean));
  }

  // ---- upload: FR.prepare removes EXIF/GPS and shrinks the photo, but keeps the date it was taken
  const prepare = (f) => FR.prepare(f);

  async function upload(files) {
    const list = [...files];
    if (!list.length) return;
    const bar = $('bar');
    const msg = $('upmsg');
    bar.hidden = false;
    let done = 0;
    let ok = 0;
    let skipped = 0;
    const failed = [];
    let i = 0;
    const worker = async () => {
      while (i < list.length) {
        const f = list[i++];
        try {
          const { blob, name, taken, geo } = await prepare(f);
          const r = await api(`/api/upload?name=${encodeURIComponent(name)}&taken=${taken}${geo ? `&lat=${geo.lat}&lon=${geo.lon}` : ''}`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
          if (r.duplicate) skipped++; else ok++;
        } catch (e) { failed.push(f.name); }
        done++;
        bar.firstChild.style.width = `${Math.round((done / list.length) * 100)}%`;
        msg.textContent = t('admin.upload_progress', { done, total: list.length });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    msg.textContent = t('admin.upload_done', { ok }) + (skipped ? ` ${t('admin.upload_skipped', { n: skipped })}` : '') + (failed.length ? ` ${t('admin.upload_failed', { n: failed.length, names: failed.slice(0, 3).join(', ') })}` : '');
    bar.hidden = true;
    bar.firstChild.style.width = '0';
    $('files').value = '';
    if (isAdmin) renderStatus();
    loadUploads();
  }
  $('pick').addEventListener('click', () => $('files').click());
  $('files').addEventListener('change', (e) => upload(e.target.files));

  // ---- uploaded photos (family sees only their own)
  async function loadUploads() {
    const list = await api('/api/uploads');
    $('empty').hidden = list.length > 0;
    $('delall').hidden = !isAdmin || list.length === 0;
    $('thumbs').replaceChildren(...list.map((p) => h('figure', { title: p.by ? t('gallery.by', { name: p.by }) : '' },
      FR.thumb(h('img', { alt: '' }), p.id),
      h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!confirm(t('admin.delete_confirm'))) return;
        try { await api(`/api/photos/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); } catch (e) { alert(FR.err(e)); return; }
        if (isAdmin) renderStatus();
        loadUploads();
      } }, t('admin.delete')))));
  }
  $('delall').addEventListener('click', async () => {
    const st = await api('/api/status');
    if (!st.uploads || !confirm(t('admin.delete_all_confirm', { n: st.uploads }))) return;
    const r = await api('/api/uploads', { method: 'DELETE' });
    $('upmsg').textContent = t('admin.delete_all_done', { n: r.deleted });
    renderStatus(); loadUploads();
  });

  // ---- settings
  async function renderSettings() {
    const s = await api('/api/settings');
    const sel = (id, opts, val, prefix) => h('select', { id }, opts.map((o) => h('option', { value: o, selected: o === val }, t(`${prefix}.${o}`))));
    const msg = h('p', { class: 'ok', role: 'status' });
    const intervals = [5, 10, 15, 30, 60, 120, 300, 900];
    if (!intervals.includes(s.intervalSec)) intervals.push(s.intervalSec);
    const form = h('form', {},
      h('h2', {}, t('admin.settings')),
      h('div', { class: 'grid2' },
        h('div', {}, h('label', { for: 's-int' }, t('admin.interval')),
          h('select', { id: 's-int' }, intervals.sort((a, b) => a - b).map((n) => h('option', { value: n, selected: n === s.intervalSec }, String(n))))),
        h('div', {}, h('label', { for: 's-tr' }, t('admin.transition')), sel('s-tr', ['fade', 'slide', 'none'], s.transition, 'admin.transition')),
        h('div', {}, h('label', { for: 's-fit' }, t('admin.fit')), sel('s-fit', ['smart', 'cover', 'contain'], s.fit, 'admin.fit')),
        h('div', {}, h('label', { for: 's-ord' }, t('admin.order')), sel('s-ord', ['shuffle', 'newest', 'name'], s.order, 'admin.order')),
        h('div', {}, h('label', { for: 's-disp' }, t('admin.display')), sel('s-disp', ['single', 'collage'], s.display, 'admin.display')),
        h('div', {}, h('label', { for: 's-cgrp' }, t('admin.collage_group')), sel('s-cgrp', ['day', 'folder', 'random'], s.collageGroup, 'admin.collage_group'))),
      h('p', { class: 'muted' }, t('admin.display_help')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-clock', checked: s.showClock }), t('admin.show_clock')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-cap', checked: s.showCaption }), t('admin.show_caption')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-box', checked: s.captionBox }), t('admin.caption_box')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-place', checked: s.captionPlace }), t('admin.caption_place')),
      h('p', { class: 'muted' }, t('admin.caption_place_help')),
      h('div', {}, h('label', { for: 's-cdate' }, t('admin.caption_date')), sel('s-cdate', ['year', 'month', 'day'], s.captionDate, 'admin.caption_date')),
      h('div', {}, h('label', { for: 's-fav' }, t('admin.favorites')), sel('s-fav', ['off', 'more', 'only'], s.favorites, 'admin.favorites')),
      h('h3', {}, t('admin.calendar')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-cal', checked: s.calendar.enabled }), t('admin.calendar_enabled')),
      h('label', { for: 's-feeds' }, t('admin.calendar_feeds')),
      h('textarea', { id: 's-feeds', rows: 3, spellcheck: 'false', placeholder: 'Familie | https://calendar.google.com/calendar/ical/.../basic.ics' }, s.calendar.feeds.map((f) => `${f.name} | ${f.url}`).join('\n')),
      h('p', { class: 'muted' }, t('admin.calendar_help')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-hide', checked: s.hideDuplicates }), t('admin.hide_duplicates')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-otd', checked: s.onThisDay }), t('admin.on_this_day')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-night', checked: s.night.enabled }), t('admin.night')),
      h('div', { class: 'grid2' },
        h('div', {}, h('label', { for: 's-from' }, t('admin.night_from')), h('input', { type: 'time', id: 's-from', value: s.night.from })),
        h('div', {}, h('label', { for: 's-to' }, t('admin.night_to')), h('input', { type: 'time', id: 's-to', value: s.night.to }))),
      h('p', {}, h('button', { class: 'primary', type: 'submit' }, t('admin.save'))), msg);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/settings', { method: 'PUT', json: {
          intervalSec: Number($('s-int').value), transition: $('s-tr').value, fit: $('s-fit').value, order: $('s-ord').value,
          showClock: $('s-clock').checked, showCaption: $('s-cap').checked, captionPlace: $('s-place').checked, captionBox: $('s-box').checked, captionDate: $('s-cdate').value, onThisDay: $('s-otd').checked, favorites: $('s-fav').value, display: $('s-disp').value, collageGroup: $('s-cgrp').value, hideDuplicates: $('s-hide').checked,
          calendar: { enabled: $('s-cal').checked, feeds: $('s-feeds').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf('|'); return i < 0 ? { name: '', url: l } : { name: l.slice(0, i).trim(), url: l.slice(i + 1).trim() }; }) },
          night: { enabled: $('s-night').checked, from: $('s-from').value, to: $('s-to').value },
        } });
        msg.className = 'ok';
        msg.textContent = t('admin.saved');
      } catch (ex) { msg.className = 'error'; msg.textContent = FR.err(ex); }
    });
    $('settings').replaceChildren(form);
  }

  // ---- users
  async function renderUsers() {
    const users = await api('/api/users');
    const roles = me.role === 'owner' ? ['owner', 'admin', 'family', 'viewer'] : ['family', 'viewer'];
    const msg = h('p', { role: 'status' });
    const say = (text, bad) => { msg.className = bad ? 'error' : 'ok'; msg.textContent = text; };
    const patch = async (u, body, done) => {
      try { await api(`/api/users/${u.id}`, { method: 'PATCH', json: body }); say(t('users.saved')); await renderUsers(); renderDevices(); } catch (e) { say(FR.err(e), true); }
      return done;
    };
    const rows = users.map((u) => {
      const mine = u.id === me.id;
      const editable = !mine && (me.role === 'owner' || ['family', 'viewer'].includes(u.role));
      const roleSel = h('select', { disabled: !editable, 'aria-label': t('users.role') }, (me.role === 'owner' ? ['owner', 'admin', 'family', 'viewer'] : ['family', 'viewer'])
        .concat(roles.includes(u.role) ? [] : [u.role]).map((r) => h('option', { value: r, selected: r === u.role }, t(`role.${r}`))));
      roleSel.addEventListener('change', () => patch(u, { role: roleSel.value }));
      return h('tr', {},
        h('td', {}, u.name, mine ? ` (${t('devices.this')})` : ''),
        h('td', {}, roleSel),
        h('td', { class: u.active ? 'ok' : 'error' }, u.active ? t('users.active') : t('users.disabled')),
        h('td', { class: 'actions' }, editable ? [
          u.role === 'viewer' ? [h('button', { type: 'button', onclick: () => openSelection(u) }, u.album ? t('users.selection_n', { n: u.album.folders.length + (u.album.uploads ? 1 : 0) }) : t('users.selection')), ' '] : null,
          h('button', { type: 'button', onclick: () => patch(u, { active: !u.active }) }, u.active ? t('users.disable') : t('users.enable')), ' ',
          h('button', { type: 'button', onclick: () => { const pw = prompt(t('users.reset_prompt', { name: u.name })); if (pw) patch(u, { password: pw }); } }, t('users.reset')),
        ] : null));
    });
    async function openSelection(u) {
      const f = await api('/api/folders');
      const all = h('input', { type: 'radio', name: 'sel', checked: !u.album });
      const some = h('input', { type: 'radio', name: 'sel', checked: !!u.album });
      const boxes = f.folders.map((x) => [x.name, h('input', { type: 'checkbox', checked: !!u.album?.folders.includes(x.name) })]);
      const up = h('input', { type: 'checkbox', checked: !!u.album?.uploads });
      const v = u.view || { mode: 'default', group: 'day' };
      const modeSel = h('select', { 'aria-label': t('users.view_mode') }, ['default', 'single', 'collage'].map((m) => h('option', { value: m, selected: v.mode === m }, t(`users.view_${m}`))));
      const groupSel = h('select', { 'aria-label': t('users.view_group') }, ['day', 'folder', 'random'].map((g) => h('option', { value: g, selected: v.group === g }, t(`users.group_${g}`))));
      const syncGroup = () => { groupSel.disabled = modeSel.value !== 'collage'; };
      modeSel.addEventListener('change', syncGroup);
      syncGroup();
      const panel = h('form', { class: 'selection' },
        h('h3', {}, `${t('users.selection')}: ${u.name}`), h('p', { class: 'muted' }, t('users.selection_help')),
        h('label', { class: 'check' }, all, t('users.selection_all')),
        h('label', { class: 'check' }, some, t('users.selection_chosen')),
        h('div', { class: 'folders' },
          boxes.map(([name, box]) => h('label', { class: 'check' }, box, `${name === '/' ? t('users.selection_root') : name} (${f.folders.find((x) => x.name === name).count})`)),
          h('label', { class: 'check' }, up, t('users.selection_uploads', { n: f.uploads }))),
        h('h3', {}, t('users.view')), h('p', { class: 'muted' }, t('users.view_help')),
        h('p', { class: 'row' }, modeSel, groupSel),
        h('p', {}, h('button', { class: 'primary', type: 'submit' }, t('admin.save')), ' ', h('button', { type: 'button', onclick: () => panel.remove() }, t('gallery.close'))));
      panel.addEventListener('submit', (e) => {
        e.preventDefault();
        patch(u, { album: all.checked ? null : { folders: boxes.filter(([, b]) => b.checked).map(([n]) => n), uploads: up.checked }, view: { mode: modeSel.value, group: groupSel.value } });
      });
      $('users').querySelector('.selection')?.remove();
      $('users').append(panel);
    }
    const nameIn = h('input', { id: 'u-name', required: true, autocomplete: 'off', 'aria-label': t('users.name'), placeholder: t('users.name') });
    const roleIn = h('select', { id: 'u-role', 'aria-label': t('users.role') }, roles.map((r) => h('option', { value: r, selected: r === 'family' }, t(`role.${r}`))));
    const pwIn = h('input', { id: 'u-pw', type: 'password', required: true, minlength: 10, autocomplete: 'new-password', 'aria-label': t('users.password'), placeholder: t('users.password') });
    const form = h('form', { class: 'row' }, nameIn, roleIn, pwIn, h('button', { class: 'primary', type: 'submit' }, t('users.create')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/users', { method: 'POST', json: { name: nameIn.value, role: roleIn.value, password: pwIn.value } });
        await renderUsers();
        $('users').append(h('p', { class: 'ok' }, t('users.created')));
      } catch (ex) { say(FR.err(ex), true); }
    });
    $('users').replaceChildren(
      h('h2', {}, t('users.title')),
      h('p', { class: 'muted' }, t('users.help')),
      h('ul', { class: 'muted' }, roles.map((r) => h('li', {}, h('strong', {}, t(`role.${r}`)), ': ', t(`role.${r}.help`)))),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('users.name')), h('th', {}, t('users.role')), h('th', {}, ''), h('th', {}, ''))), h('tbody', {}, rows)),
      h('h3', {}, t('users.create')), form, msg);
  }

  // ---- devices (all signed-in sessions; family and frame accounts see their own)
  async function renderDevices() {
    const list = await api('/api/sessions');
    $('devices').replaceChildren(
      h('h2', {}, t('devices.title')),
      h('table', {}, h('thead', {}, h('tr', {},
        isAdmin ? h('th', {}, t('users.name')) : null, h('th', {}, t('devices.device')), h('th', {}, 'IP'), h('th', {}, t('devices.last_seen')), h('th', {}, ''))),
      h('tbody', {}, list.map((s) => h('tr', {},
        isAdmin ? h('td', {}, `${s.name} · ${t(`role.${s.role}`)}`) : null,
        h('td', {}, deviceName(s.ua), s.current ? ` (${t('devices.this')})` : ''),
        h('td', {}, s.ip || ''),
        h('td', {}, fmtDate(s.lastSeen)),
        h('td', { class: 'actions' }, h('button', { type: 'button', onclick: async () => {
          await api(`/api/sessions/${s.id}`, { method: 'DELETE' });
          if (s.current) location.href = '/login'; else renderDevices();
        } }, t('devices.logout'))))))));
  }

  // ---- my account
  function renderAccount() {
    const msg = h('p', { role: 'status' });
    const cur = h('input', { type: 'password', required: true, autocomplete: 'current-password', 'aria-label': t('account.current'), placeholder: t('account.current') });
    const next = h('input', { type: 'password', required: true, minlength: 10, autocomplete: 'new-password', 'aria-label': t('account.new'), placeholder: t('account.new') });
    const form = h('form', { class: 'row' }, cur, next, h('button', { type: 'submit' }, t('account.save')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/me/password', { method: 'POST', json: { current: cur.value, next: next.value } });
        msg.className = 'ok'; msg.textContent = t('account.saved'); cur.value = ''; next.value = '';
      } catch (ex) { msg.className = 'error'; msg.textContent = FR.err(ex); }
    });
    $('account').replaceChildren(h('h2', {}, t('account.title')), form, msg);
  }

  // ---- possible duplicates: phone copies of photos that are also in the Jottacloud folder
  async function renderDups() {
    const list = await api('/api/duplicates');
    $('dups').replaceChildren(
      h('h2', {}, t('dups.title')), h('p', { class: 'muted' }, t('dups.help')),
      list.length === 0 ? h('p', { class: 'muted' }, t('dups.none')) : h('div', {},
        h('p', {}, h('strong', {}, t('dups.found', { n: list.length })), ' ',
          h('button', { class: 'danger', type: 'button', onclick: async () => {
            if (!confirm(t('dups.confirm', { n: list.length }))) return;
            await api('/api/duplicates', { method: 'DELETE' });
            renderStatus(); loadUploads(); renderDups();
          } }, t('dups.delete'))),
        h('table', {}, h('tbody', {}, list.slice(0, 50).map((d) => h('tr', {}, h('td', {}, d.upload.name), h('td', {}, '≈'), h('td', {}, `${d.library.folder ? `${d.library.folder}/` : ''}${d.library.name}`)))))));
  }

  // ---- inbox: photos sent through guest links wait here until approved
  async function renderInbox() {
    const list = await api('/api/pending');
    const msg = h('p', { class: 'ok', role: 'status' });
    const refresh = () => { renderInbox(); if (isAdmin) renderStatus(); loadUploads(); };
    const act = (fn) => async () => { try { await fn(); } catch (e) { alert(FR.err(e)); } };
    $('inbox').replaceChildren(
      h('div', { class: 'row between' }, h('h2', {}, t('inbox.title'), list.length ? ` · ${t('inbox.waiting', { n: list.length })}` : ''),
        list.length ? h('div', {},
          h('button', { class: 'primary', type: 'button', onclick: act(async () => {
            const r = await api('/api/pending/approve-all', { method: 'POST' });
            await refresh(); $('inbox').append(h('p', { class: 'ok' }, t('inbox.done', r)));
          }) }, t('inbox.approve_all')), ' ',
          h('button', { class: 'danger', type: 'button', onclick: act(async () => {
            if (!confirm(t('inbox.reject_all_confirm', { n: list.length }))) return;
            await api('/api/pending', { method: 'DELETE' }); refresh();
          }) }, t('inbox.reject_all'))) : null),
      list.length ? null : h('p', { class: 'muted' }, t('inbox.empty')),
      h('div', { class: 'thumbs' }, list.map((p) => h('figure', { title: `${p.guest || ''} ${p.label}`.trim() },
        h('img', { src: `/pending/${p.id}`, alt: '', loading: 'lazy' }),
        h('figcaption', { class: 'muted' }, p.guest ? `${p.guest} · ${p.label}` : p.label),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'primary', onclick: act(async () => { await api(`/api/pending/${p.id}/approve`, { method: 'POST' }); refresh(); }) }, t('inbox.approve')),
          h('button', { type: 'button', class: 'danger', onclick: act(async () => { await api(`/api/pending/${p.id}`, { method: 'DELETE' }); refresh(); }) }, t('inbox.reject')))))),
      msg);
  }

  // ---- guest links
  async function renderInvites(created) {
    const list = await api('/api/invites');
    const status = (i) => (i.revoked ? 'revoked' : i.expiresAt < Date.now() ? 'expired' : i.used >= i.maxFiles ? 'full' : 'active');
    const label = h('input', { required: true, maxlength: 60, 'aria-label': t('invites.label'), placeholder: t('invites.label') });
    const days = h('input', { type: 'number', min: 1, max: 30, value: 7, placeholder: t('invites.days'), 'aria-label': t('invites.days'), title: t('invites.days') });
    const max = h('input', { type: 'number', min: 1, max: 200, value: 50, placeholder: t('invites.max'), 'aria-label': t('invites.max'), title: t('invites.max') });
    const form = h('form', { class: 'row' }, label, days, max, h('button', { class: 'primary', type: 'submit' }, t('invites.create')));
    const msg = h('p', { class: 'error', role: 'alert' });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/invites', { method: 'POST', json: { label: label.value, days: Number(days.value), maxFiles: Number(max.value) } });
        renderInvites({ url: `${location.origin}${r.path}`, label: label.value });
      } catch (ex) { msg.textContent = FR.err(ex); }
    });
    let box = '';
    if (created) {
      const copy = h('button', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(created.url); copy.textContent = t('invites.copied'); } catch { input.select(); } } }, t('invites.copy'));
      const input = h('input', { readonly: true, value: created.url, 'aria-label': created.label, onfocus: (e) => e.target.select() });
      box = h('div', { class: 'qrbox' },
        h('img', { alt: 'QR', width: 200, height: 200, src: `data:image/svg+xml;utf8,${encodeURIComponent(FRqr.svg(created.url))}` }),
        h('div', {}, h('p', { class: 'ok' }, t('invites.created')), h('p', {}, h('strong', {}, created.label)), input, h('p', {}, copy)));
    }
    $('invites').replaceChildren(
      h('h2', {}, t('invites.title')), h('p', { class: 'muted' }, t('invites.help')), form, msg, box,
      list.length ? h('table', {}, h('tbody', {}, list.map((i) => {
        const st = status(i);
        return h('tr', {}, h('td', {}, i.label), h('td', { class: st === 'active' ? 'ok' : 'muted' }, t(`invites.s.${st}`)),
          h('td', {}, t('invites.used', { used: i.used, max: i.maxFiles }), ' · ', t('invites.until', { date: new Date(i.expiresAt).toLocaleDateString(FR.lang) })),
          h('td', { class: 'actions' }, st === 'active' ? h('button', { type: 'button', onclick: async () => { await api(`/api/invites/${i.id}`, { method: 'DELETE' }); renderInvites(); } }, t('invites.revoke')) : null));
      }))) : h('p', { class: 'muted' }, t('invites.empty')),
      h('p', { class: 'muted' }, t('invites.proxy_hint')));
  }

  // ---- activity log
  async function renderAudit() {
    const rows = await api('/api/audit?limit=100');
    $('audit').replaceChildren(
      h('h2', {}, t('audit.title')),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('audit.when')), h('th', {}, t('audit.user')), h('th', {}, t('audit.action')), h('th', {}, 'IP'))),
        h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, fmtDate(r.at)), h('td', {}, r.user || '–'),
          h('td', {}, r.action, r.detail ? ` · ${r.detail.slice(0, 80)}` : ''), h('td', {}, r.ip || ''))))));
  }

  renderAccount();
  const jobs = [loadUploads(), renderDevices()];
  if (isAdmin) jobs.push(renderStatus(), renderInbox(), renderDups(), renderInvites(), renderSettings(), renderUsers(), renderAudit());
  else $('ver').textContent = 'SAEM Frame';
  await Promise.all(jobs);
})();
