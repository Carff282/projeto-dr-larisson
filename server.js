'use strict';

const { createApp } = require('./backend/app');
const { loadConfig } = require('./backend/config');
const { createPool } = require('./backend/db');
const { hashPassword } = require('./backend/auth/password');

async function start() {
  const config = loadConfig();
  if (config.nodeEnv === 'production') {
    throw new Error('Esta etapa foi preparada para desenvolvimento local, não para produção.');
  }

  const pool = createPool(config);
  const dummyPasswordHash = await hashPassword('invalid-account-timing-protection');
  const app = createApp({ config, pool, dummyPasswordHash });
  // No Express 5 este retorno também é chamado quando a porta não abre, com o erro como argumento.
  const server = app.listen(config.port, config.host, error => {
    if (error) {
      console.error(error.code === 'EADDRINUSE'
        ? `A porta ${config.port} já está em uso. Feche o outro servidor (Ctrl+C na janela dele) e tente de novo.`
        : `Não foi possível abrir a porta ${config.port}: ${error.message}`);
      process.exitCode = 1;
      pool.end().catch(() => {});
      return;
    }
    console.log(`Aplicação local disponível em ${config.appOrigin}`);
  });

  const shutdown = signal => {
    server.close(error => {
      if (error) {
        console.error(`Falha ao encerrar o servidor (${signal}).`);
        process.exitCode = 1;
      }

      pool.end().catch(() => {
        console.error('Falha ao encerrar a conexão com o banco de dados.');
        process.exitCode = 1;
      });
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch(error => {
  console.error(`Não foi possível iniciar a aplicação: ${error.message}`);
  process.exitCode = 1;
});
