import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num, cedula } from './ayuda.mjs';

test('validación de cédula y RUC', async () => {
  await enTransaccion(async (t) => {
    const casos = [
      ['1712345675', true], ['1712345676', false], ['0912345675', true], ['171234567', false],
      ['2512345675', false],  // provincia 25 no existe
      ['1772345675', false],  // tercer dígito 7
      [cedula('300123456'), true],   // 30 = ecuatorianos en el exterior
    ];
    for (const [c, ok] of casos) {
      assert.equal((await t.sql('select public._cedula_valida($1) v', [c]))[0].v, ok, c);
    }
    const rucs = [
      ['1711111110001', true], ['1711111111001', false], ['1711111110002', false],
      ['1793333338001', true],   // sociedad: solo forma
      ['1760000150001', true],   // pública: solo forma
      ['17933333380', false],
    ];
    for (const [c, ok] of rucs) {
      assert.equal((await t.sql('select public._ruc_valido($1) v', [c]))[0].v, ok, c);
    }
  });
});

test('cliente_guardar: crea, actualiza, valida', async () => {
  await enTransaccion(async (t) => {
    await t.como('cajero');
    const { cliente_id } = await t.rpc('cliente_guardar', { p: { identificacion: ' 1712345675 ', nombre: ' ANA ', telefono: '0999' } });
    let c = (await t.q('select * from public.clientes where id = $1', [cliente_id]))[0];
    assert.deepEqual([c.identificacion, c.tipo_id, c.nombre, c.telefono], ['1712345675', 'cedula', 'ANA', '0999']);
    // misma identificación => no duplica; el cajero solo completa lo vacío (no cambia el nombre, ver 0011)
    const r2 = await t.rpc('cliente_guardar', { p: { identificacion: '1712345675', nombre: 'ANA MARIA', email: 'a@x.ec' } });
    assert.equal(num(r2.cliente_id), num(cliente_id));
    c = (await t.q('select * from public.clientes where id = $1', [cliente_id]))[0];
    assert.deepEqual([c.nombre, c.telefono, c.email], ['ANA', '0999', 'a@x.ec']);
    await t.como('propietario');
    await t.rpc('cliente_guardar', { p: { identificacion: '1712345675', nombre: 'ANA MARIA' } });
    c = (await t.q('select * from public.clientes where id = $1', [cliente_id]))[0];
    assert.deepEqual([c.nombre, c.telefono, c.email], ['ANA MARIA', '0999', 'a@x.ec'], 'el propietario sí lo cambia');
    await t.como('cajero');
    await t.falla(() => t.rpc('cliente_guardar', { p: { identificacion: '1712345676', nombre: 'X' } }), /cédula .* no es válida/);
    await t.falla(() => t.rpc('cliente_guardar', { p: { identificacion: '1711111111001', nombre: 'X' } }), /RUC .* no es válido/);
    await t.falla(() => t.rpc('cliente_guardar', { p: { identificacion: '9999999999999', nombre: 'X' } }), /consumidor final/);
    await t.falla(() => t.rpc('cliente_guardar', { p: { identificacion: '1712345675', tipo_id: 'dni', nombre: 'X' } }), /Tipo de identificación/);
    await t.falla(() => t.rpc('cliente_guardar', { p: { identificacion: '0912345675' } }), /Falta el nombre/);
    const ruc = await t.rpc('cliente_guardar', { p: { identificacion: '1793333338001', nombre: 'SOCIEDAD' } });
    assert.ok(ruc.cliente_id);
    const pas = await t.rpc('cliente_guardar', { p: { identificacion: 'XK-998877', nombre: 'TURISTA' } });
    assert.equal((await t.q('select tipo_id from public.clientes where id = $1', [pas.cliente_id]))[0].tipo_id, 'pasaporte');
    // cambiar identificación por id a una ya usada (propietario)
    await t.como('propietario');
    await t.falla(() => t.rpc('cliente_guardar', { p: { id: pas.cliente_id, identificacion: '1712345675' } }), /Ya existe otro cliente/);
  });
});

