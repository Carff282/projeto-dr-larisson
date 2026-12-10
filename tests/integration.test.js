'use strict';

// Suíte com Postgres de verdade. Só roda com TEST_DATABASE_URL; o nome do banco precisa
// conter "test", porque cada caso apaga e recria o schema public.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { Pool } = require('pg');
const { createApp } = require('../backend/app');
const { hashPassword } = require('../backend/auth/password');
const { createPostgresStore } = require('../backend/auth/rate-limit');
const { listMigrations, runMigrations } = require('../backend/migrations');
require('../backend/db'); // mesmo leitor de DATE que o servidor usa

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const databaseName = DATABASE_URL ? decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1)) : '';
const skip = !DATABASE_URL
  ? 'defina TEST_DATABASE_URL para rodar a suíte com Postgres'
  : !/test/i.test(databaseName) && `o banco "${databaseName}" não parece de teste (o nome precisa conter "test")`;

const ORIGIN = 'http://127.0.0.1:3000';
const CLINIC_EMAIL = 'dentista-teste@example.invalid';
const CLINIC_PASSWORD = 'senha-ficticia-integracao';

let pool;

async function resetSchema() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
}

async function tableExists(name) {
  const result = await pool.query('SELECT to_regclass($1) AS table', [`public.${name}`]);
  return result.rows[0].table !== null;
}

