const express = require('express');
const { bairros } = require('./dados');
const { montarDetalhe, statusDoDia, FUSO } = require('./calculo');
const { instalar, log } = require('../../shared/telemetria');
const { protegerServico } = require('../../shared/seguranca');
const { veiculos, detalheRota } = require('./veiculos');

const app = express();
const PORT = process.env.PORT || 3000;

instalar(app);
app.use(protegerServico);

const buscarBairro = (id) => bairros.find((b) => b.id_bairro.toUpperCase() === String(id).toUpperCase());
const erro404 = (res, mensagem) => res.status(404).json({ erro: 'NAO_ENCONTRADO', mensagem });
const publicoBairro = ({ id_bairro, nome, zona, populacao_estimada, empresa_responsavel }) =>
  ({ id_bairro, nome, zona, populacao_estimada, empresa_responsavel });

// Usado pelas probes do Kubernetes (liveness/readiness) e pelo healthcheck do compose.
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok', servico: 'coleta-service' }));
app.get('/veiculos', (_req, res) => res.json({ simulado: true, atualizado_em: new Date().toISOString(), veiculos: veiculos() }));
app.get('/veiculos/:id/rota', (req, res) => {
  const rota = detalheRota(req.params.id);
  if (!rota) return erro404(res, 'Veículo não encontrado.');
  res.json(rota);
});

app.get('/bairros', (req, res) => {
  const { zona } = req.query;
  const lista = zona ? bairros.filter((b) => b.zona.toLowerCase() === String(zona).toLowerCase()) : bairros;
  res.json({ total: lista.length, bairros: lista.map(publicoBairro) });
});

app.get('/bairros/:id_bairro', (req, res) => {
  const b = buscarBairro(req.params.id_bairro);
  if (!b) return erro404(res, `Bairro ${req.params.id_bairro} não cadastrado.`);
  res.json(publicoBairro(b));
});

app.get('/bairros/:id_bairro/coleta', (req, res) => {
  const b = buscarBairro(req.params.id_bairro);
  if (!b) return erro404(res, `Bairro ${req.params.id_bairro} não cadastrado.`);
  const agora = new Date();
  res.json({
    id_bairro: b.id_bairro, bairro: b.nome, consultado_em: agora.toISOString(), fuso: FUSO,
    coleta_domiciliar: montarDetalhe(b.domiciliar, agora),
    coleta_seletiva: montarDetalhe(b.seletiva, agora)
  });
});

app.get('/bairros/:id_bairro/status', (req, res) => {
  const b = buscarBairro(req.params.id_bairro);
  if (!b) return erro404(res, `Bairro ${req.params.id_bairro} não cadastrado.`);
  res.json(statusDoDia(b));
});

app.use((req, res) => res.status(404).json({ erro: 'ROTA_INEXISTENTE', mensagem: `${req.method} ${req.originalUrl} não existe.` }));

if (require.main === module) {
  const server = app.listen(PORT, () => log('info', 'servico_iniciado', { porta: PORT, fuso: FUSO }));
  process.on('SIGTERM', () => server.close(() => process.exit(0))); // desligamento limpo no Kubernetes
}

module.exports = app;
