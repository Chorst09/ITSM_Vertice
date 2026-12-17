#!/usr/bin/env bash
# Preparação única da VPS (Ubuntu/Debian), rodando como root:
#   instala Docker + Compose e Caddy (HTTPS automático), cria /opt/vertice
#   com o .env de produção e publica o domínio.
# Uso na VPS:
#   curl -fsSL https://raw.githubusercontent.com/Chorst09/ITSM_Vertice/main/deploy/setup-vps.sh | bash
set -euo pipefail

DOMAIN="${DOMAIN:-vertice.chorstconsult.com.br}"
APP_DIR="${APP_DIR:-/opt/vertice}"
APP_PORT="${APP_PORT:-3000}"

[ "$(id -u)" = 0 ] || { echo "Rode como root." >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

apt-get update -y
apt-get install -y ca-certificates curl gnupg rsync openssl iproute2 debian-keyring debian-archive-keyring apt-transport-https

# Docker + plugin Compose
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# Porta local do app: se a padrão já estiver ocupada (outro sistema na VPS), usa a próxima livre.
if [ ! -f "$APP_DIR/.env" ]; then
  while ss -ltn "( sport = :${APP_PORT} )" | grep -q LISTEN; do APP_PORT=$((APP_PORT + 1)); done
else
  APP_PORT=$(grep -E '^APP_PORT=' "$APP_DIR/.env" | cut -d= -f2 || echo "$APP_PORT")
fi

if systemctl is-active --quiet nginx; then
  # Já existe Nginx atendendo 80/443 (outros sites): cria só um site novo para este domínio.
  echo "Nginx detectado: publicando ${DOMAIN} por ele (os outros sites não são alterados)."
  systemctl disable --now caddy 2>/dev/null || true
  cat > /etc/nginx/sites-available/vertice <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};
    client_max_body_size 50m;

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
    }
}
NGINX
  ln -sf /etc/nginx/sites-available/vertice /etc/nginx/sites-enabled/vertice
  nginx -t
  systemctl reload nginx
  apt-get install -y certbot python3-certbot-nginx
  # Certificado Let's Encrypt (aceita os termos do Let's Encrypt). Defina CERTBOT_EMAIL para receber avisos.
  if [ -n "${CERTBOT_EMAIL:-}" ]; then cb_mail=(-m "$CERTBOT_EMAIL"); else cb_mail=(--register-unsafely-without-email); fi
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect "${cb_mail[@]}" \
    || echo "AVISO: certbot falhou. Confira o DNS de ${DOMAIN} e rode de novo: certbot --nginx -d ${DOMAIN}"
elif ss -ltnp '( sport = :80 or sport = :443 )' | grep -q LISTEN && ! systemctl is-active --quiet caddy; then
  echo "ERRO: as portas 80/443 já estão em uso por outro programa (não Nginx nem Caddy):" >&2
  ss -ltnp '( sport = :80 or sport = :443 )' >&2
  echo "Publique ${DOMAIN} por ele apontando para 127.0.0.1:${APP_PORT}." >&2
else
  # Caddy (emite e renova o certificado HTTPS sozinho)
  if ! command -v caddy >/dev/null 2>&1; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y
    apt-get install -y caddy
  fi
  # Acrescenta o site sem apagar os que já existirem no Caddyfile.
  if ! grep -q "^${DOMAIN} " /etc/caddy/Caddyfile 2>/dev/null; then
    [ -f /etc/caddy/Caddyfile ] && grep -q ':80' /etc/caddy/Caddyfile && grep -c '{' /etc/caddy/Caddyfile | grep -qx 1 \
      && : > /etc/caddy/Caddyfile   # remove só o arquivo de exemplo do pacote
    cat >> /etc/caddy/Caddyfile <<CADDY

${DOMAIN} {
    encode gzip zstd
    reverse_proxy 127.0.0.1:${APP_PORT}
}
CADDY
  fi
  systemctl enable caddy
  systemctl reload caddy || systemctl restart caddy
fi

# Firewall (se o ufw estiver ativo)
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q active; then
  ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp
fi

# Pasta do app e .env de produção (criado uma vez; o deploy nunca o sobrescreve)
mkdir -p "$APP_DIR"
if [ ! -f "$APP_DIR/.env" ]; then
  cat > "$APP_DIR/.env" <<ENV
POSTGRES_DB=vertice
POSTGRES_USER=vertice
POSTGRES_PASSWORD=$(openssl rand -hex 24)
APP_PORT=${APP_PORT}
APP_URL=https://${DOMAIN}
VERTICE_MASTER_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=')
VERTICE_WEBHOOK_SECRET=$(openssl rand -hex 32)
GEMINI_API_KEY=
ENV
  chmod 600 "$APP_DIR/.env"
  echo
  echo "Criado $APP_DIR/.env. Senha inicial do usuário Master:"
  grep '^VERTICE_MASTER_PASSWORD=' "$APP_DIR/.env" | cut -d= -f2
  echo "Guarde-a e complete as integrações no .env quando for usá-las."
fi

echo
echo "VPS pronta. Confira se o DNS de ${DOMAIN} aponta para este servidor:"
echo "  $(curl -fsS https://api.ipify.org 2>/dev/null || hostname -I)"
echo "O primeiro deploy acontece pelo GitHub Actions."
