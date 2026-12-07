# Ambiente completo local. Portas 8088/8443; nao precisa editar hosts.
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$k8s = Join-Path $raiz 'infra\k8s'
$servicos = @('coleta-service','ecopontos-service','ocorrencias-service','notificacoes-service','auth-service','api-gateway')
Set-Location $raiz
function Executar {
    & $args[0] $args[1..($args.Length - 1)]
    if ($LASTEXITCODE -ne 0) { throw "Comando falhou: $($args -join ' ')" }
}
foreach ($cmd in 'docker','kind','kubectl') {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "Instale $cmd antes de continuar (infra/k8s/README.md)." }
}
Executar docker info --format '{{.ServerVersion}}'
& (Join-Path $raiz 'scripts\iniciar.ps1') -SemSubir
Write-Host '1/6 Cluster kind' -ForegroundColor Cyan
if ((kind get clusters) -notcontains 'coleta') {
    Executar kind create cluster --name coleta --image kindest/node:v1.34.0 --config (Join-Path $k8s 'kind-config.yaml')
} else {
    $nodes = @(docker ps -a --filter 'label=io.x-k8s.kind.cluster=coleta' --format '{{.Names}}')
    foreach ($node in $nodes) { Executar docker start $node }
}
# Cada comando usa contexto explicito: nao modifica o contexto preferido do usuario.
$env:KUBECONFIG = if ($env:KUBECONFIG) { $env:KUBECONFIG } else { Join-Path $env:USERPROFILE '.kube\config' }
Write-Host '2/6 Imagens' -ForegroundColor Cyan
foreach ($s in $servicos) {
    Executar docker build -f services/Dockerfile --build-arg "SERVICE=$s" -t "coleta/${s}:dev" $raiz
    Executar kind load docker-image "coleta/${s}:dev" --name coleta
}
Write-Host '3/6 Segredos locais e configuracao' -ForegroundColor Cyan
Executar kubectl --context kind-coleta apply -f (Join-Path $k8s '00-namespace.yaml')
$vars = @{}
Get-Content -LiteralPath (Join-Path $raiz '.env') | ForEach-Object {
    if ($_ -match '^([A-Z_]+)=(.+)$') { $vars[$matches[1]] = $matches[2] }
}
$linhas = Get-Content -LiteralPath (Join-Path $raiz '.env')
$linhas += "RABBITMQ_URL=amqp://coleta:$($vars['RABBITMQ_PASSWORD'])@rabbitmq:5672"
$linhas += "MONGO_URL=mongodb://ocorrencias:$($vars['MONGO_OCORRENCIAS_PASSWORD'])@mongo:27017/ocorrencias"
$linhas += "MONGO_NOTIFICACOES_URL=mongodb://notificacoes:$($vars['MONGO_NOTIFICACOES_PASSWORD'])@mongo:27017/notificacoes"
$segredo = Join-Path $raiz '.local\k8s.env'
[IO.File]::WriteAllLines($segredo, $linhas, [Text.UTF8Encoding]::new($false))
# Os YAMLs com dados sensiveis ficam exclusivamente em .local (ignorado pelo Git).
$destino = Join-Path $raiz '.local\k8s-secret.yaml'
$yaml = & kubectl --context kind-coleta -n coleta create secret generic coleta-segredos "--from-env-file=$segredo" --dry-run=client -o yaml
if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar Secret.' }
[IO.File]::WriteAllLines($destino, $yaml, [Text.UTF8Encoding]::new($false))
Executar kubectl --context kind-coleta apply -f $destino
$yaml = & kubectl --context kind-coleta -n coleta create secret tls coleta-tls "--cert=$(Join-Path $raiz '.local\cert.pem')" "--key=$(Join-Path $raiz '.local\key.pem')" --dry-run=client -o yaml
if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar TLS.' }
$destino = Join-Path $raiz '.local\k8s-tls.yaml'
[IO.File]::WriteAllLines($destino, $yaml, [Text.UTF8Encoding]::new($false))
Executar kubectl --context kind-coleta apply -f $destino
$yaml = & kubectl --context kind-coleta -n coleta create configmap mongo-init "--from-file=init.js=$(Join-Path $raiz 'infra\mongo\init.js')" --dry-run=client -o yaml
if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar ConfigMap.' }
$destino = Join-Path $raiz '.local\mongo-init.yaml'
[IO.File]::WriteAllLines($destino, $yaml, [Text.UTF8Encoding]::new($false))
Executar kubectl --context kind-coleta apply -f $destino
Write-Host '4/6 Banco e mensageria persistentes' -ForegroundColor Cyan
foreach ($f in '10-rabbitmq.yaml','11-mongo.yaml') { Executar kubectl --context kind-coleta apply -f (Join-Path $k8s $f) }
foreach ($s in 'mongo','rabbitmq') { Executar kubectl --context kind-coleta -n coleta rollout status "deployment/$s" --timeout=240s }
Write-Host '5/6 Servicos, HTTPS e telemetria' -ForegroundColor Cyan
Get-ChildItem -LiteralPath $k8s -Filter '*.yaml' | Where-Object { $_.Name -match '^(2[0-9]|40|50)-' } | ForEach-Object {
    Executar kubectl --context kind-coleta apply -f $_.FullName
}
foreach ($s in $servicos) {
    Executar kubectl --context kind-coleta -n coleta rollout restart "deployment/$s"
    Executar kubectl --context kind-coleta -n coleta rollout status "deployment/$s" --timeout=240s
}
Write-Host '6/6 Metricas e autoescalonamento' -ForegroundColor Cyan
Executar kubectl --context kind-coleta apply -f 'https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.8.0/components.yaml'
Executar kubectl --context kind-coleta -n kube-system patch deployment metrics-server --type=json --patch-file (Join-Path $k8s 'metrics-server-patch.json')
Executar kubectl --context kind-coleta -n kube-system rollout status deployment/metrics-server --timeout=240s
Executar kubectl --context kind-coleta apply -f (Join-Path $k8s '30-hpa.yaml')
Executar kubectl --context kind-coleta -n coleta rollout status deployment/edge --timeout=120s
Write-Host 'PRONTO: https://localhost:8443 | Senhas: .local\ACESSOS.txt' -ForegroundColor Green
Write-Host 'Grafana: kubectl --context kind-coleta -n coleta port-forward svc/grafana 3005:3000'
Write-Host 'Testes: node scripts/smoke-test.js | node scripts/carga.js'
