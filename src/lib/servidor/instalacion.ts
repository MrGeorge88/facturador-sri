// Instalación fácil (docs/INSTALACION-FACIL.md): la lógica de /api/instalar, separada de la ruta para
// poder probarla. SOLO servidor. Nunca registre la contraseña del dueño ni la clave de instalación.
//
// Pasos (POST):
//   1. CLAVE_INSTALACION existe y la clave escrita coincide (tiempo constante). Si no, nada se toca.
//   2. Postgres: si el sistema ya está instalado y tiene dueño → 409, no se hace nada.
//   3. Corre supabase/instalar.sql (una sola transacción) con el correo del dueño en la línea marcada.
//   4. Crea el usuario del dueño en Supabase Auth (API admin, ya confirmado).
//   5. Lo deja como propietario con la MISMA función que usa la pantalla «Primera vez en el sistema»:
//      public.reclamar_propietario, llamada como ese usuario (auth.uid() = su id).
// Si 4 o 5 fallan, la base queda instalada sin dueño: repetir con la misma clave y el MISMO correo
// completa lo que falta (no vuelve a correr el SQL).
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { llaveServicio, urlSupabaseServidor, urlsPostgres } from './entorno';

type Entorno = Record<string, string | undefined>;

/** Igual que MARCA_CORREO de scripts/armar-instalar.mjs (una prueba unitaria lo verifica). */
export const MARCA_CORREO = 'ESCRIBA-AQUI-EL-CORREO-DEL-DUENO@gmail.com';
/** Correo aceptado: el mismo patrón que valida instalar.sql, sin comillas ni barras (va dentro de SQL). */
export const CORREO = /^[^@\s'"\\;]+@[^@\s'"\\;]+\.[^@\s'"\\;]+$/;
export const MINIMO_CONTRASENA = 8;
/** GoTrue no acepta contraseñas de más de 72 caracteres (bcrypt). */
export const MAXIMO_CONTRASENA = 72;

export class ErrorInstalacion extends Error {
  constructor(mensaje: string, readonly status: number) {
    super(mensaje);
  }
}

// ------------------------------------------------------------------ clave de instalación
/** Compara en tiempo constante (hash de ambos lados: mismo largo siempre). */
export function claveCoincide(escrita: string, esperada: string): boolean {
  const a = createHash('sha256').update(escrita, 'utf8').digest();
  const b = createHash('sha256').update(esperada, 'utf8').digest();
  return timingSafeEqual(a, b);
}

export function claveInstalacion(env: Entorno = process.env): string | null {
  const v = env.CLAVE_INSTALACION;
  return v && v.trim() ? v.trim() : null;
}

// Freno sin base de datos: cada fallo hace esperar más (por instancia del servidor y por dirección).
// No impide intentos en paralelo desde muchas instancias: la defensa real es que la clave no se adivine.
const fallos = new Map<string, { n: number; ultimo: number }>();
export function esperaPorFallo(origen: string, ahora = Date.now()): number {
  const previo = fallos.get(origen);
  const n = previo && ahora - previo.ultimo < 15 * 60_000 ? previo.n + 1 : 1;
  if (fallos.size > 1000) fallos.clear();
  fallos.set(origen, { n, ultimo: ahora });
  return Math.min(1500 * 2 ** (n - 1), 6000);
}
export function olvidarFallos(origen: string) {
  fallos.delete(origen);
}

// ------------------------------------------------------------------ instalar.sql
/** supabase/instalar.sql. En Vercel lo incluye next.config.mjs (outputFileTracingIncludes). */
export function leerInstalarSql(): string {
  const ruta = join(process.cwd(), 'supabase', 'instalar.sql');
  try {
    return readFileSync(ruta, 'utf8');
  } catch {
    throw new ErrorInstalacion('No se encontró el archivo de instalación de la base (supabase/instalar.sql) en el servidor.', 500);
  }
}

