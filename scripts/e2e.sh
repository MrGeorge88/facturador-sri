#!/usr/bin/env bash
# Corre TODOS los E2E en orden contra la app ya compilada (npm run build:sin-red o build), sobre la
# base local recién reiniciada. Se detiene en el primero que falle.
#   npm run test:e2e              # reinicia la base, levanta `next start` en :3100 y corre todo
#   E2E_SIN_REINICIO=1 npm run test:e2e   # usa la base y la app que ya estén corriendo en :3100
set -euo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"
BASE="${E2E_BASE:-http://127.0.0.1:3100}"
SRI_PUERTO="${SRI_FALSO_PUERTO:-3199}"
ORDEN=(shell api ajustes vender cuentas inventario compras precios reportes integracion)
LOG="$RAIZ/tests/e2e/capturas/e2e.log"
mkdir -p "$RAIZ/tests/e2e/capturas"
: > "$LOG"

pid_app=""
# La app corre en su propio grupo de procesos (setsid): al terminar se baja el grupo entero
# (npx → next-server), también si una prueba falla.
terminar() { [[ -n "$pid_app" ]] && kill -- "-$pid_app" 2>/dev/null || true; }
trap terminar EXIT

if [[ -z "${E2E_SIN_REINICIO:-}" ]]; then
  [[ -f .next/BUILD_ID ]] || { echo "Falta compilar: npm run build:sin-red" >&2; exit 1; }
  if curl --noproxy '*' -fs -o /dev/null "$BASE/api/salud"; then
    echo "Ya hay una app respondiendo en $BASE; deténgala (o use E2E_SIN_REINICIO=1)." >&2; exit 1
  fi
  bash dev/reiniciar-bd.sh >/dev/null
  set -a; source dev/claves.env; set +a
  # Producción: `_urls_prueba` se ignora; el SRI falso de las pruebas se indica por entorno.
  SRI_URL_RECEPCION="http://127.0.0.1:$SRI_PUERTO/recepcion" SRI_URL_AUTORIZACION="http://127.0.0.1:$SRI_PUERTO/autorizacion" \
    setsid npx next start -p 3100 >"$RAIZ/tests/e2e/capturas/next-start.log" 2>&1 &
  pid_app=$!
  for _ in $(seq 1 100); do curl --noproxy '*' -fs -o /dev/null "$BASE/api/salud" && break; sleep 0.3; done
fi

for s in "${ORDEN[@]}"; do
  t0=$(date +%s)
  echo "=== $s" | tee -a "$LOG"
  if ! node "tests/e2e/$s.mjs" "$BASE" >>"$LOG" 2>&1; then
    echo "FALLÓ $s ($(( $(date +%s) - t0 )) s). Detalle: tests/e2e/capturas/e2e.log" | tee -a "$LOG"
    tail -30 "$LOG"
    exit 1
  fi
  echo "ok $s ($(( $(date +%s) - t0 )) s)" | tee -a "$LOG"
done
echo "Todos los E2E pasaron." | tee -a "$LOG"
