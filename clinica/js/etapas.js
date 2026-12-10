import { mutate } from './api.js';
import { formatDate, makeElement, showStatus } from '../../compartilhado/dom.js';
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

function field(labelText, control) {
  const wrapper = makeElement('div', 'portal-field');
  const label = makeElement('label', '', labelText);
  label.append(control);
  wrapper.append(label);
  return wrapper;
}

function renderEditForm(step) {
  const details = makeElement('details', 'portal-response-details');
  const form = makeElement('form', 'portal-form-grid');
  const title = makeElement('input');
  title.name = 'title';
  title.maxLength = 160;
  title.required = true;
  title.value = step.title;
  const summary = makeElement('textarea');
  summary.name = 'summary';
  summary.rows = 3;
  summary.maxLength = 1200;
  summary.required = true;
  summary.value = step.summary;
  const targetDate = makeElement('input');
  targetDate.name = 'targetDate';
  targetDate.type = 'date';
  targetDate.value = step.target_date ? String(step.target_date).slice(0, 10) : '';
  const formStatus = makeElement('p', 'portal-status');
  formStatus.setAttribute('role', 'status');
  formStatus.setAttribute('aria-live', 'polite');
  const save = makeElement('button', 'portal-button portal-button--compact', 'Salvar alterações');
  save.type = 'submit';
  form.append(field('Título', title), field('Data prevista (opcional)', targetDate),
    field('Descrição visível ao paciente', summary), formStatus, save);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    save.disabled = true;
    try {
      await mutate(patientUrl(`/steps/${encodeURIComponent(step.id)}`), 'PATCH', {
        status: step.status,
        title: title.value,
        summary: summary.value,
        targetDate: targetDate.value
      });
      await state.loadPatient();
      showStatus(statusNode, 'Etapa atualizada.', 'success');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
      save.disabled = false;
    }
  });
  details.append(makeElement('summary', '', 'Editar etapa'), form);
  return details;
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
    const label = Object.fromEntries(STATUS_OPTIONS)[step.status] || 'Atualizada';
    heading.append(makeElement('h3', '', step.title), makeElement('span', `portal-badge portal-badge--${step.status}`, label));
    item.append(heading, makeElement('p', '', step.summary));
    if (step.target_date) item.append(makeElement('small', 'portal-muted', `Data prevista: ${formatDate(step.target_date)}`));
    const controls = makeElement('div', 'portal-inline-form');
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
    controls.append(statusSelect, save);
    item.append(controls, renderEditForm(step));
    list.append(item);
  }
}

export function setupSteps() {
  bindPatientForm('step-form', 'step-form-status', { path: '/steps', success: 'Etapa adicionada.' });
}
