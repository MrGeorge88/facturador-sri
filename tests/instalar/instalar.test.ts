// /api/instalar contra una base VACÍA real (Postgres local de dev/arriba.sh) y el auth simulado.
// Usa su propia base (facturador_instalar) y su propia puerta de auth en :54341, así no toca la base de
// desarrollo ni la de tests/db. Requiere la pila arriba: `bash dev/arriba.sh`.
// Correr: npm run test:instalar
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import pg from 'pg';
import { GET, POST } from '../../src/app/api/instalar/route';
import { leerInstalarSql, olvidarEstadoRecordado, sqlConCorreo } from '../../src/lib/servidor/instalacion';

const RAIZ = join(__dirname, '..', '..');
const BASE = 'facturador_instalar';
const PG = { host: '127.0.0.1', port: Number(process.env.PUERTO_PG || 54322), user: 'postgres' };
const PUERTO = 54341;
const URL_AUTH = `http://127.0.0.1:${PUERTO}`;
const CLAVE = 'pan de yuca con café';
const DUENO = { correo: 'Duena@Negocio.EC', nombre: 'María Pérez', contrasena: 'clave-segura-1' };

let puerta: ChildProcess | null = null;

/** JWT HS256 como los de dev/generar-claves.mjs (sin depender de jsonwebtoken en TypeScript). */
function firmarJwt(datos: Record<string, unknown>, secreto: string): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const cuerpo = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(datos)}`;
  return `${cuerpo}.${createHmac('sha256', secreto).update(cuerpo).digest('base64url')}`;
}

async function consultar<T = Record<string, unknown>>(sql: string, valores: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ ...PG, database: BASE });
  await c.connect();
  try { return (await c.query(sql, valores)).rows as T[]; } finally { await c.end(); }
}

async function detenerPuerta() {
  if (!puerta) return;
  const p = puerta;
  puerta = null;
  await new Promise<void>((r) => { p.once('exit', () => r()); p.kill(); });
}

/** Base vacía con lo que Supabase ya trae (dev/supabase_simulado.sql) y una puerta de auth hacia ella. */
async function baseVacia() {
  await detenerPuerta(); // su pool tiene conexiones a la base que se borra
  const admin = new pg.Client({ ...PG, database: 'postgres' });
  await admin.connect();
  try {
    await admin.query(`drop database if exists ${BASE} with (force)`);
    await admin.query(`create database ${BASE}`);
  } finally { await admin.end(); }
  const c = new pg.Client({ ...PG, database: BASE });
  await c.connect();
  try {
    await c.query('set client_min_messages = warning');
    await c.query(readFileSync(join(RAIZ, 'dev', 'supabase_simulado.sql'), 'utf8'));
  } finally { await c.end(); }
  puerta = spawn(process.execPath, [join(RAIZ, 'dev', 'auth-simulado.mjs')], {
    cwd: RAIZ, stdio: 'ignore', env: { ...process.env, PUERTO_GATEWAY: String(PUERTO), BD_GATEWAY: BASE },
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${URL_AUTH}/salud`).then((r) => r.ok).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('La puerta de auth de prueba no arrancó');
}

function pedir(cuerpo: unknown, ip = '10.0.0.1') {
  return POST(new Request('http://localhost/api/instalar', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(cuerpo),
  }));
}
async function leer(r: Response) {
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
}
async function estado() {
  return (await GET()).json() as Promise<{ activada: boolean; estado: string }>;
}
async function hayConfig() {
  return (await consultar<{ hay: boolean }>(`select to_regclass('public.config') is not null as hay`))[0].hay;
}
async function ingresa(correo: string, contrasena: string) {
  const r = await fetch(`${URL_AUTH}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: correo, password: contrasena }),
  });
  return r.ok;
}

before(async () => {
  const prueba = new pg.Client({ ...PG, database: 'postgres' });
  const listo = await prueba.connect().then(() => true).catch(() => false);
  await prueba.end().catch(() => {});
  if (!listo) throw new Error('Postgres local no responde en 127.0.0.1:54322. Corra primero: bash dev/arriba.sh');
  const secreto = readFileSync(join(RAIZ, 'dev', 'secreto-jwt.txt'), 'utf8').trim();
  const firmar = (role: string) => firmarJwt({ role, iss: 'supabase-demo', exp: Math.floor(Date.now() / 1000) + 3600 }, secreto);
  // Como lo deja la integración de Supabase en Vercel (nombres nuevos), apuntando a la base de prueba.
  for (const n of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SRI_FIRMA_SECRETO',
    'POSTGRES_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL', 'CLAVE_INSTALACION']) delete process.env[n];
  process.env.SUPABASE_URL = URL_AUTH;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = firmar('anon');
  process.env.SUPABASE_SECRET_KEY = firmar('service_role');
  process.env.POSTGRES_URL_NON_POOLING = `postgres://postgres@127.0.0.1:${PG.port}/${BASE}`;
  await baseVacia();
});

after(async () => {
  await detenerPuerta();
});

test('sin CLAVE_INSTALACION: avisa que no está activada y no hace nada', async () => {
  delete process.env.CLAVE_INSTALACION;
  const r = await leer(await pedir({ clave: 'x', ...DUENO }));
  assert.equal(r.status, 503);
  assert.match(String(r.json.error), /no está activada/);
  assert.match(String(r.json.error), /PUESTA-EN-MARCHA/);
  assert.deepEqual(await estado(), { activada: false, estado: 'sin_instalar' });
  assert.equal(await hayConfig(), false);
});

