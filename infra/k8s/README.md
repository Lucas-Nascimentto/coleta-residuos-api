# Kubernetes local com kind

Este é o ambiente para provar HPA, Services/CoreDNS e recuperação automática de pods. Usa os mesmos seis serviços e contratos do Compose, com NGINX HTTPS na borda e Prometheus/Loki/Grafana integrados. Não exige AWS, domínio público nem edição do arquivo hosts.

## Pré-requisitos e execução

Docker Desktop aberto em modo Linux, PowerShell, `kind`, `kubectl` e aproximadamente 6 GB livres para o ambiente. Node 22.13+ executa os testes. No Windows, as ferramentas podem ser instaladas com `winget install Kubernetes.kind` e `winget install Kubernetes.kubectl`.

Na raiz, pare o Compose para liberar as portas 8088/8443:

```powershell
docker compose down
powershell -ExecutionPolicy Bypass -File infra/k8s/deploy.ps1
powershell -ExecutionPolicy Bypass -File scripts/paineis.ps1
node scripts/smoke-test.js
```

O deploy cria o cluster `coleta` (Kubernetes 1.34), gera as credenciais e TLS se necessário, constrói/carrega imagens, aplica PVCs, Secrets, serviços, painéis e metrics-server 0.8.0. Os manifests `20` a `25` usam imagens locais com `imagePullPolicy: Never`. Uma nova execução reinicia os deployments dos serviços para carregar o código atualizado.

Aplicação: https://localhost:8443. Grafana: http://localhost:3005. Prometheus: http://localhost:9090. RabbitMQ: http://localhost:15672. Senhas em `.local/ACESSOS.txt`. O script de painéis mantém port-forwards em processos ocultos; se um pod de painel for recriado, execute-o novamente depois que o processo anterior terminar.

## Escala e descoberta

```powershell
powershell -ExecutionPolicy Bypass -File scripts/hpa.ps1
kubectl --context kind-coleta -n coleta get pods,hpa,svc
```

Coleta e Ocorrências têm 2 a 6 réplicas; Ecopontos tem 2 a 4. O HPA usa 50% da CPU solicitada. Coleta estabiliza redução por 60 s. Notificações tem uma réplica e admite escala manual; não usamos KEDA. Não rode a bancada de caos junto com a carga HPA.

O gateway usa `http://coleta-service`, `http://ocorrencias-service` e outros nomes resolvidos pelo CoreDNS. O Service conserva seu ClusterIP e atualiza os endpoints das réplicas. NGINX encaminha para o gateway; o roteamento por path acontece no gateway Node. O arquivo `40-ingress.yaml` conserva o nome histórico, mas agora contém NGINX + Service NodePort, dispensando um controller Ingress externo.

```powershell
node scripts/caos.js --k8s
```

Essa bancada usa o port-forward do Grafana para auditar o Loki; as filas são consultadas diretamente dentro do pod RabbitMQ. O painel RabbitMQ pode precisar de `scripts/paineis.ps1` novamente após a substituição do pod. Consulte [o roteiro](../../docs/APRESENTACAO.md) para ver cada cenário e os comandos manuais.

## Persistência e credenciais

Mongo e RabbitMQ usam PVC de 1 GiB e estratégia `Recreate`; são singletons. Os dados sobrevivem à substituição do pod, mas são apagados ao excluir o cluster. As duas aplicações usam bancos e credenciais distintos no Mongo. Os Secrets são criados a partir de `.env`; o arquivo `01-segredos.yaml` é apenas um molde sem valores e não é aplicado pelo script. Não aplique esse molde manualmente sobre o Secret gerado.

A inicialização de usuários Mongo só ocorre no primeiro volume. Mantenha `.env` enquanto mantiver os PVCs. TLS é autoassinado para a bancada. O metrics-server usa `--kubelet-insecure-tls` porque o kind tem certificados internos de desenvolvimento; a aplicação continua com TLS validado pelos scripts.

O kind padrão não aplica NetworkPolicies com seu CNI kindnet. Não afirmamos isolamento por firewall Kubernetes nem mTLS. Os serviços de domínio são ClusterIP e exigem tokens internos; só a borda usa NodePort. Em produção seriam necessários um CNI que aplique políticas, cofre de segredos, TLS interno, réplicas de banco/broker e backups.

Observabilidade usa armazenamento efêmero neste cluster para reduzir manifests; métricas/logs podem ser perdidos ao recriar esses pods. Os dados de negócio e filas usam PVCs.

## Encerrar

```powershell
powershell -ExecutionPolicy Bypass -File infra/k8s/destroy.ps1
```

Exclui somente o cluster kind chamado `coleta`, com seus dados. Os volumes do Compose são independentes. Após encerrar, execute `scripts/iniciar.ps1` para voltar ao Compose.
