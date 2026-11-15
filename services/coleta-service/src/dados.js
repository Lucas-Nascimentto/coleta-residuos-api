// Base de dados simulada (in-memory). Em produção: PostgreSQL com réplica de leitura.

const bairros = [
  { id_bairro: 'BR001', nome: 'Centro', zona: 'Central', populacao_estimada: 18400, empresa_responsavel: 'Sustentare Saneamento',
    domiciliar: { dias: ['segunda', 'quarta', 'sexta'], turno: 'noturno' },
    seletiva: { dias: ['terca'], turno: 'matutino' } },
  { id_bairro: 'BR002', nome: 'Tomba', zona: 'Sul', populacao_estimada: 32100, empresa_responsavel: 'Sustentare Saneamento',
    domiciliar: { dias: ['terca', 'quinta', 'sabado'], turno: 'matutino' },
    seletiva: { dias: ['quarta'], turno: 'vespertino' } },
  { id_bairro: 'BR003', nome: 'Cidade Nova', zona: 'Norte', populacao_estimada: 27800, empresa_responsavel: 'Limpel Ambiental',
    domiciliar: { dias: ['segunda', 'quarta', 'sexta'], turno: 'matutino' },
    seletiva: { dias: ['sabado'], turno: 'matutino' } },
  { id_bairro: 'BR004', nome: 'Brasília', zona: 'Leste', populacao_estimada: 21500, empresa_responsavel: 'Limpel Ambiental',
    domiciliar: { dias: ['terca', 'quinta', 'sabado'], turno: 'vespertino' },
    seletiva: { dias: ['segunda'], turno: 'matutino' } },
  { id_bairro: 'BR005', nome: 'Santa Mônica', zona: 'Oeste', populacao_estimada: 15900, empresa_responsavel: 'Sustentare Saneamento',
    domiciliar: { dias: ['segunda', 'quinta'], turno: 'noturno' },
    seletiva: { dias: ['sexta'], turno: 'vespertino' } },
  { id_bairro: 'BR006', nome: 'Campo Limpo', zona: 'Norte', populacao_estimada: 12300, empresa_responsavel: 'Limpel Ambiental',
    domiciliar: { dias: ['quarta', 'sabado'], turno: 'matutino' },
    seletiva: { dias: ['quinta'], turno: 'matutino' } }
];

module.exports = { bairros };
