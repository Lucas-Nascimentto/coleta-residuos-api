# Coleta Feira — Sistemas Distribuídos

Protótipo acadêmico para o TDE Parte 2 (UNIFAN, 2026.2). Consulta cronogramas e ecopontos, registra ocorrências e simula o rastreamento de caminhões em Feira de Santana. Os dados são fictícios. O envio de e-mail é simulado e registrado em banco.

O projeto implementa os componentes C1 a C8 do barema. A [análise do barema](docs/BAREMA.md) explica as lacunas encontradas, as correções e como demonstrar cada critério. O [roteiro de apresentação](docs/APRESENTACAO.md) reúne os comandos e as respostas para a arguição.

Os resultados obtidos na execução local estão no [relatório de validação](docs/VALIDACAO.md).

## Executar no Windows

Pré-requisitos: Docker Desktop aberto, usando containers Linux, e PowerShell. Node.js 22.13+ é necessário para testes locais e análise estática. Para o ambiente Kubernetes, instale também `kind` e `kubectl`. Reserve aproximadamente 6 GB de RAM para o Kubernetes com os painéis.

Na raiz do repositório, a opção mais rápida é:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\iniciar.ps1
```

O script gera senhas aleatórias em `.env`, o certificado HTTPS em `.local/` e inicia o Docker Compose com duas réplicas de Coleta e Ocorrências. Esses arquivos são ignorados pelo Git. Nas execuções seguintes, mantém as credenciais e os dados. Não substitua `.env` depois de criar os volumes: as credenciais iniciais dos bancos pertencem a esses volumes.

- Aplicação: **https://localhost:8443**
- Swagger: **https://localhost:8443/docs**
- Grafana: **http://localhost:3005**, painel **Coleta Feira — Sistemas Distribuídos**
- Prometheus: **http://localhost:9090**, métricas, targets e alertas
- RabbitMQ: **http://localhost:15672**, filas, retries e DLQ
- Usuários e senhas: **`.local/ACESSOS.txt`** (contas `cidadao`, `operador`, `gestor`; Grafana `admin`; RabbitMQ `coleta`).

O navegador avisará que o certificado é autoassinado. Aceite a exceção somente para este ambiente local. Os scripts de teste confiam especificamente no certificado gerado, sem desligar a validação TLS globalmente. A porta HTTP 8088 redireciona para HTTPS.

Para parar preservando os dados: `docker compose down`. Para subir novamente: repita o script. Depois da primeira configuração também funciona `docker compose up -d --build --wait` na raiz. O Compose inclui o arquivo de `infra/docker-compose/` automaticamente (Docker Compose 2.20.3+).

## Kubernetes e autoescalonamento

Use esta opção para demonstrar o nível de excelência de C2: réplicas automáticas por CPU, descoberta dinâmica por Services e recuperação automática de pods. O Compose demonstra balanceamento, mas não implementa HPA.

Os dois ambientes usam as mesmas portas. Pare o Compose antes de subir o cluster:

```powershell
docker compose down
powershell -ExecutionPolicy Bypass -File .\infra\k8s\deploy.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\paineis.ps1
```

A aplicação continua em **https://localhost:8443** e os painéis nos mesmos endereços acima. O segundo script mantém os três port-forwards em processos ocultos; os logs ficam em `.local/forward-*.log`. Não é preciso alterar o arquivo hosts. O cluster de demonstração se chama `coleta`; os comandos de administração usam explicitamente o contexto `kind-coleta`.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\hpa.ps1
kubectl --context kind-coleta -n coleta get pods,hpa
```

Leia [infra/k8s/README.md](infra/k8s/README.md) para detalhes. Para encerrar o cluster e liberar suas portas: `powershell -ExecutionPolicy Bypass -File .\infra\k8s\destroy.ps1`. Isso apaga os dados do ambiente Kubernetes; os volumes do Compose são separados.

## Arquitetura implementada

