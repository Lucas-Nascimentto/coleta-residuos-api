const express = require('express');
const { criarRepositorio } = require('./repositorio');
const mensageria = require('./mensageria');
const { CircuitBreaker } = require('./circuitBreaker');

const PORT = process.env.PORT || 3000;
const COLETA_URL = process.env.COLETA_SERVICE_URL || 'http://localhost:3001'; // no Kubernetes: http://coleta-service (DNS do cluster)
const OPERADOR_API_KEY = process.env.OPERADOR_API_KEY || ''; // provisório até o Auth Service (JWT) existir
const FUSO = process.env.TZ_NEGOCIO || 'America/Bahia';

const TIPOS_OCORRENCIA = ['coleta_nao_realizada', 'acumulo_irregular', 'container_danificado', 'descarte_entulho'];
// Máquina de estados da ocorrência
const TRANSICOES = { ABERTA: 'EM_ANALISE', EM_ANALISE: 'RESOLVIDA' };

const repo = criarRepositorio();
const breakerColeta = new CircuitBreaker({ limiteFalhas: 3, resetMs: 10000 });
const erro = (res, status, codigo, mensagem) => res.status(status).json({ erro: codigo, mensagem });
const anoLocal = () => new Intl.DateTimeFormat('en-US', { timeZone: FUSO, year: 'numeric' }).format(new Date());

const app = express();
// Express 4 não captura rejeições de handlers async: o wrapper responde 500 em vez de pendurar a requisição.
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error('[erro]', e); erro(res, 500, 'ERRO_INTERNO', 'Erro interno. Tente novamente.'); });
app.use(express.json({ limit: '10kb' }));
app.use((req, _res, next) => {
  if (!['/health', '/ready'].includes(req.path)) console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
  next();
});

// liveness: o processo está de pé. readiness: pode receber tráfego (banco ok).
// O broker NÃO entra na readiness: sem ele aceitamos ocorrências e entregamos os eventos depois (outbox).
app.get('/health', (_req, res) => res.json({ status: 'ok', servico: 'ocorrencias-service', broker: mensageria.pronta(), circuito_coleta: breakerColeta.estado }));
let repoPronto = false;
app.get('/ready', (_req, res) => (repoPronto ? res.json({ status: 'pronto' }) : res.status(503).json({ status: 'iniciando' })));

