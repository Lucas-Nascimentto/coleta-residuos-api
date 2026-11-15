# Ocorrências Service

**Responsabilidade:** registro de ocorrências do cidadão (coleta não
realizada, acúmulo irregular, container danificado, descarte de entulho) e
consulta por protocolo. Ao mudar o status de uma ocorrência, publica um
evento no Message Broker — não envia notificação diretamente.

**Dado próprio:** MongoDB (documentos com estrutura variável entre tipos de
ocorrência).

**Contrato:** `POST /ocorrencias`, `GET /ocorrencias/{protocolo}`.
**Evento publicado:** `ocorrencia.status.alterado`.

**Status:** implementado (Etapa 2/3).
- `POST /ocorrencias`, `GET /ocorrencias/{protocolo}` (consulta pública, sem dados pessoais) e
  `PATCH /ocorrencias/{protocolo}/status` (`ABERTA → EM_ANALISE → RESOLVIDA`, exige header `x-api-key`;
  provisório até o Auth Service/JWT existir).
- Valida o bairro chamando o Coleta Service por REST, com **timeout + circuit breaker** (`src/circuitBreaker.js`).
- Publica `ocorrencia.status.alterado` (JSON v1) no RabbitMQ; se o broker estiver fora, o evento fica
  pendente no banco e é reenviado depois (**outbox**). A mensageria está isolada em `src/mensageria.js`.
- Persistência: MongoDB quando `MONGO_URL` está definida; memória caso contrário. Protocolo com contador atômico.
- `GET /health` (liveness) e `GET /ready` (readiness).
