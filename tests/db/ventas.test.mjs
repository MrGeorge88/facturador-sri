import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num } from './ayuda.mjs';

const efectivo = (monto) => [{ metodo: 'efectivo', monto }];

test('venta_crear: totales, IVA por tarifa, stock, kardex, secuencial, estadísticas', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10.3333, iva_pct: 15, stock: 10, costo_ultimo: 6, costo_promedio: 5.5,
      vendido_anio: 7, ultima_venta: '2025-12-30' });                 // año anterior => reinicia
    const b = await t.producto({ precio: 4.5, iva_pct: 0, stock: 3, vendido_anio: 2, ultima_venta: new Date().toISOString().slice(0, 10) });
    const c = await t.producto({ precio: 0.006, iva_pct: 15, unidad: 'CM', stock: 1000, costo_promedio: 0.003 }); // sin costo_ultimo
    const cli = await t.cliente();
    const antes = num((await t.sql('select secuencial_factura s from public.config for update'))[0].s);

    await t.como('cajero');
    // a: 3 × 10.3333 − 1.00 = 29.9999 → 30.00 ; c: 250 cm × 0.006 = 1.50 ; b: 2 × 4.5 = 9.00 (IVA 0)
    // base 15% = 31.50 → IVA 4.725 → 4.73 ; total = 31.50 + 9.00 + 4.73 = 45.23
    await t.config({ descuento_max_cajero: 10 });
    const r = await t.rpc('venta_crear', { p: {
      cliente_id: cli,
      items: [
        { producto_id: a, cantidad: 3, precio_unit: 10.3333, descuento: 1 },
        { producto_id: c, cantidad: 250, precio_unit: 0.006 },
        { producto_id: b, cantidad: 2, precio_unit: 4.5 },
      ],
      pagos: [{ metodo: 'efectivo', monto: 40 }, { metodo: 'tarjeta', monto: 5.23 }],
    } });
    assert.equal(num(r.total), 45.23);
    assert.equal(r.ganancia, undefined);
    const v = (await t.q('select * from public.ventas where id = $1', [r.venta_id]))[0];
    assert.equal(num(v.subtotal_iva), 31.5);
    assert.equal(num(v.subtotal_0), 9);
    assert.equal(num(v.iva), 4.73);
    assert.equal(num(v.descuento), 1);
    assert.equal(v.estado, 'emitida');
    assert.equal(v.sri_estado, 'pendiente');
    assert.equal(v.numero, `001-102-${String(antes + 1).padStart(9, '0')}`);
    assert.equal(r.numero, v.numero);
    assert.equal(num(v.cliente_id), cli);
    const items = await t.q('select * from public.venta_items where venta_id = $1 order by id', [r.venta_id]);
    assert.deepEqual(items.map((i) => num(i.total)), [30, 1.5, 9]);

    assert.equal(await t.stock(a), 7);
    assert.equal(await t.stock(b), 1);
    assert.equal(await t.stock(c), 750);
    const movs = await t.sql(`select producto_id, tipo, cantidad, stock_despues, ref_tabla, ref_id from public.movimientos
                              where ref_tabla = 'ventas' and ref_id = $1 order by producto_id`, [r.venta_id]);
    assert.equal(movs.length, 3);
    assert.ok(movs.every((m) => m.tipo === 'venta' && num(m.cantidad) < 0));
    assert.equal(num(movs.find((m) => num(m.producto_id) === a).stock_despues), 7);

    const costos = await t.sql(`select vi.producto_id, c.costo_unit from public.venta_item_costos c
      join public.venta_items vi on vi.id = c.venta_item_id where vi.venta_id = $1`, [r.venta_id]);
    const costo = (pid) => costos.find((x) => num(x.producto_id) === pid)?.costo_unit;
    assert.equal(num(costo(a)), 6);         // costo_ultimo
    assert.equal(num(costo(c)), 0.003);     // promedio si no hay último
    assert.equal(costo(b), null);           // sin costos

    const pa = (await t.sql('select vendido_anio, ultima_venta::text u from public.productos where id = $1', [a]))[0];
    assert.equal(num(pa.vendido_anio), 3, 'reinicia en año nuevo');
    const pb = (await t.sql('select vendido_anio from public.productos where id = $1', [b]))[0];
    assert.equal(num(pb.vendido_anio), 4, 'acumula en el mismo año');
    const hoy = (await t.sql(`select (now() at time zone 'America/Guayaquil')::date::text h`))[0].h;
    assert.equal(pa.u, hoy);

    // el propietario sí recibe ganancia: (10 − 6) × 1 = 4.00
    await t.como('propietario');
    const r2 = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }],
      pagos: efectivo(11.5) } });
    assert.equal(num(r2.ganancia), 4);
    assert.equal(r2.numero, `001-102-${String(antes + 2).padStart(9, '0')}`);
    const cf = (await t.q('select cliente_id, cliente_identificacion, cliente_nombre from public.ventas where id = $1', [r2.venta_id]))[0];
    assert.deepEqual([cf.cliente_id, cf.cliente_identificacion, cf.cliente_nombre], [null, '9999999999999', 'CONSUMIDOR FINAL']);
  });
});

