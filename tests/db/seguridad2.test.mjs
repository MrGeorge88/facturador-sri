// Regresión de la revisión de seguridad independiente (0011_seguridad.sql). Cada prueba reproduce el
// ataque descrito (casi siempre como cajero) y comprueba que la base lo rechaza.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, num } from './ayuda.mjs';

const efectivo = (m) => [{ metodo: 'efectivo', monto: m }];

test('H1: un abono_id inventado no saca una venta del cierre de caja', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 50 });
    await t.sql(`update public.ventas set fecha = '2022-01-01' where fecha >= '2025-06-01'::date and fecha < '2025-06-02'::date`);
    await t.como('cajero');
    const v = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }],
      pagos: [{ metodo: 'efectivo', monto: 11.5, abono_id: 999999 }] } });
    const pagos = (await t.q('select pagos from public.ventas where id = $1', [v.venta_id]))[0].pagos;
    assert.deepEqual(pagos, [{ metodo: 'efectivo', monto: 11.5 }], 'abono_id se descarta');
    // aunque alguien lo escriba directo en la base, la caja solo descuenta abonos reales de esa cuenta
    await t.sql(`update public.ventas set fecha = '2025-06-01 12:00-05', pagos = '[{"metodo":"efectivo","monto":11.5,"abono_id":999999}]' where id = $1`, [v.venta_id]);
    const caja = await t.rpc('reporte_caja', { p_fecha: '2025-06-01' });
    assert.equal(num(caja.total), 11.5, 'la venta sigue contando en caja');

    // cuenta_cerrar: los pagos que manda la pantalla tampoco pueden traer abono_id
    const cli = await t.cliente();
    const { cuenta_id } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });
    await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 });
    const c = await t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: [{ metodo: 'efectivo', monto: 11.5, abono_id: 1 }] });
    assert.deepEqual((await t.q('select pagos from public.ventas where id = $1', [c.venta_id]))[0].pagos, [{ metodo: 'efectivo', monto: 11.5 }]);
  });
});

test('H2: NaN e Infinity se rechazan con mensaje en español y no pueden entrar a ninguna columna', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 10 });
    const cli = await t.cliente();
    await t.como('cajero');
    for (const malo of ['NaN', 'nan', 'Infinity', '-Infinity', '1e400', '99999999999']) {
      await t.falla(() => t.rpc('venta_crear', { p: { cliente_id: cli, items: [{ producto_id: a, cantidad: 1, precio_unit: malo }],
        pagos: [{ metodo: 'efectivo', monto: 11.5 }] } }), /no es un número válido/);
      await t.falla(() => t.rpc('venta_crear', { p: { cliente_id: cli, items: [{ producto_id: a, cantidad: malo, precio_unit: 10 }],
        pagos: [{ metodo: 'efectivo', monto: 11.5 }] } }), /no es un número válido/);
    }
    await t.falla(() => t.rpc('venta_crear', { p: { cliente_id: cli, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }],
      pagos: [{ metodo: 'efectivo', monto: 'NaN' }] } }), /no es un número válido/);
    const { cuenta_id } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });
    await t.falla(() => t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 'NaN', p_precio_unit: 10 }), /no es un número válido/);
    await t.falla(() => t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 'NaN' }), /no es un número válido/);
    await t.falla(() => t.rpc('cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: 'NaN', p_metodo: 'efectivo' }), /no es un número válido/);
    await t.falla(() => t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: efectivo('NaN') }), /no es un número válido/);
    await t.como('propietario');
    const { conteo_id } = await t.rpc('conteo_abrir', { p_nombre: 'X' });
    await t.falla(() => t.rpc('conteo_registrar', { p_conteo_id: conteo_id, p_producto_id: a, p_contado: 'NaN' }), /no es un número válido/);
    await t.falla(() => t.rpc('stock_ajustar', { p_producto_id: a, p_nuevo_stock: 'NaN', p_nota: 'x' }), /no es un número válido/);
    await t.falla(() => t.rpc('costo_guardar', { p_producto_id: a, p_costo: 'NaN', p_confiable: true }), /no es un número válido/);
    await t.falla(() => t.rpc('precios_aplicar', { p: [{ producto_id: a, precio: 'NaN' }] }), /no es un número válido/);
    await t.falla(() => t.rpc('oferta_fijar', { p: [{ producto_id: a, precio_oferta: 'Infinity' }] }), /no es un número válido/);
    await t.falla(() => t.rpc('producto_guardar', { p: { id: a, iva_pct: 'NaN' } }), /no es un número válido/);
    await t.falla(() => t.rpc('config_guardar', { p: { iva_pct: 'NaN' } }), /no es un número válido/);
    await t.falla(() => t.rpc('compra_ingresar', { p: { proveedor: { ruc: '1793333338001', nombre: 'P' }, numero_factura: 'N-1', origen: 'manual',
      items: [{ producto_id: a, cantidad: 1, costo_unit: 'NaN' }] } }), /no es un número válido/);
    const { importacion_id } = await t.rpc('importacion_abrir', { p_tipo: 'x', p_archivo: 'x' });
    await t.falla(() => t.rpc('importar_productos', { p_importacion_id: importacion_id, p: [{ codigo: 'Z', nombre: 'Z', stock: 'NaN' }] }), /no es un número válido/);
    await t.falla(() => t.rpc('importar_compras_historial', { p_importacion_id: importacion_id, p: [{ proveedor: { ruc: '1' }, numero_factura: '1', fecha: '2026-01-01',
      items: [{ codigo: 'Z', cantidad: 'NaN', costo_unit: 1 }] }] }), /no es un número válido/);
    // texto normal con coma o vacío sigue igual que antes (lo resuelve cada RPC)
    assert.ok((await t.rpc('precios_aplicar', { p: [{ producto_id: a, precio: '12.5' }] })).n === 1);
    // y aunque llegara a una tabla por otro camino, la base no lo guarda
    await t.como(null);   // como postgres (t.sql no sirve dentro de falla: reaplica el rol en la transacción abortada)
    await t.falla(() => t.q(`update public.productos set stock = 'NaN' where id = $1`, [a]), /finito/);
    await t.falla(() => t.q(`update public.config set iva_pct = 'Infinity' where id = 1`), /finito/);
    assert.equal(await t.stock(a), 10);
    const sinCheck = await t.sql(`select c.table_name, c.column_name from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
      where c.table_schema = 'public' and c.data_type = 'numeric' and tb.table_type = 'BASE TABLE'
        and not exists (select 1 from pg_constraint k where k.conrelid = ('public.' || c.table_name)::regclass and k.contype = 'c'
                          and k.conname like '%finito')`);
    assert.deepEqual(sinCheck, [], 'todas las columnas numéricas tienen su CHECK');
  });
});

