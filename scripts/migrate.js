'use strict';

const { loadConfig } = require('../backend/config');
const { createPool } = require('../backend/db');
const { runMigrations } = require('../backend/migrations');

async function migrate() {
  const config = loadConfig();
  if (config.nodeEnv === 'production') {
    throw new Error('Migrações automáticas de produção não fazem parte desta etapa local.');
  }

  const pool = createPool(config);
  try {
    const applied = await runMigrations(pool, { log: message => console.log(message) });
    console.log(applied.length
      ? 'Estrutura local do banco preparada.'
      : 'Banco local já está na versão mais recente.');
  } finally {
    await pool.end();
  }
}

migrate().catch(error => {
  console.error(`Não foi possível preparar o banco local: ${error.message}`);
  process.exitCode = 1;
});
