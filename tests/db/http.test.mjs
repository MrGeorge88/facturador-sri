// Prueba de extremo a extremo contra la pila local (puerta :54321, base de desarrollo
// sembrada por dev/sembrar.mjs). Se salta si la pila no está arriba.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const DEV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dev');
const env = fs.existsSync(path.join(DEV, 'claves.env'))
  ? Object.fromEntries(fs.readFileSync(path.join(DEV, 'claves.env'), 'utf8').split('\n')
    .filter((l) => l && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  : {};
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const arriba = URL ? await fetch(`${URL}/salud`).then((r) => r.ok).catch(() => false) : false;
const opciones = { auth: { persistSession: false, autoRefreshToken: false } };
const cliente = () => createClient(URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opciones);
const entrar = async (email) => {
  const sb = cliente();
  const { error } = await sb.auth.signInWithPassword({ email, password: 'facturador1234' });
  assert.equal(error, null);
  return sb;
};

test('HTTP: anon, cajero, contadora y propietario por la puerta (supabase-js)', { skip: !arriba && 'pila local no está arriba' }, async () => {
  const anon = cliente();
  const a = await anon.from('productos').select('id').limit(1);
  assert.ok(a.error, 'anon no lee productos');
  const ar = await anon.rpc('mi_perfil');
  assert.ok(ar.error, 'anon no llama RPC');
  const mal = await anon.auth.signInWithPassword({ email: 'cajero@facturador.test', password: 'mala' });
  assert.ok(mal.error);

  const cajero = await entrar('cajero@facturador.test');
  assert.equal((await cajero.rpc('mi_perfil')).data.rol, 'cajero');
  const prods = await cajero.from('productos').select('id, codigo, precio, stock').order('updated_at').limit(1000);
  assert.equal(prods.error, null);
  assert.ok(prods.data.length >= 40);
  const costos = await cajero.from('producto_costos').select('*');
  assert.deepEqual([costos.error, costos.data], [null, []], 'cajero no ve costos');
  const vpc = await cajero.from('v_producto_compras').select('*');
  assert.deepEqual(vpc.data, []);
  const esc = await cajero.from('productos').update({ precio: 0 }).eq('id', prods.data[0].id).select();
  assert.ok(esc.error, 'cajero no escribe directo');
  const own = await cajero.rpc('stock_ajustar', { p_producto_id: prods.data[0].id, p_nuevo_stock: 1, p_nota: 'x' });
  assert.match(own.error.message, /Solo el propietario/);
  // error de negocio llega en español
  const cf = await cajero.rpc('venta_crear', { p: { consumidor_final: true,
    items: [{ producto_id: prods.data.find((x) => Number(x.precio) > 60).id, cantidad: 1, precio_unit: 200 }],
    pagos: [{ metodo: 'efectivo', monto: 230 }] } });
  assert.match(cf.error.message, /consumidor final no se puede facturar más de \$50/);

  const contadora = await entrar('contadora@facturador.test');
  const kc = await contadora.from('producto_costos').select('producto_id').limit(5);
  assert.equal(kc.data.length, 5);
  const iva = await contadora.rpc('reporte_iva', { p_anio: 2026, p_mes: 11 });
  assert.equal(iva.error, null);

  const dueno = await entrar('propietario@facturador.test');
  const cfg = await dueno.from('config').select('*').single();
  assert.equal(cfg.data.ruc, '1711111110001');
  const caja = await dueno.rpc('reporte_caja', { p_fecha: '2026-01-01' });
  assert.equal(caja.error, null);
  assert.equal(Number(caja.data.total), 0);

  // admin de usuarios requiere service role
  const svc = createClient(URL, env.SUPABASE_SERVICE_ROLE_KEY, opciones);
  const lista = await svc.auth.admin.listUsers();
  assert.ok(lista.data.users.length >= 3);
  const noAdmin = await fetch(`${URL}/auth/v1/admin/users`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    authorization: `Bearer ${env.NEXT_PUBLIC_SUPABASE_ANON_KEY}` } });
  assert.equal(noAdmin.status, 403);
  // crear, banear y borrar un usuario temporal
  const email = `temporal-${Date.now()}@facturador.test`;
  const nuevo = await svc.auth.admin.createUser({ email, password: 'temporal1', email_confirm: true, user_metadata: { nombre: 'T' } });
  assert.equal(nuevo.error, null);
  const t = cliente();
  assert.equal((await t.auth.signInWithPassword({ email, password: 'temporal1' })).error, null);
  await svc.auth.admin.updateUserById(nuevo.data.user.id, { ban_duration: '876000h' });
  assert.ok((await cliente().auth.signInWithPassword({ email, password: 'temporal1' })).error, 'baneado no entra');
  await svc.auth.admin.updateUserById(nuevo.data.user.id, { ban_duration: 'none', password: 'temporal2' });
  assert.equal((await cliente().auth.signInWithPassword({ email, password: 'temporal2' })).error, null);
  assert.equal((await svc.auth.admin.deleteUser(nuevo.data.user.id)).error, null);

  for (const sb of [cajero, contadora, dueno]) await sb.auth.signOut();
});
