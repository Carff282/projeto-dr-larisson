'use strict';

const { randomUUID } = require('node:crypto');
const { loadConfig } = require('../backend/config');
const { createPool } = require('../backend/db');
const { hashPassword } = require('../backend/auth/password');
const { isValidEmail, normalizeEmail } = require('../backend/auth/service');

async function seedClinicAccount() {
  const config = loadConfig();
  if (config.nodeEnv === 'production' || process.env.ALLOW_CLINIC_SEED !== 'true') {
    throw new Error('O acesso clínico de demonstração exige ambiente local e ALLOW_CLINIC_SEED=true.');
  }

  const email = normalizeEmail(process.env.CLINIC_EMAIL);
  const password = process.env.CLINIC_PASSWORD;
  const displayName = (process.env.CLINIC_NAME || '').trim();
  if (!isValidEmail(email) || !email.endsWith('.invalid')) {
    throw new Error('CLINIC_EMAIL deve ser um e-mail fictício terminado em .invalid.');
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
    throw new Error('CLINIC_PASSWORD deve ter entre 12 e 1024 caracteres.');
  }
  if (!displayName || displayName.length > 120) {
    throw new Error('CLINIC_NAME deve conter até 120 caracteres.');
  }

  const pool = createPool(config);
  try {
    await pool.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role, is_demo)
       VALUES ($1, $2, $3, $4, 'dentist', TRUE)
       ON CONFLICT (email)
       DO UPDATE SET display_name = EXCLUDED.display_name,
                     password_hash = EXCLUDED.password_hash,
                     professional_role = EXCLUDED.professional_role,
                     disabled_at = NULL,
                     is_demo = TRUE`,
      [randomUUID(), displayName, email, await hashPassword(password)]
    );
    console.log(`Acesso clínico fictício preparado para ${email}.`);
  } finally {
    await pool.end();
  }
}

seedClinicAccount().catch(error => {
  console.error(`Não foi possível preparar o acesso clínico local: ${error.message}`);
  process.exitCode = 1;
});