/** Pone el correo del dueño en la única línea marcada de instalar.sql. */
export function sqlConCorreo(sql: string, correo: string): string {
  if (!CORREO.test(correo)) throw new ErrorInstalacion('Escriba un correo válido para el dueño.', 400);
  const marca = `'${MARCA_CORREO}'`;
  const veces = sql.split(marca).length - 1;
  if (veces !== 1) throw new ErrorInstalacion('El archivo de instalación de la base no es el esperado (línea del correo).', 500);
  return sql.replace(marca, `'${correo.replace(/'/g, "''")}'`);
}

// ------------------------------------------------------------------ Postgres
/**
 * Configuración de `pg` para una URL de Postgres. Supabase pone `sslmode=require`, que en libpq (psql)
 * significa «cifrado, sin verificar el certificado», pero `pg` lo toma como verificación completa y
 * Supabase usa su propia autoridad certificadora. Se respeta lo que libpq haría con cada modo.
 */
export function configPg(url: string): pg.ClientConfig {
  const u = new URL(url);
  const modo = u.searchParams.get('sslmode');
  u.searchParams.delete('sslmode');
  const local = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname);
  let ssl: pg.ClientConfig['ssl'];
  if (modo === 'disable' || (local && !modo)) ssl = false;
  else if (modo === 'verify-full' || modo === 'verify-ca') ssl = true;
  else ssl = { rejectUnauthorized: false };
  return {
    connectionString: u.toString(),
    ssl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 120_000,
    application_name: 'facturador-instalar',
  };
}

/** Conecta con la primera URL que funcione (ORDEN.postgres). */
export async function conectarPostgres(env: Entorno = process.env): Promise<pg.Client> {
  const urls = urlsPostgres(env);
  if (urls.length === 0) {
    throw new ErrorInstalacion('Falta la conexión a la base de datos (POSTGRES_URL_NON_POOLING o POSTGRES_URL). Conecte Supabase al proyecto en Vercel.', 500);
  }
  for (const { nombre, valor } of urls) {
    let c: pg.Client | null = null;
    try {
      c = new pg.Client(configPg(valor));
      c.on('error', () => { /* conexión cortada: lo maneja quien consulta */ });
      await c.connect();
      return c;
    } catch (e) {
      // Solo el código y la variable: el mensaje de pg puede traer el usuario o el servidor.
      console.error(`[instalar] no conectó con ${nombre}: ${(e as { code?: string }).code ?? 'error'}`);
      if (c) await c.end().catch(() => {});
    }
  }
  throw new ErrorInstalacion('No se pudo conectar a la base de datos. Revise que Supabase esté conectado al proyecto en Vercel y que el proyecto de Supabase no esté pausado.', 502);
}

export interface EstadoBase {
  instalado: boolean;
  hayUsuarios: boolean;
  correoDueno: string | null;
}

/** Instalado = existe public.config o public.productos (lo mismo que revisa instalar.sql). */
export async function estadoBase(c: pg.Client): Promise<EstadoBase> {
  const r = await c.query<{ config: boolean; productos: boolean }>(
    `select to_regclass('public.config') is not null as config, to_regclass('public.productos') is not null as productos`);
  const { config, productos } = r.rows[0];
  if (!config && !productos) return { instalado: false, hayUsuarios: false, correoDueno: null };
  let hayUsuarios = true;
  let correoDueno: string | null = null;
  if (config) {
    const p = await c.query<{ hay: boolean; correo: string | null }>(
      `select exists (select 1 from public.perfiles) as hay,
              (select lower(btrim(propietario_email)) from public.config where id = 1) as correo`).catch(() => null);
    if (p) { hayUsuarios = p.rows[0].hay; correoDueno = p.rows[0].correo; }
  }
  return { instalado: true, hayUsuarios, correoDueno };
}

