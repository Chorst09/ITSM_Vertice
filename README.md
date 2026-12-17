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

## Página do produto e verificação visual

- **`/produto`** é a página pública do Vértice ITSM, feita com a skill **scroll-craft** (em `.claude/skills/scroll-craft`). O motor fica em `src/landing/scrollcraft/` e o brief em `scrollcraft/builds/vertice-produto/BRIEF.md`. As imagens são capturas reais do sistema com dados de demonstração.
- **Verificação visual:** com o servidor rodando, `npm run visual:check` abre `/produto` e o login no computador, no celular e com movimento reduzido, salva as capturas em `lab/visual/` e falha se houver erro no console, imagem quebrada ou rolagem lateral. Para incluir a sala 3D (tour, foco e a garantia de que a cena parada não desenha nada), defina `VISUAL_EMAIL` e `VISUAL_PASSWORD` de um usuário de teste. Numa máquina nova, rode antes `npx playwright install chromium`.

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

### Atualizar para uma nova versão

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
