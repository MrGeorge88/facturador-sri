// Brechas cerradas en 0010_integracion.sql: historial de Kohinor ligado, idempotencia de ventas,
// conteo a ciegas real y margen sin costos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { enTransaccion, nuevaConexion, num, USUARIOS } from './ayuda.mjs';

test('historial de compras de Kohinor: liga por código, respeta atípico/total/motivo, sin stock ni costos, idempotente', async () => {
  await enTransaccion(async (t) => {
    const pid = await t.producto({ codigo: 'KH-1', precio: 10, stock: 5, costo_ultimo: 4, costo_promedio: 4 });
    await t.como('propietario');
    const { importacion_id: id } = await t.rpc('importacion_abrir', { p_tipo: 'kohinor', p_archivo: 'compras.xls' });
    const compra = (num, items) => ({ proveedor: { ruc: '1793333338001', nombre: 'ANDINA' }, numero_factura: num, fecha: '2026-03-01', items });
    const lote = [
      compra('001-001-77', [
        // la librería dice que NO es atípica aunque supere el precio (precio viejo): manda la librería
        { codigo: 'KH-1', descripcion: 'Filtro', cantidad: 2, costo_unit: 11, iva_pct: 15, total: 21.9, atipico: false },
        { codigo: 'KH-1', descripcion: 'Filtro', cantidad: 1, costo_unit: 120, iva_pct: 15, total: 120, atipico: true, motivo_atipico: 'Costo 30 veces la mediana' },
        { codigo: 'NO-ESTA', descripcion: 'Otro', cantidad: 1, costo_unit: 1, iva_pct: 15, total: 1, atipico: false },
      ]),
    ];
    const r = await t.rpc('importar_compras_historial', { p_importacion_id: id, p: lote });
    assert.deepEqual(r, { compras: 1, items: 3, omitidas: 0, ligadas: 0 });
    assert.equal(await t.stock(pid), 5, 'sin efecto en stock');
    const pc = (await t.q('select costo_ultimo, costo_promedio, fuente from public.producto_costos where producto_id = $1', [pid]))[0];
    assert.deepEqual([num(pc.costo_ultimo), num(pc.costo_promedio), pc.fuente], [4, 4, 'manual'], 'sin efecto en costos');

    const h = await t.q(`select cantidad, costo_unit, total, atipico, motivo_atipico, origen from public.v_producto_compras
                         where producto_id = $1 order by compra_item_id`, [pid]);
    assert.deepEqual(h.map((x) => [num(x.cantidad), num(x.costo_unit), num(x.total), x.atipico, x.motivo_atipico, x.origen]), [
      [2, 11, 21.9, false, null, 'kohinor'],
      [1, 120, 120, true, 'Costo 30 veces la mediana', 'kohinor'],
    ]);

    // re-importar: no duplica
    const r2 = await t.rpc('importar_compras_historial', { p_importacion_id: id, p: lote });
    assert.deepEqual(r2, { compras: 0, items: 0, omitidas: 1, ligadas: 0 });
    assert.equal((await t.q(`select count(*)::int n from public.compra_items ci join public.compras c on c.id = ci.compra_id
                             where c.numero_factura = '001-001-77'`))[0].n, 3);

    // el producto que faltaba llega después: al re-importar se liga su línea
    const otro = await t.producto({ codigo: 'NO-ESTA', precio: 3 });
    await t.como('propietario');
    const r3 = await t.rpc('importar_compras_historial', { p_importacion_id: id, p: lote });
    assert.deepEqual(r3, { compras: 0, items: 0, omitidas: 1, ligadas: 1 });
    assert.equal((await t.q('select count(*)::int n from public.v_producto_compras where producto_id = $1', [otro]))[0].n, 1);

    // sin "atipico" en la carga se usa la regla de la base (costo > precio → atípico)
    const r4 = await t.rpc('importar_compras_historial', { p_importacion_id: id, p: [
      compra('001-001-78', [{ codigo: 'KH-1', descripcion: 'Filtro', cantidad: 1, costo_unit: 12, iva_pct: 15 }])] });
    assert.equal(r4.compras, 1);
    const [x] = await t.q(`select ci.atipico, ci.total from public.compra_items ci join public.compras c on c.id = ci.compra_id
                           where c.numero_factura = '001-001-78'`);
    assert.deepEqual([x.atipico, num(x.total)], [true, 12]);

    // el cajero no ve el historial
    await t.como('cajero');
    assert.equal((await t.q('select count(*)::int n from public.v_producto_compras'))[0].n, 0);
  });
});

