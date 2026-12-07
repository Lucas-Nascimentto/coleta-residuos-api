const $ = (id) => document.getElementById(id);
const nomes = { cidadao: 'Cidadão', operador: 'Operador', gestor: 'Gestor' };
const statusNome = { ABERTA: 'Aguardando análise', EM_ANALISE: 'Em análise', RESOLVIDA: 'Resolvida', AGENDADA: 'Agendada', EM_ROTA: 'Em rota', CONCLUIDA: 'Concluída', SEM_COLETA: 'Sem coleta hoje' };
const tipos = { acumulo_irregular: 'Acúmulo irregular', coleta_nao_realizada: 'Coleta não realizada', container_danificado: 'Contêiner danificado', descarte_entulho: 'Descarte de entulho' };
const materiais = { vidro: 'Vidro', papel: 'Papel', plastico: 'Plástico', metal: 'Metal', oleo: 'Óleo', eletronico: 'Eletrônicos', entulho: 'Entulho' };
const dias = { segunda: 'Segunda', terca: 'Terça', quarta: 'Quarta', quinta: 'Quinta', sexta: 'Sexta', sabado: 'Sábado', domingo: 'Domingo' };
const turnos = { matutino: 'Manhã', vespertino: 'Tarde', noturno: 'Noite' };
const perfis = {
  cidadao: { titulo: 'Cuide do seu bairro', descricao: 'Tudo sobre coleta, descarte e suas solicitações em um só lugar.', abas: { coleta: 'Programação da coleta', ecopontos: 'Ecopontos', registro: 'Registrar ocorrência', acompanhar: 'Acompanhar protocolo' } },
  operador: { titulo: 'Central de atendimento', descricao: 'Organize as solicitações e acompanhe cada etapa do atendimento.', abas: { fila: 'Fila de atendimento', rotas: 'Veículos em operação' } },
  gestor: { titulo: 'Visão da operação', descricao: 'Acompanhe os resultados do atendimento e a disponibilidade dos serviços.', abas: { indicadores: 'Indicadores', rotas: 'Veículos e rotas', operacao: 'Saúde da operação' } }
};
let sessao = null, timerRotas, timerSessao, versaoTela = 0;
let conexaoViva, timerReconexao, timerAtualizacao, ultimoRegistro, acompanhamento = null;
const elemento = (tag, texto, classe) => { const e = document.createElement(tag); if (texto !== undefined) e.textContent = texto; if (classe) e.className = classe; return e; };
const badge = (status) => elemento('span', statusNome[status] || status, `badge ${status}`);
const data = (valor, hora = false) => {
  if (!valor) return 'Não informado';
  const d = new Date(valor.length === 10 ? `${valor}T12:00:00-03:00` : valor);
  return Number.isNaN(d.getTime()) ? 'Não informado' : new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', ...(hora ? { timeStyle: 'short' } : {}) }).format(d);
};
function mensagem(texto, erro = false) { $('aviso').textContent = texto; $('aviso').className = `mensagem${erro ? ' erro' : ''}`; $('aviso').hidden = !texto; }
function sair(texto = '') {
  conexaoViva?.abort(); clearTimeout(timerReconexao); clearTimeout(timerAtualizacao); acompanhamento = null; ultimoRegistro = null;
  sessao = null; versaoTela++; clearTimeout(timerRotas); clearTimeout(timerSessao); sessionStorage.removeItem('coleta-sessao');
  $('aplicacao').hidden = true; $('login-tela').hidden = false; $('senha').value = '';
  $('login-erro').textContent = texto; $('login-erro').hidden = !texto;
  document.querySelectorAll('.painel').forEach((p) => { p.hidden = true; });
  $('registro').replaceChildren(); $('atendimento').replaceChildren(); $('protocolo').value = '';
  history.replaceState(null, '', location.pathname); $('usuario').focus();
}
async function api(url, metodo = 'GET', corpo) {
  const r = await fetch(url, { method: metodo, signal: AbortSignal.timeout(12000), headers: {
    'Content-Type': 'application/json', ...(sessao ? { Authorization: `Bearer ${sessao.token}` } : {})
  }, body: corpo ? JSON.stringify(corpo) : undefined });
  const d = await r.json().catch(() => ({ mensagem: 'Serviço temporariamente indisponível. Tente novamente.' }));
  if (!r.ok) {
    if (r.status === 401 && url !== '/auth/login') sair('Sua sessão expirou. Entre novamente para continuar.');
    throw new Error(d.mensagem || 'Não foi possível concluir a solicitação.');
  }
  return d;
}
async function executar(botao, fn) {
  botao.disabled = true; mensagem('');
  try { await fn(); } catch (e) { mensagem(e.name === 'TimeoutError' ? 'O serviço demorou para responder. Tente novamente.' : e.message, true); }
  finally { botao.disabled = false; }
}
const vazio = (id, texto) => $(id).replaceChildren(elemento('p', texto, 'vazio'));
function cartaoOcorrencia(o, atender = false) {
  const c = elemento('article', undefined, 'cartao');
  const linha = elemento('div', undefined, 'linha'); linha.append(elemento('strong', o.protocolo), badge(o.status));
  c.append(linha, elemento('h3', tipos[o.tipo] || o.tipo), elemento('p', o.bairro), elemento('p', o.descricao), elemento('p', `Registrada em ${data(o.registrada_em, true)}`));
  if (atender && o.status !== 'RESOLVIDA') {
    const novo = o.status === 'ABERTA' ? 'EM_ANALISE' : 'RESOLVIDA';
    const b = elemento('button', o.status === 'ABERTA' ? 'Iniciar análise' : 'Marcar como resolvida'); b.type = 'button';
    b.onclick = () => executar(b, async () => {
      await api(`/ocorrencias/${encodeURIComponent(o.protocolo)}/status`, 'PATCH', { status: novo });
      await carregarFila(); mensagem(`${o.protocolo}: ${statusNome[novo].toLowerCase()}.`);
    }); c.append(b);
  }
  return c;
}
async function carregarBairros() {
  if ($('bairro').options.length) return;
  const d = await api('/bairros');
  for (const id of ['bairro', 'bairro-registro']) $(id).replaceChildren(...d.bairros.map((b) => { const o = elemento('option', b.nome); o.value = b.id_bairro; return o; }));
}
async function consultarColeta() {
  await carregarBairros();
  const [c, hoje] = await Promise.all([api(`/bairros/${$('bairro').value}/coleta`), api(`/bairros/${$('bairro').value}/status`)]);
  const hojeCard = elemento('div', undefined, 'mensagem'); hojeCard.append(badge(hoje.status_operacional), elemento('p', hoje.mensagem));
  const grade = elemento('div', undefined, 'grade');
  for (const [nome, config] of [['Coleta domiciliar', c.coleta_domiciliar], ['Coleta seletiva', c.coleta_seletiva]]) {
    const cartao = elemento('article', undefined, 'cartao');
    cartao.append(elemento('h3', nome), elemento('p', config.dias_semana.map((d) => dias[d] || d).join(' · ')), elemento('p', `Turno: ${turnos[config.turno]}`), elemento('p', data(config.proxima_coleta), 'destaque'), elemento('small', config.dias_restantes === 0 ? 'Coleta prevista para hoje' : `Próxima coleta em ${config.dias_restantes} dia(s)`)); grade.append(cartao);
  }
  $('coleta').replaceChildren(hojeCard, grade);
}
async function carregarEcopontos() {
  const d = await api(`/ecopontos?material=${$('material').value}`);
  if (!d.total) return vazio('pontos', 'Nenhum ecoponto encontrado para este material.');
  $('pontos').replaceChildren(...d.ecopontos.map((p) => {
    const c = elemento('article', undefined, 'cartao'); c.append(elemento('h3', p.nome), elemento('p', p.endereco), elemento('p', `Horário: ${p.horario_funcionamento}`), elemento('p', `Recebe: ${p.materiais_aceitos.map((m) => materiais[m] || m).join(', ')}.`)); return c;
  }));
}
async function carregarFila() {
  const d = await api(`/ocorrencias?status=${$('filtro-status').value}`.replace(/status=$/, ''));
  if (!d.total) return vazio('fila', 'Nenhuma ocorrência nesta situação. O atendimento está em dia!');
  $('fila').replaceChildren(...d.ocorrencias.map((o) => cartaoOcorrencia(o, true)));
}
async function carregarResumo() {
  const [r, lista] = await Promise.all([api('/ocorrencias/resumo'), api('/ocorrencias')]);
  $('indicadores').replaceChildren(...[['total', 'Ocorrências registradas'], ['ABERTA', 'Aguardando análise'], ['EM_ANALISE', 'Em análise'], ['RESOLVIDA', 'Resolvidas']].map(([k, titulo]) => {
    const c = elemento('div', undefined, 'indicador'); c.append(elemento('strong', String(r[k])), elemento('span', titulo)); return c;
  }));
  $('recentes').replaceChildren(...lista.ocorrencias.slice(0, 6).map((o) => cartaoOcorrencia(o)));
  if (!lista.total) vazio('recentes', 'Ainda não há ocorrências registradas.');
}
async function diagnosticar() {
  const d = await api('/diagnostico'); const titulos = { bairros: 'Programação da coleta', ecopontos: 'Consulta de ecopontos', ocorrencias: 'Atendimento de ocorrências', auth: 'Acesso de usuários' };
  $('diagnostico').replaceChildren(...d.servicos.map((s) => {
    const c = elemento('article', undefined, 'cartao'); c.append(elemento('h3', titulos[s.nome] || s.nome), elemento('span', s.status === 200 ? 'Disponível' : 'Indisponível', `badge ${s.status === 200 ? 'online' : 'offline'}`), elemento('p', `Tempo de resposta: ${s.latencia_ms} ms`)); return c;
  }));
}
async function atualizarRotas(versao) {
  try {
    const { veiculos } = await api('/veiculos');
    const rotas = await Promise.all(veiculos.map((v) => api(`/veiculos/${v.id_veiculo}/rota`)));
    if (versao !== versaoTela || !sessao) return;
    $('rotas').replaceChildren(...rotas.map((r) => {
      const c = elemento('article', undefined, 'cartao'); const linha = elemento('div', undefined, 'linha'); linha.append(elemento('h3', r.id_veiculo.replace('CAM', 'Caminhão ')), badge(r.status));
      c.append(linha, elemento('p', `Bairro: ${r.bairro}`), elemento('p', `Trecho ${r.trecho} de ${r.total_trechos} · Próximo ponto em ${r.proximo_ponto_em_segundos} s`));
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 600 190'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Rota simulada do veículo ${r.id_veiculo} no bairro ${r.bairro}`);
      const lats = r.rota.map((p) => p.latitude), lons = r.rota.map((p) => p.longitude);
      const coord = (lat, lon) => [40 + (lon - Math.min(...lons)) / (Math.max(...lons) - Math.min(...lons)) * 520, 160 - (lat - Math.min(...lats)) / (Math.max(...lats) - Math.min(...lats)) * 130];
      const traco = document.createElementNS(ns, 'polyline'); traco.setAttribute('points', r.rota.map((p) => coord(p.latitude, p.longitude).join(',')).join(' ')); traco.setAttribute('fill', 'none'); traco.setAttribute('stroke', '#9bbbaa'); traco.setAttribute('stroke-width', '5');
      const ponto = document.createElementNS(ns, 'circle'); const [x, y] = coord(r.latitude, r.longitude); ponto.setAttribute('cx', x); ponto.setAttribute('cy', y); ponto.setAttribute('r', '9'); ponto.setAttribute('fill', '#176548'); svg.append(traco, ponto); c.append(svg); return c;
    }));
  } catch (e) { if (versao === versaoTela) vazio('rotas', `Não foi possível atualizar os veículos. ${e.message}`); }
  finally { if (versao === versaoTela && sessao) timerRotas = setTimeout(() => atualizarRotas(versao), 3000); }
}
async function navegar() {
  if (!sessao) return;
  const config = perfis[sessao.papel], aba = location.hash.split('/')[1];
  if (!config.abas[aba] || location.hash.split('/')[0] !== `#${sessao.papel}`) { location.hash = `${sessao.papel}/${Object.keys(config.abas)[0]}`; return; }
  clearTimeout(timerRotas); const versao = ++versaoTela; mensagem('');
  document.querySelectorAll('.painel').forEach((p) => { p.hidden = p.id !== `painel-${aba}`; });
  document.querySelectorAll('#navegacao button').forEach((b) => { b.setAttribute('aria-current', b.dataset.aba === aba ? 'page' : 'false'); });
  try {
    if (aba === 'coleta') await consultarColeta();
    if (aba === 'registro') await carregarBairros();
    if (aba === 'acompanhar') await carregarMeusChamados();
    if (aba === 'ecopontos') await carregarEcopontos();
    if (aba === 'fila') await carregarFila();
    if (aba === 'indicadores') await carregarResumo();
    if (aba === 'operacao') await diagnosticar();
    if (aba === 'rotas') await atualizarRotas(versao);
  } catch (e) { if (versao === versaoTela && sessao) mensagem(e.message, true); }
}
function abrirArea() {
  const config = perfis[sessao.papel]; $('login-tela').hidden = true; $('aplicacao').hidden = false;
  $('perfil').textContent = nomes[sessao.papel]; $('area').textContent = `ÁREA DO ${nomes[sessao.papel].toUpperCase()}`; $('titulo').textContent = config.titulo; $('subtitulo').textContent = config.descricao;
  $('navegacao').replaceChildren(...Object.entries(config.abas).map(([aba, titulo]) => { const b = elemento('button', titulo); b.type = 'button'; b.dataset.aba = aba; b.onclick = () => { location.hash = `${sessao.papel}/${aba}`; }; return b; }));
  clearTimeout(timerSessao); timerSessao = setTimeout(() => sair('Sua sessão expirou. Entre novamente.'), Math.max(0, sessao.expira - Date.now()));
  navegar(); iniciarTempoReal();
}
$('login').onsubmit = async (e) => {
  e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true; $('login-erro').hidden = true;
  try {
    const d = await api('/auth/login', 'POST', { usuario: $('usuario').value.trim(), senha: $('senha').value });
    if (!perfis[d.papel]) throw new Error('Perfil de acesso não reconhecido.');
    sessao = { token: d.token, papel: d.papel, expira: Date.now() + d.expira_em * 1000 }; sessionStorage.setItem('coleta-sessao', JSON.stringify(sessao)); $('senha').value = ''; abrirArea();
  } catch (err) { $('login-erro').textContent = err.message; $('login-erro').hidden = false; }
  finally { b.disabled = false; }
};
$('sair').onclick = () => sair();
function formulario(id, fn) { $(id).onsubmit = (e) => { e.preventDefault(); executar(e.target.querySelector('button'), fn); }; }
formulario('consulta-coleta', consultarColeta); formulario('consulta-ecopontos', carregarEcopontos); formulario('consulta-fila', carregarFila);
formulario('nova', async () => {
  const o = await api('/ocorrencias', 'POST', { id_bairro: $('bairro-registro').value, tipo: $('tipo').value, descricao: $('descricao').value, ...($('contato').value.trim() ? { contato: $('contato').value.trim() } : {}) });
  $('registro').replaceChildren(elemento('div', 'Ocorrência registrada! Guarde o protocolo abaixo.', 'mensagem'), cartaoOcorrencia(o));
  ultimoRegistro = o.protocolo; $('protocolo').value = o.protocolo; $('descricao').value = '';
  const b = elemento('button', 'Acompanhar esta ocorrência', 'secundario'); b.type = 'button'; b.onclick = () => { location.hash = 'cidadao/acompanhar'; $('consulta-protocolo').requestSubmit(); }; $('registro').append(b);
});
function mostrarAcompanhamento(o) {
  const etapas = elemento('ol', undefined, 'etapas');
  const fluxo = ['ABERTA', 'EM_ANALISE', 'RESOLVIDA']; fluxo.forEach((s, i) => etapas.append(elemento('li', statusNome[s], i <= fluxo.indexOf(o.status) ? 'feita' : '')));
  $('atendimento').replaceChildren(cartaoOcorrencia(o), etapas);
}
formulario('consulta-protocolo', async () => {
  const o = await api(`/ocorrencias/${encodeURIComponent($('protocolo').value.trim())}`);
  acompanhamento = o.protocolo; mostrarAcompanhamento(o); iniciarTempoReal();
});

