'use strict';

// Conta real do dentista: criar a única conta e redefinir a senha dela (também em produção).
// A senha é gerada aqui e mostrada uma única vez no terminal; nunca passa por variável de ambiente.
const { randomBytes, randomUUID } = require('node:crypto');
const { parseArgs } = require('node:util');
const { withAuditedMutation } = require('../backend/audit');
const { hashPassword } = require('../backend/auth/password');
const { isValidEmail, normalizeEmail } = require('../backend/auth/service');

const USAGE = [
  'Uso:',
  '  npm run conta:dentista -- criar --email dentista@exemplo.com.br --nome "Dr. Nome Sobrenome"',
  '  npm run conta:dentista -- redefinir-senha --email dentista@exemplo.com.br'
].join('\n');

function newPassword() {
  return randomBytes(24).toString('base64url');
}

function checkEmail(value) {
  const email = normalizeEmail(value);
  if (!isValidEmail(email)) throw new Error('Informe um e-mail válido em --email.');
  return email;
}

async function createDentistAccount(pool, { email, displayName }) {
  email = checkEmail(email);
  displayName = String(displayName || '').trim();
  if (!displayName || displayName.length > 120) throw new Error('Informe o nome em --nome (até 120 caracteres).');

  const password = newPassword();
  const passwordHash = await hashPassword(password);
  const id = randomUUID();
  await withAuditedMutation(pool, async client => {
    // Projeto de uso pessoal: uma única conta real de dentista ativa.
    const existing = await client.query(
      `SELECT email FROM clinic_accounts
       WHERE professional_role = 'dentist' AND is_demo = FALSE AND disabled_at IS NULL
       LIMIT 1 FOR UPDATE`
    );
    if (existing.rowCount) {
      throw new Error(`Já existe a conta de dentista ${existing.rows[0].email}. Para trocar a senha, use redefinir-senha.`);
    }
    const taken = await client.query('SELECT 1 FROM clinic_accounts WHERE email = $1', [email]);
    if (taken.rowCount) throw new Error('Este e-mail já pertence a outra conta.');
    await client.query(
      `INSERT INTO clinic_accounts (id, display_name, email, password_hash, professional_role, is_demo)
       VALUES ($1, $2, $3, $4, 'dentist', FALSE)`,
      [id, displayName, email, passwordHash]
    );
  }, () => ({
    actorType: 'system',
    action: 'clinic.dentist_account_created',
    resourceType: 'clinic_account',
    resourceId: id
  }));
  return { id, email, password };
}

async function resetDentistPassword(pool, { email }) {
  email = checkEmail(email);
  const password = newPassword();
  const passwordHash = await hashPassword(password);
  const account = await withAuditedMutation(pool, async client => {
    const updated = await client.query(
      `UPDATE clinic_accounts SET password_hash = $2
       WHERE email = $1 AND professional_role = 'dentist' AND is_demo = FALSE AND disabled_at IS NULL
       RETURNING id`,
      [email, passwordHash]
    );
    if (!updated.rowCount) throw new Error('Nenhuma conta de dentista ativa com este e-mail.');
    const { id } = updated.rows[0];
    // Quem estava logado com a senha antiga sai em todos os aparelhos.
    const sessions = await client.query('DELETE FROM clinic_sessions WHERE clinic_account_id = $1', [id]);
    return { id, endedSessions: sessions.rowCount };
  }, result => ({
    actorType: 'system',
    action: 'clinic.dentist_password_reset',
    resourceType: 'clinic_account',
    resourceId: result.id,
    metadata: { endedSessions: result.endedSessions }
  }));
  return { ...account, email, password };
}

async function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { email: { type: 'string' }, nome: { type: 'string' } }
  });
  const command = positionals[0];
  if (!['criar', 'redefinir-senha'].includes(command)) throw new Error(USAGE);

  const { loadConfig } = require('../backend/config');
  const { createPool } = require('../backend/db');
  const pool = createPool(loadConfig());
  try {
    const result = command === 'criar'
      ? await createDentistAccount(pool, { email: values.email, displayName: values.nome })
      : await resetDentistPassword(pool, { email: values.email });
    console.log(command === 'criar'
      ? `Conta de dentista criada para ${result.email}.`
      : `Senha redefinida para ${result.email}. Sessões encerradas: ${result.endedSessions}.`);
    console.log(`Senha (aparece só agora; guarde num gerenciador de senhas): ${result.password}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`Não foi possível concluir: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { createDentistAccount, resetDentistPassword };
