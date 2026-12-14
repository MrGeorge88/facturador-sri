import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num } from './ayuda.mjs';

test('ciclo completo de una cuenta abierta', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 10, costo_ultimo: 6 });
    const b = await t.producto({ precio: 4, stock: 10, iva_pct: 0 });
    const cli = await t.cliente({ nombre: 'TALLER EL CHINO' });
    // Bloquea la numeración: ninguna otra prueba confirma ventas mientras medimos la caja
    await t.sql('select 1 from public.config where id = 1 for update');
    const hoy = (await t.sql(`select (now() at time zone 'America/Guayaquil')::date::text h`))[0].h;
    await t.como('propietario');
    const caja0 = await t.rpc('reporte_caja', { p_fecha: hoy });
    await t.como('cajero');
    const { cuenta_id } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: 'Placa PBA-1234' });
    await t.falla(() => t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null }), /ya tiene una cuenta abierta/);

    const i1 = await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 2, p_precio_unit: 10 });
    const i2 = await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: b, p_cantidad: 3, p_precio_unit: 4 });
    const i3 = await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 });
    assert.equal(await t.stock(a), 7, 'agregar descuenta stock');
    assert.equal(await t.stock(b), 7);
    const movCuenta = await t.sql(`select count(*)::int n from public.movimientos where tipo = 'cuenta' and producto_id = $1`, [a]);
    assert.equal(movCuenta[0].n, 2);

    // piso de precio del cajero también en cuentas
    await t.config({ descuento_max_cajero: 0 });
    await t.falla(() => t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 9 }),
      /Precio por debajo/);

    // quitar devuelve stock (una sola vez)
    await t.rpc('cuenta_quitar', { p_item_id: i3.item_id });
    assert.equal(await t.stock(a), 8);
    await t.falla(() => t.rpc('cuenta_quitar', { p_item_id: i3.item_id }), /ya fue quitado/);

    // totales: a 2×10 = 20 (IVA 3.00) + b 3×4 = 12 (IVA 0) = 35.00
    let vc = (await t.q('select * from public.v_cuentas where id = $1', [cuenta_id]))[0];
    assert.deepEqual([num(vc.n_items), num(vc.subtotal), num(vc.iva), num(vc.total), num(vc.saldo)], [2, 32, 3, 35, 35]);
    assert.equal(vc.cliente_nombre, 'TALLER EL CHINO');
    assert.equal(num(vc.dias_abierta), 0);

    // abonos
    const ab1 = await t.rpc('cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: 10, p_metodo: 'efectivo' });
    assert.equal(num(ab1.saldo), 25);
    const ab2 = await t.rpc('cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: 5.5, p_metodo: 'transferencia' });
    assert.equal(num(ab2.saldo), 19.5);
    await t.falla(() => t.rpc('cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: 19.52, p_metodo: 'efectivo' }), /supera el saldo/);
    await t.falla(() => t.rpc('cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: 1, p_metodo: 'credito' }), /no válida/);
    vc = (await t.q('select abonado, saldo from public.v_cuentas where id = $1', [cuenta_id]))[0];
    assert.deepEqual([num(vc.abonado), num(vc.saldo)], [15.5, 19.5]);

    // cerrar: pagos que no cuadran
    await t.falla(() => t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: [{ metodo: 'efectivo', monto: 19 }] }), /no cuadran/);
    const stockAntes = [await t.stock(a), await t.stock(b)];
    const movAntes = (await t.sql('select count(*)::int n from public.movimientos'))[0].n;
    const r = await t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: [{ metodo: 'tarjeta', monto: 19.5 }] });
    assert.equal(num(r.total), 35);
    assert.deepEqual([await t.stock(a), await t.stock(b)], stockAntes, 'cerrar no mueve stock');
    assert.equal((await t.sql('select count(*)::int n from public.movimientos'))[0].n, movAntes, 'cerrar no escribe kardex');

    const ventas = await t.q('select * from public.ventas where cuenta_id = $1', [cuenta_id]);
    assert.equal(ventas.length, 1, 'una sola venta');
    const v = ventas[0];
    assert.equal(num(v.cliente_id), cli);
    assert.deepEqual(v.pagos.map((x) => [x.metodo, x.monto, !!x.abono_id]),
      [['efectivo', 10, true], ['transferencia', 5.5, true], ['tarjeta', 19.5, false]]);
    const items = await t.q('select codigo, cantidad, precio_unit, total from public.venta_items where venta_id = $1 order by id', [v.id]);
    assert.equal(items.length, 2, 'solo ítems vigentes');
    const cuenta = (await t.q('select estado, venta_id from public.cuentas where id = $1', [cuenta_id]))[0];
    assert.equal(cuenta.estado, 'cerrada');
    assert.equal(num(cuenta.venta_id), num(v.id));
    const pa = (await t.sql('select vendido_anio from public.productos where id = $1', [a]))[0];
    assert.equal(num(pa.vendido_anio), 2, 'la estadística de venta se actualiza al cerrar');

    await t.falla(() => t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 }), /no está abierta/);
    await t.falla(() => t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: [] }), /no está abierta/);
    // ya se puede abrir otra para el mismo cliente
    await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });

    // caja: los abonos no se cuentan dos veces
    const caja = await t.rpc('reporte_caja', { p_fecha: hoy });
    const m0 = Object.fromEntries(caja0.por_metodo.map((x) => [x.metodo, num(x.monto)]));
    const m = Object.fromEntries(caja.por_metodo.map((x) => [x.metodo, Math.round((num(x.monto) - (m0[x.metodo] || 0)) * 100) / 100]));
    assert.deepEqual(Object.fromEntries(Object.entries(m).filter(([, x]) => x !== 0)), { efectivo: 10, transferencia: 5.5, tarjeta: 19.5 });
    assert.equal(Math.round((num(caja.total) - num(caja0.total)) * 100) / 100, 35);
  });
});

test('cuenta_quitar: el cajero solo quita lo suyo de hoy; cerrar vacía falla; abonos llegando al total', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 5 });
    const cli = await t.cliente();
    await t.como('propietario');
    const { cuenta_id } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });
    const deDueno = await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 });
    await t.como('cajero');
    await t.falla(() => t.rpc('cuenta_quitar', { p_item_id: deDueno.item_id }), /Solo puede quitar ítems que usted agregó hoy/);
    const mio = await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 });
    await t.sql(`update public.cuenta_items set fecha = now() - interval '2 days' where id = $1`, [mio.item_id]);
    await t.falla(() => t.rpc('cuenta_quitar', { p_item_id: mio.item_id }), /agregó hoy/);
    await t.como('propietario');
    await t.rpc('cuenta_quitar', { p_item_id: mio.item_id });
    await t.rpc('cuenta_quitar', { p_item_id: deDueno.item_id });
    await t.falla(() => t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: [] }), /no tiene artículos/);
    assert.equal(await t.stock(a), 5);

    await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 2, p_precio_unit: 10 });
    await t.rpc('cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: 23, p_metodo: 'efectivo' });
    const r = await t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: null });
    assert.equal(num(r.total), 23);
  });
});
