# Coleta Service

**Responsabilidade:** cadastro de bairros e cronograma de coleta domiciliar e
seletiva; cálculo dinâmico da próxima coleta e do status operacional do dia.

**Dado próprio:** PostgreSQL, com réplica de leitura para absorver picos de
consulta. Cache Redis na frente das rotas de leitura mais acessadas.

**Contrato:** `GET /bairros`, `GET /bairros/{id}/coleta`, `GET /bairros/{id}/status`.

**Status:** implementado (Etapa 2). Express + cálculo em `src/calculo.js` (funções puras, fuso
`America/Bahia`, testes em `test/`). Dados ainda in-memory; PostgreSQL e cache Redis ficam para depois.
Expõe `GET /health` para as probes do Kubernetes.

```bash
cd services/coleta-service && npm install && npm test && npm start   # porta 3000 (PORT=3001 para mudar)
```
