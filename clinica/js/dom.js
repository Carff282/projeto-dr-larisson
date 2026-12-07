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

export function formatDate(value) {
  if (!value) return 'Não informado';
  return new Intl.DateTimeFormat('pt-BR').format(new Date(`${String(value).slice(0, 10)}T00:00:00`));
}
