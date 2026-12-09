-- Limite de tentativas de login guardado no banco: vale depois de reiniciar o servidor.
-- A chave é um hash (limitador + IP); o IP não fica gravado em texto.
CREATE TABLE IF NOT EXISTS login_attempts (
  key_hash TEXT PRIMARY KEY,
  hits INTEGER NOT NULL CHECK (hits >= 0),
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS login_attempts_reset_idx ON login_attempts (reset_at);
