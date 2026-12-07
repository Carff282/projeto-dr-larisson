'use strict';

const express = require('express');
const { createClinicMiddleware } = require('./clinic/middleware');
const { registerPatientRoutes } = require('./clinic/patients');
const { registerStepRoutes } = require('./clinic/steps');
const { registerRecordRoutes } = require('./clinic/records');
const { registerQuestionnaireRoutes } = require('./clinic/questionnaires');
const { registerCorrectionRoutes } = require('./clinic/corrections');
const { handleRouteFailure } = require('./failure');

function createClinicPortalRouter({ config, pool, dummyPasswordHash }) {
  const router = express.Router();
  const context = { pool, ...createClinicMiddleware({ config, pool, dummyPasswordHash }) };

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  registerPatientRoutes(router, context);
  registerQuestionnaireRoutes(router, context);
  registerStepRoutes(router, context);
  registerRecordRoutes(router, context);
  registerCorrectionRoutes(router, context);
  router.use(handleRouteFailure);

  return router;
}

module.exports = { createClinicPortalRouter };
