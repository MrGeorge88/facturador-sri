import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num } from './ayuda.mjs';

test('importar_productos: nuevos/cambiados/iguales, solo campos presentes, cambios y kardex', async () => {
  await enTransaccion(async (t) => {
    await t.sql(`insert into public.productos (codigo, nombre, alterno, aplicacion, precio, stock, unidad)
                 values ('IMP-1', 'FILTRO VIEJO', 'ALT-1', 'AVEO', 5, 10, 'UND'),
                        ('IMP-2', 'BUJIA', null, 'UNIVERSAL', 2, 4, 'UND')`);
    await t.como('propietario');
    const { importacion_id } = await t.rpc('importacion_abrir', { p_tipo: 'productos', p_archivo: 'articulos.xls' });
    const r = await t.rpc('importar_productos', { p_importacion_id: importacion_id, p: [
      { codigo: 'IMP-1', nombre: 'FILTRO NUEVO', precio: 5.5, stock: 8, costo_ultimo: 3.2, costo_fuente: 'kohinor' }, // cambia
      { codigo: 'IMP-2', nombre: 'BUJIA', aplicacion: null, alterno: '' },                                           // igual
      { codigo: 'IMP-3', nombre: 'NUEVO ARTICULO', precio: 1.25, stock: 3, unidad: 'CM', vendido_anio: 40,
        ultima_venta: '2026-10-01', costo_promedio: 0.8, costo_confiable: false },                                   // nuevo
      { codigo: '   ', nombre: 'SIN CODIGO' },                                                                         // ignorado
    ] });
    assert.deepEqual(r, { nuevos: 1, cambiados: 1, iguales: 1 });

    const p1 = (await t.q(`select * from public.productos where codigo = 'IMP-1'`))[0];
    assert.equal(p1.nombre, 'FILTRO NUEVO');
    assert.equal(p1.alterno, 'ALT-1', 'campo ausente no se pisa');
    assert.equal(p1.aplicacion, 'AVEO');
    assert.deepEqual([num(p1.precio), num(p1.stock)], [5.5, 8]);
    const p2 = (await t.q(`select * from public.productos where codigo = 'IMP-2'`))[0];
    assert.equal(p2.aplicacion, 'UNIVERSAL', 'null no pisa');
    const p3 = (await t.q(`select * from public.productos where codigo = 'IMP-3'`))[0];
    assert.deepEqual([p3.unidad, num(p3.stock), num(p3.vendido_anio), num(p3.iva_pct)], ['CM', 3, 40, 15]);

    const cambios = await t.q(`select clave, campo, antes, despues from public.importacion_cambios
                               where importacion_id = $1 order by clave, campo`, [importacion_id]);
    assert.deepEqual(cambios.filter((c) => c.clave === 'IMP-1').map((c) => [c.campo, c.antes, c.despues]), [
      ['costo_fuente', null, 'kohinor'], ['costo_ultimo', null, '3.2000'],
      ['nombre', 'FILTRO VIEJO', 'FILTRO NUEVO'], ['precio', '5.0000', '5.5000'], ['stock', '10.00', '8.00']]);
    assert.deepEqual(cambios.filter((c) => c.clave === 'IMP-3').map((c) => c.campo), ['nuevo']);
    assert.equal(cambios.filter((c) => c.clave === 'IMP-2').length, 0);

    const movs = await t.sql(`select pr.codigo, m.cantidad, m.stock_despues from public.movimientos m
      join public.productos pr on pr.id = m.producto_id where m.tipo = 'carga' and m.ref_id = $1 order by pr.codigo`, [importacion_id]);
    assert.deepEqual(movs.map((m) => [m.codigo, num(m.cantidad), num(m.stock_despues)]), [['IMP-1', -2, 8], ['IMP-3', 3, 3]]);

    const c1 = (await t.q(`select pc.* from public.producto_costos pc join public.productos p on p.id = pc.producto_id where p.codigo = 'IMP-1'`))[0];
    assert.deepEqual([num(c1.costo_ultimo), c1.costo_promedio, c1.confiable, c1.fuente], [3.2, null, true, 'kohinor']);
    const c3 = (await t.q(`select pc.* from public.producto_costos pc join public.productos p on p.id = pc.producto_id where p.codigo = 'IMP-3'`))[0];
    assert.deepEqual([num(c3.costo_promedio), c3.confiable, c3.fuente], [0.8, false, 'kohinor']);

    // repetir la misma carga: todo igual, sin kardex nuevo
    const r2 = await t.rpc('importar_productos', { p_importacion_id: importacion_id, p: [
      { codigo: 'IMP-1', nombre: 'FILTRO NUEVO', precio: 5.5, stock: 8, costo_ultimo: 3.2 },
      { codigo: 'IMP-3', costo_confiable: false } ] });
    assert.deepEqual(r2, { nuevos: 0, cambiados: 0, iguales: 2 });
    assert.equal((await t.sql(`select count(*)::int n from public.movimientos where tipo = 'carga' and ref_id = $1`, [importacion_id]))[0].n, 2);

    // errores
    await t.falla(() => t.rpc('importar_productos', { p_importacion_id: importacion_id, p: [{ codigo: 'IMP-9' }] }), /no trae nombre/);
    await t.falla(() => t.rpc('importar_productos', { p_importacion_id: importacion_id, p: [{ codigo: 'IMP-1', precio: -1 }] }), /inválidos/);
    await t.falla(() => t.rpc('importar_productos', { p_importacion_id: importacion_id,
      p: Array.from({ length: 1001 }, (_, i) => ({ codigo: `X${i}`, nombre: 'X' })) }), /Máximo 1.000/);
    await t.rpc('importacion_cerrar', { p_importacion_id: importacion_id, p_resumen: { ok: true } });
    await t.falla(() => t.rpc('importar_productos', { p_importacion_id: importacion_id, p: [] }), /cerrada/);
  });
});

