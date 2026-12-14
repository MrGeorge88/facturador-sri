# Pila local (sin Docker)

Imita a Supabase lo justo para desarrollar y probar: Postgres 16 + PostgREST 12 + un
GoTrue simulado, detrás de una sola URL. **Solo desarrollo**: confianza total en
127.0.0.1, secreto JWT fijo en el repo.

| Servicio | Dirección | Notas |
|---|---|---|
| Puerta (lo que usa la app) | `http://127.0.0.1:54321` | `/rest/v1/*` → PostgREST, `/auth/v1/*` → auth simulado, CORS abierto |
| Postgres | `127.0.0.1:54322`, base `postgres`, usuario `postgres` (sin clave) | datos en `dev/.datos/pg` |
| PostgREST | `http://127.0.0.1:54323` | binario en `dev/.bin/` (se descarga solo) |

## Comandos

```bash
bash dev/arriba.sh        # levanta todo (idempotente). Aplica migraciones nuevas, siembra si la base está vacía
bash dev/abajo.sh         # detiene todo (los datos quedan)
bash dev/reiniciar-bd.sh  # BORRA la base, reaplica simulación + migraciones + semilla
npm run test:db           # pruebas de la base (requiere la pila arriba)
```

Al terminar bien, `arriba.sh` escribe `dev/LISTO` (URLs) tras probar con supabase-js:
login, `mi_perfil`, lectura de tablas y refresh de sesión.

Claves en `dev/claves.env` (se generan una vez): `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SRI_FIRMA_SECRETO`.
Para Next.js: `cp dev/claves.env .env.local`.

## Usuarios de prueba (clave `facturador1234`)

| Correo | Rol |
|---|---|
| propietario@facturador.test | propietario |
| cajero@facturador.test | cajero |
| contadora@facturador.test | contadora |

Semilla (`dev/sembrar.mjs`, por las mismas RPC que producción; como `instalar.sql`, fija antes
`config.propietario_email` = propietario@facturador.test, el único que puede reclamar el sistema): configuración del negocio
de ejemplo, 40 artículos con costos (dos por `CM`, uno en oferta, varios con stock 0, uno con
IVA 0, uno con costo estimado), 15 clientes, 3 proveedores. `descuento_max_cajero = 5`.

## Archivos

- `supabase_simulado.sql`: roles `anon`/`authenticated`/`service_role`/`authenticator`,
  esquema `auth` (`users`, `uid()`, `role()`, `jwt()`), `pgcrypto` en `extensions` y los
  privilegios por defecto de Supabase. Se aplica ANTES de `supabase/migrations/*.sql`.
  Las migraciones no crean nada de esto (en Supabase ya existe).
- `auth-simulado.mjs` (base: `BD_GATEWAY`, por defecto `postgres`): puerta + endpoints de GoTrue que usa supabase-js v2
  (`token?grant_type=password|refresh_token`, `user`, `logout`, `admin/users` CRUD con
  `ban_duration`). Los admin exigen JWT con `role: service_role`.
- Registro de migraciones aplicadas: `supabase_migrations.schema_migrations`.
- Logs: `dev/.datos/{postgres,postgrest,gateway}.log`.

## Diferencias con Supabase real

- Sin Kong, Realtime, Storage, correo ni confirmaciones: los usuarios se crean confirmados.
- Las sesiones de refresh viven en `auth.refresh_tokens` (tabla propia del simulador).
- `postgres` es superusuario aquí; en Supabase no lo es (pero es dueño de las tablas, que es
  lo que importa para las funciones `security definer`).
