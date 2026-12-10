import { getCsrfToken, sendRequest } from '../../compartilhado/api.js';

export async function request(url, options = {}) {
  const response = await sendRequest(url, options);
  if (response.status === 401) {
    window.location.replace('/clinica/');
    throw new Error('Sua sessão clínica expirou. Entre novamente.');
  }
  return response;
}

export async function mutate(url, method, body) {
  const csrfToken = await getCsrfToken('/api/clinic/auth/csrf');
  const response = await request(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body)
  });
  const result = response.status === 204 ? {} : await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível salvar as alterações.');
  return result;
}
