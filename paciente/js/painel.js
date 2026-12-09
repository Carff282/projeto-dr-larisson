import { postJson, request } from './api.js';
import { showStatus } from './dom.js';
import { renderProgressChart, renderQuestionnaireChart, renderVisitsChart } from './graficos.js';
import { renderRecords, renderSteps } from './historico.js';
import { renderCorrectionRequests, renderProfile, setupCorrectionForm } from './cadastro.js';
import { renderQuestionnaires, setupQuestionnaireDialog } from './questionarios.js';

const statusNode = document.getElementById('panel-status');
const logoutButton = document.getElementById('logout-button');

function renderDashboard(data) {
  document.getElementById('patient-name').textContent = data.patient.display_name;
  const completed = data.steps.filter(step => step.status === 'completed').length;
  document.getElementById('metric-progress').textContent = `${completed}/${data.steps.length}`;
  document.getElementById('metric-progress-detail').textContent = data.steps.length
    ? `${Math.round(completed / data.steps.length * 100)}% das etapas registradas`
    : 'Aguardando etapas do dentista';
  const nextStep = data.steps.find(step => step.status === 'in_progress') ||
    data.steps.find(step => step.status === 'pending');
  document.getElementById('next-step-summary').textContent = nextStep
    ? `${nextStep.title} — ${nextStep.summary}`
    : data.steps.length
      ? 'Não há etapas pendentes no momento. Consulte o plano completo abaixo.'
      : 'Seu dentista ainda não adicionou etapas ao plano.';
  renderProgressChart(data.steps);
  renderVisitsChart(data.records);
  renderQuestionnaireChart(data.questionnaires);
  renderSteps(data.steps);
  renderRecords(data.records);
  renderQuestionnaires(data.questionnaires);
  renderProfile(data.patient);
  renderCorrectionRequests(data.correctionRequests);
}

async function reloadDashboard() {
  renderDashboard(await (await request('/api/patient/dashboard')).json());
}

async function start() {
  setupCorrectionForm(reloadDashboard);
  setupQuestionnaireDialog(reloadDashboard);

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    showStatus(statusNode, 'Encerrando sessão...');
    try {
      const response = await postJson('/api/auth/logout', {});
      if (!response.ok) throw new Error('Não foi possível encerrar a sessão.');
      window.location.replace('/paciente/');
    } catch (error) {
      showStatus(statusNode, error.message || 'Não foi possível encerrar a sessão.', 'error');
      logoutButton.disabled = false;
    }
  });

  try {
    const response = await request('/api/patient/dashboard');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o painel.');
    renderDashboard(result);
  } catch (error) {
    showStatus(statusNode, error.message || 'Não foi possível carregar seu acompanhamento.', 'error');
  }
}

if (statusNode && logoutButton && document.getElementById('questionnaire-dialog') &&
    document.getElementById('questionnaire-form')) {
  start();
}
