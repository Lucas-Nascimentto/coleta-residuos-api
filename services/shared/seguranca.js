// JWT HS256 com expiração e escopo. Usa apenas o crypto do Node.
const { createHmac, timingSafeEqual } = require('node:crypto');

function segredo(nome) {
  const valor = process.env[nome];
  if (!valor || valor.length < 32) throw new Error(`${nome} deve ter pelo menos 32 caracteres`);
  return valor;
}
function assinar(dados, chave, duracao = 900) {
  const agora = Math.floor(Date.now() / 1000);
  const partes = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ ...dados, iss: 'coleta', iat: agora, exp: agora + duracao })).toString('base64url')
  ];
  partes.push(createHmac('sha256', chave).update(partes.join('.')).digest('base64url'));
  return partes.join('.');
}
function verificar(token, chave, audiencia) {
  try {
    if (typeof token !== 'string' || token.length > 4096) return null;
    const p = token.split('.');
    if (p.length !== 3) return null;
    const assinatura = createHmac('sha256', chave).update(`${p[0]}.${p[1]}`).digest();
    const recebida = Buffer.from(p[2], 'base64url');
    if (assinatura.length !== recebida.length || !timingSafeEqual(assinatura, recebida)) return null;
    const h = JSON.parse(Buffer.from(p[0], 'base64url'));
    const dados = JSON.parse(Buffer.from(p[1], 'base64url'));
    const agora = Math.floor(Date.now() / 1000);
    return h.alg === 'HS256' && h.typ === 'JWT' && dados.iss === 'coleta' && dados.aud === audiencia &&
      Number.isFinite(dados.exp) && dados.exp > agora && dados.iat <= agora + 5 ? dados : null;
  } catch { return null; }
}
const tokenServico = (nome) => assinar({ sub: nome, aud: 'interno' }, segredo('SERVICE_TOKEN_SECRET'), 60);
const usuario = (req) => verificar(req.get('authorization')?.replace(/^Bearer /, ''), segredo('JWT_SECRET'), 'usuarios');
function protegerServico(req, res, next) {
  if (['/health', '/ready', '/metrics'].includes(req.path)) return next();
  const t = verificar(req.get('x-service-token'), segredo('SERVICE_TOKEN_SECRET'), 'interno');
  if (!t || !['api-gateway', 'ocorrencias-service'].includes(t.sub)) {
    return res.status(401).json({ erro: 'SERVICO_NAO_AUTORIZADO', mensagem: 'Token interno ausente ou expirado.' });
  }
  req.servicoOrigem = t.sub;
  next();
}
function exigirOperador(req, res, next) {
  const u = usuario(req);
  if (!u) return res.status(401).json({ erro: 'NAO_AUTORIZADO', mensagem: 'Faça login para alterar o status.' });
  if (!['operador', 'gestor'].includes(u.papel)) return res.status(403).json({ erro: 'ACESSO_NEGADO', mensagem: 'Esta operação exige papel de operador ou gestor.' });
  req.usuario = u;
  next();
}
function exigirGestor(req, res, next) {
  const u = usuario(req);
  if (!u) return res.status(401).json({ erro: 'NAO_AUTORIZADO', mensagem: 'Faça login para continuar.' });
  if (u.papel !== 'gestor') return res.status(403).json({ erro: 'ACESSO_NEGADO', mensagem: 'Esta operação exige papel de gestor.' });
  req.usuario = u;
  next();
}
module.exports = { segredo, assinar, verificar, tokenServico, usuario, protegerServico, exigirOperador, exigirGestor };