test('venta_crear con cliente nuevo lo crea (y valida la cédula)', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 100 });
    await t.como('cajero');
    await t.falla(() => t.rpc('venta_crear', { p: { cliente: { identificacion: '1712345676', nombre: 'MALO' },
      items: [{ producto_id: a, cantidad: 1, precio_unit: 100 }], pagos: efectivo(115) } }), /cédula 1712345676 no es válida/);
    const r = await t.rpc('venta_crear', { p: { cliente: { identificacion: '1712345675', nombre: 'JUAN PEREZ', email: 'j@x.ec' },
      items: [{ producto_id: a, cantidad: 1, precio_unit: 100 }], pagos: efectivo(115) } });
    const v = (await t.q('select cliente_identificacion, cliente_nombre, cliente_email from public.ventas where id = $1', [r.venta_id]))[0];
    assert.deepEqual(v, { cliente_identificacion: '1712345675', cliente_nombre: 'JUAN PEREZ', cliente_email: 'j@x.ec' });
    assert.equal((await t.q(`select tipo_id from public.clientes where identificacion = '1712345675'`))[0].tipo_id, 'cedula');
  });
});

test('consumidor final: máximo $50, y exige confirmación', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 43.48 });   // 43.48 × 1.15 = 50.00
    const b = await t.producto({ precio: 43.49 });   // 50.01
    await t.como('cajero');
    const ok = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 43.48 }],
      pagos: efectivo(50) } });
    assert.equal(num(ok.total), 50);
    await t.falla(() => t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: b, cantidad: 1, precio_unit: 43.49 }],
      pagos: efectivo(50.01) } }), /consumidor final no se puede facturar más de \$50/);
    await t.falla(() => t.rpc('venta_crear', { p: { items: [{ producto_id: a, cantidad: 1, precio_unit: 43.48 }],
      pagos: efectivo(50) } }), /Falta el cliente o confirmar/);
    const cli = await t.cliente();
    await t.falla(() => t.rpc('venta_crear', { p: { consumidor_final: true, cliente_id: cli,
      items: [{ producto_id: a, cantidad: 1, precio_unit: 43.48 }], pagos: efectivo(50) } }), /no ambos/);
    await t.como('propietario');
    await t.falla(() => t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 43.48 }],
      pagos: [{ metodo: 'credito', monto: 50 }] } }), /crédito necesita un cliente/);
  });
});

test('cajero: piso de precio con descuento_max_cajero y oferta; el propietario vende a cualquier precio', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 20 });
    const o = await t.producto({ precio: 20, precio_oferta: 15 });
    await t.config({ descuento_max_cajero: 10 });   // piso a = 18, piso o = 13.50
    await t.como('cajero');
    const venta = (pid, precio, descuento = 0, cantidad = 1) => t.rpc('venta_crear', { p: { consumidor_final: true,
      items: [{ producto_id: pid, cantidad, precio_unit: precio, descuento }],
      pagos: efectivo(Math.round((Math.round((cantidad * precio - descuento) * 100) / 100) * 1.15 * 100) / 100) } });
    await venta(a, 18);
    await t.falla(() => venta(a, 17.99), /Precio por debajo de lo permitido/);
    // el descuento de línea cuenta: 2 × 20 − 4.01 = 35.99 < 36
    await t.falla(() => venta(a, 20, 4.01, 2), /Precio por debajo de lo permitido/);
    await venta(a, 20, 4, 2);
    await venta(o, 13.5);
    await t.falla(() => venta(o, 13.49), /Precio por debajo de lo permitido/);
    await t.config({ descuento_max_cajero: 0 });
    await t.falla(() => venta(a, 19.99), /Precio por debajo/);
    await t.como('propietario');
    const r = await venta(a, 1);
    assert.equal(num(r.total), 1.15);
  });
});

