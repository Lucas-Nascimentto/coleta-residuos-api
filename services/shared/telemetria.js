const { randomUUID } = require('node:crypto');
const os = require('node:os');
const servico = process.env.SERVICE_NAME || 'servico';
const instancia = os.hostname();
const contadores = new Map();
const duracoes = new Map();
const limites = [0.005, 0.025, 0.1, 0.5, 1, 2.5, 5, 10];
let pendentes = 0;

// Envio limitado e assíncrono: falha de telemetria nunca bloqueia regra de negócio.
function log(nivel, mensagem, campos = {}) {
  const linha = { timestamp: new Date().toISOString(), nivel, servico, instancia, mensagem, ...campos };
  process.stdout.write(JSON.stringify(linha) + '\n');
  if (!process.env.LOKI_URL || pendentes >= 50) return;
  pendentes++;
  fetch(`${process.env.LOKI_URL}/loki/api/v1/push`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(1500),
    body: JSON.stringify({ streams: [{ stream: { servico, nivel, instancia }, values: [[`${BigInt(Date.now()) * 1000000n}`, JSON.stringify(linha)]] }] })
  }).catch(() => {}).finally(() => pendentes--);
}
function metricas() {
  const linhas = ['# TYPE http_requests_total counter', '# TYPE http_request_duration_seconds histogram'];
  for (const [labels, n] of contadores) linhas.push(`http_requests_total{${labels}} ${n}`);
  for (const [labels, d] of duracoes) {
    limites.forEach((l, i) => linhas.push(`http_request_duration_seconds_bucket{${labels},le="${l}"} ${d.buckets[i]}`));
    linhas.push(`http_request_duration_seconds_bucket{${labels},le="+Inf"} ${d.n}`,
      `http_request_duration_seconds_sum{${labels}} ${d.soma}`,
      `http_request_duration_seconds_count{${labels}} ${d.n}`);
  }
  linhas.push('# TYPE process_uptime_seconds gauge', `process_uptime_seconds ${process.uptime()}`,
    '# TYPE process_resident_memory_bytes gauge', `process_resident_memory_bytes ${process.memoryUsage().rss}`);
  return linhas.join('\n') + '\n';
}
function middleware(req, res, next) {
  req.correlationId = /^[a-zA-Z0-9_-]{1,80}$/.test(req.get('x-correlation-id') || '') ? req.get('x-correlation-id') : randomUUID();
  res.set('x-correlation-id', req.correlationId);
  res.set('x-instance-id', instancia);
  res.set('x-content-type-options', 'nosniff');
  const inicio = performance.now();
  res.on('finish', () => {
    if (['/metrics', '/health', '/ready'].includes(req.path)) return;
    const segundos = (performance.now() - inicio) / 1000;
    const rota = req.route?.path || 'outra'; // nunca usa protocolo/ID como label (cardinalidade limitada)
    const labels = `servico="${servico}",metodo="${req.method}",rota="${rota}",status="${res.statusCode}"`;
    contadores.set(labels, (contadores.get(labels) || 0) + 1);
    const chave = `servico="${servico}",metodo="${req.method}",rota="${rota}"`;
    const d = duracoes.get(chave) || { n: 0, soma: 0, buckets: limites.map(() => 0) };
    d.n++; d.soma += segundos;
    limites.forEach((l, i) => { if (segundos <= l) d.buckets[i]++; });
    duracoes.set(chave, d);
    log(res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', 'http_request', {
      correlation_id: req.correlationId, metodo: req.method, rota, status: res.statusCode, duracao_ms: Number((segundos * 1000).toFixed(2))
    });
  });
  next();
}
function instalar(app) {
  app.disable('x-powered-by');
  app.use(middleware);
  app.get('/metrics', (_req, res) => res.type('text/plain').send(metricas()));
}
function erros(err, req, res, _next) {
  const status = err.type === 'entity.too.large' ? 413 : err instanceof SyntaxError ? 400 : 503;
  log(status === 503 ? 'error' : 'warn', 'request_error', { correlation_id: req.correlationId, erro: err.message });
  res.status(status).json({ erro: status === 503 ? 'SERVICO_INDISPONIVEL' : 'REQUISICAO_INVALIDA', mensagem: status === 503 ? 'Dependência temporariamente indisponível. Tente novamente.' : 'JSON inválido ou corpo muito grande.' });
}
module.exports = { log, instalar, erros, instancia, metricas };