test('producto_guardar, precios, ofertas, costos y updated_at', async () => {
  await enTransaccion(async (t) => {
    await t.como('propietario');
    const { producto_id: id } = await t.rpc('producto_guardar', { p: { codigo: ' NUEVO-1 ', nombre: 'BOMBA', precio: 30, stock: 99 } });
    let p = (await t.q('select * from public.productos where id = $1', [id]))[0];
    assert.deepEqual([p.codigo, num(p.precio), num(p.stock), p.unidad, num(p.iva_pct)], ['NUEVO-1', 30, 0, 'UND', 15], 'no toca stock');
    await t.falla(() => t.rpc('producto_guardar', { p: { codigo: 'NUEVO-1', nombre: 'OTRA' } }), /Ya existe un artículo/);
    await t.falla(() => t.rpc('producto_guardar', { p: { codigo: 'NUEVO-2', nombre: 'X', precio: -1 } }), /negativo/);
    const u0 = p.updated_at;
    await t.rpc('producto_guardar', { p: { id, nombre: 'BOMBA DE AGUA', precio_oferta: 25 } });
    p = (await t.q('select * from public.productos where id = $1', [id]))[0];
    assert.deepEqual([p.nombre, num(p.precio), num(p.precio_oferta)], ['BOMBA DE AGUA', 30, 25]);
    assert.ok(p.updated_at > u0, 'updated_at avanza');
    // una actualización sin cambios no mueve updated_at
    const u1 = p.updated_at;
    await t.rpc('producto_guardar', { p: { id, nombre: 'BOMBA DE AGUA' } });
    assert.equal((await t.q('select updated_at from public.productos where id = $1', [id]))[0].updated_at.getTime(), u1.getTime());
    // quitar oferta explícitamente
    await t.rpc('producto_guardar', { p: { id, precio_oferta: null } });
    assert.equal((await t.q('select precio_oferta from public.productos where id = $1', [id]))[0].precio_oferta, null);

    const b = await t.producto({ precio: 1 });
    assert.deepEqual(await t.rpc('precios_aplicar', { p: [{ producto_id: id, precio: 31 }, { producto_id: b, precio: 1 }] }), { n: 1 });
    assert.deepEqual(await t.rpc('oferta_fijar', { p: [{ producto_id: b, precio_oferta: 0.9 }] }), { n: 1 });
    assert.deepEqual(await t.rpc('oferta_fijar', { p: [{ producto_id: b, precio_oferta: null }] }), { n: 1 });
    await t.falla(() => t.rpc('precios_aplicar', { p: [{ producto_id: id, precio: -2 }] }), /negativos/);

    // updated_at sube también cuando cambia el stock por una venta
    const u2 = (await t.q('select updated_at from public.productos where id = $1', [b]))[0].updated_at;
    await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: b, cantidad: 1, precio_unit: 1 }],
      pagos: [{ metodo: 'efectivo', monto: 1.15 }] } });
    assert.ok((await t.q('select updated_at from public.productos where id = $1', [b]))[0].updated_at > u2);

    // costos manuales
    await t.rpc('costo_guardar', { p_producto_id: id, p_costo: 18, p_confiable: false });
    let c = (await t.q('select * from public.producto_costos where producto_id = $1', [id]))[0];
    assert.deepEqual([num(c.costo_ultimo), num(c.costo_promedio), c.confiable, c.fuente], [18, 18, false, 'manual']);
    await t.rpc('costo_guardar', { p_producto_id: id, p_costo: 19, p_confiable: true });
    c = (await t.q('select * from public.producto_costos where producto_id = $1', [id]))[0];
    assert.deepEqual([num(c.costo_ultimo), num(c.costo_promedio), c.confiable], [19, 19, true], 'reemplaza el promedio no confiable');
    await t.rpc('costo_guardar', { p_producto_id: id, p_costo: 21, p_confiable: true });
    c = (await t.q('select * from public.producto_costos where producto_id = $1', [id]))[0];
    assert.deepEqual([num(c.costo_ultimo), num(c.costo_promedio)], [21, 19], 'conserva el promedio confiable');
  });
});

test('config_guardar: solo claves presentes; secuencial no retrocede', async () => {
  await enTransaccion(async (t) => {
    await t.como('propietario');
    await t.rpc('config_guardar', { p: { telefono: '022222222', descuento_max_cajero: 7 } });
    const c = (await t.q('select * from public.config'))[0];
    assert.deepEqual([c.telefono, num(c.descuento_max_cajero), c.ruc, c.punto_emision], ['022222222', 7, '1711111110001', '102']);
    await t.falla(() => t.rpc('config_guardar', { p: { ruc: '1711111111001' } }), /RUC del negocio/);
    await t.falla(() => t.rpc('config_guardar', { p: { margen_defecto: 100 } }), /margen/);
    await t.falla(() => t.rpc('config_guardar', { p: { punto_emision: '1A2' } }), /3 dígitos/);
    const a = await t.producto({ precio: 1 });
    await t.rpc('config_guardar', { p: { secuencial_factura: 5000 } });
    const v = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 1 }],
      pagos: [{ metodo: 'efectivo', monto: 1.15 }] } });
    assert.equal(v.numero, '001-102-000005001');
    await t.falla(() => t.rpc('config_guardar', { p: { secuencial_factura: 4000 } }), /no puede ser menor/);
  });
});
