export function makeElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function showStatus(node, message, state = '') {
  node.textContent = message;
  if (state) node.dataset.state = state;
  else delete node.dataset.state;
}

// 'AAAA-MM-DD' do fuso de quem vê: datas puras ficam como estão; horários (ISO em UTC) são convertidos.
export function localDay(value) {
  const text = String(value || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.valueOf())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function formatDate(value) {
  const day = localDay(value);
  if (!day) return 'Não informado';
  return new Intl.DateTimeFormat('pt-BR').format(new Date(`${day}T00:00:00`));
}
