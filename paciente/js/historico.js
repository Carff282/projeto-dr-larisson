import { formatDate, makeElement } from '../../compartilhado/dom.js';

const STEP_LABELS = { pending: 'Próxima etapa', in_progress: 'Em andamento', completed: 'Concluída' };

export function renderSteps(steps) {
  const list = document.getElementById('treatment-steps');
  list.replaceChildren();
  if (!steps.length) {
    list.append(makeElement('li', 'portal-empty', 'Seu dentista ainda não disponibilizou etapas do acompanhamento.'));
    return;
  }

  for (const step of steps) {
    const item = makeElement('li', 'portal-timeline-item');
    const heading = makeElement('div', 'portal-timeline-heading');
    heading.append(makeElement('h3', '', step.title), makeElement('span', `portal-badge portal-badge--${step.status}`, STEP_LABELS[step.status] || 'Atualizada'));
    item.append(heading, makeElement('p', '', step.summary));
    if (step.target_date) item.append(makeElement('small', 'portal-muted', `Data prevista: ${formatDate(step.target_date)}`));
    if (step.completed_at) item.append(makeElement('small', 'portal-muted', `Concluída em: ${formatDate(step.completed_at)}`));
    list.append(item);
  }
}

export function renderRecords(records) {
  const list = document.getElementById('treatment-records');
  list.replaceChildren();
  if (!records.length) {
    list.append(makeElement('li', 'portal-empty', 'Seu dentista ainda não disponibilizou atendimentos no histórico.'));
    return;
  }
  for (const record of records) {
    const item = makeElement('li', 'portal-timeline-item');
    item.append(
      makeElement('small', 'portal-muted', formatDate(record.attended_on)),
      makeElement('h3', '', record.title),
      makeElement('p', '', record.summary)
    );
    list.append(item);
  }
}
