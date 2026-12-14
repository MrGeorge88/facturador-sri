#!/usr/bin/env bash
# Borra y recrea la base "postgres", reaplica simulación + migraciones + semilla.
# ¡Se pierden todos los datos locales!
set -euo pipefail
DEV="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATOS="$DEV/.datos"
PSQL=(/usr/lib/postgresql/16/bin/psql -X -q -h 127.0.0.1 -p 54322 -U postgres -v ON_ERROR_STOP=1)

rm -f "$DEV/LISTO"
# PostgREST y la puerta tienen conexiones abiertas: se detienen y arriba.sh los levanta.
for s in gateway postgrest; do
  if [[ -f "$DATOS/$s.pid" ]]; then
    pid="$(cat "$DATOS/$s.pid")"
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    rm -f "$DATOS/$s.pid"
  fi
done

if /usr/lib/postgresql/16/bin/pg_isready -q -h 127.0.0.1 -p 54322; then
  echo "[reiniciar-bd] borrando base postgres"
  "${PSQL[@]}" -d template1 -c "drop database if exists postgres with (force)"
  "${PSQL[@]}" -d template1 -c "create database postgres"
fi
exec bash "$DEV/arriba.sh"
