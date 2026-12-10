'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { createApp } = require('../backend/app');
const { hashPassword } = require('../backend/auth/password');
const { hashToken } = require('../backend/auth/session');
const { QUESTIONS, questionnaireClinicalValidation } = require('../backend/questionnaires');

const ORIGIN = 'http://127.0.0.1:3000';
const PATIENT_ID = 'e470c79a-d949-48b2-b606-15704ceaa616';
const OTHER_PATIENT_ID = '1495b6ec-28a4-4a1f-af12-e742fe419e3c';
const CLINIC_ID = 'c0e0e480-4c64-4b2d-9822-5d86a560e685';
const CLINIC_STAFF_ID = '37d3e2be-ab20-4962-9fb5-b196e773fc35';
const ASSIGNMENT_ID = 'd90dcce2-9fb0-44d1-b164-729f8bc88099';
const PATIENT_TOKEN = 'patient-session-token-for-tests';
const OTHER_PATIENT_TOKEN = 'other-patient-session-token-for-tests';
const CLINIC_TOKEN = 'clinic-session-token-for-tests';
const CLINIC_STAFF_TOKEN = 'clinic-staff-session-token-for-tests';

function createPortalPool(questionnaireKey = 'neuropsychological-assessment') {
  const questionnaire = QUESTIONS.find(item => item.key === questionnaireKey);
  let assignment = null;
  let patientAccountDeactivated = false;
  const auditEvents = [];
  const clinicalReviews = [];
  const correctionRequests = [];
  const sessions = new Map([
    [hashToken(PATIENT_TOKEN), { id: PATIENT_ID, display_name: 'Paciente Fictício de Teste' }],
    [hashToken(OTHER_PATIENT_TOKEN), { id: OTHER_PATIENT_ID, display_name: 'Outro Paciente Fictício' }],
    [hashToken(CLINIC_TOKEN), { id: CLINIC_ID, display_name: 'Equipe Clínica de Teste', professional_role: 'dentist' }],
    [hashToken(CLINIC_STAFF_TOKEN), { id: CLINIC_STAFF_ID, display_name: 'Equipe de Teste', professional_role: 'clinic_staff' }]
  ]);

  const pool = {
    async query(sql, values = []) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
      if (sql.includes('INSERT INTO security_audit_events')) {
        auditEvents.push({ action: values[4], resourceId: values[6], ipAddress: values[8] });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM patient_questionnaire_assignments qa') && sql.includes('LEFT JOIN LATERAL')) {
        return {
          rows: assignment?.patient_id === values[0]
            ? [{
                ...assignment,
                clinical_review_history: clinicalReviews.slice().reverse().map(review => ({
                  rawScore: review.raw_score,
                  confirmedRawScore: review.confirmed_raw_score,
                  clinicalResult: review.clinical_result,
                  clinicalClassification: review.clinical_classification,
                  reviewedAt: review.reviewed_at,
                  reviewerName: 'Médico de teste'
                }))
              }]
            : []
        };
      }
      if (sql.includes('UPDATE patient_accounts') && sql.includes('disabled_by_clinic_account_id')) {
        if (patientAccountDeactivated) return { rows: [], rowCount: 0 };
        patientAccountDeactivated = true;
        return {
          rows: [{ id: '30000000-0000-4000-8000-000000000001', disabled_at: new Date('2026-06-01T14:00:00Z') }],
          rowCount: 1
        };
      }
      if (sql.includes('DELETE FROM patient_sessions WHERE patient_id = $1')) {
        for (const [tokenHash, session] of sessions) {
          if (session.id === values[0]) sessions.delete(tokenHash);
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM clinic_patient_access')) {
        const rows = [CLINIC_ID, CLINIC_STAFF_ID].includes(values[0]) && values[1] === PATIENT_ID
          ? [{ '?column?': 1 }]
          : [];
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('FROM patient_questionnaire_assignments qa')) {
        return {
          rows: assignment?.status === 'completed' && !assignment.reviewed_at
            ? [{
                patient_id: PATIENT_ID,
                patient_name: 'Paciente Fictício de Teste',
                is_demo: true,
                assignment_id: assignment.id,
                title: assignment.title,
                completed_at: assignment.completed_at,
                total_pending: '1' // COUNT(*) chega do pg como texto
              }]
            : []
        };
      }
      if (sql.includes('FROM patient_sessions ps')) {
        const session = sessions.get(values[0]);
        return {
          rows: session && values[0] !== hashToken(CLINIC_TOKEN)
            ? [{ ...session, must_change_password: false }]
            : []
        };
      }
      if (sql.includes('FROM clinic_sessions cs')) {
        const session = sessions.get(values[0]);
        const dentistOnly = sql.includes("professional_role = 'dentist'");
        return { rows: session && (!dentistOnly || session.professional_role === 'dentist') ? [{ ...session }] : [] };
      }
      if (sql.includes('FROM questionnaire_clinical_reviews')) {
        return {
          rows: questionnaireClinicalValidation.map(review => ({
            key: review.key,
            version: review.version,
            status: review.status,
            review_notes: review.notes,
            approved_scoring_rules: null,
            reviewer_registration: null,
            reviewed_at: null
          }))
        };
      }
      if (sql.includes('FROM patients p') && sql.includes('JOIN patient_accounts pa')) {
        return {
          rows: [{
            id: PATIENT_ID,
            display_name: 'Paciente Fictício de Teste',
            email: 'paciente-ficticio@example.invalid',
            login_email: patientAccountDeactivated ? null : 'paciente-ficticio@example.invalid',
            access_disabled_at: patientAccountDeactivated ? new Date('2026-06-01T14:00:00Z') : null,
            is_demo: true
          }]
        };
      }
      if (sql.includes('FROM patients') && sql.includes('WHERE id = $1')) {
        const rows = values[0] === PATIENT_ID
          ? [{ display_name: 'Paciente Fictício de Teste', birth_date: null, phone: null, contact_email: null }]
          : [];
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('FROM patient_treatment_steps')) return { rows: [] };
      if (sql.startsWith('SELECT id FROM patients WHERE id = $1 FOR UPDATE')) return { rows: [{ id: values[0] }] };
      if (sql.includes('COUNT(*)::int AS total FROM patient_profile_correction_requests')) {
        const total = correctionRequests.filter(item => item.patient_id === values[0] && item.status === 'pending').length;
        return { rows: [{ total }] };
      }
      if (sql.includes('FROM patient_profile_correction_requests') && sql.includes('WHERE patient_id = $1')) {
        return { rows: correctionRequests.filter(request => request.patient_id === values[0]) };
      }
      if (sql.includes('INSERT INTO patient_profile_correction_requests')) {
        correctionRequests.push({
          id: values[0],
          patient_id: values[1],
          requested_field: values[2],
          message: values[3],
          status: 'pending',
          created_at: new Date('2026-06-01T12:00:00Z'),
          reviewed_at: null
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("SET status = 'reviewed', reviewed_at = NOW()")) {
        const request = correctionRequests.find(item => item.id === values[0] &&
          item.patient_id === values[1] && item.status === 'pending');
        if (!request) return { rows: [], rowCount: 0 };
        request.status = 'reviewed';
        request.reviewed_at = new Date('2026-06-01T13:00:00Z');
        return { rows: [{ id: request.id }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO patient_treatment_records')) return { rows: [], rowCount: 1 };
      if (sql.includes('FROM patient_treatment_records')) {
        const record = {
            id: '20000000-0000-4000-8000-000000000001',
            attended_on: '2026-06-10',
            title: 'Consulta fictícia',
            summary: 'Resumo visível no teste.'
          };
        if (sql.includes('professional_notes')) {
          record.professional_notes = 'Nota que só pode aparecer na área clínica.';
        }
        return { rows: [record] };
      }
      if (sql.includes('INSERT INTO patient_questionnaire_assignments')) {
        assignment = {
          id: values[0],
          patient_id: values[1],
          key: values[2],
          questionnaire_key: values[2],
          title: values[3],
          version: values[4],
          instructions: values[5],
          questions: JSON.parse(values[6]),
          status: 'available',
          answers: null,
          released_at: new Date('2026-06-01T12:00:00Z'),
          completed_at: null,
          reviewed_at: null
        };
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM patient_questionnaire_assignments') && sql.includes('WHERE id = $1 AND patient_id = $2')) {
        if (!assignment || assignment.id !== values[0] || assignment.patient_id !== values[1]) return { rows: [] };
        if (sql.includes('SELECT questions, status')) {
          return { rows: [{ questions: assignment.questions, status: assignment.status }] };
        }
        return { rows: [assignment] };
      }
      if (sql.includes('FROM patient_questionnaire_assignments') && sql.includes('WHERE patient_id = $1')) {
        if (!assignment || assignment.patient_id !== values[0]) return { rows: [] };
        if (sql.includes('questions, status, answers')) return { rows: [assignment] };
        return { rows: [assignment] };
      }
      if (sql.includes("SET answers = $3::jsonb")) {
        if (!assignment || assignment.id !== values[0] || assignment.patient_id !== values[1] ||
            assignment.status !== 'available' || assignment.answers !== null) {
          return { rows: [], rowCount: 0 };
        }
        assignment.answers = JSON.parse(values[2]);
        assignment.status = 'completed';
        assignment.completed_at = new Date('2026-06-01T12:05:00Z');
        return { rows: [{ id: assignment.id }], rowCount: 1 };
      }
      if (sql.includes('SET reviewed_at = NOW()')) {
        if (!assignment || assignment.id !== values[0] || assignment.patient_id !== values[1] ||
            assignment.status !== 'completed') {
          return { rows: [], rowCount: 0 };
        }
        assignment.reviewed_at = new Date('2026-06-01T13:00:00Z');
        return { rows: [{ id: assignment.id }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO patient_questionnaire_clinical_reviews')) {
        clinicalReviews.push({
          id: values[0],
          assignment_id: values[1],
          reviewer_clinic_account_id: values[2],
          raw_score: values[3],
          confirmed_raw_score: values[4],
          clinical_result: values[5],
          clinical_classification: values[6],
          reviewed_at: new Date('2026-06-01T13:00:00Z')
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('questionnaire_key AS key, title') && sql.includes('FROM patient_questionnaire_assignments')) {
        return { rows: assignment?.patient_id === values[0] ? [assignment] : [] };
      }
      throw new Error(`Unexpected SQL in portal test: ${sql}`);
    }
  };
  pool.connect = async () => ({ query: pool.query.bind(pool), release() {} });
  pool.auditEvents = auditEvents;
  pool.getPatientAccountDeactivated = () => patientAccountDeactivated;
  return pool;
}

async function startPortalServer(questionnaireKey) {
  const passwordHash = await hashPassword('fake-portal-test-password');
  const pool = createPortalPool(questionnaireKey);
  const app = createApp({
    pool,
    dummyPasswordHash: passwordHash,
    config: { nodeEnv: 'test', appOrigin: ORIGIN, secureCookies: false }
  });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    pool,
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    })
  };
}

function cookieFrom(response, name) {
  const value = response.headers.get('set-cookie');
  assert.ok(value, `Expected ${name} cookie.`);
  const cookie = value.split(';', 1)[0];
  assert.ok(cookie.startsWith(`${name}=`), `Expected ${name} cookie.`);
  return cookie;
}

async function issueCsrf(server, type) {
  const response = await fetch(`${server.url}/api/${type}/csrf`);
  assert.equal(response.status, 200);
  const { csrfToken } = await response.json();
  return { csrfToken, cookie: cookieFrom(response, type === 'clinic/auth' ? 'clinic_csrf' : 'paciente_csrf') };
}

test('patient dashboard and clinic release enforce session isolation and one-time questionnaire submission', async t => {
  const server = await startPortalServer();
  t.after(() => server.close());

  const deniedClinic = await fetch(`${server.url}/api/clinic/patients`);
  assert.equal(deniedClinic.status, 401);

  const patientCookie = `paciente_session=${PATIENT_TOKEN}`;
  const patientDashboard = await fetch(`${server.url}/api/patient/dashboard`, {
    headers: { Cookie: patientCookie },
    cache: 'no-store'
  });
  assert.equal(patientDashboard.status, 200);
  assert.equal(patientDashboard.headers.get('cache-control'), 'no-store');
  const dashboard = await patientDashboard.json();
  assert.equal(dashboard.records[0].professional_notes, undefined);
  const patientCsrf = await issueCsrf(server, 'auth');
  const correction = await fetch(`${server.url}/api/patient/profile/corrections`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': patientCsrf.csrfToken,
      Cookie: `${patientCookie}; ${patientCsrf.cookie}`
    },
    body: JSON.stringify({ field: 'phone', message: 'Solicito revisar o telefone cadastral fictício.' })
  });
  assert.equal(correction.status, 201);
  assert.equal((await fetch(`${server.url}/api/clinic/patients`, {
    headers: { Cookie: patientCookie }
  })).status, 401);

  const clinicCookie = `clinic_session=${CLINIC_TOKEN}`;
  const clinicCsrf = await issueCsrf(server, 'clinic/auth');
  const staffCookie = `clinic_session=${CLINIC_STAFF_TOKEN}`;
  const staffCreate = await fetch(`${server.url}/api/clinic/patients`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `${staffCookie}; ${clinicCsrf.cookie}`
    },
    body: JSON.stringify({ displayName: 'Paciente de Teste', email: 'novo@example.invalid' })
  });
  assert.equal(staffCreate.status, 401);

  const staffReset = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}/password-reset`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `${staffCookie}; ${clinicCsrf.cookie}`
    },
    body: '{}'
  });
  assert.equal(staffReset.status, 401);

  const release = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}/questionnaires`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `${clinicCookie}; ${clinicCsrf.cookie}`
    },
    body: JSON.stringify({ key: 'neuropsychological-assessment' })
  });
  const releaseBody = await release.json();
  assert.equal(release.status, 201, JSON.stringify(releaseBody));
  const { id: assignmentId } = releaseBody;

  const patientQuestionnaire = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}`, {
    headers: { Cookie: patientCookie }
  });
  assert.equal(patientQuestionnaire.status, 200);
  const questionnaire = (await patientQuestionnaire.json()).questionnaire;
  const answers = Object.fromEntries(questionnaire.questions.map(question => [
    question.id,
    question.options.at(-1).value
  ]));
  const submitOptions = {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': patientCsrf.csrfToken,
      Cookie: `${patientCookie}; ${patientCsrf.cookie}`
    }
  };

  const incomplete = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}/responses`, {
    ...submitOptions,
    body: JSON.stringify({ answers: {} })
  });
  assert.equal(incomplete.status, 400);

  const submitted = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}/responses`, {
    ...submitOptions,
    body: JSON.stringify({ answers })
  });
  assert.equal(submitted.status, 201);
  const savedAnswers = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}`, {
    headers: { Cookie: patientCookie }
  });
  assert.equal(savedAnswers.status, 200);
  assert.deepEqual((await savedAnswers.json()).questionnaire.answers, answers);
  const duplicate = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}/responses`, {
    ...submitOptions,
    body: JSON.stringify({ answers })
  });
  assert.equal(duplicate.status, 409);

  const otherPatient = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}`, {
    headers: { Cookie: `paciente_session=${OTHER_PATIENT_TOKEN}` }
  });
  assert.equal(otherPatient.status, 404);

  const staffUpdates = await fetch(`${server.url}/api/clinic/updates`, {
    headers: { Cookie: staffCookie }
  });
  assert.equal(staffUpdates.status, 401);
  const updates = await fetch(`${server.url}/api/clinic/updates`, {
    headers: { Cookie: clinicCookie }
  });
  assert.equal(updates.status, 200);
  const updatesBody = await updates.json();
  assert.equal(updatesBody.updates[0].assignment_id, assignmentId);
  assert.equal(updatesBody.total, 1);
  assert.equal('total_pending' in updatesBody.updates[0], false);

  const staffDetails = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}`, {
    headers: { Cookie: staffCookie }
  });
  assert.equal(staffDetails.status, 401);

  const clinicianDetails = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}`, {
    headers: { Cookie: clinicCookie }
  });
  assert.equal(clinicianDetails.status, 200);
  const detail = await clinicianDetails.json();
  assert.deepEqual(detail.questionnaires[0].answers, answers);
  assert.equal(detail.records[0].professional_notes, 'Nota que só pode aparecer na área clínica.');
  assert.equal(detail.correctionRequests[0].status, 'pending');
  assert.equal(detail.availableQuestionnaires.every(item => item.clinicalValidation.status === 'pending'), true);
  assert.equal(detail.availableQuestionnaires.every(item => item.clinicalValidation.automaticClassificationEnabled === false), true);
  assert.equal(detail.questionnaires[0].rawScore, 10);
  assert.equal(detail.questionnaires[0].clinicalReview, null);

  const staffReview = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}/questionnaires/${assignmentId}/review`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `${staffCookie}; ${clinicCsrf.cookie}`
    },
    body: '{}'
  });
  assert.equal(staffReview.status, 401);

  const reviewUrl = `${server.url}/api/clinic/patients/${PATIENT_ID}/questionnaires/${assignmentId}/review`;
  const reviewHeaders = {
    Origin: ORIGIN,
    'Content-Type': 'application/json',
    'X-CSRF-Token': clinicCsrf.csrfToken,
    Cookie: `${clinicCookie}; ${clinicCsrf.cookie}`
  };
  const incompleteReview = await fetch(reviewUrl, {
    method: 'POST',
    headers: reviewHeaders,
    body: '{}'
  });
  assert.equal(incompleteReview.status, 400);

  const incorrectScore = await fetch(reviewUrl, {
    method: 'POST',
    headers: reviewHeaders,
    body: JSON.stringify({
      confirmedRawScore: 9,
      clinicalResult: 'Resultado fictício confirmado pelo médico.',
      clinicalClassification: 'Classificação fictícia do teste.'
    })
  });
  assert.equal(incorrectScore.status, 400);

  const review = await fetch(reviewUrl, {
    method: 'POST',
    headers: reviewHeaders,
    body: JSON.stringify({
      confirmedRawScore: 10,
      clinicalResult: 'Resultado fictício confirmado pelo médico.',
      clinicalClassification: 'Classificação fictícia do teste.'
    })
  });
  assert.equal(review.status, 200);
  assert.deepEqual(await review.json(), { reviewed: true, rawScoreConfirmed: true });

  const confirmedDetails = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}`, {
    headers: { Cookie: clinicCookie }
  });
  const confirmedQuestionnaire = (await confirmedDetails.json()).questionnaires[0];
  assert.equal(confirmedQuestionnaire.clinicalReview.confirmedRawScore, 10);
  assert.equal(confirmedQuestionnaire.clinicalReview.clinicalResult, 'Resultado fictício confirmado pelo médico.');
  assert.equal(confirmedQuestionnaire.clinicalReview.clinicalClassification, 'Classificação fictícia do teste.');
  assert.equal(confirmedQuestionnaire.clinicalReviewHistory.length, 1);

  const patientResponseAfterReview = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}`, {
    headers: { Cookie: patientCookie }
  });
  const patientQuestionnaireAfterReview = (await patientResponseAfterReview.json()).questionnaire;
  assert.equal(patientQuestionnaireAfterReview.clinicalClassification, undefined);
  assert.equal(patientQuestionnaireAfterReview.clinicalResult, undefined);

  const staffDetailsAfterReview = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}`, {
    headers: { Cookie: staffCookie }
  });
  assert.equal(staffDetailsAfterReview.status, 401);

  const revisedReview = await fetch(reviewUrl, {
    method: 'POST',
    headers: reviewHeaders,
    body: JSON.stringify({
      confirmedRawScore: 10,
      clinicalResult: 'Resultado fictício revisado.',
      clinicalClassification: 'Classificação fictícia revisada.'
    })
  });
  assert.equal(revisedReview.status, 200);
  const reviewHistoryDetails = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}`, {
    headers: { Cookie: clinicCookie }
  });
  const reviewHistoryQuestionnaire = (await reviewHistoryDetails.json()).questionnaires[0];
  assert.equal(reviewHistoryQuestionnaire.clinicalReviewHistory.length, 2);
  assert.equal(reviewHistoryQuestionnaire.clinicalReview.clinicalClassification, 'Classificação fictícia revisada.');

  const reviewedUpdates = await fetch(`${server.url}/api/clinic/updates`, {
    headers: { Cookie: clinicCookie }
  });
  assert.deepEqual((await reviewedUpdates.json()).updates, []);

  const correctionReview = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}/corrections/${detail.correctionRequests[0].id}/review`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `${clinicCookie}; ${clinicCsrf.cookie}`
    },
    body: '{}'
  });
  assert.equal(correctionReview.status, 200);

  const deactivationUrl = `${server.url}/api/clinic/patients/${PATIENT_ID}/access-deactivation`;
  const staffDeactivation = await fetch(deactivationUrl, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `${staffCookie}; ${clinicCsrf.cookie}`
    },
    body: '{}'
  });
  assert.equal(staffDeactivation.status, 401);

  const deactivation = await fetch(deactivationUrl, {
    method: 'POST',
    headers: { ...reviewHeaders, 'X-Forwarded-For': '203.0.113.99' },
    body: '{}'
  });
  assert.equal(deactivation.status, 200);
  assert.equal((await deactivation.json()).deactivated, true);
  assert.equal(server.pool.getPatientAccountDeactivated(), true);
  const deactivationAudit = server.pool.auditEvents.find(event => event.action === 'clinic.patient_access_deactivated');
  assert.ok(/127\.0\.0\.1/.test(deactivationAudit.ipAddress));
  assert.doesNotMatch(deactivationAudit.ipAddress, /203\.0\.113\.99/);

  const deactivatedPatientSession = await fetch(`${server.url}/api/patient/dashboard`, {
    headers: { Cookie: patientCookie }
  });
  assert.equal(deactivatedPatientSession.status, 401);

  const clinicDetailsAfterDeactivation = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}`, {
    headers: { Cookie: clinicCookie }
  });
  const deactivatedProfile = (await clinicDetailsAfterDeactivation.json()).patient;
  assert.equal(deactivatedProfile.login_email, null);
  assert.ok(deactivatedProfile.access_disabled_at);

  const duplicateDeactivation = await fetch(deactivationUrl, {
    method: 'POST',
    headers: reviewHeaders,
    body: '{}'
  });
  assert.equal(duplicateDeactivation.status, 409);
});

test('a patient keeps at most 5 correction requests waiting, and each one is audited with its id', async t => {
  const server = await startPortalServer();
  t.after(() => server.close());
  const patientCookie = `paciente_session=${PATIENT_TOKEN}`;

  async function requestCorrection() {
    const csrf = await issueCsrf(server, 'auth');
    return fetch(`${server.url}/api/patient/profile/corrections`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf.csrfToken,
        Cookie: `${patientCookie}; ${csrf.cookie}`
      },
      body: JSON.stringify({ field: 'phone', message: 'Telefone novo fictício.' })
    });
  }

  for (let i = 0; i < 5; i += 1) assert.equal((await requestCorrection()).status, 201, `pedido ${i + 1}`);
  const blocked = await requestCorrection();
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /5 solicitações aguardando/);

  const audited = server.pool.auditEvents.filter(event => event.action === 'patient.profile_correction_requested');
  assert.equal(audited.length, 5, 'o pedido recusado não gera evento');
  const dashboard = await (await fetch(`${server.url}/api/patient/dashboard`, { headers: { Cookie: patientCookie } })).json();
  assert.deepEqual(
    audited.map(event => event.resourceId).sort(),
    dashboard.correctionRequests.map(request => request.id).sort()
  );
});

test('unscored questionnaire requires a manual clinician result without a numeric score', async t => {
  const server = await startPortalServer('maciel-qsm-1');
  t.after(() => server.close());

  const patientCookie = `paciente_session=${PATIENT_TOKEN}`;
  const clinicCookie = `clinic_session=${CLINIC_TOKEN}`;
  const clinicCsrf = await issueCsrf(server, 'clinic/auth');
  const release = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}/questionnaires`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `${clinicCookie}; ${clinicCsrf.cookie}`
    },
    body: JSON.stringify({ key: 'maciel-qsm-1' })
  });
  assert.equal(release.status, 201);
  const { id: assignmentId } = await release.json();

  const patientQuestionnaire = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}`, {
    headers: { Cookie: patientCookie }
  });
  const questionnaire = (await patientQuestionnaire.json()).questionnaire;
  const answers = Object.fromEntries(questionnaire.questions.map(question => [
    question.id,
    question.options.at(-1).value
  ]));
  const patientCsrf = await issueCsrf(server, 'auth');
  const submit = await fetch(`${server.url}/api/patient/questionnaires/${assignmentId}/responses`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': patientCsrf.csrfToken,
      Cookie: `${patientCookie}; ${patientCsrf.cookie}`
    },
    body: JSON.stringify({ answers })
  });
  assert.equal(submit.status, 201);

  const reviewUrl = `${server.url}/api/clinic/patients/${PATIENT_ID}/questionnaires/${assignmentId}/review`;
  const reviewHeaders = {
    Origin: ORIGIN,
    'Content-Type': 'application/json',
    'X-CSRF-Token': clinicCsrf.csrfToken,
    Cookie: `${clinicCookie}; ${clinicCsrf.cookie}`
  };
  const invalidNumericScore = await fetch(reviewUrl, {
    method: 'POST',
    headers: reviewHeaders,
    body: JSON.stringify({
      confirmedRawScore: 0,
      clinicalResult: 'Resultado fictício.',
      clinicalClassification: 'Classificação fictícia.'
    })
  });
  assert.equal(invalidNumericScore.status, 400);

  const review = await fetch(reviewUrl, {
    method: 'POST',
    headers: reviewHeaders,
    body: JSON.stringify({
      confirmedRawScore: null,
      clinicalResult: 'Resultado manual fictício.',
      clinicalClassification: 'Classificação manual fictícia.'
    })
  });
  assert.equal(review.status, 200);

  const details = await fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}`, {
    headers: { Cookie: clinicCookie }
  });
  const completedAssignment = (await details.json()).questionnaires[0];
  assert.equal(completedAssignment.rawScore, null);
  assert.equal(completedAssignment.clinicalReview.confirmedRawScore, null);
  assert.equal(completedAssignment.clinicalReview.clinicalClassification, 'Classificação manual fictícia.');
});

