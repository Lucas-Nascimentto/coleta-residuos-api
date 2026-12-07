// Circuit breaker mínimo: depois de N falhas seguidas, "abre" e falha rápido por um tempo.
// Passado o tempo, deixa passar uma chamada de teste (meio-aberto).
class CircuitBreaker {
  constructor({ limiteFalhas = 3, resetMs = 10000 } = {}) {
    Object.assign(this, { limiteFalhas, resetMs, falhas: 0, abertoAte: 0, testando: false });
  }
  get estado() {
    if (this.falhas < this.limiteFalhas) return 'FECHADO';
    return Date.now() >= this.abertoAte ? 'MEIO_ABERTO' : 'ABERTO';
  }
  async executar(fn) {
    if (this.estado === 'ABERTO' || (this.estado === 'MEIO_ABERTO' && this.testando)) {
      const e = new Error('circuito aberto'); e.circuitoAberto = true; throw e;
    }
    const sondagem = this.estado === 'MEIO_ABERTO';
    if (sondagem) this.testando = true;
    try {
      const r = await fn();
      this.falhas = 0;
      return r;
    } catch (e) {
      this.falhas++;
      if (this.falhas >= this.limiteFalhas) this.abertoAte = Date.now() + this.resetMs;
      throw e;
    } finally { if (sondagem) this.testando = false; }
  }
}
module.exports = { CircuitBreaker };
