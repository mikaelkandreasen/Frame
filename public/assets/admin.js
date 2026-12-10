(async () => {
  await FR.init();
  const { t, h, api } = FR;
  FR.header('admin');
  const $ = (id) => document.getElementById(id);
  const MAX_SIDE = 2560;

  // ---- status
  async function renderStatus(data) {
    const s = data || await api('/api/status');
    $('ver').textContent = `SAEM Frame v${s.version}`;
    const el = $('status');
    el.replaceChildren(...[
      h('div', { class: 'row between' }, h('h2', {}, t('admin.status')),
        h('button', { type: 'button', onclick: async () => { renderStatus(await api('/api/rescan', { method: 'POST' })); loadUploads(); } }, t('admin.rescan'))),
      h('p', {}, h('strong', {}, t('admin.total', { n: s.total }))),
      h('p', { class: 'muted' }, t('admin.from_uploads', { n: s.uploads }), ' · ', t('admin.from_library', { n: s.library })),
      s.newest ? h('p', { class: 'muted' }, t('admin.newest', { date: new Date(s.newest).toLocaleDateString(FR.lang, { day: 'numeric', month: 'long', year: 'numeric' }) })) : null,
      !s.libraryMounted ? h('p', { class: 'error' }, t('admin.library_missing')) : null,
      s.folders.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('admin.folders')), h('th', {}, '#'))),
        h('tbody', {}, s.folders.map((f) => h('tr', {}, h('td', {}, f.name), h('td', {}, String(f.count)))))) : null,
    ].filter(Boolean));
  }

  // ---- upload: shrink in the browser first, so a phone upload takes seconds
  async function prepare(file) {
    if (file.type === 'image/gif' || file.type === 'image/avif') return { blob: file, name: file.name };
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.type === 'image/jpeg' && file.size < 1.5e6) { bmp.close(); return { blob: file, name: file.name }; }
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
      return blob ? { blob, name: file.name.replace(/\.[^.]*$/, '') + '.jpg' } : { blob: file, name: file.name };
    } catch {
      return { blob: file, name: file.name }; // the browser cannot decode it (e.g. HEIC): the server will say no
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
          const { blob, name } = await prepare(f);
          const r = await api(`/api/upload?name=${encodeURIComponent(name)}`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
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
    renderStatus();
    loadUploads();
  }
  $('pick').addEventListener('click', () => $('files').click());
  $('files').addEventListener('change', (e) => upload(e.target.files));

  // ---- uploaded photos
  async function loadUploads() {
    const list = await api('/api/uploads');
    $('empty').hidden = list.length > 0;
    $('delall').hidden = list.length === 0;
    $('thumbs').replaceChildren(...list.map((p) => h('figure', {},
      FR.thumb(h('img', { alt: '' }), p.id),
      h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!confirm(t('admin.delete_confirm'))) return;
        await api(`/api/photos/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
        renderStatus(); loadUploads();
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
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 's-night', checked: s.night.enabled }), t('admin.night')),
      h('div', { class: 'grid2' },
        h('div', {}, h('label', { for: 's-from' }, t('admin.night_from')), h('input', { type: 'time', id: 's-from', value: s.night.from })),
        h('div', {}, h('label', { for: 's-to' }, t('admin.night_to')), h('input', { type: 'time', id: 's-to', value: s.night.to }))),
      h('p', {}, h('button', { class: 'primary', type: 'submit' }, t('admin.save'))), msg);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/settings', { method: 'PUT', json: {
        intervalSec: Number($('s-int').value), transition: $('s-tr').value, fit: $('s-fit').value, order: $('s-ord').value,
        showClock: $('s-clock').checked, showCaption: $('s-cap').checked,
        night: { enabled: $('s-night').checked, from: $('s-from').value, to: $('s-to').value },
      } });
      msg.textContent = t('admin.saved');
    });
    $('settings').replaceChildren(form);
  }

  await Promise.all([renderStatus(), renderSettings(), loadUploads()]);
})();