test('importar_productos: 1.000 filas muy por debajo de 2 s (nuevas y luego cambiadas)', async () => {
  await enTransaccion(async (t) => {
    await t.como('propietario');
    const { importacion_id } = await t.rpc('importacion_abrir', { p_tipo: 'productos', p_archivo: 'grande.xls' });
    const filas = (k) => Array.from({ length: 1000 }, (_, i) => ({
      codigo: `GR-${String(i).padStart(5, '0')}`, nombre: `ARTICULO ${i} ${k}`, alterno: `ALT${i}`, aplicacion: 'UNIVERSAL',
      categoria: 'VARIOS', unidad: 'UND', precio: 1 + i / 100 + k, stock: i % 50 + k, costo_ultimo: 0.5 + i / 200,
      costo_promedio: 0.5 + i / 200 + k / 10, costo_confiable: true, costo_fuente: 'kohinor', vendido_anio: i % 30,
      ultima_venta: '2026-11-01' }));
    let t0 = performance.now();
    const r1 = await t.rpc('importar_productos', { p_importacion_id: importacion_id, p: filas(0) });
    const ms1 = performance.now() - t0;
    assert.deepEqual(r1, { nuevos: 1000, cambiados: 0, iguales: 0 });
    t0 = performance.now();
    const r2 = await t.rpc('importar_productos', { p_importacion_id: importacion_id, p: filas(1) });
    const ms2 = performance.now() - t0;
    assert.deepEqual(r2, { nuevos: 0, cambiados: 1000, iguales: 0 });
    console.log(`importar_productos 1.000 filas: nuevas ${ms1.toFixed(0)} ms, cambiadas ${ms2.toFixed(0)} ms`);
    assert.ok(ms1 < 2000 && ms2 < 2000, `demasiado lento: ${ms1} / ${ms2} ms`);
    const n = await t.sql(`select count(*)::int n from public.movimientos where ref_tabla = 'importaciones' and ref_id = $1`, [importacion_id]);
    assert.equal(n[0].n, 1000 - 20 + 1000);   // 20 filas con stock 0 en la primera carga no generan kardex
  });
});

