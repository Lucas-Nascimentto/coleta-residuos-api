// Cliente de testes: confia somente no certificado local gerado para esta bancada.
const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const raiz = path.resolve(__dirname, '..');
const env = Object.fromEntries((fs.existsSync(path.join(raiz, '.env')) ? fs.readFileSync(path.join(raiz, '.env'), 'utf8') : '')
  .split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
const base = process.env.BASE_URL || 'https://localhost:8443';
function chamar(metodo, caminho, corpo, headers = {}) {
  const url = new URL(caminho, base);
  const conteudo = corpo === undefined ? undefined : typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
  return new Promise((resolve, reject) => {
    const r = (url.protocol === 'https:' ? https : http).request(url, {
      method: metodo, ca: fs.existsSync(path.join(raiz, '.local/cert.pem')) ? fs.readFileSync(path.join(raiz, '.local/cert.pem')) : undefined,
      headers: { 'Content-Type': 'application/json', 'x-correlation-id': randomUUID(), ...(conteudo ? { 'Content-Length': Buffer.byteLength(conteudo) } : {}), ...headers }, timeout: 15000
    }, (res) => {
      let texto = ''; res.setEncoding('utf8'); res.on('data', (s) => texto += s);
      res.on('end', () => { let json; try { json = JSON.parse(texto); } catch {} resolve({ status: res.statusCode, json, headers: res.headers, texto }); });
    });
    r.on('timeout', () => r.destroy(new Error('timeout de 15 segundos')));
    r.on('error', reject); if (conteudo) r.write(conteudo); r.end();
  });
}
async function login(papel = 'operador') {
  const r = await chamar('POST', '/auth/login', { usuario: papel, senha: process.env[`${papel.toUpperCase()}_PASSWORD`] || env[`${papel.toUpperCase()}_PASSWORD`] });
  if (r.status !== 200) throw new Error(`Login ${papel}: HTTP ${r.status}`);
  return { Authorization: `Bearer ${r.json.token}` };
}
module.exports = { chamar, login, env, raiz };
