'use strict';

const { createSessionValues, hashToken } = require('./session');
const { verifyPassword } = require('./password');

const INVALID_CREDENTIALS = 'E-mail ou senha inválidos.';

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().normalize('NFKC').toLowerCase();
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function createAuthService({ pool, dummyPasswordHash }) {
  return {
    async login(emailInput, password) {
      const email = normalizeEmail(emailInput);
      if (!isValidEmail(email) || typeof password !== 'string' || password.length > 1024) {
        return { ok: false, error: INVALID_CREDENTIALS };
      }

      const result = await pool.query(
        `SELECT pa.id, pa.patient_id, pa.password_hash, pa.disabled_at, pa.access_released_at,
                pa.must_change_password, pa.temporary_password_expires_at, p.display_name
         FROM patient_accounts pa
         JOIN patients p ON p.id = pa.patient_id
         WHERE pa.email = $1
         LIMIT 1`,
        [email]
      );
      const account = result.rows[0];
      const passwordMatches = await verifyPassword(password, account?.password_hash || dummyPasswordHash);

      if (!account || account.disabled_at || !account.access_released_at || !passwordMatches ||
          (account.must_change_password &&
            (!account.temporary_password_expires_at ||
              new Date(account.temporary_password_expires_at) <= new Date()))) {
        return { ok: false, error: INVALID_CREDENTIALS };
      }

      const session = createSessionValues(account.patient_id);
      await pool.query('DELETE FROM patient_sessions WHERE expires_at <= NOW()');
      await pool.query(
        `INSERT INTO patient_sessions (id, patient_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [session.id, session.patientId, session.tokenHash, session.expiresAt]
      );

      return {
        ok: true,
        token: session.token,
        patient: {
          id: account.patient_id,
          displayName: account.display_name,
          mustChangePassword: account.must_change_password
        }
      };
    },

    async getPatient(sessionToken) {
      if (typeof sessionToken !== 'string' || sessionToken.length > 128) return null;

      const result = await pool.query(
        `SELECT p.id, p.display_name, pa.must_change_password
         FROM patient_sessions ps
         JOIN patients p ON p.id = ps.patient_id
         JOIN patient_accounts pa ON pa.patient_id = ps.patient_id
         WHERE ps.token_hash = $1
           AND ps.expires_at > NOW()
           AND pa.disabled_at IS NULL
           AND pa.access_released_at IS NOT NULL
           AND (NOT pa.must_change_password OR pa.temporary_password_expires_at > NOW())
         LIMIT 1`,
        [hashToken(sessionToken)]
      );

      return result.rows[0] || null;
    },

    async logout(sessionToken) {
      if (typeof sessionToken !== 'string' || sessionToken.length > 128) return;
      await pool.query('DELETE FROM patient_sessions WHERE token_hash = $1', [hashToken(sessionToken)]);
    }
  };
}

module.exports = { INVALID_CREDENTIALS, createAuthService, isValidEmail, normalizeEmail };
