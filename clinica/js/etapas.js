import { mutate } from './api.js';
import { formatDate, makeElement, showStatus } from './dom.js';
import { bindPatientForm, patientUrl, state, statusNode } from './state.js';

const STATUS_OPTIONS = [
  ['pending', 'Próxima etapa'],
  ['in_progress', 'Em andamento'],
  ['completed', 'Concluída']
];

function addStatusOptions(selectNode, selectedValue) {
  for (const [value, label] of STATUS_OPTIONS) {
    const option = makeElement('option', '', label);
    option.value = value;
    option.selected = selectedValue === value;
    selectNode.append(option);
  }
}

export function renderSteps(steps) {
  const list = document.getElementById('clinic-steps');
  list.replaceChildren();
  if (!steps.length) {
    list.append(makeElement('li', 'portal-empty', 'Nenhuma etapa cadastrada.'));
    return;
  }
  for (const step of steps) {
    const item = makeElement('li', 'portal-timeline-item');
    const heading = makeElement('div', 'portal-timeline-heading');
    heading.append(makeElement('h3', '', step.title));
    item.append(heading, makeElement('p', '', step.summary));
    if (step.target_date) item.append(makeElement('small', 'portal-muted', `Data prevista: ${formatDate(step.target_date)}`));
    if (!state.isDentist) {
      item.append(makeElement('span', `portal-badge portal-badge--${step.status}`,
        STATUS_OPTIONS.find(([value]) => value === step.status)?.[1] || 'Atualizada'));
      list.append(item);
      continue;
    }

    const controls = makeElement('div', 'portal-inline-form');
    const label = makeElement('label', 'portal-sr-only', `Situação de ${step.title}`);
    const statusSelect = makeElement('select');
    statusSelect.setAttribute('aria-label', `Situação de ${step.title}`);
    addStatusOptions(statusSelect, step.status);
    const save = makeElement('button', 'portal-button portal-button--compact', 'Atualizar');
    save.type = 'button';
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        await mutate(patientUrl(`/steps/${encodeURIComponent(step.id)}`), 'PATCH', { status: statusSelect.value });
        await state.loadPatient();
        showStatus(statusNode, 'Etapa atualizada.', 'success');
      } catch (error) {
        showStatus(statusNode, error.message, 'error');
        save.disabled = false;
      }
    });
    label.append(statusSelect);
    controls.append(label, save);
    item.append(controls);
    list.append(item);
  }
}

export function setupSteps() {
  bindPatientForm('step-form', 'step-form-status', { path: '/steps', success: 'Etapa adicionada.' });
}
