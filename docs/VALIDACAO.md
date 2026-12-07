# Validação da entrega

Verificações executadas em 5 de dezembro de 2026, na máquina local, usando Docker Desktop e cluster kind com Kubernetes 1.34. Os resultados abaixo são observações desta bancada; o desempenho varia com os recursos disponíveis.

| Verificação | Resultado |
|---|---|
| Instalação limpa pelo lockfile (`npm ci`) | Concluída |
| ESLint (`npm run lint`) | Sem erros |
| Testes unitários (`npm test`) | 8 aprovados: contrato, JWT, circuito, outbox, fuso e cronograma |
| Integração HTTPS (`scripts/smoke-test.js`) | 25 verificações aprovadas no Compose e no Kubernetes |
| Concorrência no mesmo status | 20 alterações concorrentes: exatamente um sucesso; demais conflitos |
| Rajada no Compose | 100 leituras distribuídas 50/50; 100 escritas com protocolos únicos e 100 consultas confirmadas |
| Rajada no Kubernetes | 100 leituras distribuídas 42/58; 100 escritas com protocolos únicos e 100 consultas confirmadas |
| Carga sustentada do HPA | 30.267 respostas bem-sucedidas; zero erros registrados pelo gerador, em aproximadamente 120 segundos de carga |
| Autoescalonamento | Coleta passou automaticamente de 2 para 6 réplicas e voltou a 2 depois da carga |
| Descoberta de métricas | Prometheus identificou também as novas réplicas do HPA |
| Falhas no Compose (`scripts/caos.js`) | Os 7 cenários concluíram e restauraram os serviços |
| Falhas no Kubernetes (`scripts/caos.js --k8s`) | Os 7 cenários concluíram e restauraram os serviços |
| Chamada interna sem token | HTTP 401 |
| Acesso de Ocorrências ao banco de Notificações | Negado pelo Mongo, código 13 (Unauthorized) |
| Interface no Chrome | Consultas, GPS, cadastro, login e alteração de status; desktop e celular sem erros JavaScript |
| Grafana | Login, painel renderizado com valores/gráficos e logs Loki acessíveis |
| Infraestrutura | YAML e referências OpenAPI válidos; manifests aceitos em dry-run pela API do cluster; Compose válido |
| Arquivos sensíveis | `.env` e `.local/` ignorados pelo Git; `.env` excluído do contexto Docker |

Os sete cenários de caos verificam: perda de réplica, consumidor parado, broker parado com duas transições na outbox, duplicata de evento, reinício de banco, abertura/recuperação do circuito, auditoria de Correlation ID e retry/DLQ. O cenário do broker inclui a deduplicação; a auditoria e a DLQ têm passos próprios no script.

A auditoria localizou o mesmo ID em gateway, Ocorrências e Coleta no Loki. No fluxo assíncrono o ID do PATCH também acompanha os eventos até Notificações. As notificações são registros simulados, não e-mails reais.

A configuração da CI foi incluída, mas não foi enviada ao GitHub nem executada remotamente nesta sessão. Os testes, builds e a execução de infraestrutura descritos acima foram realizados localmente.

Para repetir, use os comandos do [README](../README.md) e do [roteiro](APRESENTACAO.md). Os scripts de carga/caos criam registros de teste e a prova de DLQ deixa mensagens deliberadamente inválidas para entrega na fila de descarte.

## Atualização das áreas por perfil

A interface foi separada em login, área do cidadão, área do operador e área do gestor. A listagem administrativa aceita operador/gestor; os indicadores são exclusivos do gestor. As consultas públicas do contrato original continuam disponíveis na API.

A validação atual de integração passou em **32 verificações**, incluindo negação de acesso por papel, filtros de atendimento e consistência dos totais. O Chrome foi usado para registrar uma ocorrência como cidadão, acompanhar suas etapas, iniciar e concluir o atendimento como operador e consultar os indicadores como gestor. Também foram verificados logout, sessão após recarregar a página, bloqueio de navegação entre perfis e layout de celular sem rolagem horizontal ou erros JavaScript. ESLint e os 8 testes unitários passaram.

As três contas locais de apresentação foram atualizadas em `.env` e `.local/ACESSOS.txt`; o Secret e o serviço de autenticação do cluster já utilizam essas credenciais. O README e o roteiro refletem os novos fluxos.

## Atualização automática dos chamados

Foi validada a comunicação real entre três sessões independentes do Chrome, com cidadão, operador e gestor. Criar um chamado publicou um evento no RabbitMQ; o gateway o transmitiu por SSE e a fila do operador e os indicadores do gestor mudaram sem recarregar a página. A alteração para Em análise apareceu automaticamente em Meus chamados e nas etapas do protocolo. Após simular perda de rede no cidadão, a reconexão recuperou a situação Resolvida. Uma espera sem ações confirmou que a fila não fazia polling HTTP periódico.

O acesso SSE sem login retornou 401. A listagem Meus chamados respeitou a conta autenticada e omitiu dados internos. O teste conferiu layout de celular e ausência de erros JavaScript. O consumidor de notificações continuou aceitando eventos antigos sem proprietário e os novos eventos com identificação da conta.

Os 127 chamados gerados pelos testes anteriores foram removidos após backup local em `.local/backup-chamados-antes-da-limpeza.json`. O chamado real **OC-2026-0128** foi preservado com status **EM_ANALISE** e associado à conta do cidadão para aparecer em Meus chamados. Os chamados temporários da validação em tempo real também foram removidos ao final dos testes. Não foi reiniciada a numeração de protocolos.
