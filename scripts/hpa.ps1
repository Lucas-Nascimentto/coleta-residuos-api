$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
function K {
    & kubectl --context kind-coleta -n coleta @args
    if ($LASTEXITCODE -ne 0) { throw 'Comando kubectl falhou.' }
}
K delete job carga --ignore-not-found=true
K apply -f (Join-Path $raiz 'infra\k8s\carga.yaml')
Write-Host 'Carga HTTP por 120s. Acompanhe as replicas (Ctrl+C interrompe so este observador).' -ForegroundColor Cyan
$fim = (Get-Date).AddSeconds(180)
$escalou = $false
while ((Get-Date) -lt $fim) {
    K get hpa coleta-service
    $replicas = & kubectl --context kind-coleta -n coleta get deployment coleta-service -o 'jsonpath={.spec.replicas}'
    if ([int]$replicas -gt 2) { $escalou = $true; break }
    Start-Sleep -Seconds 10
}
if (-not $escalou) { throw 'Nao escalou no intervalo. Confira kubectl top pods, metrics-server e os logs do job carga.' }
Write-Host "OK: Coleta escalou automaticamente para $replicas replicas." -ForegroundColor Green
K get pods -l app=coleta-service
Write-Host 'A carga termina sozinha. As replicas diminuem depois da janela de estabilizacao.'
