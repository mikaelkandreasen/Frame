(async () => {
  await FR.init();
  const { t, h, api } = FR;
  FR.header('gallery');
  const me = await FR.me();
  const isAdmin = me.role === 'owner' || me.role === 'admin';
  const $ = (id) => document.getElementById(id);
  const PAGE = 120;

  let all = [];
  let filter = 'all';
  let shown = 0;
  let view = [];
  let cur = -1;

  const photoUrl = (p) => `/photo/${encodeURIComponent(p.id)}`;

  async function load() {
    const d = await api('/api/photos');
    all = d.photos.sort((a, b) => b.date - a.date);
    const n = (src) => all.filter((p) => p.source === src).length;
    $('delall').hidden = !isAdmin || n('upload') === 0;
    const tabs = [['all', 'gallery.all', all.length], ['upload', 'gallery.upload', n('upload')], ['library', 'gallery.library', n('library')]];
    $('tabs').replaceChildren(...tabs.map(([key, label, count]) =>
      h('button', { type: 'button', class: key === filter ? 'primary' : '', onclick: () => { filter = key; load(); } }, `${t(label)} (${count})`)));
    view = all.filter((p) => filter === 'all' || p.source === filter);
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
        FR.thumb(h('img', { alt: p.name }), p.id)));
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
    document.body.style.overflow = 'hidden';
  }
  function close() { $('lb').hidden = true; $('lbimg').removeAttribute('src'); document.body.style.overflow = ''; }

  $('lbclose').addEventListener('click', close);
  $('lbprev').addEventListener('click', () => open(cur - 1));
  $('lbnext').addEventListener('click', () => open(cur + 1));
  $('lbdel').addEventListener('click', async () => {
    const p = view[cur];
    if (!p || !confirm(t('admin.delete_confirm'))) return;
    try { await api(`/api/photos/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); } catch (e) { alert(FR.err(e)); return; }
    close();
    load();
  });
  document.addEventListener('keydown', (e) => {
    if ($('lb').hidden) return;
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
