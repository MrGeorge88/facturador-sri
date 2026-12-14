import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num } from './ayuda.mjs';

// Las ventas de esta prueba se fechan en 2024 (rango que nadie más usa).
test('reporte_ventas, reporte_iva, reporte_margen y reporte_caja', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 100, costo_ultimo: 6 });
    const b = await t.producto({ precio: 5, stock: 100, iva_pct: 0, costo_ultimo: 2 });
    const cli = await t.cliente();
    await t.como('propietario');
    const v1 = await t.rpc('venta_crear', { p: { cliente_id: cli, items: [{ producto_id: a, cantidad: 2, precio_unit: 10 },
      { producto_id: b, cantidad: 1, precio_unit: 5 }], pagos: [{ metodo: 'efectivo', monto: 28 }] } });     // 20 + 3 + 5 = 28
    const v2 = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }],
      pagos: [{ metodo: 'tarjeta', monto: 11.5 }] } });
    const v3 = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: b, cantidad: 4, precio_unit: 5 }],
      pagos: [{ metodo: 'efectivo', monto: 20 }] } });
    await t.rpc('venta_anular', { p_venta_id: v3.venta_id, p_motivo: 'prueba' });
    const [ia] = await t.q('select id from public.venta_items where venta_id = $1 and producto_id = $2', [v1.venta_id, a]);
    await t.autorizar(v1.venta_id);
    const nc = await t.rpc('nc_crear', { p: { venta_id: v1.venta_id, motivo: 'dev', items: [{ venta_item_id: ia.id, cantidad: 1 }] } });
    // Compras de marzo 2024
    const co = await t.rpc('compra_ingresar', { p: { proveedor: { ruc: '1793333338001', nombre: 'ANDINA' }, numero_factura: 'R-1',
      fecha: '2024-03-20', origen: 'manual', items: [{ producto_id: a, cantidad: 10, costo_unit: 6, iva_pct: 15 },
        { producto_id: b, cantidad: 10, costo_unit: 2, iva_pct: 0 }] } });
    // Mover las ventas al 15 y 16 de marzo de 2024 (hora de Ecuador) y la NC al 16
    await t.sql(`update public.ventas set fecha = '2024-03-15 23:30-05' where id = $1`, [v1.venta_id]);
    await t.sql(`update public.ventas set fecha = '2024-03-16 00:10-05' where id in ($1, $2)`, [v2.venta_id, v3.venta_id]);
    await t.sql(`update public.notas_credito set fecha = '2024-03-16 10:00-05' where id = $1`, [nc.nc_id]);

    const r = await t.rpc('reporte_ventas', { p_desde: '2024-03-15', p_hasta: '2024-03-16' });
    assert.deepEqual(r.dias.map((d) => [d.fecha, d.n, num(d.subtotal), num(d.iva), num(d.total)]),
      [['2024-03-15', 1, 25, 3, 28], ['2024-03-16', 1, 10, 1.5, 11.5]]);
    assert.deepEqual(r.totales, { n: 2, subtotal: 35, iva: 4.5, total: 39.5 });
    assert.deepEqual(Object.fromEntries(r.por_metodo.map((m) => [m.metodo, num(m.monto)])), { efectivo: 28, tarjeta: 11.5 });
    assert.equal(r.por_usuario[0].nombre, 'Dueño');
    assert.deepEqual(r.anuladas, { n: 1, total: 20 });
    assert.deepEqual(r.notas_credito, { n: 1, total: 11.5 });
    // ganancia: v1 (20−12) + (5−2) = 11 ; v2 10−6 = 4 ; NC −(10−6) = −4 ⇒ 11
    assert.equal(num(r.ganancia), 11);
    const solo15 = await t.rpc('reporte_ventas', { p_desde: '2024-03-15', p_hasta: '2024-03-15' });
    assert.equal(solo15.totales.n, 1, 'el corte de día es en hora de Ecuador');

    const iva = await t.rpc('reporte_iva', { p_anio: 2024, p_mes: 3 });
    assert.deepEqual([iva.n_ventas, num(iva.ventas_15), num(iva.ventas_0), num(iva.iva_ventas)], [2, 30, 5, 4.5]);
    assert.deepEqual([iva.n_nc, num(iva.nc_15), num(iva.iva_nc)], [1, 10, 1.5]);
    assert.deepEqual([iva.n_compras, num(iva.compras), num(iva.iva_compras), num(iva.compras_15), num(iva.compras_0)], [1, 80, 9, 60, 20]);

    const mg = await t.rpc('reporte_margen', { p_desde: '2024-03-01', p_hasta: '2024-03-31' });
    const m = Object.fromEntries(mg.map((x) => [num(x.producto_id), x]));
    // a: vendidas 3, devuelta 1 ⇒ 2 u, venta 20, costo 12, ganancia 8, margen 40
    assert.deepEqual([num(m[a].unidades), num(m[a].venta), num(m[a].costo), num(m[a].ganancia), num(m[a].margen)], [2, 20, 12, 8, 40]);
    assert.deepEqual([num(m[b].unidades), num(m[b].venta), num(m[b].ganancia), num(m[b].margen)], [1, 5, 3, 60]);

    const caja = await t.rpc('reporte_caja', { p_fecha: '2024-03-16' });
    assert.deepEqual(caja.ventas, { n: 1, total: 11.5 });
    assert.deepEqual(caja.anuladas, { n: 1, total: 20 });
    assert.equal(num(caja.total), 11.5);

    await t.como('contadora');
    const rc = await t.rpc('reporte_ventas', { p_desde: '2024-03-15', p_hasta: '2024-03-16' });
    assert.equal(num(rc.ganancia), 11);
    await t.como('cajero');
    const rj = await t.rpc('reporte_ventas', { p_desde: '2024-03-15', p_hasta: '2024-03-16' });
    assert.equal(rj.ganancia, undefined);
    await t.falla(() => t.rpc('reporte_ventas', { p_desde: '2024-03-16', p_hasta: '2024-03-15' }), /Rango/);
    assert.ok(co.compra_id);
  });
});
