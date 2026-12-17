#!/usr/bin/env bash
# Executado na VPS pelo GitHub Actions a cada deploy.
set -euo pipefail
cd "${APP_DIR:-/opt/vertice}"

if [ ! -f .env ]; then
  echo "::error::Falta $PWD/.env na VPS. Rode antes: bash deploy/setup-vps.sh" >&2
  exit 1
fi

echo "${GIT_SHA:-desconhecido}" > REVISION
docker compose up -d --build --remove-orphans

# Espera o app ficar saudável (healthcheck do Dockerfile).
port=$(grep -E '^APP_PORT=' .env | cut -d= -f2 || true)
port=${port:-3000}
for i in $(seq 1 30); do
  if curl -fsS -o /dev/null "http://127.0.0.1:${port}/api/auth/session"; then
    echo "App respondendo em 127.0.0.1:${port} (versão ${GIT_SHA:-?})"
    docker image prune -f >/dev/null || true
    exit 0
  fi
  sleep 4
done

echo "O app não respondeu a tempo. Últimos logs:" >&2
docker compose logs --tail=80 app >&2
exit 1
