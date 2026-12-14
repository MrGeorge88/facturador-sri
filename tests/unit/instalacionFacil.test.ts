// Instalación fácil: clave de la firma (propia o derivada), variables de entorno y piezas de /api/instalar
// que no necesitan base de datos. La prueba contra Postgres está en tests/instalar/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { SAL_DERIVADA, SAL_PROPIA, claveFirma, cifrar, descifrar, origenClaveFirma } from '../../src/lib/servidor/cifrado';
import { clavePublicaServidor, llaveServicio, urlSupabaseServidor, urlsPostgres } from '../../src/lib/servidor/entorno';
import {
  MARCA_CORREO, claveCoincide, configPg, esperaPorFallo, leerInstalarSql, sqlConCorreo, validarDatos,
} from '../../src/lib/servidor/instalacion';

const JWT = 'secreto-jwt-de-supabase-0123456789abcdef';
const SERVICIO = 'sb_secret_abcdefghijklmnopqrstuvwxyz012345';

test('firma: con SRI_FIRMA_SECRETO se usa ese, igual que antes (aunque haya de dónde derivar)', () => {
  const env = { SRI_FIRMA_SECRETO: 'mi-secreto-propio-de-32-caracteres', SUPABASE_JWT_SECRET: JWT };
  const { clave, origen } = claveFirma(env);
  assert.deepEqual(origen, { variable: 'SRI_FIRMA_SECRETO', derivada: false });
  assert.deepEqual(clave, scryptSync(env.SRI_FIRMA_SECRETO, SAL_PROPIA, 32), 'misma clave que la versión anterior');
});

test('firma: sin SRI_FIRMA_SECRETO se deriva de SUPABASE_JWT_SECRET, determinista y con otra sal', () => {
  const a = claveFirma({ SUPABASE_JWT_SECRET: JWT, SUPABASE_SECRET_KEY: SERVICIO });
  const b = claveFirma({ SUPABASE_JWT_SECRET: JWT });
  assert.deepEqual(a.origen, { variable: 'SUPABASE_JWT_SECRET', derivada: true });
  assert.deepEqual(a.clave, b.clave, 'misma entrada, misma clave');
  assert.deepEqual(a.clave, scryptSync(JWT, SAL_DERIVADA, 32));
  assert.notDeepEqual(a.clave, scryptSync(JWT, SAL_PROPIA, 32), 'sal distinta a la de SRI_FIRMA_SECRETO');
  assert.notDeepEqual(a.clave, claveFirma({ SUPABASE_JWT_SECRET: JWT + 'x' }).clave, 'otro secreto, otra clave');
});

test('firma: sin JWT secret se deriva de la llave de servicio (service_role o secret)', () => {
  assert.equal((origenClaveFirma({ SUPABASE_SECRET_KEY: SERVICIO }) as { variable: string }).variable, 'SUPABASE_SECRET_KEY');
  assert.equal((origenClaveFirma({ SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40), SUPABASE_SECRET_KEY: SERVICIO }) as { variable: string }).variable,
    'SUPABASE_SERVICE_ROLE_KEY');
  assert.ok('error' in origenClaveFirma({}), 'sin nada: error');
  assert.ok('error' in origenClaveFirma({ SRI_FIRMA_SECRETO: 'corta', SUPABASE_JWT_SECRET: JWT }), 'propia muy corta: error, no se deriva');
  assert.throws(() => claveFirma({}), /Falta configurar SRI_FIRMA_SECRETO/);
});

test('firma: cifrar y descifrar con la clave derivada', () => {
  const antes = { ...process.env };
  try {
    delete process.env.SRI_FIRMA_SECRETO;
    process.env.SUPABASE_JWT_SECRET = JWT;
    const c = cifrar('contenido del p12');
    assert.equal(descifrar(c).toString('utf8'), 'contenido del p12');
    process.env.SUPABASE_JWT_SECRET = JWT + 'rotado';
    assert.throws(() => descifrar(c), /Vuelva a cargarla en Ajustes/);
  } finally {
    process.env = antes;
  }
});

