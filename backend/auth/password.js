'use strict';

const { promisify } = require('node:util');
const { randomBytes, scrypt: scryptCallback, timingSafeEqual } = require('node:crypto');

const scrypt = promisify(scryptCallback);
const PARAMETERS = Object.freeze({ N: 32_768, r: 8, p: 1, keyLength: 64 });
const MAX_MEMORY = 64 * 1024 * 1024;
const HASH_PATTERN = /^scrypt\$32768\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{128})$/;

async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
    throw new Error('A senha deve conter entre 12 e 1024 caracteres.');
  }

  const salt = randomBytes(16);
  const derivedKey = await scrypt(password, salt, PARAMETERS.keyLength, {
    N: PARAMETERS.N,
    r: PARAMETERS.r,
    p: PARAMETERS.p,
    maxmem: MAX_MEMORY
  });

  return `scrypt$${PARAMETERS.N}$${PARAMETERS.r}$${PARAMETERS.p}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const match = HASH_PATTERN.exec(storedHash);
  if (!match) {
    return false;
  }

  const salt = Buffer.from(match[1], 'hex');
  const expectedKey = Buffer.from(match[2], 'hex');
  const actualKey = await scrypt(password, salt, expectedKey.length, {
    N: PARAMETERS.N,
    r: PARAMETERS.r,
    p: PARAMETERS.p,
    maxmem: MAX_MEMORY
  });

  return timingSafeEqual(expectedKey, actualKey);
}

module.exports = { hashPassword, verifyPassword };
