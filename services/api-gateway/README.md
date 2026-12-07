# api-gateway

Serve a interface de demonstração e Swagger em `/docs`; encaminha rotas para os serviços com timeout de 8 s, token de serviço de 60 s e Correlation ID. `/diagnostico` mede DNS e latência. Sem banco de negócio.

Todos os serviços publicam `/health` e `/metrics`; Ocorrências e Notificações também usam `/ready` para dependências. Logs JSON vão ao stdout e opcionalmente ao Loki com Correlation ID.

Execute pelo [README principal](../../README.md). Build pela raiz: `docker build -f services/Dockerfile --build-arg SERVICE=api-gateway -t coleta/api-gateway:dev .`. Contratos em [docs/openapi.yaml](../../docs/openapi.yaml) e [evento-status.schema.json](../../docs/evento-status.schema.json).
