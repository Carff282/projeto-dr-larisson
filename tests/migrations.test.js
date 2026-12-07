'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { listMigrations, runMigrations } = require('../backend/migrations');

function fakePool({ appliedVersions = [], failOn } = {}) {
  const log = [];
  const versions = new Set(appliedVersions);
  const client = {
    async query(sql, values = []) {
      log.push(sql.trim().split('\n')[0]);
      if (sql === failOn) throw new Error('falha simulada');
      if (sql.startsWith('SELECT version FROM schema_migrations')) {
        return { rows: [...versions].map(version => ({ version })) };
      }
      if (sql.startsWith('INSERT INTO schema_migrations')) versions.add(values[0]);
      return { rows: [], rowCount: 1 };
    },
    release() {
      log.push('RELEASE');
    }
  };
  return { pool: { connect: async () => client }, log, versions };
}

const MIGRATIONS = [
  { version: '001', file: '001_inicial.sql', sql: 'SELECT 1 -- 001' },
  { version: '002', file: '002_extra.sql', sql: 'SELECT 2 -- 002' },
  { version: '003', file: '003_mais.sql', sql: 'SELECT 3 -- 003' }
];

test('migration files are listed in version order starting at 001_inicial', async () => {
  const migrations = await listMigrations();
  assert.equal(migrations[0].file, '001_inicial.sql');
  assert.match(migrations[0].sql, /CREATE TABLE IF NOT EXISTS patients/);
  assert.deepEqual(migrations.map(item => item.version), [...migrations.map(item => item.version)].sort());
});

test('only pending migrations run, each in its own transaction, in order', async () => {
  const { pool, log, versions } = fakePool({ appliedVersions: ['001'] });
  const applied = await runMigrations(pool, { migrations: MIGRATIONS });

  assert.deepEqual(applied, ['002', '003']);
  assert.deepEqual([...versions].sort(), ['001', '002', '003']);
  assert.ok(!log.includes('SELECT 1 -- 001'));
  const body = log.slice(log.indexOf('SELECT version FROM schema_migrations') + 1);
  assert.deepEqual(body.slice(0, 8), [
    'BEGIN', 'SELECT 2 -- 002', 'INSERT INTO schema_migrations (version) VALUES ($1)', 'COMMIT',
    'BEGIN', 'SELECT 3 -- 003', 'INSERT INTO schema_migrations (version) VALUES ($1)', 'COMMIT'
  ]);
  assert.ok(log.some(sql => sql.startsWith('INSERT INTO questionnaire_clinical_reviews')));
  assert.equal(log.at(-1), 'RELEASE');
});

test('a failing migration rolls back, is not recorded and stops the run', async () => {
  const { pool, log, versions } = fakePool({ failOn: 'SELECT 2 -- 002' });
  await assert.rejects(runMigrations(pool, { migrations: MIGRATIONS }), /falha simulada/);

  assert.deepEqual([...versions], ['001']);
  assert.ok(log.includes('ROLLBACK'));
  assert.ok(!log.includes('SELECT 3 -- 003'));
  assert.equal(log.at(-1), 'RELEASE');
});