test('clave incorrecta: 401, lento, sin tocar la base', async () => {
  process.env.CLAVE_INSTALACION = CLAVE;
  const buena = process.env.POSTGRES_URL_NON_POOLING;
  process.env.POSTGRES_URL_NON_POOLING = 'postgres://postgres@127.0.0.1:1/nada'; // si intentara conectar, no sería 401
  try {
    const t0 = Date.now();
    const r = await leer(await pedir({ clave: 'pan de yuca', ...DUENO }, '10.0.0.2'));
    assert.equal(r.status, 401);
    assert.match(String(r.json.error), /clave de instalación no es correcta/);
    assert.ok(Date.now() - t0 >= 1400, 'responde lento tras un fallo');
    const sinClave = await leer(await pedir({ ...DUENO }, '10.0.0.3'));
    assert.equal(sinClave.status, 401);
  } finally {
    process.env.POSTGRES_URL_NON_POOLING = buena;
  }
  assert.equal(await hayConfig(), false);
});

test('datos inválidos: 400 sin tocar la base', async () => {
  const r = await leer(await pedir({ clave: CLAVE, ...DUENO, contrasena: 'corta' }));
  assert.equal(r.status, 400);
  assert.match(String(r.json.error), /al menos 8/);
  assert.equal(await hayConfig(), false);
});

test('instalación correcta sobre base vacía: sistema instalado y dueño propietario', async () => {
  assert.equal((await estado()).estado, 'sin_instalar');
  const r = await leer(await pedir({ clave: `  ${CLAVE} `, ...DUENO }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  assert.equal(r.json.reanudada, false);
  assert.ok(!JSON.stringify(r.json).includes(DUENO.contrasena) && !JSON.stringify(r.json).includes(CLAVE), 'no devuelve secretos');

  const correo = DUENO.correo.toLowerCase();
  const [cfg] = await consultar<{ propietario_email: string }>('select propietario_email from public.config where id = 1');
  assert.equal(cfg.propietario_email, correo);
  const perfiles = await consultar<{ nombre: string; rol: string; activo: boolean; email: string; confirmado: boolean }>(
    `select p.nombre, p.rol, p.activo, u.email, u.email_confirmed_at is not null as confirmado
       from public.perfiles p join auth.users u on u.id = p.id`);
  assert.deepEqual(perfiles, [{ nombre: DUENO.nombre, rol: 'propietario', activo: true, email: correo, confirmado: true }]);
  const [{ n }] = await consultar<{ n: number }>(`select count(*)::int n from information_schema.tables where table_schema = 'public'`);
  assert.ok(n >= 25, `tablas y vistas del sistema: ${n}`);
  assert.equal(await ingresa(correo, DUENO.contrasena), true, 'el dueño ingresa con su contraseña');
  assert.equal((await estado()).estado, 'instalado');
});

test('segunda llamada: 409 y no cambia nada', async () => {
  const r = await leer(await pedir({ clave: CLAVE, ...DUENO, correo: 'otro@negocio.ec', nombre: 'Intruso' }));
  assert.equal(r.status, 409);
  assert.match(String(r.json.error), /ya está instalado/);
  const igual = await leer(await pedir({ clave: CLAVE, ...DUENO }));
  assert.equal(igual.status, 409);
  const [{ n }] = await consultar<{ n: number }>('select count(*)::int n from public.perfiles');
  assert.equal(n, 1);
});

test('base instalada sin dueño (intento cortado): con la misma clave y el mismo correo se completa', async () => {
  await baseVacia();
  olvidarEstadoRecordado();
  const correo = DUENO.correo.toLowerCase();
  const c = new pg.Client({ ...PG, database: BASE });
  await c.connect();
  try { await c.query(sqlConCorreo(leerInstalarSql(), correo)); } finally { await c.end(); }
  // El usuario de Auth ya existía (con otra contraseña) del intento anterior.
  const firmar = process.env.SUPABASE_SECRET_KEY!;
  const creado = await fetch(`${URL_AUTH}/auth/v1/admin/users`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${firmar}`, apikey: firmar },
    body: JSON.stringify({ email: correo, password: 'vieja-clave-123', email_confirm: false }),
  });
  assert.equal(creado.status, 200);
  assert.equal((await estado()).estado, 'falta_dueno');

  const otro = await leer(await pedir({ clave: CLAVE, ...DUENO, correo: 'otro@negocio.ec' }));
  assert.equal(otro.status, 409);
  assert.match(String(otro.json.error), /otro correo/);

  const r = await leer(await pedir({ clave: CLAVE, ...DUENO }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.reanudada, true);
  const [p] = await consultar<{ rol: string; confirmado: boolean }>(
    `select p.rol, u.email_confirmed_at is not null as confirmado from public.perfiles p join auth.users u on u.id = p.id`);
  assert.deepEqual(p, { rol: 'propietario', confirmado: true });
  assert.equal(await ingresa(correo, DUENO.contrasena), true, 'queda con la contraseña nueva');
  assert.equal(await ingresa(correo, 'vieja-clave-123'), false);
  assert.equal((await leer(await pedir({ clave: CLAVE, ...DUENO }))).status, 409);
});
