'use strict';

const { rateLimit } = require('express-rate-limit');
const { hashToken } = require('./session');

const WINDOW_MS = 15 * 60 * 1000;

// Store do express-rate-limit no Postgres: a contagem sobrevive a reinícios do servidor.
function createPostgresStore(pool, name) {
  const keyHash = key => hashToken(`${name}:${key}`);
  return {
    async increment(key) {
      await pool.query('DELETE FROM login_attempts WHERE reset_at < NOW()');
      const result = await pool.query(
        `INSERT INTO login_attempts (key_hash, hits, reset_at)
         VALUES ($1, 1, NOW() + $2 * INTERVAL '1 millisecond')
         ON CONFLICT (key_hash) DO UPDATE SET
           hits = CASE WHEN login_attempts.reset_at <= NOW() THEN 1 ELSE login_attempts.hits + 1 END,
           reset_at = CASE WHEN login_attempts.reset_at <= NOW() THEN EXCLUDED.reset_at ELSE login_attempts.reset_at END
         RETURNING hits, reset_at`,
        [keyHash(key), WINDOW_MS]
      );
      return { totalHits: result.rows[0].hits, resetTime: new Date(result.rows[0].reset_at) };
    },
    async decrement(key) {
      await pool.query(
        'UPDATE login_attempts SET hits = GREATEST(hits - 1, 0) WHERE key_hash = $1 AND reset_at > NOW()',
        [keyHash(key)]
      );
    },
    async resetKey(key) {
      await pool.query('DELETE FROM login_attempts WHERE key_hash = $1', [keyHash(key)]);
    }
  };
}

// name separa os contadores de cada rota, como acontecia com um limitador em memória por rota.
function createLoginRateLimit(pool, name) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: 5,
    skipSuccessfulRequests: true, // só respostas de erro (>= 400) contam
    store: createPostgresStore(pool, name),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Não foi possível validar o acesso. Aguarde antes de tentar novamente.' }
  });
}

module.exports = { createLoginRateLimit, createPostgresStore };
