'use strict';

const { randomUUID } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const requestAuditContext = new AsyncLocalStorage();

function captureRequestIp(req, res, next) {
  requestAuditContext.run({ ipAddress: req.ip || null }, next);
}

async function writeAudit(pool, event) {
  const allowedActors = new Set(['patient', 'clinic', 'system']);
  const action = typeof event.action === 'string' ? event.action : '';
  const resourceType = typeof event.resourceType === 'string' ? event.resourceType : '';
  if (!allowedActors.has(event.actorType) || !action || !resourceType) {
    throw new Error('Invalid security audit event.');
  }

  await pool.query(
    `INSERT INTO security_audit_events
       (id, actor_type, actor_id, patient_id, action, resource_type, resource_id, metadata, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
    [
      randomUUID(),
      event.actorType,
      event.actorId || null,
      event.patientId || null,
      action,
      resourceType,
      event.resourceId || null,
      JSON.stringify(event.metadata || {}),
      event.ipAddress ?? requestAuditContext.getStore()?.ipAddress ?? null
    ]
  );
}

async function withAuditedMutation(pool, operation, createEvent) {
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const result = await operation(client);
    const event = createEvent(result);
    if (event) await writeAudit(client, event);
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { captureRequestIp, withAuditedMutation, writeAudit };
