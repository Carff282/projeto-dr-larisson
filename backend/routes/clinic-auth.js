'use strict';

const express = require('express');
const { parseCookies, serializeCookie } = require('../auth/session');
const { createCsrfMiddleware } = require('../auth/csrf');
const { createLoginRateLimit } = require('../auth/rate-limit');
const { createClinicAuthService } = require('../auth/clinic-service');
const { writeAudit } = require('../audit');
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
  router.post('/login', createLoginRateLimit(), csrf.protectMutation, async (req, res) => {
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
