// Simulação explícita de GPS: derivada do relógio, funciona igual em todas as réplicas.
// Não há processo/agendador por réplica nem posição gravada em memória.
const rotas = [
  { id: 'CAM01', bairro: 'Centro', id_bairro: 'BR001', pontos: [[-12.252, -38.962], [-12.251, -38.958], [-12.248, -38.956], [-12.246, -38.960], [-12.249, -38.964]] },
  { id: 'CAM02', bairro: 'Tomba', id_bairro: 'BR002', pontos: [[-12.280, -38.971], [-12.278, -38.968], [-12.275, -38.969], [-12.277, -38.974]] }
];
function posicao(rota, agora = Date.now()) {
  const progresso = (agora / 15000) % rota.pontos.length;
  const i = Math.floor(progresso), fracao = progresso - i;
  const a = rota.pontos[i], b = rota.pontos[(i + 1) % rota.pontos.length];
  return { id_veiculo: rota.id, id_bairro: rota.id_bairro, bairro: rota.bairro, status: 'EM_ROTA',
    latitude: Number((a[0] + (b[0] - a[0]) * fracao).toFixed(6)), longitude: Number((a[1] + (b[1] - a[1]) * fracao).toFixed(6)),
    trecho: i + 1, total_trechos: rota.pontos.length, proximo_ponto_em_segundos: Math.ceil((1 - fracao) * 15) };
}
function veiculos(agora) { return rotas.map((r) => posicao(r, agora)); }
function detalheRota(id) {
  const r = rotas.find((r) => r.id === id);
  return r ? { simulado: true, ...posicao(r), rota: [...r.pontos, r.pontos[0]].map(([latitude, longitude]) => ({ latitude, longitude })) } : null;
}
module.exports = { veiculos, detalheRota };
