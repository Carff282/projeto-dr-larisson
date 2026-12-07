'use strict';

const { timingSafeEqual } = require('node:crypto');
const { createOpaqueToken, parseCookies, serializeCookie, CSRF_TTL_SECONDS } = require('./session');

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function createCsrfMiddleware({ cookieName, secureCookies, appOrigin }) {
  function issueToken(req, res) {
    const token = createOpaqueToken();
    res.setHeader('Set-Cookie', serializeCookie(cookieName, token, {
      httpOnly: true,
      secure: secureCookies,
      maxAge: CSRF_TTL_SECONDS
    }));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ csrfToken: token });
  }

  function protectMutation(req, res, next) {
    const requestOrigin = req.get('origin');
    const fetchSite = req.get('sec-fetch-site');
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies.get(cookieName);
    const headerToken = req.get('x-csrf-token');

    if (
      requestOrigin !== appOrigin ||
      (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') ||
      !req.is('application/json') ||
      !constantTimeEqual(cookieToken, headerToken)
    ) {
      return res.status(403).json({ error: 'Não foi possível validar esta solicitação.' });
    }

    next();
  }

  return { issueToken, protectMutation };
}

module.exports = { constantTimeEqual, createCsrfMiddleware };
