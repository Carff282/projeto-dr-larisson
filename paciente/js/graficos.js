import { localDay } from '../../compartilhado/dom.js';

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
    const key = localDay(item[dateField]).slice(0, 7);
    const month = byKey.get(key);
    if (month) month.value += 1;
  }
  return months;
}

export function renderProgressChart(steps) {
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
    svgNode('text', { x: 280, y: 118, class: 'portal-chart-value', 'text-anchor': 'middle' }, total ? `${Math.round(ratio * 100)}%` : '—'),
    svgNode('text', { x: 280, y: 216, class: 'portal-chart-label', 'text-anchor': 'middle' }, `${completed} de ${total} etapas`)
  );
}

export function renderVisitsChart(records) {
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

export function renderQuestionnaireChart(assignments) {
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
