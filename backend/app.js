'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { createAuthRouter } = require('./routes/auth');
const { createPatientPortalRouter } = require('./routes/patient-portal');
const { createClinicAuthRouter } = require('./routes/clinic-auth');
const { createClinicPortalRouter } = require('./routes/clinic-portal');
const { captureRequestIp } = require('./audit');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PATIENT_ROOT = path.join(PROJECT_ROOT, 'paciente');
const CLINIC_ROOT = path.join(PROJECT_ROOT, 'clinica');

function createApp({ config, pool, dummyPasswordHash }) {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        upgradeInsecureRequests: config.secureCookies ? [] : null
      }
    },
    referrerPolicy: { policy: 'no-referrer' }
  }));
  app.use(captureRequestIp);
  app.use(express.json({ limit: '10kb', strict: true }));

  app.get('/', (req, res) => res.sendFile(path.join(PROJECT_ROOT, 'index.html')));
  app.use('/assets', express.static(path.join(PROJECT_ROOT, 'assets'), { dotfiles: 'deny', fallthrough: false }));
  app.use('/CSS', express.static(path.join(PROJECT_ROOT, 'CSS'), { dotfiles: 'deny', fallthrough: false }));
  app.use('/site', express.static(path.join(PROJECT_ROOT, 'site'), { dotfiles: 'deny', fallthrough: false }));
  app.use('/compartilhado', express.static(path.join(PROJECT_ROOT, 'compartilhado'), { dotfiles: 'deny', fallthrough: false }));

  app.get(/^\/paciente$/, (req, res) => res.redirect(308, '/paciente/'));
  app.get('/paciente/', (req, res) => res.sendFile(path.join(PATIENT_ROOT, 'index.html')));
  app.get('/paciente/painel/', (req, res) => res.sendFile(path.join(PATIENT_ROOT, 'painel.html')));
  app.get('/paciente/seguranca/', (req, res) => res.sendFile(path.join(PATIENT_ROOT, 'seguranca.html')));
  app.use('/paciente', express.static(PATIENT_ROOT, { dotfiles: 'deny', index: false, fallthrough: false }));

  app.get(/^\/clinica$/, (req, res) => res.redirect(308, '/clinica/'));
  app.get('/clinica/', (req, res) => res.sendFile(path.join(CLINIC_ROOT, 'index.html')));
  app.get('/clinica/painel/', (req, res) => res.sendFile(path.join(CLINIC_ROOT, 'painel.html')));
  app.use('/clinica', express.static(CLINIC_ROOT, { dotfiles: 'deny', index: false, fallthrough: false }));

  app.use('/api/auth', createAuthRouter({ config, pool, dummyPasswordHash }));
  app.use('/api/patient', createPatientPortalRouter({ config, pool, dummyPasswordHash }));
  app.use('/api/clinic/auth', createClinicAuthRouter({ config, pool, dummyPasswordHash }));
  app.use('/api/clinic', createClinicPortalRouter({ config, pool, dummyPasswordHash }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Recurso não encontrado.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 404) return res.status(404).type('text').send('Página não encontrada.');
    if (error.status === 400 && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Solicitação inválida.' });
    }

    console.error('Falha ao processar uma solicitação HTTP.');
    res.status(500).type('text').send('Não foi possível processar a solicitação.');
  });

  return app;
}

module.exports = { createApp };
