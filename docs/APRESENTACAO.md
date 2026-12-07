# Roteiro da apresentação

Objetivo: demonstrar em cerca de 10 minutos como serviços autônomos cooperam por rede, distribuem carga e sobrevivem a falhas. Todos os integrantes devem conseguir explicar pelo menos um fluxo e responder sobre as limitações.

## Preparar antes da aula

1. Com Docker Desktop aberto, execute o ambiente Kubernetes conforme o README. Ele permite demonstrar também o HPA. Para um ensaio rápido, use o Compose.
2. Rode `npm ci`, `npm run lint`, `npm test` e `node scripts/smoke-test.js`.
3. Abra https://localhost:8443 e aceite a exceção do certificado de bancada. Abra `/docs`, Grafana e RabbitMQ em outras abas. No Kubernetes rode `scripts/paineis.ps1` antes.
4. Consulte as senhas em `.local/ACESSOS.txt`. Comece com `cidadao`; depois use **Sair da conta** para alternar para `operador` e `gestor`. Não exponha esse arquivo em prints públicos.
5. Faça um ensaio de `node scripts/caos.js --k8s` (ou sem a opção no Compose). Não execute carga e caos ao mesmo tempo.

Se usar Kubernetes, mantenha um segundo terminal:

```powershell
kubectl --context kind-coleta -n coleta get pods -w
```

## 1. Apresentar problema e arquitetura

Diga: “Um cidadão consulta a coleta e registra uma ocorrência. Coleta valida os bairros; Ocorrências guarda o protocolo; Notificações processa mudanças de status por fila. Cada serviço é um processo separado e só conversa pela rede.”

Mostre o diagrama no README e os pods/containers. A PoC monolítica de `prototipo/` pertence à Parte 1; a demonstração usa `services/`.

## 2. Mostrar as jornadas e a comunicação

Entre como **cidadao**. Consulte um bairro, filtre ecopontos e abra uma ocorrência. Guarde o protocolo e use a aba **Acompanhar protocolo** para mostrar as etapas do atendimento. As respostas aparecem em cartões com datas e nomes legíveis.

Saia e entre como **operador**. Na **Fila de atendimento**, encontre o protocolo criado, clique em **Iniciar análise**, filtre por **Em análise** e clique em **Marcar como resolvida**. A aba de veículos mostra GPS simulado.

Saia e entre como **gestor**. Mostre os indicadores, as ocorrências recentes e as abas de veículos e saúde da operação. O gestor recebe uma visão consolidada; a tela de atendimento pertence ao operador. Mostre o log de `notificacao_simulada_registrada` no Grafana. A resposta da API não espera o envio da notificação.

No Swagger, mostre o contrato do POST/PATCH, o Bearer JWT e os erros 400/401/403/409/503. Cidadão pode registrar e consultar; apenas operador/gestor altera status.

## Comunicação entre telas sem atualizar a página

Abra duas sessões independentes, como uma janela normal e uma anônima. Na primeira, entre como cidadão; na segunda, como operador e mantenha a fila em **Todas as situações**.

1. O cidadão registra um chamado. Ele aparece automaticamente na fila do operador.
2. O cidadão abre **Acompanhar protocolo → Meus chamados**. Seu registro aparece sem precisar digitar o protocolo.
3. O operador clica em **Iniciar análise**. O cidadão recebe a atualização de status e vê as etapas avançarem.
4. O operador marca como resolvido. A alteração aparece automaticamente para o cidadão e nos indicadores do gestor.

Explique que as páginas estão em sessões independentes. O evento passa por RabbitMQ e pelo gateway, que envia o aviso por SSE. A interface busca o estado atualizado por REST. Não há compartilhamento de memória entre os navegadores nem polling periódico de chamados. Se uma sessão ficar sem rede, ela sincroniza ao reconectar.

## 3. Provar nomes, localização e latência

Na área do gestor, abra **Saúde da operação** e clique em **Verificar agora**. Os cartões mostram disponibilidade e tempo de resposta. Para detalhar os nomes internos durante a arguição técnica, abra `/diagnostico` ou use os comandos abaixo, sem configurar IPs de pods no código. No Kubernetes:

```powershell
kubectl --context kind-coleta -n coleta get services
kubectl --context kind-coleta -n coleta get endpointslices
kubectl --context kind-coleta -n coleta exec deploy/api-gateway -- node -e "require('dns').lookup('coleta-service',{all:true},(e,r)=>console.log(e||r))"
```

O DNS aponta ao Service estável; os endpoints mudam quando pods nascem/morrem. O cliente continua usando a mesma URL e o gateway seleciona o destino pelo caminho.

Para demonstrar nome de borda e SNI sem editar o Windows:

```powershell
curl.exe --cacert .local/cert.pem --resolve api.coletafeira.local:8443:127.0.0.1 https://api.coletafeira.local:8443/bairros
curl.exe --cacert .local/cert.pem --resolve docs.coletafeira.local:8443:127.0.0.1 https://docs.coletafeira.local:8443/docs/
```

Esses nomes são aliases locais aceitos pelo certificado/servidor; não são domínios públicos registrados. DNS dinâmico real está na comunicação interna Docker/CoreDNS. Não há roteamento global por geolocalização.

## 4. Provar concorrência e distribuição

```powershell
node scripts/carga.js
```

Mostre a distribuição por instância: as 100 consultas devem atingir pelo menos duas réplicas. O script cria 100 registros simultâneos, exige 100 protocolos diferentes e consulta os 100 registros. O contador Mongo é atômico; o pool limita conexões a 10 por réplica de Ocorrências e 5 por consumidor.

