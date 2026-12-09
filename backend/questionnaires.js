'use strict';

const yesNo = [
  { value: 'yes', label: 'Sim' },
  { value: 'no', label: 'Não' }
];

const yesNoSometimes = [
  ...yesNo,
  { value: 'sometimes', label: 'Às vezes' }
];

const QUESTIONS = [
  {
    key: 'lipp-stress',
    title: 'Questionário de Estresse Lipp',
    version: 1,
    clinicalValidation: {
      status: 'pending',
      rawScoreEnabled: true,
      notes: [
        'Soma bruta: 1 ponto por resposta SIM.',
        'O documento informa faixas 0, 1–3, 4–8 e 8–12: a pontuação 8 aparece em duas faixas. A interpretação por faixa está desativada até o dentista definir o limite.'
      ]
    },
    instructions: 'Marque Sim ou Não, com base nas últimas semanas. Instrumento atribuído no documento fornecido à psicóloga Marilda Lipp.',
    questions: [
      ['muscle-tension', 'Tensão muscular (ex.: aperto de mandíbula, dor na nuca).'],
      ['stomach-acidity', 'Hiperacidez estomacal (azia) sem causa aparente.'],
      ['forgetfulness', 'Esquecimento de coisas corriqueiras (ex.: um número de telefone que usa com frequência ou onde colocou a chave).'],
      ['irritability', 'Irritabilidade excessiva.'],
      ['want-to-disappear', 'Ter vontade “de sumir”.'],
      ['incompetence', 'Sensação de incompetência, de que não vai conseguir lidar com o que está ocorrendo.'],
      ['repetitive-thoughts', 'Pensar em um só assunto ou repetir o mesmo assunto.'],
      ['anxiety', 'Ansiedade.'],
      ['sleep-disorder', 'Distúrbio do sono ou dormir de mais ou de menos.'],
      ['morning-fatigue', 'Cansaço ao acordar.'],
      ['below-usual-performance', 'Trabalhar com um nível de competência abaixo do seu normal.'],
      ['nothing-worthwhile', 'Ter a sensação de que nada mais vale a pena.']
    ].map(([id, prompt]) => ({ id, prompt, type: 'single', options: yesNo }))
  },
  {
    key: 'neuropsychological-assessment',
    title: 'Questionário de Avaliação Neuropsicológica — Adulto e Infantil',
    version: 1,
    clinicalValidation: {
      status: 'pending',
      rawScoreEnabled: true,
      notes: [
        'Soma bruta: some os valores 1, 3 ou 5 selecionados nos 10 itens.',
        'As faixas impressas se sobrepõem nos limites 10, 20, 30 e 40. A interpretação por faixa está desativada até o dentista definir como tratar esses limites.'
      ]
    },
    instructions: 'Pontue a tabela com base nas últimas duas semanas.',
    questions: [
      ['physical-fatigue', 'Cansaço físico ao final do dia.'],
      ['worry', 'Preocupação com tarefas e compromissos.'],
      ['sleep', 'Insônia, sono alterado ou incompleto.'],
      ['concentration', 'Falta de concentração em assuntos ou tarefas.'],
      ['unfinished-tasks', 'Não concluir assuntos ou tarefas.'],
      ['insecurity', 'Sentimento de insegurança, receios e preocupações com o futuro.'],
      ['digestion', 'Problemas digestivos e de alimentação.'],
      ['physical-symptoms', 'Dores de cabeça, mal-estar, tontura e problemas de visão.'],
      ['negative-thoughts', 'Pensamentos negativos e desconfianças.'],
      ['low-motivation', 'Perda de energia, de motivação ou desinteresse geral.']
    ].map(([id, prompt]) => ({
      id,
      prompt,
      type: 'single',
      options: [
        { value: 5, label: 'Frequentemente — 5 pontos' },
        { value: 3, label: 'Regularmente — 3 pontos' },
        { value: 1, label: 'Raramente — 1 ponto' }
      ]
    }))
  },
  {
    key: 'maciel-qsm-1',
    title: 'Questionário Simplificado Maciel I (QSM-DS-GB) — Grau de Bruxismo — Adaptação ZEAL',
    version: 1,
    clinicalValidation: {
      status: 'pending',
      rawScoreEnabled: false,
      scoreEnabled: false,
      notes: [
        'Nove itens SIM/NÃO/ÀS VEZES permitem até 90 pontos; a décima pergunta mede intensidade de 0 a 10, mas a fórmula de inclusão não está definida no documento.',
        'As faixas 0–15, 20–40, 45–65 e 70–100 deixam intervalos sem classificação.',
        'O documento mostra opções de intensidade 1–10 apesar de instruir escala 0–10. Confirmar autoria, adaptação e regra de pontuação.'
      ]
    },
    instructions: 'Marque Sim, Não ou Às vezes. Na última questão, indique a intensidade de 0 a 10.',
    questions: [
      ['head-face-neck-pain', 'Com frequência você reclama de dor de cabeça, na face, no pescoço ou nos ombros?'],
      ['morning-face-discomfort', 'Sente cansaço ou algum tipo de desconforto na face ao acordar?'],
      ['sleep-difficulty', 'Tem dificuldade para dormir? Sono agitado e/ou leve.'],
      ['sleep-medication', 'Usa algum medicamento para dormir?'],
      ['clenching-grinding', 'Você tem o hábito de apertar ou ranger os dentes?'],
      ['stimulants', 'Você tem o hábito de consumir café, tabaco ou outro estimulante?'],
      ['gluten-lactose', 'Hábito de consumir derivados de glúten e/ou lactose (ex.: pão, leite etc.).'],
      ['screen-use', 'Você assiste muita TV e/ou fica no celular, computador ou tablets com frequência?'],
      ['hypertension-weight-medication', 'Você é hipertenso, tem sobrepeso ou usa medicamentos para emagrecer?']
    ].map(([id, prompt]) => ({ id, prompt, type: 'single', options: yesNoSometimes })).concat([
      {
        id: 'tension-intensity',
        prompt: 'Você se considera uma pessoa tensa, nervosa ou ansiosa? Indique o grau de intensidade.',
        type: 'single',
        options: Array.from({ length: 11 }, (_, value) => ({ value, label: String(value) }))
      }
    ])
  }
];

