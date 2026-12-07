'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('login-form');
  const status = document.getElementById('login-status');
  if (!form || !status) return;

  const submitButton = form.querySelector('button[type="submit"]');

  function showStatus(message, state = '') {
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  }

  async function getCsrfToken() {
    const response = await fetch('/api/auth/csrf', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error('Não foi possível iniciar uma sessão segura.');
    const result = await response.json();
    if (typeof result.csrfToken !== 'string') throw new Error('Não foi possível iniciar uma sessão segura.');
    return result.csrfToken;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    showStatus('');

    if (!form.reportValidity()) return;

    const email = String(form.elements.email.value || '').trim();
    const password = String(form.elements.password.value || '');
    if (!email || password.length < 12) {
      showStatus('Confira o e-mail e a senha informados.', 'error');
      return;
    }

    if (submitButton) submitButton.disabled = true;
    showStatus('Verificando o acesso...');

    try {
      const csrfToken = await getCsrfToken();
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({ email, password })
      });
      const result = await response.json();

      if (response.status === 429) {
        showStatus(result.error || 'Muitas tentativas. Aguarde antes de tentar novamente.', 'error');
        return;
      }
      if (!response.ok) {
        showStatus('E-mail ou senha inválidos.', 'error');
        return;
      }

      form.reset();
      window.location.assign(result.patient?.mustChangePassword
        ? '/paciente/seguranca/'
        : '/paciente/painel/');
    } catch {
      showStatus('Não foi possível conectar ao serviço de acesso local.', 'error');
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
});
