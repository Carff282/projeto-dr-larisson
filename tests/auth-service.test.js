'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword } = require('../backend/auth/password');
const { createAuthService } = require('../backend/auth/service');

const EMAIL = 'paciente-ficticio@example.invalid';
const PASSWORD = 'senha-temporaria-ficticia';

async function createService(expiresAt) {
  const passwordHash = await hashPassword(PASSWORD);
  const sessions = new Map();
  const account = {
    id: '60f2d457-d859-4507-b232-159f12f367c6',
    patient_id: 'e470c79a-d949-48b2-b606-15704ceaa616',
    password_hash: passwordHash,
    disabled_at: null,
    access_released_at: new Date(),
    must_change_password: true,
    temporary_password_expires_at: expiresAt,
    display_name: 'Paciente Fictício de Teste'
  };
  const pool = {
    async query(sql, values = []) {
      if (sql.includes('FROM patient_accounts pa') && sql.includes('WHERE pa.email = $1')) {
        return { rows: [account] };
      }
      if (sql.startsWith('DELETE FROM patient_sessions WHERE expires_at')) return { rows: [] };
      if (sql.includes('INSERT INTO patient_sessions')) {
        sessions.set(values[2], { patientId: values[1], expiresAt: values[3] });
        return { rows: [] };
      }
      if (sql.includes('FROM patient_sessions ps')) {
        const session = sessions.get(values[0]);
        const accountIsActive = !account.must_change_password ||
          account.temporary_password_expires_at > new Date();
        return session && accountIsActive
          ? { rows: [{ id: account.patient_id, must_change_password: account.must_change_password }] }
          : { rows: [] };
      }
      throw new Error('Unexpected SQL query in temporary password test.');
    }
  };
  const dummyPasswordHash = await hashPassword('senha-dummy-ficticia-para-teste');
  return { auth: createAuthService({ pool, dummyPasswordHash }), sessions };
}

test('temporary patient access requires a released account and a non-expired password', async () => {
  const { auth, sessions } = await createService(new Date(Date.now() + 60_000));
  const login = await auth.login(EMAIL, PASSWORD);

  assert.equal(login.ok, true);
  assert.equal(login.patient.mustChangePassword, true);
  assert.equal(sessions.size, 1);
  assert.equal((await auth.getPatient(login.token)).must_change_password, true);
});

test('expired temporary patient password cannot start a session', async () => {
  const { auth, sessions } = await createService(new Date(Date.now() - 60_000));
  const login = await auth.login(EMAIL, PASSWORD);

  assert.equal(login.ok, false);
  assert.equal(sessions.size, 0);
});
