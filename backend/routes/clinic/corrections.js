'use strict';

const { withAuditedMutation } = require('../../audit');
const { failsWith } = require('../failure');

function registerCorrectionRoutes(router, {
  pool, csrf, requireClinician, requireDentist, requireUuids, requirePatientAccess
}) {
  router.post('/patients/:patientId/corrections/:requestId/review', csrf.protectMutation,
    failsWith('Falha ao registrar a revisão de uma solicitação cadastral.', 'Não foi possível registrar a revisão agora.'),
    requireClinician, requireDentist, requireUuids('Solicitação não encontrada.', 'patientId', 'requestId'),
    requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const result = await withAuditedMutation(
        pool,
        client => client.query(
          `UPDATE patient_profile_correction_requests
           SET status = 'reviewed', reviewed_at = NOW(), reviewed_by_clinic_account_id = $3
           WHERE id = $1 AND patient_id = $2 AND status = 'pending'
           RETURNING id`,
          [req.params.requestId, req.params.patientId, clinician.id]
        ),
        queryResult => queryResult.rowCount ? ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.profile_correction_reviewed',
          resourceType: 'profile_correction_request',
          resourceId: req.params.requestId
        }) : null
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Solicitação não encontrada.' });
      res.json({ reviewed: true });
    });
}

module.exports = { registerCorrectionRoutes };
