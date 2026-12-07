import { mutate } from './api.js';
import { formatDate, makeElement, showStatus } from './dom.js';
import { bindPatientForm, patientUrl, state, statusNode } from './state.js';

function renderReviewEntry(container, review) {
  container.append(
    makeElement('small', 'portal-muted', `Registrada por ${review.reviewerName} em ${formatDate(review.reviewedAt)}`),
    makeElement('p', '', `Resultado confirmado: ${review.clinicalResult}`),
    makeElement('p', '', `Classificação clínica: ${review.clinicalClassification}`)
  );
  if (review.confirmedRawScore !== null) {
    container.append(makeElement('p', '', `Pré-soma confirmada: ${review.confirmedRawScore}`));
  }
}

function renderAnswers(assignment) {
  const details = makeElement('details', 'portal-response-details');
  const summary = makeElement('summary', '', `Ver respostas — ${formatDate(assignment.completed_at)}`);
  details.open = assignment.id === state.pendingAssignmentToOpen;
  const answers = makeElement('ol', 'portal-answer-review');
  for (const question of assignment.questions) {
    const item = makeElement('li');
    const answer = assignment.answers?.[question.id];
    const option = question.options.find(candidate => candidate.value === answer);
    item.append(
      makeElement('strong', '', question.prompt),
      makeElement('span', '', option?.label || 'Resposta não identificada')
    );
    answers.append(item);
  }
  details.append(summary, answers);
  return details;
}

function renderLatestDecision(card, assignment) {
  const review = assignment.clinicalReview;
  const decision = makeElement('section', 'portal-clinical-decision');
  decision.setAttribute('aria-label', 'Última decisão médica');
  decision.append(
    makeElement('h4', '', 'Última confirmação médica'),
    makeElement('small', 'portal-muted', `Registrada por ${review.reviewerName} em ${formatDate(review.reviewedAt)}`)
  );
  decision.append(makeElement('p', '', review.confirmedRawScore !== null
    ? `Pré-soma confirmada: ${review.confirmedRawScore}`
    : 'Sem pré-soma automática para este questionário.'));
  decision.append(
    makeElement('p', '', `Resultado confirmado: ${review.clinicalResult}`),
    makeElement('p', '', `Classificação clínica: ${review.clinicalClassification}`)
  );
  card.append(decision);

  const previousReviews = (assignment.clinicalReviewHistory || []).slice(1);
  if (previousReviews.length) {
    const history = makeElement('details', 'portal-response-details');
    history.append(makeElement('summary', '', `Revisões anteriores (${previousReviews.length})`));
    const entries = makeElement('ol', 'portal-answer-review');
    for (const previous of previousReviews) {
      const entry = makeElement('li');
      renderReviewEntry(entry, previous);
      entries.append(entry);
    }
    history.append(entries);
    card.append(history);
  }
}

function textareaField(labelText, name, rows, maxLength) {
  const field = makeElement('div', 'portal-field');
  const label = makeElement('label', '', labelText);
  const input = makeElement('textarea');
  input.name = name;
  input.rows = rows;
  input.maxLength = maxLength;
  input.required = true;
  label.append(input);
  field.append(label);
  return { field, input };
}

function renderReviewForm(assignment) {
  const form = makeElement('form', 'portal-panel portal-form-grid portal-clinical-review-form');
  form.append(makeElement('h4', '', assignment.clinicalReview
    ? 'Registrar nova confirmação médica'
    : 'Confirmar resultado e classificação'));
  if (assignment.rawScore !== null) {
    const confirmation = makeElement('div', 'portal-field');
    const checkbox = makeElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'confirmRawScore';
    checkbox.required = true;
    checkbox.value = 'confirmed';
    const label = makeElement('label');
    label.append(checkbox, document.createTextNode(` Conferi a pré-soma de ${assignment.rawScore}.`));
    confirmation.append(label);
    form.append(confirmation);
  } else {
    form.append(makeElement('p', 'portal-muted',
      'Este formulário não possui pré-soma automática. Registre o resultado manualmente, sem cálculo automático.'));
  }

  const result = textareaField('Resultado confirmado pelo médico', 'clinicalResult', 3, 1000);
  const classification = textareaField('Classificação para o tratamento (definida pelo médico)', 'clinicalClassification', 2, 240);
  const formStatus = makeElement('p', 'portal-status');
  formStatus.setAttribute('role', 'status');
  formStatus.setAttribute('aria-live', 'polite');
  const submit = makeElement('button', 'portal-button portal-button--compact',
    assignment.clinicalReview ? 'Registrar nova revisão' : 'Registrar confirmação médica');
  submit.type = 'submit';
  form.append(result.field, classification.field, formStatus, submit);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    try {
      await mutate(patientUrl(`/questionnaires/${encodeURIComponent(assignment.id)}/review`), 'POST', {
        confirmedRawScore: assignment.rawScore,
        clinicalResult: result.input.value,
        clinicalClassification: classification.input.value
      });
      await state.loadPatient();
      showStatus(statusNode, 'Confirmação médica registrada.', 'success');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
      submit.disabled = false;
    }
  });
  return form;
}