test('H3: un artículo contado en dos conteos abiertos no se ajusta dos veces', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ stock: 99 });
    await t.como('propietario');
    const { conteo_id: c1 } = await t.rpc('conteo_abrir', { p_nombre: 'Percha 1' });
    const { conteo_id: c2 } = await t.rpc('conteo_abrir', { p_nombre: 'Bodega' });
    await t.como('cajero');
    await t.rpc('conteo_registrar', { p_conteo_id: c1, p_producto_id: a, p_contado: 90 });
    await t.rpc('conteo_registrar', { p_conteo_id: c2, p_producto_id: a, p_contado: 90 });
    await t.como('propietario');
    await t.rpc('conteo_aplicar', { p_conteo_id: c1 });
    assert.equal(await t.stock(a), 90);
    const r = await t.rpc('conteo_aplicar', { p_conteo_id: c2 });
    assert.equal(await t.stock(a), 90, 'no 81');
    assert.deepEqual(r, { ajustados: 0, sin_cambio: 1 });
  });
});

test('H4/H5: ambiente del SRI y anulación de lo que pudo llegar al SRI', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 50 });
    await t.como('propietario');
    const vender = () => t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }], pagos: efectivo(11.5) } });
    const marcar = async (id, estado, clave, enviado) => {
      await t.sql(`select set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
      await t.conexion.query('set local role service_role');
      await t.rpc('venta_marcar_sri', { p_venta_id: id, p_estado: estado, p_clave: clave, p_mensaje: null, p_enviado: enviado });
      await t.como('propietario');
    };
    const clavePruebas = '1411202601171111111000110011020000000011234567811';   // dígito 24 = 1
    // autorizada en PRUEBAS: queda registrado el ambiente y, consumidor final, sí se puede anular
    const v1 = await vender();
    await marcar(v1.venta_id, 'autorizada', clavePruebas, true);
    assert.equal(num((await t.q('select sri_ambiente from public.ventas where id = $1', [v1.venta_id]))[0].sri_ambiente), 1);
    await t.rpc('venta_anular', { p_venta_id: v1.venta_id, p_motivo: 'Factura de prueba' });
    // autorizada en PRODUCCIÓN a consumidor final: bloqueada
    const v2 = await vender();
    await marcar(v2.venta_id, 'autorizada', clavePruebas.slice(0, 23) + '2' + clavePruebas.slice(24), true);
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v2.venta_id, p_motivo: 'x' }), /consumidor final autorizada/);
    // enviada, o pendiente después de intentar enviar: no se anula hasta consultar
    const v3 = await vender();
    await marcar(v3.venta_id, 'enviada', clavePruebas, true);
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v3.venta_id, p_motivo: 'x' }), /Consultar en el SRI/);
    const v4 = await vender();
    await marcar(v4.venta_id, 'pendiente', clavePruebas, true);
    await t.falla(() => t.rpc('venta_anular', { p_venta_id: v4.venta_id, p_motivo: 'x' }), /Consultar en el SRI/);
    // la consulta dice que el SRI no la tiene: ya se puede
    await marcar(v4.venta_id, 'pendiente', null, false);
    await t.rpc('venta_anular', { p_venta_id: v4.venta_id, p_motivo: 'No llegó al SRI' });
    // pendiente que nunca se envió (sin firma): se puede, como antes
    const v5 = await vender();
    await t.rpc('venta_anular', { p_venta_id: v5.venta_id, p_motivo: 'x' });
  });
});

test('H6: el cajero no reescribe la identificación ni el nombre de un cliente', async () => {
  await enTransaccion(async (t) => {
    const cli = await t.cliente({ identificacion: '1712345675', nombre: 'JUAN PEREZ' });
    await t.como('cajero');
    await t.falla(() => t.rpc('cliente_guardar', { p: { id: cli, identificacion: 'AB123456', nombre: 'JUAN PEREZ' } }), /Solo el propietario/);
    await t.falla(() => t.rpc('cliente_guardar', { p: { id: cli, nombre: 'OTRO' } }), /Solo el propietario/);
    await t.falla(() => t.rpc('cliente_guardar', { p: { id: cli, tipo_id: 'pasaporte' } }), /Solo el propietario/);
    // por identificación (como lo hace la caja): no cambia el nombre, solo completa lo vacío
    await t.rpc('cliente_guardar', { p: { identificacion: '1712345675', nombre: 'OTRO NOMBRE', email: 'juan@x.ec' } });
    await t.rpc('cliente_guardar', { p: { id: cli, email: 'cambiado@x.ec', telefono: '0991112222' } });
    const c = (await t.q('select identificacion, tipo_id, nombre, email, telefono from public.clientes where id = $1', [cli]))[0];
    assert.deepEqual([c.identificacion, c.tipo_id, c.nombre, c.email, c.telefono], ['1712345675', 'cedula', 'JUAN PEREZ', 'juan@x.ec', '0991112222']);
    // venta_crear con cliente:{...} usa la misma regla
    const a = await t.producto({ precio: 10 });
    await t.como('cajero');
    await t.rpc('venta_crear', { p: { cliente: { identificacion: '1712345675', nombre: 'HACKEADO' }, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }], pagos: efectivo(11.5) } });
    assert.equal((await t.q('select nombre from public.clientes where id = $1', [cli]))[0].nombre, 'JUAN PEREZ');
    // crear clientes nuevos sigue igual
    assert.ok((await t.rpc('cliente_guardar', { p: { identificacion: '0912345675', nombre: 'NUEVO' } })).cliente_id);
  });
});

test('H7: quitar un ítem no deja lo abonado por encima del total; el propietario anula abonos', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 50 });
    const cli = await t.cliente();
    await t.como('cajero');
    const { cuenta_id } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });
    const { item_id } = await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 2, p_precio_unit: 10 });
    const { abono_id } = await t.rpc('cuenta_abonar', { p_cuenta_id: cuenta_id, p_monto: 23, p_metodo: 'efectivo' });
    await t.falla(() => t.rpc('cuenta_quitar', { p_item_id: item_id }), /lo abonado .* quedaría por encima/);
    await t.falla(() => t.rpc('abono_anular', { p_abono_id: abono_id, p_motivo: 'x' }), /Solo el propietario/);
    await t.como('propietario');
    await t.falla(() => t.rpc('abono_anular', { p_abono_id: abono_id, p_motivo: ' ' }), /motivo/);
    await t.rpc('abono_anular', { p_abono_id: abono_id, p_motivo: 'Se devolvió el dinero' });
    await t.falla(() => t.rpc('abono_anular', { p_abono_id: abono_id, p_motivo: 'otra' }), /ya fue anulado/);
    const vc = (await t.q('select abonado, saldo from public.v_cuentas where id = $1', [cuenta_id]))[0];
    assert.deepEqual([num(vc.abonado), num(vc.saldo)], [0, 23]);
    const ab = (await t.q('select anulado, anulado_motivo from public.cuenta_abonos where id = $1', [abono_id]))[0];
    assert.deepEqual([ab.anulado, ab.anulado_motivo], [true, 'Se devolvió el dinero'], 'queda el registro');
    await t.rpc('cuenta_quitar', { p_item_id: item_id });
    // y el abono anulado no cuenta en caja ni como pago al cerrar
    await t.como('cajero');
    await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 });
    const v = await t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: efectivo(11.5) });
    assert.deepEqual((await t.q('select pagos from public.ventas where id = $1', [v.venta_id]))[0].pagos, efectivo(11.5));
  });
});

test('H9: el cajero no vende a crédito salvo que el propietario lo permita', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10 });
    const cli = await t.cliente();
    const venta = () => t.rpc('venta_crear', { p: { cliente_id: cli, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }], pagos: [{ metodo: 'credito', monto: 11.5 }] } });
    await t.como('cajero');
    await t.falla(venta, /Solo el propietario puede vender a crédito/);
    const { cuenta_id } = await t.rpc('cuenta_abrir', { p_cliente_id: cli, p_nota: null });
    await t.rpc('cuenta_agregar', { p_cuenta_id: cuenta_id, p_producto_id: a, p_cantidad: 1, p_precio_unit: 10 });
    await t.falla(() => t.rpc('cuenta_cerrar', { p_cuenta_id: cuenta_id, p_pagos: [{ metodo: 'credito', monto: 11.5 }] }), /Solo el propietario puede vender a crédito/);
    await t.como('propietario');
    assert.ok((await venta()).venta_id);
    await t.rpc('config_guardar', { p: { cajero_puede_fiar: true } });
    await t.como('cajero');
    assert.ok((await venta()).venta_id);
  });
});

test('H10: no hay nota de crédito sobre una factura que el SRI no autorizó (en el ambiente actual)', async () => {
  await enTransaccion(async (t) => {
    const a = await t.producto({ precio: 10, stock: 10 });
    const cli = await t.cliente();
    await t.como('propietario');
    const v = await t.rpc('venta_crear', { p: { cliente_id: cli, items: [{ producto_id: a, cantidad: 1, precio_unit: 10 }], pagos: efectivo(11.5) } });
    const [it] = await t.q('select id from public.venta_items where venta_id = $1', [v.venta_id]);
    const nc = () => t.rpc('nc_crear', { p: { venta_id: v.venta_id, motivo: 'dev', items: [{ venta_item_id: it.id, cantidad: 1 }] } });
    await t.falla(nc, /no está autorizada por el SRI/);
    // autorizada en producción pero el sistema sigue en pruebas: tampoco
    await t.sql(`update public.ventas set sri_estado = 'autorizada', sri_ambiente = 2 where id = $1`, [v.venta_id]);
    await t.falla(nc, /no está autorizada por el SRI/);
    await t.autorizar(v.venta_id);
    assert.ok((await nc()).nc_id);
  });
});

test('H11/H17: perfiles — siempre queda un propietario activo; privilegios por defecto cerrados', async () => {
  await enTransaccion(async (t) => {
    await t.como(null);
    await t.falla(() => t.q(`update public.perfiles set activo = false where rol = 'propietario'`), /al menos un propietario activo/);
    await t.falla(() => t.q(`update public.perfiles set rol = 'cajero' where rol = 'propietario'`), /al menos un propietario activo/);
    await t.sql(`update public.perfiles set nombre = 'Otro nombre' where rol = 'propietario'`);
    // una tabla nueva en public no queda abierta para anon/authenticated sin _aplicar_permisos()
    await t.sql('create table public._prueba_privilegios (x int)');
    const [p] = await t.sql(`select has_table_privilege('anon', 'public._prueba_privilegios', 'select') anon,
                                    has_table_privilege('authenticated', 'public._prueba_privilegios', 'insert') aut`);
    assert.deepEqual([p.anon, p.aut], [false, false]);
    // config_guardar no cambia el correo del propietario
    await t.como('propietario');
    await t.falla(() => t.rpc('config_guardar', { p: { propietario_email: 'otro@x.ec' } }), /solo se cambia en la instalación/);
  });
});