test('pagos deben cuadrar con el total (tolerancia 0,01); crédito completa el saldo', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10 });  // total 11.50
    const cli = await t.cliente();
    await t.config({ cajero_puede_fiar: true });   // ver seguridad2: por defecto el cajero no fía
    await t.como('cajero');
    const p = (pagos) => t.rpc('venta_crear', { p: { cliente_id: cli, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }], pagos } });
    await t.falla(() => p(efectivo(11)), /no cuadran/);
    await t.falla(() => p(efectivo(11.52)), /no cuadran/);
    await t.falla(() => p([]), /no cuadran/);
    await t.falla(() => p([{ metodo: 'cheque', monto: 11.5 }]), /Forma de pago no válida/);
    await t.falla(() => p([{ metodo: 'efectivo', monto: -1 }, { metodo: 'efectivo', monto: 12.5 }]), /mayor que cero/);
    await p(efectivo(11.51));
    await p([{ metodo: 'transferencia', monto: 5 }, { metodo: 'tarjeta', monto: 6.5 }]);
    const r = await p([{ metodo: 'efectivo', monto: 4 }, { metodo: 'credito', monto: 0 }]);
    const v = (await t.q('select pagos from public.ventas where id = $1', [r.venta_id]))[0];
    assert.deepEqual(v.pagos, [{ metodo: 'efectivo', monto: 4 }, { metodo: 'credito', monto: 7.5 }]);
    await t.falla(() => p([{ metodo: 'efectivo', monto: 12 }, { metodo: 'credito', monto: 0 }]), /superan el total/);
  });
});

test('regla de stock negativo, en ambos sentidos', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 1, stock: 2 });
    await t.como('cajero');
    const vender = (cant) => t.rpc('venta_crear', { p: { consumidor_final: true,
      items: [{ producto_id: a, cantidad: cant, precio_unit: 1 }], pagos: efectivo(Math.round(cant * 1.15 * 100) / 100) } });
    await t.config({ permitir_stock_negativo: false });
    const msg = await t.falla(() => vender(3), /Stock insuficiente/);
    assert.match(msg, /T-/);  // lleva el código
    // dos líneas del mismo artículo suman
    await t.falla(() => t.rpc('venta_crear', { p: { consumidor_final: true,
      items: [{ producto_id: a, cantidad: 1, precio_unit: 1 }, { producto_id: a, cantidad: 2, precio_unit: 1 }],
      pagos: efectivo(3.45) } }), /Stock insuficiente/);
    await vender(2);
    assert.equal(await t.stock(a), 0);
    await t.config({ permitir_stock_negativo: true });
    await vender(3);
    assert.equal(await t.stock(a), -3);
  });
});

test('validaciones de ítems', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 1 });
    const inactivo = await t.producto({ precio: 1, activo: false });
    await t.como('propietario');
    const v = (items) => t.rpc('venta_crear', { p: { consumidor_final: true, items, pagos: efectivo(1.15) } });
    await t.falla(() => v([]), /no tiene artículos/);
    await t.falla(() => v([{ producto_id: 999999, cantidad: 1, precio_unit: 1 }]), /no existe/);
    await t.falla(() => v([{ producto_id: a, cantidad: 0, precio_unit: 1 }]), /Cantidad inválida/);
    await t.falla(() => v([{ producto_id: a, cantidad: 1, precio_unit: -1 }]), /Precio inválido/);
    await t.falla(() => v([{ producto_id: a, cantidad: 1, precio_unit: 1, descuento: 2 }]), /Descuento inválido/);
    await t.falla(() => v([{ producto_id: inactivo, cantidad: 1, precio_unit: 1 }]), /desactivado/);
    await t.falla(() => t.rpc('venta_crear', { p: { consumidor_final: true, cuenta_id: 1,
      items: [{ producto_id: a, cantidad: 1, precio_unit: 1 }], pagos: efectivo(1.15) } }), /cerrar cuenta/);
  });
});