const venta = (extra = {}) => ({ consumidor_final: true, items: [], pagos: [{ metodo: 'efectivo', monto: 11.5 }], ...extra });

test('venta_crear: la misma clave (idem) dos veces da una sola venta y el mismo resultado', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 10, costo_ultimo: 6 });
    await t.como('cajero');
    const idem = crypto.randomUUID();
    const p = venta({ idem, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }] });
    const r1 = await t.rpc('venta_crear', { p });
    const r2 = await t.rpc('venta_crear', { p });
    assert.equal(r1.repetida, undefined);
    assert.equal(r2.repetida, true);
    assert.deepEqual([r2.venta_id, r2.numero, num(r2.total)], [r1.venta_id, r1.numero, num(r1.total)]);
    assert.equal(r2.ganancia, undefined, 'el cajero no recibe ganancia ni en la repetición');
    assert.equal(await t.stock(a), 9, 'el stock se descontó una sola vez');
    assert.equal((await t.q('select count(*)::int n from public.ventas where idem = $1', [idem]))[0].n, 1);

    // otra clave = otra venta
    const r3 = await t.rpc('venta_crear', { p: { ...p, idem: crypto.randomUUID() } });
    assert.notEqual(r3.venta_id, r1.venta_id);
    // sin clave sigue funcionando
    const r4 = await t.rpc('venta_crear', { p: venta({ items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }] }) });
    assert.ok(r4.venta_id);
    await t.falla(() => t.rpc('venta_crear', { p: { ...p, idem: 'no-es-uuid' } }), /clave de la venta no es válida/);

    // el propietario recibe la misma ganancia
    await t.como('propietario');
    const idem2 = crypto.randomUUID();
    const q1 = await t.rpc('venta_crear', { p: { ...p, idem: idem2 } });
    const q2 = await t.rpc('venta_crear', { p: { ...p, idem: idem2 } });
    assert.deepEqual([num(q2.ganancia), q2.numero], [num(q1.ganancia), q1.numero]);
    assert.equal(num(q1.ganancia), 4);
  });
});

test('cuenta_cerrar con idem: el reintento devuelve la misma venta', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 10 });
    const cli = await t.cliente();
    await t.como('cajero');
    const { cuenta_id } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });
    await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 2, p_precio_unit: 10 });
    const idem = crypto.randomUUID();
    const pagos = [{ metodo: 'efectivo', monto: 23 }];
    const r1 = await t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: pagos, p_idem: idem });
    const r2 = await t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: pagos, p_idem: idem });
    assert.deepEqual([r2.venta_id, r2.numero, r2.repetida], [r1.venta_id, r1.numero, true]);
    // sin la clave, cerrar otra vez sigue siendo un error claro
    await t.falla(() => t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: pagos }), /no está abierta/);
    // la misma clave en otra cuenta no se acepta
    const { cuenta_id: otra } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });
    await t.rpc('cuenta_agregar', { p_cuenta_id: otra, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 });
    await t.falla(() => t.rpc('cuenta_cerrar', { p_cuenta_id: otra, p_pagos: [{ metodo: 'efectivo', monto: 11.5 }], p_idem: idem }), /ya se usó/);
    // la llamada de dos argumentos (sin clave) también funciona
    const r3 = await t.rpc('cuenta_cerrar', { p_cuenta_id: otra, p_pagos: [{ metodo: 'efectivo', monto: 11.5 }] });
    assert.ok(r3.venta_id);
  });
});

