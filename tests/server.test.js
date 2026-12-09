'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createServer } = require('node:net');
const path = require('node:path');

test('server.js says the port is busy and exits with an error instead of claiming to be available', async t => {
  const blocker = createServer();
  await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
  t.after(() => blocker.close());
  const { port } = blocker.address();

  const result = await new Promise(resolve => {
    execFile(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env: {
        ...process.env,
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: String(port),
        APP_ORIGIN: `http://127.0.0.1:${port}`,
        // Nunca conecta: o servidor para antes de qualquer consulta.
        DATABASE_URL: 'postgres://ninguem@127.0.0.1:1/nenhum'
      },
      timeout: 15_000
    }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });

  assert.equal(result.code, 1);
  assert.match(result.stderr, new RegExp(`A porta ${port} já está em uso`));
  assert.doesNotMatch(result.stdout, /disponível/);
});
