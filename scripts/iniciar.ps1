param([switch]$SemSubir)
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $raiz
function Executar {
    & $args[0] $args[1..($args.Length - 1)]
    if ($LASTEXITCODE -ne 0) { throw "Comando falhou: $($args -join ' ')" }
}
function Aleatorio {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}
New-Item -ItemType Directory -Force -Path '.local' | Out-Null
if (-not (Test-Path -LiteralPath '.env')) {
    $nomes = @('JWT_SECRET', 'SERVICE_TOKEN_SECRET', 'CIDADAO_PASSWORD', 'OPERADOR_PASSWORD', 'GESTOR_PASSWORD', 'RABBITMQ_PASSWORD', 'MONGO_ROOT_PASSWORD', 'MONGO_OCORRENCIAS_PASSWORD', 'MONGO_NOTIFICACOES_PASSWORD', 'GRAFANA_PASSWORD')
    $linhas = @('# Gerado localmente. Nao versionar nem compartilhar.')
    foreach ($nome in $nomes) { $linhas += "$nome=$(Aleatorio)" }
    [IO.File]::WriteAllLines((Join-Path $raiz '.env'), $linhas, [Text.UTF8Encoding]::new($false))
}
$vars = @{}
Get-Content -LiteralPath '.env' | ForEach-Object {
    if ($_ -match '^([A-Z_]+)=(.+)$') { $vars[$matches[1]] = $matches[2] }
}
$acessos = @('ACESSOS LOCAIS - nao compartilhar', 'Aplicacao: https://localhost:8443', 'Swagger: https://localhost:8443/docs', '', 'Contas da aplicacao:')
foreach ($papel in 'cidadao', 'operador', 'gestor') { $acessos += "$papel : $($vars[$papel.ToUpperInvariant() + '_PASSWORD'])" }
$acessos += @('', "Grafana http://localhost:3005 - admin : $($vars['GRAFANA_PASSWORD'])", "RabbitMQ http://localhost:15672 - coleta : $($vars['RABBITMQ_PASSWORD'])")
[IO.File]::WriteAllLines((Join-Path $raiz '.local\ACESSOS.txt'), $acessos, [Text.UTF8Encoding]::new($false))
if (-not (Test-Path -LiteralPath '.local\cert.pem')) {
    Executar docker run --rm -v "${raiz}/.local:/certs" alpine/openssl:3.5.4 req -x509 -nodes -newkey rsa:2048 -days 365 -keyout /certs/key.pem -out /certs/cert.pem -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,DNS:api.coletafeira.local,DNS:docs.coletafeira.local,IP:127.0.0.1'
}
if (-not $SemSubir) {
    Executar docker compose up -d --build --wait --wait-timeout 240
    Executar docker compose exec -T balanceador nginx -s reload
    Executar docker compose exec -T edge nginx -s reload
    Write-Host 'PRONTO: https://localhost:8443 (certificado local autoassinado)' -ForegroundColor Green
    Write-Host 'Senhas: .local\ACESSOS.txt | Grafana: http://localhost:3005'
}
