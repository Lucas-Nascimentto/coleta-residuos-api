// Teste de ponta a ponta (Node 18+, sem dependências). Funciona local e no cluster:
//   Local (portas separadas):   node scripts/smoke-test.js
//   Kubernetes (via Ingress):   BASE_URL=http://api.coletafeira.local node scripts/smoke-test.js
const base = process.env.BASE_URL;
const URLS = {
  coleta: base || process.env.COLETA_URL || 'http://localhost:3001',
  ecopontos: base || process.env.ECOPONTOS_URL || 'http://localhost:3002',
  ocorrencias: base || process.env.OCORRENCIAS_URL || 'http://localhost:3003'
};
const CHAVE = process.env.OPERADOR_API_KEY || 'chave-dev-operador';

let falhas = 0;
async function chamar(metodo, svc, caminho, corpo, headers = {}) {
  const r = await fetch(URLS[svc] + caminho, {
    method: metodo, headers: { 'Content-Type': 'application/json', ...headers },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
function verificar(nome, condicao, detalhe = '') {
  console.log(`${condicao ? '  OK ' : ' FALHA'}  ${nome}${condicao ? '' : '  -> ' + detalhe}`);
  if (!condicao) falhas++;
}

(async () => {
  console.log('\n[Coleta]');
  let r = await chamar('GET', 'coleta', '/bairros');
  verificar('GET /bairros lista 6 bairros', r.status === 200 && r.json.total === 6, JSON.stringify(r));
  r = await chamar('GET', 'coleta', '/bairros/BR001/coleta');
  verificar('GET /bairros/BR001/coleta calcula próxima coleta', r.status === 200 && r.json.coleta_domiciliar.proxima_coleta, JSON.stringify(r));
  r = await chamar('GET', 'coleta', '/bairros/BR001/status');
  verificar('GET /bairros/BR001/status devolve status operacional', r.status === 200 && r.json.status_operacional, JSON.stringify(r));
  r = await chamar('GET', 'coleta', '/bairros/XXX');
  verificar('bairro inexistente -> 404', r.status === 404);

  console.log('\n[Ecopontos]');
  r = await chamar('GET', 'ecopontos', '/ecopontos?material=oleo');
  verificar('filtro material=oleo retorna 2 ecopontos', r.status === 200 && r.json.total === 2, JSON.stringify(r));
  r = await chamar('GET', 'ecopontos', '/ecopontos?material=plutonio');
  verificar('material inválido -> 400', r.status === 400);
  r = await chamar('GET', 'ecopontos', '/ecopontos?lat=-12.2489&lon=-38.9598');
  verificar('busca por proximidade ordena (EP01 primeiro)', r.status === 200 && r.json.ecopontos[0].id_ecoponto === 'EP01', JSON.stringify(r));

  console.log('\n[Ocorrências + fluxo assíncrono]');
  const contato = process.env.CONTATO || 'cidadao@exemplo.com';
  r = await chamar('POST', 'ocorrencias', '/ocorrencias', { id_bairro: 'BR003', tipo: 'acumulo_irregular', descricao: 'Resíduos acumulados há 3 dias', solicitante: 'Lucas', contato });
  verificar('POST /ocorrencias -> 201 com protocolo', r.status === 201 && /^OC-\d{4}-\d{4}$/.test(r.json?.protocolo), JSON.stringify(r));
  const protocolo = r.json?.protocolo;
  verificar('nasce ABERTA', r.json?.status === 'ABERTA');
  r = await chamar('POST', 'ocorrencias', '/ocorrencias', { id_bairro: 'BR999', tipo: 'acumulo_irregular', descricao: 'x' });
  verificar('bairro não cadastrado -> 400', r.status === 400, JSON.stringify(r));
  r = await chamar('POST', 'ocorrencias', '/ocorrencias', { id_bairro: 'BR003', tipo: 'invalido', descricao: 'x' });
  verificar('tipo inválido -> 400', r.status === 400);
  r = await chamar('GET', 'ocorrencias', `/ocorrencias/${protocolo}`);
  verificar('GET por protocolo -> 200', r.status === 200 && r.json.protocolo === protocolo);

  r = await chamar('PATCH', 'ocorrencias', `/ocorrencias/${protocolo}/status`, { status: 'EM_ANALISE' });
  verificar('PATCH sem chave -> 401', r.status === 401);
  r = await chamar('PATCH', 'ocorrencias', `/ocorrencias/${protocolo}/status`, { status: 'RESOLVIDA' }, { 'x-api-key': CHAVE });
  verificar('pular etapa (ABERTA -> RESOLVIDA) -> 409', r.status === 409, JSON.stringify(r));
  r = await chamar('PATCH', 'ocorrencias', `/ocorrencias/${protocolo}/status`, { status: 'EM_ANALISE' }, { 'x-api-key': CHAVE });
  verificar('ABERTA -> EM_ANALISE -> 200 e evento enviado à fila', r.status === 200 && r.json.status === 'EM_ANALISE' && r.json.notificacao === 'enviada_para_fila', JSON.stringify(r));
  r = await chamar('PATCH', 'ocorrencias', `/ocorrencias/${protocolo}/status`, { status: 'RESOLVIDA' }, { 'x-api-key': CHAVE });
  verificar('EM_ANALISE -> RESOLVIDA -> 200', r.status === 200 && r.json.status === 'RESOLVIDA', JSON.stringify(r));
  r = await chamar('PATCH', 'ocorrencias', `/ocorrencias/${protocolo}/status`, { status: 'ABERTA' }, { 'x-api-key': CHAVE });
  verificar('ocorrência encerrada não volta -> 409', r.status === 409);

  console.log(`\nProtocolo de teste: ${protocolo}`);
  console.log(falhas === 0 ? 'Todos os testes passaram.' : `${falhas} teste(s) falharam.`);
  process.exit(falhas === 0 ? 0 : 1);
})().catch((e) => { console.error('Erro ao executar (os serviços estão no ar?):', e.message); process.exit(1); });