test('venta_crear: 6 reintentos simultáneos con la misma clave → una sola venta', async () => {
  const admin = await nuevaConexion();
  const [{ id: a }] = (await admin.query(`insert into public.productos (codigo, nombre, precio, stock)
    values ('IDEM-' || md5(random()::text), 'IDEMPOTENCIA', 10, 50) returning id`)).rows;
  const idem = crypto.randomUUID();
  const ids = new Set();
  try {
    const claims = JSON.stringify({ sub: USUARIOS.cajero, role: 'authenticated' });
    const conexiones = await Promise.all(Array.from({ length: 6 }, () => nuevaConexion()));
    const res = await Promise.all(conexiones.map(async (c) => {
      try {
        await c.query('begin');
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
        await c.query('set local role authenticated');
        const r = await c.query('select public.venta_crear($1::jsonb) r', [JSON.stringify(venta({ idem,
          items: [{ producto_id: Number(a), cantidad: 1, precio_unit: 10 }] }))]);
        await c.query('commit');
        return r.rows[0].r;
      } finally { await c.end(); }
    }));
    res.forEach((r) => ids.add(r.venta_id));
    assert.equal(ids.size, 1, 'todas devuelven la misma venta');
    assert.equal(res.filter((r) => r.repetida).length, 5);
    assert.equal(Number((await admin.query('select stock from public.productos where id = $1', [a])).rows[0].stock), 49);
  } finally {
    await admin.query('begin');
    await admin.query('select 1 from public.config where id = 1 for update');
    const v = [...ids];
    await admin.query('delete from public.venta_item_costos where venta_item_id in (select id from public.venta_items where venta_id = any($1))', [v]);
    await admin.query('delete from public.venta_items where venta_id = any($1)', [v]);
    await admin.query('delete from public.ventas where id = any($1)', [v]);
    await admin.query('delete from public.movimientos where producto_id = $1', [a]);
    await admin.query('delete from public.productos where id = $1', [a]);
    await admin.query(`update public.config set secuencial_factura =
      coalesce((select max(split_part(numero, '-', 3)::bigint) from public.ventas), 0) where id = 1`);
    await admin.query('commit');
    await admin.end();
  }
});

test('conteo a ciegas: columnas propias y stock_sistema oculto al cajero mientras está abierto', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ stock: 10, categoria: 'FRENOS' });
    await t.como('propietario');
    const { conteo_id: ciego } = await t.rpc('conteo_abrir', { p_nombre: '  Frenos  ', p_ciego: true, p_alcance: { cat: 'FRENOS' } });
    const { conteo_id: visto } = await t.rpc('conteo_abrir', { p_nombre: 'Percha 2', p_ciego: false });
    const { conteo_id: simple } = await t.rpc('conteo_abrir', { p_nombre: 'Por defecto' });
    const cs = await t.q('select id, nombre, ciego, alcance, n_items from public.v_conteos where id = any($1) order by id', [[ciego, visto, simple]]);
    assert.deepEqual(cs.map((c) => [c.nombre, c.ciego, c.alcance, c.n_items]),
      [['Frenos', true, { cat: 'FRENOS' }, 0], ['Percha 2', false, null, 0], ['Por defecto', true, null, 0]]);
    await t.falla(() => t.rpc('conteo_abrir', { p_nombre: 'X', p_alcance: '"texto"' }), /alcance/);

    await t.como('cajero');
    for (const c of [ciego, visto]) await t.rpc('conteo_registrar', { p_conteo_id: c, p_producto_id: a, p_contado: 7 });
    // tabla: la columna no se puede leer
    await t.falla(() => t.q('select stock_sistema from public.conteo_items where conteo_id = $1', [ciego]), /permission denied/);
    await t.falla(() => t.q('select * from public.conteo_items where conteo_id = $1', [ciego]), /permission denied/);
    assert.equal((await t.q('select contado from public.conteo_items where conteo_id = $1', [ciego]))[0].contado, '7.00');
    // vista: a ciegas → null; con stock a la vista → el número
    const vc = await t.q('select conteo_id, contado, stock_sistema from public.v_conteo_items where conteo_id = any($1) order by conteo_id', [[ciego, visto]]);
    assert.deepEqual(vc.map((x) => [num(x.contado), x.stock_sistema === null ? null : num(x.stock_sistema)]), [[7, null], [7, 10]]);
    assert.equal((await t.q('select n_items from public.v_conteos where id = $1', [ciego]))[0].n_items, 1);

    // quien revisa sí lo ve
    for (const rol of ['propietario', 'contadora']) {
      await t.como(rol);
      assert.equal(num((await t.q('select stock_sistema from public.v_conteo_items where conteo_id = $1', [ciego]))[0].stock_sistema), 10, rol);
    }
    // aplicado: ya no hay nada que esconder
    await t.como('propietario');
    await t.rpc('conteo_aplicar', { p_conteo_id: ciego });
    await t.como('cajero');
    assert.equal(num((await t.q('select stock_sistema from public.v_conteo_items where conteo_id = $1', [ciego]))[0].stock_sistema), 10);
    // usuario inactivo / anon: nada
    await t.como('inactivo');
    assert.equal((await t.q('select count(*)::int n from public.v_conteo_items'))[0].n, 0);
    await t.como('anon');
    await t.falla(() => t.q('select * from public.v_conteo_items'), /permission denied/);
  });
});

