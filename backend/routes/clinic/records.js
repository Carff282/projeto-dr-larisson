'use strict';

const { randomUUID } = require('node:crypto');
const { withAuditedMutation } = require('../../audit');
const { cleanText, isOptionalDate } = require('../../validation');
const { failsWith } = require('../failure');

function registerRecordRoutes(router, { pool, csrf, requireClinician, requirePatientAccess }) {
  router.post('/patients/:patientId/records', csrf.protectMutation,
    failsWith('Falha ao registrar um atendimento.', 'Não foi possível registrar o atendimento agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const attendedOn = req.body?.attendedOn;
      const title = cleanText(req.body?.title, 160);
      const summary = cleanText(req.body?.summary, 1200);
      const notes = req.body?.professionalNotes === '' ? null : cleanText(req.body?.professionalNotes, 4000);
      if (!isOptionalDate(attendedOn) || !attendedOn || !title || !summary ||
          (req.body?.professionalNotes && !notes)) {
        return res.status(400).json({ error: 'Confira os dados do atendimento informado.' });
      }

      const patient = await pool.query('SELECT id FROM patients WHERE id = $1', [req.params.patientId]);
      if (!patient.rowCount) return res.status(404).json({ error: 'Paciente não encontrado.' });
      const recordId = randomUUID();
      await withAuditedMutation(
        pool,
        client => client.query(
          `INSERT INTO patient_treatment_records
             (id, patient_id, attended_on, title, patient_summary, professional_notes, created_by_clinic_account_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [recordId, req.params.patientId, attendedOn, title, summary, notes, clinician.id]
        ),
        () => ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.treatment_record_created',
          resourceType: 'treatment_record',
          resourceId: recordId
        })
      );
      res.status(201).json({ saved: true });
    });
}

module.exports = { registerRecordRoutes };
