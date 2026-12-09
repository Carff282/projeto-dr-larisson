# Área do Paciente — demonstração local

Esta versão demonstra o fluxo de acompanhamento com uma conta fictícia: cadastro, etapas e histórico de tratamento, três gráficos de atividade, questionários liberados pelo dentista e visualização das respostas pelo paciente e pelo dentista.

> **Não use dados reais de pacientes nem publique esta aplicação.** Ela permanece bloqueada em `NODE_ENV=production` e não está preparada para dados de saúde em produção.

## Arquitetura e acessos

- Interface: HTML, CSS e JavaScript nativos em `paciente/` e `clinica/`.
- Servidor: Node.js 18+ com Express.
- Persistência local: PostgreSQL.
- Acesso do paciente: `http://127.0.0.1:3000/paciente/`.
- Acesso clínico: `http://127.0.0.1:3000/clinica/`.
- Login de pacientes e do dentista usam tabelas e cookies de sessão separados, com tokens opacos, cookies `HttpOnly`/`SameSite=Strict`, proteção CSRF e limite de tentativas.
- O projeto é de uso pessoal do dentista: ele é o único usuário da área clínica e faz tudo (criar e liberar acessos, redefinir senhas, editar cadastros, etapas, atendimentos, questionários e pedidos de correção). Só contas com papel `dentist` entram; qualquer outra conta clínica é recusada no login e na sessão. A redefinição de senha é pedida diretamente ao dentista, sem fluxo automático por e-mail.
- O médico pode desativar o acesso do paciente pelo painel. A operação remove o e-mail de autenticação, invalida a senha e encerra sessões, mas preserva o prontuário e o e-mail de contato clínico. A conta fica identificada como desativada para consulta histórica.
- A senha provisória expira em 24 horas e exige troca no primeiro acesso. Uma redefinição encerra as sessões anteriores.
- O ambiente e as credenciais de demonstração são fictícios. O papel do usuário de demonstração é configurado pelo script local; isso não implementa verificação de identidade ou de registro profissional para uso real.
- Todas as consultas de dados do paciente usam o identificador obtido pela sessão autenticada; o paciente não escolhe o próprio identificador.
- As observações profissionais do histórico são retornadas somente à área clínica. A área do paciente recebe apenas o resumo marcado como visível.
- O paciente pode solicitar correção cadastral sem editar o perfil diretamente; o dentista consulta e marca a solicitação como analisada.
- As respostas são armazenadas em JSONB, associadas à versão do questionário liberado, e não são alteradas depois do envio.
- Os gráficos mostram contagem de etapas, atendimentos e questionários; não calculam indicadores ou conclusões clínicas.

## Questionários

Os três formulários do PDF fornecido foram estruturados para esta demonstração, após confirmação de autorização para digitalização:

1. Questionário de Estresse Lipp.
2. Questionário de Avaliação Neuropsicológica — Adulto e Infantil.
3. Questionário Simplificado Maciel I (QSM-DS-GB) — Grau de Bruxismo.

O paciente só recebe acesso a um questionário depois que o dentista libera uma atribuição. Cada atribuição pode ser enviada uma única vez. O médico responsável consulta as respostas e marca a revisão.

**Sem interpretação clínica automática.** As somas do Lipp (1 ponto por SIM) e da folha de estresse/ansiedade (soma de 1, 3 ou 5 por item) são pré-somas auxiliares, exibidas somente ao médico. Ele precisa confirmar a pré-soma, registrar o resultado e escrever a classificação para o tratamento em texto livre; a API confere novamente a soma no servidor. O sistema não sugere categorias. O questionário Maciel não possui regra completa de soma: o médico registra o resultado manualmente. Cada decisão é guardada em histórico append-only. Pacientes não recebem a classificação. Respostas concluídas aparecem no painel clínico quando o médico entra ou atualiza a página, sem notificação em tempo real. Consulte [VALIDACAO-CLINICA-QUESTIONARIOS.md](./docs/VALIDACAO-CLINICA-QUESTIONARIOS.md).

## Preparação local

