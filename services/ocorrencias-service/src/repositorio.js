// Repositório de ocorrências. MongoDB quando MONGO_URL está definida; memória caso contrário
// (útil para desenvolvimento e testes sem banco). Mesma interface nos dois.

class RepositorioMemoria {
  constructor() { this.docs = new Map(); this.seq = new Map(); }
  async conectar() {}
  async proximoSequencial(ano) { const n = (this.seq.get(ano) || 0) + 1; this.seq.set(ano, n); return n; }
  async inserir(doc) { this.docs.set(doc.protocolo, doc); return doc; }
  async buscar(protocolo) { return this.docs.get(protocolo) || null; }
  // Atualização condicional: só muda se o status ainda for o esperado (evita corrida entre réplicas).
  async atualizarStatus(protocolo, de, para) {
    const d = this.docs.get(protocolo);
    if (!d || d.status !== de) return null;
    d.status_anterior = de; d.status = para; d.evento_pendente = true; d.atualizada_em = new Date().toISOString();
    return d;
  }
  async marcarPublicado(protocolo) { const d = this.docs.get(protocolo); if (d) d.evento_pendente = false; }
  async listarPendentes() { return [...this.docs.values()].filter((d) => d.evento_pendente); }
}

class RepositorioMongo {
  constructor(url) { this.url = url; }
  async conectar() {
    const { MongoClient } = require('mongodb');
    this.client = new MongoClient(this.url, { serverSelectionTimeoutMS: 5000 });
    for (let i = 1; i <= 30; i++) {
      try { await this.client.connect(); break; }
      catch (e) {
        console.warn(`[mongo] indisponível (${i}/30): ${e.message}`);
        if (i === 30) throw e;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    const db = this.client.db(process.env.MONGO_DB || 'ocorrencias');
    this.col = db.collection('ocorrencias');
    this.contadores = db.collection('contadores');
    await this.col.createIndex({ protocolo: 1 }, { unique: true });
    await this.col.createIndex({ evento_pendente: 1 });
    console.log('[mongo] conectado');
  }
  // $inc atômico: réplicas diferentes nunca geram o mesmo protocolo.
  async proximoSequencial(ano) {
    const r = await this.contadores.findOneAndUpdate(
      { _id: `oc-${ano}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
    return r.seq;
  }
  async inserir(doc) { await this.col.insertOne({ ...doc }); return doc; }
  async buscar(protocolo) { return this.col.findOne({ protocolo }, { projection: { _id: 0 } }); }
  async atualizarStatus(protocolo, de, para) {
    return this.col.findOneAndUpdate(
      { protocolo, status: de },
      { $set: { status: para, status_anterior: de, evento_pendente: true, atualizada_em: new Date().toISOString() } },
      { returnDocument: 'after', projection: { _id: 0 } });
  }
  async marcarPublicado(protocolo) { await this.col.updateOne({ protocolo }, { $set: { evento_pendente: false } }); }
  async listarPendentes() { return this.col.find({ evento_pendente: true }, { projection: { _id: 0 } }).limit(100).toArray(); }
}

function criarRepositorio() {
  return process.env.MONGO_URL ? new RepositorioMongo(process.env.MONGO_URL) : new RepositorioMemoria();
}

module.exports = { criarRepositorio };
