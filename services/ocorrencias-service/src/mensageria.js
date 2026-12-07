const amqp = require('amqplib');
const { EXCHANGE, declarar } = require('../../shared/topologia');
const { log } = require('../../shared/telemetria');
let conexao, canal, parado = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function iniciar() {
  (async () => {
    while (!parado) {
      let atual;
      try {
        atual = await amqp.connect(process.env.RABBITMQ_URL, { timeout: 3000 });
        conexao = atual;
        atual.on('error', (e) => log('error', 'broker_erro', { erro: e.message }));
        const fechou = new Promise((r) => atual.once('close', r));
        const novo = await atual.createConfirmChannel();
        novo.on('error', (e) => log('error', 'canal_erro', { erro: e.message }));
        novo.once('close', () => { if (canal === novo) canal = null; atual.close().catch(() => {}); });
        await declarar(novo);
        canal = novo;
        log('info', 'broker_conectado');
        await fechou;
      } catch (e) { log('warn', 'broker_reconectando', { erro: e.message }); }
      canal = null;
      await atual?.close().catch(() => {});
      if (!parado) await sleep(2000);
    }
  })();
}
const pronta = () => Boolean(canal);
function publicar(evento) {
  if (!canal) return Promise.reject(new Error('broker indisponivel'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout na confirmacao do broker')), 3000);
    try {
      canal.publish(EXCHANGE, evento.evento, Buffer.from(JSON.stringify(evento)), {
        persistent: true, contentType: 'application/json', messageId: evento.id_evento, correlationId: evento.correlation_id
      }, (err) => { clearTimeout(timer); err ? reject(err) : resolve(); });
    } catch (e) { clearTimeout(timer); reject(e); }
  });
}
async function fechar() { parado = true; canal = null; try { await conexao?.close(); } catch {} }
module.exports = { iniciar, publicar, pronta, fechar };
