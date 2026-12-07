# Plano de correção de dívida técnica: Projeto Dr Larisson

> Documento para o Claude Code. Este arquivo vem de uma avaliação feita com a skill `engineering:tech-debt`.
> Trabalhe **uma fase por vez**, na ordem. Rode `npm test` depois de cada item e só passe para o próximo quando tudo estiver verde.

## Contexto

- Aplicação Node.js 18+ com Express 5 e PostgreSQL (`pg`), front-end em HTML, CSS e JS sem framework.
- Três áreas: site público (`index.html`), portal do paciente (`paciente/`) e portal da clínica (`clinica/`).
- É uma **demonstração local** e bloqueia a inicialização com `NODE_ENV=production` (`server.js`). Não remova esse bloqueio.
- A segurança atual é boa e precisa ser preservada: scrypt, sessões com hash, CSRF, cookies `HttpOnly/SameSite=Strict`, CSP com Helmet, auditoria append-only (`backend/audit.js` e os triggers no `schema.sql`) e checagem de acesso por paciente (`clinic_patient_access`).
- **Não refaça do zero.** Corrija e reorganize.

## Regras para todas as mudanças

1. Não mude o comportamento de segurança existente (CSRF, cookies, auditoria, hash de senha).
2. Toda ação que muda dados precisa continuar gravando um evento de auditoria.
3. Todo item corrigido precisa de teste novo ou ajustado em `tests/`.
4. Mensagens para o usuário continuam em português.
5. Não leia nem altere o `.env`.

---

## Fase 1: correções rápidas

### 1.1 Parar de publicar a pasta `/scripts` (prioridade máxima)

**Problema:** `backend/app.js` serve `scripts/` como arquivos públicos porque o site precisa de `scripts/main.js`. Com isso, `backup.js`, `migrate.js`, `seed-clinic.js` e `seed-demo.js` podem ser baixados pelo navegador.

**Fazer:**
- Mover `scripts/main.js` para `site/js/main.js` (ou outro caminho só para assets do site).
- Atualizar `index.html` (linha com `<script src="./scripts/main.js" defer>`).
- Em `backend/app.js`, trocar `app.use('/scripts', express.static(...))` pela nova pasta.
- Teste: `GET /scripts/backup.js` precisa responder 404, e o site precisa continuar carregando o JS.

### 1.2 Apagar arquivos mortos da raiz

- `main.js` (raiz): versão antiga que guardava a sessão no `localStorage`, sem nenhuma referência no projeto.
- `style.css` (raiz): sem referência; o CSS em uso é `CSS/style.css`.
- `anotaçao para css`: arquivo de anotações solto.

Confirme com `grep` que nada aponta para eles antes de apagar.

### 1.3 Validar o UUID no portal do paciente

**Problema:** em `backend/routes/patient-portal.js`, as rotas `GET /questionnaires/:assignmentId` e `POST /questionnaires/:assignmentId/responses` mandam o parâmetro direto ao Postgres. Um ID mal formado gera erro `22P02` e a resposta vira 500.

**Fazer:** validar com o mesmo `UUID_PATTERN` de `clinic-portal.js`, que deve ir para um módulo compartilhado (ex.: `backend/validation.js`), e responder 404. Teste: um ID inválido devolve 404.

### 1.4 Servir a fonte Poppins pelo próprio servidor

**Problema:** `index.html` carrega a fonte de `fonts.googleapis.com`. Isso manda o IP do visitante para o Google (ponto de atenção na LGPD para um site de saúde) e obriga a CSP a liberar domínios de fora.

**Fazer:** baixar os arquivos `woff2` da Poppins (pesos 300, 400, 600 e 700) para `assets/fonts/`, declarar com `@font-face` em `CSS/style.css`, tirar os `<link>` do Google e remover `fonts.googleapis.com` e `fonts.gstatic.com` da CSP em `backend/app.js`.

### 1.5 Renomear e otimizar imagens

- Renomear arquivos com espaço no nome: `assets/img 3 laris perf.jpeg` → `assets/larisson-perfil-1.jpeg`, `assets/img 4 laris perf.jpeg` → `assets/larisson-perfil-2.jpeg`. Atualizar o `index.html`.
- Opcional: gerar versões WebP e usar `<picture>`.

---

## Fase 2: permissões e organização do código

### 2.1 Permissões da equipe (`clinic_staff`). ⚠️ Confirmar a regra antes

**Problema:** o README diz que funcionários só "acompanham" os dados, mas hoje um `clinic_staff` com acesso ao paciente consegue:
- editar o cadastro (`PATCH /api/clinic/patients/:id`);
- criar e alterar etapas (`POST/PATCH .../steps`);
- registrar atendimentos **com observações profissionais** (`POST .../records`);
- liberar questionários (`POST .../questionnaires`);
- marcar pedidos de correção como analisados (`POST .../corrections/:id/review`).

