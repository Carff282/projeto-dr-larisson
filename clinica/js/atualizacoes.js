import { request } from './api.js';
import { formatDate, makeElement, showStatus } from '../../compartilhado/dom.js';
import { state, statusNode } from './state.js';

const updatesSection = document.getElementById('clinic-updates');
const updatesList = document.getElementById('clinic-updates-list');

export function showUpdates() {
  if (updatesSection) updatesSection.hidden = false;
}

function renderUpdates(updates, total) {
  if (!updatesSection || !updatesList) return;
  updatesList.replaceChildren();
  if (!updates.length) {
    updatesList.append(makeElement('li', 'portal-empty', 'Nenhuma resposta aguardando revisão.'));
    return;
  }

  for (const update of updates) {
    const item = makeElement('li', 'portal-timeline-item');
    const heading = makeElement('div', 'portal-timeline-heading');
    heading.append(
      makeElement('h3', '', update.patient_name),
      makeElement('span', 'portal-badge portal-badge--pending', 'Nova resposta')
    );
    item.append(
      heading,
      makeElement('p', '', update.title),
      makeElement('small', 'portal-muted', `Enviada em ${formatDate(update.completed_at)}`)
    );
    if (update.is_demo) item.append(makeElement('small', 'portal-muted', 'Paciente de demonstração'));
    const open = makeElement('button', 'portal-button portal-button--compact', 'Ver respostas');
    open.type = 'button';
    open.addEventListener('click', async () => {
      state.pendingAssignmentToOpen = update.assignment_id;
      document.getElementById('patient-select').value = update.patient_id;
      state.patientId = update.patient_id;
      document.getElementById('clinic-workspace').hidden = false;
      try {
        await state.loadPatient();
        document.getElementById('clinic-questionnaire-list').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (error) {
        showStatus(statusNode, error.message, 'error');
      }
    });
    item.append(open);
    updatesList.append(item);
  }
  if (total > updates.length) {
    updatesList.append(makeElement('li', 'portal-empty',
      `Mostrando as ${updates.length} respostas mais recentes de ${total}. Revise estas para ver as demais.`));
  }
}

export async function loadUpdates() {
  if (!updatesSection || updatesSection.hidden) return;
  const response = await request('/api/clinic/updates');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível carregar as atualizações.');
  renderUpdates(result.updates, result.total);
}
