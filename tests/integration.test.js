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
const { listMigrations, runMigrations } = require('../backend/migrations');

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
});
