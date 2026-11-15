// Regras de negócio de cronograma. Funções puras: recebem o "agora" por parâmetro,
// o que torna o cálculo testável e independente do fuso do servidor/container.

const FUSO = process.env.TZ_NEGOCIO || 'America/Bahia'; // UTC-3, sem horário de verão

const DIAS_SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const JANELAS = { matutino: [6, 12], vespertino: [12, 18], noturno: [18, 23] };

const formatador = new Intl.DateTimeFormat('en-US', {
  timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hour12: false, weekday: 'short'
});
const MAPA_DIA = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Decompõe um instante (Date) na data/hora local de Feira de Santana. */
function agoraLocal(instante = new Date()) {
  const p = Object.fromEntries(formatador.formatToParts(instante).map((x) => [x.type, x.value]));
  return {
    ano: Number(p.year), mes: Number(p.month), dia: Number(p.day),
    hora: Number(p.hour) % 24, // algumas versões do ICU devolvem "24" à meia-noite
    diaSemana: MAPA_DIA[p.weekday]
  };
}

function formatarISO({ ano, mes, dia }) {
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

function somarDias({ ano, mes, dia }, n) {
  const d = new Date(Date.UTC(ano, mes - 1, dia + n)); // aritmética em UTC: sem efeito de fuso/DST
  return { ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate() };
}

/** Quantos dias faltam (0 = hoje) para o próximo dia de coleta e a data correspondente. */
function proximaOcorrencia(diasSemana, instante = new Date()) {
  const hoje = agoraLocal(instante);
  for (let offset = 0; offset < 8; offset++) {
    if (diasSemana.includes(DIAS_SEMANA[(hoje.diaSemana + offset) % 7])) {
      return { dias_restantes: offset, data: formatarISO(somarDias(hoje, offset)) };
    }
  }
  return null;
}

function montarDetalhe(config, instante = new Date()) {
  const proxima = proximaOcorrencia(config.dias, instante);
  return {
    dias_semana: config.dias,
    turno: config.turno,
    proxima_coleta: proxima ? proxima.data : null,
    dias_restantes: proxima ? proxima.dias_restantes : null
  };
}

/** Máquina de estados do dia: AGENDADA -> EM_ROTA -> CONCLUIDA (ou SEM_COLETA). */
function statusDoDia(bairro, instante = new Date()) {
  const agora = agoraLocal(instante);
  const diaHoje = DIAS_SEMANA[agora.diaSemana];

  let tipo = 'nenhuma';
  let turno = null;
  if (bairro.domiciliar.dias.includes(diaHoje)) { tipo = 'domiciliar'; turno = bairro.domiciliar.turno; }
  else if (bairro.seletiva.dias.includes(diaHoje)) { tipo = 'seletiva'; turno = bairro.seletiva.turno; }

  let status = 'SEM_COLETA';
  let mensagem = 'Não há coleta prevista para este bairro hoje.';

  if (tipo !== 'nenhuma') {
    const [inicio, fim] = JANELAS[turno];
    if (agora.hora < inicio) {
      status = 'AGENDADA';
      mensagem = `Coleta ${tipo} prevista para o turno ${turno}. Deixe os resíduos até ${inicio}h.`;
    } else if (agora.hora < fim) {
      status = 'EM_ROTA';
      mensagem = `Equipe em rota para a coleta ${tipo} no bairro ${bairro.nome}.`;
    } else {
      status = 'CONCLUIDA';
      mensagem = `Coleta ${tipo} do turno ${turno} já foi concluída.`;
    }
  }

  return {
    id_bairro: bairro.id_bairro, bairro: bairro.nome, data: formatarISO(agora),
    ha_coleta_hoje: tipo !== 'nenhuma', tipo, status_operacional: status, mensagem
  };
}

module.exports = { FUSO, agoraLocal, proximaOcorrencia, montarDetalhe, statusDoDia };
