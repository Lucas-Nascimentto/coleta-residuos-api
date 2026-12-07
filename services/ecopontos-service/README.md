# ecopontos-service

Catálogo fixo de quatro ecopontos, filtro por material e distância Haversine com `lat`/`lon`. Rejeita coordenadas ausentes, vazias e fora de faixa. Exige token de serviço internamente.

Todos os serviços publicam `/health` e `/metrics`; Ocorrências e Notificações também usam `/ready` para dependências. Logs JSON vão ao stdout e opcionalmente ao Loki com Correlation ID.

Execute pelo [README principal](../../README.md). Build pela raiz: `docker build -f services/Dockerfile --build-arg SERVICE=ecopontos-service -t coleta/ecopontos-service:dev .`. Contratos em [docs/openapi.yaml](../../docs/openapi.yaml) e [evento-status.schema.json](../../docs/evento-status.schema.json).
