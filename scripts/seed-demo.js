'use strict';

const { randomUUID } = require('node:crypto');
const { loadConfig } = require('../backend/config');
const { createPool } = require('../backend/db');
const { hashPassword } = require('../backend/auth/password');
const { isValidEmail, normalizeEmail } = require('../backend/auth/service');

async function seedDemoAccount() {
  const config = loadConfig();
  if (config.nodeEnv === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('A criação de conta fictícia exige ambiente local e ALLOW_DEMO_SEED=true.');
  }

  const email = normalizeEmail(process.env.DEMO_EMAIL);
  const password = process.env.DEMO_PASSWORD;
  if (!isValidEmail(email)) throw new Error('DEMO_EMAIL deve ser um e-mail de teste válido.');
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
    throw new Error('DEMO_PASSWORD deve ter entre 12 e 1024 caracteres.');
  }

  const pool = createPool(config);
  const patientName = 'Paciente Fictício de Demonstração';
  const passwordHash = await hashPassword(password);

  try {
    const clinicResult = await pool.query(
      `SELECT id FROM clinic_accounts
       WHERE email = $1 AND is_demo = TRUE AND disabled_at IS NULL
       LIMIT 1`,
      ['clinica-demo@example.invalid']
    );
    if (!clinicResult.rows[0]) {
      throw new Error('Crie primeiro o acesso clínico local com npm run db:seed:clinic.');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        `SELECT id FROM patients
         WHERE is_demo = TRUE AND display_name = $1
         LIMIT 1`,
        [patientName]
      );
      const patientId = existing.rows[0]?.id || randomUUID();

      if (!existing.rows[0]) {
        await client.query(
          'INSERT INTO patients (id, display_name, is_demo) VALUES ($1, $2, TRUE)',
          [patientId, patientName]
        );
      }

      await client.query(
        `UPDATE patients
         SET birth_date = '1988-03-15', phone = '(00) 00000-0000',
             contact_email = 'paciente-ficticio@example.invalid'
         WHERE id = $1`,
        [patientId]
      );

      const clinicAccountId = clinicResult.rows[0].id;
      await client.query(
        `INSERT INTO patient_accounts
           (id, patient_id, email, password_hash, access_released_at, access_released_by_clinic_account_id)
         VALUES ($1, $2, $3, $4, NOW(), $5)
         ON CONFLICT (email)
         DO UPDATE SET patient_id = EXCLUDED.patient_id,
                       password_hash = EXCLUDED.password_hash,
                       disabled_at = NULL,
                       must_change_password = FALSE,
                       temporary_password_expires_at = NULL,
                       access_released_at = COALESCE(patient_accounts.access_released_at, NOW()),
                       access_released_by_clinic_account_id = EXCLUDED.access_released_by_clinic_account_id`,
        [randomUUID(), patientId, email, passwordHash, clinicAccountId]
      );

      await client.query(
        `INSERT INTO clinic_patient_access
           (id, clinic_account_id, patient_id, granted_by_clinic_account_id)
         VALUES ($1, $2, $3, $2)
         ON CONFLICT DO NOTHING`,
        [randomUUID(), clinicAccountId, patientId]
      );
      const steps = [
        ['10000000-0000-4000-8000-000000000001', 'Avaliação inicial', 'Etapa de demonstração já concluída.', 'completed', 1, '2026-05-12'],
        ['10000000-0000-4000-8000-000000000002', 'Plano de cuidado', 'Etapa de demonstração em andamento.', 'in_progress', 2, '2026-12-10'],
        ['10000000-0000-4000-8000-000000000003', 'Acompanhamento', 'Próxima etapa de demonstração.', 'pending', 3, null],
        ['10000000-0000-4000-8000-000000000004', 'Reavaliação', 'Etapa futura de demonstração.', 'pending', 4, null]
      ];
      for (const [id, title, summary, status, position, targetDate] of steps) {
        await client.query(
          `INSERT INTO patient_treatment_steps
             (id, patient_id, title, patient_summary, status, position, target_date, completed_at,
              created_by_clinic_account_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (id) DO NOTHING`,
          [
            id, patientId, title, summary, status, position, targetDate,
            status === 'completed' ? '2026-05-12' : null,
            clinicAccountId
          ]
        );
      }

      const records = [
        ['20000000-0000-4000-8000-000000000001', '2026-05-12', 'Consulta de avaliação', 'Registro de demonstração para apresentar o histórico.'],
        ['20000000-0000-4000-8000-000000000002', '2026-07-14', 'Consulta de acompanhamento', 'Registro de demonstração para apresentar o histórico.'],
        ['20000000-0000-4000-8000-000000000003', '2026-09-08', 'Consulta de acompanhamento', 'Registro de demonstração para apresentar o histórico.'],
        ['20000000-0000-4000-8000-000000000004', '2026-11-10', 'Revisão do plano', 'Registro de demonstração para apresentar o histórico.']
      ];
      for (const [id, attendedOn, title, summary] of records) {
        await client.query(
          `INSERT INTO patient_treatment_records
             (id, patient_id, attended_on, title, patient_summary, professional_notes,
              created_by_clinic_account_id)
           VALUES ($1, $2, $3, $4, $5, NULL, $6)
           ON CONFLICT (id) DO NOTHING`,
          [id, patientId, attendedOn, title, summary, clinicAccountId]
        );
      }

      await client.query('COMMIT');
      console.log(`Conta local fictícia preparada para ${email}.`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

seedDemoAccount().catch(error => {
  console.error(`Não foi possível criar a conta fictícia: ${error.message}`);
  process.exitCode = 1;
});
