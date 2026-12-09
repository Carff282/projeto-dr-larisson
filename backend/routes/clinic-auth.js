'use strict';

const express = require('express');
const { hashToken, parseCookies, serializeCookie } = require('../auth/session');
const { hashPassword, verifyPassword } = require('../auth/password');
const { createCsrfMiddleware } = require('../auth/csrf');
const { createLoginRateLimit } = require('../auth/rate-limit');
const { createClinicAuthService } = require('../auth/clinic-service');
const { withAuditedMutation, writeAudit } = require('../audit');
const { cookieNames } = require('../auth/cookies');

function createClinicAuthRouter({ config, pool, dummyPasswordHash }) {
  const router = express.Router();
  const { clinicSession: sessionCookieName, clinicCsrf } = cookieNames(config.secureCookies);
  const csrf = createCsrfMiddleware({
    cookieName: clinicCsrf,
    secureCookies: config.secureCookies,
    appOrigin: config.appOrigin
  });
  const authService = createClinicAuthService({ pool, dummyPasswordHash });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/csrf', csrf.issueToken);
  router.post('/login', createLoginRateLimit(pool, 'dentista-login'), csrf.protectMutation, async (req, res) => {
    try {
      const result = await authService.login(req.body?.email, req.body?.password);
      if (!result.ok) return res.status(401).json({ error: 'E-mail ou senha inválidos.' });

      res.setHeader('Set-Cookie', serializeCookie(sessionCookieName, result.token, {
        httpOnly: true,
        secure: config.secureCookies,
        maxAge: 8 * 60 * 60
      }));
      await writeAudit(pool, {
        actorType: 'clinic',
        actorId: result.clinician.id,
        action: 'clinic.login',
        resourceType: 'clinic_session'
      });
      res.json({
        clinician: {
          displayName: result.clinician.displayName,
          professionalRole: result.clinician.professionalRole
        }
      });
    } catch {
      console.error('Falha ao processar uma solicitação de acesso clínico.');
      res.status(500).json({ error: 'Não foi possível concluir o acesso agora.' });
    }
  });

  router.get('/me', async (req, res) => {
    try {
      const clinician = await authService.getClinician(parseCookies(req.headers.cookie).get(sessionCookieName));
      if (!clinician) return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      await writeAudit(pool, {
        actorType: 'clinic',
        actorId: clinician.id,
        action: 'clinic.session_access',
        resourceType: 'clinic_session'
      });
      res.json({
        clinician: {
          displayName: clinician.display_name,
          professionalRole: clinician.professional_role
        }
      });
    } catch {
      console.error('Falha ao consultar a sessão clínica.');
      res.status(500).json({ error: 'Não foi possível verificar a sessão agora.' });
    }
  });

  // Troca da própria senha: confere a atual e encerra as outras sessões; a sessão em uso continua.
  router.post('/password', createLoginRateLimit(pool, 'dentista-senha'), csrf.protectMutation, async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 1024) {
      return res.status(400).json({ error: 'A nova senha deve ter entre 12 e 1024 caracteres.' });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({ error: 'A nova senha precisa ser diferente da atual.' });
    }
    try {
      const sessionToken = parseCookies(req.headers.cookie).get(sessionCookieName);
      const clinician = await authService.getClinician(sessionToken);
      if (!clinician) return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      const account = await pool.query('SELECT password_hash FROM clinic_accounts WHERE id = $1', [clinician.id]);
      if (!await verifyPassword(currentPassword, account.rows[0]?.password_hash)) {
        // 400 e não 401: o painel trata 401 como sessão expirada e sairia da conta.
        return res.status(400).json({ error: 'A senha atual não confere.' });
      }
      const passwordHash = await hashPassword(newPassword);
      await withAuditedMutation(pool, async client => {
        await client.query('UPDATE clinic_accounts SET password_hash = $2 WHERE id = $1', [clinician.id, passwordHash]);
        const ended = await client.query(
          'DELETE FROM clinic_sessions WHERE clinic_account_id = $1 AND token_hash <> $2',
          [clinician.id, hashToken(sessionToken)]
        );
        return ended.rowCount;
      }, endedSessions => ({
        actorType: 'clinic',
        actorId: clinician.id,
        action: 'clinic.password_change',
        resourceType: 'clinic_account',
        resourceId: clinician.id,
        metadata: { endedSessions }
      }));
      res.json({ saved: true });
    } catch {
      console.error('Falha ao trocar a senha de uma conta clínica.');
      res.status(500).json({ error: 'Não foi possível trocar a senha agora.' });
    }
  });

  router.post('/logout', csrf.protectMutation, async (req, res) => {
    try {
      const sessionToken = parseCookies(req.headers.cookie).get(sessionCookieName);
      const clinician = await authService.getClinician(sessionToken);
      await authService.logout(sessionToken);
      if (clinician) {
        await writeAudit(pool, {
          actorType: 'clinic',
          actorId: clinician.id,
          action: 'clinic.logout',
          resourceType: 'clinic_session'
        });
      }
      res.setHeader('Set-Cookie', serializeCookie(sessionCookieName, '', {
        httpOnly: true,
        secure: config.secureCookies,
        maxAge: 0
      }));
      res.status(204).end();
    } catch {
      console.error('Falha ao encerrar uma sessão clínica.');
      res.status(500).json({ error: 'Não foi possível encerrar a sessão agora.' });
    }
  });

  return router;
}

module.exports = { createClinicAuthRouter };
