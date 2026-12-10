import { postJson, request } from './api.js';
import { formatDate, makeElement, showStatus } from '../../compartilhado/dom.js';

const statusNode = document.getElementById('panel-status');
const dialog = document.getElementById('questionnaire-dialog');
const questionnaireForm = document.getElementById('questionnaire-form');
let activeAssignment = null;

function renderQuestionnaire(assignment, readOnly) {
  document.getElementById('questionnaire-dialog-title').textContent = assignment.title;
  document.getElementById('questionnaire-instructions').textContent = assignment.instructions;
  const questionnaireStatus = document.getElementById('questionnaire-status');
  questionnaireStatus.textContent = readOnly
    ? `Respondido em ${formatDate(assignment.completed_at)}. As respostas foram registradas sem interpretação automática.`
    : '';
  delete questionnaireStatus.dataset.state;
  document.getElementById('submit-questionnaire').hidden = readOnly;
  document.getElementById('cancel-questionnaire').textContent = readOnly ? 'Fechar' : 'Cancelar';
  const content = document.getElementById('questionnaire-questions');
  content.replaceChildren();

  for (const [index, question] of assignment.questions.entries()) {
    const fieldset = makeElement('fieldset', 'portal-question');
    fieldset.append(makeElement('legend', '', `${index + 1}. ${question.prompt}`));
    const selectedAnswer = assignment.answers?.[question.id];
    for (const option of question.options) {
      const label = makeElement('label', 'portal-answer-option');
      const input = makeElement('input');
      input.type = 'radio';
      input.name = question.id;
      input.value = JSON.stringify(option.value);
      input.required = !readOnly;
      input.disabled = readOnly;
      input.checked = readOnly && selectedAnswer === option.value;
      label.append(input, makeElement('span', '', option.label));
      fieldset.append(label);
    }
    content.append(fieldset);
  }
}

async function openQuestionnaire(summary) {
  showStatus(statusNode, '');
  const response = await request(`/api/patient/questionnaires/${encodeURIComponent(summary.id)}`);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível abrir o questionário.');
  activeAssignment = result.questionnaire;
  renderQuestionnaire(activeAssignment, activeAssignment.status === 'completed');
  dialog.showModal();
}

function renderAssignment(assignment, container) {
  const card = makeElement('article', 'portal-questionnaire-card');
  const text = makeElement('div');
  text.append(
    makeElement('h3', '', assignment.title),
    makeElement('p', 'portal-muted', assignment.status === 'available'
      ? `Disponibilizado em ${formatDate(assignment.released_at)}`
      : `Enviado em ${formatDate(assignment.completed_at)}`)
  );
  const button = makeElement('button', 'portal-button portal-button--compact',
    assignment.status === 'available' ? 'Responder' : 'Ver respostas');
  button.type = 'button';
  button.addEventListener('click', async () => {
    try {
      await openQuestionnaire(assignment);
    } catch (error) {
      showStatus(statusNode, error.message || 'Não foi possível abrir o questionário.', 'error');
    }
  });
  card.append(text, button);
  container.append(card);
}

export function renderQuestionnaires(assignments) {
  const list = document.getElementById('questionnaire-list');
  list.replaceChildren();
  const available = assignments.filter(item => item.status === 'available');
  const completed = assignments.filter(item => item.status === 'completed');
  document.getElementById('metric-questionnaires').textContent = String(available.length);
  if (!assignments.length) {
    list.append(makeElement('p', 'portal-empty', 'Nenhum questionário foi disponibilizado até o momento.'));
    return;
  }

  for (const assignment of available) renderAssignment(assignment, list);
  if (!available.length) list.append(makeElement('p', 'portal-empty', 'Nenhum questionário pendente no momento.'));

  if (completed.length) {
    const history = makeElement('details', 'portal-accordion portal-accordion--nested');
    const summary = makeElement('summary');
    summary.append(
      makeElement('span', '', `Questionários respondidos (${completed.length})`),
      makeElement('span', 'portal-accordion-hint', 'Ver histórico')
    );
    const historyList = makeElement('div', 'portal-questionnaire-list portal-accordion-content');
    for (const assignment of completed) renderAssignment(assignment, historyList);
    history.append(summary, historyList);
    list.append(history);
  }
}

export function setupQuestionnaireDialog(reloadDashboard) {
  document.getElementById('close-questionnaire').addEventListener('click', () => dialog.close());
  document.getElementById('cancel-questionnaire').addEventListener('click', () => dialog.close());

  questionnaireForm.addEventListener('submit', async event => {
    event.preventDefault();
    const questionnaireStatus = document.getElementById('questionnaire-status');
    const submitButton = document.getElementById('submit-questionnaire');
    if (!activeAssignment || activeAssignment.status !== 'available' || !questionnaireForm.reportValidity()) return;

    const answers = {};
    for (const question of activeAssignment.questions) {
      const selected = questionnaireForm.querySelector(`input[name="${CSS.escape(question.id)}"]:checked`);
      if (!selected) {
        showStatus(questionnaireStatus, 'Responda todas as perguntas antes de enviar.', 'error');
        return;
      }
      answers[question.id] = JSON.parse(selected.value);
    }

    submitButton.disabled = true;
    showStatus(questionnaireStatus, 'Enviando respostas...');
    try {
      const response = await postJson(
        `/api/patient/questionnaires/${encodeURIComponent(activeAssignment.id)}/responses`,
        { answers }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível enviar suas respostas.');
      dialog.close();
    } catch (error) {
      showStatus(questionnaireStatus, error.message || 'Não foi possível enviar suas respostas.', 'error');
      return;
    } finally {
      submitButton.disabled = false;
    }
    // As respostas já foram salvas e a janela fechou: o aviso vai para o status do painel.
    try {
      await reloadDashboard();
      showStatus(statusNode, 'Respostas enviadas para o seu dentista.', 'success');
    } catch {
      showStatus(statusNode, 'Enviado, mas não foi possível atualizar a tela agora. Recarregue a página.', 'error');
    }
  });
}
