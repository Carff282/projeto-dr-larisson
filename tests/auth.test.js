'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { hashPassword } = require('../backend/auth/password');
const { createApp } = require('../backend/app');

const ORIGIN = 'http://127.0.0.1:3000';
const EMAIL = 'paciente-ficticio@example.invalid';
const PASSWORD = 'senha-de-teste-ficticia-2026';
const PATIENT_ID = 'e470c79a-d949-48b2-b606-15704ceaa616';

function createMemoryPool(passwordHash) {
  const sessions = new Map();
  const loginAttempts = new Map();
  return {
    sessions,
    loginAttempts,
    async query(sql, values = []) {
      if (sql.includes('FROM patient_accounts pa') && sql.includes('WHERE pa.email = $1')) {
        return {
          rows: values[0] === EMAIL
            ? [{
                id: '60f2d457-d859-4507-b232-159f12f367c6',
                patient_id: PATIENT_ID,
                password_hash: passwordHash,
                disabled_at: null,
                access_released_at: new Date(),
                must_change_password: false,
                temporary_password_expires_at: null,
                display_name: 'Paciente Fictício de Teste'
              }]
            : []
        };
      }
      if (sql.startsWith('DELETE FROM patient_sessions WHERE expires_at')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO patient_sessions')) {
        sessions.set(values[2], {
          patientId: values[1],
          expiresAt: values[3]
        });
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO security_audit_events')) return { rows: [], rowCount: 1 };
      // Imita a tabela login_attempts (sem expiração: os testes duram menos que a janela).
      if (sql.startsWith('DELETE FROM login_attempts WHERE reset_at')) return { rows: [] };
      if (sql.includes('INSERT INTO login_attempts')) {
        loginAttempts.set(values[0], (loginAttempts.get(values[0]) || 0) + 1);
        return { rows: [{ hits: loginAttempts.get(values[0]), reset_at: new Date(Date.now() + values[1]) }] };
      }
      if (sql.startsWith('UPDATE login_attempts SET hits = GREATEST')) {
        loginAttempts.set(values[0], Math.max((loginAttempts.get(values[0]) || 0) - 1, 0));
        return { rows: [] };
      }
      if (sql.includes('FROM patient_sessions ps')) {
        const session = sessions.get(values[0]);
        return session && new Date(session.expiresAt) > new Date()
          ? { rows: [{ display_name: 'Paciente Fictício de Teste', must_change_password: false }] }
          : { rows: [] };
      }
      if (sql.startsWith('DELETE FROM patient_sessions WHERE token_hash')) {
        sessions.delete(values[0]);
        return { rows: [] };
      }

      throw new Error('Unexpected SQL query in auth test.');
    }
  };
}

async function startTestServer(existingPool) {
  const passwordHash = await hashPassword(PASSWORD);
  const pool = existingPool || createMemoryPool(passwordHash);
  const dummyPasswordHash = await hashPassword('senha-dummy-ficticia-para-teste');
  const app = createApp({
    pool,
    dummyPasswordHash,
    config: {
      nodeEnv: 'test',
      appOrigin: ORIGIN,
      secureCookies: false
    }
  });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();

  return {
    pool,
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    })
  };
}

function getCookie(setCookieHeader, name) {
  const cookie = setCookieHeader.split(/,\s*(?=[^;,]+=)/).find(value => value.startsWith(`${name}=`));
  assert.ok(cookie, `Expected ${name} cookie.`);
  return cookie.split(';', 1)[0];
}

