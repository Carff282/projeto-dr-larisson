import { mutate, request } from './api.js';
import { makeElement, showStatus } from '../../compartilhado/dom.js';
import { state, statusNode } from './state.js';
import { renderProfile, setupProfile } from './cadastro.js';
import { renderSteps, setupSteps } from './etapas.js';
import { renderRecords, setupRecords } from './atendimentos.js';
import { renderQuestionnaireOptions, renderQuestionnaires, setupQuestionnaires } from './questionarios.js';
import { renderCorrectionRequests } from './correcoes.js';
import { loadUpdates, showUpdates } from './atualizacoes.js';
import { setupAccount } from './conta.js';

const select = document.getElementById('patient-select');
const workspace = document.getElementById('clinic-workspace');
const logoutButton = document.getElementById('clinic-logout');
const credentialDialog = document.getElementById('access-credential-dialog');

function renderPatient(data) {
  renderProfile(data.patient);
  renderSteps(data.steps);
  renderRecords(data.records);
  renderQuestionnaires(data.questionnaires);
  renderCorrectionRequests(data.correctionRequests);
  renderQuestionnaireOptions(data.availableQuestionnaires);
}

async function loadPatient() {
  if (!state.patientId) return;
  const response = await request(`/api/clinic/patients/${encodeURIComponent(state.patientId)}`);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o paciente.');
  renderPatient(result);
  await loadUpdates();
}

async function loadPatients(preferredPatientId = '') {
  const response = await request('/api/clinic/patients');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível carregar a lista de pacientes.');
  const placeholder = select.querySelector('option');
  select.replaceChildren(placeholder);
  for (const patient of result.patients) {
    const option = makeElement('option', '', patient.is_demo
      ? `${patient.display_name} — demonstração${patient.disabled_at ? ' — acesso desativado' : ''}`
      : `${patient.display_name}${patient.disabled_at ? ' — acesso desativado' : ''}`);
    option.value = patient.id;
    select.append(option);
  }
  const preferredPatient = result.patients.find(patient => patient.id === preferredPatientId);
  const demoPatient = result.patients.find(patient => patient.is_demo);
  const selectedPatient = preferredPatient || demoPatient;
  if (selectedPatient) {
    select.value = selectedPatient.id;
    state.patientId = selectedPatient.id;
    workspace.hidden = false;
    await loadPatient();
  } else {
    state.patientId = '';
    workspace.hidden = true;
  }
  if (!result.patients.length) {
    document.getElementById('create-patient').open = true;
    showStatus(statusNode, 'Nenhum paciente cadastrado ainda. Use "Novo paciente" para criar o primeiro acesso.');
  }
  if (!selectedPatient) await loadUpdates();
}

async function start() {
  state.loadPatient = loadPatient;
  state.loadPatients = loadPatients;
  setupProfile();
  setupSteps();
  setupRecords();
  setupQuestionnaires();
  setupAccount();

  select.addEventListener('change', async () => {
    state.patientId = select.value;
    workspace.hidden = !state.patientId;
    if (!state.patientId) return;
    try {
      await loadPatient();
      showStatus(statusNode, '');
    } catch (error) {
      showStatus(statusNode, error.message, 'error');
    }
  });

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      await mutate('/api/clinic/auth/logout', 'POST', {});
      window.location.replace('/clinica/');
    } catch (error) {
      showStatus(statusNode, error.message, 'error');
      logoutButton.disabled = false;
    }
  });

  try {
    const response = await request('/api/clinic/auth/me');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Sessão clínica inválida.');
    document.getElementById('clinic-greeting').textContent = `Olá, ${result.clinician.displayName}.`;
    showUpdates();
    await loadPatients();
  } catch (error) {
    showStatus(statusNode, error.message || 'Não foi possível carregar o painel clínico.', 'error');
  }
}

if (statusNode && select && workspace && logoutButton && credentialDialog) start();