**Fazer:** **perguntar ao usuário** qual é a regra desejada para cada ação acima antes de implementar. Depois, aplicar a regra com `requireDentist` (ou um esquema de permissões por ação) e criar um teste por rota mostrando que o `clinic_staff` recebe 403 onde for proibido.

### 2.2 Tirar a repetição das rotas

**Problema:** quase toda rota de `backend/routes/clinic-portal.js` (789 linhas) repete o mesmo começo: buscar o profissional, validar o UUID, checar o acesso ao paciente e abrir um `try/catch` com `console.error` e 500. Os nomes dos cookies estão copiados em 4 arquivos de rota, e a expressão de e-mail está duplicada em `clinic-portal.js` (já existe `isValidEmail` em `backend/auth/service.js`).

**Fazer:**
- Criar middlewares: `requireClinician`, `requireDentist`, `requirePatientAccess('patientId')`, `requirePatient` (paciente) e `asyncHandler(fn, mensagemDeErro)`. Guardar o resultado em `req.clinician` / `req.patient`.
- Centralizar os nomes de cookie em `backend/config.js` (ex.: `config.cookies.patientSession`).
- Trocar a regex duplicada por `isValidEmail`.
- Separar `clinic-portal.js` em arquivos por assunto: `clinic/patients.js`, `clinic/steps.js`, `clinic/records.js`, `clinic/questionnaires.js`, `clinic/corrections.js`.
- **Refatoração pura:** nenhum teste existente pode mudar de resultado.

### 2.3 Dividir o front-end da clínica

`clinica/painel.js` (678 linhas) e `paciente/painel.js` (476 linhas): separar em módulos ES (`<script type="module">`), um para a chamada à API/CSRF e um por seção da tela. Manter a regra de não usar `innerHTML`, que hoje já é seguida.

### 2.4 Migrações versionadas

**Problema:** `backend/schema.sql` é um único arquivo que acumula `CREATE IF NOT EXISTS`, `ALTER ... ADD COLUMN IF NOT EXISTS` e `UPDATE`. Não dá para saber a versão do banco nem desfazer mudanças.

**Fazer:**
- Criar `backend/migrations/001_inicial.sql` com o estado atual consolidado.
- Criar uma tabela `schema_migrations (version, applied_at)` e ajustar `scripts/migrate.js` para aplicar em ordem só as que faltam, cada uma na sua transação.
- O banco local existente precisa ser reconhecido como já estando na versão 001 (não pode recriar tabelas).
- Manter a inserção de `questionnaire_clinical_reviews` que hoje fica em `migrate.js`.

### 2.5 Testes com Postgres de verdade e CI

- Hoje os testes de rota usam um pool falso (`createPortalPool` em `tests/portal.test.js`), que não pega erro de SQL nem de restrição do banco.
- Adicionar uma suíte de integração que roda as migrações num Postgres de teste (variável `TEST_DATABASE_URL`) e é pulada quando ela não existir.
- Criar `.github/workflows/test.yml` com Node 18 e 22 e um serviço Postgres, rodando `npm ci` e `npm test`.

---

## Fase 3: preparar para produção (não começar sem aprovação explícita do usuário)

Só depois das fases 1 e 2. **Não remova o bloqueio de `NODE_ENV=production` sem que o usuário peça.**

- Hospedagem com HTTPS; `app.set('trust proxy', ...)` configurado corretamente.
- Limite de tentativas de login guardado num lugar compartilhado (Postgres ou Redis), não só na memória.
- Backup (`scripts/backup.js`) agendado, com destino fora do servidor e guarda da chave documentada.
- Logs estruturados e monitoramento (sem dados de paciente nos logs).
- Aprovação jurídica das regras em `data_retention_policies` e em `docs/POLITICA-RETENCAO-PRIVACIDADE.md`.
- Revisão de segurança final (skill `engineering:code-review`).

---

## Tabela de prioridade (referência)

Nota = (Impacto + Risco) × (6 − Esforço); cada critério de 1 a 5.

| Item | I | R | E | Nota |
|---|---|---|---|---|
| 1.1 `/scripts` publicado | 2 | 4 | 1 | 30 |
| 2.1 Permissões do `clinic_staff` | 2 | 4 | 2 | 24 |
| 2.4 Migrações versionadas | 3 | 4 | 3 | 21 |
| 2.2 Repetição nas rotas / arquivos grandes | 4 | 2 | 3 | 18 |
| 1.2 Arquivos mortos | 2 | 1 | 1 | 15 |
| 1.4 Google Fonts | 1 | 2 | 1 | 15 |
| 1.3 UUID no portal do paciente | 1 | 2 | 1 | 15 |
| 2.5 Testes com banco real / CI | 2 | 3 | 3 | 15 |
| 1.5 Imagens | 1 | 1 | 1 | 10 |
| Fase 3 Produção | 3 | 5 | 5 | 8 |