test('auth API issues CSRF tokens, authenticates, restricts session data and logs out', async t => {
  const server = await startTestServer();
  t.after(() => server.close());

  const patientPage = await fetch(`${server.url}/paciente/`, { redirect: 'manual' });
  assert.equal(patientPage.status, 200);
  assert.match(await patientPage.text(), /Bem-vindo\(a\)/);

  const csrfResponse = await fetch(`${server.url}/api/auth/csrf`, { cache: 'no-store' });
  assert.equal(csrfResponse.status, 200);
  const { csrfToken } = await csrfResponse.json();
  const csrfCookie = getCookie(csrfResponse.headers.get('set-cookie'), 'paciente_csrf');

  const missingCsrf = await fetch(`${server.url}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      Cookie: csrfCookie
    },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD })
  });
  assert.equal(missingCsrf.status, 403);

  const invalidCredentials = await fetch(`${server.url}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
      Cookie: csrfCookie
    },
    body: JSON.stringify({ email: EMAIL, password: 'senha-incorreta-ficticia' })
  });
  assert.equal(invalidCredentials.status, 401);
  assert.deepEqual(await invalidCredentials.json(), { error: 'E-mail ou senha inválidos.' });

  const loginResponse = await fetch(`${server.url}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
      Cookie: csrfCookie
    },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD })
  });
  assert.equal(loginResponse.status, 200);
  assert.deepEqual(await loginResponse.json(), {
    patient: { displayName: 'Paciente Fictício de Teste', mustChangePassword: false }
  });

  const sessionSetCookie = loginResponse.headers.get('set-cookie');
  const sessionCookie = getCookie(sessionSetCookie, 'paciente_session');
  assert.match(sessionSetCookie, /HttpOnly/);
  assert.match(sessionSetCookie, /SameSite=Strict/);
  assert.equal(sessionCookie.split('=')[1].length, 43);
  assert.equal(server.pool.sessions.size, 1);

  const sessionResponse = await fetch(`${server.url}/api/auth/me`, {
    headers: { Cookie: sessionCookie },
    cache: 'no-store'
  });
  assert.equal(sessionResponse.status, 200);
  assert.deepEqual(await sessionResponse.json(), {
    patient: { displayName: 'Paciente Fictício de Teste', mustChangePassword: false }
  });
  assert.equal(sessionResponse.headers.get('cache-control'), 'no-store');

  const logoutCsrfResponse = await fetch(`${server.url}/api/auth/csrf`, { cache: 'no-store' });
  const logoutCsrf = await logoutCsrfResponse.json();
  const logoutCookie = getCookie(logoutCsrfResponse.headers.get('set-cookie'), 'paciente_csrf');
  const logoutResponse = await fetch(`${server.url}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': logoutCsrf.csrfToken,
      Cookie: `${sessionCookie}; ${logoutCookie}`
    },
    body: '{}'
  });
  assert.equal(logoutResponse.status, 204);
  assert.equal(server.pool.sessions.size, 0);

  const afterLogout = await fetch(`${server.url}/api/auth/me`, {
    headers: { Cookie: sessionCookie }
  });
  assert.equal(afterLogout.status, 401);
});

