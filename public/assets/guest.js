(async () => {
  await FR.init();
  const { t } = FR;
  const token = location.pathname.split('/').pop();
  const $ = (id) => document.getElementById(id);
  const base = `/api/guest/${encodeURIComponent(token)}`;
  let remaining = 0;

  async function call(path, opts) {
    const res = await fetch(path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'error'), { code: data.error || 'server_error' });
    return data;
  }

  try {
    const info = await call(base);
    remaining = info.remaining;
    $('intro').textContent = t('guest.intro', { label: info.label });
    $('form').hidden = false;
    $('msg').textContent = t('guest.remaining', { n: remaining });
  } catch (e) { $('err').textContent = FR.err(e); return; }

  async function send(files) {
    const list = [...files].slice(0, remaining);
    if (!list.length) return;
    const bar = $('bar');
    bar.hidden = false;
    $('pick').disabled = true;
    let done = 0; let ok = 0; let skipped = 0; let failed = 0; let i = 0; let last = null;
    const guest = $('guest').value.trim();
    const worker = async () => {
      while (i < list.length) {
        const f = list[i++];
        try {
          const { blob, taken } = await FR.prepare(f);
          const r = await call(`${base}/upload?taken=${taken}${guest ? `&guest=${encodeURIComponent(guest)}` : ''}`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
          if (r.duplicate) skipped++; else ok++;
        } catch (e) { failed++; last = e; }
        done++;
        bar.firstChild.style.width = `${Math.round((done / list.length) * 100)}%`;
        $('msg').textContent = t('guest.progress', { done, total: list.length });
      }
    };
    await Promise.all([worker(), worker()]);
    bar.hidden = true; bar.firstChild.style.width = '0';
    remaining = Math.max(0, remaining - ok);
    $('msg').textContent = [t('guest.done', { ok }), skipped ? t('guest.skipped', { n: skipped }) : '', failed ? `${t('guest.failed', { n: failed })} ${last ? FR.err(last) : ''}` : '', remaining ? t('guest.remaining', { n: remaining }) : t('error.invite_full')].filter(Boolean).join(' ');
    $('pick').disabled = remaining === 0;
    $('files').value = '';
  }
  $('pick').addEventListener('click', () => $('files').click());
  $('files').addEventListener('change', (e) => send(e.target.files));
})();
