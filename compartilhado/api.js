// Partes iguais nos dois painéis; cada api.js do painel trata os próprios redirecionamentos.
export async function getCsrfToken(csrfUrl) {
  const response = await fetch(csrfUrl, { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error('Não foi possível iniciar uma sessão segura.');
  const result = await response.json();
  if (typeof result.csrfToken !== 'string') throw new Error('Não foi possível iniciar uma sessão segura.');
  return result.csrfToken;
}

export function sendRequest(url, options = {}) {
  return fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
    headers: { Accept: 'application/json', ...options.headers }
  });
}
