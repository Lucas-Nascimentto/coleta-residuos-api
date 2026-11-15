# Notificações Service

**Responsabilidade:** consumir eventos do Message Broker e notificar o
cidadão (e-mail/SMS) sobre mudanças no status da ocorrência aberta.

**Não possui banco de dados próprio** — é um consumidor stateless da fila.

**Resiliência:** retries com backoff exponencial; mensagens que falham após
N tentativas vão para a Dead Letter Queue para investigação manual.

**Status:** implementado (Etapa 3). `src/consumidor.js` consome a fila `notificacoes`; falhas vão para filas de
retry com atraso crescente (2 s, 8 s, 30 s) e, esgotadas as tentativas, para `notificacoes.dlq`. Deduplica por
`id_evento` (entrega "pelo menos uma vez"). O envio de e-mail é **simulado** (log); ponto de troca: `enviarNotificacao()`.
Contato `falha@...` força falha, para demonstrar retry e DLQ.
