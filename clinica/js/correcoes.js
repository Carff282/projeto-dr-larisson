import { mutate } from './api.js';
import { formatDate, makeElement, showStatus } from './dom.js';
import { patientUrl, state, statusNode } from './state.js';

const FIELD_LABELS = {
  display_name: 'Nome',
  birth_date: 'Data de nascimento',
  phone: 'Telefone',
  contact_email: 'E-mail de contato'
};

export function renderCorrectionRequests(requests = []) {
  const list = document.getElementById('clinic-corrections');
  list.replaceChildren();
  if (!requests.length) {
    list.append(makeElement('p', 'portal-empty', 'Nenhuma solicitação de correção cadastral.'));
    return;
  }

  for (const request of requests) {
    const card = makeElement('article', 'portal-panel portal-clinic-questionnaire');
    const heading = makeElement('div', 'portal-timeline-heading');
    heading.append(
      makeElement('h3', '', FIELD_LABELS[request.requested_field] || 'Dado cadastral'),
      makeElement('span', `portal-badge portal-badge--${request.status === 'reviewed' ? 'completed' : 'pending'}`,
        request.status === 'reviewed' ? 'Analisada' : 'Pendente')
    );
    card.append(
      heading,
      makeElement('p', '', request.message),
      makeElement('small', 'portal-muted', `Enviada em ${formatDate(request.created_at)}`)
    );
    if (request.status === 'pending' && state.isDentist) {
      const reviewed = makeElement('button', 'portal-button portal-button--compact', 'Marcar como analisada');
      reviewed.type = 'button';
      reviewed.addEventListener('click', async () => {
        reviewed.disabled = true;
        try {
          await mutate(patientUrl(`/corrections/${encodeURIComponent(request.id)}/review`), 'POST', {});
          await state.loadPatient();
          showStatus(statusNode, 'Solicitação marcada como analisada.', 'success');
        } catch (error) {
          showStatus(statusNode, error.message, 'error');
          reviewed.disabled = false;
        }
      });
      card.append(reviewed);
    }
    list.append(card);
  }
}
