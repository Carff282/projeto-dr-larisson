'use strict';

const { createSessionValues, hashToken } = require('./session');
const { verifyPassword } = require('./password');
const { isValidEmail, normalizeEmail } = require('./service');

function createClinicAuthService({ pool, dummyPasswordHash }) {
  return {
    async login(emailInput, password) {
      const email = normalizeEmail(emailInput);
      if (!isValidEmail(email) || typeof password !== 'string' || password.length > 1024) {
        return { ok: false };
      }

      const result = await pool.query(
        `SELECT id, display_name, password_hash, disabled_at, professional_role
         FROM clinic_accounts
         WHERE email = $1
         LIMIT 1`,
        [email]
      );
      const account = result.rows[0];
      const passwordMatches = await verifyPassword(password, account?.password_hash || dummyPasswordHash);
      // Projeto de uso pessoal do dentista: nenhuma outra conta clínica entra.
      if (!account || account.disabled_at || account.professional_role !== 'dentist' || !passwordMatches) {
        return { ok: false };
      }

      const session = createSessionValues(account.id);
      await pool.query('DELETE FROM clinic_sessions WHERE expires_at <= NOW()');
      await pool.query(
        `INSERT INTO clinic_sessions (id, clinic_account_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [session.id, session.patientId, session.tokenHash, session.expiresAt]
      );

      return {
        ok: true,
        token: session.token,
        clinician: {
          id: account.id,
          displayName: account.display_name,
          professionalRole: account.professional_role
        }
      };
    },

    async getClinician(sessionToken) {
      if (typeof sessionToken !== 'string' || sessionToken.length > 128) return null;

      const result = await pool.query(
        `SELECT ca.id, ca.display_name, ca.professional_role
         FROM clinic_sessions cs
         JOIN clinic_accounts ca ON ca.id = cs.clinic_account_id
         WHERE cs.token_hash = $1
           AND cs.expires_at > NOW()
           AND ca.disabled_at IS NULL
           AND ca.professional_role = 'dentist'
         LIMIT 1`,
        [hashToken(sessionToken)]
      );
      return result.rows[0] || null;
    },

    async logout(sessionToken) {
      if (typeof sessionToken !== 'string' || sessionToken.length > 128) return;
      await pool.query('DELETE FROM clinic_sessions WHERE token_hash = $1', [hashToken(sessionToken)]);
    }
  };
}

module.exports = { createClinicAuthService };