test('entorno: nombres de la instalación manual primero; los de la integración de Vercel como respaldo', () => {
  const integracion = {
    SUPABASE_URL: 'https://a.supabase.co', NEXT_PUBLIC_SUPABASE_URL: 'https://b.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', SUPABASE_SECRET_KEY: SERVICIO,
    POSTGRES_URL: 'postgres://pooler', POSTGRES_URL_NON_POOLING: 'postgres://directa',
  };
  assert.equal(urlSupabaseServidor(integracion), 'https://b.supabase.co');
  assert.equal(urlSupabaseServidor({ SUPABASE_URL: 'https://a.supabase.co' }), 'https://a.supabase.co');
  assert.equal(clavePublicaServidor(integracion), 'sb_publishable_x');
  assert.equal(llaveServicio(integracion), SERVICIO);
  assert.deepEqual(urlsPostgres(integracion).map((u) => u.nombre), ['POSTGRES_URL_NON_POOLING', 'POSTGRES_URL']);
  const manual = { ...integracion, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' };
  assert.equal(clavePublicaServidor(manual), 'anon');
  assert.equal(llaveServicio(manual), 'service');
});

test('instalar: marca del correo igual a la del generador e instalar.sql la trae una vez', async () => {
  const { MARCA_CORREO: marca } = await import('../../scripts/armar-instalar.mjs');
  assert.equal(MARCA_CORREO, marca);
  const sql = sqlConCorreo(leerInstalarSql(), 'dueno@negocio.ec');
  assert.ok(sql.includes("'facturador.correo_propietario', 'dueno@negocio.ec'"));
  assert.ok(!sql.includes(MARCA_CORREO));
  assert.throws(() => sqlConCorreo(leerInstalarSql(), "x'@a.ec"), /correo válido/);
  assert.throws(() => sqlConCorreo('select 1', 'a@b.ec'), /no es el esperado/);
});

test('instalar: clave en tiempo constante, validación y espera creciente', () => {
  assert.equal(claveCoincide('frase secreta', 'frase secreta'), true);
  assert.equal(claveCoincide('frase', 'frase secreta'), false);
  assert.equal(validarDatos({ correo: 'a@b.ec', nombre: 'Ana', contrasena: '12345678' }), null);
  assert.match(validarDatos({ correo: 'a@b.ec', nombre: 'Ana', contrasena: '1234567' }) ?? '', /al menos 8/);
  assert.match(validarDatos({ correo: 'ab.ec', nombre: 'Ana', contrasena: '12345678' }) ?? '', /correo/);
  assert.match(validarDatos({ correo: 'a@b.ec', nombre: 'A', contrasena: '12345678' }) ?? '', /nombre/);
  const t = 1_000_000;
  assert.equal(esperaPorFallo('ip-prueba', t), 1500);
  assert.equal(esperaPorFallo('ip-prueba', t + 1), 3000);
  assert.equal(esperaPorFallo('ip-prueba', t + 2), 6000);
  assert.equal(esperaPorFallo('ip-prueba', t + 3), 6000);
  assert.equal(esperaPorFallo('ip-prueba', t + 3 + 16 * 60_000), 1500, 'se olvida después de 15 min');
});

test('instalar: SSL de Postgres como libpq (require = cifrado sin verificar)', () => {
  const r = configPg('postgres://u:p@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require');
  assert.deepEqual(r.ssl, { rejectUnauthorized: false });
  assert.ok(!String(r.connectionString).includes('sslmode'));
  assert.equal(configPg('postgres://postgres@127.0.0.1:54322/postgres').ssl, false);
  assert.equal(configPg('postgres://u@h/d?sslmode=disable').ssl, false);
  assert.equal(configPg('postgres://u@h/d?sslmode=verify-full').ssl, true);
  assert.deepEqual(configPg('postgres://u@h.supabase.co/d').ssl, { rejectUnauthorized: false });
});
