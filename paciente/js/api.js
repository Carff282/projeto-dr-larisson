import { getCsrfToken, sendRequest } from '../../compartilhado/api.js';

export async function request(url, options = {}) {
  const response = await sendRequest(url, options);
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
  const csrfToken = await getCsrfToken('/api/auth/csrf');
  return request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body)
  });
}
