'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { loadConfig } = require('../backend/config');
const { createPool } = require('../backend/db');
const { questionnaireClinicalValidation } = require('../backend/questionnaires');

async function migrate() {
  const config = loadConfig();
  if (config.nodeEnv === 'production') {
    throw new Error('Migrações automáticas de produção não fazem parte desta etapa local.');
  }

  const pool = createPool(config);
  const migration = await fs.readFile(path.join(__dirname, '..', 'backend', 'schema.sql'), 'utf8');

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(migration);
      for (const review of questionnaireClinicalValidation) {
        await client.query(
          `INSERT INTO questionnaire_clinical_reviews
             (questionnaire_key, version, status, review_notes)
           VALUES ($1, $2, 'pending', $3::jsonb)
             ON CONFLICT (questionnaire_key, version)
             DO UPDATE SET review_notes = EXCLUDED.review_notes, updated_at = NOW()
             WHERE questionnaire_clinical_reviews.status = 'pending'`,
          [review.key, review.version, JSON.stringify(review.notes)]
        );
      }
      await client.query('COMMIT');
      console.log('Estrutura local do banco preparada.');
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

migrate().catch(error => {
  console.error(`Não foi possível preparar o banco local: ${error.message}`);
  process.exitCode = 1;
});
