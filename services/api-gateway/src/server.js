const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns').promises;
const swagger = require('swagger-ui-express');
const YAML = require('yaml');
const { tokenServico } = require('../../shared/seguranca');
const { instalar, log, erros } = require('../../shared/telemetria');
const app = express();
const tempoReal = require('./tempoReal');
const destinos = {
  bairros: process.env.COLETA_SERVICE_URL || 'http://coleta-service:3000',
  veiculos: process.env.COLETA_SERVICE_URL || 'http://coleta-service:3000',
  ecopontos: process.env.ECOPONTOS_SERVICE_URL || 'http://ecopontos-service:3000',
  ocorrencias: process.env.OCORRENCIAS_SERVICE_URL || 'http://ocorrencias-service:3000',
  auth: process.env.AUTH_SERVICE_URL || 'http://auth-service:3000'
};
instalar(app);
app.use(express.raw({ type: 'application/json', limit: '10kb' }));
tempoReal.instalar(app);
app.get('/health', (_req, res) => res.json({ status: 'ok', servico: 'api-gateway' }));
const docs = fs.existsSync('/docs/openapi.yaml') ? '/docs' : path.resolve(__dirname, '../../../docs');
app.get('/openapi.yaml', (_req, res) => res.sendFile(path.join(docs, 'openapi.yaml')));
app.use('/docs', swagger.serve, swagger.setup(YAML.parse(fs.readFileSync(path.join(docs, 'openapi.yaml'), 'utf8'))));
app.use(express.static(path.join(__dirname, 'public')));

// Prova de descoberta de nomes e latência; as URLs são de configuração, não de entrada do usuário.
app.get('/diagnostico', async (req, res) => {
  const servicos = await Promise.all(Object.entries(destinos).filter(([k]) => k !== 'veiculos').map(async ([nome, url]) => {
    const inicio = performance.now();
    try {
      const enderecos = await dns.lookup(new URL(url).hostname, { all: true });
      const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000), headers: { 'x-correlation-id': req.correlationId } });
      await r.arrayBuffer();
      return { nome, destino: url, enderecos: enderecos.map((e) => e.address), status: r.status, latencia_ms: Math.round(performance.now() - inicio) };
    } catch { return { nome, destino: url, status: 'indisponivel', latencia_ms: Math.round(performance.now() - inicio) }; }
  }));
  res.json({ correlation_id: req.correlationId, servicos });
});
app.use(async (req, res, next) => {
  const destino = destinos[req.path.split('/')[1]];
  if (!destino) return next();
  try {
    const headers = { 'x-correlation-id': req.correlationId, 'x-service-token': tokenServico('api-gateway') };
    if (req.get('authorization')) headers.authorization = req.get('authorization');
    if (req.get('content-type')) headers['content-type'] = req.get('content-type');
    let r;
    const leitura = ['GET', 'HEAD'].includes(req.method);
    for (let tentativa = 0; tentativa < (leitura ? 2 : 1); tentativa++) {
      try {
        r = await fetch(destino + req.originalUrl, { method: req.method, headers,
          body: leitura ? undefined : req.body, signal: AbortSignal.timeout(leitura ? 3500 : 8000) });
        if (r.status < 500 || tentativa === 1 || !leitura) break;
        await r.arrayBuffer();
      } catch (e) { if (!leitura || tentativa === 1) throw e; }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const corpo = await r.arrayBuffer();
    if (r.status >= 500) {
      return res.status(503).json({ erro: 'SERVICO_INDISPONIVEL', mensagem: 'Serviço temporariamente indisponível. Tente novamente.' });
    }
    res.set('x-backend-instance', r.headers.get('x-instance-id') || 'auth');
    for (const h of ['content-type', 'cache-control', 'location']) {
      if (r.headers.has(h)) res.set(h, r.headers.get(h));
    }
    res.status(r.status).send(Buffer.from(corpo));
  } catch (e) {
    log('error', 'upstream_indisponivel', { correlation_id: req.correlationId, destino, erro: e.message });
    res.status(503).json({ erro: 'SERVICO_INDISPONIVEL', mensagem: 'Serviço temporariamente indisponível. Tente novamente.' });
  }
});
app.use((_req, res) => res.status(404).json({ erro: 'ROTA_INEXISTENTE', mensagem: 'Rota não encontrada.' }));
app.use(erros);
const server = app.listen(process.env.PORT || 3000, () => log('info', 'servico_iniciado'));
tempoReal.iniciar();
process.on('SIGTERM', async () => { await tempoReal.fechar(); server.close(() => process.exit(0)); });
