// Bancada LOCAL. Interrompe temporariamente containers deste Compose e os religa em finally.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { chamar, login, env, raiz } = require('./http');
const { randomUUID } = require('node:crypto');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const k8s = process.argv.includes('--k8s');
function executar(cmd, args) { return execFileSync(cmd, args, { cwd: raiz, encoding: 'utf8', timeout: 150000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function kubectl(...args) { return executar('kubectl', ['--context', 'kind-coleta', '-n', 'coleta', ...args]); }
function docker(...args) {
  if (!k8s) return executar('docker', args);
  if (args[0] === 'kill') return kubectl('delete', 'pod', args[1], '--wait=false');
  if (args[0] === 'start') return ''; // Deployment recria o pod morto automaticamente.
  if (args[0] === 'exec') return kubectl('exec', args[1], '--', ...args.slice(2));
  throw new Error('Comando de bancada não suportado no Kubernetes');
}
function compose(...args) {
  if (!k8s) return docker('compose', ...args);
  if (args[0] === 'ps') return kubectl('get', 'pods', '-l', `app=${args[2]}`, '-o', 'jsonpath={range .items[*]}{.metadata.name}{"\\n"}{end}');
  if (args[0] === 'exec') return kubectl('exec', `deployment/${args[2]}`, '--', ...args.slice(3));
  if (args[0] === 'stop') {
    kubectl('scale', `deployment/${args[1]}`, '--replicas=0');
    const pods = kubectl('get', 'pods', '-l', `app=${args[1]}`, '-o', 'name');
    if (pods) kubectl('wait', '--for=delete', ...pods.split(/\s+/), '--timeout=90s');
    return '';
  }
  if (args[0] === 'start' || args[0] === 'restart') {
    const svc = args[1];
    if (args[0] === 'restart') kubectl('rollout', 'restart', `deployment/${svc}`);
    else kubectl('scale', `deployment/${svc}`, `--replicas=${['coleta-service', 'ocorrencias-service', 'ecopontos-service'].includes(svc) ? 2 : 1}`);
    const resultado = kubectl('rollout', 'status', `deployment/${svc}`, '--timeout=120s');
    return resultado;
  }
  throw new Error('Comando de bancada não suportado no Kubernetes');
}
function noServico(servico, js) { return JSON.parse(compose('exec', '-T', servico, 'node', '-e', js)); }
function entregas(protocolo) {
  return noServico('notificacoes-service', `const {MongoClient}=require('mongodb'); (async()=>{const c=await MongoClient.connect(process.env.MONGO_URL);console.log(JSON.stringify(await c.db('notificacoes').collection('entregas').find({protocolo:${JSON.stringify(protocolo)}}).toArray()));await c.close()})().catch(e=>{console.error(e.message);process.exit(1)});`);
}
function documento(protocolo) {
  return noServico('ocorrencias-service', `const {MongoClient}=require('mongodb'); (async()=>{const c=await MongoClient.connect(process.env.MONGO_URL);console.log(JSON.stringify(await c.db('ocorrencias').collection('ocorrencias').findOne({protocolo:${JSON.stringify(protocolo)}})));await c.close()})().catch(e=>{console.error(e.message);process.exit(1)});`);
}
async function aguardar(nome, condicao, timeout = 60000) {
  const fim = Date.now() + timeout;
  let ultimo;
  while (Date.now() < fim) {
    try { if (await condicao()) { console.log(`OK ${nome}`); return; } } catch (e) { ultimo = e.message; }
    await pausa(1500);
  }
  throw new Error(`Timeout: ${nome}${ultimo ? ` (${ultimo})` : ''}`);
}
async function criar(contato = 'cidadao@exemplo.com') {
  const r = await chamar('POST', '/ocorrencias', { id_bairro: 'BR001', tipo: 'acumulo_irregular', descricao: 'Bancada de caos', contato });
  assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json.protocolo;
}
async function fila(nome) {
  if (k8s) {
    // Consulta dentro do pod: nao depende do port-forward do painel apos recriar o broker.
    const filas = JSON.parse(kubectl('exec', 'deployment/rabbitmq', '--', 'rabbitmqctl', 'list_queues', '--formatter', 'json', '--silent', 'name', 'messages', 'messages_ready'));
    const resultado = filas.find((f) => f.name === nome);
    assert.ok(resultado, `Fila ${nome} precisa existir`);
    return resultado;
  }
  const r = await fetch(`http://localhost:15672/api/queues/%2F/${encodeURIComponent(nome)}`, {
    signal: AbortSignal.timeout(3000), headers: { Authorization: `Basic ${Buffer.from(`coleta:${env.RABBITMQ_PASSWORD}`).toString('base64')}` }
  });
  assert.equal(r.status, 200); return r.json();
}
async function main() {
  const operador = await login();
  const status = (p, s) => chamar('PATCH', `/ocorrencias/${p}/status`, { status: s }, operador);
  const reiniciar = new Set();
  const containersParados = new Set();
  try {
    console.log('\n1. Falha de uma réplica + continuidade');
    const id = compose('ps', '-q', 'coleta-service').split(/\r?\n/)[0];
    containersParados.add(id);
    docker('kill', id);
    const leituras = [];
    for (let i = 0; i < 20; i++) leituras.push((await chamar('GET', '/bairros')).status);
    assert.ok(leituras.every((s) => [200, 503].includes(s)), 'Falhas precisam ser tratadas e finitas');
    assert.ok(leituras.filter((s) => s === 200).length >= 18, 'A réplica sobrevivente deve manter as consultas');
    docker('start', id); containersParados.delete(id); console.log(`OK ${leituras.filter((s) => s === 200).length}/20 leituras durante perda de uma réplica`);

    console.log('\n2. Consumidor desligado: fila retém evento');
    const p = await criar();
    compose('stop', 'notificacoes-service'); reiniciar.add('notificacoes-service');
    assert.equal((await status(p, 'EM_ANALISE')).status, 200);
    await aguardar('mensagem aguardando consumidor', async () => (await fila('notificacoes')).messages_ready >= 1);
    compose('start', 'notificacoes-service'); reiniciar.delete('notificacoes-service');
    await aguardar('evento consumido após retorno', () => entregas(p).length === 1);

    console.log('\n3. Broker desligado: duas transições preservadas na outbox');
    const o = await criar();
    compose('stop', 'rabbitmq'); reiniciar.add('rabbitmq');
    await pausa(1000);
    for (const s of ['EM_ANALISE', 'RESOLVIDA']) {
      const r = await status(o, s); assert.equal(r.status, 200); assert.equal(r.json.notificacao, 'pendente');
    }
    const eventos = documento(o).eventos_pendentes;
    assert.equal(eventos.length, 2); console.log('OK duas mudanças persistidas com IDs estáveis');
    compose('start', 'rabbitmq'); reiniciar.delete('rabbitmq');
    await aguardar('outbox esvaziada e duas entregas registradas', () => documento(o).eventos_pendentes.length === 0 && entregas(o).length === 2);
    const ids = entregas(o).map((d) => d._id).sort();
    assert.deepEqual(ids, eventos.map((e) => e.id_evento).sort());
    const evento = eventos[0];
    noServico('ocorrencias-service', `const a=require('amqplib');(async()=>{const c=await a.connect(process.env.RABBITMQ_URL);const ch=await c.createConfirmChannel();ch.publish('ocorrencias','ocorrencia.status.alterado',Buffer.from(${JSON.stringify(JSON.stringify(evento))}),{persistent:true,messageId:${JSON.stringify(evento.id_evento)}});await ch.waitForConfirms();await c.close();console.log('true')})().catch(e=>{console.error(e.message);process.exit(1)});`);
    await pausa(2500); assert.equal(entregas(o).length, 2); console.log('OK evento duplicado não repete entrega');

    console.log('\n4. Banco reiniciado: dados continuam disponíveis');
    compose('restart', 'mongo');
    await aguardar('ocorrência preservada no volume', async () => {
      const r = await chamar('GET', `/ocorrencias/${o}`); return r.status === 200 && r.json.status === 'RESOLVIDA';
    });

    console.log('\n5. Serviço Coleta inteiro fora: circuit breaker');
    compose('stop', 'coleta-service'); reiniciar.add('coleta-service');
    const instancias = compose('ps', '-q', 'ocorrencias-service').split(/\r?\n/);
    // Sonda uma replica especifica: o circuito e local a cada processo, nao ao balanceador.
    const prova = JSON.parse(docker('exec', instancias[0], 'node', '-e', "const {tokenServico}=require('/shared/seguranca');(async()=>{const tempos=[],statuses=[];for(let i=0;i<4;i++){const inicio=performance.now();const r=await fetch('http://localhost:3000/ocorrencias',{method:'POST',headers:{'Content-Type':'application/json','x-service-token':tokenServico('api-gateway')},body:JSON.stringify({id_bairro:'BR001',tipo:'acumulo_irregular',descricao:'Teste circuito'})});await r.arrayBuffer();statuses.push(r.status);tempos.push(performance.now()-inicio)}const h=await fetch('http://localhost:3000/health').then(r=>r.json());console.log(JSON.stringify({statuses,tempos,estado:h.circuito_coleta}))})()"));
    assert.ok(prova.statuses.every((s) => s === 503));
    assert.equal(prova.estado, 'ABERTO');
    assert.ok(prova.tempos[3] < 500, 'Circuito aberto deve falhar rapidamente');
    assert.equal((await chamar('GET', `/ocorrencias/${o}`)).status, 200); console.log('OK circuito aberto; consulta de protocolo preservada');
    compose('start', 'coleta-service'); reiniciar.delete('coleta-service');
    await aguardar('circuito recuperado automaticamente', async () => (await chamar('POST', '/ocorrencias', { id_bairro: 'BR001', tipo: 'acumulo_irregular', descricao: 'Recuperacao' })).status === 201);
    await aguardar('todas as réplicas de Ocorrências recuperadas', () => instancias.every((id) => {
      const r = JSON.parse(docker('exec', id, 'node', '-e', "const {tokenServico}=require('/shared/seguranca');fetch('http://localhost:3000/ocorrencias',{method:'POST',headers:{'Content-Type':'application/json','x-service-token':tokenServico('api-gateway')},body:JSON.stringify({id_bairro:'BR001',tipo:'acumulo_irregular',descricao:'Sondagem da bancada'})}).then(r=>console.log(JSON.stringify({status:r.status})))"));
      return r.status === 201;
    }));

    console.log('\n6. Auditoria: Correlation ID nos três serviços');
    const trace = `bancada-${randomUUID()}`;
    let anomala;
    await aguardar('validação de bairro recuperada em todas as rotas', async () => {
      anomala = await chamar('POST', '/ocorrencias', { id_bairro: 'BR999', tipo: 'acumulo_irregular', descricao: 'Auditoria distribuida' }, { 'x-correlation-id': trace });
      return anomala.status === 400;
    });
    assert.equal(anomala.status, 400); assert.equal(anomala.headers['x-correlation-id'], trace);
    const query = encodeURIComponent(`{servico=~".+"} | json | correlation_id="${trace}"`);
    await aguardar('rastro centralizado no Loki via Grafana', async () => {
      const r = await fetch(`http://localhost:3005/api/datasources/proxy/uid/loki/loki/api/v1/query_range?query=${query}&limit=100`, {
        signal: AbortSignal.timeout(3000), headers: { Authorization: `Basic ${Buffer.from(`admin:${env.GRAFANA_PASSWORD}`).toString('base64')}` }
      });
      const d = await r.json(); const servicos = new Set(d.data?.result?.map((s) => s.stream.servico));
      return ['api-gateway', 'ocorrencias-service', 'coleta-service'].every((s) => servicos.has(s));
    });
    console.log(`Correlation ID para o professor: ${trace}`);

    console.log('\n7. Retry exponencial + DLQ (aproximadamente 45 segundos)');
    const antes = (await fila('notificacoes.dlq')).messages || 0;
    const f = await criar('falha@teste.com'); assert.equal((await status(f, 'EM_ANALISE')).status, 200);
    await aguardar('mensagem na DLQ após 3 retries', async () => ((await fila('notificacoes.dlq')).messages || 0) > antes, 75000);
    assert.equal(entregas(f).length, 0);
    console.log('\nBancada concluída. Serviços restaurados.');
  } finally {
    for (const id of containersParados) docker('start', id);
    for (const s of reiniciar) compose('start', s);
  }
}
main().catch((e) => { console.error('FALHA:', e.message); process.exitCode = 1; });
