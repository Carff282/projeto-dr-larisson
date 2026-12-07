'use strict';

// Marca a mensagem de falha da rota antes dos middlewares, para que um erro em
// qualquer etapa (sessão, acesso ou handler) responda com a mensagem da rota.
function failsWith(logMessage, userMessage) {
  return (req, res, next) => {
    res.locals.failure = { logMessage, userMessage };
    next();
  };
}

function handleRouteFailure(error, req, res, next) {
  const failure = res.locals.failure;
  if (!failure || res.headersSent) return next(error);
  console.error(failure.logMessage);
  res.status(500).json({ error: failure.userMessage });
}

module.exports = { failsWith, handleRouteFailure };
