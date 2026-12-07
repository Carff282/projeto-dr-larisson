import { mutate } from './api.js';
import { showStatus } from './dom.js';

// Estado compartilhado entre as seções do painel; painel.js preenche as funções de recarga.
export const state = {
  patientId: '',
  pendingAssignmentToOpen: '',
  isDentist: false,
  loadPatient: async () => {},
  loadPatients: async () => {}
};

export const statusNode = document.getElementById('clinic-status');

export function patientUrl(suffix = '') {
  return `/api/clinic/patients/${encodeURIComponent(state.patientId)}${suffix}`;
}

// Liga o envio de um formulário do paciente selecionado a uma rota da API.
export function bindPatientForm(formId, statusId, { method = 'POST', path = '', success, reset = true }) {
  document.getElementById(formId).addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById(statusId);
    if (!state.patientId || !form.reportValidity()) return;
    try {
      await mutate(patientUrl(path), method, Object.fromEntries(new FormData(form)));
      if (reset) form.reset();
      showStatus(formStatus, success, 'success');
      await state.loadPatient();
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });
}
