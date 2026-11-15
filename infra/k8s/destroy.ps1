# Remove o cluster local inteiro (libera CPU/RAM). Uso: powershell -ExecutionPolicy Bypass -File .\infra\k8s\destroy.ps1
kind delete cluster --name coleta
