'use strict';

const { randomUUID } = require('node:crypto');
const express = require('express');
const { parseCookies } = require('../auth/session');
const { createCsrfMiddleware } = require('../auth/csrf');
const { createAuthService } = require('../auth/service');
const { validateAnswers } = require('../questionnaires');
const { withAuditedMutation, writeAudit } = require('../audit');
const { UUID_PATTERN } = require('../validation');

function createPatientPortalRouter({ config, pool, dummyPasswordHash }) {
  const router = express.Router();
  const sessionCookieName = config.secureCookies ? '__Host-paciente_session' : 'paciente_session';
  const csrf = createCsrfMiddleware({
    cookieName: config.secureCookies ? '__Host-paciente_csrf' : 'paciente_csrf',
    secureCookies: config.secureCookies,
    appOrigin: config.appOrigin
  });
  const authService = createAuthService({ pool, dummyPasswordHash });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  async function getPatient(req, res) {
    const patient = await authService.getPatient(parseCookies(req.headers.cookie).get(sessionCookieName));
    if (!patient) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return null;
    }
    if (patient.must_change_password) {
      res.status(428).json({ error: 'Defina uma nova senha antes de acessar o acompanhamento.' });
      return null;
    }
    return patient;
  }

  router.get('/dashboard', async (req, res) => {
    try {
      const session = await getPatient(req, res);
      if (!session) return;

      const [profile, steps, records, assignments, correctionRequests] = await Promise.all([
        pool.query(
          `SELECT display_name, birth_date, phone, contact_email
           FROM patients
           WHERE id = $1`,
          [session.id]
        ),
        pool.query(
          `SELECT id, title, patient_summary AS summary, status, position, target_date, completed_at
           FROM patient_treatment_steps
           WHERE patient_id = $1
           ORDER BY position, created_at`,
          [session.id]
        ),
        pool.query(
          `SELECT id, attended_on, title, patient_summary AS summary
           FROM patient_treatment_records
           WHERE patient_id = $1
           ORDER BY attended_on DESC, created_at DESC`,
          [session.id]
        ),
        pool.query(
          `SELECT id, questionnaire_key AS key, title, status, released_at, completed_at
           FROM patient_questionnaire_assignments
           WHERE patient_id = $1
           ORDER BY released_at DESC`,
          [session.id]
        ),
        pool.query(
          `SELECT id, requested_field, message, status, created_at, reviewed_at
           FROM patient_profile_correction_requests
           WHERE patient_id = $1
           ORDER BY created_at DESC`,
          [session.id]
        )
      ]);

      if (!profile.rows[0]) return res.status(404).json({ error: 'Perfil não encontrado.' });
      await writeAudit(pool, {
        actorType: 'patient',
        actorId: session.id,
        patientId: session.id,
        action: 'patient.dashboard_access',
        resourceType: 'patient_dashboard'
      });
      res.json({
        patient: profile.rows[0],
        steps: steps.rows,
        records: records.rows,
        questionnaires: assignments.rows,
        correctionRequests: correctionRequests.rows
      });
    } catch {
      console.error('Falha ao carregar o painel do paciente.');
      res.status(500).json({ error: 'Não foi possível carregar suas informações agora.' });
    }
  });

  router.post('/profile/corrections', csrf.protectMutation, async (req, res) => {
    try {
      const session = await getPatient(req, res);
      if (!session) return;

      const allowedFields = new Set(['display_name', 'birth_date', 'phone', 'contact_email']);
      const field = req.body?.field;
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!allowedFields.has(field) || !message || message.length > 500) {
        return res.status(400).json({ error: 'Selecione um dado cadastral e descreva a solicitação em até 500 caracteres.' });
      }

      await withAuditedMutation(
        pool,
        client => client.query(
          `INSERT INTO patient_profile_correction_requests
             (id, patient_id, requested_field, message)
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), session.id, field, message]
        ),
        () => ({
          actorType: 'patient',
          actorId: session.id,
          patientId: session.id,
          action: 'patient.profile_correction_requested',
          resourceType: 'profile_correction_request',
          metadata: { requestedField: field }
        })
      );
      res.status(201).json({ submitted: true });
    } catch {
      console.error('Falha ao registrar uma solicitação de correção cadastral.');
      res.status(500).json({ error: 'Não foi possível enviar a solicitação agora.' });
    }
  });

  router.get('/questionnaires/:assignmentId', async (req, res) => {
    try {
      const session = await getPatient(req, res);
      if (!session) return;
      if (!UUID_PATTERN.test(req.params.assignmentId)) return res.status(404).json({ error: 'Questionário não encontrado.' });

      const result = await pool.query(
        `SELECT id, title, instructions, questions, status, answers, released_at, completed_at
         FROM patient_questionnaire_assignments
         WHERE id = $1 AND patient_id = $2`,
        [req.params.assignmentId, session.id]
      );
      const assignment = result.rows[0];
      if (!assignment) return res.status(404).json({ error: 'Questionário não encontrado.' });
      await writeAudit(pool, {
        actorType: 'patient',
        actorId: session.id,
        patientId: session.id,
        action: 'patient.questionnaire_access',
        resourceType: 'questionnaire_assignment',
        resourceId: req.params.assignmentId,
        metadata: { status: assignment.status }
      });
      res.json({ questionnaire: assignment });
    } catch {
      console.error('Falha ao carregar um questionário do paciente.');
      res.status(500).json({ error: 'Não foi possível carregar este questionário agora.' });
    }
  });

  router.post('/questionnaires/:assignmentId/responses', csrf.protectMutation, async (req, res) => {
    try {
      const session = await getPatient(req, res);
      if (!session) return;
      if (!UUID_PATTERN.test(req.params.assignmentId)) return res.status(404).json({ error: 'Questionário não encontrado.' });

      const result = await pool.query(
        `SELECT questions, status
         FROM patient_questionnaire_assignments
         WHERE id = $1 AND patient_id = $2`,
        [req.params.assignmentId, session.id]
      );
      const assignment = result.rows[0];
      if (!assignment) return res.status(404).json({ error: 'Questionário não encontrado.' });
      if (assignment.status !== 'available') {
        return res.status(409).json({ error: 'Este questionário não está disponível para resposta.' });
      }
      if (!validateAnswers(assignment.questions, req.body?.answers)) {
        return res.status(400).json({ error: 'Confira se todas as respostas foram preenchidas corretamente.' });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const saved = await client.query(
          `UPDATE patient_questionnaire_assignments
           SET answers = $3::jsonb, status = 'completed', completed_at = NOW()
           WHERE id = $1 AND patient_id = $2 AND status = 'available' AND answers IS NULL
           RETURNING id`,
          [req.params.assignmentId, session.id, JSON.stringify(req.body.answers)]
        );
        if (!saved.rowCount) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Este questionário já foi enviado ou não está mais disponível.' });
        }
        await writeAudit(client, {
          actorType: 'patient',
          actorId: session.id,
          patientId: session.id,
          action: 'patient.questionnaire_submitted',
          resourceType: 'questionnaire_assignment',
          resourceId: req.params.assignmentId
        });
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }

      res.status(201).json({ status: 'completed' });
    } catch {
      console.error('Falha ao salvar respostas de um questionário.');
      res.status(500).json({ error: 'Não foi possível enviar suas respostas agora.' });
    }
  });

  return router;
}

module.exports = { createPatientPortalRouter };
