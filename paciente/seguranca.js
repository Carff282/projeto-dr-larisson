'use strict';

document.addEventListener('DOMContentLoaded', async () => {
  const form = document.getElementById('password-form');
  const status = document.getElementById('password-status');
  if (!form || !status) return;
  const button = form.querySelector('button[type="submit"]');

  function showStatus(message, state = '') {
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  }

  try {
    const response = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
    if (response.status === 401) return window.location.replace('/paciente/');
    if (!response.ok) throw new Error('Não foi possível verificar sua sessão.');
    const result = await response.json();
    if (!result.patient?.mustChangePassword) return window.location.replace('/paciente/painel/');
  } catch (error) {
    showStatus(error.message, 'error');
    if (button) button.disabled = true;
    return;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const password = String(form.elements.password.value || '');
    const confirmation = String(form.elements.confirmation.value || '');
    if (password !== confirmation) {
      showStatus('As senhas não conferem.', 'error');
      form.elements.confirmation.focus();
      return;
    }

    if (button) button.disabled = true;
    showStatus('Atualizando senha...');
    try {
      const csrfResponse = await fetch('/api/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (!csrfResponse.ok) throw new Error('Não foi possível iniciar uma sessão segura.');
      const { csrfToken } = await csrfResponse.json();
      const response = await fetch('/api/auth/password', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({ password })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível atualizar a senha.');
      form.reset();
      window.location.replace('/paciente/painel/');
    } catch (error) {
      showStatus(error.message || 'Não foi possível atualizar a senha.', 'error');
      if (button) button.disabled = false;
    }
  });
});
