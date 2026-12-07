'use strict';

const { spawn } = require('node:child_process');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { Client } = require('pg');
const { loadConfig } = require('../backend/config');
const { createPool } = require('../backend/db');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const MAGIC = Buffer.from('DRLBKP01');
const TIMESTAMP_BYTES = 8;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + TIMESTAMP_BYTES + NONCE_BYTES;
const BACKUP_NAME = /^daily-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})Z\.enc$/;
const MONTHLY_NAME = /^monthly-(\d{4})-(\d{2})\.enc$/;

function getEncryptionKey(env = process.env) {
  const encoded = env.BACKUP_ENCRYPTION_KEY;
  if (typeof encoded !== 'string' || !encoded) {
    throw new Error('Defina BACKUP_ENCRYPTION_KEY fora do repositório antes de usar os backups.');
  }
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded) {
    throw new Error('BACKUP_ENCRYPTION_KEY deve ser uma chave aleatória de 32 bytes codificada em Base64.');
  }
  return key;
}

async function getBackupDirectories(env = process.env) {
  if (!env.BACKUP_DIR || !path.isAbsolute(env.BACKUP_DIR)) {
    throw new Error('Defina BACKUP_DIR como um caminho absoluto fora da pasta do projeto.');
  }
  const requested = path.resolve(env.BACKUP_DIR);
  const relative = path.relative(PROJECT_ROOT, requested);
  if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('BACKUP_DIR não pode ficar dentro da pasta do projeto.');
  }
  await fs.mkdir(requested, { recursive: true, mode: 0o700 });
  const root = await fs.realpath(requested);
  const resolvedRelative = path.relative(PROJECT_ROOT, root);
  if (resolvedRelative === '' ||
      (!resolvedRelative.startsWith(`..${path.sep}`) && resolvedRelative !== '..' && !path.isAbsolute(resolvedRelative))) {
    throw new Error('O destino real de BACKUP_DIR não pode ficar dentro da pasta do projeto.');
  }
  const daily = path.join(root, 'daily');
  const monthly = path.join(root, 'monthly');
  await fs.mkdir(daily, { recursive: true, mode: 0o700 });
  await fs.mkdir(monthly, { recursive: true, mode: 0o700 });
  return { root, daily, monthly };
}

function pgEnvironment(databaseUrl, databaseOverride) {
  const url = new URL(databaseUrl);
  const env = { ...process.env };
  for (const name of [
    'BACKUP_DIR',
    'BACKUP_ENCRYPTION_KEY',
    'DATABASE_URL',
    'RESTORE_TEST_DATABASE_URL',
    'PGDATABASE',
    'PGHOST',
    'PGPASSWORD',
    'PGPORT',
    'PGSSLMODE',
    'PGUSER'
  ]) {
    delete env[name];
  }
  env.PGHOST = decodeURIComponent(url.hostname);
  env.PGPORT = url.port || '5432';
  env.PGDATABASE = databaseOverride || decodeURIComponent(url.pathname.slice(1));
  if (url.username) env.PGUSER = decodeURIComponent(url.username);
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  const sslMode = url.searchParams.get('sslmode');
  if (sslMode) env.PGSSLMODE = sslMode;
  env.PGCLIENTENCODING = 'UTF8';
  return env;
}

function waitForChild(child, command, getStderr) {
  return new Promise((resolve, reject) => {
    child.once('error', error => reject(new Error(`Não foi possível iniciar ${command}: ${error.message}`)));
    child.once('close', (code, signal) => {
      if (code === 0) return resolve();
      const detail = getStderr().trim().slice(-2000);
      reject(new Error(`${command} falhou${signal ? ` (${signal})` : ` (código ${code})`}${detail ? `: ${detail}` : '.'}`));
    });
  });
}

function captureStderr(child) {
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => {
    stderr = `${stderr}${chunk}`.slice(-8192);
  });
  return () => stderr;
}

function createHeader(timestamp, nonce) {
  const time = Buffer.alloc(TIMESTAMP_BYTES);
  time.writeBigUInt64BE(BigInt(timestamp));
  return Buffer.concat([MAGIC, time, nonce]);
}

