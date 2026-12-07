'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { QUESTIONS, calculateRawScore, validateAnswers } = require('../backend/questionnaires');

test('questionnaire catalog contains the three forms provided for this workflow', () => {
  assert.equal(QUESTIONS.length, 3);
  assert.deepEqual(QUESTIONS.map(item => item.questions.length), [12, 10, 10]);
  assert.ok(QUESTIONS.every(item => item.version === 1 && item.questions.length > 0));
});

test('answer validation requires every question and only values offered by that form', () => {
  const questionnaire = QUESTIONS[0];
  const validAnswers = Object.fromEntries(questionnaire.questions.map(question => [question.id, 'no']));
  assert.equal(validateAnswers(questionnaire.questions, validAnswers), true);

  const missingAnswer = { ...validAnswers };
  delete missingAnswer[questionnaire.questions[0].id];
  assert.equal(validateAnswers(questionnaire.questions, missingAnswer), false);

  assert.equal(validateAnswers(questionnaire.questions, { ...validAnswers, unexpected: 'yes' }), false);
  assert.equal(validateAnswers(questionnaire.questions, {
    ...validAnswers,
    [questionnaire.questions[0].id]: 'sometimes'
  }), false);
  assert.equal(validateAnswers(questionnaire.questions, []), false);
});

test('numeric questionnaire choices retain numeric answer values', () => {
  const questionnaire = QUESTIONS.find(item => item.key === 'neuropsychological-assessment');
  const answers = Object.fromEntries(questionnaire.questions.map(question => [question.id, 5]));
  assert.equal(validateAnswers(questionnaire.questions, answers), true);
  assert.equal(validateAnswers(questionnaire.questions, {
    ...answers,
    [questionnaire.questions[0].id]: '5'
  }), false);
});

test('raw clinical scores follow only the supplied Lipp and stress-anxiety sums', () => {
  const lipp = QUESTIONS.find(item => item.key === 'lipp-stress');
  const lippAnswers = Object.fromEntries(lipp.questions.map((question, index) => [
    question.id,
    index < 8 ? 'yes' : 'no'
  ]));
  assert.equal(calculateRawScore(lipp.key, lippAnswers), 8);

  const stress = QUESTIONS.find(item => item.key === 'neuropsychological-assessment');
  const stressAnswers = Object.fromEntries(stress.questions.map((question, index) => [
    question.id,
    [1, 3, 5][index % 3]
  ]));
  assert.equal(calculateRawScore(stress.key, stressAnswers), 28);
  assert.equal(calculateRawScore('maciel-qsm-1', {}), null);
});

test('raw scores use the released question snapshot and matching version', () => {
  const lipp = QUESTIONS.find(item => item.key === 'lipp-stress');
  const questionSnapshot = [lipp.questions[0]];
  const answers = { [questionSnapshot[0].id]: 'yes' };

  assert.equal(calculateRawScore(lipp.key, answers, questionSnapshot, lipp.version), 1);
  assert.equal(calculateRawScore(lipp.key, answers, questionSnapshot, lipp.version + 1), null);
});
