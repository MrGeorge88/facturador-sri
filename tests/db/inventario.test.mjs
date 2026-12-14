import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num } from './ayuda.mjs';

test('conteo con una venta entre el conteo y la aplicación', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 1, stock: 10 });
    const b = await t.producto({ precio: 1, stock: 5 });
    const c = await t.producto({ precio: 1, stock: 3 });
    await t.como('cajero');
    await t.falla(() => t.rpc('conteo_abrir', { p_nombre: 'Percha 1' }), /Solo el propietario/);
    await t.como('propietario');
    const { conteo_id } = await t.rpc('conteo_abrir', { p_nombre: 'Percha 1' });

    await t.como('cajero');
    await t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: a, p_contado: 7 });   // faltan 3
    await t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: b, p_contado: 4 });
    await t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: b, p_contado: 6 });   // recontado: sobra 1
    await t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: c, p_contado: 3 });   // igual
    await t.falla(() => t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: c, p_contado: -1 }), /negativa/);
    // El cajero no lee stock_sistema de la tabla (ver integracion.test.mjs); quien revisa, por la vista.
    await t.como('propietario');
    const it = await t.q('select producto_id, contado, stock_sistema from public.v_conteo_items where conteo_id = $1 order by producto_id', [conteo_id]);
    await t.como('cajero');
    assert.deepEqual(it.map((x) => [num(x.contado), num(x.stock_sistema)]), [[7, 10], [6, 5], [3, 3]]);

    // venta de 2 de "a" después de contar
    await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 2, precio_unit: 1 }],
      pagos: [{ metodo: 'efectivo', monto: 2.3 }] } });
    assert.equal(await t.stock(a), 8);

    await t.falla(() => t.rpc('conteo_aplicar', { p_conteo_id: conteo_id }), /Solo el propietario/);
    await t.como('propietario');
    const r = await t.rpc('conteo_aplicar', { p_conteo_id: conteo_id });
    assert.deepEqual(r, { ajustados: 2, sin_cambio: 1 });
    assert.equal(await t.stock(a), 5, '8 + (7 − 10): no pisa la venta');
    assert.equal(await t.stock(b), 6);
    assert.equal(await t.stock(c), 3);
    const movs = await t.sql(`select producto_id, cantidad, stock_despues from public.movimientos
                              where tipo = 'conteo' and ref_id = $1 order by producto_id`, [conteo_id]);
    assert.deepEqual(movs.map((m) => [num(m.cantidad), num(m.stock_despues)]), [[-3, 5], [1, 6]]);
    await t.falla(() => t.rpc('conteo_aplicar', { p_conteo_id: conteo_id }), /ya fue aplicado/);
    await t.como('cajero');
    await t.falla(() => t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: a, p_contado: 1 }), /no está abierto/);
  });
});

test('conteo_descartar y stock_ajustar', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 1, stock: 10 });
    await t.como('propietario');
    const { conteo_id } = await t.rpc('conteo_abrir', { p_nombre: 'Bodega' });
    await t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: a, p_contado: 1 });
    await t.rpc('conteo_descartar', { p_conteo_id: conteo_id });
    await t.falla(() => t.rpc('conteo_aplicar', { p_conteo_id: conteo_id }), /ya fue descartado/);
    assert.equal(await t.stock(a), 10);

    await t.rpc('stock_ajustar', { p_producto_id: a, p_nuevo_stock: 12.5, p_nota: 'Llegó sin factura' });
    assert.equal(await t.stock(a), 12.5);
    const m = await t.sql(`select cantidad, stock_despues, nota from public.movimientos where producto_id = $1 and tipo = 'ajuste'`, [a]);
    assert.deepEqual(m.map((x) => [num(x.cantidad), num(x.stock_despues), x.nota]), [[2.5, 12.5, 'Llegó sin factura']]);
    await t.rpc('stock_ajustar', { p_producto_id: a, p_nuevo_stock: 12.5, p_nota: null });
    assert.equal((await t.sql(`select count(*)::int n from public.movimientos where producto_id = $1 and tipo = 'ajuste'`, [a]))[0].n, 1);
  });
});
