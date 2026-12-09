'use strict';

const { Pool } = require('pg');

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
