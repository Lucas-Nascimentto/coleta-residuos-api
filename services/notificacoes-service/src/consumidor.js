const amqp = require('amqplib');
const express = require('express');
const { MongoClient } = require('mongodb');
const { declarar, eventoValido, FILA, FILA_DLQ, ATRASOS } = require('../../shared/topologia');
const { instalar, log } = require('../../shared/telemetria');
const app = express();
let conectado = false, banco, conexao, parado = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
instalar(app);
app.get('/health', (_req, res) => res.json({ status: 'ok', servico: 'notificacoes-service', consumindo: conectado }));
app.get('/ready', (_req, res) => res.status(conectado ? 200 : 503).json({ consumindo: conectado }));
function redirecionar(canal, fila, msg, headers) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout na confirmacao do broker')), 3000);
    try {
      canal.sendToQueue(fila, msg.content, { persistent: true, contentType: 'application/json',
        messageId: msg.properties.messageId, correlationId: msg.properties.correlationId, headers },
        (e) => { clearTimeout(timer); e ? reject(e) : resolve(); });
    } catch (e) { clearTimeout(timer); reject(e); }
  });
}
async function tratar(canal, msg) {
  const tentativas = Number(msg.properties.headers?.['x-tentativas'] || 0);
  let evento;
  try { evento = JSON.parse(msg.content.toString()); } catch {}
  if (!eventoValido(evento)) {
    await redirecionar(canal, FILA_DLQ, msg, { motivo: 'contrato_invalido' });
    log('error', 'evento_invalido_dlq', { correlation_id: msg.properties.correlationId });
    canal.ack(msg); return;
  }
  const campos = { correlation_id: evento.correlation_id, id_evento: evento.id_evento, protocolo: evento.dados.protocolo };
  try {
    const col = banco.db('notificacoes').collection('entregas');
    // Ledger de envio SIMULADO: a insercao com _id unico e o proprio efeito de negocio.
    // Sobrevive a reinicio e deduplica entre replicas, sem promessa de exactly-once em SMTP real.
    if (await col.findOne({ _id: evento.id_evento })) {
      log('info', 'evento_duplicado_ignorado', campos); canal.ack(msg); return;
    }
    if (evento.dados.contato?.startsWith('falha@')) throw new Error('provedor indisponivel (simulado)');
    try {
      await col.insertOne({ _id: evento.id_evento, protocolo: evento.dados.protocolo, status: evento.dados.status_novo,
        correlation_id: evento.correlation_id, enviado_em: new Date().toISOString(), simulado: true });
      log('info', 'notificacao_simulada_registrada', { ...campos, status: evento.dados.status_novo });
    } catch (e) { if (e.code !== 11000) throw e; log('info', 'evento_duplicado_ignorado', campos); }
    canal.ack(msg);
  } catch (e) {
    const retry = tentativas < ATRASOS.length;
    await redirecionar(canal, retry ? `${FILA}.retry.${tentativas + 1}` : FILA_DLQ, msg, {
      ...msg.properties.headers, 'x-tentativas': tentativas + 1, motivo: e.message
    });
    log(retry ? 'warn' : 'error', retry ? 'notificacao_retry' : 'notificacao_dlq', {
      ...campos, tentativa: tentativas + 1, atraso_ms: retry ? ATRASOS[tentativas] : 0, erro: e.message
    });
    canal.ack(msg); // apenas DEPOIS da confirmacao da copia pelo broker
  }
}
async function executar() {
  banco = new MongoClient(process.env.MONGO_URL, { maxPoolSize: 5, serverSelectionTimeoutMS: 2000, socketTimeoutMS: 4000, waitQueueTimeoutMS: 2000 });
  while (!parado) {
    let atual;
    try {
      await banco.connect();
      atual = await amqp.connect(process.env.RABBITMQ_URL, { timeout: 3000 }); conexao = atual;
      atual.on('error', (e) => log('error', 'broker_erro', { erro: e.message }));
      const fechou = new Promise((r) => atual.once('close', r));
      const canal = await atual.createConfirmChannel();
      canal.on('error', (e) => log('error', 'canal_erro', { erro: e.message }));
      canal.once('close', () => { conectado = false; atual.close().catch(() => {}); });
      await declarar(canal); await canal.prefetch(10);
      await canal.consume(FILA, (msg) => {
        if (!msg) { atual.close().catch(() => {}); return; }
        tratar(canal, msg).catch((e) => {
          log('error', 'consumo_falhou', { erro: e.message });
          // Conexao e reiniciada: mensagens nao confirmadas voltam para a fila.
          atual.close().catch(() => {});
        });
      });
      conectado = true; log('info', 'consumidor_conectado');
      await fechou;
    } catch (e) { log('warn', 'consumidor_reconectando', { erro: e.message }); }
    conectado = false; await atual?.close().catch(() => {});
    if (!parado) await sleep(2000);
  }
}
const server = app.listen(process.env.PORT || 3000, () => log('info', 'servico_iniciado'));
process.on('SIGTERM', async () => {
  parado = true; conectado = false; server.close();
  await conexao?.close().catch(() => {}); await banco?.close(); process.exit(0);
});
executar().catch((e) => { log('error', 'inicializacao_falhou', { erro: e.message }); process.exit(1); });