```mermaid
flowchart LR
    U[Navegador ou cliente HTTP] -->|HTTPS| E[NGINX de borda]
    E --> G[API Gateway]
    G --> A[Auth: JWT e papéis]
    G --> C[Coleta e GPS simulado: 2+ réplicas]
    G --> P[Ecopontos]
    G --> O[Ocorrências: 2+ réplicas]
    O -->|REST: valida bairro, timeout e circuit breaker| C
    O --> D[(Mongo: ocorrências e outbox)]
    O -->|AMQP: eventos confirmados| R[RabbitMQ: fila, retries e DLQ]
    R --> N[Notificações simuladas]
    N --> I[(Mongo: banco de entregas separado)]
    C -. métricas .-> M[Prometheus]
    O -. métricas .-> M
    G -. métricas .-> M
    C -. logs JSON .-> L[Loki]
    O -. logs JSON .-> L
    N -. logs JSON .-> L
    M --> F[Grafana]
    L --> F
```

Todos os seis serviços expõem métricas e logs, embora o diagrama mostre apenas algumas setas. No Compose, um NGINX interno resolve continuamente os nomes dos serviços e distribui chamadas entre as réplicas. No Kubernetes, os Services fazem esse papel, CoreDNS resolve os nomes e o HPA aumenta as réplicas de Coleta, Ecopontos e Ocorrências conforme a CPU. O NGINX de borda termina TLS; o gateway Node roteia as rotas e propaga o contexto da requisição.

| Serviço | Responsabilidade | Estado |
|---|---|---|
| `api-gateway` | Interface de demonstração, Swagger, diagnóstico DNS/latência e proxy com timeout | Sem dados de negócio |
| `auth-service` | Login, senha derivada com scrypt, JWT de 15 minutos e papéis | Contas locais definidas por configuração |
| `coleta-service` | Cronograma, próxima coleta, status do dia e posições/rotas simuladas | Catálogo fixo, idêntico entre réplicas |
| `ecopontos-service` | Filtro por material e distância Haversine | Catálogo fixo |
| `ocorrencias-service` | Registro, protocolo único, transições e outbox | Banco `ocorrencias`, usuário próprio |
| `notificacoes-service` | Consumo com confirmação, deduplicação, retry e DLQ | Banco `notificacoes`, usuário próprio |

## Telas por perfil

A página inicial apresenta um login com usuário e senha. As três contas de apresentação estão em `.local/ACESSOS.txt`; cada uma recebe sua própria área:

| Perfil | Funcionalidades |
|---|---|
| Cidadão | Programação da coleta, ecopontos, registro de ocorrência e acompanhamento por protocolo |
| Operador | Fila de até 50 ocorrências recentes, filtro por situação, início de análise, resolução e veículos em operação |
| Gestor | Indicadores de todas as ocorrências, solicitações recentes, veículos/rotas e disponibilidade dos serviços |

A interface usa cartões, datas em português e etapas visuais. As telas recebem atualizações automáticas: o chamado novo entra na fila do operador, os indicadores do gestor mudam e o cidadão acompanha o status em **Meus chamados**, sem recarregar a página. O botão **Sair da conta** permite alternar entre os perfis durante a apresentação. A sessão expira em 15 minutos. O JSON permanece apenas no contrato da API/Swagger; não é exibido nas telas dos usuários. As APIs de consulta e registro público foram mantidas, enquanto listagem administrativa e indicadores validam o papel no servidor.

## Contratos e regras

O contrato atual está em [docs/openapi.yaml](docs/openapi.yaml) e o contrato AMQP em [docs/evento-status.schema.json](docs/evento-status.schema.json). O Swagger é servido pelo próprio gateway, sem depender de CDN.

