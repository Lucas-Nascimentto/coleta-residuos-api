# Mantem port-forwards em processos ocultos, para abrir os mesmos paineis do Compose.
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
New-Item -ItemType Directory -Force -Path (Join-Path $raiz '.local') | Out-Null
foreach ($item in @(@('grafana',3005,3000),@('prometheus',9090,9090),@('rabbitmq',15672,15672))) {
    $nome = $item[0]; $porta = $item[1]; $destino = $item[2]
    if (Get-NetTCPConnection -State Listen -LocalPort $porta -ErrorAction SilentlyContinue) {
        # Uma chamada detecta forwards cujo pod foi substituido, mas cujo socket ainda esta aberto.
        try { Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$porta/" -TimeoutSec 2 | Out-Null }
        catch { Start-Sleep -Milliseconds 500 }
        if (Get-NetTCPConnection -State Listen -LocalPort $porta -ErrorAction SilentlyContinue) {
            Write-Host "Porta $porta ja esta em uso; port-forward de $nome nao foi duplicado."
            continue
        }
    }
    $processo = Start-Process -FilePath (Get-Command kubectl).Source -WindowStyle Hidden -PassThru -ArgumentList @('--context','kind-coleta','-n','coleta','port-forward',"svc/$nome","${porta}:$destino",'--address','127.0.0.1') -RedirectStandardOutput (Join-Path $raiz ".local\forward-$nome.log") -RedirectStandardError (Join-Path $raiz ".local\forward-$nome.err.log")
    Write-Host "$nome : http://localhost:$porta (PID $($processo.Id))"
}
