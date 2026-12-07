'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { questionnaireClinicalValidation } = require('./questionnaires');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

async function listMigrations(dir = MIGRATIONS_DIR) {
  const files = (await fs.readdir(dir)).filter(name => /^\d{3}_[\w-]+\.sql$/.test(name)).sort();
  return Promise.all(files.map(async file => ({
    version: file.slice(0, 3),
    file,
    sql: await fs.readFile(path.join(dir, file), 'utf8')
  })));
}

async function inTransaction(client, work) {
  await client.query('BEGIN');
  try {
    await work();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

// A 001 é idempotente (IF NOT EXISTS): num banco criado antes do controle de versões ela
// não recria tabelas, só completa o que faltar, e o banco passa a constar como versão 001.
async function runMigrations(pool, { migrations, log = () => {} } = {}) {
  const pending = migrations || await listMigrations();
  const client = await pool.connect();
  const applied = [];
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`
    );
    const done = new Set((await client.query('SELECT version FROM schema_migrations')).rows.map(row => row.version));

    for (const migration of pending) {
      if (done.has(migration.version)) continue;
      await inTransaction(client, async () => {
        await client.query(migration.sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version]);
      });
      applied.push(migration.version);
      log(`Migração ${migration.file} aplicada.`);
    }

    await inTransaction(client, async () => {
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
    });
  } finally {
    client.release();
  }
  return applied;
}

module.exports = { listMigrations, runMigrations };