| Método | Rota | Acesso |
|---|---|---|
| POST | `/auth/login` | Usuário e senha locais |
| GET | `/bairros`, `/bairros/{id}`, `/bairros/{id}/coleta`, `/bairros/{id}/status` | Público via gateway |
| GET | `/ecopontos?material=oleo&lat=-12.25&lon=-38.96` | Público; lat e lon juntos |
| GET | `/veiculos`, `/veiculos/{id}/rota` | Público; GPS simulado |
| POST | `/ocorrencias` | Público; valida bairro via REST |
| GET | `/ocorrencias/{protocolo}` | Público; omite nome, contato e outbox |
| PATCH | `/ocorrencias/{protocolo}/status` | Bearer JWT; papel operador ou gestor |
| GET | `/diagnostico` | Nomes DNS, endereços descobertos e latências |
| GET | `/health`, `/metrics` | Interno por serviço; na borda descreve o gateway |

Ocorrências seguem `ABERTA → EM_ANALISE → RESOLVIDA`. A alteração usa comparação com o status anterior: duas requisições concorrentes não avançam a mesma etapa duas vezes. Protocolos usam incremento atômico no Mongo; podem existir lacunas na numeração se uma escrita falhar, mas não colisões.

Estado e evento são gravados atomicamente no mesmo documento. Se o RabbitMQ cair, cada evento permanece na outbox; um worker tenta reenviar a cada 2 segundos. A publicação usa mensagem persistente e confirmação do broker. A fila é declarada também pelo produtor, antes de publicar, mesmo se nenhum consumidor estiver ativo.

A entrega é **pelo menos uma vez**, com **consistência eventual** entre ocorrência e notificação. IDs de eventos permanecem iguais nos reenvios. O consumidor usa `_id` único persistido em seu próprio banco para deduplicar entre reinícios e réplicas. Os eventos são independentes e não têm garantia global de ordem. O estado atual da ocorrência é sempre consultado na API.

Falhas de notificação têm 3 retries, em **2, 8 e 32 segundos**; a quarta falha leva à DLQ. Um contato começando por `falha@` força esse caminho. O ledger persistido é o efeito da notificação simulada: isso não promete envio único de e-mail real via SMTP.

## Atualizações em tempo real

O fluxo das telas é: **Ocorrências → RabbitMQ → API Gateway → SSE → navegador**. Criar um chamado publica `ocorrencia.criada`; avançar o atendimento publica `ocorrencia.status.alterado`. A criação também grava seu evento na outbox junto com o documento. Os dois tipos de evento são versionados em `docs/`.

Cada réplica do gateway usa uma fila RabbitMQ exclusiva para receber os eventos e avisar seus navegadores conectados. A fila de Notificações continua separada e consome apenas mudanças de status. O canal `GET /eventos` exige Bearer JWT; o token não vai na URL. O cidadão recebe avisos da própria conta e do protocolo que consultou publicamente; operador e gestor acompanham os chamados da operação. O aviso contém apenas protocolo, status e tipo de evento, sem nome ou e-mail.

Os eventos avisam a interface para buscar o estado atual na API; não há polling periódico de chamados. Se a conexão cair, o navegador reconecta e sincroniza novamente; o mesmo acontece quando a rede volta ou a aba é retomada. Heartbeats mantêm a conexão ativa. Esse canal de interface não tem replay persistente: a fonte de verdade continua no Mongo e a sincronização recupera as mudanças perdidas.

`GET /ocorrencias/minhas` lista os chamados da conta do cidadão autenticado. Novos registros feitos pela interface recebem seu proprietário no servidor a partir do JWT, sem confiar em um nome enviado pelo formulário. O acompanhamento público por protocolo continua disponível no contrato.

Para demonstrar, abra duas sessões independentes (por exemplo, Chrome normal e janela anônima): entre como cidadão em uma e operador na outra. Registre um chamado e observe a fila aparecer; inicie a análise e veja o cidadão receber a nova situação automaticamente. O gestor pode acompanhar os indicadores em uma terceira sessão.

## Segurança e observabilidade