test('reporte_margen: las líneas sin costo no entran a ganancia ni margen', async () => {
  await enTransaccion(async (t) => {
    const con = await t.producto({ precio: 10, stock: 100, costo_ultimo: 6 });
    const sin = await t.producto({ precio: 10, stock: 100 });
    await t.como('propietario');
    const v = await t.rpc('venta_crear', { p: venta({ items: [{ producto_id: con, cantidad: 1, precio_unit: 10 }, { producto_id: sin, cantidad: 1, precio_unit: 10 }],
      consumidor_final: true, pagos: [{ metodo: 'efectivo', monto: 23 }] }) });
    // luego aparece el costo de "sin", y se vende otra vez: ese producto queda con una línea de cada tipo
    await t.rpc('costo_guardar', { p_producto_id: sin, p_costo: 5, p_confiable: true });
    await t.rpc('venta_crear', { p: venta({ items: [{ producto_id: sin, cantidad: 1, precio_unit: 10 }] }) });
    await t.sql(`update public.ventas set fecha = '2023-02-10 12:00-05' where id >= $1`, [v.venta_id]);
    const mg = await t.rpc('reporte_margen', { p_desde: '2023-02-01', p_hasta: '2023-02-28' });
    const m = Object.fromEntries(mg.map((x) => [num(x.producto_id), x]));
    assert.deepEqual([num(m[con].ganancia), num(m[con].margen), m[con].lineas_sin_costo], [4, 40, 0]);
    // sin: 2 unidades, venta 20; solo la segunda (10) tiene costo 5 → ganancia 5, margen 50 %, no 75 %
    assert.deepEqual([num(m[sin].unidades), num(m[sin].venta), num(m[sin].venta_con_costo), num(m[sin].venta_sin_costo),
      num(m[sin].costo), num(m[sin].ganancia), num(m[sin].margen), m[sin].lineas_sin_costo], [2, 20, 10, 10, 5, 5, 50, 1]);
    // un producto vendido solo sin costo: ganancia y margen null (no "100 %")
    const solo = await t.producto({ precio: 4, stock: 10 });
    await t.como('propietario');
    const v3 = await t.rpc('venta_crear', { p: venta({ items: [{ producto_id: solo, cantidad: 1, precio_unit: 4 }], pagos: [{ metodo: 'efectivo', monto: 4.6 }] }) });
    await t.sql(`update public.ventas set fecha = '2023-02-11 12:00-05' where id = $1`, [v3.venta_id]);
    const mg2 = await t.rpc('reporte_margen', { p_desde: '2023-02-01', p_hasta: '2023-02-28' });
    const s = mg2.find((x) => num(x.producto_id) === solo);
    assert.deepEqual([s.ganancia, s.margen, s.lineas_sin_costo, num(s.venta_sin_costo)], [null, null, 1, 4]);
    assert.equal(num(mg2[mg2.length - 1].producto_id), solo, 'los que no tienen ganancia calculable van al final');
  });
});
