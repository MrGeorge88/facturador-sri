// Ayuda para pruebas de la base.
// Usa una base APARTE (facturador_pruebas) en el mismo Postgres local (127.0.0.1:54322), para no
// tocar los datos de desarrollo. Se recrea sola cuando cambian las migraciones.
// Cada prueba corre en una transacción que se revierte al final.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.FACTURADOR_BD_PRUEBAS || 'facturador_pruebas';
const CONEXION = { host: '127.0.0.1', port: Number(process.env.PUERTO_PG || 54322), user: 'postgres' };

export const USUARIOS = {
  propietario: '00000000-0000-4000-8000-000000000001',
  cajero: '00000000-0000-4000-8000-000000000002',
  contadora: '00000000-0000-4000-8000-000000000003',
  inactivo: '00000000-0000-4000-8000-000000000004',
  sinperfil: '00000000-0000-4000-8000-000000000005',
};

function archivosEsquema() {
  const dir = path.join(RAIZ, 'supabase/migrations');
  return [path.join(RAIZ, 'dev/supabase_simulado.sql'),
    ...fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => path.join(dir, f))];
}

let preparada = null;
export function prepararBase() {
  if (!preparada) preparada = (async () => {
    const archivos = archivosEsquema();
    const hash = crypto.createHash('sha256');
    for (const f of archivos) hash.update(fs.readFileSync(f));
    const huella = hash.digest('hex');

    const admin = new pg.Client({ ...CONEXION, database: 'postgres' });
    await admin.connect();
    try {
      await admin.query('select pg_advisory_lock(424242)');
      const existe = (await admin.query('select 1 from pg_database where datname = $1', [BASE])).rows[0];
      let igual = false;
      if (existe) {
        const c = new pg.Client({ ...CONEXION, database: BASE });
        await c.connect();
        try {
          const r = await c.query(`select huella from supabase_migrations.huella_pruebas limit 1`).catch(() => ({ rows: [] }));
          igual = r.rows[0]?.huella === huella;
        } finally { await c.end(); }
      }
      if (!igual) {
        await admin.query(`drop database if exists ${BASE} with (force)`);
        await admin.query(`create database ${BASE}`);
        const c = new pg.Client({ ...CONEXION, database: BASE });
        await c.connect();
        try {
          await c.query('set client_min_messages = warning');
          for (const f of archivos) {
            try {
              await c.query('begin');
              await c.query(fs.readFileSync(f, 'utf8'));
              await c.query('commit');
            } catch (e) {
              await c.query('rollback');
              throw new Error(`Fallo al aplicar ${path.basename(f)}: ${e.message}`);
            }
          }
          await c.query(`
            insert into auth.users (id, email, encrypted_password, email_confirmed_at) values
              ('${USUARIOS.propietario}', 'p@prueba.test', extensions.crypt('x', extensions.gen_salt('bf')), now()),
              ('${USUARIOS.cajero}', 'c@prueba.test', null, now()),
              ('${USUARIOS.contadora}', 'k@prueba.test', null, now()),
              ('${USUARIOS.inactivo}', 'i@prueba.test', null, now()),
              ('${USUARIOS.sinperfil}', 's@prueba.test', null, now());
            insert into public.perfiles (id, nombre, rol, activo) values
              ('${USUARIOS.propietario}', 'Dueño', 'propietario', true),
              ('${USUARIOS.cajero}', 'Cajero', 'cajero', true),
              ('${USUARIOS.contadora}', 'Contadora', 'contadora', true),
              ('${USUARIOS.inactivo}', 'Ex cajero', 'cajero', false);
            update public.config set ruc = '1711111110001', razon_social = 'PRUEBAS', descuento_max_cajero = 0,
                   permitir_stock_negativo = true where id = 1;
            create table supabase_migrations.huella_pruebas (huella text);
            insert into supabase_migrations.huella_pruebas values ('${huella}');`);
        } finally { await c.end(); }
      }
    } finally {
      await admin.query('select pg_advisory_unlock(424242)');
      await admin.end();
    }
  })();
  return preparada;
}

export async function nuevaConexion() {
  await prepararBase();
  const c = new pg.Client({ ...CONEXION, database: BASE });
  await c.connect();
  return c;
}

export class ErrorBD extends Error {}