A borda usa TLS 1.2/1.3. Serviços internos exigem JWT de serviço com audiência separada e validade de 60 segundos. A alteração de status valida novamente o JWT do usuário no serviço de domínio. Usuário cidadão recebe 403 e token ausente/expirado recebe 401. O login tem limite de tentativas e o corpo JSON tem tamanho limitado. Entradas são validadas por tipo/tamanho; não são usadas como filtros Mongo diretamente. A interface renderiza conteúdo com `textContent`.

Mongo não publica porta no host. Cada banco tem sua própria credencial; o usuário de Ocorrências não lê o banco de Notificações. Serviços de negócio ficam na rede privada do Compose; portas de administração são publicadas somente em loopback. No Kubernetes as credenciais são Secrets gerados localmente. Não há mTLS: HTTP/AMQP internos usam rede de bancada com autenticação. Secret Kubernetes não é um cofre com criptografia em repouso configurada; produção exigiria gestão externa de segredos e políticas de rede aplicadas por um CNI adequado.

`X-Correlation-ID` é gerado ou validado no gateway, propagado por REST e AMQP e aparece nos logs JSON de todos os participantes. `X-Backend-Instance` permite ver qual réplica respondeu. O Grafana reúne métricas Prometheus (tráfego, latência p95, erros, memória e disponibilidade) e logs Loki. Alertas estão em `infra/observabilidade/alertas.yml`; são exibidos no Prometheus e no painel, sem envio externo de mensagens. Para localizar uma requisição no Grafana Explore/Loki:

```logql
{servico=~".+"} | json | correlation_id="COLE-O-ID-AQUI"
```

A telemetria é enviada com timeout e limite de pendências; se Loki cair, o fluxo de negócio continua e o JSON ainda sai no stdout. Esse envio é best effort e pode perder logs durante a indisponibilidade do agregador.

## Verificações

```powershell
npm ci
npm run lint
npm test
node scripts/smoke-test.js
node scripts/carga.js
```

A carga envia 100 leituras simultâneas, mostra a distribuição entre instâncias, cria 100 ocorrências simultâneas e consulta todos os protocolos para comprovar integridade. A integração também disputa a mesma transição com 20 chamadas e exige exatamente um sucesso.

Bancada completa de falhas, com restauração em `finally`:

```powershell
# No Compose:
node scripts/caos.js
# No Kubernetes, com os paineis/port-forwards ativos:
node scripts/caos.js --k8s
```

O teste interrompe uma réplica, consumidor, broker, banco e Coleta; comprova recuperação, outbox, deduplicação, correlação no Loki e DLQ. Leva alguns minutos e cria registros de teste. Rode sem carga HPA simultânea, para tornar os resultados fáceis de observar.

A CI está definida em `.github/workflows/ci.yml`: ESLint, testes unitários, validação YAML, build dos seis serviços, integração HTTPS e carga. Ela será executada pelo GitHub ao enviar os commits; a execução remota depende do repositório e das permissões do GitHub Actions.

## Estrutura e limites do protótipo

`services/` contém o código em execução; `services/shared/` contém apenas utilitários de contrato, segurança e telemetria, sem memória compartilhada entre processos. `infra/` contém Compose, Kubernetes, NGINX, inicialização do Mongo e observabilidade. `scripts/` contém inicialização e verificações. `docs/` contém contratos, barema e apresentação. `prototipo/` preserva a PoC antiga da Parte 1 e não é usado para subir o sistema atual.

Para manter a apresentação simples, não há AWS, Redis, PostGIS, cadastro de usuários nem integração com frota/e-mail reais. Catálogos fixos não precisam de cache de banco. Mongo e RabbitMQ têm volumes persistentes, mas cada um é uma instância única: persistência não é replicação. O cluster kind também tem um único nó físico/virtual; demonstra falhas de processos/pods, não tolerância à perda do computador. No Kubernetes os dados sobrevivem à recriação de pods, mas não à exclusão do cluster. Métricas e logs do Kubernetes usam armazenamento de demonstração efêmero; no Compose têm volumes.
