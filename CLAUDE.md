# CLAUDE.md — Facturador SRI

Punto de venta, inventario, compras y facturación electrónica del SRI para pequeños negocios en
Ecuador. Next.js 14 + Supabase. Código abierto (AGPL-3.0), creado por mentoria.build.

## Léelo antes de tocar código
- `docs/ESPEC.md` — **el contrato**: roles, tablas, funciones (RPC), reglas del SRI. La sección 8
  precisa lo que la base realmente implementa. Si el código no coincide, se corrige la espec primero.
- `docs/UI.md` — kit de interfaz, capa de datos y guardia de roles. Úsalos; no crees otros.
- `docs/IMPORTACION.md` — reportes de Kohinor y reglas de limpieza.
- `src/lib/sri/README.md` — facturación electrónica: qué está verificado y qué no.
- `dev/README.md` — pila local sin Docker.
- `docs/PUESTA-EN-MARCHA.md` — despliegue real (Supabase + Vercel), checklist del SRI y límites conocidos.
- `docs/INSTALACION-FACIL.md` — botón Deploy de Vercel + asistente `/instalar` (`/api/instalar`,
  `src/lib/servidor/instalacion.ts`). Las variables de entorno se leen SOLO por `src/lib/entorno.ts` y
  `src/lib/servidor/entorno.ts` (nombres manuales e integración de Vercel).

## Reglas
- **La base manda.** Toda escritura de negocio pasa por una RPC de `src/lib/datos/rpc.ts`.
  La pantalla nunca calcula un total "oficial" ni escribe directo en tablas. Los mensajes de
  error de la base ya vienen en español: muéstralos tal cual (`toast.error(e)`).
- **El cajero nunca ve costos ni márgenes.** Ni en pantalla ni en datos que se bajen a su equipo.
  Todo lo de costos va dentro de `<SoloRol roles={['propietario','contadora']}>` y se lee de
  `useCosto` / tablas con RLS.
- **Nada se borra.** Se anula, se devuelve o se ajusta, con motivo.
- **Buscar no toca la red.** Productos y clientes salen de `@/lib/datos` (IndexedDB). Después de
  cualquier RPC que cambie stock, precios o clientes, llama `sincronizar()`.
- **Pocas consultas.** Sin Realtime, sin polling, sin consultas por tecla. Listas paginadas.
- Usuarios no técnicos, también personas mayores: letra grande, botones grandes, pocos pasos, palabras simples.
  Todo debe funcionar en un celular de 390 px y en una PC.
- Español de Ecuador en interfaz, identificadores y comentarios. Dinero con formato `$1,234.56`.
- Pantallas: componentes cliente (`'use client'`). Rutas de servidor solo en `src/app/api/`.
- Datos reales del negocio y de clientes: **nunca** en el repositorio (`datos-kohinor/` está ignorado).

## Comandos
```
bash dev/arriba.sh        # Postgres + PostgREST + auth simulado en 127.0.0.1:54321
npm run dev               # app (copia dev/claves.env a .env.local)
npm run typecheck
npm run test:unit         # librerías (precios, búsqueda, SRI, Kohinor)
npm run test:db           # reglas de la base
npm run test:instalar     # /api/instalar sobre una base vacía (base facturador_instalar + auth en :54341)
npm run build:sin-red     # build sin acceso a Google Fonts (solo en entornos sin internet)
npm run test:e2e          # TODOS los E2E en orden sobre el build de producción (ver abajo)
node scripts/armar-instalar.mjs   # regenera supabase/instalar.sql (una prueba unitaria lo exige al día)
```
`npm run test:e2e` (scripts/e2e.sh): exige un build previo; **reinicia la base local**, levanta
`next start` en :3100 con el SRI falso de las pruebas (127.0.0.1:3199, vía `SRI_URL_*`) y corre, en
orden y deteniéndose en el primer fallo: shell, api, ajustes (con la importación real de Kohinor si
existe `datos-kohinor/`), vender, cuentas, inventario, compras, precios, reportes, integracion.
Registro en `tests/e2e/capturas/e2e.log`. Con `E2E_SIN_REINICIO=1` usa la base y la app que ya
estén corriendo. Tarda ~4 min.
Migraciones nuevas: archivo `supabase/migrations/NNNN_*.sql` nuevo (no edite los ya numerados) y
`node scripts/armar-instalar.mjs`.
Usuarios locales: `propietario@facturador.test`, `cajero@facturador.test`, `contadora@facturador.test` · clave `facturador1234`.

## Estado (14/12/2026)
- Factura en el ambiente de Producción del SRI desde el 27/11/2026 en un negocio real de Quito.
- Pruebas: typecheck, unitarias, base y los 10 E2E sobre el build de producción.
- Revisión de seguridad independiente: lo pendiente está en `docs/PUESTA-EN-MARCHA.md` («Límites conocidos»).
