#!/usr/bin/env bash
# Builds the website and its servers and puts them on the VPS. The keys and settings there are left alone, see README.md.
# Touches nothing outside /opt/unseeno and the containers whose names start with unseeno.
set -euo pipefail

SITE_HOST=${SITE_HOST:-unseeno.com}
FOLDER=/opt/unseeno
RELEASE=$(date -u +%Y%m%d-%H%M%S)

cd "$(dirname "$0")"
[ -f .env ] && . ./.env
: "${DEPLOY_TO:?Set DEPLOY_TO and DEPLOY_KEY in deploy/.env, see .env.example}" "${DEPLOY_KEY:?}"
remote() { ssh -i "$DEPLOY_KEY" -o IdentitiesOnly=yes -o BatchMode=yes "$DEPLOY_TO" "$@"; }

(cd ../frontend && npm run build)
../frontend/node_modules/.bin/rolldown --config rolldown.config.mjs

remote "mkdir -p $FOLDER/www/$RELEASE $FOLDER/servers"
tar -cz -C ../frontend/dist . | remote "tar -xz --no-same-owner -C $FOLDER/www/$RELEASE && chmod -R u=rwX,go=rX $FOLDER/www/$RELEASE"
# The container holds on to the file nginx.conf itself, so it is written over and never replaced by a new one.
tar -c compose.yaml nginx.conf | remote "tar -x --overwrite --no-same-owner -C $FOLDER && chmod 644 $FOLDER/compose.yaml $FOLDER/nginx.conf"
tar -cz -C build market.mjs api.mjs engine.mjs | remote "tar -xz --no-same-owner -C $FOLDER/servers && chmod 644 $FOLDER/servers/*.mjs"

# The link is swapped in one step, so visitors get either the old website or the new one. The last three releases stay.
remote "set -e
  cd $FOLDER
  echo SITE_HOST=$SITE_HOST > .env
  docker compose config --quiet
  ln -sfn $RELEASE www/next && mv -T www/next www/current
  docker compose up -d --wait
  docker compose restart market api engine
  # A server that stops right after its start would otherwise go unnoticed.
  timeout 60 sh -c 'until docker compose logs --since 1m engine | grep -q \"Engine running\"; do sleep 2; done' || { docker compose logs --tail 20 engine; exit 1; }
  docker compose exec -T web nginx -s reload
  cd www && ls -d 20* | sort | head -n -3 | xargs -r rm -r"

echo "https://$SITE_HOST/"
