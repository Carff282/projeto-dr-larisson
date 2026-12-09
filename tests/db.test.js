'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { types } = require('pg');
const { createPool } = require('../backend/db');

test('DATE columns stay as AAAA-MM-DD text instead of a Date in the server time zone', () => {
  assert.equal(types.getTypeParser(types.builtins.DATE)('1988-03-15'), '1988-03-15');
});

test('a lost idle database connection is logged instead of crashing the process', async t => {
  const pool = createPool({ databaseUrl: 'postgres://ninguem@127.0.0.1:1/nenhum' });
  t.after(() => pool.end());
  const logged = t.mock.method(console, 'error', () => {});
  assert.ok(pool.listenerCount('error') > 0);
  pool.emit('error', new Error('conexão encerrada pelo servidor'));
  assert.equal(logged.mock.callCount(), 1);
  assert.doesNotMatch(logged.mock.calls[0].arguments.join(' '), /conexão encerrada pelo servidor/);
});
