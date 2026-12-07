# Infraestrutura local

Use o [README principal](../README.md) para iniciar o ambiente. `docker-compose/` é a opção rápida com rede privada, duas réplicas e NGINX com DNS dinâmico. `k8s/` acrescenta HPA e reposição automática de pods. `nginx/` contém TLS/balanceamento; `mongo/` inicializa usuários de bancos separados; `observabilidade/` provisiona Prometheus, Loki e Grafana.

Credenciais e certificados são gerados localmente e ignorados pelo Git. Não há infraestrutura AWS implantada nem custo de nuvem. `terraform/` preserva apenas o diretório reservado da proposta inicial e não participa da entrega.
