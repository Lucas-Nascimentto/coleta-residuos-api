const amqp = require('amqplib');
const { usuario } = require('../../shared/seguranca');
const { EXCHANGE, ROUTING_KEY } = require('../../shared/topologia');
const { log } = require('../../shared/telemetria');
const clientes = new Set();
let conectado = false, conexao, parado = false;
function enviar(cliente, dados) {
  if (cliente.res.destroyed || cliente.res.writableEnded) return;
  if (!cliente.res.write(`data: ${JSON.stringify(dados)}\n\n`)) cliente.res.end();
}
function instalar(app) {
  app.get('/eventos', (req, res) => {
    const u = usuario(req);
    if (!u) return res.status(401).json({ erro: 'NAO_AUTORIZADO', mensagem: 'Faça login para receber atualizações.' });
    if (!['cidadao', 'operador', 'gestor'].includes(u.papel)) return res.status(403).end();
    const protocolo = req.query.protocolo;
    if (protocolo && (typeof protocolo !== 'string' || !/^OC-\d{4}-\d{4,}$/.test(protocolo))) return res.status(400).json({ erro: 'REQUISICAO_INVALIDA', mensagem: 'Protocolo inválido.' });
    if (clientes.size >= 200) return res.status(503).json({ mensagem: 'Muitas conexões. Tente novamente em instantes.' });
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const cliente = { res, u, protocolo }; clientes.add(cliente);
    enviar(cliente, { tipo: 'conexao', online: conectado });
    enviar(cliente, { tipo: 'sincronizar' });
    const timer = setInterval(() => {
      if (u.exp <= Date.now() / 1000) return res.end();
      if (!res.write(': heartbeat\n\n')) res.end();
    }, 5000);
    res.once('close', () => { clearInterval(timer); clientes.delete(cliente); });
  });
}
function avisarConexao(online) {
  conectado = online;
  for (const c of clientes) {
    enviar(c, { tipo: 'conexao', online });
    if (online) enviar(c, { tipo: 'sincronizar' }); // recupera mudanças perdidas enquanto o broker estava fora
  }
}
function iniciar() {
  (async () => {
    while (!parado) {
      let atual;
      try {
        atual = await amqp.connect(process.env.RABBITMQ_URL, { timeout: 3000 }); conexao = atual;
        atual.on('error', (e) => log('warn', 'tempo_real_broker_erro', { erro: e.message }));
        const fechou = new Promise((r) => atual.once('close', r));
        const canal = await atual.createChannel();
        canal.on('error', (e) => log('warn', 'tempo_real_canal_erro', { erro: e.message }));
        canal.once('close', () => atual.close().catch(() => {}));
        await canal.assertExchange(EXCHANGE, 'topic', { durable: true });
        // Uma fila exclusiva por gateway: cada réplica recebe todos os eventos para seus navegadores.
        const fila = await canal.assertQueue('', { exclusive: true, autoDelete: true });
        for (const key of ['ocorrencia.criada', ROUTING_KEY]) await canal.bindQueue(fila.queue, EXCHANGE, key);
        await canal.consume(fila.queue, (msg) => {
          if (!msg) { atual.close().catch(() => {}); return; }
          try {
            const e = JSON.parse(msg.content.toString()), d = e.dados;
            if (e.versao !== 1 || !['ocorrencia.criada', ROUTING_KEY].includes(e.evento) || typeof d?.protocolo !== 'string') return;
            for (const c of clientes) {
              if (c.u.exp <= Date.now() / 1000) { c.res.end(); continue; }
              if (c.u.papel === 'cidadao' && d.criada_por !== c.u.sub && c.protocolo !== d.protocolo) continue;
              enviar(c, { tipo: 'atualizacao', evento: e.evento, protocolo: d.protocolo, status: d.status_novo });
            }
            log('info', 'tempo_real_evento', { correlation_id: e.correlation_id, id_evento: e.id_evento, evento: e.evento });
          } catch { log('warn', 'tempo_real_evento_invalido'); }
        }, { noAck: true });
        avisarConexao(true); log('info', 'tempo_real_conectado');
        await fechou;
      } catch (e) { log('warn', 'tempo_real_reconectando', { erro: e.message }); }
      avisarConexao(false); await atual?.close().catch(() => {});
      if (!parado) await new Promise((r) => setTimeout(r, 2000));
    }
  })();
}
async function fechar() {
  parado = true;
  for (const c of clientes) c.res.end();
  try { await conexao?.close(); } catch {}
}
module.exports = { instalar, iniciar, fechar };
