# notificacoes-service

Consome RabbitMQ com prefetch 10, confirma apenas após processamento ou cópia confirmada para retry/DLQ. Ledger de entrega simulada em banco `notificacoes`, pool de 5 conexões e chave única por evento para deduplicação entre reinícios/réplicas. Retry de 2/8/32 s; depois DLQ. Contato `falha@...` força falha de provedor. Não envia e-mail/SMS real.

Todos os serviços publicam `/health` e `/metrics`; Ocorrências e Notificações também usam `/ready` para dependências. Logs JSON vão ao stdout e opcionalmente ao Loki com Correlation ID.

Execute pelo [README principal](../../README.md). Build pela raiz: `docker build -f services/Dockerfile --build-arg SERVICE=notificacoes-service -t coleta/notificacoes-service:dev .`. Contratos em [docs/openapi.yaml](../../docs/openapi.yaml) e [evento-status.schema.json](../../docs/evento-status.schema.json).
