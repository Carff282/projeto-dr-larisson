async function getCsrfToken() {
  const response = await fetch('/api/clinic/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error('Não foi possível iniciar uma sessão segura.');
  const result = await response.json();
  if (typeof result.csrfToken !== 'string') throw new Error('Não foi possível iniciar uma sessão segura.');
  return result.csrfToken;
}

export async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
    headers: { Accept: 'application/json', ...options.headers }
  });
  if (response.status === 401) {
    window.location.replace('/clinica/');
    throw new Error('Sua sessão clínica expirou. Entre novamente.');
  }
  return response;
}

export async function mutate(url, method, body) {
  const csrfToken = await getCsrfToken();
  const response = await request(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body)
  });
  const result = response.status === 204 ? {} : await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível salvar as alterações.');
  return result;
}