test('auth API rejects cross-origin credential mutations', async t => {
  const server = await startTestServer();
  t.after(() => server.close());

  const csrfResponse = await fetch(`${server.url}/api/auth/csrf`);
  const { csrfToken } = await csrfResponse.json();
  const csrfCookie = getCookie(csrfResponse.headers.get('set-cookie'), 'paciente_csrf');
  const response = await fetch(`${server.url}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: 'https://attacker.example',
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
      Cookie: csrfCookie
    },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD })
  });

  assert.equal(response.status, 403);
  assert.equal(server.pool.sessions.size, 0);
});

test('login limit counts only failed attempts and survives a server restart', async t => {
  let server = await startTestServer();
  t.after(() => server.close());

  async function login(password) {
    const csrfResponse = await fetch(`${server.url}/api/auth/csrf`);
    const { csrfToken } = await csrfResponse.json();
    return fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
        Cookie: getCookie(csrfResponse.headers.get('set-cookie'), 'paciente_csrf')
      },
      body: JSON.stringify({ email: EMAIL, password })
    });
  }

  for (let i = 0; i < 6; i += 1) assert.equal((await login(PASSWORD)).status, 200, `acerto ${i + 1}`);
  for (let i = 0; i < 5; i += 1) assert.equal((await login('senha-errada-ficticia')).status, 401, `erro ${i + 1}`);
  assert.equal((await login(PASSWORD)).status, 429);
  assert.equal([...server.pool.loginAttempts.keys()].some(key => key.includes('127.0.0.1')), false);

  // Um servidor novo com o mesmo banco continua bloqueando.
  const pool = server.pool;
  await server.close();
  server = await startTestServer(pool);
  const blocked = await login(PASSWORD);
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { error: 'Não foi possível validar o acesso. Aguarde antes de tentar novamente.' });
});

test('public and patient pages link to the public site without exposing the clinic login in navigation', async t => {
  const server = await startTestServer();
  t.after(() => server.close());

  const publicPage = await fetch(`${server.url}/`);
  assert.equal(publicPage.status, 200);
  const publicHtml = await publicPage.text();
  assert.match(publicHtml, /href="\/paciente\/"/);
  assert.doesNotMatch(publicHtml, /href="\/clinica\/"/);

  const patientLogin = await fetch(`${server.url}/paciente/`);
  assert.equal(patientLogin.status, 200);
  const patientHtml = await patientLogin.text();
  assert.match(patientHtml, /href="\/"/);
  assert.match(patientHtml, /wa\.me\/559991699532/);

  const patientDashboard = await fetch(`${server.url}/paciente/painel/`);
  assert.equal(patientDashboard.status, 200);
  assert.match(await patientDashboard.text(), /href="\/"/);

  const clinicLogin = await fetch(`${server.url}/clinica/`);
  assert.equal(clinicLogin.status, 200);
  assert.match(await clinicLogin.text(), /ACESSO RESTRITO/);
});

test('site script is served while server-side scripts are not public', async t => {
  const server = await startTestServer();
  t.after(() => server.close());

  const publicHtml = await (await fetch(`${server.url}/`)).text();
  assert.match(publicHtml, /<script src="\.\/site\/js\/main\.js" defer><\/script>/);

  const siteScript = await fetch(`${server.url}/site/js/main.js`);
  assert.equal(siteScript.status, 200);
  assert.match(siteScript.headers.get('content-type'), /javascript/);
  const icon = await fetch(`${server.url}/assets/icone-32.png`);
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get('content-type'), 'image/png');
  for (const file of ['dom.js', 'api.js']) {
    const shared = await fetch(`${server.url}/compartilhado/${file}`);
    assert.equal(shared.status, 200, `/compartilhado/${file}`);
    assert.match(shared.headers.get('content-type'), /javascript/);
  }

  for (const file of ['backup.js', 'migrate.js', 'seed-clinic.js', 'seed-demo.js', 'main.js']) {
    assert.equal((await fetch(`${server.url}/scripts/${file}`)).status, 404, `/scripts/${file}`);
  }
});

test('Poppins is self-hosted and the CSP allows no external font hosts', async t => {
  const server = await startTestServer();
  t.after(() => server.close());

  const page = await fetch(`${server.url}/`);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /font-src 'self' data:;/);
  assert.match(csp, /style-src 'self';/);
  assert.doesNotMatch(csp, /googleapis|gstatic/);
  assert.doesNotMatch(await page.text(), /googleapis|gstatic/);

  const css = await (await fetch(`${server.url}/CSS/style.css`)).text();
  for (const weight of [300, 400, 600, 700]) {
    assert.match(css, new RegExp(`font-weight: ${weight};[^}]*url\\("\\.\\./assets/fonts/poppins-${weight}\\.woff2"\\)`));
    const font = await fetch(`${server.url}/assets/fonts/poppins-${weight}.woff2`);
    assert.equal(font.status, 200);
    assert.equal(Buffer.from(await font.arrayBuffer()).subarray(0, 4).toString(), 'wOF2');
  }
});

test('public page images have space-free names and are served', async t => {
  const server = await startTestServer();
  t.after(() => server.close());

  const html = await (await fetch(`${server.url}/`)).text();
  const sources = [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map(match => match[1]);
  assert.ok(sources.includes('assets/larisson-perfil-1.jpeg'));
  assert.ok(sources.includes('assets/larisson-perfil-2.jpeg'));
  for (const src of sources) {
    assert.doesNotMatch(src, /\s/, src);
    assert.equal((await fetch(`${server.url}/${src}`)).status, 200, src);
  }
});

test('obsolete root files stay removed', () => {
  const root = path.resolve(__dirname, '..');
  for (const file of ['main.js', 'style.css', 'anotaçao para css']) {
    assert.equal(existsSync(path.join(root, file)), false, file);
  }
});

test('cookie names use the __Host- prefix only with secure cookies', () => {
  const { cookieNames } = require('../backend/auth/cookies');
  assert.deepEqual(cookieNames(false), {
    patientSession: 'paciente_session',
    patientCsrf: 'paciente_csrf',
    clinicSession: 'clinic_session',
    clinicCsrf: 'clinic_csrf'
  });
  assert.ok(Object.values(cookieNames(true)).every(name => name.startsWith('__Host-')));
});