1. Instale Node.js 18+ e PostgreSQL localmente.
2. Copie `.env.example` para `.env` e ajuste `DATABASE_URL` para o banco local.
3. Prepare o schema:

   ```powershell
   npm install
   npm run db:migrate
   ```

   As migrações ficam em `backend/migrations/` (`001_inicial.sql`, `002_...`). O comando cria a tabela `schema_migrations` e aplica, em ordem e cada uma na sua transação, só as versões que ainda não constam nela. Um banco criado antes desse controle é reconhecido como versão 001 sem recriar tabelas. Para mudar o banco, crie um novo arquivo numerado; não edite uma migração já aplicada.

4. Crie o acesso **fictício** da clínica:

   ```powershell
   $env:ALLOW_CLINIC_SEED = "true"
   $env:CLINIC_EMAIL = "clinica-demo@example.invalid"
   $env:CLINIC_PASSWORD = "ClinicaDemo12345"
   $env:CLINIC_NAME = "Dentista de Demonstração"
   npm run db:seed:clinic
   Remove-Item Env:ALLOW_CLINIC_SEED, Env:CLINIC_EMAIL, Env:CLINIC_PASSWORD, Env:CLINIC_NAME
   ```

5. Crie o paciente e histórico **fictícios**:

   ```powershell
   $env:ALLOW_DEMO_SEED = "true"
   $env:DEMO_EMAIL = "paciente-ficticio@example.invalid"
   $env:DEMO_PASSWORD = "SenhaFicticia12345"
   npm run db:seed:demo
   Remove-Item Env:ALLOW_DEMO_SEED, Env:DEMO_EMAIL, Env:DEMO_PASSWORD
   ```

6. Rode os testes e inicie a aplicação:

   ```powershell
   npm test
   npm start
   ```

   A suíte `tests/integration.test.js` roda contra um Postgres de verdade só quando `TEST_DATABASE_URL` está definida; sem ela, é pulada. O nome do banco precisa conter `test`, porque cada caso apaga e recria o schema `public`. Nunca aponte para o banco da aplicação:

   ```powershell
   $env:TEST_DATABASE_URL = "postgres://USUARIO:SENHA@127.0.0.1:5432/dr_larisson_test"
   npm test
   Remove-Item Env:TEST_DATABASE_URL
   ```

   No GitHub, `.github/workflows/test.yml` roda `npm ci` e `npm test` em Node 18 e 22 com um serviço Postgres.

Use os dados fictícios acima nas duas telas locais. Para parar o servidor, pressione `Ctrl+C` no terminal em que `npm start` está rodando.

## Conta real do dentista

Diferente do `db:seed:clinic` (só local, só e-mails `.invalid`), este comando funciona também em produção. Ele roda no servidor, com o mesmo `.env` da aplicação:

```powershell
npm run conta:dentista -- criar --email dentista@exemplo.com.br --nome "Dr. Nome Sobrenome"
```

```powershell
npm run conta:dentista -- redefinir-senha --email dentista@exemplo.com.br
```

- A senha é gerada pelo comando e aparece uma única vez no terminal: guarde-a num gerenciador de senhas e limpe o terminal.
- Só existe uma conta real de dentista ativa; `criar` recusa uma segunda.
- `redefinir-senha` troca a senha e encerra todas as sessões abertas da conta.
- As duas ações ficam registradas na auditoria (`clinic.dentist_account_created` e `clinic.dentist_password_reset`).

## Fluxo demonstrável

1. Entre na área clínica e selecione o paciente fictício.
2. Atualize cadastro, adicione etapas, registre atendimentos e analise solicitações cadastrais. O resumo é visível ao paciente; a observação profissional permanece restrita à clínica.
3. Libere um dos questionários.
4. Entre como paciente e responda uma vez.
5. Reabra a área clínica para consultar as respostas, conferir a pré-soma e registrar resultado e classificação clínicos; na área do paciente, o formulário respondido fica disponível para consulta.

## Suporte e solicitações do paciente

- **Acesso e senha:** a conta é criada pelo dentista. Se perder o acesso, o paciente solicita ajuda pelo canal de contato exibido no login; somente o médico gera uma senha temporária, que expira em 24 horas, exige troca no primeiro acesso e invalida as sessões anteriores. O paciente não deve enviar senha pelo WhatsApp.
- **Correção cadastral:** o paciente envia uma solicitação pelo próprio painel; não altera diretamente o cadastro. A clínica analisa e registra a solicitação. O campo orienta a não incluir dados de saúde.
- **Dúvidas clínicas:** o painel não é canal de urgência nem envia alertas em tempo real. O paciente deve usar o canal clínico acordado com o dentista; qualquer protocolo e prazo de retorno precisam ser definidos por ele antes de uso real.
- **Navegação:** o site público leva à Área do Paciente e as páginas do portal retornam ao site. O login clínico não aparece na navegação pública; o endereço fica só com o dentista.

