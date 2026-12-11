(async () => {
  await FR.init();
  const { t, api } = FR;
  const form = document.getElementById('form');
  const err = document.getElementById('err');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      await api('/api/login', { method: 'POST', json: { name: document.getElementById('name').value, password: document.getElementById('pw').value } });
      location.href = '/';
    } catch (ex) {
      err.textContent = FR.err(ex);
    }
  });
})();
