'use strict';

const { createHash, randomBytes, randomUUID } = require('node:crypto');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const CSRF_TTL_SECONDS = 15 * 60;

function createOpaqueToken() {
  return randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function createSessionValues(patientId, now = Date.now()) {
  const token = createOpaqueToken();
  return {
    id: randomUUID(),
    token,
    tokenHash: hashToken(token),
    patientId,
    expiresAt: new Date(now + SESSION_TTL_MS)
  };
}

function parseCookies(header = '') {
  const cookies = new Map();
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;

    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name || cookies.has(name)) continue;

    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      cookies.set(name, '');
    }
  }

  return cookies;
}

function serializeCookie(name, value, options = {}) {
  const attributes = [`${name}=${encodeURIComponent(value)}`, 'Path=/'];
  if (options.maxAge !== undefined) attributes.push(`Max-Age=${options.maxAge}`);
  if (options.httpOnly) attributes.push('HttpOnly');
  if (options.secure) attributes.push('Secure');
  attributes.push('SameSite=Strict');
  return attributes.join('; ');
}

module.exports = {
  CSRF_TTL_SECONDS,
  SESSION_TTL_MS,
  createOpaqueToken,
  createSessionValues,
  hashToken,
  parseCookies,
  serializeCookie
};
