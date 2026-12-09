'use strict';

const { Pool, types } = require('pg');

// Colunas DATE (nascimento, atendimento, etapas) saem como 'AAAA-MM-DD'; virar Date à meia-noite
// do fuso do servidor fazia o dia mudar ao serializar em UTC.
types.setTypeParser(types.builtins.DATE, value => value);

function createPool(config) {
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'dr-larisson-patient-portal-local'
  });
  // Sem este ouvinte, uma conexão ociosa perdida (banco reiniciado) derruba o processo inteiro.
  pool.on('error', () => console.error('Conexão com o banco de dados perdida; o pool vai reconectar.'));
  return pool;
}

module.exports = { createPool };
