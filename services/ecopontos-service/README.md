# Ecopontos Service

**Responsabilidade:** cadastro e busca geoespacial de pontos de entrega
voluntária de recicláveis, filtráveis por material aceito.

**Dado próprio:** PostgreSQL com extensão PostGIS para consultas geoespaciais
(distância, bounding box).

**Contrato:** `GET /ecopontos?material=`.

**Status:** implementado (Etapa 2), dados in-memory (PostGIS ainda não).
`GET /ecopontos?material=oleo&lat=-12.25&lon=-38.96` — `material` inválido retorna 400; com `lat`/`lon`
ordena por distância (haversine, campo `distancia_km`). Expõe `GET /health`.