async function carregarMeusChamados() {
  const contexto = sessao;
  const d = await api('/ocorrencias/minhas');
  if (sessao !== contexto) return;
  if (d.total) $('meus-chamados').replaceChildren(...d.ocorrencias.map((o) => cartaoOcorrencia(o)));
  else vazio('meus-chamados', 'Você ainda não registrou um chamado. Use a aba Registrar ocorrência para começar.');
  const registro = d.ocorrencias.find((o) => o.protocolo === ultimoRegistro);
  if (registro) $('registro').querySelector('.cartao')?.replaceWith(cartaoOcorrencia(registro));
  if (acompanhamento) {
    const o = d.ocorrencias.find((o) => o.protocolo === acompanhamento) || await api(`/ocorrencias/${encodeURIComponent(acompanhamento)}`);
    if (sessao === contexto) mostrarAcompanhamento(o);
  }
}
async function sincronizarTela() {
  if (!sessao) return;
  const aba = location.hash.split('/')[1];
  if (sessao.papel === 'cidadao') await carregarMeusChamados();
  if (sessao.papel === 'operador' && aba === 'fila') await carregarFila();
  if (sessao.papel === 'gestor' && aba === 'indicadores') await carregarResumo();
}
function receberAtualizacao(evento) {
  if (evento.tipo === 'conexao') {
    $('conexao').textContent = evento.online ? 'Atualizações em tempo real' : 'Reconectando atualizações…';
    $('conexao').className = `badge ${evento.online ? 'online' : ''}`;
    return;
  }
  if (!['atualizacao', 'sincronizar'].includes(evento.tipo)) return;
  clearTimeout(timerAtualizacao);
  timerAtualizacao = setTimeout(async () => {
    try {
      await sincronizarTela();
      if (sessao && evento.tipo === 'atualizacao') mensagem(evento.evento === 'ocorrencia.criada'
        ? `Novo chamado registrado: ${evento.protocolo}.`
        : `${evento.protocolo}: situação atualizada para ${statusNome[evento.status]?.toLowerCase() || 'nova etapa'}.`);
    } catch (e) { if (sessao) mensagem(`Não foi possível atualizar os chamados. ${e.message}`, true); }
  }, 180);
}
async function iniciarTempoReal() {
  conexaoViva?.abort(); clearTimeout(timerReconexao);
  if (!sessao) return;
  const contexto = sessao, controle = new AbortController(); conexaoViva = controle;
  try {
    const query = acompanhamento ? `?protocolo=${encodeURIComponent(acompanhamento)}` : '';
    const r = await fetch(`/eventos${query}`, { headers: { Authorization: `Bearer ${contexto.token}`, Accept: 'text/event-stream' }, signal: controle.signal });
    if (r.status === 401) { sair('Sua sessão expirou. Entre novamente.'); return; }
    if (!r.ok || !r.headers.get('content-type')?.includes('text/event-stream')) throw new Error('Conexão indisponível');
    const leitor = r.body.getReader(), decodificador = new TextDecoder(); let buffer = '';
    while (!controle.signal.aborted) {
      const { value, done } = await leitor.read(); if (done) break;
      buffer += decodificador.decode(value, { stream: true });
      if (buffer.length > 16000) throw new Error('Mensagem de atualização inválida');
      let fim;
      while ((fim = buffer.indexOf('\n\n')) >= 0) {
        const parte = buffer.slice(0, fim); buffer = buffer.slice(fim + 2);
        if (parte.startsWith('data: ') && sessao === contexto) receberAtualizacao(JSON.parse(parte.slice(6)));
      }
    }
  } catch { /* Reconecta e consulta o estado atual, inclusive após falha de rede. */ }
  finally {
    if (!controle.signal.aborted && sessao === contexto) {
      controle.abort(); $('conexao').textContent = 'Reconectando atualizações…'; $('conexao').className = 'badge';
      timerReconexao = setTimeout(iniciarTempoReal, 3000);
    }
  }
}

$('atualizar-resumo').onclick = (e) => executar(e.currentTarget, carregarResumo); $('diagnosticar').onclick = (e) => executar(e.currentTarget, diagnosticar);
window.addEventListener('hashchange', navegar);
window.addEventListener('offline', () => {
  conexaoViva?.abort(); clearTimeout(timerReconexao);
  if (sessao) receberAtualizacao({ tipo: 'conexao', online: false });
});
window.addEventListener('online', () => { if (sessao) iniciarTempoReal(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && sessao) iniciarTempoReal(); });
try { const salva = JSON.parse(sessionStorage.getItem('coleta-sessao')); if (salva && perfis[salva.papel] && typeof salva.token === 'string' && salva.expira > Date.now()) sessao = salva; } catch { sessionStorage.removeItem('coleta-sessao'); }
if (sessao) abrirArea(); else sair();
