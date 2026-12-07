'use strict';

const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const port = Number(env.PORT || 3000);
  const host = env.HOST || '127.0.0.1';
  const appOrigin = env.APP_ORIGIN || `http://${host}:${port}`;
  const databaseUrl = env.DATABASE_URL;

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT deve ser uma porta TCP válida.');
  }

  let origin;
  try {
    origin = new URL(appOrigin);
  } catch {
    throw new Error('APP_ORIGIN deve ser uma origem HTTP ou HTTPS válida.');
  }

  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== appOrigin) {
    throw new Error('APP_ORIGIN deve conter apenas protocolo, host e porta.');
  }

  if (!databaseUrl) {
    throw new Error('DATABASE_URL não foi definida. Configure o banco PostgreSQL local.');
  }

  return {
    nodeEnv,
    port,
    host,
    appOrigin,
    databaseUrl,
    secureCookies: origin.protocol === 'https:'
  };
}

module.exports = { loadConfig };
