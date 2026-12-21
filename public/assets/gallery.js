(async () => {
  await FR.init();
  const { t, h, api } = FR;
  FR.header('gallery');
  const me = await FR.me();
  const isAdmin = me.role === 'owner' || me.role === 'admin';
  const canCaption = isAdmin || me.role === 'family';
  const $ = (id) => document.getElementById(id);
  const PAGE = 120;

  let all = [];
  let filter = 'all';
  let shown = 0;
  let view = [];
  let cur = -1;

  const photoUrl = (p) => `/photo/${encodeURIComponent(p.id)}`;

  async function load() {
    const d = await api(`/api/photos?lang=${FR.lang}`);
    all = d.photos.sort((a, b) => b.date - a.date);
    const n = (src) => all.filter((p) => p.source === src).length;
    $('delall').hidden = !isAdmin || n('upload') === 0;
    const tabs = [['all', 'gallery.all', all.length], ['fav', 'gallery.favorites', all.filter((p) => p.fav).length], ['upload', 'gallery.upload', n('upload')], ['library', 'gallery.library', n('library')]];
    $('tabs').replaceChildren(...tabs.map(([key, label, count]) =>
      h('button', { type: 'button', class: key === filter ? 'primary' : '', onclick: () => { filter = key; load(); } }, `${t(label)} (${count})`)));
    view = all.filter((p) => filter === 'all' || (filter === 'fav' ? p.fav : p.source === filter));
    shown = 0;
    $('grid').replaceChildren();
    $('count').textContent = t('gallery.count', { n: view.length });
    $('none').hidden = view.length > 0;
    more();
  }

  function more() {
    const slice = view.slice(shown, shown + PAGE);
    slice.forEach((p, i) => {
      const idx = shown + i;
      $('grid').append(h('figure', { onclick: () => open(idx) },
        FR.thumb(h('img', { alt: p.name }), p.id), p.fav ? h('span', { class: 'star', 'aria-label': t('gallery.favorite') }, '\u2605') : null));
    });
    shown += slice.length;
    $('more').hidden = shown >= view.length;
  }
  $('more').addEventListener('click', more);

  // endless scroll: load the next batch when the button comes into view
  new IntersectionObserver((e) => { if (e[0].isIntersecting && !$('more').hidden) more(); }, { rootMargin: '600px' }).observe($('more'));

  function open(i) {
    cur = (i + view.length) % view.length;
    const p = view[cur];
    $('lb').hidden = false;
    $('lbimg').src = photoUrl(p);
    const date = new Date(p.date).toLocaleDateString(FR.lang, { day: 'numeric', month: 'long', year: 'numeric' });
    $('lbinfo').textContent = `${cur + 1} / ${view.length} · ${p.folder ? `${p.folder} / ` : ''}${p.name} · ${date}${p.by ? ` · ${t('gallery.by', { name: p.by })}` : ''}`;
    $('lbdel').hidden = !(p.source === 'upload' && (isAdmin || p.by === me.name));
    $('lbdel').title = '';
    $('lbfav').hidden = false;
    $('lbfav').textContent = p.fav ? '\u2605' : '\u2606';
    $('lbfav').setAttribute('aria-pressed', String(!!p.fav));
    $('lbfav').title = t('gallery.favorite');
    $('lbedit').hidden = !canCaption;
    $('lbcap').hidden = true;
    document.body.style.overflow = 'hidden';
  }
  function close() { $('lbcap').hidden = true; $('lb').hidden = true; $('lbimg').removeAttribute('src'); document.body.style.overflow = ''; }

  $('lbclose').addEventListener('click', close);
  $('lbprev').addEventListener('click', () => open(cur - 1));
  $('lbnext').addEventListener('click', () => open(cur + 1));
  $('lbfav').addEventListener('click', async () => {
    const p = view[cur];
    if (!p) return;
    try { await api('/api/favorite', { method: 'PUT', json: { id: p.id, on: !p.fav } }); } catch (e) { alert(FR.err(e)); return; }
    p.fav = !p.fav;
    open(cur);
    const fig = $('grid').children[cur];
    if (fig) { fig.querySelector('.star')?.remove(); if (p.fav) fig.append(h('span', { class: 'star' }, '\u2605')); }
  });
  $('lbdel').addEventListener('click', async () => {
    const p = view[cur];
    if (!p || !confirm(t('admin.delete_confirm'))) return;
    try { await api(`/api/photos/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); } catch (e) { alert(FR.err(e)); return; }
    close();
    load();
  });
  // ---- caption typed in by hand: city, country, year; for this photo or for all photos of the same folder
  const sameFolder = (p) => (p.folder ? all.filter((x) => x.source === p.source && x.folder === p.folder) : [p]);
  $('lbedit').addEventListener('click', () => {
    const p = view[cur];
    if (!p) return;
    // what was typed in, else what Frame found in the photo itself (GPS position and date taken), to be corrected if it is wrong
    const c = p.cap || p.loc && { ...p.loc, year: new Date(p.date).getFullYear() } || { year: new Date(p.date).getFullYear() };
    const found = !p.cap && !!p.loc;
    $('capcity').value = c.city || '';
    $('capcountry').value = c.country || '';
    $('capyear').value = c.year || '';
    $('capnote').textContent = p.cap ? '' : found ? t('gallery.caption_found') : p.gps ? t('gallery.caption_gps') : t('gallery.caption_date_only');
    const n = sameFolder(p).length;
    $('caprow').hidden = n < 2;
    $('capall').checked = false;
    $('capalltext').textContent = t('gallery.caption_all', { n, folder: p.folder.split('/').pop() });
    $('lbcap').hidden = false;
    $('capcity').focus();
  });
  $('capcancel').addEventListener('click', () => { $('lbcap').hidden = true; });
  async function saveCaption(clear) {
    const p = view[cur];
    if (!p) return;
    const targets = $('capall').checked && !$('caprow').hidden ? sameFolder(p) : [p];
    if (targets.length > 1 && !confirm(t('gallery.caption_all_confirm', { n: targets.length }))) return;
    const body = clear ? { city: '', country: '', year: null } : { city: $('capcity').value, country: $('capcountry').value, year: $('capyear').value || null };
    try { await api('/api/photo-caption', { method: 'PUT', json: { ids: targets.map((x) => x.id), ...body } }); } catch (e) { alert(FR.err(e)); return; }
    const empty = !body.city.trim() && !body.country.trim() && !body.year;
    for (const x of targets) { if (empty) delete x.cap; else x.cap = { city: body.city.trim(), country: body.country.trim(), year: body.year ? Number(body.year) : null }; }
    $('lbcap').hidden = true;
  }
  $('lbcap').addEventListener('submit', (e) => { e.preventDefault(); saveCaption(false); });
  $('capclear').addEventListener('click', () => saveCaption(true));

  document.addEventListener('keydown', (e) => {
    if ($('lb').hidden) return;
    if (!$('lbcap').hidden && e.key !== 'Escape') return; // typing in the caption form: the arrow keys move the cursor
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') open(cur + 1);
    else if (e.key === 'ArrowLeft') open(cur - 1);
  });

  $('delall').addEventListener('click', async () => {
    const st = await api('/api/status');
    if (!st.uploads || !confirm(t('admin.delete_all_confirm', { n: st.uploads }))) return;
    await api('/api/uploads', { method: 'DELETE' });
    if (filter === 'upload') filter = 'all';
    load();
  });

  await load();
})();
