async function getCsrfToken() {
  const response = await fetch('/api/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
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

export async function postJson(url, body) {
  const csrfToken = await getCsrfToken();
  return request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body)
  });
}
