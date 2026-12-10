import { formatDate, makeElement } from '../../compartilhado/dom.js';
import { bindPatientForm } from './state.js';

export function renderRecords(records) {
  const list = document.getElementById('clinic-records');
  list.replaceChildren();
  if (!records.length) {
    list.append(makeElement('li', 'portal-empty', 'Nenhum atendimento cadastrado.'));
    return;
  }
  for (const record of records) {
    const item = makeElement('li', 'portal-timeline-item');
    item.append(
      makeElement('small', 'portal-muted', formatDate(record.attended_on)),
      makeElement('h3', '', record.title),
      makeElement('p', '', record.summary)
    );
    if (record.professional_notes) {
      const details = makeElement('details', 'portal-private-notes');
      details.append(
        makeElement('summary', '', 'Observação profissional (visível só para você)'),
        makeElement('p', '', record.professional_notes)
      );
      item.append(details);
    }
    list.append(item);
  }
}

export function setupRecords() {
  bindPatientForm('record-form', 'record-form-status', { path: '/records', success: 'Atendimento registrado.' });
}
