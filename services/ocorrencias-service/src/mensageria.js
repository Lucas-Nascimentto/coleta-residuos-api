// Adaptador de mensageria (RabbitMQ). Interface pública: iniciar(), publicar(dados), pronta(), fechar().
// Para migrar para SNS/SQS na AWS, basta reimplementar estas funções: o resto do serviço não muda.
const amqp = require('amqplib');
const crypto = require('node:crypto');

const URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
const EXCHANGE = 'ocorrencias';
const ROUTING_KEY = 'ocorrencia.status.alterado';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let conexao = null;
let canal = null;
let parado = false;

/** Mantém a conexão viva em segundo plano: reconecta sozinho se o broker cair e voltar. */
function iniciar() {
  (async () => {
    while (!parado) {
      try {
        conexao = await amqp.connect(URL);
        conexao.on('error', (e) => console.error('[mensageria] erro na conexão:', e.message));
        const fechou = new Promise((resolve) => conexao.on('close', resolve));
        canal = await conexao.createConfirmChannel(); // confirm channel: sabemos se o broker aceitou
        canal.on('error', (e) => console.error('[mensageria] erro no canal:', e.message));
        await canal.assertExchange(EXCHANGE, 'topic', { durable: true });
        console.log('[mensageria] conectado ao RabbitMQ');
        await fechou;
        console.warn('[mensageria] conexão perdida, reconectando...');
      } catch (e) {
        console.warn(`[mensageria] RabbitMQ indisponível: ${e.message}`);
      }
      canal = null;
      if (!parado) await sleep(2000);
    }
  })();
}

const pronta = () => canal !== null;

/** Publica evento versionado (contrato JSON v1). Resolve quando o broker CONFIRMA o recebimento. */
function publicar({ protocolo, status_anterior, status_novo, id_bairro, contato }) {
  if (!canal) return Promise.reject(new Error('broker indisponível'));
  const evento = {
    evento: ROUTING_KEY,
    versao: 1,
    id_evento: crypto.randomUUID(),
    ocorrido_em: new Date().toISOString(),
    dados: { protocolo, status_anterior, status_novo, id_bairro, contato: contato || null }
  };
  return new Promise((resolve, reject) => {
    try {
      canal.publish(EXCHANGE, ROUTING_KEY, Buffer.from(JSON.stringify(evento)),
        { persistent: true, contentType: 'application/json', messageId: evento.id_evento },
        (err) => (err ? reject(err) : resolve(evento)));
    } catch (e) { reject(e); }
  });
}

async function fechar() {
  parado = true;
  try { await canal?.close(); await conexao?.close(); } catch { /* ignora */ }
}

module.exports = { iniciar, publicar, pronta, fechar, ROUTING_KEY };
