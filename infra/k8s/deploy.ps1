# Sobe TUDO no Kubernetes local (kind): cluster, imagens, ingress, metrics-server, broker, banco e servicos.
# Uso (PowerShell, a partir da raiz do repositorio):
#   powershell -ExecutionPolicy Bypass -File .\infra\k8s\deploy.ps1
# Pre-requisitos: Docker Desktop (aberto), kind e kubectl no PATH. Veja infra\k8s\README.md.
# (Arquivo apenas em ASCII de proposito: o PowerShell 5.1 corrompe acentos em UTF-8 sem BOM.)

$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$k8s  = Join-Path $raiz 'infra\k8s'
$cluster = 'coleta'
$servicos = @('coleta-service', 'ecopontos-service', 'ocorrencias-service', 'notificacoes-service')

function Executar {
    & $args[0] $args[1..($args.Length - 1)]
    if ($LASTEXITCODE -ne 0) { throw "Comando falhou: $($args -join ' ')" }
}

foreach ($cmd in 'docker', 'kind', 'kubectl') {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "'$cmd' nao encontrado no PATH. Instale-o (veja infra\k8s\README.md)."
    }
}
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'O Docker Desktop nao esta rodando. Abra-o e tente de novo.' }

Write-Host '==> 1/6 Cluster kind' -ForegroundColor Cyan
if ((kind get clusters) -contains $cluster) {
    Write-Host "Cluster '$cluster' ja existe, reutilizando."
} else {
    Executar kind create cluster --name $cluster --config (Join-Path $k8s 'kind-config.yaml')
}
Executar kubectl config use-context "kind-$cluster"

Write-Host '==> 2/6 Build das imagens e carga no cluster' -ForegroundColor Cyan
foreach ($s in $servicos) {
    Executar docker build -t "coleta/${s}:dev" (Join-Path $raiz "services\$s")
    Executar kind load docker-image "coleta/${s}:dev" --name $cluster
}

Write-Host '==> 3/6 Ingress NGINX' -ForegroundColor Cyan
Executar kubectl apply -f 'https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml'
Executar kubectl wait --namespace ingress-nginx --for=condition=ready pod --selector=app.kubernetes.io/component=controller --timeout=240s

Write-Host '==> 4/6 metrics-server (necessario para o auto scaling)' -ForegroundColor Cyan
Executar kubectl apply -f 'https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml'
Executar kubectl patch deployment metrics-server -n kube-system --type=json --patch-file (Join-Path $k8s 'metrics-server-patch.json')

Write-Host '==> 5/6 Namespace, segredos, RabbitMQ e MongoDB' -ForegroundColor Cyan
foreach ($f in '00-namespace.yaml', '01-segredos.yaml', '10-rabbitmq.yaml', '11-mongo.yaml') {
    Executar kubectl apply -f (Join-Path $k8s $f)
}
Executar kubectl -n coleta rollout status deployment/rabbitmq --timeout=240s
Executar kubectl -n coleta rollout status deployment/mongo --timeout=240s

Write-Host '==> 6/6 Servicos, auto scaling e ingress' -ForegroundColor Cyan
foreach ($f in '20-coleta-service.yaml', '21-ecopontos-service.yaml', '22-ocorrencias-service.yaml', '23-notificacoes-service.yaml', '30-hpa.yaml', '40-ingress.yaml') {
    Executar kubectl apply -f (Join-Path $k8s $f)
}
foreach ($s in $servicos) { Executar kubectl -n coleta rollout status "deployment/$s" --timeout=240s }

Write-Host ''
Write-Host 'PRONTO. Falta um passo manual (uma unica vez), como Administrador:' -ForegroundColor Green
Write-Host '  Adicione esta linha ao arquivo C:\Windows\System32\drivers\etc\hosts :'
Write-Host '      127.0.0.1 api.coletafeira.local'
Write-Host ''
Write-Host 'Depois teste:  curl.exe http://api.coletafeira.local:8080/bairros'
Write-Host 'E o fluxo todo: $env:BASE_URL="http://api.coletafeira.local:8080"; node scripts\smoke-test.js'
