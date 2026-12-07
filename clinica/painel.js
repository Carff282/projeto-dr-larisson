'use strict';

document.addEventListener('DOMContentLoaded', async () => {
  const status = document.getElementById('clinic-status');
  const select = document.getElementById('patient-select');
  const workspace = document.getElementById('clinic-workspace');
  const logoutButton = document.getElementById('clinic-logout');
  const credentialDialog = document.getElementById('access-credential-dialog');
  const updatesSection = document.getElementById('clinic-updates');
  const updatesList = document.getElementById('clinic-updates-list');
  if (!status || !select || !workspace || !logoutButton || !credentialDialog) return;

  let patientId = '';
  let pendingAssignmentToOpen = '';

  function makeElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showStatus(node, message, state = '') {
    node.textContent = message;
    if (state) node.dataset.state = state;
    else delete node.dataset.state;
  }

  function formatDate(value) {
    if (!value) return 'Não informado';
    return new Intl.DateTimeFormat('pt-BR').format(new Date(`${String(value).slice(0, 10)}T00:00:00`));
  }

  async function getCsrfToken() {
    const response = await fetch('/api/clinic/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Não foi possível iniciar uma sessão segura.');
    const result = await response.json();
    if (typeof result.csrfToken !== 'string') throw new Error('Não foi possível iniciar uma sessão segura.');
    return result.csrfToken;
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json', ...options.headers },
      ...options
    });
    if (response.status === 401) {
      window.location.replace('/clinica/');
      throw new Error('Sua sessão clínica expirou. Entre novamente.');
    }
    return response;
  }

  async function mutate(url, method, body) {
    const csrfToken = await getCsrfToken();
    const response = await request(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(body)
    });
    const result = response.status === 204 ? {} : await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível salvar as alterações.');
    return result;
  }

  function addStatusOptions(selectNode, selectedValue) {
    const options = [
      ['pending', 'Próxima etapa'],
      ['in_progress', 'Em andamento'],
      ['completed', 'Concluída']
    ];
    for (const [value, label] of options) {
      const option = makeElement('option', '', label);
      option.value = value;
      option.selected = selectedValue === value;
      selectNode.append(option);
    }
  }

  function renderPatient(data) {
    document.getElementById('patient-display-name').value = data.patient.display_name || '';
    document.getElementById('patient-birth-date').value = data.patient.birth_date
      ? String(data.patient.birth_date).slice(0, 10)
      : '';
    document.getElementById('patient-phone').value = data.patient.phone || '';
    document.getElementById('patient-contact-email').value = data.patient.contact_email || '';
    document.getElementById('patient-access-status').textContent = data.patient.access_disabled_at
      ? `Acesso ao portal desativado em ${formatDate(data.patient.access_disabled_at)}. O histórico clínico foi preservado.`
      : `Acesso ao portal ativo: ${data.patient.login_email}.`;
    document.getElementById('deactivate-patient-access').disabled = Boolean(data.patient.access_disabled_at);
    document.getElementById('patient-demo-label').textContent = data.patient.is_demo
      ? `Conta de demonstração${data.patient.login_email ? ` — acesso: ${data.patient.login_email}` : ''}`
      : data.patient.login_email ? `Acesso: ${data.patient.login_email}` : 'Acesso ao portal desativado.';

    renderSteps(data.steps);
    renderRecords(data.records);
    renderQuestionnaires(data.questionnaires, data.canReviewQuestionnaires);
    renderCorrectionRequests(data.correctionRequests);
    renderQuestionnaireOptions(data.availableQuestionnaires);
  }

  function renderSteps(steps) {
    const list = document.getElementById('clinic-steps');
    list.replaceChildren();
    if (!steps.length) {
      list.append(makeElement('li', 'portal-empty', 'Nenhuma etapa cadastrada.'));
      return;
    }
    for (const step of steps) {
      const item = makeElement('li', 'portal-timeline-item');
      const heading = makeElement('div', 'portal-timeline-heading');
      heading.append(makeElement('h3', '', step.title));
      item.append(heading, makeElement('p', '', step.summary));
      if (step.target_date) item.append(makeElement('small', 'portal-muted', `Data prevista: ${formatDate(step.target_date)}`));

      const controls = makeElement('div', 'portal-inline-form');
      const label = makeElement('label', 'portal-sr-only', `Situação de ${step.title}`);
      const statusSelect = makeElement('select');
      statusSelect.setAttribute('aria-label', `Situação de ${step.title}`);
      addStatusOptions(statusSelect, step.status);
      const save = makeElement('button', 'portal-button portal-button--compact', 'Atualizar');
      save.type = 'button';
      save.addEventListener('click', async () => {
        save.disabled = true;
        try {
          await mutate(`/api/clinic/patients/${encodeURIComponent(patientId)}/steps/${encodeURIComponent(step.id)}`, 'PATCH', {
            status: statusSelect.value
          });
          await loadPatient();
          showStatus(status, 'Etapa atualizada.', 'success');
        } catch (error) {
          showStatus(status, error.message, 'error');
          save.disabled = false;
        }
      });
      label.append(statusSelect);
      controls.append(label, save);
      item.append(controls);
      list.append(item);
    }
  }

  function renderRecords(records) {
    const list = document.getElementById('clinic-records');
    list.replaceChildren();
    if (!records.length) {
      list.append(makeElement('li', 'portal-empty', 'Nenhum atendimento cadastrado.'));
      return;
    }
    for (const record of records) {
      const item = makeElement('li', 'portal-timeline-item');
      item.append(
        makeElement('small', 'portal-muted', formatDate(record.attended_on)),
        makeElement('h3', '', record.title),
        makeElement('p', '', record.summary)
      );
      if (record.professional_notes) {
        const details = makeElement('details', 'portal-private-notes');
        details.append(
          makeElement('summary', '', 'Observação profissional (somente equipe)'),
          makeElement('p', '', record.professional_notes)
        );
        item.append(details);
      }
      list.append(item);
    }
  }

  function renderQuestionnaires(assignments, canReviewQuestionnaires) {
    const list = document.getElementById('clinic-questionnaire-list');
    list.replaceChildren();
    if (!assignments.length) {
      list.append(makeElement('p', 'portal-empty', 'Nenhum questionário liberado.'));
      return;
    }

    for (const assignment of assignments) {
      const card = makeElement('article', 'portal-panel portal-clinic-questionnaire');
      const heading = makeElement('div', 'portal-timeline-heading');
      heading.append(
        makeElement('h3', '', assignment.title),
        makeElement('span', `portal-badge portal-badge--${assignment.status === 'completed' ? 'completed' : 'in_progress'}`,
          assignment.status === 'completed' ? 'Respondido' : 'Aguardando resposta')
      );
      card.append(heading, makeElement('p', 'portal-muted', `Disponibilizado em ${formatDate(assignment.released_at)}`));

      if (assignment.status === 'completed' && canReviewQuestionnaires) {
        const details = makeElement('details', 'portal-response-details');
        const summary = makeElement('summary', '', `Ver respostas — ${formatDate(assignment.completed_at)}`);
        details.open = assignment.id === pendingAssignmentToOpen;
        const answers = makeElement('ol', 'portal-answer-review');
        for (const question of assignment.questions) {
          const item = makeElement('li');
          const answer = assignment.answers?.[question.id];
          const option = question.options.find(candidate => candidate.value === answer);
          item.append(
            makeElement('strong', '', question.prompt),
            makeElement('span', '', option?.label || 'Resposta não identificada')
          );
          answers.append(item);
        }
        details.append(summary, answers);
        card.append(details);
        if (assignment.rawScore !== null) {
          card.append(makeElement('p', 'portal-score-summary',
            `Pré-soma automática: ${assignment.rawScore}. Ela é auxiliar e não define diagnóstico nem classificação.`));
        }

        if (assignment.clinicalReview) {
          const decision = makeElement('section', 'portal-clinical-decision');
          decision.setAttribute('aria-label', 'Última decisão médica');
          decision.append(
            makeElement('h4', '', 'Última confirmação médica'),
            makeElement('small', 'portal-muted',
              `Registrada por ${assignment.clinicalReview.reviewerName} em ${formatDate(assignment.clinicalReview.reviewedAt)}`)
          );
          if (assignment.clinicalReview.confirmedRawScore !== null) {
            decision.append(makeElement('p', '', `Pré-soma confirmada: ${assignment.clinicalReview.confirmedRawScore}`));
          } else {
            decision.append(makeElement('p', '', 'Sem pré-soma automática para este questionário.'));
          }
          decision.append(
            makeElement('p', '', `Resultado confirmado: ${assignment.clinicalReview.clinicalResult}`),
            makeElement('p', '', `Classificação clínica: ${assignment.clinicalReview.clinicalClassification}`)
          );
          card.append(decision);
          const previousReviews = (assignment.clinicalReviewHistory || []).slice(1);
          if (previousReviews.length) {
            const history = makeElement('details', 'portal-response-details');
            history.append(makeElement('summary', '', `Revisões anteriores (${previousReviews.length})`));
            const entries = makeElement('ol', 'portal-answer-review');
            for (const review of previousReviews) {
              const entry = makeElement('li');
              entry.append(
                makeElement('small', 'portal-muted',
                  `Registrada por ${review.reviewerName} em ${formatDate(review.reviewedAt)}`),
                makeElement('p', '', `Resultado confirmado: ${review.clinicalResult}`),
                makeElement('p', '', `Classificação clínica: ${review.clinicalClassification}`)
              );
              if (review.confirmedRawScore !== null) {
                entry.append(makeElement('p', '', `Pré-soma confirmada: ${review.confirmedRawScore}`));
              }
              entries.append(entry);
            }
            history.append(entries);
            card.append(history);
          }
        } else if (assignment.reviewed_at) {
          card.append(makeElement('p', 'portal-notice',
            'Há uma revisão anterior sem resultado e classificação registrados. Registre uma nova confirmação para completar o fluxo.'));
        }

        const form = makeElement('form', 'portal-panel portal-form-grid portal-clinical-review-form');
        const formTitle = makeElement('h4', '', assignment.clinicalReview
          ? 'Registrar nova confirmação médica'
          : 'Confirmar resultado e classificação');
        form.append(formTitle);
        if (assignment.rawScore !== null) {
          const confirmation = makeElement('div', 'portal-field');
          const checkbox = makeElement('input');
          checkbox.type = 'checkbox';
          checkbox.name = 'confirmRawScore';
          checkbox.required = true;
          checkbox.value = 'confirmed';
          const label = makeElement('label');
          label.append(checkbox, document.createTextNode(` Conferi a pré-soma de ${assignment.rawScore}.`));
          confirmation.append(label);
          form.append(confirmation);
        } else {
          form.append(makeElement('p', 'portal-muted',
            'Este formulário não possui pré-soma automática. Registre o resultado manualmente, sem cálculo automático.'));
        }

        const resultField = makeElement('div', 'portal-field');
        const resultLabel = makeElement('label', '', 'Resultado confirmado pelo médico');
        const resultInput = makeElement('textarea');
        resultInput.name = 'clinicalResult';
        resultInput.rows = 3;
        resultInput.maxLength = 1000;
        resultInput.required = true;
        resultLabel.append(resultInput);
        resultField.append(resultLabel);

        const classificationField = makeElement('div', 'portal-field');
        const classificationLabel = makeElement('label', '', 'Classificação para o tratamento (definida pelo médico)');
        const classificationInput = makeElement('textarea');
        classificationInput.name = 'clinicalClassification';
        classificationInput.rows = 2;
        classificationInput.maxLength = 240;
        classificationInput.required = true;
        classificationLabel.append(classificationInput);
        classificationField.append(classificationLabel);

        const formStatus = makeElement('p', 'portal-status');
        formStatus.setAttribute('role', 'status');
        formStatus.setAttribute('aria-live', 'polite');
        const submit = makeElement('button', 'portal-button portal-button--compact',
          assignment.clinicalReview ? 'Registrar nova revisão' : 'Registrar confirmação médica');
        submit.type = 'submit';
        form.append(resultField, classificationField, formStatus, submit);
        form.addEventListener('submit', async event => {
          event.preventDefault();
          if (!form.reportValidity()) return;
          submit.disabled = true;
          try {
            await mutate(
              `/api/clinic/patients/${encodeURIComponent(patientId)}/questionnaires/${encodeURIComponent(assignment.id)}/review`,
              'POST',
              {
                confirmedRawScore: assignment.rawScore,
                clinicalResult: resultInput.value,
                clinicalClassification: classificationInput.value
              }
            );
            await loadPatient();
            showStatus(status, 'Confirmação médica registrada.', 'success');
          } catch (error) {
            showStatus(formStatus, error.message, 'error');
            submit.disabled = false;
          }
        });

        if (assignment.clinicalReview || assignment.reviewed_at) {
          const updateDetails = makeElement('details', 'portal-response-details');
          updateDetails.append(makeElement('summary', '', 'Registrar uma nova revisão'));
          updateDetails.append(form);
          card.append(updateDetails);
        } else {
          card.append(form);
        }
      } else if (assignment.status === 'completed') {
        card.append(makeElement('p', 'portal-muted', 'Resposta recebida. A revisão do conteúdo é restrita ao médico responsável.'));
      }
      list.append(card);
    }
    pendingAssignmentToOpen = '';
  }

  function renderUpdates(updates) {
    if (!updatesSection || !updatesList) return;
    updatesList.replaceChildren();
    if (!updates.length) {
      updatesList.append(makeElement('li', 'portal-empty', 'Nenhuma resposta aguardando revisão.'));
      return;
    }

    for (const update of updates) {
      const item = makeElement('li', 'portal-timeline-item');
      const heading = makeElement('div', 'portal-timeline-heading');
      heading.append(
        makeElement('h3', '', update.patient_name),
        makeElement('span', 'portal-badge portal-badge--pending', 'Nova resposta')
      );
      item.append(
        heading,
        makeElement('p', '', update.title),
        makeElement('small', 'portal-muted', `Enviada em ${formatDate(update.completed_at)}`)
      );
      if (update.is_demo) item.append(makeElement('small', 'portal-muted', 'Paciente de demonstração'));
      const open = makeElement('button', 'portal-button portal-button--compact', 'Ver respostas');
      open.type = 'button';
      open.addEventListener('click', async () => {
        pendingAssignmentToOpen = update.assignment_id;
        select.value = update.patient_id;
        patientId = update.patient_id;
        workspace.hidden = false;
        try {
          await loadPatient();
          document.getElementById('clinic-questionnaire-list').scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (error) {
          showStatus(status, error.message, 'error');
        }
      });
      item.append(open);
      updatesList.append(item);
    }
  }

  async function loadUpdates() {
    if (!updatesSection || updatesSection.hidden) return;
    const response = await request('/api/clinic/updates');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar as atualizações.');
    renderUpdates(result.updates);
  }

  function renderQuestionnaireOptions(questionnaires) {
    const selectNode = document.getElementById('questionnaire-choice');
    selectNode.replaceChildren();
    for (const questionnaire of questionnaires) {
      const option = makeElement('option', '', questionnaire.title);
      option.value = questionnaire.key;
      selectNode.append(option);
    }
    renderClinicalValidation(questionnaires);
    selectNode.onchange = () => renderClinicalValidation(questionnaires);
  }

  function renderClinicalValidation(questionnaires) {
    const selected = questionnaires.find(item => item.key === document.getElementById('questionnaire-choice').value);
    const notice = document.getElementById('questionnaire-validation');
    notice.replaceChildren();
    if (!selected) return;
    notice.append(
      makeElement('strong', '', selected.clinicalValidation.rawScoreEnabled
        ? 'Soma bruta disponível apenas para revisão médica.'
        : 'Soma bruta ainda não configurada.'),
      makeElement('p', '', 'O sistema não interpreta nem classifica automaticamente. Depois de revisar as respostas, o médico confirma o resultado e registra a classificação para o tratamento.')
    );
    const notes = makeElement('ul');
    for (const note of selected.clinicalValidation.notes) notes.append(makeElement('li', '', note));
    notice.append(notes);
  }

  function renderCorrectionRequests(requests = []) {
    const list = document.getElementById('clinic-corrections');
    list.replaceChildren();
    const labels = {
      display_name: 'Nome',
      birth_date: 'Data de nascimento',
      phone: 'Telefone',
      contact_email: 'E-mail de contato'
    };
    if (!requests.length) {
      list.append(makeElement('p', 'portal-empty', 'Nenhuma solicitação de correção cadastral.'));
      return;
    }

    for (const request of requests) {
      const card = makeElement('article', 'portal-panel portal-clinic-questionnaire');
      const heading = makeElement('div', 'portal-timeline-heading');
      heading.append(
        makeElement('h3', '', labels[request.requested_field] || 'Dado cadastral'),
        makeElement('span', `portal-badge portal-badge--${request.status === 'reviewed' ? 'completed' : 'pending'}`,
          request.status === 'reviewed' ? 'Analisada' : 'Pendente')
      );
      card.append(
        heading,
        makeElement('p', '', request.message),
        makeElement('small', 'portal-muted', `Enviada em ${formatDate(request.created_at)}`)
      );
      if (request.status === 'pending') {
        const reviewed = makeElement('button', 'portal-button portal-button--compact', 'Marcar como analisada');
        reviewed.type = 'button';
        reviewed.addEventListener('click', async () => {
          reviewed.disabled = true;
          try {
            await mutate(
              `/api/clinic/patients/${encodeURIComponent(patientId)}/corrections/${encodeURIComponent(request.id)}/review`,
              'POST',
              {}
            );
            await loadPatient();
            showStatus(status, 'Solicitação marcada como analisada.', 'success');
          } catch (error) {
            showStatus(status, error.message, 'error');
            reviewed.disabled = false;
          }
        });
        card.append(reviewed);
      }
      list.append(card);
    }
  }

  async function loadPatient() {
    if (!patientId) return;
    const response = await request(`/api/clinic/patients/${encodeURIComponent(patientId)}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o paciente.');
    renderPatient(result);
    await loadUpdates();
  }

  async function loadPatients(preferredPatientId = '') {
    const response = await request('/api/clinic/patients');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar a lista de pacientes.');
    const placeholder = select.querySelector('option');
    select.replaceChildren(placeholder);
    for (const patient of result.patients) {
      const option = makeElement('option', '', patient.is_demo
        ? `${patient.display_name} — demonstração${patient.disabled_at ? ' — acesso desativado' : ''}`
        : `${patient.display_name}${patient.disabled_at ? ' — acesso desativado' : ''}`);
      option.value = patient.id;
      select.append(option);
    }
    const preferredPatient = result.patients.find(patient => patient.id === preferredPatientId);
    const demoPatient = result.patients.find(patient => patient.is_demo);
    const selectedPatient = preferredPatient || demoPatient;
    if (selectedPatient) {
      select.value = selectedPatient.id;
      patientId = selectedPatient.id;
      workspace.hidden = false;
      await loadPatient();
    } else {
      patientId = '';
      workspace.hidden = true;
    }
    if (!result.patients.length) {
      showStatus(status, 'Nenhum paciente foi cadastrado. Esta demonstração não possui cadastro clínico de pacientes.', 'error');
    }
    if (!selectedPatient) await loadUpdates();
  }

  select.addEventListener('change', async () => {
    patientId = select.value;
    workspace.hidden = !patientId;
    if (!patientId) return;
    try {
      await loadPatient();
      showStatus(status, '');
    } catch (error) {
      showStatus(status, error.message, 'error');
    }
  });

  document.getElementById('patient-profile-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById('profile-status');
    if (!patientId || !form.reportValidity()) return;
    try {
      await mutate(`/api/clinic/patients/${encodeURIComponent(patientId)}`, 'PATCH', Object.fromEntries(new FormData(form)));
      showStatus(formStatus, 'Cadastro atualizado.', 'success');
      await loadPatient();
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });

  function showTemporaryCredentials(patient, password) {
    document.getElementById('credential-title').textContent = patient
      ? 'Acesso temporário criado'
      : 'Senha temporária redefinida';
    document.getElementById('credential-description').textContent = patient
      ? `Conta liberada para ${patient.displayName} (${patient.email}).`
      : 'Todas as sessões anteriores foram encerradas. O paciente deverá definir uma nova senha no próximo acesso.';
    document.getElementById('temporary-password').value = password;
    credentialDialog.showModal();
  }

  async function closeCredentialDialog() {
    credentialDialog.close();
    document.getElementById('temporary-password').value = '';
  }

  document.getElementById('close-credential-dialog').addEventListener('click', closeCredentialDialog);
  document.getElementById('acknowledge-credentials').addEventListener('click', closeCredentialDialog);
  document.getElementById('copy-temporary-password').addEventListener('click', async event => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(document.getElementById('temporary-password').value);
      showStatus(status, 'Senha temporária copiada. Entregue-a apenas ao paciente por canal verificado.', 'success');
    } catch {
      showStatus(status, 'Não foi possível copiar. Selecione a senha temporária manualmente no campo.', 'error');
    }
    button.blur();
  });

  document.getElementById('create-patient-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById('create-patient-status');
    if (!form.reportValidity()) return;
    try {
      const result = await mutate('/api/clinic/patients', 'POST', Object.fromEntries(new FormData(form)));
      form.reset();
      await loadPatients(result.patient.id);
      showTemporaryCredentials(result.patient, result.temporaryPassword);
      showStatus(formStatus, 'Conta criada e acesso liberado.', 'success');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });

  document.getElementById('reset-patient-access').addEventListener('click', async event => {
    if (!patientId || !window.confirm('Redefinir a senha? As sessões existentes serão encerradas e o paciente precisará criar uma nova senha.')) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await mutate(`/api/clinic/patients/${encodeURIComponent(patientId)}/password-reset`, 'POST', {});
      showTemporaryCredentials(null, result.temporaryPassword);
      showStatus(status, 'Senha temporária gerada; o paciente deverá definir uma nova no próximo acesso.', 'success');
    } catch (error) {
      showStatus(status, error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('deactivate-patient-access').addEventListener('click', async event => {
    if (!patientId || !window.confirm(
      'Desativar o acesso do paciente? O login será bloqueado, as sessões encerradas e o e-mail de autenticação removido. O prontuário e o e-mail de contato do cadastro clínico serão preservados.'
    )) return;
    const button = event.currentTarget;
    button.disabled = true;
    const formStatus = document.getElementById('deactivate-access-status');
    try {
      await mutate(`/api/clinic/patients/${encodeURIComponent(patientId)}/access-deactivation`, 'POST', {});
      await loadPatients(patientId);
      showStatus(formStatus, 'Acesso desativado; prontuário preservado.', 'success');
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
      button.disabled = false;
    }
  });

  document.getElementById('step-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById('step-form-status');
    if (!patientId || !form.reportValidity()) return;
    try {
      await mutate(`/api/clinic/patients/${encodeURIComponent(patientId)}/steps`, 'POST', Object.fromEntries(new FormData(form)));
      form.reset();
      showStatus(formStatus, 'Etapa adicionada.', 'success');
      await loadPatient();
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });

  document.getElementById('record-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById('record-form-status');
    if (!patientId || !form.reportValidity()) return;
    try {
      await mutate(`/api/clinic/patients/${encodeURIComponent(patientId)}/records`, 'POST', Object.fromEntries(new FormData(form)));
      form.reset();
      showStatus(formStatus, 'Atendimento registrado.', 'success');
      await loadPatient();
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });

  document.getElementById('release-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formStatus = document.getElementById('release-status');
    if (!patientId || !form.reportValidity()) return;
    try {
      await mutate(`/api/clinic/patients/${encodeURIComponent(patientId)}/questionnaires`, 'POST', Object.fromEntries(new FormData(form)));
      showStatus(formStatus, 'Questionário disponibilizado para o paciente.', 'success');
      await loadPatient();
    } catch (error) {
      showStatus(formStatus, error.message, 'error');
    }
  });

  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      await mutate('/api/clinic/auth/logout', 'POST', {});
      window.location.replace('/clinica/');
    } catch (error) {
      showStatus(status, error.message, 'error');
      logoutButton.disabled = false;
    }
  });

  try {
    const response = await request('/api/clinic/auth/me');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Sessão clínica inválida.');
    document.getElementById('clinic-greeting').textContent = `Olá, ${result.clinician.displayName}.`;
    if (result.clinician.professionalRole === 'dentist') {
      updatesSection.hidden = false;
    }
    await loadPatients();
  } catch (error) {
    showStatus(status, error.message || 'Não foi possível carregar o painel clínico.', 'error');
  }
});
