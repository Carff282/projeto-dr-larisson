# Política provisória de retenção e privacidade

**Status:** minuta técnica baseada no documento “Diretrizes LGPD — Portal Odontológico Canabinoide”, recebido em **20/11/2026 (horário de Brasília)**. O documento foi encaminhado como autorizado pelo médico, mas determina que a tabela e a política ainda sejam validadas expressamente pela clínica e por assessoria jurídica. Portanto, esta minuta **não é parecer jurídico, ata de aprovação nem evidência de conformidade**. Não utilizar dados reais enquanto as decisões aplicáveis e os controles operacionais não forem aprovados, implementados e testados.

## Registro de orientação recebida

**Data do registro:** 20/11/2026 (horário de Brasília).  
**Origem:** PDF de três páginas encaminhado pelo responsável do projeto como documento autorizado pelo médico. Não foi fornecida assinatura digital verificável, e o próprio PDF condiciona a aprovação formal à validação expressa da clínica e à revisão jurídica.

O PDF propõe: manter prontuários e questionários que integrem o prontuário por no mínimo 20 anos desde o último registro assistencial; eliminar contatos iniciais que não se convertam em atendimento após o encerramento da finalidade, sugerindo 6 a 12 meses; reter logs por 5 anos como recomendação; desativar contas e eliminar/anonimizar dados acessórios desnecessários; e usar backups diários por 30 dias e mensais por 12 meses, com saneamento após restauração. O responsável pelo projeto escolheu **6 meses** para contatos sem atendimento em 20/11/2026. A escolha operacional está documentada, mas não representa aprovação jurídica. Os prazos, responsáveis, exceções e métodos continuam sujeitos à validação formal da clínica e revisão por profissional jurídico qualificado. “Fim do tratamento” não deve disparar apagamento automático de prontuário ou resposta de questionário.

Foi também descrita uma necessidade ampla de acesso da equipe. Antes de uso real, recomenda-se documentar quais funções precisam de cada categoria e limitar contas individuais ao necessário para suas atividades. Uma equipe inteira com acesso irrestrito a todos os prontuários aumenta o risco e não deve ser assumida como requisito técnico sem avaliação e aprovação explícitas.

## Regra legal para prontuário e proposta de prazos

O documento recebido aponta a Lei nº 13.787/2018, art. 6º, e propõe o marco de 20 anos após o último registro assistencial para o prontuário. Questionários que subsidiem diagnóstico, evolução ou prescrição e sejam incorporados ao prontuário devem ser avaliados junto com ele; contatos iniciais sem atendimento são tratados separadamente no PDF. A aplicação da lei a cada categoria e o método de eliminação ou anonimização precisam de validação jurídica. O prazo não deve ser interpretado como ordem para eliminação automática ao completá-lo.

| Categoria | Prazo/regra recomendada | Marco inicial e descarte |
|---|---|---|
| Prontuário clínico, registros de atendimento, etapas e questionários clínicos incorporados | Proposta do PDF: **mínimo de 20 anos** após o último registro assistencial; eventual descarte ou anonimização exige análise do prazo e das exceções. | Não apagar automaticamente ao encerrar o tratamento nem ao completar o prazo. Verificar obrigação de guarda, processo, investigação, pedido pendente e regra profissional antes da eliminação. |
| Questionário de contato inicial sem atendimento | Decisão operacional do responsável do projeto: até **6 meses**, somente se a pessoa não se tornar paciente e o dado não integrar prontuário. | Contar após o encerramento da finalidade. Prazo escolhido em 20/11/2026; ainda precisa de revisão jurídica e implementação do fluxo de descarte, que não existe nesta demonstração. |
| Conta, credenciais e dados acessórios | Proposta: desativar acesso quando encerrado o acompanhamento ou a necessidade; remover sessões e eliminar/anonimizar dados acessórios não necessários. | Revogar acesso imediatamente; preservar apenas vínculo mínimo necessário ao prontuário e às obrigações aplicáveis. Separar essa operação do descarte clínico. |
| Logs de auditoria e acesso | Proposta do PDF: **5 anos** para rastreabilidade; o documento também cita 6 meses do Marco Civil como mínimo legal a avaliar. | O prazo do Marco Civil depende de sua aplicabilidade ao provedor/serviço; não tratar 5 anos como prazo legal geral. Validar base, escopo, acesso e descarte com assessoria jurídica. |
| Backups operacionais | Proposta do PDF: cópias diárias por **30 dias** e mensais por **12 meses**, com expiração automatizada e saneamento pós-restauração. | Ferramenta local de backup criptografado, retenção e teste isolado implementada. Agendamento, armazenamento externo, custódia da chave e operação em produção seguem pendentes. |
| Aprovações e comprovantes de descarte | O PDF não fixa prazo específico. | Definir período, conteúdo mínimo, responsável e data de revisão com a clínica e assessoria jurídica; não duplicar dados clínicos nos comprovantes. |
| Acesso de profissional/equipe | Desativar no mesmo dia em que a pessoa deixa a função ou perde a necessidade de acesso. | Revogar sessões, credenciais e permissões imediatamente; preservar os eventos mínimos de auditoria conforme o prazo aprovado. |

