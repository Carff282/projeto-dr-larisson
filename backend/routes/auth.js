'use strict';

const express = require('express');
const { createCsrfMiddleware } = require('../auth/csrf');
const { createLoginRateLimit } = require('../auth/rate-limit');
const { createAuthService } = require('../auth/service');
const { hashPassword } = require('../auth/password');
const { createSessionValues, hashToken, parseCookies, serializeCookie } = require('../auth/session');
const { writeAudit } = require('../audit');

function createAuthRouter({ config, pool, dummyPasswordHash }) {
  const router = express.Router();
  const sessionCookieName = config.secureCookies ? '__Host-paciente_session' : 'paciente_session';
  const csrfCookieName = config.secureCookies ? '__Host-paciente_csrf' : 'paciente_csrf';
  const authService = createAuthService({ pool, dummyPasswordHash });
  const csrf = createCsrfMiddleware({
    cookieName: csrfCookieName,
    secureCookies: config.secureCookies,
    appOrigin: config.appOrigin
  });

  router.get('/csrf', csrf.issueToken);

  router.post('/login', createLoginRateLimit(), csrf.protectMutation, async (req, res) => {
    try {
      const result = await authService.login(req.body?.email, req.body?.password);
      if (!result.ok) {
        return res.status(401).json({ error: result.error });
      }

      res.setHeader('Set-Cookie', serializeCookie(sessionCookieName, result.token, {
        httpOnly: true,
        secure: config.secureCookies,
        maxAge: 8 * 60 * 60
      }));
      res.setHeader('Cache-Control', 'no-store');
      await writeAudit(pool, {
        actorType: 'patient',
        actorId: result.patient.id,
        patientId: result.patient.id,
        action: 'patient.login',
        resourceType: 'patient_session'
      });
      res.json({
        patient: {
          displayName: result.patient.displayName,
          mustChangePassword: result.patient.mustChangePassword
        }
      });
    } catch {
      console.error('Falha ao processar uma solicitação de autenticação.');
      res.status(500).json({ error: 'Não foi possível concluir o acesso agora.' });
    }
  });

  router.get('/me', async (req, res) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const patient = await authService.getPatient(cookies.get(sessionCookieName));
      if (!patient) {
        return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      }

      res.setHeader('Cache-Control', 'no-store');
      await writeAudit(pool, {
        actorType: 'patient',
        actorId: patient.id,
        patientId: patient.id,
        action: 'patient.session_access',
        resourceType: 'patient_session'
      });
      res.json({
        patient: {
          displayName: patient.display_name,
          mustChangePassword: patient.must_change_password
        }
      });
    } catch {
      console.error('Falha ao consultar a sessão autenticada.');
      res.status(500).json({ error: 'Não foi possível verificar a sessão agora.' });
    }
  });

  router.post('/logout', csrf.protectMutation, async (req, res) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const sessionToken = cookies.get(sessionCookieName);
      const patient = await authService.getPatient(sessionToken);
      await authService.logout(sessionToken);
      if (patient) {
        await writeAudit(pool, {
          actorType: 'patient',
          actorId: patient.id,
          patientId: patient.id,
          action: 'patient.logout',
          resourceType: 'patient_session'
        });
      }
      res.setHeader('Set-Cookie', serializeCookie(sessionCookieName, '', {
        httpOnly: true,
        secure: config.secureCookies,
        maxAge: 0
      }));
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
    } catch {
      console.error('Falha ao encerrar uma sessão autenticada.');
      res.status(500).json({ error: 'Não foi possível encerrar a sessão agora.' });
    }
  });

  router.post('/password', csrf.protectMutation, async (req, res) => {
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
      return res.status(400).json({ error: 'A nova senha deve conter entre 12 e 1024 caracteres.' });
    }

    const sessionToken = parseCookies(req.headers.cookie).get(sessionCookieName);
    if (typeof sessionToken !== 'string' || sessionToken.length > 128) {
      return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT pa.id, pa.patient_id, pa.must_change_password, ps.id AS session_id, ps.expires_at
         FROM patient_sessions ps
         JOIN patient_accounts pa ON pa.patient_id = ps.patient_id
         WHERE ps.token_hash = $1 AND ps.expires_at > NOW()
           AND pa.disabled_at IS NULL AND pa.access_released_at IS NOT NULL
           AND (NOT pa.must_change_password OR pa.temporary_password_expires_at > NOW())
         LIMIT 1
         FOR UPDATE OF pa, ps`,
        [hashToken(sessionToken)]
      );
      const account = result.rows[0];
      if (!account) {
        await client.query('ROLLBACK');
        return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      }
      if (!account.must_change_password) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'A senha não precisa ser redefinida por este fluxo.' });
      }

      const passwordHash = await hashPassword(password);
      const session = createSessionValues(account.patient_id);
      await client.query(
        `UPDATE patient_accounts
         SET password_hash = $2, must_change_password = FALSE, temporary_password_expires_at = NULL
         WHERE id = $1`,
        [account.id, passwordHash]
      );
      await client.query('DELETE FROM patient_sessions WHERE patient_id = $1', [account.patient_id]);
      await client.query(
        `INSERT INTO patient_sessions (id, patient_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [session.id, session.patientId, session.tokenHash, session.expiresAt]
      );
      await writeAudit(client, {
        actorType: 'patient',
        actorId: account.patient_id,
        patientId: account.patient_id,
        action: 'patient.password_change',
        resourceType: 'patient_account',
        resourceId: account.id
      });
      await client.query('COMMIT');

      res.setHeader('Set-Cookie', serializeCookie(sessionCookieName, session.token, {
        httpOnly: true,
        secure: config.secureCookies,
        maxAge: 8 * 60 * 60
      }));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ changed: true });
    } catch {
      await client.query('ROLLBACK');
      console.error('Falha ao redefinir a senha de primeiro acesso.');
      res.status(500).json({ error: 'Não foi possível atualizar a senha agora.' });
    } finally {
      client.release();
    }
  });

  return router;
}

module.exports = { createAuthRouter };