// ------------------------------------------------------------------ Supabase Auth (API admin)
function clienteAdmin(env: Entorno) {
  const url = urlSupabaseServidor(env);
  const llave = llaveServicio(env);
  if (!url || !llave) {
    throw new ErrorInstalacion('Faltan las variables de Supabase en el servidor (NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SECRET_KEY o SUPABASE_SERVICE_ROLE_KEY).', 500);
  }
  return createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

/**
 * Crea el usuario del dueño ya confirmado. Si ese correo ya existe en Auth (por ejemplo, de un intento
 * anterior que no terminó), le pone esta contraseña y lo confirma: solo se llega aquí con la clave de
 * instalación correcta y con el sistema todavía sin ningún usuario.
 */
async function asegurarUsuario(env: Entorno, correo: string, contrasena: string): Promise<string> {
  const admin = clienteAdmin(env).auth.admin;
  const { data, error } = await admin.createUser({ email: correo, password: contrasena, email_confirm: true });
  if (!error && data?.user) return data.user.id;
  const existe = (error as { code?: string } | null)?.code === 'email_exists' || /already|registered|exists/i.test(error?.message ?? '');
  if (!existe) {
    console.error(`[instalar] no se creó el usuario: ${(error as { code?: string } | null)?.code ?? error?.status ?? 'error'}`);
    if (/password/i.test(error?.message ?? '')) throw new ErrorInstalacion('Supabase no aceptó esa contraseña. Use una más larga, con letras y números.', 400);
    throw new ErrorInstalacion('La base quedó instalada, pero no se pudo crear el usuario del dueño. Vuelva a pulsar «Instalar» con los mismos datos.', 502);
  }
  for (let pagina = 1; pagina <= 10; pagina++) {
    const { data: lista, error: el } = await admin.listUsers({ page: pagina, perPage: 1000 });
    if (el) break;
    const u = lista.users.find((x) => (x.email ?? '').toLowerCase() === correo);
    if (u) {
      const { error: ea } = await admin.updateUserById(u.id, { password: contrasena, email_confirm: true });
      if (ea) throw new ErrorInstalacion('La base quedó instalada, pero no se pudo preparar el usuario del dueño. Vuelva a pulsar «Instalar» con los mismos datos.', 502);
      return u.id;
    }
    if (lista.users.length < 1000) break;
  }
  throw new ErrorInstalacion('La base quedó instalada, pero no se encontró el usuario del dueño. Vuelva a pulsar «Instalar» con los mismos datos.', 502);
}

/** public.reclamar_propietario como el usuario `id` (auth.uid() lee estas dos variables de la sesión). */
async function reclamar(c: pg.Client, id: string, nombre: string) {
  try {
    await c.query('begin');
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
      [JSON.stringify({ sub: id, role: 'authenticated' }), id]);
    await c.query('select public.reclamar_propietario($1)', [nombre]);
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw new ErrorInstalacion(`La base quedó instalada, pero no se pudo dejar al dueño como propietario: ${mensajeDe(e)}`, 500);
  }
}

function mensajeDe(e: unknown): string {
  const m = e instanceof Error ? e.message : '';
  return m && m.length < 300 ? m : 'error inesperado';
}

// ------------------------------------------------------------------ flujo completo
export interface DatosInstalacion {
  correo: string;
  nombre: string;
  contrasena: string;
}

/** Valida los datos del formulario (sin la clave). Devuelve el mensaje de error o null. */
export function validarDatos(d: DatosInstalacion): string | null {
  if (!CORREO.test(d.correo)) return 'Escriba un correo válido para el dueño.';
  if (d.nombre.length < 2) return 'Escriba el nombre del dueño.';
  if (d.nombre.length > 120) return 'El nombre es demasiado largo.';
  if (d.contrasena.length < MINIMO_CONTRASENA) return `La contraseña debe tener al menos ${MINIMO_CONTRASENA} caracteres.`;
  if (d.contrasena.length > MAXIMO_CONTRASENA) return `La contraseña puede tener máximo ${MAXIMO_CONTRASENA} caracteres.`;
  return null;
}

