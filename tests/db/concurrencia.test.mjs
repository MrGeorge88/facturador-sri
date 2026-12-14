// 20 ventas simultáneas por conexiones reales, confirmadas (commit) y luego limpiadas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nuevaConexion, USUARIOS } from './ayuda.mjs';

test('20 ventas simultáneas: números distintos y consecutivos, stock exacto', async () => {
  const admin = await nuevaConexion();
  const [a, b] = (await admin.query(`
    insert into public.productos (codigo, nombre, precio, stock) values
      ('CONC-A-' || md5(random()::text), 'CONCURRENCIA A', 1, 100),
      ('CONC-B-' || md5(random()::text), 'CONCURRENCIA B', 2, 100)
    returning id`)).rows.map((r) => Number(r.id));
  const ids = [];
  try {
    const conexiones = await Promise.all(Array.from({ length: 20 }, () => nuevaConexion()));
    const claims = JSON.stringify({ sub: USUARIOS.cajero, role: 'authenticated' });
    const resultados = await Promise.all(conexiones.map(async (c, i) => {
      try {
        await c.query('begin');
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
        await c.query('set local role authenticated');
        // la mitad pide [a, b] y la otra [b, a]: el bloqueo por id evita interbloqueos
        const items = i % 2 === 0
          ? [{ producto_id: a, cantidad: 1, precio_unit: 1 }, { producto_id: b, cantidad: 2, precio_unit: 2 }]
          : [{ producto_id: b, cantidad: 2, precio_unit: 2 }, { producto_id: a, cantidad: 1, precio_unit: 1 }];
        const r = await c.query('select public.venta_crear($1::jsonb) r', [JSON.stringify({
          consumidor_final: true, items, pagos: [{ metodo: 'efectivo', monto: 5.75 }] })]);
        await c.query('commit');
        return r.rows[0].r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        await c.end();
      }
    }));
    ids.push(...resultados.map((r) => r.venta_id));
    const numeros = resultados.map((r) => Number(r.numero.split('-')[2])).sort((x, y) => x - y);
    assert.equal(new Set(numeros).size, 20, 'números distintos');
    assert.equal(numeros[19] - numeros[0], 19, 'consecutivos');
    const st = (await admin.query('select id, stock from public.productos where id = any($1) order by id', [[a, b]])).rows;
    assert.deepEqual(st.map((r) => Number(r.stock)), [80, 60]);
    const kardex = (await admin.query(`select producto_id, count(*)::int n, sum(cantidad)::numeric s,
        min(stock_despues)::numeric mn from public.movimientos where producto_id = any($1) group by 1 order by 1`, [[a, b]])).rows;
    assert.deepEqual(kardex.map((k) => [k.n, Number(k.s), Number(k.mn)]), [[20, -20, 80], [20, -40, 60]]);
    // stock_despues forma una secuencia sin repetidos (cada venta vio el stock de la anterior)
    const pasos = (await admin.query(`select stock_despues from public.movimientos where producto_id = $1 order by id`, [a])).rows;
    assert.equal(new Set(pasos.map((p) => p.stock_despues)).size, 20);
  } finally {
    // limpieza (como postgres): deja la base como estaba, incluido el secuencial
    await admin.query('begin');
    await admin.query('select 1 from public.config where id = 1 for update');
    await admin.query('delete from public.venta_item_costos where venta_item_id in (select id from public.venta_items where venta_id = any($1))', [ids]);
    await admin.query('delete from public.venta_items where venta_id = any($1)', [ids]);
    await admin.query('delete from public.ventas where id = any($1)', [ids]);
    await admin.query('delete from public.movimientos where producto_id = any($1)', [[a, b]]);
    await admin.query('delete from public.productos where id = any($1)', [[a, b]]);
    await admin.query(`update public.config set secuencial_factura =
      coalesce((select max(split_part(numero, '-', 3)::bigint) from public.ventas), 0) where id = 1`);
    await admin.query('commit');
    await admin.end();
  }
});
