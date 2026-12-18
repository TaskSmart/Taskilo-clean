#!/usr/bin/env bash
# Print the non-secret staging overlay. Keep the existing database and mail secrets in .env.
set -euo pipefail
if [[ $# != 1 || ! "$1" =~ ^staging[.][a-z0-9.-]+[.][a-z]{2,}$ ]]; then
  echo "Usage: prepare-hostinger-env.sh staging.example.com" >&2
  exit 2
fi
cat <<EOF
RAKAZO_HOST=$1
TASKILO_HOST=$1
WEB_ORIGIN=https://$1
BETTER_AUTH_URL=https://$1
LOCAL_AGENT_ENABLED=true
RAKAZO_COMPOSE_FILE=infra/compose/docker-compose.prod.yml:infra/compose/docker-compose.hostinger.yml:infra/compose/docker-compose.admin.yml
RAKAZO_UPDATE_SERVICES=www
# SMTP_URL=  (preserve the configured transport)
# EMAIL_FROM=  (preserve the verified sender)
EOF