**Importante:** exceto pelas obrigações legais que venham a ser confirmadas como aplicáveis, os prazos escolhidos/propostos de 6 meses, 5 anos, 30 dias e 12 meses não são prazos gerais prescritos pela LGPD ou pela Lei nº 13.787/2018. O Marco Civil não deve ser tratado como obrigação universal de retenção de toda auditoria sem confirmar seu escopo e a natureza do provedor. A eliminação do prontuário após o período mínimo é condicionada, nunca automática. Não posso atestar nem substituir a revisão jurídica solicitada; a validação formal continua pendente de profissional jurídico da clínica.

## Regras aplicadas nesta demonstração

- Exclusão automática de prontuários, dados cadastrais, respostas e eventos de auditoria: **desativada**.
- Senha temporária: válida por até 24 horas e exige troca no primeiro acesso. Ao redefinir, sessões anteriores são invalidadas.
- Sessões autenticadas: validade de até 8 horas; logout e redefinição encerram a sessão correspondente.
- A ação clínica de desativação marca `disabled_at`, registra o médico responsável, apaga as sessões, remove o e-mail de autenticação e invalida a senha. Preserva prontuário e dados de contato do cadastro clínico; não há dados de preferências/foto implementados para anonimizar.
- Os logs registram o endereço IP remoto observado pelo servidor. A aplicação não confia em `X-Forwarded-For` por padrão; qualquer proxy reverso deverá ser configurado para confiar somente nos endereços explicitamente controlados pela clínica.
- O registro de auditoria tem trigger que bloqueia `UPDATE`/`DELETE` no fluxo normal; um administrador com privilégios de banco ainda pode alterar estrutura/permissões ou desativar o trigger. Isso não equivale a armazenamento WORM independente.
- A ferramenta local `npm run db:backup` cria dumps PostgreSQL criptografados com AES-256-GCM, requer chave e diretório fora do repositório, mantém backups diários por 30 dias e mensais por 12 meses, e reaplica revogações de acesso posteriores à data do backup em teste isolado. `npm run db:backup:restore-test` restaura em banco temporário, testa o saneamento sintético e remove esse banco.
- A ferramenta não configura agendamento, armazenamento externo, custódia/rotação da chave, criptografia de volumes, supervisão de falhas ou política de backup de produção. `pg_dump` e `pg_restore` devem estar instalados; um backup não executado/monitorado não existe. Agendamento e fornecedor continuam pendentes.
- HTTPS e criptografia de volumes do banco não estão configurados nesta demonstração local.

## Matriz provisória

