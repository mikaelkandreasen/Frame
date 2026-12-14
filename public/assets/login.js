(async () => {
  await FR.init();
  const { t, api } = FR;
  const form = document.getElementById('form');
  const err = document.getElementById('err');
  document.getElementById('showpw').addEventListener('change', (e) => { document.getElementById('pw').type = e.target.checked ? 'text' : 'password'; });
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
