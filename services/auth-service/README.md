# auth-service

Contas locais `cidadao`, `operador` e `gestor`, com senhas fornecidas por Secret/.env e hashes scrypt em memória. `POST /auth/login` emite JWT HS256 de 15 minutos. Não há cadastro nem refresh; isso é suficiente para a bancada de papéis.

Todos os serviços publicam `/health` e `/metrics`; Ocorrências e Notificações também usam `/ready` para dependências. Logs JSON vão ao stdout e opcionalmente ao Loki com Correlation ID.

Execute pelo [README principal](../../README.md). Build pela raiz: `docker build -f services/Dockerfile --build-arg SERVICE=auth-service -t coleta/auth-service:dev .`. Contratos em [docs/openapi.yaml](../../docs/openapi.yaml) e [evento-status.schema.json](../../docs/evento-status.schema.json).
