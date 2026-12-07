# Validação clínica dos questionários

**Orientação do médico informada em 20/11/2026:** usar os formulários com público em geral em tratamento canabinoide; o médico é o único responsável por revisar as respostas; e respostas preocupantes devem ser comunicadas a ele. O responsável pelo projeto também informou que existem certificados/autorização de uso e que regras de cálculo foram enviadas. Isso é um registro do que foi informado, não uma verificação independente dos documentos, da identidade do profissional ou da versão das regras.

**Status técnico:** o sistema calcula uma pré-soma para os dois instrumentos com regra inequívoca de soma. O médico precisa conferir a pré-soma, registrar o resultado confirmado e escrever a classificação clínica em texto livre. O sistema não sugere nem escolhe classificação. O QSM-DS-GB/Maciel I não recebe pré-soma automática; o resultado e a classificação são registrados manualmente pelo médico.

**Decisões registradas em 20/11/2026:** não atribuir automaticamente uma classificação às faixas ambíguas; exigir confirmação médica do resultado e classificação antes de considerar a resposta revisada; manter o campo de classificação como texto livre para que o sistema não invente categorias clínicas.

## Registro de orientação clínica informada

**Data do registro:** 20/11/2026 (horário de Brasília).  
**Origem:** declaração do responsável pelo projeto nesta conversa; não foi anexado documento assinado nem verificada a identidade ou o registro profissional do médico.

Foi informado que o médico considera os formulários corretos e autorizados para uso pela clínica, para público geral em tratamento canabinoide; que certificados e autorizações de órgãos competentes estão disponíveis; que regras de cálculo foram enviadas; que apenas o médico revisa as respostas; e que respostas preocupantes devem ser comunicadas ao médico. Essa declaração fica registrada como orientação recebida, não como verificação independente dos documentos, da identidade do profissional ou de um protocolo assinado.

Este registro documenta a informação recebida, mas **não substitui a aprovação formal versionada**. A soma de respostas SIM do Lipp (1 ponto por SIM) e a soma dos valores 1, 3 ou 5 da avaliação de estresse/ansiedade são pré-somas auxiliares. O médico deve conferi-las com as respostas, registrar o resultado confirmado e definir a classificação apropriada ao tratamento. As faixas de interpretação não foram automatizadas: ainda é preciso definir a qual faixa pertencem os limites que aparecem repetidos. A classificação digitada pelo médico é uma decisão profissional; o sistema não a valida clinicamente.

O sistema atual não monitora respostas em tempo real nem emite alertas, conforme orientação do responsável. Respostas concluídas aparecem na lista de atualizações do painel clínico quando o médico entra ou atualiza a página. O médico deve abrir e revisar as respostas no prontuário do paciente; o portal não é canal de urgência.

## Itens identificados na revisão do material recebido

| Instrumento | Questões a resolver antes do uso clínico |
|---|---|
| Questionário de Estresse Lipp | As faixas impressas se sobrepõem na pontuação 8. Confirmar versão, autorização de uso, população, período de referência e interpretação com o responsável clínico. |
| Avaliação de estresse/ansiedade (10 itens) | A folha recebida indica somar os valores 1, 3 ou 5 em cada um dos 10 itens; categorias impressas são 0–10, 10–20, 20–30, 30–40 e 40–50. Os limites 10, 20, 30 e 40 aparecem em faixas adjacentes; esclarecer em qual categoria cada limite entra. |
| QSM-DS-GB/Maciel I | Nove itens SIM/NÃO/ÀS VEZES alcançam no máximo 90; não há regra clara para incluir a décima pergunta de intensidade 0–10. As faixas deixam lacunas e as opções impressas aparentam 1–10. Confirmar autoria, adaptação, autorização e regra aprovada. |

## Portão de aprovação

Antes de liberar estes formulários a pacientes reais, o profissional responsável deve registrar, para cada versão:

- fonte, autoria, versão, população e autorização/licença de uso;
- finalidade clínica e momento apropriado de aplicação;
- redação, opções, obrigatoriedade, acessibilidade e procedimento para respostas ausentes;
- regra inequívoca de pontuação, faixas e interpretação, incluindo valores de fronteira. Para Lipp, decidir a faixa do total 8; para estresse/ansiedade, decidir 10, 20, 30 e 40;
- limitações, encaminhamento e protocolo de acompanhamento para respostas preocupantes;
- identificação profissional e data da revisão;
- canal, responsável e prazo de resposta para comunicação de respostas preocupantes, caso o procedimento clínico exija comunicação fora da revisão rotineira pelo portal;
- instrução documentada de que a revisão formal das respostas cabe somente ao médico; a aplicação deve distinguir esse papel dos demais membros da equipe.

As somas brutas exibidas são auxiliares para revisão pelo médico, não diagnóstico ou avaliação clínica automatizada. As categorias interpretativas ficam desativadas até esclarecer os limites e registrar a decisão do médico. O QSM-DS-GB/Maciel I não recebe soma porque falta regra completa e inequívoca.

## Comportamento implementado

- Só a equipe clínica pode liberar uma atribuição; a resposta do paciente é validada quanto a campos, opções e completude.
- A atribuição é respondida uma única vez e fica associada à versão enviada.
- A tabela `questionnaire_clinical_reviews` registra versão, estado, observações e metadados de aprovação. A migração cria os registros como pendentes.
- A interface clínica exibe as pré-somas do Lipp e da avaliação de estresse/ansiedade; o médico precisa marcá-las como conferidas e registrar resultado e classificação em texto livre.
- Para o QSM-DS-GB/Maciel I, a interface informa que não há pré-soma automática e exige que o médico registre o resultado manualmente.
- A API valida no servidor se a pré-soma confirmada coincide com a soma calculada a partir das respostas; não aceita soma enviada diferente nem classificação automática.
- Cada decisão clínica é gravada em histórico append-only separado, com autoria e horário. Uma nova decisão é registrada como nova revisão, sem sobrescrever a anterior no fluxo normal da aplicação.
- As decisões médicas e classificações não são fornecidas à API do paciente nem a contas de equipe; ficam visíveis somente ao médico responsável.
- Respostas pendentes de revisão aparecem no painel clínico ao entrar/recarregar; não há notificações em tempo real.
- Não existe interface para aprovar um instrumento nesta demonstração; não marque um instrumento como validado diretamente no banco sem aprovação formal e revisão técnica.

As observações deste documento são uma revisão de consistência do material recebido, não uma validação por profissional de saúde.
