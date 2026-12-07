const express = require('express');
const { instalar, log } = require('../../shared/telemetria');
const { protegerServico } = require('../../shared/seguranca');

const app = express();
const PORT = process.env.PORT || 3000;

// In-memory. Em produção: PostgreSQL + PostGIS (ST_DWithin / ST_Distance).
const ecopontos = [
  { id_ecoponto: 'EP01', nome: 'Ecoponto Feira X', endereco: 'Av. Presidente Dutra, s/n - Feira X', latitude: -12.2489, longitude: -38.9598,
    materiais_aceitos: ['vidro', 'papel', 'plastico', 'metal'], horario_funcionamento: 'Seg a Sex, 07h às 17h' },
  { id_ecoponto: 'EP02', nome: 'Ecoponto Tomba', endereco: 'Rua Juracy Magalhães, 210 - Tomba', latitude: -12.2801, longitude: -38.9712,
    materiais_aceitos: ['papel', 'plastico', 'eletronico', 'oleo'], horario_funcionamento: 'Seg a Sáb, 08h às 18h' },
  { id_ecoponto: 'EP03', nome: 'Ecoponto Cidade Nova', endereco: 'Rua Barão de Cotegipe, 55 - Cidade Nova', latitude: -12.2312, longitude: -38.9481,
    materiais_aceitos: ['entulho', 'metal', 'vidro'], horario_funcionamento: 'Seg a Sex, 07h às 16h' },
  { id_ecoponto: 'EP04', nome: 'Ecoponto Campo Limpo', endereco: 'Rodovia BR-324, km 512 - Campo Limpo', latitude: -12.2205, longitude: -38.9903,
    materiais_aceitos: ['entulho', 'oleo', 'eletronico'], horario_funcionamento: 'Ter a Dom, 08h às 17h' }
];
const MATERIAIS = ['vidro', 'papel', 'plastico', 'metal', 'eletronico', 'oleo', 'entulho'];

function distanciaKm(lat1, lon1, lat2, lon2) { // fórmula de haversine
  const rad = (g) => (g * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

instalar(app);
app.use(protegerServico);

app.get('/health', (_req, res) => res.json({ status: 'ok', servico: 'ecopontos-service' }));

// GET /ecopontos?material=oleo&lat=-12.25&lon=-38.96  (todos opcionais; lat+lon ordena por distância)
app.get('/ecopontos', (req, res) => {
  const { material, lat, lon } = req.query;
  let lista = ecopontos;

  if (material) {
    const m = String(material).toLowerCase();
    if (!MATERIAIS.includes(m)) {
      return res.status(400).json({ erro: 'REQUISICAO_INVALIDA', mensagem: `Material inválido. Valores aceitos: ${MATERIAIS.join(', ')}.` });
    }
    lista = lista.filter((e) => e.materiais_aceitos.includes(m));
  }

  if (lat !== undefined || lon !== undefined) {
    const la = Number(lat), lo = Number(lon);
    if (typeof lat !== 'string' || typeof lon !== 'string' || !lat.trim() || !lon.trim() || !Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
      return res.status(400).json({ erro: 'REQUISICAO_INVALIDA', mensagem: 'Informe lat e lon numéricos e válidos.' });
    }
    lista = lista
      .map((e) => ({ ...e, distancia_km: Number(distanciaKm(la, lo, e.latitude, e.longitude).toFixed(2)) }))
      .sort((a, b) => a.distancia_km - b.distancia_km);
  }

  res.json({ total: lista.length, ecopontos: lista });
});

app.use((req, res) => res.status(404).json({ erro: 'ROTA_INEXISTENTE', mensagem: `${req.method} ${req.originalUrl} não existe.` }));

if (require.main === module) {
  const server = app.listen(PORT, () => log('info', 'servico_iniciado', { porta: PORT }));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
module.exports = app;
