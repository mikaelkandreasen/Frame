(async () => {
  await FR.init();
  const { t, h, api } = FR;
  FR.header('admin');
  const me = await FR.me();
  const isAdmin = me.role === 'owner' || me.role === 'admin';
  const $ = (id) => document.getElementById(id);
  const MAX_SIDE = 2560;

  // each section is shown only to the roles that may use it (the server checks again)
  document.querySelectorAll('[data-role="admin"]').forEach((el) => { if (!isAdmin) el.remove(); });

  const fmtDate = (ms) => new Date(ms).toLocaleString(FR.lang, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fmtBytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} kB`);
  const deviceName = (ua) => {
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '?';
    const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
    return `${os}${br ? ` · ${br}` : ''}`;
  };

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
      h('h3', {}, t('admin.sync')), syncLine,
      s.disk ? h('p', { class: 'muted' }, t('admin.disk', { free: fmtBytes(s.disk.free), total: fmtBytes(s.disk.total) })) : null,
      h('p', { class: 'muted' }, t('admin.sizes', { lib: fmtBytes(s.bytes.library), up: fmtBytes(s.bytes.uploads), th: fmtBytes(s.bytes.thumbs) })),
      s.folders.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('admin.folders')), h('th', {}, '#'))),
        h('tbody', {}, s.folders.map((f) => h('tr', {}, h('td', {}, f.name), h('td', {}, String(f.count)))))) : null,
    ].filter(Boolean));
  }

  // ---- upload: the browser removes EXIF/GPS and shrinks the photo, but sends the date it was taken
  async function prepare(file) {
    let taken = file.lastModified;
    if (/jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name)) {
      try { taken = FRexif.exifDate(new Uint8Array(await file.slice(0, 131072).arrayBuffer())) || taken; } catch { /* keep file date */ }
    }
    if (file.type === 'image/gif' || file.type === 'image/avif') return { blob: file, name: file.name, taken };
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
      return blob ? { blob, name: file.name.replace(/\.[^.]*$/, '') + '.jpg', taken } : { blob: file, name: file.name, taken };
    } catch {
      return { blob: file, name: file.name, taken }; // the browser cannot decode it (e.g. HEIC): the server will say no
    }
  }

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
          const { blob, name, taken } = await prepare(f);
          const r = await api(`/api/upload?name=${encodeURIComponent(name)}&taken=${taken}`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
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
        h('div', {}, h('label', { for: 's-ord' }, t('admin.order')), sel('s-ord', ['shuffle', 'newest', 'name'], s.order, 'admin.order'))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-clock', checked: s.showClock }), t('admin.show_clock')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-cap', checked: s.showCaption }), t('admin.show_caption')),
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
          showClock: $('s-clock').checked, showCaption: $('s-cap').checked, onThisDay: $('s-otd').checked,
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
          h('button', { type: 'button', onclick: () => patch(u, { active: !u.active }) }, u.active ? t('users.disable') : t('users.enable')), ' ',
          h('button', { type: 'button', onclick: () => { const pw = prompt(t('users.reset_prompt', { name: u.name })); if (pw) patch(u, { password: pw }); } }, t('users.reset')),
        ] : null));
    });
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
  if (isAdmin) jobs.push(renderStatus(), renderSettings(), renderUsers(), renderAudit());
  else $('ver').textContent = 'SAEM Frame';
  await Promise.all(jobs);
})();
