const express = require('express');
const { criarRepositorio, criarEvento } = require('./repositorio');
const mensageria = require('./mensageria');
const { CircuitBreaker } = require('./circuitBreaker');
const { instalar, log, erros } = require('../../shared/telemetria');
const { protegerServico, exigirOperador, exigirGestor, tokenServico, usuario } = require('../../shared/seguranca');
const app = express();
const repo = criarRepositorio();
const breakerColeta = new CircuitBreaker({ limiteFalhas: 3, resetMs: 10000 });
const TRANSICOES = { ABERTA: 'EM_ANALISE', EM_ANALISE: 'RESOLVIDA' };
const TIPOS = ['coleta_nao_realizada', 'acumulo_irregular', 'container_danificado', 'descarte_entulho'];
const erro = (res, status, codigo, mensagem) => res.status(status).json({ erro: codigo, mensagem });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const publica = ({ _id, eventos_pendentes: _eventos, contato: _contato, solicitante: _solicitante, criada_por: _dono, ...d }) => d;
instalar(app);
app.use(protegerServico);
app.use(express.json({ limit: '10kb' }));
app.get('/health', (_req, res) => res.json({ status: 'ok', servico: 'ocorrencias-service', broker: mensageria.pronta(), circuito_coleta: breakerColeta.estado }));
app.get('/ready', wrap(async (_req, res) => {
  const pronta = await repo.pronta();
  res.status(pronta ? 200 : 503).json({ banco: pronta });
}));
async function bairroExiste(id, correlationId) {
  return breakerColeta.executar(async () => {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        const r = await fetch(`${process.env.COLETA_SERVICE_URL}/bairros/${encodeURIComponent(id)}`, {
          signal: AbortSignal.timeout(2000), headers: { 'x-service-token': tokenServico('ocorrencias-service'), 'x-correlation-id': correlationId }
        });
        if (r.status === 404) { await r.arrayBuffer(); return null; }
        if (r.ok) return r.json();
        await r.arrayBuffer();
        throw new Error(`Coleta respondeu ${r.status}`);
      } catch (e) { if (tentativa === 1) throw e; }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  });
}
app.post('/ocorrencias', wrap(async (req, res) => {
  const identidade = req.get('authorization') ? usuario(req) : null;
  if (req.get('authorization') && !identidade) return erro(res, 401, 'NAO_AUTORIZADO', 'Sua sessão expirou. Entre novamente.');
  const { id_bairro, tipo, descricao, solicitante, contato } = req.body || {};
  // Rejeita controles e marcadores HTML; os valores nunca sao usados como operadores Mongo.
  // eslint-disable-next-line no-control-regex
  const texto = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f<>]/.test(v);
  if (!texto(id_bairro, 20) || !/^BR\d{3}$/i.test(id_bairro) || !TIPOS.includes(tipo) || !texto(descricao, 1000) ||
      (solicitante !== undefined && !texto(solicitante, 100)) ||
      (contato !== undefined && (typeof contato !== 'string' || contato.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contato)))) {
    return erro(res, 400, 'REQUISICAO_INVALIDA', 'Informe bairro (BR001), tipo valido, descricao (1 a 1000 caracteres) e e-mail valido quando preenchido.');
  }
  let bairro;
  try { bairro = await bairroExiste(id_bairro, req.correlationId); }
  catch (e) {
    log('warn', 'validacao_bairro_indisponivel', { correlation_id: req.correlationId, circuito: breakerColeta.estado });
    return erro(res, 503, 'SERVICO_INDISPONIVEL', e.circuitoAberto ? 'Validacao temporariamente indisponivel (circuito aberto).' : 'Nao foi possivel validar o bairro. Tente novamente.');
  }
  if (!bairro) return erro(res, 400, 'REQUISICAO_INVALIDA', `Bairro ${id_bairro} nao cadastrado.`);
  const ano = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bahia', year: 'numeric' }).format(new Date());
  const seq = await repo.proximoSequencial(ano);
  const doc = { protocolo: `OC-${ano}-${String(seq).padStart(4, '0')}`, id_bairro: bairro.id_bairro, bairro: bairro.nome,
    tipo, descricao: descricao.trim(), solicitante: solicitante?.trim() || 'Anonimo', contato: contato || null,
    status: 'ABERTA', registrada_em: new Date().toISOString(), criada_por: identidade?.sub || null, eventos_pendentes: [] };
  const evento = { ...criarEvento(doc, null, 'ABERTA', req.correlationId), evento: 'ocorrencia.criada' };
  doc.eventos_pendentes.push(evento);
  await repo.inserir(doc);
  try {
    await mensageria.publicar(evento);
    await repo.marcarPublicado(doc.protocolo, evento.id_evento);
  } catch (e) { log('warn', 'criacao_outbox_pendente', { correlation_id: req.correlationId, id_evento: evento.id_evento, erro: e.message }); }
  res.location(`/ocorrencias/${doc.protocolo}`).status(201).json(publica(doc));
}));
app.get('/ocorrencias', exigirOperador, wrap(async (req, res) => {
  const status = req.query.status;
  if (status !== undefined && !['ABERTA', 'EM_ANALISE', 'RESOLVIDA'].includes(status)) return erro(res, 400, 'REQUISICAO_INVALIDA', 'Filtro de status inválido.');
  const ocorrencias = (await repo.listar(status)).map(publica);
  res.json({ total: ocorrencias.length, limite: 50, ocorrencias });
}));
app.get('/ocorrencias/resumo', exigirGestor, wrap(async (_req, res) => res.json(await repo.resumo())));
app.get('/ocorrencias/minhas', wrap(async (req, res) => {
  const u = usuario(req);
  if (!u) return erro(res, 401, 'NAO_AUTORIZADO', 'Faça login para acompanhar seus chamados.');
  if (u.papel !== 'cidadao') return erro(res, 403, 'ACESSO_NEGADO', 'Esta área é exclusiva do cidadão.');
  const ocorrencias = (await repo.listar(undefined, u.sub)).map(publica);
  res.json({ total: ocorrencias.length, limite: 50, ocorrencias });
}));
app.get('/ocorrencias/:protocolo', wrap(async (req, res) => {
  const o = await repo.buscar(req.params.protocolo.toUpperCase());
  if (!o) return erro(res, 404, 'NAO_ENCONTRADO', 'Protocolo nao localizado.');
  res.json(publica(o));
}));
app.patch('/ocorrencias/:protocolo/status', exigirOperador, wrap(async (req, res) => {
  const atual = await repo.buscar(req.params.protocolo.toUpperCase());
  if (!atual) return erro(res, 404, 'NAO_ENCONTRADO', 'Protocolo nao localizado.');
  const novo = req.body?.status;
  if (TRANSICOES[atual.status] !== novo || !novo) return erro(res, 409, 'TRANSICAO_INVALIDA', 'Fluxo permitido: ABERTA -> EM_ANALISE -> RESOLVIDA.');
  const doc = await repo.atualizarStatus(atual, novo, req.correlationId);
  if (!doc) return erro(res, 409, 'CONFLITO', 'Outra requisicao ja alterou esta ocorrencia.');
  const evento = doc.eventos_pendentes.find((e) => e.dados.status_novo === novo);
  let notificacao = 'pendente';
  try {
    await mensageria.publicar(evento);
    await repo.marcarPublicado(doc.protocolo, evento.id_evento);
    notificacao = 'enviada_para_fila';
  } catch (e) { log('warn', 'outbox_pendente', { correlation_id: req.correlationId, id_evento: evento.id_evento, erro: e.message }); }
  log('info', 'status_alterado', { correlation_id: req.correlationId, protocolo: doc.protocolo, status: novo, operador: req.usuario.sub });
  res.json({ ...publica(doc), notificacao });
}));
app.use((_req, res) => erro(res, 404, 'ROTA_INEXISTENTE', 'Rota nao encontrada.'));
app.use(erros);
let reenviando = false;
async function reenviarPendentes() {
  if (!mensageria.pronta() || reenviando) return;
  reenviando = true;
  try {
    for (const evento of await repo.listarPendentes()) {
      await mensageria.publicar(evento);
      await repo.marcarPublicado(evento.dados.protocolo, evento.id_evento);
      log('info', 'outbox_publicada', { correlation_id: evento.correlation_id, id_evento: evento.id_evento });
    }
  } catch (e) { log('warn', 'outbox_reenvio_falhou', { erro: e.message }); }
  finally { reenviando = false; }
}
async function main() {
  await repo.conectar();
  mensageria.iniciar();
  const timer = setInterval(reenviarPendentes, 2000);
  const server = app.listen(process.env.PORT || 3000, () => log('info', 'servico_iniciado'));
  process.on('SIGTERM', () => {
    clearInterval(timer);
    server.close(async () => { await mensageria.fechar(); await repo.fechar(); process.exit(0); });
  });
}
if (require.main === module) main().catch((e) => { log('error', 'inicializacao_falhou', { erro: e.message }); process.exit(1); });
module.exports = { app, TRANSICOES };