export function renderQuestionnaires(assignments, canReviewQuestionnaires) {
  const list = document.getElementById('clinic-questionnaire-list');
  list.replaceChildren();
  if (!assignments.length) {
    list.append(makeElement('p', 'portal-empty', 'Nenhum questionário liberado.'));
    return;
  }

  for (const assignment of assignments) {
    const card = makeElement('article', 'portal-panel portal-clinic-questionnaire');
    const heading = makeElement('div', 'portal-timeline-heading');
    heading.append(
      makeElement('h3', '', assignment.title),
      makeElement('span', `portal-badge portal-badge--${assignment.status === 'completed' ? 'completed' : 'in_progress'}`,
        assignment.status === 'completed' ? 'Respondido' : 'Aguardando resposta')
    );
    card.append(heading, makeElement('p', 'portal-muted', `Disponibilizado em ${formatDate(assignment.released_at)}`));

    if (assignment.status === 'completed' && canReviewQuestionnaires) {
      card.append(renderAnswers(assignment));
      if (assignment.rawScore !== null) {
        card.append(makeElement('p', 'portal-score-summary',
          `Pré-soma automática: ${assignment.rawScore}. Ela é auxiliar e não define diagnóstico nem classificação.`));
      }

      if (assignment.clinicalReview) {
        renderLatestDecision(card, assignment);
      } else if (assignment.reviewed_at) {
        card.append(makeElement('p', 'portal-notice',
          'Há uma revisão anterior sem resultado e classificação registrados. Registre uma nova confirmação para completar o fluxo.'));
      }

      const form = renderReviewForm(assignment);
      if (assignment.clinicalReview || assignment.reviewed_at) {
        const updateDetails = makeElement('details', 'portal-response-details');
        updateDetails.append(makeElement('summary', '', 'Registrar uma nova revisão'), form);
        card.append(updateDetails);
      } else {
        card.append(form);
      }
    } else if (assignment.status === 'completed') {
      card.append(makeElement('p', 'portal-muted', 'Resposta recebida. A revisão do conteúdo é restrita ao médico responsável.'));
    }
    list.append(card);
  }
  state.pendingAssignmentToOpen = '';
}

function renderClinicalValidation(questionnaires) {
  const selected = questionnaires.find(item => item.key === document.getElementById('questionnaire-choice').value);
  const notice = document.getElementById('questionnaire-validation');
  notice.replaceChildren();
  if (!selected) return;
  notice.append(
    makeElement('strong', '', selected.clinicalValidation.rawScoreEnabled
      ? 'Soma bruta disponível apenas para revisão médica.'
      : 'Soma bruta ainda não configurada.'),
    makeElement('p', '', 'O sistema não interpreta nem classifica automaticamente. Depois de revisar as respostas, o médico confirma o resultado e registra a classificação para o tratamento.')
  );
  const notes = makeElement('ul');
  for (const note of selected.clinicalValidation.notes) notes.append(makeElement('li', '', note));
  notice.append(notes);
}

export function renderQuestionnaireOptions(questionnaires) {
  const selectNode = document.getElementById('questionnaire-choice');
  selectNode.replaceChildren();
  for (const questionnaire of questionnaires) {
    const option = makeElement('option', '', questionnaire.title);
    option.value = questionnaire.key;
    selectNode.append(option);
  }
  renderClinicalValidation(questionnaires);
  selectNode.onchange = () => renderClinicalValidation(questionnaires);
}

export function setupQuestionnaires() {
  bindPatientForm('release-form', 'release-status', {
    path: '/questionnaires',
    success: 'Questionário disponibilizado para o paciente.',
    reset: false
  });
}
