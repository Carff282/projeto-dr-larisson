import { mutate } from './api.js';
import { showStatus } from '../../compartilhado/dom.js';

export function setupAccount() {
  const form = document.getElementById('clinic-password-form');
  const formStatus = document.getElementById('clinic-password-status');
  const confirm = form.elements.confirmPassword;
  // Recalcula a cada digitação: com o aviso ligado, o navegador nem dispara o envio.
  form.addEventListener('input', () => {
    confirm.setCustomValidity(confirm.value === form.elements.newPassword.value ? '' : 'As duas senhas novas não são iguais.');
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await mutate('/api/clinic/auth/password', 'POST', {
        currentPassword: form.elements.currentPassword.value,
        newPassword: form.elements.newPassword.value
      });
      form.reset();
      showStatus(formStatus, 'Senha trocada. Os outros aparelhos foram desconectados.', 'success');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    } finally {
      submit.disabled = false;
    }
  });
}
