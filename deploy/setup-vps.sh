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
apt-get install -y ca-certificates curl gnupg rsync openssl debian-keyring debian-archive-keyring apt-transport-https

# Docker + plugin Compose
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# Caddy (emite e renova o certificado HTTPS sozinho)
if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

cat > /etc/caddy/Caddyfile <<CADDY
${DOMAIN} {
    encode gzip zstd
    reverse_proxy 127.0.0.1:${APP_PORT}
}
CADDY
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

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
