# coleta-service

Catálogo fixo de bairros, cronograma e status no fuso America/Bahia. `/veiculos` e `/veiculos/:id/rota` simulam GPS com base no relógio, sem estado por réplica. `/bairros` também é usado pelo serviço de Ocorrências. Exige token de serviço internamente.

Todos os serviços publicam `/health` e `/metrics`; Ocorrências e Notificações também usam `/ready` para dependências. Logs JSON vão ao stdout e opcionalmente ao Loki com Correlation ID.

Execute pelo [README principal](../../README.md). Build pela raiz: `docker build -f services/Dockerfile --build-arg SERVICE=coleta-service -t coleta/coleta-service:dev .`. Contratos em [docs/openapi.yaml](../../docs/openapi.yaml) e [evento-status.schema.json](../../docs/evento-status.schema.json).
