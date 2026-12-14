#!/usr/bin/env bash
# Levanta la pila local sin Docker: Postgres 16 (:54322) + PostgREST (:54323) +
# puerta/auth simulado (:54321). Idempotente: se puede correr las veces que sea.
set -euo pipefail

DEV="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(dirname "$DEV")"
PGBIN=/usr/lib/postgresql/16/bin
DATOS="$DEV/.datos"
PGDATA="$DATOS/pg"
BIN="$DEV/.bin"
PG_PUERTO=54322
PGRST_PUERTO=54323
GW_PUERTO=54321
PGRST_VERSION=v12.2.3
PSQL=("$PGBIN/psql" -X -q -h 127.0.0.1 -p "$PG_PUERTO" -U postgres -d postgres -v ON_ERROR_STOP=1)

export PGOPTIONS="-c client_min_messages=warning"
mkdir -p "$DATOS" "$BIN"
exec 9>"$DATOS/arriba.lock"
flock 9

como_pg() { runuser -u postgres -- "$@"; }
log() { echo "[arriba] $*"; }

# ---------------------------------------------------------------- PostgREST
if [[ ! -x "$BIN/postgrest" ]]; then
  log "descargando PostgREST $PGRST_VERSION"
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/pgrst.tar.xz" \
    "https://github.com/PostgREST/postgrest/releases/download/$PGRST_VERSION/postgrest-$PGRST_VERSION-linux-static-x64.tar.xz"
  tar -xJf "$tmp/pgrst.tar.xz" -C "$tmp"
  install -m 0755 "$tmp/postgrest" "$BIN/postgrest"
  rm -rf "$tmp"
fi

# ---------------------------------------------------------------- Postgres
if [[ ! -s "$PGDATA/PG_VERSION" ]]; then
  log "inicializando clúster en $PGDATA"
  mkdir -p "$PGDATA"
  chown postgres:postgres "$PGDATA"
  chmod 700 "$PGDATA"
  como_pg "$PGBIN/initdb" -D "$PGDATA" -U postgres -A trust -E UTF8 --locale=C >/dev/null
fi
touch "$DATOS/postgres.log"
chown postgres:postgres "$DATOS/postgres.log"

if ! "$PGBIN/pg_isready" -q -h 127.0.0.1 -p "$PG_PUERTO"; then
  log "arrancando Postgres en 127.0.0.1:$PG_PUERTO"
  como_pg "$PGBIN/pg_ctl" -D "$PGDATA" -l "$DATOS/postgres.log" -w -t 60 \
    -o "-p $PG_PUERTO -h 127.0.0.1 -k '' -c timezone=UTC -c log_timezone=UTC -c max_connections=100" start >/dev/null 9>&-
fi

# ---------------------------------------------------------------- esquema
"${PSQL[@]}" -f "$DEV/supabase_simulado.sql" >/dev/null
aplicadas=0
for f in $(ls "$RAIZ"/supabase/migrations/*.sql 2>/dev/null | sort); do
  v="$(basename "$f")"
  ya="$("${PSQL[@]}" -tA -c "select 1 from supabase_migrations.schema_migrations where version = '$v'")"
  if [[ -z "$ya" ]]; then
    log "migración $v"
    "${PSQL[@]}" -1 -f "$f" >/dev/null
    "${PSQL[@]}" -c "insert into supabase_migrations.schema_migrations (version) values ('$v')" >/dev/null
    aplicadas=$((aplicadas + 1))
  fi
done

# ---------------------------------------------------------------- claves
node "$DEV/generar-claves.mjs"

# ---------------------------------------------------------------- PostgREST
cat > "$DATOS/postgrest.conf" <<EOF
db-uri = "postgres://authenticator:autenticador-dev@127.0.0.1:$PG_PUERTO/postgres"
db-schemas = "public"
db-anon-role = "anon"
db-pool = 10
server-host = "127.0.0.1"
server-port = $PGRST_PUERTO
jwt-secret = "@$DEV/secreto-jwt.txt"
jwt-aud = "authenticated"
db-max-rows = 1000
log-level = "error"
EOF

esta_vivo() { [[ -f "$1" ]] && kill -0 "$(cat "$1")" 2>/dev/null; }

if ! esta_vivo "$DATOS/postgrest.pid"; then
  log "arrancando PostgREST en 127.0.0.1:$PGRST_PUERTO"
  setsid nohup "$BIN/postgrest" "$DATOS/postgrest.conf" >>"$DATOS/postgrest.log" 2>&1 < /dev/null 9>&- &
  echo $! > "$DATOS/postgrest.pid"
elif [[ $aplicadas -gt 0 ]]; then
  "${PSQL[@]}" -c "notify pgrst, 'reload schema'" >/dev/null
fi

if ! esta_vivo "$DATOS/gateway.pid"; then
  log "arrancando puerta + auth simulado en 127.0.0.1:$GW_PUERTO"
  setsid nohup node "$DEV/auth-simulado.mjs" >>"$DATOS/gateway.log" 2>&1 < /dev/null 9>&- &
  echo $! > "$DATOS/gateway.pid"
fi

esperar() {
  local url="$1" n=0
  until curl --noproxy "*" -fsS -o /dev/null "$url" 2>/dev/null; do
    n=$((n + 1)); [[ $n -gt 100 ]] && { echo "no responde: $url" >&2; exit 1; }
    sleep 0.2
  done
}
esperar "http://127.0.0.1:$PGRST_PUERTO/"
esperar "http://127.0.0.1:$GW_PUERTO/salud"
# Si se recargó el esquema, dar un momento a PostgREST
"${PSQL[@]}" -c "notify pgrst, 'reload schema'" >/dev/null
sleep 0.5

# ---------------------------------------------------------------- semilla
vacia="$("${PSQL[@]}" -tA -c "select count(*) = 0 from public.perfiles")"
if [[ "$vacia" == "t" ]]; then
  log "sembrando datos de prueba"
  (cd "$RAIZ" && node "$DEV/sembrar.mjs")
fi

# ---------------------------------------------------------------- verificación
(cd "$RAIZ" && node "$DEV/verificar.mjs")
log "listo: http://127.0.0.1:$GW_PUERTO (ver dev/claves.env)"
