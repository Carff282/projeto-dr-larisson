'use strict';

const { randomBytes, randomUUID } = require('node:crypto');
const { calculateRawScore, QUESTIONNAIRE_BY_KEY } = require('../../questionnaires');
const { hashPassword } = require('../../auth/password');
const { isValidEmail, normalizeEmail } = require('../../auth/service');
const { withAuditedMutation, writeAudit } = require('../../audit');
const { cleanText, isOptionalDate } = require('../../validation');
const { failsWith } = require('../failure');

function temporaryPassword() {
  return randomBytes(24).toString('base64url');
}

function invalidatedPasswordHash() {
  return `scrypt$32768$8$1$${randomBytes(16).toString('hex')}$${randomBytes(64).toString('hex')}`;
}

function registerPatientRoutes(router, { pool, csrf, requireClinician, requirePatientAccess }) {
  router.post('/patients', csrf.protectMutation,
    failsWith('Falha ao criar uma conta de paciente.', 'Não foi possível criar o acesso agora.'),
    requireClinician,
    async (req, res) => {
      const { clinician } = req;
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
    });

  router.post('/patients/:patientId/password-reset', csrf.protectMutation,
    failsWith('Falha ao redefinir a senha de uma conta de paciente.', 'Não foi possível redefinir a senha agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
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
    });

  router.post('/patients/:patientId/access-deactivation', csrf.protectMutation,
    failsWith('Falha ao desativar o acesso de uma conta de paciente.', 'Não foi possível desativar o acesso agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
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
    });

  router.post('/patients/:patientId/access-reactivation', csrf.protectMutation,
    failsWith('Falha ao reativar o acesso de uma conta de paciente.', 'Não foi possível reativar o acesso agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const email = normalizeEmail(req.body?.email);
      if (!isValidEmail(email)) return res.status(400).json({ error: 'Informe um e-mail de acesso válido.' });

      const firstAccessPassword = temporaryPassword();
      const passwordHash = await hashPassword(firstAccessPassword);
      let result;
      try {
        result = await withAuditedMutation(
          pool,
          client => client.query(
            `UPDATE patient_accounts
             SET email = $2,
                 password_hash = $3,
                 disabled_at = NULL,
                 disabled_by_clinic_account_id = NULL,
                 must_change_password = TRUE,
                 temporary_password_expires_at = NOW() + INTERVAL '24 hours'
             WHERE patient_id = $1 AND disabled_at IS NOT NULL
             RETURNING id`,
            [req.params.patientId, email, passwordHash]
          ),
          queryResult => queryResult.rowCount ? ({
            actorType: 'clinic',
            actorId: clinician.id,
            patientId: req.params.patientId,
            action: 'clinic.patient_access_reactivated',
            resourceType: 'patient_account',
            resourceId: queryResult.rows[0].id
          }) : null
        );
      } catch (error) {
        if (error.code === '23505') return res.status(409).json({ error: 'Já existe uma conta para este e-mail.' });
        throw error;
      }
      if (!result.rowCount) return res.status(409).json({ error: 'O acesso deste paciente já está ativo.' });
      res.json({ temporaryPassword: firstAccessPassword });
    });

  router.get('/patients',
    failsWith('Falha ao carregar a lista clínica de pacientes.', 'Não foi possível carregar a lista agora.'),
    requireClinician,
    async (req, res) => {
      const { clinician } = req;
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
    });

  router.get('/patients/:patientId',
    failsWith('Falha ao carregar o prontuário de acompanhamento.', 'Não foi possível carregar o prontuário agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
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
        questionnaires: assignments.rows.map(assignment => ({
          ...assignment,
          rawScore: assignment.status === 'completed'
            ? calculateRawScore(assignment.key, assignment.answers, assignment.questions, assignment.version)
            : null,
          clinicalReviewHistory: assignment.clinical_review_history || [],
          clinicalReview: assignment.clinical_review_history?.[0] || null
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
    });

  router.patch('/patients/:patientId', csrf.protectMutation,
    failsWith('Falha ao atualizar dados cadastrais do paciente.', 'Não foi possível atualizar o cadastro agora.'),
    requireClinician, requirePatientAccess('patientId'),
    async (req, res) => {
      const { clinician } = req;
      const displayName = cleanText(req.body?.displayName, 120);
      const phone = req.body?.phone === '' ? null : cleanText(req.body?.phone, 30);
      const contactEmail = req.body?.contactEmail === '' ? null : cleanText(req.body?.contactEmail, 254);
      const birthDate = req.body?.birthDate || null;
      const emailIsValid = contactEmail === null || isValidEmail(contactEmail);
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
    });
}

module.exports = { registerPatientRoutes };
