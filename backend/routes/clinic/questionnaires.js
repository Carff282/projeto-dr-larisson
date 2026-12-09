'use strict';

const { randomUUID } = require('node:crypto');
const { calculateRawScore, QUESTIONNAIRE_BY_KEY } = require('../../questionnaires');
const { withAuditedMutation, writeAudit } = require('../../audit');
const { cleanText } = require('../../validation');
const { failsWith } = require('../failure');

function registerQuestionnaireRoutes(router, {
  pool, csrf, requireClinician, requireUuids, requirePatientAccess
}) {
  router.get('/updates',
    failsWith('Falha ao carregar as atualizações clínicas pendentes.', 'Não foi possível carregar as atualizações agora.'),
    requireClinician,
    async (req, res) => {
      const { clinician } = req;
      const result = await pool.query(
        `SELECT p.id AS patient_id, p.display_name AS patient_name, p.is_demo,
                qa.id AS assignment_id, qa.title, qa.completed_at,
                COUNT(*) OVER () AS total_pending
         FROM patient_questionnaire_assignments qa
         JOIN patients p ON p.id = qa.patient_id
         JOIN clinic_patient_access cpa ON cpa.patient_id = p.id
         WHERE qa.status = 'completed'
           AND qa.reviewed_at IS NULL
           AND cpa.clinic_account_id = $1
           AND cpa.revoked_at IS NULL
         ORDER BY qa.completed_at DESC
         LIMIT 50`,
        [clinician.id]
      );
      // A lista vem cortada em 50; o total deixa o painel avisar que há mais.
      const total = Number(result.rows[0]?.total_pending || 0);
      const updates = result.rows.map(({ total_pending: _total, ...update }) => update);
      await writeAudit(pool, {
        actorType: 'clinic',
        actorId: clinician.id,
        action: 'clinic.pending_questionnaire_updates_access',
        resourceType: 'patient_updates',
        metadata: { updateCount: updates.length, totalPending: total }
      });
      res.json({ updates, total });
    });

  router.post('/patients/:patientId/questionnaires', csrf.protectMutation,
    failsWith('Falha ao disponibilizar um questionário.', 'Não foi possível disponibilizar o questionário agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const questionnaire = QUESTIONNAIRE_BY_KEY.get(req.body?.key);
      if (!questionnaire) return res.status(400).json({ error: 'Selecione um questionário válido.' });
      const patient = await pool.query('SELECT id FROM patients WHERE id = $1', [req.params.patientId]);
      if (!patient.rowCount) return res.status(404).json({ error: 'Paciente não encontrado.' });

      const id = randomUUID();
      await withAuditedMutation(
        pool,
        client => client.query(
          `INSERT INTO patient_questionnaire_assignments
             (id, patient_id, questionnaire_key, title, version, instructions, questions, status,
              released_by_clinic_account_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'available', $8)`,
          [
            id,
            req.params.patientId,
            questionnaire.key,
            questionnaire.title,
            questionnaire.version,
            questionnaire.instructions,
            JSON.stringify(questionnaire.questions),
            clinician.id
          ]
        ),
        () => ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.questionnaire_released',
          resourceType: 'questionnaire_assignment',
          resourceId: id,
          metadata: { questionnaireKey: questionnaire.key, version: questionnaire.version }
        })
      );
      res.status(201).json({ id, title: questionnaire.title, status: 'available' });
    });

  // Só um questionário ainda não respondido pode ser cancelado; respostas nunca são apagadas.
  router.delete('/patients/:patientId/questionnaires/:assignmentId', csrf.protectMutation,
    failsWith('Falha ao cancelar um questionário liberado.', 'Não foi possível cancelar o questionário agora.'),
    requireClinician, requireUuids('Questionário não encontrado.', 'patientId', 'assignmentId'),
    requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const result = await withAuditedMutation(
        pool,
        client => client.query(
          `DELETE FROM patient_questionnaire_assignments
           WHERE id = $1 AND patient_id = $2 AND status = 'available' AND answers IS NULL
           RETURNING questionnaire_key, version`,
          [req.params.assignmentId, req.params.patientId]
        ),
        queryResult => queryResult.rowCount ? ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.questionnaire_release_cancelled',
          resourceType: 'questionnaire_assignment',
          resourceId: req.params.assignmentId,
          metadata: { questionnaireKey: queryResult.rows[0].questionnaire_key, version: queryResult.rows[0].version }
        }) : null
      );
      if (!result.rowCount) {
        return res.status(409).json({ error: 'Este questionário já foi respondido ou não existe mais.' });
      }
      res.json({ cancelled: true });
    });

  router.post('/patients/:patientId/questionnaires/:assignmentId/review', csrf.protectMutation,
    failsWith('Falha ao registrar a revisão de um questionário.', 'Não foi possível registrar a revisão agora.'),
    requireClinician, requireUuids('Resposta não encontrada.', 'patientId', 'assignmentId'),
    requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const clinicalResult = cleanText(req.body?.clinicalResult, 1000);
      const clinicalClassification = cleanText(req.body?.clinicalClassification, 240);
      if (!clinicalResult || !clinicalClassification) {
        return res.status(400).json({ error: 'Informe o resultado confirmado e a classificação clínica.' });
      }

      const assignmentResult = await pool.query(
        `SELECT questionnaire_key, version, questions, answers, status
         FROM patient_questionnaire_assignments
         WHERE id = $1 AND patient_id = $2`,
        [req.params.assignmentId, req.params.patientId]
      );
      const assignment = assignmentResult.rows[0];
      if (!assignment || assignment.status !== 'completed') {
        return res.status(404).json({ error: 'Resposta não encontrada.' });
      }

      const rawScore = calculateRawScore(
        assignment.questionnaire_key,
        assignment.answers,
        assignment.questions,
        assignment.version
      );
      const confirmedRawScore = req.body?.confirmedRawScore;
      const scoreIsConfirmed = rawScore === null
        ? confirmedRawScore === null
        : Number.isSafeInteger(confirmedRawScore) && confirmedRawScore === rawScore;
      if (!scoreIsConfirmed) {
        return res.status(400).json({
          error: rawScore === null
            ? 'Este questionário não possui pré-soma automática; envie a confirmação sem uma soma numérica.'
            : 'Confirme exatamente a pré-soma calculada antes de registrar a decisão clínica.'
        });
      }

      const result = await withAuditedMutation(
        pool,
        async client => {
          const updated = await client.query(
            `UPDATE patient_questionnaire_assignments
             SET reviewed_at = NOW(), reviewed_by_clinic_account_id = $3
             WHERE id = $1 AND patient_id = $2 AND status = 'completed'
             RETURNING id`,
            [req.params.assignmentId, req.params.patientId, clinician.id]
          );
          if (!updated.rowCount) return updated;

          await client.query(
            `INSERT INTO patient_questionnaire_clinical_reviews
               (id, assignment_id, reviewer_clinic_account_id, raw_score, confirmed_raw_score,
                clinical_result, clinical_classification)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              randomUUID(),
              req.params.assignmentId,
              clinician.id,
              rawScore,
              rawScore,
              clinicalResult,
              clinicalClassification
            ]
          );
          return updated;
        },
        queryResult => queryResult.rowCount ? ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.questionnaire_clinical_decision_recorded',
          resourceType: 'questionnaire_assignment',
          resourceId: req.params.assignmentId,
          metadata: { rawScoreConfirmed: rawScore !== null }
        }) : null
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Resposta não encontrada.' });
      res.json({ reviewed: true, rawScoreConfirmed: rawScore !== null });
    });
}

module.exports = { registerQuestionnaireRoutes };
