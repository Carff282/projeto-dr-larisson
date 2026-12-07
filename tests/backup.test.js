'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  applyAccessRevocations,
  getBackupDirectories,
  getEncryptionKey,
  pruneBackups
} = require('../scripts/backup');

test('backup encryption key must be exactly 32 base64-encoded random bytes', () => {
  const key = randomBytes(32).toString('base64');
  assert.equal(getEncryptionKey({ BACKUP_ENCRYPTION_KEY: key }).length, 32);
  assert.throws(() => getEncryptionKey({ BACKUP_ENCRYPTION_KEY: 'short' }), /32 bytes/);
  assert.throws(() => getEncryptionKey({}), /BACKUP_ENCRYPTION_KEY/);
});

test('backup destination must be absolute and outside the project', async () => {
  await assert.rejects(getBackupDirectories({ BACKUP_DIR: 'relative-backups' }), /caminho absoluto/);
  await assert.rejects(getBackupDirectories({ BACKUP_DIR: path.resolve(__dirname, '..', 'backups') }), /dentro da pasta/);
});

test('backup retention prunes daily files after 30 days and monthly files after 12 calendar months', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dr-larisson-backup-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const daily = path.join(root, 'daily');
  const monthly = path.join(root, 'monthly');
  await fs.mkdir(daily);
  await fs.mkdir(monthly);

  const names = [
    [daily, 'daily-2026-10-19T10-00-00Z.enc'],
    [daily, 'daily-2026-10-22T10-00-00Z.enc'],
    [monthly, 'monthly-2025-10.enc'],
    [monthly, 'monthly-2025-12.enc']
  ];
  for (const [directory, name] of names) await fs.writeFile(path.join(directory, name), 'encrypted');

  const removed = await pruneBackups({ daily, monthly }, new Date('2026-11-20T12:00:00.000Z'));
  assert.deepEqual(removed, { dailyRemoved: 1, monthlyRemoved: 1 });
  assert.equal(await fs.readdir(daily).then(files => files.includes('daily-2026-10-22T10-00-00Z.enc')), true);
  assert.equal(await fs.readdir(monthly).then(files => files.includes('monthly-2025-12.enc')), true);
});

test('restore sanitization revokes sessions and invalidates account credentials', async () => {
  const statements = [];
  const pool = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.includes('UPDATE patient_accounts')) return { rowCount: 1 };
      return { rowCount: 1 };
    }
  };
  const applied = await applyAccessRevocations(pool, [{
    accountId: '00000000-0000-4000-8000-000000000001',
    patientId: '00000000-0000-4000-8000-000000000002',
    actorId: '00000000-0000-4000-8000-000000000003',
    occurredAt: new Date('2026-11-20T12:00:00Z')
  }]);

  assert.equal(applied, 1);
  assert.match(statements[0].sql, /email = NULL/);
  assert.match(statements[0].sql, /password_hash = \$4/);
  assert.match(statements[0].values[3], /^scrypt\$32768\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.match(statements[1].sql, /DELETE FROM patient_sessions/);
});
