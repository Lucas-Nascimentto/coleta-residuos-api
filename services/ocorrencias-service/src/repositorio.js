const { randomUUID } = require('node:crypto');
const { ROUTING_KEY } = require('../../shared/topologia');
const { log } = require('../../shared/telemetria');
function criarEvento(doc, de, para, correlationId) {
  return { id_evento: randomUUID(), evento: ROUTING_KEY, versao: 1, ocorrido_em: new Date().toISOString(), correlation_id: correlationId,
    dados: { protocolo: doc.protocolo, id_bairro: doc.id_bairro, status_anterior: de, status_novo: para, contato: doc.contato, criada_por: doc.criada_por || null } };
}
class RepositorioMemoria {
  constructor() { this.docs = new Map(); this.seq = new Map(); }
  async conectar() {}
  async pronta() { return true; }
  async fechar() {}
  async proximoSequencial(ano) { const n = (this.seq.get(ano) || 0) + 1; this.seq.set(ano, n); return n; }
  async inserir(doc) { this.docs.set(doc.protocolo, structuredClone(doc)); }
  async buscar(protocolo) { return structuredClone(this.docs.get(protocolo) || null); }
  async listar(status, dono) { return [...this.docs.values()].filter((d) => (!status || d.status === status) && (!dono || d.criada_por === dono)).sort((a, b) => b.registrada_em.localeCompare(a.registrada_em)).slice(0, 50).map((d) => structuredClone(d)); }
  async resumo() {
    const totais = { ABERTA: 0, EM_ANALISE: 0, RESOLVIDA: 0 };
    for (const d of this.docs.values()) totais[d.status]++;
    return { total: this.docs.size, ...totais };
  }
  async atualizarStatus(doc, para, correlationId) {
    const atual = this.docs.get(doc.protocolo);
    if (!atual || atual.status !== doc.status) return null;
    atual.eventos_pendentes.push(criarEvento(atual, atual.status, para, correlationId));
    atual.status = para; atual.atualizada_em = new Date().toISOString();
    return structuredClone(atual);
  }
  async marcarPublicado(protocolo, id) {
    const d = this.docs.get(protocolo);
    if (d) d.eventos_pendentes = d.eventos_pendentes.filter((e) => e.id_evento !== id);
  }
  async listarPendentes() { return [...this.docs.values()].flatMap((d) => structuredClone(d.eventos_pendentes)).slice(0, 100); }
}
class RepositorioMongo {
  constructor(url) { this.url = url; }
  async conectar() {
    const { MongoClient } = require('mongodb');
    this.client = new MongoClient(this.url, { serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000,
      maxPoolSize: 10, waitQueueTimeoutMS: 2000, socketTimeoutMS: 4000 });
    for (let i = 1; i <= 30; i++) {
      try { await this.client.connect(); break; }
      catch (e) { if (i === 30) throw e; log('warn', 'mongo_reconectando', { tentativa: i }); await new Promise((r) => setTimeout(r, 2000)); }
    }
    this.db = this.client.db('ocorrencias');
    this.col = this.db.collection('ocorrencias');
    this.contadores = this.db.collection('contadores');
    await this.col.createIndex({ protocolo: 1 }, { unique: true });
    log('info', 'mongo_conectado');
  }
  async pronta() { try { await this.db.command({ ping: 1 }); return true; } catch { return false; } }
  async fechar() { await this.client.close(); }
  async proximoSequencial(ano) {
    const r = await this.contadores.findOneAndUpdate({ _id: `oc-${ano}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
    return r.seq;
  }
  async inserir(doc) { await this.col.insertOne({ ...doc }); }
  async buscar(protocolo) { return this.col.findOne({ protocolo }, { projection: { _id: 0 } }); }
  async listar(status, dono) { return this.col.find({ ...(status ? { status } : {}), ...(dono ? { criada_por: dono } : {}) }, { projection: { _id: 0 } }).sort({ registrada_em: -1 }).limit(50).toArray(); }
  async resumo() {
    const grupos = await this.col.aggregate([{ $group: { _id: '$status', total: { $sum: 1 } } }]).toArray();
    const totais = { ABERTA: 0, EM_ANALISE: 0, RESOLVIDA: 0 };
    for (const g of grupos) totais[g._id] = g.total;
    return { total: grupos.reduce((s, g) => s + g.total, 0), ...totais };
  }
  // Estado e evento no MESMO documento: uma unica escrita atomica, sem replica set/transacao.
  async atualizarStatus(doc, para, correlationId) {
    const evento = criarEvento(doc, doc.status, para, correlationId);
    return this.col.findOneAndUpdate({ protocolo: doc.protocolo, status: doc.status }, {
      $set: { status: para, atualizada_em: evento.ocorrido_em }, $push: { eventos_pendentes: evento }
    }, { returnDocument: 'after', projection: { _id: 0 } });
  }
  async marcarPublicado(protocolo, id) {
    await this.col.updateOne({ protocolo }, { $pull: { eventos_pendentes: { id_evento: id } } });
  }
  async listarPendentes() {
    return this.col.aggregate([{ $match: { 'eventos_pendentes.0': { $exists: true } } },
      { $unwind: '$eventos_pendentes' }, { $replaceRoot: { newRoot: '$eventos_pendentes' } }, { $limit: 100 }]).toArray();
  }
}
function criarRepositorio() {
  if (!process.env.MONGO_URL && process.env.NODE_ENV === 'production') throw new Error('MONGO_URL obrigatoria em producao');
  return process.env.MONGO_URL ? new RepositorioMongo(process.env.MONGO_URL) : new RepositorioMemoria();
}
module.exports = { criarRepositorio, RepositorioMemoria, criarEvento };
