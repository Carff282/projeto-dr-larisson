import { postJson } from './api.js';
import { formatDate, makeElement, showStatus } from '../../compartilhado/dom.js';

const FIELD_LABELS = {
  display_name: 'Nome',
  birth_date: 'Data de nascimento',
  phone: 'Telefone',
  contact_email: 'E-mail de contato'
};

export function renderProfile(patient) {
  const profile = document.getElementById('patient-profile');
  profile.replaceChildren();
  const fields = [
    ['Nome', patient.display_name],
    ['Data de nascimento', patient.birth_date ? formatDate(patient.birth_date) : 'Não informado'],
    ['Telefone', patient.phone || 'Não informado'],
    ['E-mail de contato', patient.contact_email || 'Não informado']
  ];
  for (const [label, value] of fields) {
    profile.append(makeElement('dt', '', label), makeElement('dd', '', value));
  }
}

export function renderCorrectionRequests(requests = []) {
  const list = document.getElementById('correction-request-list');
  list.replaceChildren();
  for (const request of requests) {
    const item = makeElement('li', 'portal-correction-item');
    item.append(
      makeElement('strong', '', FIELD_LABELS[request.requested_field] || 'Dado cadastral'),
      makeElement('span', `portal-badge portal-badge--${request.status === 'reviewed' ? 'completed' : 'pending'}`,
        request.status === 'reviewed' ? 'Analisada pelo dentista' : 'Aguardando análise'),
      makeElement('p', '', request.message),
      makeElement('small', 'portal-muted', `Enviada em ${formatDate(request.created_at)}`)
    );
    list.append(item);
  }
}

export function setupCorrectionForm(reloadDashboard) {
  document.getElementById('correction-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const correctionStatus = document.getElementById('correction-status');
    if (!form.reportValidity()) return;

    try {
      const response = await postJson('/api/patient/profile/corrections', Object.fromEntries(new FormData(form)));
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível enviar a solicitação.');
      form.reset();
    } catch (error) {
      showStatus(correctionStatus, error.message || 'Não foi possível enviar a solicitação.', 'error');
      return;
    }
    // O pedido já foi salvo: uma falha ao recarregar não pode parecer falha no envio.
    try {
      await reloadDashboard();
      showStatus(correctionStatus, 'Solicitação enviada para o seu dentista.', 'success');
    } catch {
      showStatus(correctionStatus, 'Enviado, mas não foi possível atualizar a tela agora. Recarregue a página.', 'error');
    }
  });
}
