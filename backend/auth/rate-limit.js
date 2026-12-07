'use strict';

const { rateLimit } = require('express-rate-limit');

function createLoginRateLimit() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Não foi possível validar o acesso. Aguarde antes de tentar novamente.' }
  });
}

module.exports = { createLoginRateLimit };