O smoke test também envia 20 alterações concorrentes para a mesma etapa: apenas uma recebe 200; as outras recebem 409.

## 5. Demonstrar HPA

Somente no Kubernetes:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/hpa.ps1
```

Mostre o número de réplicas subir automaticamente de 2. O Job gera chamadas HTTP reais durante 120 segundos; não há endpoint artificial que queime CPU. O HPA compara CPU com os requests e ajusta as réplicas. Após o fim, as réplicas diminuem conforme a janela de estabilização.

O HPA depende do metrics-server. Se as métricas estiverem em `<unknown>`, verifique:

```powershell
kubectl --context kind-coleta top pods -n coleta
kubectl --context kind-coleta -n kube-system get pods -l k8s-app=metrics-server
```

## 6. Provas de caos e auditoria

A bancada automatizada mostra os sete cenários com mensagens `OK` e restaura serviços mesmo em falha de teste:

```powershell
# Escolha o comando correspondente ao ambiente em execução:
node scripts/caos.js --k8s
# ou: node scripts/caos.js
```

1. Mata uma réplica de Coleta e continua consultando pela outra. No Kubernetes, observe o novo pod nascer.
2. Desliga Notificações; a mudança de status responde e o evento espera na fila. Ao voltar, o consumidor registra a entrega.
3. Desliga RabbitMQ e faz duas transições. Mostra dois eventos na outbox; ao religar, entrega os dois com os mesmos IDs. Uma repetição deliberada é deduplicada.
4. Reinicia Mongo e comprova que o registro segue no volume.
5. Desliga Coleta por completo. O POST recebe 503 finito, o circuito abre, e consultar ocorrência continua funcionando. Depois recupera sem reiniciar Ocorrências.
6. Envia um bairro inexistente com ID conhecido. Localiza o mesmo ID no gateway, Ocorrências e Coleta pelo Loki/Grafana.
7. Usa contato `falha@teste.com`, acompanha os retries em 2, 8 e 32 s e confirma a DLQ, sem derrubar a ocorrência.

Para mostrar os logs de uma prova, copie o Correlation ID impresso pelo script. No Grafana: **Explore → Loki** e use:

```logql
{servico=~".+"} | json | correlation_id="COLE-O-ID"
```

Para o fluxo assíncrono, procure o ID da requisição PATCH: ele aparece no serviço de Ocorrências e no consumidor Notificações. O consumidor não passa pelo gateway para processar eventos.

Se o professor quiser executar a queda manualmente:

```powershell
# Kubernetes: exclua um dos pods exibidos; o Deployment cria outro.
kubectl --context kind-coleta -n coleta get pods -l app=coleta-service
kubectl --context kind-coleta -n coleta delete pod NOME-DO-POD
# A URL de consulta continua igual.
```

No Compose, `docker stop` é uma parada administrativa e requer `docker compose start coleta-service` depois. Reinício por política de containers e reposição de pod por Deployment são mecanismos distintos.

## Perguntas para praticar

| Pergunta | Resposta curta |
|---|---|
| Por que é distribuído se roda no mesmo PC? | São processos independentes em redes virtuais; toda colaboração ocorre por HTTP/AMQP. Um computador só limita a tolerância a falhas físicas. |
| Onde a comunicação é síncrona? | Ocorrências espera a resposta REST de Coleta para validar o bairro; há timeout de 2 s. |
| Por que usar fila? | A notificação pode acontecer depois; parar o consumidor não impede registrar/atualizar ocorrências. |
| Qual a diferença entre timeout, retry e circuito? | Timeout limita uma chamada; retry tenta de novo depois; circuito evita insistir num serviço falhando. Cada réplica mantém seu próprio circuito. |
| Como evita protocolo duplicado? | Incremento atômico no Mongo e índice único. Uma falha pode deixar um número sem uso, o que não é duplicação. |
| Como evita duas mudanças iguais? | A escrita exige o status anterior; apenas uma requisição ganha e as demais recebem conflito. |
| O que é outbox? | A alteração e seu evento são gravados juntos; o envio à fila é tentado depois sem perder o que foi confirmado no banco. |
| E se publicar duas vezes? | O evento mantém o ID; o ledger do consumidor tem chave única. Entrega de rede continua sendo pelo menos uma vez. |
| A consistência é forte ou eventual? | A atualização de um documento no Mongo é atômica; a notificação em outro serviço é eventual. Não há transação distribuída entre Mongo e RabbitMQ. |
| JWT do usuário e de serviço são iguais? | Têm audiências, segredos e prazos diferentes: 15 min para usuário, 60 s para serviço. O domínio valida o papel do usuário. |
| Tem HTTPS entre todos os nós? | TLS na borda; internamente há autenticação por token em HTTP/AMQP na rede de bancada. mTLS seria uma evolução. |
| Persistência é alta disponibilidade? | Não. Os volumes sobrevivem a reinícios de pods, mas Mongo/RabbitMQ são instâncias únicas e o kind usa um nó. |
| O GPS e os e-mails são reais? | Não. As posições são simuladas e a notificação é um registro persistido, explicitamente marcado como simulado. |
| Por que não tem Redis e PostGIS? | Os catálogos são pequenos e fixos; adicioná-los não ajuda a provar os requisitos desta apresentação. |
| O Loki pode derrubar o negócio? | Não. O envio de logs tem limite e timeout; o stdout permanece disponível. Pode haver perda de logs durante a falha do agregador. |

Divida a apresentação por fluxos (consulta, ocorrência, fila e infraestrutura), mas ensaie também perguntas cruzadas: o barema prevê ajuste individual se alguém não compreender a arquitetura.
