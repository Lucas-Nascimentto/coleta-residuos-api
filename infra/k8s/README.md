# Kubernetes local (kind) + RabbitMQ

Executa a plataforma completa na sua máquina, **sem custo e sem conta em nuvem**.

## O que sobe

| Recurso | Papel |
|---|---|
| `coleta-service` (2+ pods, HPA) | cronograma, próxima coleta, status do dia |
| `ecopontos-service` (2+ pods, HPA) | busca por material e proximidade |
| `ocorrencias-service` (2+ pods, HPA) | ocorrências + publica eventos (MongoDB) |
| `notificacoes-service` | consome eventos, retry com backoff, DLQ |
| `rabbitmq` | broker de mensagens (painel web na porta 15672) |
| `mongo` | banco do Ocorrências Service |
| `ingress-nginx` | entrada única `api.coletafeira.local` + rate limiting |
| `metrics-server` | métricas de CPU para o auto scaling |

## Pré-requisitos (Windows)

1. **Docker Desktop** instalado e **aberto** (use o backend WSL 2). Reserve uns 4 GB de RAM.
2. No PowerShell:
   ```powershell
   winget install Kubernetes.kind
   winget install Kubernetes.kubectl
   ```
   Feche e abra o PowerShell depois de instalar.
3. Node.js 18+ (só para o script de teste `scripts/smoke-test.js`).

## Subir tudo

Na raiz do repositório:

```powershell
powershell -ExecutionPolicy Bypass -File .\infra\k8s\deploy.ps1
```

Leva alguns minutos na primeira vez (baixa imagens). Depois, **uma única vez**, abra o Bloco de Notas
como **Administrador** e adicione ao arquivo `C:\Windows\System32\drivers\etc\hosts`:

```
127.0.0.1 api.coletafeira.local
```

Teste:

```powershell
curl.exe http://api.coletafeira.local:8080/bairros
$env:BASE_URL = "http://api.coletafeira.local:8080"; node scripts\smoke-test.js
```

Para derrubar tudo: `powershell -ExecutionPolicy Bypass -File .\infra\k8s\destroy.ps1`

> **Mais simples para desenvolver:** `cd infra\docker-compose; docker compose up --build` sobe os mesmos
> serviços sem Kubernetes (portas 3001 a 3004; painel do RabbitMQ em http://localhost:15672, usuário `coleta`, senha `coleta-dev`).

## Roteiro de demonstração (apresentação)

Deixe um segundo terminal com `kubectl -n coleta get pods -w`.

**1. DNS interno (CoreDNS).** Os serviços se encontram pelo nome, sem IP:
```powershell
kubectl -n coleta run dns-test --rm -it --restart=Never --image=busybox:1.36 -- nslookup coleta-service
```
O Ocorrências chama o Coleta por `http://coleta-service` (variável `COLETA_SERVICE_URL`).

**2. Auto-recuperação.** Apague um pod e veja o Kubernetes recriá-lo enquanto a API segue respondendo:
```powershell
kubectl -n coleta get pods -l app=coleta-service
kubectl -n coleta delete pod <nome-de-um-pod>
```
Os readiness probes tiram pods não-prontos da rotação; os liveness probes reiniciam os travados.

**3. Auto scaling (HPA).** Gere carga dentro do cluster e acompanhe com `kubectl -n coleta get hpa -w`:
```powershell
kubectl -n coleta run carga --rm -it --restart=Never --image=busybox:1.36 -- /bin/sh -c "for i in 1 2 3 4 5 6; do (while true; do wget -q -O- http://coleta-service/bairros/BR001/coleta > /dev/null; done) & done; wait"
```
Em 1 a 2 minutos a coluna `TARGETS` sobe e as réplicas do `coleta-service` aumentam (até 6). Ctrl+C encerra a carga e as réplicas voltam a 2 depois de ~1 min.
Se não escalar na sua máquina, aumente o número de laços (`1 2 3 ...`) ou rode dois terminais de carga.

**4. Mensageria resiliente.** Derrube o consumidor, mude o status e veja a mensagem esperar na fila:
```powershell
kubectl -n coleta scale deployment notificacoes-service --replicas=0
$api = "http://api.coletafeira.local:8080"
$o = Invoke-RestMethod -Method Post -Uri "$api/ocorrencias" -ContentType "application/json" -Body '{"id_bairro":"BR001","tipo":"acumulo_irregular","descricao":"teste","contato":"maria@exemplo.com"}'
Invoke-RestMethod -Method Patch -Uri "$api/ocorrencias/$($o.protocolo)/status" -ContentType "application/json" -Headers @{"x-api-key"="chave-dev-operador"} -Body '{"status":"EM_ANALISE"}'
kubectl -n coleta port-forward svc/rabbitmq 15672:15672      # painel: http://localhost:15672 (coleta / coleta-dev)
```
A API respondeu na hora (não esperou o e-mail) e a fila `notificacoes` mostra 1 mensagem. Religue e veja a entrega:
```powershell
kubectl -n coleta scale deployment notificacoes-service --replicas=1
kubectl -n coleta logs deploy/notificacoes-service
```

**5. Retry e Dead Letter Queue.** Use `"contato":"falha@teste.com"` (falha sempre, de propósito): o log mostra
3 retries (2 s, 8 s, 30 s) e a mensagem termina na fila `notificacoes.dlq` do painel.

**6. Circuit breaker.** Derrube o Coleta e tente abrir ocorrências:
```powershell
kubectl -n coleta scale deployment coleta-service --replicas=0
# repita o POST /ocorrencias 4x: as 3 primeiras falham (503) e o circuito abre; a 4a falha instantaneamente
curl.exe http://api.coletafeira.local:8080/ocorrencias/OC-2026-0001      # consulta continua funcionando
kubectl -n coleta scale deployment coleta-service --replicas=2
```
Dez segundos depois do Coleta voltar, o circuito fecha sozinho.

## Equivalência com a AWS (para a apresentação)

| Aqui (grátis, local) | Na AWS (arquitetura do README raiz) |
|---|---|
| kind | EKS |
| RabbitMQ (exchange + filas + DLQ) | SNS + SQS + DLQ (trocar só `ocorrencias-service/src/mensageria.js` e o consumidor) |
| Ingress NGINX + `limit-rps` | CloudFront + AWS WAF + ALB |
| CoreDNS + `api.coletafeira.local` | Route 53 (`api.coletafeira.com.br`) |
| Secret do Kubernetes | AWS Secrets Manager |
| `kubectl logs` / `get hpa` | CloudWatch (logs, métricas, alarmes) |
| MongoDB em pod | DocumentDB / MongoDB Atlas |

## Limitações conhecidas (desta etapa)

- **Sem persistência:** RabbitMQ e MongoDB usam armazenamento efêmero. Se o *pod* deles for recriado, os dados somem.
- **Segredos de desenvolvimento** estão no Git (`01-segredos.yaml`). Em produção, nunca.
- **Sem TLS** no Ingress local (a seção 5 do README raiz prevê HTTPS na versão final).
- **Alteração de status** protegida por chave de API provisória. O JWT com papéis depende do Auth Service (Etapa 4).
- **Notificações** só escala manualmente; o ideal seria escalar pelo tamanho da fila (KEDA).
- **Sem Prometheus/Grafana** ainda.