test('patient questionnaire routes answer 404 for malformed assignment ids', async t => {
  const server = await startPortalServer();
  t.after(() => server.close());
  const query = server.pool.query.bind(server.pool);
  // Imita o Postgres: um valor que não é UUID numa coluna uuid gera 22P02.
  server.pool.query = async (sql, values = []) => {
    if (sql.includes('patient_questionnaire_assignments') && values.includes('nao-e-um-uuid')) {
      throw Object.assign(new Error('invalid input syntax for type uuid'), { code: '22P02' });
    }
    return query(sql, values);
  };

  const patientCookie = `paciente_session=${PATIENT_TOKEN}`;
  const read = await fetch(`${server.url}/api/patient/questionnaires/nao-e-um-uuid`, {
    headers: { Cookie: patientCookie }
  });
  assert.equal(read.status, 404);

  const patientCsrf = await issueCsrf(server, 'auth');
  const submit = await fetch(`${server.url}/api/patient/questionnaires/nao-e-um-uuid/responses`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': patientCsrf.csrfToken,
      Cookie: `${patientCookie}; ${patientCsrf.cookie}`
    },
    body: JSON.stringify({ answers: {} })
  });
  assert.equal(submit.status, 404);

  const anonymous = await fetch(`${server.url}/api/patient/questionnaires/nao-e-um-uuid`);
  assert.equal(anonymous.status, 401);
});

