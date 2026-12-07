const EXCHANGE = 'ocorrencias';
const ROUTING_KEY = 'ocorrencia.status.alterado';
const FILA = 'notificacoes';
const FILA_DLQ = 'notificacoes.dlq';
const ATRASOS = [2000, 8000, 32000];
async function declarar(canal) {
  await canal.assertExchange(EXCHANGE, 'topic', { durable: true });
  await canal.assertQueue(FILA, { durable: true });
  await canal.bindQueue(FILA, EXCHANGE, ROUTING_KEY);
  await canal.assertQueue(FILA_DLQ, { durable: true });
  for (let i = 0; i < ATRASOS.length; i++) {
    await canal.assertQueue(`${FILA}.retry.${i + 1}`, { durable: true, arguments: {
      'x-message-ttl': ATRASOS[i], 'x-dead-letter-exchange': EXCHANGE, 'x-dead-letter-routing-key': ROUTING_KEY
    } });
  }
}
function eventoValido(e) {
  const d = e?.dados;
  const objeto = (v, chaves, opcionais = []) => v && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).every((k) => [...chaves, ...opcionais].includes(k)) && chaves.every((k) => Object.hasOwn(v, k));
  return Boolean(objeto(e, ['versao', 'evento', 'id_evento', 'correlation_id', 'ocorrido_em', 'dados']) &&
    objeto(d, ['protocolo', 'id_bairro', 'status_anterior', 'status_novo', 'contato'], ['criada_por']) &&
    (d.criada_por === undefined || d.criada_por === null || typeof d.criada_por === 'string') &&
    e.versao === 1 && e.evento === ROUTING_KEY && typeof e.id_evento === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e.id_evento) &&
    typeof e.correlation_id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(e.correlation_id) &&
    typeof e.ocorrido_em === 'string' && Number.isFinite(Date.parse(e.ocorrido_em)) &&
    typeof d.protocolo === 'string' && typeof d.id_bairro === 'string' &&
    ['ABERTA', 'EM_ANALISE'].includes(d.status_anterior) &&
    ({ ABERTA: 'EM_ANALISE', EM_ANALISE: 'RESOLVIDA' })[d.status_anterior] === d.status_novo &&
    (d.contato === null || typeof d.contato === 'string'));
}
module.exports = { EXCHANGE, ROUTING_KEY, FILA, FILA_DLQ, ATRASOS, declarar, eventoValido };
