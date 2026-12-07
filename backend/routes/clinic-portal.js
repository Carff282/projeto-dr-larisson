'use strict';

const { randomBytes, randomUUID } = require('node:crypto');
const express = require('express');
const { parseCookies } = require('../auth/session');
const { createCsrfMiddleware } = require('../auth/csrf');
const { createClinicAuthService } = require('../auth/clinic-service');
const { calculateRawScore, QUESTIONNAIRE_BY_KEY } = require('../questionnaires');
const { hashPassword } = require('../auth/password');
const { isValidEmail, normalizeEmail } = require('../auth/service');
const { withAuditedMutation, writeAudit } = require('../audit');
const { UUID_PATTERN } = require('../validation');

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && text.length <= maxLength ? text : null;
}

function isOptionalDate(value) {
  if (value === null || value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function temporaryPassword() {
  return randomBytes(24).toString('base64url');
}

function invalidatedPasswordHash() {
  return `scrypt$32768$8$1$${randomBytes(16).toString('hex')}$${randomBytes(64).toString('hex')}`;
}

function createClinicPortalRouter({ config, pool, dummyPasswordHash }) {
  const router = express.Router();
  const sessionCookieName = config.secureCookies ? '__Host-clinic_session' : 'clinic_session';
  const csrf = createCsrfMiddleware({
    cookieName: config.secureCookies ? '__Host-clinic_csrf' : 'clinic_csrf',
    secureCookies: config.secureCookies,
    appOrigin: config.appOrigin
  });
  const authService = createClinicAuthService({ pool, dummyPasswordHash });

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  async function getClinician(req, res) {
    const clinician = await authService.getClinician(parseCookies(req.headers.cookie).get(sessionCookieName));
    if (!clinician) {
      res.status(401).json({ error: 'Sessão clínica inválida ou expirada.' });
      return null;
    }
    return clinician;
  }

  function requireDentist(clinician, res) {
    if (clinician.professional_role === 'dentist') return true;
    res.status(403).json({ error: 'Somente o médico responsável pode criar acessos, redefinir senhas e registrar decisões clínicas.' });
    return false;
  }

  async function requirePatientAccess(clinician, patientId, res) {
    const result = await pool.query(
      `SELECT 1 FROM clinic_patient_access
       WHERE clinic_account_id = $1 AND patient_id = $2 AND revoked_at IS NULL
       LIMIT 1`,
      [clinician.id, patientId]
    );
    if (result.rowCount) return true;
    res.status(404).json({ error: 'Paciente não encontrado.' });
    return false;
  }

  router.post('/patients', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;

      const displayName = cleanText(req.body?.displayName, 120);
      const email = normalizeEmail(req.body?.email);
      const phone = req.body?.phone ? cleanText(req.body.phone, 30) : null;
      const birthDate = req.body?.birthDate || null;
      if (!displayName || !isValidEmail(email) ||
          (req.body?.phone && !phone) || !isOptionalDate(birthDate)) {
        return res.status(400).json({ error: 'Confira o nome, o e-mail e os dados opcionais informados.' });
      }

      const id = randomUUID();
      const accountId = randomUUID();
      const firstAccessPassword = temporaryPassword();
      const passwordHash = await hashPassword(firstAccessPassword);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO patients (id, display_name, birth_date, phone, contact_email)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, displayName, birthDate || null, phone, email]
        );
        await client.query(
          `INSERT INTO patient_accounts
             (id, patient_id, email, password_hash, must_change_password, access_released_at,
                access_released_by_clinic_account_id, temporary_password_expires_at)
             VALUES ($1, $2, $3, $4, TRUE, NOW(), $5, NOW() + INTERVAL '24 hours')`,
          [accountId, id, email, passwordHash, clinician.id]
        );
        await client.query(
          `INSERT INTO clinic_patient_access
             (id, clinic_account_id, patient_id, granted_by_clinic_account_id)
           VALUES ($1, $2, $3, $2)`,
          [randomUUID(), clinician.id, id]
        );
        await writeAudit(client, {
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: id,
          action: 'clinic.patient_created_and_access_released',
          resourceType: 'patient_account',
          resourceId: accountId
        });
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') {
          return res.status(409).json({ error: 'Já existe uma conta para este e-mail.' });
        }
        throw error;
      } finally {
        client.release();
      }
      res.status(201).json({ patient: { id, displayName, email }, temporaryPassword: firstAccessPassword });
    } catch {
      console.error('Falha ao criar uma conta de paciente.');
      res.status(500).json({ error: 'Não foi possível criar o acesso agora.' });
    }
  });

  router.post('/patients/:patientId/password-reset', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;
      if (!UUID_PATTERN.test(req.params.patientId)) return res.status(404).json({ error: 'Paciente não encontrado.' });
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

      const firstAccessPassword = temporaryPassword();
      const passwordHash = await hashPassword(firstAccessPassword);
      const client = await pool.connect();
      let accountId;
      try {
        await client.query('BEGIN');
        const account = await client.query(
          `UPDATE patient_accounts
           SET password_hash = $2, must_change_password = TRUE,
               temporary_password_expires_at = NOW() + INTERVAL '24 hours'
           WHERE patient_id = $1 AND disabled_at IS NULL AND access_released_at IS NOT NULL
           RETURNING id`,
          [req.params.patientId, passwordHash]
        );
        if (!account.rowCount) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Paciente não encontrado.' });
        }
        accountId = account.rows[0].id;
        await client.query('DELETE FROM patient_sessions WHERE patient_id = $1', [req.params.patientId]);
        await writeAudit(client, {
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.patient_password_reset',
          resourceType: 'patient_account',
          resourceId: accountId
        });
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }

      res.json({ temporaryPassword: firstAccessPassword });
    } catch {
      console.error('Falha ao redefinir a senha de uma conta de paciente.');
      res.status(500).json({ error: 'Não foi possível redefinir a senha agora.' });
    }
  });

  router.post('/patients/:patientId/access-deactivation', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;
      if (!UUID_PATTERN.test(req.params.patientId)) return res.status(404).json({ error: 'Paciente não encontrado.' });
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

      const result = await withAuditedMutation(
        pool,
        async client => {
          const account = await client.query(
            `UPDATE patient_accounts
             SET email = NULL,
                 password_hash = $2,
                 disabled_at = NOW(),
                 disabled_by_clinic_account_id = $3,
                 must_change_password = FALSE,
                 temporary_password_expires_at = NULL
             WHERE patient_id = $1 AND disabled_at IS NULL
             RETURNING id, disabled_at`,
            [req.params.patientId, invalidatedPasswordHash(), clinician.id]
          );
          if (!account.rowCount) return account;
          await client.query('DELETE FROM patient_sessions WHERE patient_id = $1', [req.params.patientId]);
          return account;
        },
        queryResult => queryResult.rowCount ? ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.patient_access_deactivated',
          resourceType: 'patient_account',
          resourceId: queryResult.rows[0].id
        }) : null
      );
      if (!result.rowCount) return res.status(409).json({ error: 'O acesso já está desativado.' });
      res.json({ deactivated: true, disabledAt: result.rows[0].disabled_at });
    } catch {
      console.error('Falha ao desativar o acesso de uma conta de paciente.');
      res.status(500).json({ error: 'Não foi possível desativar o acesso agora.' });
    }
  });

  router.get('/patients', async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      const result = await pool.query(
        `SELECT p.id, p.display_name, pa.email, pa.disabled_at, p.is_demo
         FROM patients p
         JOIN patient_accounts pa ON pa.patient_id = p.id
         JOIN clinic_patient_access cpa ON cpa.patient_id = p.id
         WHERE cpa.clinic_account_id = $1
           AND cpa.revoked_at IS NULL
         ORDER BY p.display_name`,
        [clinician.id]
      );
      await writeAudit(pool, {
        actorType: 'clinic',
        actorId: clinician.id,
        action: 'clinic.patient_list_access',
        resourceType: 'patient_list',
        metadata: { patientCount: result.rows.length }
      });
      res.json({ patients: result.rows });
    } catch {
      console.error('Falha ao carregar a lista clínica de pacientes.');
      res.status(500).json({ error: 'Não foi possível carregar a lista agora.' });
    }
  });

  router.get('/updates', async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;

      const result = await pool.query(
        `SELECT p.id AS patient_id, p.display_name AS patient_name, p.is_demo,
                qa.id AS assignment_id, qa.title, qa.completed_at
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
      await writeAudit(pool, {
        actorType: 'clinic',
        actorId: clinician.id,
        action: 'clinic.pending_questionnaire_updates_access',
        resourceType: 'patient_updates',
        metadata: { updateCount: result.rows.length }
      });
      res.json({ updates: result.rows });
    } catch {
      console.error('Falha ao carregar as atualizações clínicas pendentes.');
      res.status(500).json({ error: 'Não foi possível carregar as atualizações agora.' });
    }
  });

  router.get('/patients/:patientId', async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!UUID_PATTERN.test(req.params.patientId)) return res.status(404).json({ error: 'Paciente não encontrado.' });
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

      const [profile, steps, records, assignments, correctionRequests, clinicalReviews] = await Promise.all([
        pool.query(
          `SELECT p.id, p.display_name, p.birth_date, p.phone, p.contact_email, p.is_demo,
                  pa.email AS login_email, pa.disabled_at AS access_disabled_at,
                  pa.disabled_by_clinic_account_id
           FROM patients p
           JOIN patient_accounts pa ON pa.patient_id = p.id
           WHERE p.id = $1`,
          [req.params.patientId]
        ),
        pool.query(
          `SELECT id, title, patient_summary AS summary, status, position, target_date, completed_at
           FROM patient_treatment_steps
           WHERE patient_id = $1
           ORDER BY position, created_at`,
          [req.params.patientId]
        ),
        pool.query(
          `SELECT id, attended_on, title, patient_summary AS summary, professional_notes
           FROM patient_treatment_records
           WHERE patient_id = $1
           ORDER BY attended_on DESC, created_at DESC`,
          [req.params.patientId]
        ),
        pool.query(
          `SELECT qa.id, qa.questionnaire_key AS key, qa.version, qa.title, qa.questions, qa.status, qa.answers,
                  qa.released_at, qa.completed_at, qa.reviewed_at, review_history.clinical_review_history
           FROM patient_questionnaire_assignments qa
           LEFT JOIN LATERAL (
             SELECT json_agg(
               json_build_object(
                 'rawScore', clinical_review.raw_score,
                 'confirmedRawScore', clinical_review.confirmed_raw_score,
                 'clinicalResult', clinical_review.clinical_result,
                 'clinicalClassification', clinical_review.clinical_classification,
                 'reviewedAt', clinical_review.reviewed_at,
                 'reviewerName', reviewer.display_name
               )
               ORDER BY clinical_review.reviewed_at DESC, clinical_review.id DESC
             ) AS clinical_review_history
             FROM patient_questionnaire_clinical_reviews clinical_review
             JOIN clinic_accounts reviewer
               ON reviewer.id = clinical_review.reviewer_clinic_account_id
             WHERE clinical_review.assignment_id = qa.id
           ) review_history ON TRUE
           WHERE qa.patient_id = $1
           ORDER BY qa.released_at DESC`,
          [req.params.patientId]
        ),
        pool.query(
          `SELECT id, requested_field, message, status, created_at, reviewed_at
           FROM patient_profile_correction_requests
           WHERE patient_id = $1
           ORDER BY created_at DESC`,
          [req.params.patientId]
        ),
        pool.query(
          `SELECT questionnaire_key AS key, version, status, review_notes,
                  approved_scoring_rules, reviewer_registration, reviewed_at
           FROM questionnaire_clinical_reviews
           ORDER BY questionnaire_key, version`
        )
      ]);
      const reviewsByVersion = new Map(
        clinicalReviews.rows.map(review => [`${review.key}:${review.version}`, review])
      );

      if (!profile.rows[0]) return res.status(404).json({ error: 'Paciente não encontrado.' });
      await writeAudit(pool, {
        actorType: 'clinic',
        actorId: clinician.id,
        patientId: req.params.patientId,
        action: 'clinic.patient_record_access',
        resourceType: 'patient_record',
        resourceId: req.params.patientId
      });
      res.json({
        patient: profile.rows[0],
        steps: steps.rows,
        records: records.rows,
        canReviewQuestionnaires: clinician.professional_role === 'dentist',
        questionnaires: clinician.professional_role === 'dentist'
          ? assignments.rows.map(assignment => ({
              ...assignment,
              rawScore: assignment.status === 'completed'
                ? calculateRawScore(assignment.key, assignment.answers, assignment.questions, assignment.version)
                : null,
              clinicalReviewHistory: assignment.clinical_review_history || [],
              clinicalReview: assignment.clinical_review_history?.[0] || null
            }))
          : assignments.rows.map(({ id, title, status, released_at, completed_at, reviewed_at }) => ({
              id,
              title,
              status,
              released_at,
              completed_at,
              reviewed_at
            })),
        correctionRequests: correctionRequests.rows,
        availableQuestionnaires: Array.from(
          QUESTIONNAIRE_BY_KEY.values(),
          ({ key, title, version, clinicalValidation: questionnaireReview }) => {
          const clinicalValidation = reviewsByVersion.get(`${key}:${version}`);
          return {
            key,
            title,
            version,
            clinicalValidation: clinicalValidation
              ? {
                  status: clinicalValidation.status,
                  rawScoreEnabled: questionnaireReview.rawScoreEnabled,
                  automaticClassificationEnabled: false,
                  notes: clinicalValidation.review_notes,
                  reviewerRegistration: clinicalValidation.reviewer_registration,
                  reviewedAt: clinicalValidation.reviewed_at
                }
              : {
                  status: 'pending',
                  rawScoreEnabled: questionnaireReview.rawScoreEnabled,
                  automaticClassificationEnabled: false,
                  notes: questionnaireReview.notes
                }
          };
          }
        )
      });
    } catch {
      console.error('Falha ao carregar o prontuário de acompanhamento.');
      res.status(500).json({ error: 'Não foi possível carregar o prontuário agora.' });
    }
  });

  router.patch('/patients/:patientId', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;
      if (!UUID_PATTERN.test(req.params.patientId)) return res.status(404).json({ error: 'Paciente não encontrado.' });
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

      const displayName = cleanText(req.body?.displayName, 120);
      const phone = req.body?.phone === '' ? null : cleanText(req.body?.phone, 30);
      const contactEmail = req.body?.contactEmail === '' ? null : cleanText(req.body?.contactEmail, 254);
      const birthDate = req.body?.birthDate || null;
      const emailIsValid = contactEmail === null ||
        (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) && contactEmail.length <= 254);
      if (!displayName || (req.body?.phone && !phone) || (req.body?.contactEmail && !contactEmail) ||
          !emailIsValid || !isOptionalDate(birthDate)) {
        return res.status(400).json({ error: 'Confira os dados cadastrais informados.' });
      }

      const result = await withAuditedMutation(
        pool,
        client => client.query(
          `UPDATE patients
           SET display_name = $2, birth_date = $3, phone = $4, contact_email = $5
           WHERE id = $1
           RETURNING id`,
          [req.params.patientId, displayName, birthDate || null, phone, contactEmail]
        ),
        queryResult => queryResult.rowCount ? ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.patient_profile_updated',
          resourceType: 'patient_profile',
          resourceId: req.params.patientId
        }) : null
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Paciente não encontrado.' });
      res.json({ saved: true });
    } catch {
      console.error('Falha ao atualizar dados cadastrais do paciente.');
      res.status(500).json({ error: 'Não foi possível atualizar o cadastro agora.' });
    }
  });

  router.post('/patients/:patientId/steps', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;
      if (!UUID_PATTERN.test(req.params.patientId)) return res.status(404).json({ error: 'Paciente não encontrado.' });
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

      const title = cleanText(req.body?.title, 160);
      const summary = cleanText(req.body?.summary, 1200);
      const status = req.body?.status;
      const targetDate = req.body?.targetDate || null;
      if (!title || !summary || !['pending', 'in_progress', 'completed'].includes(status) ||
          !isOptionalDate(targetDate)) {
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
           VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $5 = 'completed' THEN CURRENT_DATE END, $8)`,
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
    } catch {
      console.error('Falha ao registrar uma etapa do tratamento.');
      res.status(500).json({ error: 'Não foi possível registrar a etapa agora.' });
    }
  });

  router.patch('/patients/:patientId/steps/:stepId', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;
      if (!UUID_PATTERN.test(req.params.patientId) || !UUID_PATTERN.test(req.params.stepId)) {
        return res.status(404).json({ error: 'Etapa não encontrada.' });
      }
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;
      const status = req.body?.status;
      if (!['pending', 'in_progress', 'completed'].includes(status)) {
        return res.status(400).json({ error: 'Status de etapa inválido.' });
      }

      const result = await withAuditedMutation(
        pool,
        client => client.query(
          `UPDATE patient_treatment_steps
           SET status = $3,
               completed_at = CASE WHEN $3 = 'completed' THEN COALESCE(completed_at, CURRENT_DATE) ELSE NULL END,
               updated_at = NOW()
           WHERE id = $1 AND patient_id = $2
           RETURNING id`,
          [req.params.stepId, req.params.patientId, status]
        ),
        queryResult => queryResult.rowCount ? ({
          actorType: 'clinic',
          actorId: clinician.id,
          patientId: req.params.patientId,
          action: 'clinic.treatment_step_updated',
          resourceType: 'treatment_step',
          resourceId: req.params.stepId
        }) : null
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Etapa não encontrada.' });
      res.json({ saved: true });
    } catch {
      console.error('Falha ao atualizar o andamento de uma etapa.');
      res.status(500).json({ error: 'Não foi possível atualizar a etapa agora.' });
    }
  });

  router.post('/patients/:patientId/records', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!UUID_PATTERN.test(req.params.patientId)) return res.status(404).json({ error: 'Paciente não encontrado.' });
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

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
    } catch {
      console.error('Falha ao registrar um atendimento.');
      res.status(500).json({ error: 'Não foi possível registrar o atendimento agora.' });
    }
  });

  router.post('/patients/:patientId/questionnaires', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!UUID_PATTERN.test(req.params.patientId)) return res.status(404).json({ error: 'Paciente não encontrado.' });
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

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
    } catch {
      console.error('Falha ao disponibilizar um questionário.');
      res.status(500).json({ error: 'Não foi possível disponibilizar o questionário agora.' });
    }
  });

  router.post('/patients/:patientId/questionnaires/:assignmentId/review', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;
      if (!UUID_PATTERN.test(req.params.patientId) || !UUID_PATTERN.test(req.params.assignmentId)) {
        return res.status(404).json({ error: 'Resposta não encontrada.' });
      }
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;

      const clinicalResult = cleanText(req.body?.clinicalResult, 1000);
      const clinicalClassification = cleanText(req.body?.clinicalClassification, 240);
      if (!clinicalResult || !clinicalClassification) {
        return res.status(400).json({ error: 'Informe o resultado confirmado e a classificação clínica do médico.' });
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
            : 'Confirme exatamente a pré-soma calculada antes de registrar a decisão médica.'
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
    } catch {
      console.error('Falha ao registrar a revisão de um questionário.');
      res.status(500).json({ error: 'Não foi possível registrar a revisão agora.' });
    }
  });

  router.post('/patients/:patientId/corrections/:requestId/review', csrf.protectMutation, async (req, res) => {
    try {
      const clinician = await getClinician(req, res);
      if (!clinician) return;
      if (!requireDentist(clinician, res)) return;
      if (!UUID_PATTERN.test(req.params.patientId) || !UUID_PATTERN.test(req.params.requestId)) {
        return res.status(404).json({ error: 'Solicitação não encontrada.' });
      }
      if (!await requirePatientAccess(clinician, req.params.patientId, res)) return;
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
    } catch {
      console.error('Falha ao registrar a revisão de uma solicitação cadastral.');
      res.status(500).json({ error: 'Não foi possível registrar a revisão agora.' });
    }
  });

  return router;
}

module.exports = { createClinicPortalRouter };
