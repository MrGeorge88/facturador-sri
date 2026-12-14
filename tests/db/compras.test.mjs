import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num } from './ayuda.mjs';

const compra = (items, extra = {}) => ({ p: {
  proveedor: { ruc: '1793333338001', nombre: 'IMPORTADORA ANDINA' }, numero_factura: `001-001-${Math.floor(Math.random() * 1e9)}`,
  fecha: '2026-11-10', origen: 'manual', items, ...extra } });

test('compra_ingresar: stock, último, promedio ponderado, equivalencias, totales', async () => {
  await enTransaccion(async (t) => {
    // stock 10 a promedio 5 ; compra 10 a 6 => promedio 5.5
    const a = await t.producto({ precio: 20, stock: 10, costo_ultimo: 5, costo_promedio: 5 });
    // stock negativo: cuenta como 0 => promedio = costo nuevo
    const b = await t.producto({ precio: 20, stock: -3, costo_ultimo: 4, costo_promedio: 4 });
    // sin costo previo
    const c = await t.producto({ precio: 9, stock: 0, iva_pct: 0 });
    await t.como('propietario');
    const r = await t.rpc('compra_ingresar', compra([
      { producto_id: a, codigo_proveedor: 'AND-1', descripcion: 'FILTRO', cantidad: 10, costo_unit: 6, iva_pct: 15 },
      { producto_id: b, descripcion: 'ZAPATAS', cantidad: 2, costo_unit: 7, iva_pct: 15 },
      { producto_id: c, descripcion: 'GRASA', cantidad: 4, costo_unit: 2.5, iva_pct: 0 },
      { producto_id: null, codigo_proveedor: 'XX-9', descripcion: 'SIN EMPAREJAR', cantidad: 1, costo_unit: 3, iva_pct: 15 },
    ], { clave_acceso: '1011202601179333333800120010010000000011234567811' }));
    assert.deepEqual([await t.stock(a), await t.stock(b), await t.stock(c)], [20, -1, 4]);
    const cost = async (id) => (await t.q('select * from public.producto_costos where producto_id = $1', [id]))[0];
    const ca = await cost(a);
    assert.deepEqual([num(ca.costo_ultimo), num(ca.costo_promedio), ca.confiable, ca.fuente, ca.ultimo_proveedor],
      [6, 5.5, true, 'compra', 'IMPORTADORA ANDINA']);
    assert.equal(ca.ultima_compra.toISOString().slice(0, 10), '2026-11-10');
    const cb = await cost(b);
    assert.deepEqual([num(cb.costo_ultimo), num(cb.costo_promedio)], [7, 7]);
    const cc = await cost(c);
    assert.deepEqual([num(cc.costo_ultimo), num(cc.costo_promedio)], [2.5, 2.5]);

    const co = (await t.q('select * from public.compras where id = $1', [r.compra_id]))[0];
    // bases: 15% = 60 + 14 + 3 = 77 ; 0% = 10 ; IVA 11.55 ; total 98.55
    assert.deepEqual([num(co.subtotal), num(co.iva), num(co.total)], [87, 11.55, 98.55]);
    const items = await t.q('select producto_id, atipico from public.compra_items where compra_id = $1 order by id', [r.compra_id]);
    assert.equal(items.length, 4);
    assert.equal(items.filter((i) => i.producto_id === null).length, 1);
    const movs = await t.sql(`select count(*)::int n from public.movimientos where tipo = 'compra' and ref_id = $1`, [r.compra_id]);
    assert.equal(movs[0].n, 3);

    // la equivalencia empareja la próxima factura sin producto_id
    const eq = await t.q(`select producto_id from public.producto_equivalencias where codigo_proveedor = 'AND-1'`);
    assert.equal(num(eq[0].producto_id), a);
    await t.rpc('compra_ingresar', compra([{ producto_id: null, codigo_proveedor: 'AND-1', descripcion: 'FILTRO', cantidad: 5, costo_unit: 6.6, iva_pct: 15 }]));
    assert.equal(await t.stock(a), 25);
    const ca2 = await cost(a);
    // (20 × 5.5 + 5 × 6.6) / 25 = 5.72
    assert.deepEqual([num(ca2.costo_ultimo), num(ca2.costo_promedio)], [6.6, 5.72]);

    // historial (vista)
    const hist = await t.q('select * from public.v_producto_compras where producto_id = $1 order by compra_item_id', [a]);
    assert.equal(hist.length, 2);
    assert.equal(hist[0].proveedor, 'IMPORTADORA ANDINA');
  });
});

