# Vértice ITSM

Plataforma de Gestão de Serviços de TI (ITSM) multiempresa: chamados com SLA e Kanban, portal do cliente, catálogo de serviços, CMDB, monitoramento, mudanças (CAB), governança, base de conhecimento e alertas omnichannel.

## Desenvolvimento local

Pré-requisito: Node.js 22.

```bash
npm install
cp .env.example .env      # ajuste o que precisar
npm run dev               # http://localhost:3000
```

Sem `DATABASE_URL`, o servidor guarda os dados em arquivos na pasta `data/` (ignorada pelo Git). Para usar PostgreSQL localmente, defina `DATABASE_URL=postgres://usuario:senha@localhost:5432/vertice`.

Comandos úteis:

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor com recarga do front-end |
| `npm test` | Testes automatizados |
| `TEST_DATABASE_URL=postgres://... npm test` | Inclui os testes contra um PostgreSQL real (o banco de teste é apagado) |
| `npm run lint` | Checagem de tipos |
| `npm run build` | Compila o front-end para `dist/` |

## API pública (integrações)

Outros sistemas (ERP, CRM, monitoramento, portais) se integram pela API REST em `/api/v1`.

1. Em **Administração > Integrações & API**, clique em **Nova chave**, dê um nome, escolha as permissões e, se quiser, limite a chave a uma empresa. A chave aparece uma única vez; o servidor guarda só o hash.
2. Envie a chave em `Authorization: Bearer <chave>` (ou `X-API-Key`).
3. A referência completa fica em `/api/v1/docs`, e a especificação OpenAPI em `/api/v1/openapi.json` (importável no Postman, Insomnia ou Swagger).

```bash
curl -X POST https://vertice.chorstconsult.com.br/api/v1/tickets \
  -H "Authorization: Bearer $VERTICE_API_KEY" -H 'Content-Type: application/json' \
  -d '{"title":"ERP fora do ar","impact":"high","urgency":"high","requesterEmail":"usuario@cliente.com.br","externalRef":"ERP-991"}'
```

Rotas: chamados (listar, consultar, abrir, atualizar status/prioridade/responsável, comentar), ativos, empresas e usuários. Limite de 120 requisições por minuto por chave. Chaves limitadas a uma empresa só veem essa empresa e as filiais, sem notas internas.

## Banco de dados

Com `DATABASE_URL` definido, os dados ficam no PostgreSQL:

- cada coleção (chamados, usuários, clientes, ativos...) tem sua tabela `ws_<coleção>`, com uma linha por registro em JSONB;
- senhas (hash scrypt) ficam em `auth_credentials`;
- a trilha de auditoria fica em `audit_trail`, somente com inserções;
- anexos de chamados continuam em disco (`data/attachments`), num volume próprio no Docker.

O servidor grava apenas os registros que mudaram, em transação e numa fila única, e só confirma a gravação depois do `COMMIT`. Se o banco ficar fora do ar, as gravações são refeitas automaticamente quando ele volta.

**Primeira execução:** com o banco vazio, o servidor importa automaticamente `data/workspace.json`, `data/auth-credentials.json` e `data/audit-trail.ndjson`, se existirem. Sem esses arquivos, ele cria os dados de exemplo.

## Publicação em uma VPS (Docker Compose)

Requisitos na VPS: Docker com o plugin Compose e um domínio apontando para o IP da VPS.

1. Clone o repositório e crie o `.env`:

   ```bash
   git clone https://github.com/Chorst09/ITSM_Vertice.git && cd ITSM_Vertice
   cp .env.example .env
   ```

   Preencha pelo menos `POSTGRES_PASSWORD` (uma senha longa só com letras e números, por exemplo `openssl rand -hex 24`, porque ela entra na URL de conexão) e `VERTICE_MASTER_PASSWORD` (senha inicial do usuário Master). Preencha as demais integrações quando for usá-las.

2. (Opcional) Para levar os dados que você já tem, copie os arquivos antigos para `data-import/` e descomente as três linhas de importação em `docker-compose.yml`. Depois da primeira subida, comente-as de novo.

3. Suba o sistema:

   ```bash
   docker compose up -d --build
   docker compose logs -f app     # deve mostrar "[storage] PostgreSQL conectado."
   ```

   O app fica disponível só para a própria VPS em `127.0.0.1:3000`.

4. Publique com HTTPS. O login usa cookies seguros, então o acesso precisa ser por HTTPS. Com o [Caddy](https://caddyserver.com/), que emite o certificado sozinho, o `/etc/caddy/Caddyfile` fica:

   ```
   itsm.seudominio.com.br {
       reverse_proxy 127.0.0.1:3000
   }
   ```

   Com Nginx, use `proxy_pass http://127.0.0.1:3000;`, mantenha o cabeçalho `Host` original e habilite WebSocket (`Upgrade` e `Connection`).

### Deploy automático (GitHub Actions)

O workflow `.github/workflows/deploy.yml` roda checagem de tipos, testes e build em todo push e PR. Em push na `main` (ou ao rodar manualmente em **Actions > CI e deploy > Run workflow**), ele envia o código para a VPS por SSH e sobe com Docker Compose. O site fica em https://vertice.chorstconsult.com.br.

Configuração única:

1. **DNS:** crie um registro `A` de `vertice.chorstconsult.com.br` para `209.50.241.25`.
2. **VPS:** como root, rode `bash deploy/setup-vps.sh` (ou `curl -fsSL https://raw.githubusercontent.com/Chorst09/ITSM_Vertice/main/deploy/setup-vps.sh | bash`). Ele instala Docker e Caddy (HTTPS automático), cria `/opt/vertice/.env` com senhas geradas e mostra a senha inicial do usuário Master.
3. **Chave de deploy:** na sua máquina, `ssh-keygen -t ed25519 -f vertice_deploy -N ""` e adicione `vertice_deploy.pub` em `/root/.ssh/authorized_keys` da VPS.
4. **GitHub** (Settings > Secrets and variables > Actions):
   - Secrets: `VPS_HOST` = `209.50.241.25`, `VPS_USER` = `root`, `VPS_SSH_KEY` = conteúdo de `vertice_deploy` (chave privada). Opcionais: `VPS_PORT`, `VPS_KNOWN_HOSTS` (saída de `ssh-keyscan 209.50.241.25`).
   - Variable: `DEPLOY_ENABLED` = `true`. Sem ela o deploy fica desligado e só o CI roda.

O deploy nunca sobrescreve o `.env` nem os dados da VPS; o banco e os anexos ficam em volumes do Docker.

### Atualizar manualmente

```bash
git pull
docker compose up -d --build
```

### Backup e restauração

```bash
# backup
docker compose exec -T db pg_dump -U vertice vertice | gzip > backup-$(date +%F).sql.gz
# restauração (em um banco vazio)
gunzip -c backup-AAAA-MM-DD.sql.gz | docker compose exec -T db psql -U vertice vertice
```

Agende o backup diário com `cron` e guarde as cópias fora da VPS. Os anexos ficam no volume `attachments`.
