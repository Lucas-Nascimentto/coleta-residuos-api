// Consome "ocorrencia.status.alterado" e notifica o cidadão.
// Topologia (declarada aqui, de forma idempotente):
//   exchange  ocorrencias (topic) --[ocorrencia.status.alterado]--> fila notificacoes
//   falha     -> fila notificacoes.retry.N (sem consumidor, TTL = atraso do N-ésimo retry)
//                 -> ao expirar volta para a exchange e cai de novo em notificacoes
//   esgotou   -> fila notificacoes.dlq (Dead Letter Queue, para investigação manual)
const amqp = require('amqplib');
const http = require('node:http');

const URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
const PORT = process.env.PORT || 3000; // só para /health (probes do Kubernetes)
const ATRASOS_MS = (process.env.RETRY_ATRASOS_MS || '2000,8000,30000').split(',').map(Number); // backoff exponencial aproximado
const PROB_FALHA = Number(process.env.SIMULAR_FALHA_PROB || 0); // 0..1: falhas aleatórias, para demonstração

const EXCHANGE = 'ocorrencias';
const ROUTING_KEY = 'ocorrencia.status.alterado';
const FILA = 'notificacoes';
const FILA_DLQ = 'notificacoes.dlq';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let conectado = false;
const processados = new Set(); // idempotência: a entrega é "pelo menos uma vez", então deduplicamos por id_evento

/** Envio de e-mail/SMS (simulado). Troque por SMTP/SES/Twilio aqui. */
async function enviarNotificacao({ protocolo, status_novo, contato }) {
  if (!contato) { console.log(`[notificacao] ${protocolo}: sem contato, nada a enviar`); return; }
  if (contato.startsWith('falha@') || Math.random() < PROB_FALHA) throw new Error('provedor de e-mail indisponível (simulado)');
  console.log(`[notificacao] E-mail enviado para ${contato}: sua ocorrência ${protocolo} agora está "${status_novo}".`);
}

async function declararTopologia(canal) {
  await canal.assertExchange(EXCHANGE, 'topic', { durable: true });
  await canal.assertQueue(FILA, { durable: true });
  await canal.bindQueue(FILA, EXCHANGE, ROUTING_KEY);
  await canal.assertQueue(FILA_DLQ, { durable: true });
  for (let i = 0; i < ATRASOS_MS.length; i++) {
    await canal.assertQueue(`${FILA}.retry.${i + 1}`, {
      durable: true,
      arguments: { 'x-message-ttl': ATRASOS_MS[i], 'x-dead-letter-exchange': EXCHANGE, 'x-dead-letter-routing-key': ROUTING_KEY }
    });
  }
}

async function tratar(canal, msg) {
  const tentativas = Number(msg.properties.headers?.['x-tentativas'] || 0);
  let evento;
  try { evento = JSON.parse(msg.content.toString()); }
  catch { // mensagem corrompida: retry não adianta, vai direto para a DLQ
    canal.sendToQueue(FILA_DLQ, msg.content, { persistent: true, headers: { motivo: 'json_invalido' } });
    return canal.ack(msg);
  }

  if (processados.has(evento.id_evento)) { console.log(`[consumidor] evento ${evento.id_evento} duplicado, ignorando`); return canal.ack(msg); }

  try {
    await enviarNotificacao(evento.dados);
    processados.add(evento.id_evento);
    if (processados.size > 10000) processados.delete(processados.values().next().value);
    canal.ack(msg);
  } catch (e) {
    if (tentativas < ATRASOS_MS.length) {
      console.warn(`[consumidor] falha (${e.message}); retry ${tentativas + 1}/${ATRASOS_MS.length} em ${ATRASOS_MS[tentativas]}ms`);
      canal.sendToQueue(`${FILA}.retry.${tentativas + 1}`, msg.content, {
        persistent: true, contentType: 'application/json', messageId: msg.properties.messageId,
        headers: { ...msg.properties.headers, 'x-tentativas': tentativas + 1 }
      });
    } else {
      console.error(`[consumidor] ${evento.dados?.protocolo}: tentativas esgotadas, enviando para a DLQ`);
      canal.sendToQueue(FILA_DLQ, msg.content, {
        persistent: true, contentType: 'application/json', messageId: msg.properties.messageId,
        headers: { ...msg.properties.headers, motivo: e.message, 'x-tentativas': tentativas }
      });
    }
    canal.ack(msg); // a mensagem foi redirecionada (retry ou DLQ): confirmar a original
  }
}

async function executar() {
  while (true) {
    try {
      const conexao = await amqp.connect(URL);
      conexao.on('error', (e) => console.error('[consumidor] erro na conexão:', e.message));
      const fechou = new Promise((resolve) => conexao.on('close', resolve));
      const canal = await conexao.createChannel();
      await declararTopologia(canal);
      await canal.prefetch(10); // no máximo 10 mensagens em processamento por réplica
      await canal.consume(FILA, (msg) => msg && tratar(canal, msg).catch((e) => { console.error(e); canal.nack(msg, false, false); }));
      conectado = true;
      console.log(`[consumidor] aguardando mensagens na fila "${FILA}" (retry: ${ATRASOS_MS.join('/')} ms)`);
      await fechou;
      console.warn('[consumidor] conexão perdida, reconectando...');
    } catch (e) {
      console.warn(`[consumidor] RabbitMQ indisponível: ${e.message}`);
    }
    conectado = false;
    await sleep(2000);
  }
}

// /health: liveness (processo vivo). /ready: só quando está consumindo da fila.
http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ status: 'ok', servico: 'notificacoes-service', consumindo: conectado })); }
  if (req.url === '/ready') { res.writeHead(conectado ? 200 : 503); return res.end(conectado ? 'pronto' : 'sem broker'); }
  res.writeHead(404); res.end();
}).listen(PORT);

process.on('SIGTERM', () => process.exit(0));
executar();