test('venta_anular: devuelve stock; reglas del SRI', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 5 });
    const cli = await t.cliente();
    await t.como('propietario');
    const vender = (extra) => t.rpc('venta_crear', { p: { ...extra, items: [{ producto_id: a, cantidad: 2, precio_unit: 10 }],
      pagos: efectivo(23) } });
    const v1 = await vender({ cliente_id: cli });
    assert.equal(await t.stock(a), 3);
    await t.como('cajero');
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v1.venta_id, p_motivo: 'x' }), /Solo el propietario/);
    await t.como('propietario');
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v1.venta_id, p_motivo: ' ' }), /motivo/);
    assert.deepEqual(await t.rpc('venta_anular', { p_venta_id: v1.venta_id, p_motivo: 'Error de digitación' }), { ok: true });
    assert.equal(await t.stock(a), 5);
    const mov = await t.sql(`select tipo, cantidad from public.movimientos where ref_tabla = 'ventas' and ref_id = $1 and tipo = 'anulacion'`, [v1.venta_id]);
    assert.equal(num(mov[0].cantidad), 2);
    const est = (await t.q('select estado, anulada_motivo, anulada_por from public.ventas where id = $1', [v1.venta_id]))[0];
    assert.equal(est.estado, 'anulada');
    assert.ok(est.anulada_por);
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v1.venta_id, p_motivo: 'otra vez' }), /ya está anulada/);

    // consumidor final autorizado: bloqueado
    const v2 = await vender({ consumidor_final: true });
    await t.sql(`update public.ventas set sri_estado = 'autorizada' where id = $1`, [v2.venta_id]);
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v2.venta_id, p_motivo: 'x' }), /consumidor final autorizada/);
    // consumidor final pendiente (no enviada): se puede
    const v3 = await vender({ consumidor_final: true });
    await t.rpc('venta_anular', { p_venta_id: v3.venta_id, p_motivo: 'x' });

    // con cliente, autorizada hace dos meses: fuera de plazo
    const v4 = await vender({ cliente_id: cli });
    await t.sql(`update public.ventas set sri_estado = 'autorizada', fecha = now() - interval '62 days' where id = $1`, [v4.venta_id]);
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v4.venta_id, p_motivo: 'x' }), /plazo del SRI/);
    // con cliente, autorizada hoy: se puede
    const v5 = await vender({ cliente_id: cli });
    await t.sql(`update public.ventas set sri_estado = 'autorizada' where id = $1`, [v5.venta_id]);
    await t.rpc('venta_anular', { p_venta_id: v5.venta_id, p_motivo: 'x' });
    // con nota de crédito: no
    const v6 = await vender({ cliente_id: cli });
    await t.autorizar(v6.venta_id);
    const items = await t.q('select id from public.venta_items where venta_id = $1', [v6.venta_id]);
    await t.rpc('nc_crear', { p: { venta_id: v6.venta_id, motivo: 'dev', items: [{ venta_item_id: items[0].id, cantidad: 1, devuelve_stock: true }] } });
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v6.venta_id, p_motivo: 'x' }), /notas de crédito/);
  });
});

