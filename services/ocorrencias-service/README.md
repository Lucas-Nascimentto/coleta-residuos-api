# ocorrencias-service

Mongo com pool de 10 conexões, contador atômico de protocolos e índice único. Transições condicionais ABERTA → EM_ANALISE → RESOLVIDA exigem JWT operador/gestor. Estado e eventos são gravados no mesmo documento (outbox atômica). Coleta é chamada com timeout de 2 s e circuit breaker por processo (3 falhas, espera 10 s, uma sondagem). Reenvia outbox a cada 2 s com IDs estáveis e confirmação RabbitMQ.

Todos os serviços publicam `/health` e `/metrics`; Ocorrências e Notificações também usam `/ready` para dependências. Logs JSON vão ao stdout e opcionalmente ao Loki com Correlation ID.

Execute pelo [README principal](../../README.md). Build pela raiz: `docker build -f services/Dockerfile --build-arg SERVICE=ocorrencias-service -t coleta/ocorrencias-service:dev .`. Contratos em [docs/openapi.yaml](../../docs/openapi.yaml) e [evento-status.schema.json](../../docs/evento-status.schema.json).