test('importar_clientes, importar_proveedores e historial de compras', async () => {
  await enTransaccion(async (t) => {
    const pid = await t.producto({ codigo: 'HIST-1', precio: 10, stock: 5, costo_ultimo: 4, costo_promedio: 4 });
    await t.como('propietario');
    const { importacion_id: id } = await t.rpc('importacion_abrir', { p_tipo: 'clientes', p_archivo: 'clientes.xls' });
    const rc = await t.rpc('importar_clientes', { p_importacion_id: id, p: [
      { identificacion: '1712345675', nombre: 'JUAN PEREZ', telefono: '0999' },
      { identificacion: '1712345675001', nombre: 'JUAN PEREZ TALLER' },
      { identificacion: '9999999999999', nombre: 'CONSUMIDOR FINAL' },
      { identificacion: '', nombre: 'VACIO' },
      { identificacion: 'P-123', nombre: 'EXTRANJERO' },
    ] });
    assert.deepEqual(rc, { nuevos: 3, cambiados: 0, iguales: 0, omitidos: 2 });
    const tipos = await t.q(`select identificacion, tipo_id from public.clientes where identificacion in ('1712345675','1712345675001','P-123') order by 1`);
    assert.deepEqual(tipos.map((x) => x.tipo_id), ['cedula', 'ruc', 'pasaporte']);
    const rc2 = await t.rpc('importar_clientes', { p_importacion_id: id, p: [{ identificacion: '1712345675', nombre: 'JUAN PEREZ', telefono: '0988' }] });
    assert.deepEqual(rc2, { nuevos: 0, cambiados: 1, iguales: 0, omitidos: 0 });

    const rp = await t.rpc('importar_proveedores', { p_importacion_id: id, p: [
      { ruc: '1793333338001', nombre: 'ANDINA' }, { ruc: '', nombre: 'SIN RUC' }] });
    assert.deepEqual(rp, { nuevos: 1, cambiados: 0, iguales: 0, omitidos: 1 });

    const stockAntes = await t.stock(pid);
    const rh = await t.rpc('importar_compras_historial', { p_importacion_id: id, p: [
      { proveedor: { ruc: '1793333338001', nombre: 'ANDINA' }, numero_factura: '001-001-5', fecha: '2025-03-01',
        items: [{ codigo: 'HIST-1', descripcion: 'X', cantidad: 2, costo_unit: 4.2, iva_pct: 15 },
                { codigo: 'HIST-1', descripcion: 'X', cantidad: 1, costo_unit: 40, iva_pct: 15 },
                { codigo: 'NO-EXISTE', descripcion: 'Y', cantidad: 1, costo_unit: 1, iva_pct: 15 }] },
      { proveedor: { ruc: '1793333338001' }, numero_factura: '001-001-5', fecha: '2025-03-01', items: [] },
    ] });
    assert.deepEqual(rh, { compras: 1, items: 3, omitidas: 1, ligadas: 0 });
    assert.equal(await t.stock(pid), stockAntes, 'sin efecto en stock');
    const pc = (await t.q('select costo_ultimo, fuente from public.producto_costos where producto_id = $1', [pid]))[0];
    assert.deepEqual([num(pc.costo_ultimo), pc.fuente], [4, 'manual'], 'sin efecto en costos');
    const co = await t.q(`select c.origen, c.subtotal, c.iva, c.total from public.compras c where numero_factura = '001-001-5'`);
    assert.deepEqual(co.map((x) => [x.origen, num(x.subtotal), num(x.iva), num(x.total)]), [['kohinor', 49.4, 7.41, 56.81]]);
    const at = await t.q(`select ci.atipico from public.compra_items ci join public.compras c on c.id = ci.compra_id
                          where c.numero_factura = '001-001-5' and ci.producto_id = $1 order by ci.id`, [pid]);
    assert.deepEqual(at.map((x) => x.atipico), [false, true]);
  });
});
