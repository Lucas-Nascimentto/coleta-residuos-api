const express = require('express');
const { scryptSync, timingSafeEqual, randomBytes } = require('node:crypto');
const { segredo, assinar } = require('../../shared/seguranca');
const { instalar, log, erros } = require('../../shared/telemetria');
const app = express();
const chave = segredo('JWT_SECRET');
// Contas de bancada: senhas vêm de Secret/.env local, nunca do repositório.
const contas = ['cidadao', 'operador', 'gestor'].map((papel) => {
  const senha = process.env[`${papel.toUpperCase()}_PASSWORD`];
  if (!senha || senha.length < 12) throw new Error(`Configure ${papel.toUpperCase()}_PASSWORD (12+ caracteres)`);
  const sal = randomBytes(16);
  return { usuario: papel, papel, sal, hash: scryptSync(senha, sal, 64) };
});
instalar(app);
app.use(express.json({ limit: '4kb' }));
app.get('/health', (_req, res) => res.json({ status: 'ok', servico: 'auth-service' }));
// Limite global de login por processo; a borda também limita por IP.
let janela = 0, tentativas = 0;
app.post('/auth/login', (req, res) => {
  const minuto = Math.floor(Date.now() / 60000);
  if (minuto !== janela) { janela = minuto; tentativas = 0; }
  if (++tentativas > 60) return res.status(429).json({ erro: 'LIMITE_EXCEDIDO', mensagem: 'Aguarde um minuto.' });
  const { usuario, senha } = req.body || {};
  if (typeof usuario !== 'string' || typeof senha !== 'string' || senha.length > 256) return res.status(400).json({ erro: 'REQUISICAO_INVALIDA', mensagem: 'Informe usuario e senha.' });
  const conta = contas.find((u) => u.usuario === usuario);
  const referencia = conta || contas[0];
  const hash = scryptSync(senha, referencia.sal, 64);
  if (!conta || !timingSafeEqual(hash, referencia.hash)) {
    log('warn', 'login_recusado', { correlation_id: req.correlationId });
    return res.status(401).json({ erro: 'CREDENCIAIS_INVALIDAS', mensagem: 'Usuário ou senha inválidos.' });
  }
  res.set('Cache-Control', 'no-store').json({ token: assinar({ sub: conta.usuario, papel: conta.papel, aud: 'usuarios' }, chave), tipo: 'Bearer', expira_em: 900, papel: conta.papel });
});
app.use(erros);
const server = app.listen(process.env.PORT || 3000, () => log('info', 'servico_iniciado'));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