async function writeEncryptedBackup(filePath, timestamp, key, databaseUrl) {
  const nonce = randomBytes(NONCE_BYTES);
  const header = createHeader(timestamp, nonce);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(header);
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const child = spawn('pg_dump', ['--format=custom', '--no-owner', '--no-acl'], {
    env: pgEnvironment(databaseUrl),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const getStderr = captureStderr(child);
  const exit = waitForChild(child, 'pg_dump', getStderr);

  try {
    await fs.writeFile(temporaryPath, header, { flag: 'wx', mode: 0o600 });
    await pipeline(child.stdout, cipher, createWriteStream(temporaryPath, { flags: 'a', mode: 0o600 }));
    await fs.appendFile(temporaryPath, cipher.getAuthTag());
    await exit;
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    child.kill();
    await exit.catch(() => {});
    await fs.rm(temporaryPath, { force: true });
    throw error;
  }
}

async function pruneBackups(directories, now = new Date()) {
  const dailyCutoff = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const monthlyCutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  let dailyRemoved = 0;
  let monthlyRemoved = 0;

  for (const name of await fs.readdir(directories.daily)) {
    const match = BACKUP_NAME.exec(name);
    if (!match) continue;
    const stamp = Date.parse(`${match[1].slice(0, 10)}T${match[1].slice(11).replace(/-/g, ':')}Z`);
    if (!Number.isFinite(stamp) || stamp >= dailyCutoff) continue;
    const entry = await fs.lstat(path.join(directories.daily, name));
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    await fs.unlink(path.join(directories.daily, name));
    dailyRemoved += 1;
  }

  for (const name of await fs.readdir(directories.monthly)) {
    const match = MONTHLY_NAME.exec(name);
    if (!match) continue;
    const monthStart = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
    if (Number(match[2]) < 1 || Number(match[2]) > 12 || monthStart >= monthlyCutoff) continue;
    const entry = await fs.lstat(path.join(directories.monthly, name));
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    await fs.unlink(path.join(directories.monthly, name));
    monthlyRemoved += 1;
  }
  return { dailyRemoved, monthlyRemoved };
}

async function createBackup(config, env = process.env, now = new Date()) {
  const key = getEncryptionKey(env);
  const directories = await getBackupDirectories(env);
  const stamp = now.toISOString().replace(/:/g, '-').replace(/\.\d{3}Z$/, 'Z');
  const dailyPath = path.join(directories.daily, `daily-${stamp}.enc`);
  await writeEncryptedBackup(dailyPath, now.getTime(), key, config.databaseUrl);

  let monthlyCreated = false;
  if (now.getUTCDate() === 1) {
    const monthlyPath = path.join(
      directories.monthly,
      `monthly-${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}.enc`
    );
    try {
      await fs.copyFile(dailyPath, monthlyPath, require('node:fs').constants.COPYFILE_EXCL);
      monthlyCreated = true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }

  const pruned = await pruneBackups(directories, now);
  return { dailyPath, monthlyCreated, pruned };
}

async function readBackupHeader(filePath) {
  const handle = await fs.open(filePath, 'r');
  try {
    const header = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await handle.read(header, 0, HEADER_BYTES, 0);
    if (bytesRead !== HEADER_BYTES || !header.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error('O arquivo não é um backup reconhecido do portal.');
    }
    const timestamp = Number(header.readBigUInt64BE(MAGIC.length));
    const nonceStart = MAGIC.length + TIMESTAMP_BYTES;
    return { header, timestamp, nonce: header.subarray(nonceStart, HEADER_BYTES) };
  } finally {
    await handle.close();
  }
}

class AuthenticationTagTail extends Transform {
  constructor(decipher) {
    super();
    this.decipher = decipher;
    this.tail = Buffer.alloc(0);
  }

  _transform(chunk, encoding, callback) {
    this.tail = Buffer.concat([this.tail, chunk]);
    if (this.tail.length <= TAG_BYTES) return callback();
    const split = this.tail.length - TAG_BYTES;
    this.push(this.tail.subarray(0, split));
    this.tail = this.tail.subarray(split);
    callback();
  }

  _flush(callback) {
    if (this.tail.length !== TAG_BYTES) return callback(new Error('Backup truncado: tag de autenticação ausente.'));
    this.decipher.setAuthTag(this.tail);
    callback();
  }
}

async function decryptIntoRestore(filePath, key, databaseName, databaseUrl) {
  const { header, timestamp, nonce } = await readBackupHeader(filePath);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(header);
  const child = spawn('pg_restore', [
    '--exit-on-error',
    '--no-owner',
    '--no-acl',
    `--dbname=${databaseName}`
  ], {
    env: pgEnvironment(databaseUrl, databaseName),
    stdio: ['pipe', 'ignore', 'pipe']
  });
  const getStderr = captureStderr(child);
  const exit = waitForChild(child, 'pg_restore', getStderr);
  try {
    await pipeline(
      createReadStream(filePath, { start: HEADER_BYTES }),
      new AuthenticationTagTail(decipher),
      decipher,
      child.stdin
    );
    await exit;
  } catch (error) {
    child.kill();
    await exit.catch(() => {});
    throw error;
  }
  return timestamp;
}

async function applyAccessRevocations(restorePool, events) {
  let applied = 0;
  for (const event of events) {
    const result = await restorePool.query(
      `UPDATE patient_accounts
       SET disabled_at = COALESCE(disabled_at, $2),
           disabled_by_clinic_account_id = COALESCE(
             disabled_by_clinic_account_id,
             CASE WHEN EXISTS (SELECT 1 FROM clinic_accounts WHERE id = $3) THEN $3 ELSE NULL END
           ),
           email = NULL,
           password_hash = $4,
           must_change_password = FALSE,
           temporary_password_expires_at = NULL
       WHERE id = $1`,
      [
        event.accountId,
        event.occurredAt,
        event.actorId,
        `scrypt$32768$8$1$${randomBytes(16).toString('hex')}$${randomBytes(64).toString('hex')}`
      ]
    );
    if (result.rowCount) applied += 1;
    if (event.patientId) {
      await restorePool.query('DELETE FROM patient_sessions WHERE patient_id = $1', [event.patientId]);
    }
  }
  return applied;
}

async function listRevocationsAfter(pool, timestamp) {
  const result = await pool.query(
    `SELECT resource_id AS "accountId", patient_id AS "patientId", actor_id AS "actorId", occurred_at AS "occurredAt"
     FROM security_audit_events
     WHERE action = 'clinic.patient_access_deactivated'
       AND resource_type = 'patient_account'
       AND resource_id IS NOT NULL
       AND occurred_at > TO_TIMESTAMP($1 / 1000.0)
     ORDER BY occurred_at, id`,
    [timestamp]
  );
  return result.rows;
}

async function createRestoreTestFixture(pool) {
  const clinicianId = require('node:crypto').randomUUID();
  const patientId = require('node:crypto').randomUUID();
  const accountId = require('node:crypto').randomUUID();
  const sessionId = require('node:crypto').randomUUID();
  const tokenHash = randomBytes(32).toString('hex');
  const email = `restore-test-${accountId}@example.invalid`;
  const invalidHash = `scrypt$32768$8$1$${randomBytes(16).toString('hex')}$${randomBytes(64).toString('hex')}`;

  await pool.query(
    `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role, is_demo)
     VALUES ($1, 'Médico sintético de teste', $2, $3, 'dentist', TRUE)`,
    [clinicianId, email, invalidHash]
  );
  await pool.query(
    `INSERT INTO patients (id, display_name, is_demo) VALUES ($1, 'Paciente sintético de teste', TRUE)`,
    [patientId]
  );
  await pool.query(
    `INSERT INTO patient_accounts (id, patient_id, email, password_hash, access_released_at)
     VALUES ($1, $2, $3, $4, NOW())`,
    [accountId, patientId, email, invalidHash]
  );
  await pool.query(
    `INSERT INTO patient_sessions (id, patient_id, token_hash, expires_at)
     VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')`,
    [sessionId, patientId, tokenHash]
  );
  return { clinicianId, patientId, accountId };
}

async function verifySyntheticSanitization(pool) {
  const fixture = await createRestoreTestFixture(pool);
  const applied = await applyAccessRevocations(pool, [{
    accountId: fixture.accountId,
    patientId: fixture.patientId,
    actorId: fixture.clinicianId,
    occurredAt: new Date()
  }]);
  const account = await pool.query(
    `SELECT email, disabled_at, disabled_by_clinic_account_id
     FROM patient_accounts WHERE id = $1`,
    [fixture.accountId]
  );
  const sessions = await pool.query(
    'SELECT COUNT(*)::INTEGER AS count FROM patient_sessions WHERE patient_id = $1',
    [fixture.patientId]
  );
  if (applied !== 1 || account.rows[0]?.email !== null ||
      !account.rows[0]?.disabled_at ||
      account.rows[0]?.disabled_by_clinic_account_id !== fixture.clinicianId ||
      sessions.rows[0]?.count !== 0) {
    throw new Error('A verificação sintética do saneamento pós-restauração falhou.');
  }
}

function quoteIdentifier(identifier) {
  if (!/^dr_larisson_restore_test_[a-f0-9]{16}$/.test(identifier)) {
    throw new Error('Nome de banco temporário inválido.');
  }
  return `"${identifier}"`;
}

async function runRestoreTest(config, env = process.env) {
  const key = getEncryptionKey(env);
  const directories = await getBackupDirectories(env);
  const candidates = [];
  for (const directory of [directories.daily, directories.monthly]) {
    for (const name of await fs.readdir(directory)) {
      const filePath = path.join(directory, name);
      const entry = await fs.lstat(filePath);
      if (entry.isFile() && !entry.isSymbolicLink() &&
          (BACKUP_NAME.test(name) || MONTHLY_NAME.test(name))) {
        candidates.push({ filePath, modifiedAt: entry.mtimeMs });
      }
    }
  }
  candidates.sort((left, right) => right.modifiedAt - left.modifiedAt);
  const backup = candidates[0];
  if (!backup) throw new Error('Não há backup reconhecido para testar a restauração.');

  const databaseName = `dr_larisson_restore_test_${randomBytes(8).toString('hex')}`;
  const quotedName = quoteIdentifier(databaseName);
  const restoreTestDatabaseUrl = env.RESTORE_TEST_DATABASE_URL || config.databaseUrl;
  const admin = new Client({ connectionString: restoreTestDatabaseUrl });
  let databaseCreated = false;
  let sourcePool;
  let restorePool;
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${quotedName}`);
    databaseCreated = true;

    const timestamp = await decryptIntoRestore(backup.filePath, key, databaseName, restoreTestDatabaseUrl);
    sourcePool = createPool(config);
    restorePool = createPool({
      ...config,
      databaseUrl: (() => {
        const url = new URL(restoreTestDatabaseUrl);
        url.pathname = `/${databaseName}`;
        return url.toString();
      })()
    });

    const revocations = await listRevocationsAfter(sourcePool, timestamp);
    const sanitizedAccounts = await applyAccessRevocations(restorePool, revocations);
    await verifySyntheticSanitization(restorePool);
    console.log(JSON.stringify({
      backup: path.basename(backup.filePath),
      restoredToIsolatedDatabase: true,
      revocationsReapplied: revocations.length,
      accountsSanitized: sanitizedAccounts,
      syntheticSanitization: 'passed'
    }));
  } finally {
    await Promise.all([sourcePool?.end(), restorePool?.end()].filter(Boolean));
    if (databaseCreated) {
      await admin.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1`,
        [databaseName]
      );
      await admin.query(`DROP DATABASE ${quotedName}`);
    }
    await admin.end();
  }
}

async function main() {
  const config = loadConfig();
  const command = process.argv[2] || 'backup';
  if (command === 'backup') {
    const result = await createBackup(config);
    console.log(JSON.stringify({
      dailyBackup: path.basename(result.dailyPath),
      monthlySnapshotCreated: result.monthlyCreated,
      expiredDailyBackupsRemoved: result.pruned.dailyRemoved,
      expiredMonthlyBackupsRemoved: result.pruned.monthlyRemoved
    }));
    return;
  }
  if (command === 'restore-test') {
    await runRestoreTest(config);
    return;
  }
  throw new Error('Comando inválido. Use "backup" ou "restore-test".');
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Operação de backup/restauração não concluída: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  applyAccessRevocations,
  createBackup,
  getBackupDirectories,
  getEncryptionKey,
  pruneBackups,
  runRestoreTest
};
