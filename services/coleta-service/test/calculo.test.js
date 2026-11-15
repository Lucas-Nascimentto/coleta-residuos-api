const test = require('node:test');
const assert = require('node:assert');
const { agoraLocal, proximaOcorrencia, statusDoDia } = require('../src/calculo');

// Bairro de exemplo: domiciliar seg/qua/sex à noite (18h-23h)
const centro = {
  id_bairro: 'BR001', nome: 'Centro',
  domiciliar: { dias: ['segunda', 'quarta', 'sexta'], turno: 'noturno' },
  seletiva: { dias: ['terca'], turno: 'matutino' }
};

test('regressão do fuso: 22h em Feira de Santana ainda é o mesmo dia (UTC já virou o dia)', () => {
  // 2026-09-18 22:30 em Bahia (UTC-3) = 2026-09-19 01:30 UTC. Sexta-feira, não sábado.
  const instante = new Date('2026-09-19T01:30:00Z');
  const a = agoraLocal(instante);
  assert.deepStrictEqual([a.ano, a.mes, a.dia, a.hora, a.diaSemana], [2026, 9, 18, 22, 5]);
  const p = proximaOcorrencia(centro.domiciliar.dias, instante);
  assert.deepStrictEqual(p, { dias_restantes: 0, data: '2026-09-18' }); // coleta é HOJE (sexta)
});

test('status do turno noturno: AGENDADA -> EM_ROTA -> CONCLUIDA', () => {
  // sexta 2026-09-18, horários locais convertidos para UTC (+3h)
  assert.strictEqual(statusDoDia(centro, new Date('2026-09-18T15:00:00Z')).status_operacional, 'AGENDADA'); // 12h
  assert.strictEqual(statusDoDia(centro, new Date('2026-09-18T22:00:00Z')).status_operacional, 'EM_ROTA');  // 19h
  assert.strictEqual(statusDoDia(centro, new Date('2026-09-19T02:30:00Z')).status_operacional, 'CONCLUIDA'); // 23h30
});

test('dia sem coleta retorna SEM_COLETA', () => {
  // quinta 2026-09-17 12h local
  const s = statusDoDia(centro, new Date('2026-09-17T15:00:00Z'));
  assert.strictEqual(s.status_operacional, 'SEM_COLETA');
  assert.strictEqual(s.ha_coleta_hoje, false);
});

test('próxima coleta atravessa a virada de mês', () => {
  // quarta 2026-09-30 10h local, bairro coletado só na sexta -> sexta 2026-10-02
  const p = proximaOcorrencia(['sexta'], new Date('2026-09-30T13:00:00Z'));
  assert.deepStrictEqual(p, { dias_restantes: 2, data: '2026-10-02' });
});