test('compra_ingresar: duplicados rechazados', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 20, stock: 0 });
    await t.como('propietario');
    const clave = '1011202601179333333800120010010000000021234567816';
    const item = [{ producto_id: a, cantidad: 1, costo_unit: 5, iva_pct: 15 }];
    await t.rpc('compra_ingresar', compra(item, { clave_acceso: clave, numero_factura: '001-001-77' }));
    await t.falla(() => t.rpc('compra_ingresar', compra(item, { clave_acceso: clave, numero_factura: '001-001-78' })), /ya fue ingresada/);
    await t.falla(() => t.rpc('compra_ingresar', compra(item, { numero_factura: '001-001-77' })), /ya fue ingresada/);
    assert.equal(await t.stock(a), 1);
    await t.falla(() => t.rpc('compra_ingresar', compra([])), /no tiene artículos/);
    await t.falla(() => t.rpc('compra_ingresar', compra(item, { origen: 'kohinor' })), /Origen/);
    await t.falla(() => t.rpc('compra_ingresar', compra([{ producto_id: a, cantidad: 0, costo_unit: 5 }])), /Cantidad inválida/);
  });
});

test('compra_ingresar: atípicos no tocan costos; alertas de margen con precio sugerido', async () => {
  await enTransaccion(async (t) => {
    await t.config({ margen_defecto: 35 });
    const caro = await t.producto({ precio: 20, stock: 1, costo_ultimo: 5, costo_promedio: 5 });     // 16 > 3×5
    const barato = await t.producto({ precio: 20, stock: 1, costo_ultimo: 5, costo_promedio: 5 });   // 1 < 5/3
    const sobrePrecio = await t.producto({ precio: 4, stock: 1 });                                     // costo 4.5 > precio
    const margenBajo = await t.producto({ precio: 10, stock: 1, costo_ultimo: 6, costo_promedio: 6 }); // 7 → margen 30%
    const margenOk = await t.producto({ precio: 10, stock: 1, costo_ultimo: 6, costo_promedio: 6 });   // 6 → 40%
    const sinPrecio = await t.producto({ precio: 0, stock: 0 });
    const estimado = await t.producto({ precio: 100, stock: 5, costo_ultimo: 1, costo_promedio: 1, confiable: false }); // no confiable: no es atípico
    await t.como('propietario');
    const r = await t.rpc('compra_ingresar', compra([
      { producto_id: caro, cantidad: 1, costo_unit: 16, iva_pct: 15 },
      { producto_id: barato, cantidad: 1, costo_unit: 1, iva_pct: 15 },
      { producto_id: sobrePrecio, cantidad: 1, costo_unit: 4.5, iva_pct: 15 },
      { producto_id: margenBajo, cantidad: 1, costo_unit: 7, iva_pct: 15 },
      { producto_id: margenOk, cantidad: 1, costo_unit: 6, iva_pct: 15 },
      { producto_id: sinPrecio, cantidad: 1, costo_unit: 3, iva_pct: 15 },
      { producto_id: estimado, cantidad: 1, costo_unit: 50, iva_pct: 15 },
    ]));
    const al = Object.fromEntries(r.alertas.map((x) => [num(x.producto_id), x]));
    for (const id of [caro, barato, sobrePrecio]) {
      assert.equal(al[id].atipico, true);
      assert.equal(al[id].margen_ahora, null);
    }
    assert.equal(num(al[caro].costo_antes), 5);
    assert.equal(num(al[caro].costo_nuevo), 16);
    const pc = (await t.q('select costo_ultimo, costo_promedio from public.producto_costos where producto_id = $1', [caro]))[0];
    assert.deepEqual([num(pc.costo_ultimo), num(pc.costo_promedio)], [5, 5], 'atípico no toca costos');
    assert.equal(await t.stock(caro), 2, 'pero sí el stock');
    const ci = await t.sql('select producto_id, atipico from public.compra_items where compra_id = $1', [r.compra_id]);
    assert.deepEqual(ci.filter((x) => x.atipico).map((x) => num(x.producto_id)).sort(), [caro, barato, sobrePrecio].sort());

    assert.equal(num(al[margenBajo].margen_ahora), 30);
    assert.equal(num(al[margenBajo].precio_sugerido), 10.7692);   // 7 / 0.65
    assert.equal(al[margenBajo].atipico, false);
    assert.equal(al[margenOk], undefined);
    assert.equal(al[sinPrecio].margen_ahora, null);
    assert.equal(num(al[sinPrecio].precio_sugerido), 4.6154);
    assert.equal(al[estimado], undefined);
    const pe = (await t.q('select costo_promedio, confiable, fuente from public.producto_costos where producto_id = $1', [estimado]))[0];
    assert.deepEqual([num(pe.costo_promedio), pe.confiable, pe.fuente], [50, true, 'compra'], 'un estimado no se promedia');
  });
});