/** Consulta o Coleta Service por REST síncrono, protegido por timeout + circuit breaker. */
async function bairroExiste(id) {
  return breakerColeta.executar(async () => {
    const r = await fetch(`${COLETA_URL}/bairros/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(2000) });
    if (r.status === 404) return null;          // resposta válida: bairro não existe (não conta como falha)
    if (!r.ok) throw new Error(`coleta-service respondeu ${r.status}`);
    return r.json();
  });
}

app.post('/ocorrencias', wrap(async (req, res) => {
  const { id_bairro, tipo, descricao, solicitante, contato } = req.body || {};

  if (!id_bairro || !tipo || !descricao) return erro(res, 400, 'REQUISICAO_INVALIDA', 'Os campos id_bairro, tipo e descricao são obrigatórios.');
  if (!TIPOS_OCORRENCIA.includes(tipo)) return erro(res, 400, 'REQUISICAO_INVALIDA', `Tipo inválido. Valores aceitos: ${TIPOS_OCORRENCIA.join(', ')}.`);
  if (String(descricao).length > 1000) return erro(res, 400, 'REQUISICAO_INVALIDA', 'descricao excede 1000 caracteres.');
  if (contato && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contato)) return erro(res, 400, 'REQUISICAO_INVALIDA', 'contato deve ser um e-mail válido.');

  let bairro;
  try {
    bairro = await bairroExiste(id_bairro);
  } catch (e) {
    console.error('[coleta-service] indisponível:', e.message);
    return erro(res, 503, 'SERVICO_INDISPONIVEL', e.circuitoAberto
      ? 'Validação de bairro temporariamente indisponível (circuito aberto). Tente novamente em instantes.'
      : 'Não foi possível validar o bairro agora. Tente novamente em instantes.');
  }
  if (!bairro) return erro(res, 400, 'REQUISICAO_INVALIDA', `Bairro ${id_bairro} não cadastrado.`);

  const ano = anoLocal();
  const seq = await repo.proximoSequencial(ano);
  const agora = new Date().toISOString();
  const ocorrencia = {
    protocolo: `OC-${ano}-${String(seq).padStart(4, '0')}`,
    id_bairro: bairro.id_bairro, bairro: bairro.nome, tipo, descricao,
    solicitante: solicitante || 'Anônimo', contato: contato || null,
    status: 'ABERTA', registrada_em: agora, evento_pendente: false
  };
  await repo.inserir(ocorrencia);
  const { evento_pendente, ...publica } = ocorrencia;
  res.status(201).json(publica);
}));

app.get('/ocorrencias/:protocolo', wrap(async (req, res) => {
  const protocolo = String(req.params.protocolo).toUpperCase();
  const o = await repo.buscar(protocolo);
  if (!o) return erro(res, 404, 'NAO_ENCONTRADO', `Protocolo ${protocolo} não localizado.`);
  // Consulta pública por protocolo: nunca expõe dados pessoais (contato) nem campos internos.
  const { evento_pendente, _id, contato, status_anterior, ...publica } = o;
  res.json(publica);
}));

// Apenas operador/gestor. Chave de API provisória (vem de um Secret do Kubernetes) até existir o Auth Service.
app.patch('/ocorrencias/:protocolo/status', wrap(async (req, res) => {
  if (!OPERADOR_API_KEY || req.get('x-api-key') !== OPERADOR_API_KEY) {
    return erro(res, 401, 'NAO_AUTORIZADO', 'Apenas operador ou gestor pode alterar o status.');
  }
  const protocolo = String(req.params.protocolo).toUpperCase();
  const novo = req.body && req.body.status;
  const atual = await repo.buscar(protocolo);
  if (!atual) return erro(res, 404, 'NAO_ENCONTRADO', `Protocolo ${protocolo} não localizado.`);
  if (TRANSICOES[atual.status] !== novo) {
    return erro(res, 409, 'TRANSICAO_INVALIDA', `Transição ${atual.status} -> ${novo} não permitida. Próximo status válido: ${TRANSICOES[atual.status] || 'nenhum (ocorrência encerrada)'}.`);
  }

  // Atualização condicional: se outra réplica mudou o status no meio tempo, devolve null -> 409.
  const atualizada = await repo.atualizarStatus(protocolo, atual.status, novo);
  if (!atualizada) return erro(res, 409, 'CONFLITO', 'O status foi alterado por outra requisição. Consulte novamente.');

  // Publica o evento. Se o broker estiver fora, o evento fica pendente (outbox) e é reenviado depois.
  let notificacao = 'enviada_para_fila';
  try {
    await mensageria.publicar({ protocolo, status_anterior: atual.status, status_novo: novo, id_bairro: atual.id_bairro, contato: atual.contato });
    await repo.marcarPublicado(protocolo);
  } catch (e) {
    notificacao = 'pendente';
    console.warn(`[outbox] evento de ${protocolo} ficou pendente: ${e.message}`);
  }
  const { evento_pendente, _id, ...publica } = atualizada;
  res.json({ ...publica, notificacao });
}));

app.use((req, res) => erro(res, 404, 'ROTA_INEXISTENTE', `${req.method} ${req.originalUrl} não existe.`));

/** Reenvia eventos que não puderam ser publicados (broker fora do ar na hora da mudança). */
async function reenviarPendentes() {
  if (!mensageria.pronta()) return;
  try {
    for (const o of await repo.listarPendentes()) {
      await mensageria.publicar({ protocolo: o.protocolo, status_anterior: o.status_anterior, status_novo: o.status, id_bairro: o.id_bairro, contato: o.contato });
      await repo.marcarPublicado(o.protocolo);
      console.log(`[outbox] evento pendente de ${o.protocolo} publicado`);
    }
  } catch (e) { console.warn('[outbox] reenvio falhou:', e.message); }
}

async function main() {
  mensageria.iniciar();                // em segundo plano: não bloqueia a subida
  await repo.conectar();
  repoPronto = true;
  const timer = setInterval(reenviarPendentes, 5000);
  const server = app.listen(PORT, () => console.log(`ocorrencias-service ouvindo na porta ${PORT} (repositório: ${process.env.MONGO_URL ? 'MongoDB' : 'memória'})`));
  process.on('SIGTERM', async () => { clearInterval(timer); server.close(); await mensageria.fechar(); process.exit(0); });
}

if (require.main === module) main().catch((e) => { console.error('Falha ao iniciar:', e); process.exit(1); });
module.exports = { app, TRANSICOES };
