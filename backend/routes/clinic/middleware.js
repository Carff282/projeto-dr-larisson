'use strict';

const { parseCookies } = require('../../auth/session');
const { createCsrfMiddleware } = require('../../auth/csrf');
const { createClinicAuthService } = require('../../auth/clinic-service');
const { cookieNames } = require('../../auth/cookies');
const { UUID_PATTERN } = require('../../validation');

function createClinicMiddleware({ config, pool, dummyPasswordHash }) {
  const cookies = cookieNames(config.secureCookies);
  const authService = createClinicAuthService({ pool, dummyPasswordHash });
  const csrf = createCsrfMiddleware({
    cookieName: cookies.clinicCsrf,
    secureCookies: config.secureCookies,
    appOrigin: config.appOrigin
  });

  async function requireClinician(req, res, next) {
    req.clinician = await authService.getClinician(parseCookies(req.headers.cookie).get(cookies.clinicSession));
    if (!req.clinician) return res.status(401).json({ error: 'Sessão clínica inválida ou expirada.' });
    next();
  }

  function requireDentist(req, res, next) {
    if (req.clinician.professional_role === 'dentist') return next();
    res.status(403).json({ error: 'Somente o médico responsável pode criar acessos, redefinir senhas e registrar decisões clínicas.' });
  }

  function requireUuids(notFoundMessage, ...params) {
    return (req, res, next) => {
      if (params.every(param => UUID_PATTERN.test(req.params[param]))) return next();
      res.status(404).json({ error: notFoundMessage });
    };
  }

  function requirePatientAccess(param) {
    return async (req, res, next) => {
      const patientId = req.params[param];
      if (UUID_PATTERN.test(patientId)) {
        const result = await pool.query(
          `SELECT 1 FROM clinic_patient_access
           WHERE clinic_account_id = $1 AND patient_id = $2 AND revoked_at IS NULL
           LIMIT 1`,
          [req.clinician.id, patientId]
        );
        if (result.rowCount) return next();
      }
      res.status(404).json({ error: 'Paciente não encontrado.' });
    };
  }

  return { csrf, requireClinician, requireDentist, requireUuids, requirePatientAccess };
}

module.exports = { createClinicMiddleware };
