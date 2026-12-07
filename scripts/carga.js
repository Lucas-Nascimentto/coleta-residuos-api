const assert = require('node:assert/strict');
const { chamar } = require('./http');
async function main() {
  const inicio = performance.now();
  const leituras = await Promise.all(Array.from({ length: 100 }, () => chamar('GET', '/bairros/BR001/coleta')));
  assert.ok(leituras.every((r) => r.status === 200), 'Todas as 100 consultas devem retornar 200');
  const instancias = new Map();
  for (const r of leituras) { const id = r.headers['x-backend-instance']; instancias.set(id, (instancias.get(id) || 0) + 1); }
  console.log('100 leituras simultâneas, distribuição:', Object.fromEntries(instancias));
  assert.ok(instancias.size >= 2, 'Use pelo menos 2 réplicas do Coleta para provar o balanceamento');
  const escritas = await Promise.all(Array.from({ length: 100 }, (_, i) => chamar('POST', '/ocorrencias', {
    id_bairro: 'BR001', tipo: 'acumulo_irregular', descricao: `Rajada concorrente ${i}`
  })));
  assert.ok(escritas.every((r) => r.status === 201), `Escritas: ${JSON.stringify(escritas.filter((r) => r.status !== 201).map((r) => ({ status: r.status, json: r.json })))}`);
  const protocolos = escritas.map((r) => r.json.protocolo);
  assert.equal(new Set(protocolos).size, 100, 'Protocolos precisam ser únicos');
  const consultas = await Promise.all(protocolos.map((p) => chamar('GET', `/ocorrencias/${p}`)));
  assert.ok(consultas.every((r, i) => r.status === 200 && r.json.protocolo === protocolos[i]), 'Todos os registros precisam estar persistidos');
  console.log(`100 escritas sem colisão e 100 consultas confirmadas em ${Math.round(performance.now() - inicio)}ms.`);
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
