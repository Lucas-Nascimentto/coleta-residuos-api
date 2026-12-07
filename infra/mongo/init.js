// Executado apenas na primeira criacao do volume. Cada servico tem seu proprio usuario/banco.
for (const [nome, senha] of [['ocorrencias', process.env.MONGO_OCORRENCIAS_PASSWORD], ['notificacoes', process.env.MONGO_NOTIFICACOES_PASSWORD]]) {
  db.getSiblingDB(nome).createUser({ user: nome, pwd: senha, roles: [{ role: 'readWrite', db: nome }] });
}
