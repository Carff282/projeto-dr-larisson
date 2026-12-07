'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('clinic-login-form');
  const status = document.getElementById('clinic-login-status');
  if (!form || !status) return;
  const button = form.querySelector('button[type="submit"]');

  function showStatus(message, state = '') {
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    if (button) button.disabled = true;
    showStatus('Verificando o acesso...');

    try {
      const csrfResponse = await fetch('/api/clinic/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (!csrfResponse.ok) throw new Error('Não foi possível iniciar uma sessão segura.');
      const { csrfToken } = await csrfResponse.json();
      const response = await fetch('/api/clinic/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({
          email: String(form.elements.email.value || '').trim(),
          password: String(form.elements.password.value || '')
        })
      });
      const result = await response.json();
      if (!response.ok) {
        showStatus(result.error || 'E-mail ou senha inválidos.', 'error');
        return;
      }
      form.reset();
      window.location.assign('/clinica/painel/');
    } catch (error) {
      showStatus(error.message || 'Não foi possível conectar ao serviço local.', 'error');
    } finally {
      if (button) button.disabled = false;
    }
  });
});
