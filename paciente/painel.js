'use strict';

document.addEventListener('DOMContentLoaded', async () => {
  const status = document.getElementById('panel-status');
  const logoutButton = document.getElementById('logout-button');
  const dialog = document.getElementById('questionnaire-dialog');
  const questionnaireForm = document.getElementById('questionnaire-form');
  if (!status || !logoutButton || !dialog || !questionnaireForm) return;

  let activeAssignment = null;

  function makeElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showStatus(node, message, state = '') {
    node.textContent = message;
    if (state) node.dataset.state = state;
    else delete node.dataset.state;
  }

  function formatDate(value) {
    if (!value) return 'Não informado';
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    return new Intl.DateTimeFormat('pt-BR').format(date);
  }

  function formatMonth(date) {
    return new Intl.DateTimeFormat('pt-BR', { month: 'short' }).format(date);
  }

  function svgNode(name, attributes = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function chartFrame(container, title, description) {
    container.replaceChildren();
    const svg = svgNode('svg', {
      viewBox: '0 0 560 220',
      role: 'img',
      'aria-label': description,
      focusable: 'false'
    });
    svg.append(svgNode('title', {}, title), svgNode('desc', {}, description));
    container.append(svg);
    return svg;
  }

  function renderProgressChart(steps) {
    const container = document.getElementById('progress-chart');
    const svg = chartFrame(container, 'Progresso do plano', 'Gráfico de rosca com etapas concluídas e etapas restantes.');
    const total = steps.length;
    const completed = steps.filter(step => step.status === 'completed').length;
    const ratio = total ? completed / total : 0;
    const radius = 72;
    const circumference = 2 * Math.PI * radius;
    const group = svgNode('g', { transform: 'rotate(-90 280 110)' });
    group.append(
      svgNode('circle', { cx: 280, cy: 110, r: radius, fill: 'none', stroke: '#27334b', 'stroke-width': 22 }),
      svgNode('circle', {
        cx: 280, cy: 110, r: radius, fill: 'none', stroke: '#35c993', 'stroke-width': 22,
        'stroke-linecap': 'round',
        'stroke-dasharray': `${circumference * ratio} ${circumference}`,
        'stroke-dashoffset': 0
      })
    );
    svg.append(group);
    svg.append(
      svgNode('text', { x: 280, y: 108, class: 'portal-chart-value', 'text-anchor': 'middle' }, total ? `${Math.round(ratio * 100)}%` : '—'),
      svgNode('text', { x: 280, y: 134, class: 'portal-chart-label', 'text-anchor': 'middle' }, `${completed} de ${total} etapas`)
    );
  }

  function lastSixMonths() {
    const now = new Date();
    return Array.from({ length: 6 }, (_, index) => {
      const month = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
      return {
        key: `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`,
        label: formatMonth(month),
        value: 0
      };
    });
  }

  function countByMonth(items, dateField) {
    const months = lastSixMonths();
    const byKey = new Map(months.map(month => [month.key, month]));
    for (const item of items) {
      const key = String(item[dateField] || '').slice(0, 7);
      const month = byKey.get(key);
      if (month) month.value += 1;
    }
    return months;
  }

  function renderVisitsChart(records) {
    const svg = chartFrame(
      document.getElementById('visits-chart'),
      'Atendimentos por mês',
      'Gráfico de barras com a quantidade de atendimentos registrados em cada um dos últimos seis meses.'
    );
    const months = countByMonth(records, 'attended_on');
    const max = Math.max(1, ...months.map(month => month.value));
    const baseline = 174;
    const barWidth = 48;
    const startX = 46;
    const gap = 38;
    svg.append(svgNode('line', { x1: 30, y1: baseline, x2: 530, y2: baseline, class: 'portal-chart-axis' }));
    months.forEach((month, index) => {
      const height = month.value ? Math.max(8, month.value / max * 112) : 0;
      const x = startX + index * (barWidth + gap);
      svg.append(
        svgNode('rect', {
          x, y: baseline - height, width: barWidth, height, rx: 8,
          class: 'portal-chart-bar'
        }),
        svgNode('text', { x: x + barWidth / 2, y: baseline - height - 8, class: 'portal-chart-value', 'text-anchor': 'middle' }, String(month.value)),
        svgNode('text', { x: x + barWidth / 2, y: 198, class: 'portal-chart-label', 'text-anchor': 'middle' }, month.label)
      );
    });
  }

  function renderQuestionnaireChart(assignments) {
    const svg = chartFrame(
      document.getElementById('questionnaires-chart'),
      'Questionários enviados',
      'Gráfico de linha com a quantidade de respostas enviadas em cada um dos últimos seis meses.'
    );
    const completed = assignments.filter(item => item.status === 'completed');
    const months = countByMonth(completed, 'completed_at');
    const max = Math.max(1, ...months.map(month => month.value));
    const xStart = 44;
    const xGap = 92;
    const yBottom = 166;
    const yTop = 34;
    const points = months.map((month, index) => ({
      ...month,
      x: xStart + index * xGap,
      y: yBottom - (month.value / max) * (yBottom - yTop)
    }));
    svg.append(
      svgNode('line', { x1: 28, y1: yBottom, x2: 534, y2: yBottom, class: 'portal-chart-axis' }),
      svgNode('polyline', {
        points: points.map(point => `${point.x},${point.y}`).join(' '),
        class: 'portal-chart-line'
      })
    );
    for (const point of points) {
      svg.append(
        svgNode('circle', { cx: point.x, cy: point.y, r: 6, class: 'portal-chart-dot' }),
        svgNode('text', { x: point.x, y: point.y - 12, class: 'portal-chart-value', 'text-anchor': 'middle' }, String(point.value)),
        svgNode('text', { x: point.x, y: 198, class: 'portal-chart-label', 'text-anchor': 'middle' }, point.label)
      );
    }
  }

  function renderProfile(patient) {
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

  function renderCorrectionRequests(requests = []) {
    const list = document.getElementById('correction-request-list');
    list.replaceChildren();
    const labels = {
      display_name: 'Nome',
      birth_date: 'Data de nascimento',
      phone: 'Telefone',
      contact_email: 'E-mail de contato'
    };
    for (const request of requests) {
      const item = makeElement('li', 'portal-correction-item');
      item.append(
        makeElement('strong', '', labels[request.requested_field] || 'Dado cadastral'),
        makeElement('span', `portal-badge portal-badge--${request.status === 'reviewed' ? 'completed' : 'pending'}`,
          request.status === 'reviewed' ? 'Analisada pela equipe' : 'Aguardando análise'),
        makeElement('p', '', request.message),
        makeElement('small', 'portal-muted', `Enviada em ${formatDate(request.created_at)}`)
      );
      list.append(item);
    }
  }

  function renderSteps(steps) {
    const list = document.getElementById('treatment-steps');
    list.replaceChildren();
    if (!steps.length) {
      list.append(makeElement('li', 'portal-empty', 'A equipe ainda não disponibilizou etapas do acompanhamento.'));
      return;
    }

    const labels = { pending: 'Próxima etapa', in_progress: 'Em andamento', completed: 'Concluída' };
    for (const step of steps) {
      const item = makeElement('li', 'portal-timeline-item');
      const heading = makeElement('div', 'portal-timeline-heading');
      heading.append(makeElement('h3', '', step.title), makeElement('span', `portal-badge portal-badge--${step.status}`, labels[step.status] || 'Atualizada'));
      item.append(heading, makeElement('p', '', step.summary));
      if (step.target_date) item.append(makeElement('small', 'portal-muted', `Data prevista: ${formatDate(step.target_date)}`));
      if (step.completed_at) item.append(makeElement('small', 'portal-muted', `Concluída em: ${formatDate(step.completed_at)}`));
      list.append(item);
    }
  }

  function renderRecords(records) {
    const list = document.getElementById('treatment-records');
    list.replaceChildren();
    if (!records.length) {
      list.append(makeElement('li', 'portal-empty', 'A equipe ainda não disponibilizou atendimentos no histórico.'));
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

  function renderQuestionnaires(assignments) {
    const list = document.getElementById('questionnaire-list');
    list.replaceChildren();
    const available = assignments.filter(item => item.status === 'available');
    const completed = assignments.filter(item => item.status === 'completed');
    const pending = available.length;
    document.getElementById('metric-questionnaires').textContent = String(pending);
    if (!assignments.length) {
      list.append(makeElement('p', 'portal-empty', 'Nenhum questionário foi disponibilizado até o momento.'));
      return;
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
          showStatus(status, error.message || 'Não foi possível abrir o questionário.', 'error');
        }
      });
      card.append(text, button);
      container.append(card);
    }

    for (const assignment of available) {
      renderAssignment(assignment, list);
    }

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

  function renderDashboard(data) {
    document.getElementById('patient-name').textContent = data.patient.display_name;
    const completed = data.steps.filter(step => step.status === 'completed').length;
    document.getElementById('metric-progress').textContent = `${completed}/${data.steps.length}`;
    document.getElementById('metric-progress-detail').textContent = data.steps.length
      ? `${Math.round(completed / data.steps.length * 100)}% das etapas registradas`
      : 'Aguardando etapas da clínica';
    const nextStep = data.steps.find(step => step.status === 'in_progress') ||
      data.steps.find(step => step.status === 'pending');
    document.getElementById('next-step-summary').textContent = nextStep
      ? `${nextStep.title} — ${nextStep.summary}`
      : data.steps.length
        ? 'Não há etapas pendentes no momento. Consulte o plano completo abaixo.'
        : 'Sua equipe ainda não adicionou etapas ao plano.';
    renderProgressChart(data.steps);
    renderVisitsChart(data.records);
    renderQuestionnaireChart(data.questionnaires);
    renderSteps(data.steps);
    renderRecords(data.records);
    renderQuestionnaires(data.questionnaires);
    renderProfile(data.patient);
    renderCorrectionRequests(data.correctionRequests);
  }

  async function getCsrfToken() {
    const response = await fetch('/api/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Não foi possível iniciar uma sessão segura.');
    const result = await response.json();
    if (typeof result.csrfToken !== 'string') throw new Error('Não foi possível iniciar uma sessão segura.');
    return result.csrfToken;
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json', ...options.headers },
      ...options
    });
    if (response.status === 428) {
      window.location.replace('/paciente/seguranca/');
      throw new Error('Defina uma nova senha antes de acessar o acompanhamento.');
    }
    if (response.status === 401) {
      window.location.replace('/paciente/');
      throw new Error('Sua sessão expirou. Entre novamente.');
    }
    return response;
  }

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
    showStatus(status, '');
    const response = await request(`/api/patient/questionnaires/${encodeURIComponent(summary.id)}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível abrir o questionário.');
    activeAssignment = result.questionnaire;
    renderQuestionnaire(activeAssignment, activeAssignment.status === 'completed');
    dialog.showModal();
  }

  document.getElementById('close-questionnaire').addEventListener('click', () => dialog.close());
  document.getElementById('cancel-questionnaire').addEventListener('click', () => dialog.close());

  document.getElementById('correction-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const correctionStatus = document.getElementById('correction-status');
    if (!form.reportValidity()) return;

    try {
      const csrfToken = await getCsrfToken();
      const response = await request('/api/patient/profile/corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível enviar a solicitação.');
      form.reset();
      renderDashboard(await (await request('/api/patient/dashboard')).json());
      showStatus(correctionStatus, 'Solicitação enviada para a equipe da clínica.', 'success');
    } catch (error) {
      showStatus(correctionStatus, error.message || 'Não foi possível enviar a solicitação.', 'error');
    }
  });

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
      const csrfToken = await getCsrfToken();
      const response = await request(
        `/api/patient/questionnaires/${encodeURIComponent(activeAssignment.id)}/responses`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({ answers })
        }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível enviar suas respostas.');
      dialog.close();
      renderDashboard(await (await request('/api/patient/dashboard')).json());
      showStatus(status, 'Respostas enviadas para a equipe da clínica.', 'success');
    } catch (error) {
      showStatus(questionnaireStatus, error.message || 'Não foi possível enviar suas respostas.', 'error');
    } finally {
      submitButton.disabled = false;
    }
  });

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    showStatus(status, 'Encerrando sessão...');
    try {
      const csrfToken = await getCsrfToken();
      const response = await request('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: '{}'
      });
      if (!response.ok) throw new Error('Não foi possível encerrar a sessão.');
      window.location.replace('/paciente/');
    } catch (error) {
      showStatus(status, error.message || 'Não foi possível encerrar a sessão.', 'error');
      logoutButton.disabled = false;
    }
  });

  try {
    const response = await request('/api/patient/dashboard');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o painel.');
    renderDashboard(result);
  } catch (error) {
    showStatus(status, error.message || 'Não foi possível carregar seu acompanhamento.', 'error');
  }
});