/** Pasos 2 a 5. La clave ya se verificó. Lanza ErrorInstalacion con el status HTTP. */
export async function instalar(d: DatosInstalacion, env: Entorno = process.env): Promise<{ reanudada: boolean }> {
  // Antes de tocar nada: que existan todas las variables necesarias.
  clienteAdmin(env);
  const sql = sqlConCorreo(leerInstalarSql(), d.correo);
  const c = await conectarPostgres(env);
  try {
    const antes = await estadoBase(c);
    let reanudada = false;
    if (antes.instalado) {
      if (antes.hayUsuarios && env === process.env) recordar('instalado');
      if (antes.hayUsuarios) throw new ErrorInstalacion('El sistema ya está instalado. Ingrese con su correo y contraseña.', 409);
      if (antes.correoDueno !== d.correo) {
        throw new ErrorInstalacion('El sistema ya está instalado con otro correo de dueño. Use el mismo correo que la primera vez.', 409);
      }
      reanudada = true; // la base ya está; falta el dueño
    } else {
      try {
        await c.query(sql); // trae su propio begin/commit: o se aplica todo o nada
      } catch (e) {
        await c.query('rollback').catch(() => {});
        const ahora = await estadoBase(c).catch(() => null);
        if (ahora?.instalado) throw new ErrorInstalacion('El sistema ya está instalado. Ingrese con su correo y contraseña.', 409);
        console.error(`[instalar] instalar.sql falló: ${(e as { code?: string }).code ?? 'error'}`);
        throw new ErrorInstalacion(`No se pudo instalar la base. No se aplicó nada. Detalle: ${mensajeDe(e)}`, 500);
      }
    }
    const id = await asegurarUsuario(env, d.correo, d.contrasena);
    await reclamar(c, id, d.nombre);
    if (env === process.env) recordar('instalado');
    return { reanudada };
  } finally {
    await c.end().catch(() => {});
  }
}

/**
 * Para la pantalla /instalar (y el aviso del ingreso): ¿ya está instalado? Sin la clave. Solo dice el
 * estado, nunca datos. Ruta pública: se recuerda en la instancia ('instalado' para siempre; lo demás
 * 10 s) para que nadie pueda abrir una conexión a la base por cada petición.
 */
let recordado: { estado: Estado; hasta: number } | null = null;
/** Olvidar lo recordado (pruebas). */
export function olvidarEstadoRecordado() {
  recordado = null;
}
function recordar(estado: Estado) {
  recordado = { estado, hasta: estado === 'instalado' ? Infinity : Date.now() + 10_000 };
}
export type Estado = 'instalado' | 'falta_dueno' | 'sin_instalar' | 'desconocido';
export async function estadoParaPantalla(env: Entorno = process.env): Promise<Estado> {
  const propio = env === process.env;
  if (propio && recordado && recordado.hasta > Date.now()) return recordado.estado;
  let estado: Estado = 'desconocido';
  if (urlsPostgres(env).length > 0) {
    try {
      const c = await conectarPostgres(env);
      try {
        const e = await estadoBase(c);
        estado = !e.instalado ? 'sin_instalar' : e.hayUsuarios ? 'instalado' : 'falta_dueno';
      } finally {
        await c.end().catch(() => {});
      }
    } catch { /* desconocido */ }
  } else if (urlSupabaseServidor(env) && llaveServicio(env)) {
    // Instalación manual sin conexión directa: preguntar por la API.
    try {
      const { error } = await clienteAdmin(env).from('config').select('id').limit(1);
      if (!error) estado = 'instalado';
      else if (error.code === 'PGRST205' || error.code === '42P01') estado = 'sin_instalar';
    } catch { /* desconocido */ }
  }
  if (propio) recordar(estado);
  return estado;
}
