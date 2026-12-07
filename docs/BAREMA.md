# Análise do barema e evidências

Referência: “Barema Geral Unificado: Protótipo Funcional de Sistemas Distribuídos (TDE - Parte 2)”, Prof. Rafael Levi Batista Costa, UNIFAN, 2026.2, fornecido pelo aluno. A avaliação depende da demonstração e do domínio individual; a implementação não garante nota.

## Elegibilidade

Há seis processos Node autônomos em containers/pods, comunicando-se por HTTP/JSON e AMQP. Nenhum compartilha objetos de memória com outro processo. O Compose e os manifestos Kubernetes reproduzem o ambiente; contratos REST e eventos são versionados em `docs/`. Todos os integrantes precisam compreender os fluxos.

## Comparação por componente

| Critério e peso | Situação encontrada | Entrega e prova |
|---|---|---|
| C1 · Comunicação · 1,5 | REST e RabbitMQ funcionais; contrato atual incompleto; fila só declarada pelo consumidor | OpenAPI unificado com login, PATCH, veículos e diagnóstico; schema de evento v1; timeouts, reconexão, fila durável declarada também no produtor, confirmações antes de remover a outbox/confirmar reencaminhamento |
| C2 · Concorrência e escala · 1,5 | HPA e réplicas previstos; sem teste de integridade em rajada | NGINX/DNS ou K8s Service; HPA por CPU; pool Mongo limitado; incremento atômico para protocolos e atualização condicional; `carga.js` verifica 100 leituras + 100 escritas + 100 consultas; integração disputa uma transição 20 vezes |
| C3 · Resiliência e consistência · 1,5 | Circuit breaker e DLQ existentes; outbox booleana podia sobrescrever eventos; deduplicação só na memória; dados efêmeros | Outbox atômica com um ID por transição; reenvio mantém ID; inbox/ledger persistido e único; volumes; retry 2/8/32 s; reconexão; circuito abre após 3 falhas por réplica e sonda após 10 s; `caos.js` demonstra os cenários |
| C4 · Nomes e roteamento · 1,0 | CoreDNS e Ingress, mas dependência manual de hosts e sem prova de latência | Compose usa DNS e resolução periódica do NGINX; K8s usa CoreDNS, Service e EndpointSlices; `/diagnostico` mostra DNS e latência; gateway roteia por path e a borda aceita nomes de API/docs; trocar pods muda endpoints sem alterar o cliente |
| C5 · Identidade e acesso · 1,0 | Chave estática no Git, Auth vazio, sem TLS | Credenciais aleatórias locais; scrypt; JWT curto de usuário e de serviço, audiências separadas; papéis; TLS na borda; validação de entrada; bancos com usuários restritos; portas de negócio privadas; testes 401/403 e JWT adulterado/expirado |
| C6 · Observabilidade · 1,0 | Logs livres, sem correlação ou agregação | JSON com nível, serviço, instância e ID; propagação gateway → Ocorrências → Coleta e RabbitMQ → Notificações; Loki, Prometheus e dashboard Grafana provisionados; alertas; `caos.js` verifica a mesma correlação em três serviços no Loki |
| C7 · Engenharia e DevOps · 1,0 | CI básica; README confundia planejamento com código; build não incluía módulos compartilhados | Inicialização por script, Dockerfile comum, lockfiles, manifests com probes/recursos/PVCs, ESLint, testes, CI com build e integração; README descreve o que realmente funciona |
| C8 · Demonstração e arguição · 1,5 | Comandos manuais, sem bancada completa automatizada | Interface de demonstração, scripts de integração/carga/caos/HPA e roteiro com perguntas e limitações; participação e domínio individual continuam sendo responsabilidade da equipe |

Para apresentar autoescalonamento e descoberta por Services (C2/C4), use o Kubernetes. O Compose é o ambiente mais rápido para desenvolver e demonstrar os demais mecanismos; suas réplicas são estáticas.

## Exigências específicas da Equipe 2

O diagnóstico da página 2 pede nomes dinâmicos/subdomínios, latência/rotas, rastreamento de veículos e métricas integradas.

- **Nomes e rotas:** comunicação interna por nomes; `/diagnostico`; cabeçalho da instância respondente; substituição de pod sem trocar a URL. A borda recebe `localhost`, `api.coletafeira.local` e `docs.coletafeira.local`; pode-se provar o Host/SNI com `curl --resolve`, sem editar o Windows. Não há domínio público contratado.
- **Latência:** diagnóstico em milissegundos e histograma Prometheus com p95 no Grafana. Não se implementa roteamento geográfico global; o roteamento é por contexto de path e balanceamento entre réplicas locais.
- **Veículos/rotas:** `/veiculos` e `/veiculos/CAM01/rota`, com coordenadas, trecho e estimativa do próximo ponto, exibidos na tela. São uma simulação determinística de GPS, explicitamente identificada. Integração com um veículo físico está fora do protótipo.
- **Observabilidade integrada:** todos os serviços publicam métricas e logs correlacionados; Grafana reúne as duas fontes sem configuração manual de dashboards.

## Consistência e escolhas para explicar

A transição da ocorrência e a inclusão do evento são uma escrita Mongo atômica em um único documento. A condição `status: anterior` impede que duas réplicas apliquem a mesma etapa. Não é necessária transação entre documentos. O banco de ocorrências é a fonte do status atual.

A notificação é eventual: pode chegar depois da resposta HTTP. Se o broker confirmar e o produtor cair antes de limpar a outbox, o evento será repetido. Isso é esperado; o ID é estável e o ledger do consumidor tem chave única. A garantia é pelo menos uma vez; não se afirma exactly-once na rede nem ordem global de eventos.

Volumes evitam perder dados quando um processo ou pod reinicia, mas não substituem réplicas de banco, backups e recuperação de desastre. O Mongo de bancada é uma instância única. A leitura/escrita atômica no primário não significa alta disponibilidade ou transação distribuída entre todos os serviços.

TLS protege a borda. As chamadas internas são autenticadas por tokens de 60 s, mas continuam HTTP na rede local. A rede privada do Compose e as portas restritas reduzem exposição. Não há mTLS nem CNI com políticas de firewall instaladas no kind padrão. É uma limitação explícita da bancada, não um recurso de produção prometido.

## Como interpretar a pontuação

Os pesos C1–C8 somam 10. A abertura do PDF afirma conversão por **0,3** para o valor institucional de 3 pontos; outras tabelas imprimem **0,4**, inclusive com total de 3,0. Essa inconsistência pertence ao barema e deve ser esclarecida com o professor; não altera os componentes implementados.

A faixa máxima de C8 exige arguição e participação dos integrantes. Nenhum script substitui essa parte. Use o roteiro para praticar e explicar os limites acima sem prometer recursos ausentes.
