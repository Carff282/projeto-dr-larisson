import { mutate } from './api.js';
import { formatDate, showStatus } from '../../compartilhado/dom.js';
import { bindPatientForm, patientUrl, state, statusNode } from './state.js';

const credentialDialog = document.getElementById('access-credential-dialog');

export function renderProfile(patient) {
  document.getElementById('patient-display-name').value = patient.display_name || '';
  document.getElementById('patient-birth-date').value = patient.birth_date
    ? String(patient.birth_date).slice(0, 10)
    : '';
  document.getElementById('patient-phone').value = patient.phone || '';
  document.getElementById('patient-contact-email').value = patient.contact_email || '';
  document.getElementById('patient-access-status').textContent = patient.access_disabled_at
    ? `Acesso ao portal desativado em ${formatDate(patient.access_disabled_at)}. O histórico clínico foi preservado.`
    : `Acesso ao portal ativo: ${patient.login_email}.`;
  const disabled = Boolean(patient.access_disabled_at);
  document.getElementById('deactivate-access-panel').hidden = disabled;
  document.getElementById('reset-patient-access').disabled = disabled;
  document.getElementById('deactivate-patient-access').disabled = disabled;
  document.getElementById('reactivate-access-form').hidden = !disabled;
  if (disabled) document.getElementById('reactivate-email').value = patient.contact_email || '';
  document.getElementById('patient-demo-label').textContent = patient.is_demo
    ? `Conta de demonstração${patient.login_email ? ` — acesso: ${patient.login_email}` : ''}`
    : patient.login_email ? `Acesso: ${patient.login_email}` : 'Acesso ao portal desativado.';
}

function showTemporaryCredentials(patient, password) {
  document.getElementById('credential-title').textContent = patient
    ? 'Acesso temporário criado'
    : 'Senha temporária redefinida';
  document.getElementById('credential-description').textContent = patient
    ? `Conta liberada para ${patient.displayName} (${patient.email}).`
    : 'Todas as sessões anteriores foram encerradas. O paciente deverá definir uma nova senha no próximo acesso.';
  document.getElementById('temporary-password').value = password;
  credentialDialog.showModal();
}

function closeCredentialDialog() {
  credentialDialog.close();
  document.getElementById('temporary-password').value = '';
}

export function setupProfile() {
  bindPatientForm('patient-profile-form', 'profile-status', {
    method: 'PATCH',
    success: 'Cadastro atualizado.',
    reset: false
  });

  document.getElementById('close-credential-dialog').addEventListener('click', closeCredentialDialog);
  document.getElementById('acknowledge-credentials').addEventListener('click', closeCredentialDialog);
  document.getElementById('copy-temporary-password').addEventListener('click', async event => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(document.getElementById('temporary-password').value);
      showStatus(statusNode, 'Senha temporária copiada. Entregue-a apenas ao paciente por canal verificado.', 'success');
    } catch {
      showStatus(statusNode, 'Não foi possível copiar. Selecione a senha temporária manualmente no campo.', 'error');
    }
    button.blur();
  });

  document.getElementById('create-patient-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById('create-patient-status');
    if (!form.reportValidity()) return;
    try {
      const result = await mutate('/api/clinic/patients', 'POST', Object.fromEntries(new FormData(form)));
      form.reset();
      await state.loadPatients(result.patient.id);
      showTemporaryCredentials(result.patient, result.temporaryPassword);
      showStatus(formStatus, 'Conta criada e acesso liberado.', 'success');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });

  document.getElementById('reset-patient-access').addEventListener('click', async event => {
    if (!state.patientId || !window.confirm('Redefinir a senha? As sessões existentes serão encerradas e o paciente precisará criar uma nova senha.')) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await mutate(patientUrl('/password-reset'), 'POST', {});
      showTemporaryCredentials(null, result.temporaryPassword);
      showStatus(statusNode, 'Senha temporária gerada; o paciente deverá definir uma nova no próximo acesso.', 'success');
    } catch (error) {
      showStatus(statusNode, error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('reactivate-access-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById('reactivate-access-status');
    if (!state.patientId || !form.reportValidity()) return;
    const email = form.elements.email.value;
    try {
      const result = await mutate(patientUrl('/access-reactivation'), 'POST', { email });
      const displayName = document.getElementById('patient-display-name').value;
      await state.loadPatients(state.patientId);
      showTemporaryCredentials({ displayName, email }, result.temporaryPassword);
      showStatus(formStatus, '');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });

  document.getElementById('deactivate-patient-access').addEventListener('click', async event => {
    if (!state.patientId || !window.confirm(
      'Desativar o acesso do paciente? O login será bloqueado, as sessões encerradas e o e-mail de autenticação removido. O prontuário e o e-mail de contato do cadastro clínico serão preservados.'
    )) return;
    const button = event.currentTarget;
    button.disabled = true;
    const formStatus = document.getElementById('deactivate-access-status');
    try {
      await mutate(patientUrl('/access-deactivation'), 'POST', {});
      await state.loadPatients(state.patientId);
      // O painel de desativação some; o aviso aparece no formulário de reativação, que fica visível.
      showStatus(document.getElementById('reactivate-access-status'), 'Acesso desativado; prontuário preservado.', 'success');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
      button.disabled = false;
    }
  });
}