// Transacción de prueba. t.como('cajero') cambia de usuario; t.sql() corre como postgres;
// t.q() como el usuario actual; t.rpc() llama una función; t.falla() espera un error.
export async function enTransaccion(fn) {
  const c = await nuevaConexion();
  let actual = null;
  let sp = 0;
  const aplicarRol = async () => {
    await c.query('reset role');
    if (actual === 'anon') {
      await c.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`);
      await c.query('set local role anon');
    } else if (actual) {
      const claims = JSON.stringify({ sub: USUARIOS[actual] || actual, role: 'authenticated', aud: 'authenticated' });
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
      await c.query('set local role authenticated');
    } else {
      await c.query(`select set_config('request.jwt.claims', '', true)`);
    }
  };
  const t = {
    conexion: c,
    async como(u) { actual = u; await aplicarRol(); },
    async q(sql, params) { return (await c.query(sql, params)).rows; },
    async uno(sql, params) { return (await c.query(sql, params)).rows[0]; },
    async sql(sql, params) {
      const antes = actual;
      actual = null; await aplicarRol();
      try { return (await c.query(sql, params)).rows; } finally { actual = antes; await aplicarRol(); }
    },
    async rpc(nombre, args = {}) {
      const claves = Object.keys(args);
      const sql = `select public.${nombre}(${claves.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
      const vals = claves.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
      return (await c.query(sql, vals)).rows[0].r;
    },
    // Ejecuta en un savepoint y devuelve el mensaje de error (falla la prueba si no hubo error)
    async falla(promesaFn, patron) {
      const nombre = `sp${++sp}`;
      await c.query(`savepoint ${nombre}`);
      try {
        await promesaFn();
      } catch (e) {
        await c.query(`rollback to savepoint ${nombre}`);
        if (patron && !patron.test(e.message)) {
          throw new ErrorBD(`Se esperaba un error que calce con ${patron}, llegó: ${e.message}`);
        }
        return e.message;
      }
      await c.query(`release savepoint ${nombre}`);
      throw new ErrorBD(`Se esperaba un error${patron ? ` (${patron})` : ''} y no lo hubo`);
    },
    // Producto de prueba (como postgres). Devuelve id.
    async producto(datos = {}) {
      const n = crypto.randomBytes(4).toString('hex');
      const d = { codigo: `T-${n}`, nombre: `ARTICULO PRUEBA ${n}`, precio: 10, iva_pct: 15, stock: 10, ...datos };
      const { costo_ultimo, costo_promedio, confiable, ...prod } = d;
      const cols = Object.keys(prod);
      const [{ id }] = await t.sql(
        `insert into public.productos (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
        cols.map((k) => prod[k]));
      if (costo_ultimo !== undefined || costo_promedio !== undefined) {
        await t.sql(`insert into public.producto_costos (producto_id, costo_ultimo, costo_promedio, confiable, fuente)
                     values ($1, $2, $3, $4, 'manual')`,
        [id, costo_ultimo ?? null, costo_promedio ?? null, confiable ?? true]);
      }
      return Number(id);
    },
    async cliente(datos = {}) {
      const ident = datos.identificacion || cedulaAleatoria();
      const [{ id }] = await t.sql(
        `insert into public.clientes (identificacion, tipo_id, nombre) values ($1, $2, $3) returning id`,
        [ident, datos.tipo_id || 'cedula', datos.nombre || 'CLIENTE PRUEBA']);
      return Number(id);
    },
    async config(cambios) {
      const cols = Object.keys(cambios);
      await t.sql(`update public.config set ${cols.map((k, i) => `${k} = $${i + 1}`).join(', ')} where id = 1`,
        cols.map((k) => cambios[k]));
    },
    // Marca una venta como autorizada por el SRI en el ambiente actual (para pruebas de NC).
    async autorizar(ventaId) {
      await t.sql(`update public.ventas set sri_estado = 'autorizada', sri_enviado = true,
                   sri_ambiente = (select ambiente_sri from public.config where id = 1) where id = $1`, [ventaId]);
    },
    async stock(id) { return Number((await t.sql('select stock from public.productos where id = $1', [id]))[0].stock); },
  };
  try {
    await c.query('begin');
    return await fn(t);
  } finally {
    await c.query('rollback').catch(() => {});
    await c.end();
  }
}

export function cedula(base9) {
  let s = 0;
  for (let i = 0; i < 9; i++) { let d = Number(base9[i]) * (i % 2 === 0 ? 2 : 1); if (d > 9) d -= 9; s += d; }
  return base9 + ((10 - (s % 10)) % 10);
}
export function cedulaAleatoria() {
  const prov = String(1 + Math.floor(Math.random() * 24)).padStart(2, '0');
  const tercero = String(Math.floor(Math.random() * 6));
  const resto = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  return cedula(prov + tercero + resto);
}
export const num = (x) => (x === null || x === undefined ? x : Number(x));
