#!/usr/bin/env bash
# Detiene la pila local (puerta, PostgREST y Postgres). Los datos quedan en dev/.datos.
set -uo pipefail
DEV="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATOS="$DEV/.datos"
rm -f "$DEV/LISTO"
for s in gateway postgrest; do
  if [[ -f "$DATOS/$s.pid" ]]; then
    pid="$(cat "$DATOS/$s.pid")"
    kill "$pid" 2>/dev/null && echo "[abajo] $s detenido"
    for _ in $(seq 1 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    rm -f "$DATOS/$s.pid"
  fi
done
if [[ -s "$DATOS/pg/PG_VERSION" ]]; then
  runuser -u postgres -- /usr/lib/postgresql/16/bin/pg_ctl -D "$DATOS/pg" -m fast -w stop >/dev/null 2>&1 \
    && echo "[abajo] Postgres detenido"
fi
exit 0
