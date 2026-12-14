#!/usr/bin/env node
// Arma supabase/instalar.sql: todas las migraciones en orden, en una sola transacción, listo para
// pegar en el SQL Editor de Supabase. `node scripts/armar-instalar.mjs` lo escribe;
// `--revisar` solo compara (lo usa tests/unit/instalar.test.ts para que no quede desactualizado).
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(RAIZ, 'supabase', 'migrations');
const DESTINO = join(RAIZ, 'supabase', 'instalar.sql');
export const MARCA_CORREO = 'ESCRIBA-AQUI-EL-CORREO-DEL-DUENO@gmail.com';

export function armar() {
  const archivos = readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
  const partes = [];
  partes.push(`-- =====================================================================================
-- Facturador SRI · instalación de la base de datos en Supabase
-- ARCHIVO GENERADO por scripts/armar-instalar.mjs a partir de supabase/migrations/ (no lo edite a mano:
-- edite las migraciones y vuelva a correr \`node scripts/armar-instalar.mjs\`).
--
-- Cómo usarlo (ver docs/PUESTA-EN-MARCHA.md, paso 3):
--   1. En Supabase: SQL Editor → New query. Pegue TODO este archivo.
--   2. ⚠ Cambie el correo de la línea marcada abajo por el correo con el que el DUEÑO va a ingresar
--      a la app. Solo ese correo podrá quedar como propietario (aunque alguien más se registre).
--   3. Pulse Run. Debe terminar en "Success. No rows returned". Si sale un error, no se aplicó NADA
--      (todo va en una transacción): corrija lo que dice el error y vuelva a correrlo entero.
--   4. Correr este archivo una sola vez, en un proyecto NUEVO y vacío.
-- Migraciones incluidas: ${archivos.join(', ')}
-- =====================================================================================

begin;

-- ⚠⚠⚠ CAMBIE ESTE CORREO (entre las comillas) ⚠⚠⚠
select set_config('facturador.correo_propietario', '${MARCA_CORREO}', true);

do $$
begin
  if current_setting('facturador.correo_propietario') ilike 'escriba-aqui%'
     or current_setting('facturador.correo_propietario') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Escriba el correo del dueño en la línea marcada con ⚠ al inicio de este archivo y vuelva a pulsar Run.';
  end if;
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'productos') then
    raise exception 'Esta base ya tiene el sistema instalado (existe la tabla productos). instalar.sql es solo para un proyecto nuevo.';
  end if;
  if not exists (select 1 from information_schema.schemata where schema_name = 'auth') then
    raise exception 'No existe el esquema auth: este archivo es para un proyecto de Supabase.';
  end if;
end $$;
`);
  for (const f of archivos) {
    const sql = readFileSync(join(DIR, f), 'utf8').replace(/\s+$/, '');
    partes.push(`\n-- ===================================================================================== ${f}\n${sql}\n`);
  }
  partes.push(`
-- ===================================================================================== cierre
update public.config set propietario_email = lower(btrim(current_setting('facturador.correo_propietario'))) where id = 1;
-- Registro de lo instalado (mismo formato que la CLI de Supabase), por si después se usa \`supabase db push\`.
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key);
insert into supabase_migrations.schema_migrations (version) values
${archivos.map((f) => `  ('${f.slice(0, 4)}')`).join(',\n')}
on conflict (version) do nothing;
-- Que la API (PostgREST) vea las funciones y vistas nuevas de inmediato.
notify pgrst, 'reload schema';

commit;
`);
  return partes.join('');
}

const esPrincipal = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (esPrincipal) {
  const nuevo = armar();
  if (process.argv.includes('--revisar')) {
    const actual = existsSync(DESTINO) ? readFileSync(DESTINO, 'utf8') : '';
    if (actual !== nuevo) { console.error('supabase/instalar.sql está desactualizado: corra node scripts/armar-instalar.mjs'); process.exit(1); }
    console.log('supabase/instalar.sql al día');
  } else {
    writeFileSync(DESTINO, nuevo);
    console.log(`supabase/instalar.sql escrito (${(nuevo.length / 1024).toFixed(0)} KB)`);
  }
}
