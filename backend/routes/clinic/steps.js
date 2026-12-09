'use strict';

const { randomUUID } = require('node:crypto');
const { withAuditedMutation } = require('../../audit');
const { cleanText, isOptionalDate } = require('../../validation');
const { failsWith } = require('../failure');

const STEP_STATUSES = ['pending', 'in_progress', 'completed'];

function registerStepRoutes(router, { pool, csrf, requireClinician, requireUuids, requirePatientAccess }) {
  router.post('/patients/:patientId/steps', csrf.protectMutation,
    failsWith('Falha ao registrar uma etapa do tratamento.', 'Não foi possível registrar a etapa agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const title = cleanText(req.body?.title, 160);
      const summary = cleanText(req.body?.summary, 1200);
      const status = req.body?.status;
      const targetDate = req.body?.targetDate || null;
      if (!title || !summary || !STEP_STATUSES.includes(status) || !isOptionalDate(targetDate)) {
        return res.status(400).json({ error: 'Confira os dados da etapa informada.' });
      }

      const patient = await pool.query('SELECT id FROM patients WHERE id = $1', [req.params.patientId]);
      if (!patient.rowCount) return res.status(404).json({ error: 'Paciente não encontrado.' });
      const position = Number.isInteger(req.body?.position) ? Math.max(0, Math.min(req.body.position, 1000)) : 0;
      const stepId = randomUUID();
      await withAuditedMutation(
        pool,
        client => client.query(
          `INSERT INTO patient_treatment_steps
             (id, patient_id, title, patient_summary, status, position, target_date, completed_at,
              created_by_clinic_account_id)
           VALUES ($1, $2, $3, $4, $5::text, $6, $7, CASE WHEN $5::text = 'completed' THEN CURRENT_DATE END, $8)`,
          [stepId, req.params.patientId, title, summary, status, position, targetDate, clinician.id]
        ),
        () => ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.treatment_step_created',
          resourceType: 'treatment_step',
          resourceId: stepId
        })
      );
      res.status(201).json({ saved: true });
    });

  router.patch('/patients/:patientId/steps/:stepId', csrf.protectMutation,
    failsWith('Falha ao atualizar o andamento de uma etapa.', 'Não foi possível atualizar a etapa agora.'),
    requireClinician, requireUuids('Etapa não encontrada.', 'patientId', 'stepId'),
    requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const status = req.body?.status;
      if (!STEP_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Status de etapa inválido.' });
      }
      // Título, descrição e data são opcionais: só mudam quando vêm no pedido; data vazia apaga a data.
      const body = req.body || {};
      const title = 'title' in body ? cleanText(body.title, 160) : null;
      const summary = 'summary' in body ? cleanText(body.summary, 1200) : null;
      const changesDate = 'targetDate' in body;
      const targetDate = body.targetDate || null;
      if (('title' in body && !title) || ('summary' in body && !summary) || !isOptionalDate(targetDate)) {
        return res.status(400).json({ error: 'Confira os dados da etapa informada.' });
      }
      const changedFields = ['status', ...['title', 'summary', 'targetDate'].filter(field => field in body)];

      const result = await withAuditedMutation(
        pool,
        client => client.query(
          `UPDATE patient_treatment_steps
           SET status = $3::text,
               completed_at = CASE WHEN $3::text = 'completed' THEN COALESCE(completed_at, CURRENT_DATE) ELSE NULL END,
               title = COALESCE($4, title),
               patient_summary = COALESCE($5, patient_summary),
               target_date = CASE WHEN $6::boolean THEN $7::date ELSE target_date END,
               updated_at = NOW()
           WHERE id = $1 AND patient_id = $2
           RETURNING id`,
          [req.params.stepId, req.params.patientId, status, title, summary, changesDate, targetDate]
        ),
        queryResult => queryResult.rowCount ? ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.treatment_step_updated',
          resourceType: 'treatment_step',
          resourceId: req.params.stepId,
          metadata: { changedFields }
        }) : null
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Etapa não encontrada.' });
      res.json({ saved: true });
    });
}

module.exports = { registerStepRoutes };