test('nc_crear: devoluciones parciales, tope, stock opcional, consumidor final', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 10 });
    const b = await t.producto({ precio: 5, stock: 10, iva_pct: 0 });
    const cli = await t.cliente();
    await t.como('propietario');
    // a: 3 × 10 − 1.50 = 28.50 ; b: 2 × 5 = 10 ; IVA 4.28 ; total 42.78
    const v = await t.rpc('venta_crear', { p: { cliente_id: cli, items: [
      { producto_id: a, cantidad: 3, precio_unit: 10, descuento: 1.5 }, { producto_id: b, cantidad: 2, precio_unit: 5 }],
    pagos: efectivo(42.78) } });
    const [ia, ib] = await t.q('select id from public.venta_items where venta_id = $1 order by id', [v.venta_id]);
    await t.autorizar(v.venta_id);
    const antesNc = num((await t.sql('select secuencial_nc s from public.config for update'))[0].s);

    await t.como('cajero');
    await t.falla(() => t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'x', items: [{ venta_item_id: ia.id, cantidad: 1 }] } }),
      /Solo el propietario/);
    await t.como('propietario');
    // 1 de a con devolución de stock: 10 − 0.50 = 9.50 ; IVA 1.43 ; total 10.93
    const n1 = await t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'Garantía', items: [
      { venta_item_id: ia.id, cantidad: 1, devuelve_stock: true }] } });
    assert.equal(num(n1.total), 10.93);
    assert.equal(n1.numero, `001-102-${String(antesNc + 1).padStart(9, '0')}`);
    assert.equal(await t.stock(a), 8);
    // 2 de b sin devolver stock (dañado)
    await t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'Dañado', items: [{ venta_item_id: ib.id, cantidad: 2, devuelve_stock: false }] } });
    assert.equal(await t.stock(b), 8);
    // más de lo que queda de a (quedan 2)
    await t.falla(() => t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'x', items: [{ venta_item_id: ia.id, cantidad: 3 }] } }),
      /No se puede devolver 3/);
    // mismo ítem dos veces en una nota, sumando más de lo que queda
    await t.falla(() => t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'x', items: [
      { venta_item_id: ia.id, cantidad: 1.5 }, { venta_item_id: ia.id, cantidad: 1 }] } }), /No se puede devolver/);
    await t.falla(() => t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'x', items: [{ venta_item_id: ib.id, cantidad: 0.01 }] } }),
      /No se puede devolver/);
    // el resto de a: descuento restante 1.00 => 2 × 10 − 1.00 = 19.00
    const n3 = await t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'Resto', items: [{ venta_item_id: ia.id, cantidad: 2 }] } });
    const totDesc = await t.q('select sum(descuento) d from public.nc_items where venta_item_id = $1', [ia.id]);
    assert.equal(num(totDesc[0].d), 1.5, 'el descuento devuelto suma el original');
    assert.equal(num(n3.total), 21.85);
    const mov = await t.sql(`select count(*)::int n from public.movimientos where ref_tabla = 'notas_credito' and tipo = 'devolucion'
                             and ref_id in ($1, $2)`, [n1.nc_id, n3.nc_id]);
    assert.equal(mov[0].n, 2);

    // item de otra venta / consumidor final
    const cf = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }], pagos: efectivo(11.5) } });
    const [icf] = await t.q('select id from public.venta_items where venta_id = $1', [cf.venta_id]);
    await t.autorizar(cf.venta_id);
    await t.falla(() => t.rpc('nc_crear', { p: { venta_id: cf.venta_id, motivo: 'x', items: [{ venta_item_id: icf.id, cantidad: 1 }] } }),
      /consumidor final/);
    await t.falla(() => t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'x', items: [{ venta_item_id: icf.id, cantidad: 1 }] } }),
      /no pertenece/);
  });
});

test('venta_marcar_sri: solo service_role', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 1 });
    await t.como('propietario');
    const v = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 1 }], pagos: efectivo(1.15) } });
    await t.falla(() => t.rpc('venta_marcar_sri', { p_venta_id: v.venta_id, p_estado: 'autorizada', p_clave: '1', p_mensaje: null }), /permission denied/);
    await t.sql(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
    await t.conexion.query('set local role service_role');
    await t.rpc('venta_marcar_sri', { p_venta_id: v.venta_id, p_estado: 'autorizada', p_clave: '1411202601171111111000110011020000000011234567811', p_mensaje: 'AUTORIZADO' });
    const r = (await t.q('select sri_estado, clave_acceso, sri_autorizada_en from public.ventas where id = $1', [v.venta_id]))[0];
    assert.equal(r.sri_estado, 'autorizada');
    assert.ok(r.sri_autorizada_en);
    await t.falla(() => t.rpc('venta_marcar_sri', { p_venta_id: v.venta_id, p_estado: 'otra', p_clave: null, p_mensaje: null }), /inválido/);
  });
});