## Auditoria, retenção e privacidade

- A aplicação registra eventos de acesso e alterações sem armazenar senhas, tokens ou payloads das respostas nos metadados. O banco bloqueia `UPDATE` e `DELETE` na tabela de auditoria no fluxo comum; administradores do banco ainda podem alterar estrutura ou dados.
- O IP remoto é registrado nos eventos de auditoria; `X-Forwarded-For` não é confiado por padrão. Se houver proxy reverso, a configuração de proxies confiáveis deve ser feita explicitamente.
- O responsável escolheu seis meses para contatos sem atendimento; isso é uma decisão operacional documentada, não uma aprovação jurídica. Os prazos do documento médico para prontuários, auditoria e backups também aguardam validação formal. Consulte [POLITICA-RETENCAO-PRIVACIDADE.md](./docs/POLITICA-RETENCAO-PRIVACIDADE.md).
- A ferramenta local usa `pg_dump` e `pg_restore`, AES-256-GCM e retenção de 30 dias para backups diários e 12 meses para cópias mensais. O destino precisa ficar fora do repositório, e a chave de 32 bytes deve ser guardada em gerenciador de segredos fora do código. As revogações de acesso posteriores ao snapshot são reaplicadas durante o teste de restauração.
- Os instrumentos ficam registrados como pendentes na tabela `questionnaire_clinical_reviews`; a migração adiciona o estado inicial sem substituir eventual revisão existente.

### Executar e testar backups locais

1. Instale os utilitários PostgreSQL `pg_dump` e `pg_restore`.
2. Configure `BACKUP_DIR` para uma pasta protegida fora do projeto, além de `DATABASE_URL`. O teste de restauração usa essa conexão para criar um banco temporário e requer permissão `CREATEDB`; se a conta da aplicação não tiver essa permissão, configure `RESTORE_TEST_DATABASE_URL` com acesso a uma instância isolada de teste.
3. Gere uma chave aleatória uma única vez e guarde-a em um gerenciador de segredos. Não a registre no `.env`, no repositório, em logs ou junto dos backups:

   ```powershell
   $bytes = New-Object byte[] 32
   $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
   $rng.GetBytes($bytes)
   $env:BACKUP_ENCRYPTION_KEY = [Convert]::ToBase64String($bytes)
   $rng.Dispose()
   $env:BACKUP_DIR = Join-Path $env:LOCALAPPDATA 'DrLarisson\backups'
   ```

4. Execute e teste:

   ```powershell
   npm run db:backup
   npm run db:backup:restore-test
   ```

O teste cria um banco PostgreSQL temporário com nome aleatório na conexão de teste, restaura o backup, reaplica eventos de desativação posteriores ao snapshot, verifica o saneamento com conta sintética e remove somente esse banco temporário. Agendamento diário, armazenamento externo, custódia/rotação de chave e alertas de falha não são configurados automaticamente nesta demonstração. Os comandos operam no banco indicado por `DATABASE_URL`; não os execute em banco de produção sem plano operacional aprovado.

## Pendências antes de pacientes reais

- Verificação de identidade, credenciais e registro do profissional. O campo de papel nesta demonstração não verifica registro profissional.
- Registro versionado das regras de cálculo informadas pelo dentista e definição dos limites das faixas interpretativas que hoje se sobrepõem. A decisão clínica por paciente é registrada manualmente, mas isso não substitui aprovação formal de cada instrumento.
- Assinatura/aprovação da política de retenção e descarte por categoria, incluindo validação jurídica dos prazos propostos, pedidos de titulares e rotina de backups.
- Revisão de segurança e privacidade para o ambiente definitivo, HTTPS, rate limit compartilhado, monitoramento, gestão de segredos e plano de resposta a incidentes.
- Agendamento, armazenamento externo, custódia da chave e teste de restauração no ambiente definitivo; o teste local da ferramenta já está disponível.
- Validação com pacientes em ambiente apropriado, usando dados sintéticos até a aprovação dessas medidas.

Não há hospedagem, envio de e-mail, integração externa, cadastro de paciente real ou publicação nesta etapa.