| Categoria | Regra até aprovação formal | Ação |
|---|---|---|
| Cadastro, vínculo e dados acessórios de acesso | Desativar o login quando o acesso deixar de ser necessário; remover sessões e eliminar/anonimizar somente os dados acessórios não necessários, preservando o vínculo mínimo exigido para o prontuário. | A desativação do login está implementada no painel médico; a remoção de outros dados acessórios depende de identificá-los e aprovar os campos. |
| Prontuário, atendimentos, etapas e questionários clínicos | Proposta do PDF: mínimo de 20 anos do último registro assistencial, sujeito à confirmação do escopo legal e de obrigações adicionais. Não executar descarte automático. | Formalizar aplicação da Lei nº 13.787/2018 e regras profissionais com médico e assessoria jurídica. |
| Contatos iniciais sem atendimento | Decisão operacional do responsável do projeto: até 6 meses após a finalidade se encerrar, se não houver atendimento nem incorporação ao prontuário. | Escolha registrada em 20/11/2026; revisão jurídica pendente. Esse fluxo de captação e descarte ainda não está implementado. |
| Respostas e decisões clínicas de questionários | Tratar como informação pessoal sensível. Integrar ao prontuário quando subsidiar assistência; não duplicar nem descartar automaticamente. | Aprovar acesso, prazo, bloqueios de descarte e procedimento de eliminação/anonimização. |
| Solicitações de correção cadastral | Restringir a equipe responsável e evitar incluir informações clínicas livres. Manter até a conclusão e pelo período adicional que vier a ser aprovado. | Estabelecer prazo de encerramento e descarte seguro. |
| Sessões e credenciais temporárias | Apagar sessões vencidas e invalidar as sessões em logout, redefinição de senha ou bloqueio de conta. Nunca registrar senha ou token em auditoria. | Limpeza de sessões vencidas ocorre no fluxo de autenticação; não se aplica ao prontuário. |
| Eventos de auditoria | O PDF propõe 5 anos; o Marco Civil deve ser avaliado quanto à sua aplicação. Nunca incluir senha, token ou payload clínico. | O IP remoto agora é registrado. Retenção/expurgo automático dos logs ainda não implementados; definir base, acessos e rotina. |
| Backups | O PDF propõe diários por 30 dias e mensais por 12 meses, criptografia e saneamento pós-restauração. | Ferramenta local implementada e teste restaurável disponível; executar com chave/diretório definidos. Agendamento, armazenamento externo, custódia da chave e operação em produção continuam pendentes. |

## Procedimento de aprovação e descarte

1. O médico responsável e o controlador da clínica confirmam as categorias, as finalidades, os papéis e as necessidades de acesso.
2. Assessoria jurídica/privacidade valida o prazo do prontuário, a aplicação do Marco Civil, o prazo de logs, contatos sem atendimento, pedidos de eliminação e demais exceções.
3. Preencher e assinar a ata abaixo com prazos, exceções, responsáveis por executar e conferir, e data de revisão. O envio do PDF não substitui essa aprovação formal.
4. Implementar e testar revogação de conta, expiração de sessão, ciclo de vida de backups, restauração com saneamento, descarte seguro e evidência mínima de execução. Não marcar a política como implantada antes desses testes.
5. Antes de qualquer eliminação, confirmar obrigação de conservação, litígio, investigação ou bloqueio. Eliminar cópias primárias e backups conforme procedimento documentado, sem remover evidência mínima necessária à auditoria.
6. Revisar a política pelo menos anualmente e quando houver alteração legal, de finalidade, de infraestrutura ou de fornecedor.

### Ata de decisão a completar

- **Controlador/responsável pela clínica:** __________________________________
- **Médico responsável (nome e CRM/identificação profissional):** ____________________
- **Responsável por privacidade/jurídico que revisou os prazos:** ______________________
- **Prazos aprovados por categoria / exceções:** __________________________________
- **Data da aprovação efetiva (não preencher com a data deste rascunho):** ____/____/________
- **Data da próxima revisão:** ____/____/________
- **Assinaturas/registro de aprovação:** __________________________________________

## Referências para avaliação

- Documento encaminhado pelo responsável do projeto como autorizado pelo médico, em 20/11/2026: “Diretrizes LGPD — Portal Odontológico Canabinoide”, 3 páginas. O próprio documento exige validação expressa da clínica e revisão jurídica; os prazos da tabela acima permanecem propostas.

- Lei Geral de Proteção de Dados — Lei nº 13.709/2018: <https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm>
- Lei sobre digitalização, utilização de sistemas informatizados e guarda de prontuário de paciente — Lei nº 13.787/2018: <https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13787.htm>
- Marco Civil da Internet — Lei nº 12.965/2014 (avaliar a aplicação específica do art. 15 aos logs da aplicação e à entidade responsável): <https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2014/lei/l12965.htm>

As referências são pontos de partida para revisão, não uma conclusão de conformidade nem a confirmação de que um prazo específico se aplica a todos os registros deste projeto.