test.describe('PostgreSQL', { skip }, () => {
  test.before(() => {
    pool = new Pool({ connectionString: DATABASE_URL, max: 5 });
  });
  test.after(() => pool?.end());
  test.beforeEach(resetSchema);

  test('an empty database receives every migration once', async () => {
    const versions = (await listMigrations()).map(migration => migration.version);
    assert.deepEqual(await runMigrations(pool), versions);
    assert.deepEqual(await runMigrations(pool), []);

    const recorded = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
    assert.deepEqual(recorded.rows.map(row => row.version), versions);
    for (const table of ['patients', 'clinic_accounts', 'security_audit_events', 'questionnaire_clinical_reviews']) {
      assert.ok(await tableExists(table), table);
    }
    const reviews = await pool.query('SELECT count(*)::int AS total FROM questionnaire_clinical_reviews');
    assert.ok(reviews.rows[0].total > 0);
  });

  test('a database created before versioning is recognised as 001 and keeps its data', async () => {
    const [initial] = await listMigrations();
    await pool.query(initial.sql);
    const clinicianId = randomUUID();
    await pool.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role)
       VALUES ($1, 'Conta antiga', 'antiga@example.invalid', $2, 'dentist')`,
      [clinicianId, await hashPassword(CLINIC_PASSWORD)]
    );
    // Simula um banco de uma versão anterior do schema, sem uma coluna adicionada depois.
    await pool.query('ALTER TABLE patient_accounts DROP COLUMN temporary_password_expires_at');

    assert.deepEqual((await runMigrations(pool)).slice(0, 1), ['001']);
    const account = await pool.query('SELECT display_name FROM clinic_accounts WHERE id = $1', [clinicianId]);
    assert.equal(account.rows[0].display_name, 'Conta antiga');
    const column = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = 'patient_accounts' AND column_name = 'temporary_password_expires_at'`
    );
    assert.equal(column.rowCount, 1);
  });

  test('login attempt counters live in the database, expire and are kept apart per limiter', async () => {
    await runMigrations(pool);
    const store = createPostgresStore(pool, 'paciente-login');
    assert.equal((await store.increment('10.0.0.1')).totalHits, 1);
    assert.equal((await store.increment('10.0.0.1')).totalHits, 2);
    await store.decrement('10.0.0.1');
    // Outra instância (como após reiniciar) vê a mesma contagem; outro limitador não.
    assert.equal((await createPostgresStore(pool, 'paciente-login').increment('10.0.0.1')).totalHits, 2);
    assert.equal((await createPostgresStore(pool, 'dentista-login').increment('10.0.0.1')).totalHits, 1);

    await pool.query("UPDATE login_attempts SET reset_at = NOW() - INTERVAL '1 second'");
    const fresh = await store.increment('10.0.0.1');
    assert.equal(fresh.totalHits, 1);
    assert.ok(fresh.resetTime > new Date());
    const stored = await pool.query('SELECT key_hash FROM login_attempts');
    assert.ok(stored.rows.every(row => !row.key_hash.includes('10.0.0.1')));
  });

  test('a clinic account cannot be created without saying its role', async () => {
    await runMigrations(pool);
    await assert.rejects(pool.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash)
       VALUES ($1, 'Sem papel', 'sem-papel@example.invalid', $2)`,
      [randomUUID(), await hashPassword(CLINIC_PASSWORD)]
    ), /professional_role/);
  });

  test('security audit events are append-only in the database', async () => {
    await runMigrations(pool);
    const id = randomUUID();
    await pool.query(
      `INSERT INTO security_audit_events (id, actor_type, action, resource_type)
       VALUES ($1, 'system', 'test.event', 'test')`,
      [id]
    );
    await assert.rejects(pool.query(`UPDATE security_audit_events SET action = 'x' WHERE id = $1`, [id]), /append-only/);
    await assert.rejects(pool.query('DELETE FROM security_audit_events WHERE id = $1', [id]), /append-only/);
  });

  test('clinic login, patient creation and listing run against real SQL with audit events', async t => {
    await runMigrations(pool);
    await pool.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role)
       VALUES ($1, 'Dentista de Teste', $2, $3, 'dentist')`,
      [randomUUID(), CLINIC_EMAIL, await hashPassword(CLINIC_PASSWORD)]
    );
    await pool.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role)
       VALUES ($1, 'Outra conta', 'outra-conta@example.invalid', $2, 'clinic_staff')`,
      [randomUUID(), await hashPassword(CLINIC_PASSWORD)]
    );
    const app = createApp({
      pool,
      dummyPasswordHash: await hashPassword('senha-dummy-ficticia-para-teste'),
      config: { nodeEnv: 'test', appOrigin: ORIGIN, secureCookies: false }
    });
    const server = createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}`;

    const csrfResponse = await fetch(`${url}/api/clinic/auth/csrf`);
    const { csrfToken } = await csrfResponse.json();
    const csrfCookie = csrfResponse.headers.get('set-cookie').split(';', 1)[0];
    const headers = { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken };

    const refused = await fetch(`${url}/api/clinic/auth/login`, {
      method: 'POST',
      headers: { ...headers, Cookie: csrfCookie },
      body: JSON.stringify({ email: 'outra-conta@example.invalid', password: CLINIC_PASSWORD })
    });
    assert.equal(refused.status, 401, 'só o dentista entra');

    const login = await fetch(`${url}/api/clinic/auth/login`, {
      method: 'POST',
      headers: { ...headers, Cookie: csrfCookie },
      body: JSON.stringify({ email: CLINIC_EMAIL, password: CLINIC_PASSWORD })
    });
    assert.equal(login.status, 200);
    const sessionCookie = login.headers.get('set-cookie').split(';', 1)[0];
    const cookie = `${sessionCookie}; ${csrfCookie}`;

    const created = await fetch(`${url}/api/clinic/patients`, {
      method: 'POST',
      headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ displayName: 'Paciente de Integração', email: 'paciente-integracao@example.invalid' })
    });
    const createdBody = await created.json();
    assert.equal(created.status, 201, JSON.stringify(createdBody));

    const duplicate = await fetch(`${url}/api/clinic/patients`, {
      method: 'POST',
      headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ displayName: 'Outro', email: 'paciente-integracao@example.invalid' })
    });
    assert.equal(duplicate.status, 409);

    const list = await fetch(`${url}/api/clinic/patients`, { headers: { Cookie: cookie } });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).patients.map(patient => patient.id), [createdBody.patient.id]);

    // As rotas de etapa reusam o mesmo parâmetro como coluna e em comparação: só o Postgres real pega o tipo.
    const stepsUrl = `${url}/api/clinic/patients/${createdBody.patient.id}/steps`;
    const step = await fetch(stepsUrl, {
      method: 'POST',
      headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ title: 'Avaliação', summary: 'Primeira etapa.', status: 'completed' })
    });
    assert.equal(step.status, 201, await step.clone().text());
    const { rows: [savedStep] } = await pool.query('SELECT id, completed_at FROM patient_treatment_steps');
    assert.ok(savedStep.completed_at);
    const stepUpdate = await fetch(`${stepsUrl}/${savedStep.id}`, {
      method: 'PATCH',
      headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ status: 'in_progress' })
    });
    assert.equal(stepUpdate.status, 200, await stepUpdate.clone().text());
    const { rows: [updatedStep] } = await pool.query('SELECT status, completed_at FROM patient_treatment_steps');
    assert.deepEqual(updatedStep, { status: 'in_progress', completed_at: null });

    const detail = await fetch(`${url}/api/clinic/patients/${createdBody.patient.id}`, { headers: { Cookie: cookie } });
    assert.equal(detail.status, 200);

    const audit = await pool.query('SELECT action FROM security_audit_events ORDER BY occurred_at');
    assert.deepEqual(audit.rows.map(row => row.action), [
      'clinic.login',
      'clinic.patient_created_and_access_released',
      'clinic.patient_list_access',
      'clinic.treatment_step_created',
      'clinic.treatment_step_updated',
      'clinic.patient_record_access'
    ]);
  });

  test('every dentist and patient write route runs against real SQL and is audited', async t => {
    await runMigrations(pool);
    await pool.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role)
       VALUES ($1, 'Dentista de Teste', $2, $3, 'dentist')`,
      [randomUUID(), CLINIC_EMAIL, await hashPassword(CLINIC_PASSWORD)]
    );
    const app = createApp({
      pool,
      dummyPasswordHash: await hashPassword('senha-dummy-ficticia-para-teste'),
      config: { nodeEnv: 'test', appOrigin: ORIGIN, secureCookies: false }
    });
    const server = createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}`;

    // Um "navegador" por pessoa: guarda os cookies e manda o token CSRF.
    async function browser(authPath) {
      const jar = new Map();
      const keep = response => {
        // getSetCookie não existe em todo Node 18; o fallback separa só antes de "nome=".
        const lines = response.headers.getSetCookie?.() ?? (response.headers.get('set-cookie') || '').split(/,(?=\s*[\w-]+=)/);
        for (const line of lines) {
          const [pair] = line.trim().split(';', 1);
          const [name, value] = pair.split('=');
          if (value) jar.set(name, value); else jar.delete(name);
        }
        return response;
      };
      const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
      const csrf = await keep(await fetch(`${url}${authPath}/csrf`)).json();
      return {
        get: path => fetch(`${url}${path}`, { headers: { Cookie: cookie() } }).then(keep),
        send: (method, path, body = {}) => fetch(`${url}${path}`, {
          method,
          headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.csrfToken, Cookie: cookie() },
          body: JSON.stringify(body)
        }).then(keep)
      };
    }
    async function expectStatus(responsePromise, status, label) {
      const response = await responsePromise;
      const body = await response.json();
      assert.equal(response.status, status, `${label}: ${JSON.stringify(body)}`);
      return body;
    }

    const dentist = await browser('/api/clinic/auth');
    await expectStatus(dentist.send('POST', '/api/clinic/auth/login', { email: CLINIC_EMAIL, password: CLINIC_PASSWORD }), 200, 'login do dentista');
    const created = await expectStatus(dentist.send('POST', '/api/clinic/patients', {
      displayName: 'Paciente Completo', email: 'paciente-completo@example.invalid', phone: '(00) 00000-0000', birthDate: '1990-01-31'
    }), 201, 'criar paciente');
    const patientPath = `/api/clinic/patients/${created.patient.id}`;

    await expectStatus(dentist.send('PATCH', patientPath, {
      displayName: 'Paciente Completo Editado', birthDate: '1990-02-01', phone: '(00) 11111-1111', contactEmail: 'contato@example.invalid'
    }), 200, 'editar cadastro');
    await expectStatus(dentist.send('POST', `${patientPath}/records`, {
      attendedOn: '2026-06-01', title: 'Consulta', summary: 'Resumo fictício.', professionalNotes: 'Nota fictícia.'
    }), 201, 'registrar atendimento');
    const lipp = await expectStatus(dentist.send('POST', `${patientPath}/questionnaires`, { key: 'lipp-stress' }), 201, 'liberar Lipp');
    const maciel = await expectStatus(dentist.send('POST', `${patientPath}/questionnaires`, { key: 'maciel-qsm-1' }), 201, 'liberar Maciel');

    const patient = await browser('/api/auth');
    await expectStatus(patient.send('POST', '/api/auth/login', { email: 'paciente-completo@example.invalid', password: created.temporaryPassword }), 200, 'primeiro login');
    await expectStatus(patient.get('/api/patient/dashboard'), 428, 'painel antes de trocar a senha');
    await expectStatus(patient.send('POST', '/api/auth/password', { password: 'senha-propria-do-paciente' }), 200, 'trocar senha');
    const dashboard = await expectStatus(patient.get('/api/patient/dashboard'), 200, 'painel do paciente');
    assert.equal(dashboard.records?.[0]?.professional_notes, undefined, 'nota profissional não vai ao paciente');

    for (const assignment of [lipp, maciel]) {
      const { questionnaire } = await expectStatus(patient.get(`/api/patient/questionnaires/${assignment.id}`), 200, 'abrir questionário');
      const answers = Object.fromEntries(questionnaire.questions.map(question => [question.id, question.options[0].value]));
      await expectStatus(patient.send('POST', `/api/patient/questionnaires/${assignment.id}/responses`, { answers }), 201, 'responder questionário');
    }
    await expectStatus(patient.send('POST', '/api/patient/profile/corrections', { field: 'phone', message: 'Telefone novo fictício.' }), 201, 'pedir correção');

    const updates = await expectStatus(dentist.get('/api/clinic/updates'), 200, 'respostas aguardando revisão');
    assert.equal(updates.updates.length, 2);
    assert.equal(updates.total, 2, 'total de respostas aguardando revisão');
    const detail = await expectStatus(dentist.get(patientPath), 200, 'detalhe do paciente');
    assert.equal(detail.patient.birth_date, '1990-02-01', 'DATE chega como texto, sem mudar de dia');
    const lippDetail = detail.questionnaires.find(item => item.id === lipp.id);
    await expectStatus(dentist.send('POST', `${patientPath}/questionnaires/${lipp.id}/review`, {
      clinicalResult: 'Resultado fictício.', clinicalClassification: 'Classificação fictícia.', confirmedRawScore: lippDetail.rawScore
    }), 200, 'confirmação médica com pré-soma');
    await expectStatus(dentist.send('POST', `${patientPath}/questionnaires/${maciel.id}/review`, {
      clinicalResult: 'Resultado manual fictício.', clinicalClassification: 'Classificação fictícia.', confirmedRawScore: null
    }), 200, 'confirmação médica sem pré-soma');
    await expectStatus(dentist.send('POST', `${patientPath}/corrections/${detail.correctionRequests[0].id}/review`), 200, 'analisar correção');
    // Limite de 5 pedidos pendentes: com 1 revisado, cabem mais 5; o sexto pendente é recusado.
    const correction = { field: 'phone', message: 'Outro pedido fictício.' };
    for (let i = 0; i < 5; i += 1) {
      await expectStatus(patient.send('POST', '/api/patient/profile/corrections', correction), 201, `pedido pendente ${i + 1}`);
    }
    await expectStatus(patient.send('POST', '/api/patient/profile/corrections', correction), 429, 'sexto pedido pendente recusado');
    const correctionAudit = await pool.query(
      `SELECT e.resource_id FROM security_audit_events e
       JOIN patient_profile_correction_requests r ON r.id = e.resource_id
       WHERE e.action = 'patient.profile_correction_requested'`
    );
    assert.equal(correctionAudit.rowCount, 6, 'cada pedido gravado tem seu evento com o id do pedido');

    const reset = await expectStatus(dentist.send('POST', `${patientPath}/password-reset`), 200, 'redefinir acesso');
    assert.ok(reset.temporaryPassword);
    await expectStatus(patient.get('/api/patient/dashboard'), 401, 'sessão antiga encerrada');
    await expectStatus(dentist.send('POST', `${patientPath}/access-deactivation`), 200, 'desativar acesso');
    await expectStatus(patient.send('POST', '/api/auth/login', { email: 'paciente-completo@example.invalid', password: reset.temporaryPassword }), 401, 'login após desativar');

    await expectStatus(dentist.send('POST', `${patientPath}/access-reactivation`, { email: 'nao-e-email' }), 400, 'reativar com e-mail inválido');
    const reactivated = await expectStatus(dentist.send('POST', `${patientPath}/access-reactivation`, { email: ' Volta@Example.invalid ' }), 200, 'reativar acesso');
    await expectStatus(dentist.send('POST', `${patientPath}/access-reactivation`, { email: 'volta@example.invalid' }), 409, 'reativar de novo');
    await expectStatus(patient.send('POST', '/api/auth/login', { email: 'volta@example.invalid', password: reactivated.temporaryPassword }), 200, 'login após reativar');
    await expectStatus(patient.get('/api/patient/dashboard'), 428, 'reativado precisa criar senha nova');

    await expectStatus(dentist.send('POST', `${patientPath}/steps`, { title: 'Etapa', summary: 'Resumo.', status: 'pending', targetDate: '2026-07-01' }), 201, 'criar etapa');
    const [step] = (await expectStatus(dentist.get(patientPath), 200, 'detalhe')).steps;
    await expectStatus(dentist.send('PATCH', `${patientPath}/steps/${step.id}`, { status: 'pending', title: ' ' }), 400, 'título vazio');
    await expectStatus(dentist.send('PATCH', `${patientPath}/steps/${step.id}`, {
      status: 'in_progress', title: 'Etapa renomeada', summary: 'Resumo novo.', targetDate: ''
    }), 200, 'editar etapa');
    let [edited] = (await expectStatus(dentist.get(patientPath), 200, 'detalhe')).steps;
    assert.deepEqual([edited.title, edited.summary, edited.status, edited.target_date], ['Etapa renomeada', 'Resumo novo.', 'in_progress', null]);
    await expectStatus(dentist.send('PATCH', `${patientPath}/steps/${step.id}`, { status: 'completed' }), 200, 'só status');
    [edited] = (await expectStatus(dentist.get(patientPath), 200, 'detalhe')).steps;
    assert.deepEqual([edited.title, edited.summary, edited.status], ['Etapa renomeada', 'Resumo novo.', 'completed'], 'só o status muda');

    const extra = await expectStatus(dentist.send('POST', `${patientPath}/questionnaires`, { key: 'lipp-stress' }), 201, 'liberar outro');
    await expectStatus(dentist.send('DELETE', `${patientPath}/questionnaires/${lipp.id}`), 409, 'respondido não se cancela');
    await expectStatus(dentist.send('DELETE', `${patientPath}/questionnaires/${extra.id}`), 200, 'cancelar liberação');
    await expectStatus(dentist.send('DELETE', `${patientPath}/questionnaires/${extra.id}`), 409, 'cancelar de novo');
    const remaining = (await expectStatus(dentist.get(patientPath), 200, 'detalhe')).questionnaires.map(item => item.id);
    assert.ok(!remaining.includes(extra.id) && remaining.includes(lipp.id));

    const otherDevice = await browser('/api/clinic/auth');
    await expectStatus(otherDevice.send('POST', '/api/clinic/auth/login', { email: CLINIC_EMAIL, password: CLINIC_PASSWORD }), 200, 'login em outro aparelho');
    await expectStatus(dentist.send('POST', '/api/clinic/auth/password', { currentPassword: 'errada-errada-errada', newPassword: 'nova-senha-do-dentista' }), 400, 'senha atual errada');
    await expectStatus(dentist.send('POST', '/api/clinic/auth/password', { currentPassword: CLINIC_PASSWORD, newPassword: 'curta' }), 400, 'senha nova curta');
    await expectStatus(dentist.send('POST', '/api/clinic/auth/password', { currentPassword: CLINIC_PASSWORD, newPassword: 'nova-senha-do-dentista' }), 200, 'trocar senha do dentista');
    await expectStatus(dentist.get('/api/clinic/auth/me'), 200, 'sessão atual continua');
    await expectStatus(otherDevice.get('/api/clinic/auth/me'), 401, 'outro aparelho sai');
    const relogin = await browser('/api/clinic/auth');
    await expectStatus(relogin.send('POST', '/api/clinic/auth/login', { email: CLINIC_EMAIL, password: CLINIC_PASSWORD }), 401, 'senha antiga recusada');
    await expectStatus(relogin.send('POST', '/api/clinic/auth/login', { email: CLINIC_EMAIL, password: 'nova-senha-do-dentista' }), 200, 'senha nova aceita');

    const audit = await pool.query('SELECT DISTINCT action FROM security_audit_events');
    const actions = new Set(audit.rows.map(row => row.action));
    for (const action of [
      'clinic.patient_created_and_access_released', 'clinic.patient_profile_updated', 'clinic.treatment_record_created',
      'clinic.questionnaire_released', 'patient.password_change', 'patient.questionnaire_submitted',
      'patient.profile_correction_requested', 'clinic.profile_correction_reviewed', 'clinic.patient_password_reset',
      'clinic.questionnaire_clinical_decision_recorded', 'clinic.patient_access_deactivated',
      'clinic.patient_access_reactivated', 'clinic.treatment_step_updated', 'clinic.questionnaire_release_cancelled',
      'clinic.password_change'
    ]) {
      assert.ok(actions.has(action), action);
    }
  });

  test('the real dentist account is created once, its password reset ends sessions, and both are audited', async () => {
    const { createDentistAccount, resetDentistPassword } = require('../scripts/conta-dentista');
    const { verifyPassword } = require('../backend/auth/password');
    await runMigrations(pool);
    // Uma conta de demonstração não impede a conta real.
    await pool.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role, is_demo)
       VALUES ($1, 'Demo', 'demo@example.invalid', $2, 'dentist', TRUE)`,
      [randomUUID(), await hashPassword(CLINIC_PASSWORD)]
    );

    const created = await createDentistAccount(pool, { email: ' Dentista@Exemplo.com.br ', displayName: 'Dr. Teste' });
    assert.equal(created.email, 'dentista@exemplo.com.br');
    assert.ok(created.password.length >= 30);
    const row = (await pool.query('SELECT * FROM clinic_accounts WHERE id = $1', [created.id])).rows[0];
    assert.equal(row.professional_role, 'dentist');
    assert.equal(row.is_demo, false);
    assert.ok(await verifyPassword(created.password, row.password_hash));

    await assert.rejects(createDentistAccount(pool, { email: 'outra@exemplo.com.br', displayName: 'Outra' }), /Já existe a conta de dentista dentista@exemplo\.com\.br/);
    await assert.rejects(createDentistAccount(pool, { email: 'invalido', displayName: 'X' }), /e-mail válido/);

    await pool.query(
      `INSERT INTO clinic_sessions (id, clinic_account_id, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')`,
      [randomUUID(), created.id, 'a'.repeat(64)]
    );
    const reset = await resetDentistPassword(pool, { email: 'dentista@exemplo.com.br' });
    assert.equal(reset.endedSessions, 1);
    const hash = (await pool.query('SELECT password_hash FROM clinic_accounts WHERE id = $1', [created.id])).rows[0].password_hash;
    assert.ok(await verifyPassword(reset.password, hash));
    assert.equal(await verifyPassword(created.password, hash), false);
    await assert.rejects(resetDentistPassword(pool, { email: 'demo@example.invalid' }), /Nenhuma conta de dentista ativa/);

    const audit = await pool.query(
      `SELECT action, actor_type, resource_id FROM security_audit_events
       WHERE resource_type = 'clinic_account' ORDER BY occurred_at`
    );
    assert.deepEqual(audit.rows.map(event => [event.action, event.actor_type, event.resource_id]), [
      ['clinic.dentist_account_created', 'system', created.id],
      ['clinic.dentist_password_reset', 'system', created.id]
    ]);
  });
});
