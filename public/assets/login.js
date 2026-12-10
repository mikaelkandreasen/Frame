(async () => {
  await FR.init();
  const { t, api } = FR;
  const form = document.getElementById('form');
  const err = document.getElementById('err');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      await api('/api/login', { method: 'POST', json: { password: document.getElementById('pw').value } });
      location.href = '/';
    } catch (ex) {
      err.textContent = t(`error.${ex.code}`) !== `error.${ex.code}` ? t(`error.${ex.code}`) : t('error.server_error');
    }
  });
})();
