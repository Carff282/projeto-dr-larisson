'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword } = require('../backend/auth/password');

test('hashPassword creates a salted password hash that verifies the original password', async () => {
  const hash = await hashPassword('senha-de-teste-ficticia-2026');

  assert.match(hash, /^scrypt\$32768\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(await verifyPassword('senha-de-teste-ficticia-2026', hash), true);
  assert.equal(await verifyPassword('senha-incorreta-de-teste', hash), false);
});

test('hashPassword rejects passwords outside the configured size limits', async () => {
  await assert.rejects(() => hashPassword('curta'));
  await assert.rejects(() => hashPassword('x'.repeat(1025)));
});

test('verifyPassword rejects malformed or missing hashes', async () => {
  assert.equal(await verifyPassword('senha-de-teste-ficticia-2026', 'invalid'), false);
  assert.equal(await verifyPassword(null, null), false);
});