const QUESTIONNAIRE_BY_KEY = new Map(QUESTIONS.map(questionnaire => [questionnaire.key, questionnaire]));

function calculateRawScore(questionnaireKey, answers, questionSnapshot, version) {
  const questionnaire = QUESTIONNAIRE_BY_KEY.get(questionnaireKey);
  const questions = Array.isArray(questionSnapshot) ? questionSnapshot : questionnaire?.questions;
  const scoringVersion = version ?? questionnaire?.version;
  if (!questionnaire || questionnaire.version !== scoringVersion ||
      !validateAnswers(questions, answers)) return null;

  if (questionnaireKey === 'lipp-stress') {
    return questions.filter(question => answers[question.id] === 'yes').length;
  }

  if (questionnaireKey === 'neuropsychological-assessment') {
    return questions.reduce((total, question) => total + answers[question.id], 0);
  }

  return null;
}

function validateAnswers(questions, answers) {
  if (!Array.isArray(questions) || !answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return false;
  }

  const expectedIds = new Set(questions.map(question => question.id));
  const answerIds = Object.keys(answers);
  if (answerIds.length !== expectedIds.size || answerIds.some(id => !expectedIds.has(id))) {
    return false;
  }

  return questions.every(question =>
    question.options.some(option => option.value === answers[question.id])
  );
}

module.exports = {
  QUESTIONS,
  QUESTIONNAIRE_BY_KEY,
  calculateRawScore,
  questionnaireClinicalValidation: QUESTIONS.map(({ key, title, version, clinicalValidation }) => ({
    key,
    title,
    version,
    ...clinicalValidation
  })),
  validateAnswers
};