test('only a dentist session reaches the clinic routes; other clinic accounts get 401 and no audit event', async t => {
  const server = await startPortalServer();
  t.after(() => server.close());
  const clinicCsrf = await issueCsrf(server, 'clinic/auth');
  const asStaff = (method, path, body = {}) => fetch(`${server.url}/api/clinic/patients/${PATIENT_ID}${path}`, {
    method,
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-CSRF-Token': clinicCsrf.csrfToken,
      Cookie: `clinic_session=${CLINIC_STAFF_TOKEN}; ${clinicCsrf.cookie}`
    },
    body: JSON.stringify(body)
  });
  const auditCount = server.pool.auditEvents.length;

  for (const [method, path, body] of [
    ['PATCH', '', { displayName: 'Nome Alterado' }],
    ['POST', '/steps', { title: 'Etapa', summary: 'Resumo' }],
    ['POST', '/questionnaires', { key: 'neuropsychological-assessment' }],
    ['POST', '/records', { attendedOn: '2026-06-01', title: 'Consulta', summary: 'Resumo.' }]
  ]) {
    const response = await asStaff(method, path, body);
    assert.equal(response.status, 401, `${method} ${path}`);
  }
  assert.equal(server.pool.auditEvents.length, auditCount);
});

test('a database failure during session lookup returns the route message as JSON', async t => {
  const server = await startPortalServer();
  t.after(() => server.close());
  server.pool.query = async () => {
    throw new Error('banco indisponível');
  };
  const silenced = t.mock.method(console, 'error', () => {});

  const clinicList = await fetch(`${server.url}/api/clinic/patients`, {
    headers: { Cookie: `clinic_session=${CLINIC_TOKEN}` }
  });
  assert.equal(clinicList.status, 500);
  assert.deepEqual(await clinicList.json(), { error: 'Não foi possível carregar a lista agora.' });

  const dashboard = await fetch(`${server.url}/api/patient/dashboard`, {
    headers: { Cookie: `paciente_session=${PATIENT_TOKEN}` }
  });
  assert.equal(dashboard.status, 500);
  assert.deepEqual(await dashboard.json(), { error: 'Não foi possível carregar suas informações agora.' });
  assert.deepEqual(silenced.mock.calls.map(call => call.arguments[0]), [
    'Falha ao carregar a lista clínica de pacientes.',
    'Falha ao carregar o painel do paciente.'
  ]);
});
