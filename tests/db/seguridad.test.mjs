import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enTransaccion, USUARIOS } from './ayuda.mjs';

test('helpers de rol', async () => {
  await enTransaccion(async (t) => {
    const esperado = {
      propietario: ['propietario', true, true, true],
      cajero: ['cajero', false, true, false],
      contadora: ['contadora', false, false, true],
      inactivo: [null, false, false, false],
      sinperfil: [null, false, false, false],
    };
    for (const [u, [rol, prop, vende, costos]] of Object.entries(esperado)) {
      await t.como(u);
      const r = await t.uno('select mi_rol() r, es_propietario() p, puede_vender() v, ve_costos() c');
      assert.deepEqual([r.r, r.p, r.v, r.c], [rol, prop, vende, costos], u);
    }
    await t.como('propietario');
    const perfil = await t.rpc('mi_perfil');
    assert.equal(perfil.rol, 'propietario');
    await t.como('sinperfil');
    const sin = await t.rpc('mi_perfil');
    assert.equal(sin.rol, null);
    assert.equal(sin.hay_propietario, true);
  });
});

test('reclamar_propietario: solo si no hay perfiles', async () => {
  await enTransaccion(async (t) => {
    await t.como('sinperfil');
    await t.falla(() => t.rpc('reclamar_propietario', { p_nombre: 'Yo' }), /ya tiene propietario/);
    await t.sql('delete from public.perfiles');
    // Sin correo del propietario en la instalación: nadie reclama (aunque los registros estén abiertos)
    await t.falla(() => t.rpc('reclamar_propietario', { p_nombre: 'Intruso' }), /Falta el correo del propietario/);
    await t.sql(`update public.config set propietario_email = 'S@Prueba.test ' where id = 1`);
    await t.como('cajero');   // otro usuario de auth sin perfil (el perfil se borró): no es el correo indicado
    await t.falla(() => t.rpc('reclamar_propietario', { p_nombre: 'Intruso' }), /no es el propietario indicado/);
    assert.equal((await t.rpc('mi_perfil')).puede_reclamar, false);
    await t.como('sinperfil');
    assert.equal((await t.rpc('mi_perfil')).puede_reclamar, true);
    const r = await t.rpc('reclamar_propietario', { p_nombre: 'Nuevo dueño' });
    assert.equal(r.rol, 'propietario');
    assert.equal(await t.uno('select mi_rol() r').then((x) => x.r), 'propietario');
  });
});

test('cajero no ve costos por ninguna vía', async () => {
  await enTransaccion(async (t) => {
    const pid = await t.producto({ costo_ultimo: 5, costo_promedio: 5 });
    // una compra y una venta para tener filas de costos
    await t.como('propietario');
    await t.rpc('compra_ingresar', { p: { proveedor: { ruc: '1793333338001', nombre: 'PROV' }, numero_factura: '001-001-1',
      fecha: '2026-11-01', origen: 'manual', items: [{ producto_id: pid, cantidad: 1, costo_unit: 5, iva_pct: 15 }] } });
    const v = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: pid, cantidad: 1, precio_unit: 10 }],
      pagos: [{ metodo: 'efectivo', monto: 11.5 }] } });
    assert.ok(v.ganancia !== undefined, 'el propietario recibe ganancia');

    await t.como('cajero');
    for (const tabla of ['producto_costos', 'compras', 'compra_items', 'venta_item_costos', 'v_producto_compras',
      'importaciones', 'importacion_cambios']) {
      const filas = await t.q(`select * from public.${tabla}`);
      assert.equal(filas.length, 0, `cajero lee ${tabla}`);
    }
    for (const tabla of ['venta_xml', 'nc_xml', 'sri_firma']) {
      await t.falla(() => t.q(`select * from public.${tabla}`), /permission denied/);
    }
    // venta del cajero: sin ganancia
    const vc = await t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: pid, cantidad: 1, precio_unit: 10 }],
      pagos: [{ metodo: 'efectivo', monto: 11.5 }] } });
    assert.equal(vc.ganancia, undefined);
    // reportes con costos
    await t.falla(() => t.rpc('reporte_iva', { p_anio: 2026, p_mes: 11 }), /no puede ver costos/);
    await t.falla(() => t.rpc('reporte_margen', { p_desde: '2026-01-01', p_hasta: '2026-12-31' }), /no puede ver costos/);
    const rv = await t.rpc('reporte_ventas', { p_desde: '2026-01-01', p_hasta: '2026-12-31' });
    assert.equal(rv.ganancia, undefined);
    // ninguna columna de costo en vistas/tablas legibles
    const cols = await t.sql(`select table_name, column_name from information_schema.columns
      where table_schema = 'public' and column_name ~ 'costo|ganancia|margen'
        and table_name not in ('producto_costos','compra_items','venta_item_costos','v_producto_compras','config')`);
    assert.deepEqual(cols, []);
  });
});

test('cajero no puede llamar RPC del propietario', async () => {
  await enTransaccion(async (t) => {
    const pid = await t.producto();
    await t.como('cajero');
    const llamadas = [
      ['producto_guardar', { p: { codigo: 'X', nombre: 'X' } }],
      ['stock_ajustar', { p_producto_id: pid, p_nuevo_stock: 1, p_nota: 'x' }],
      ['precios_aplicar', { p: [{ producto_id: pid, precio: 1 }] }],
      ['oferta_fijar', { p: [{ producto_id: pid, precio_oferta: 1 }] }],
      ['costo_guardar', { p_producto_id: pid, p_costo: 1, p_confiable: true }],
      ['config_guardar', { p: { margen_defecto: 10 } }],
      ['venta_anular', { p_venta_id: 1, p_motivo: 'x' }],
      ['nc_crear', { p: { venta_id: 1, motivo: 'x', items: [] } }],
      ['compra_ingresar', { p: { proveedor: { ruc: '1793333338001' }, items: [] } }],
      ['conteo_abrir', { p_nombre: 'x' }],
      ['conteo_aplicar', { p_conteo_id: 1 }],
      ['conteo_descartar', { p_conteo_id: 1 }],
      ['importacion_abrir', { p_tipo: 'productos', p_archivo: 'x' }],
      ['importar_productos', { p_importacion_id: 1, p: [] }],
      ['importacion_cerrar', { p_importacion_id: 1, p_resumen: {} }],
    ];
    for (const [f, a] of llamadas) {
      await t.falla(() => t.rpc(f, a), /Solo el propietario/);
    }
    await t.falla(() => t.rpc('venta_marcar_sri', { p_venta_id: 1, p_estado: 'autorizada', p_clave: 'x', p_mensaje: null }),
      /permission denied/);
  });
});

test('contadora: lee todo, no escribe nada', async () => {
  await enTransaccion(async (t) => {
    const pid = await t.producto({ costo_ultimo: 4 });
    await t.como('contadora');
    assert.equal((await t.q('select * from public.producto_costos where producto_id = $1', [pid])).length, 1);
    await t.rpc('reporte_iva', { p_anio: 2026, p_mes: 11 });
    await t.rpc('reporte_margen', { p_desde: '2026-01-01', p_hasta: '2026-12-31' });
    await t.falla(() => t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: pid, cantidad: 1, precio_unit: 10 }],
      pagos: [{ metodo: 'efectivo', monto: 11.5 }] } }), /no tiene permiso/);
    await t.falla(() => t.rpc('cliente_guardar', { p: { identificacion: '1712345675', nombre: 'X' } }), /no tiene permiso/);
    await t.falla(() => t.rpc('cuenta_abrir', { p_cliente_id: 1, p_nota: null }), /no tiene permiso/);
    await t.falla(() => t.rpc('conteo_registrar', { p_conteo_id: 1, p_producto_id: pid, p_contado: 1 }), /no tiene permiso/);
    await t.falla(() => t.rpc('producto_guardar', { p: { codigo: 'X', nombre: 'X' } }), /Solo el propietario/);
    for (const sql of [
      `update public.productos set precio = 1 where id = ${pid}`,
      `insert into public.clientes (identificacion, nombre) values ('1', 'x')`,
      `delete from public.ventas`,
      `update public.config set iva_pct = 0`,
      `insert into public.perfiles (id, nombre, rol) values ('${USUARIOS.sinperfil}', 'x', 'propietario')`,
    ]) {
      await t.falla(() => t.q(sql), /permission denied/);
    }
  });
});

test('propietario y cajero tampoco escriben directo en tablas', async () => {
  await enTransaccion(async (t) => {
    for (const u of ['propietario', 'cajero']) {
      await t.como(u);
      for (const sql of [
        `update public.productos set stock = 999`,
        `insert into public.ventas (numero) values ('x')`,
        `update public.perfiles set rol = 'propietario'`,
        `update public.producto_costos set costo_ultimo = 0`,
      ]) {
        await t.falla(() => t.q(sql), /permission denied/);
      }
    }
  });
});

test('anon no puede nada', async () => {
  await enTransaccion(async (t) => {
    await t.como('anon');
    for (const tabla of ['productos', 'clientes', 'config', 'perfiles', 'ventas', 'movimientos', 'v_cuentas']) {
      await t.falla(() => t.q(`select * from public.${tabla}`), /permission denied/);
    }
    for (const f of ['mi_rol()', 'mi_perfil()', `reclamar_propietario('x')`, `reporte_caja('2026-01-01')`]) {
      await t.falla(() => t.q(`select public.${f}`), /permission denied/);
    }
  });
});

test('usuario inactivo no lee ni vende', async () => {
  await enTransaccion(async (t) => {
    const pid = await t.producto();
    await t.como('inactivo');
    assert.equal((await t.q('select * from public.productos')).length, 0);
    await t.falla(() => t.rpc('venta_crear', { p: { consumidor_final: true, items: [{ producto_id: pid, cantidad: 1, precio_unit: 10 }],
      pagos: [{ metodo: 'efectivo', monto: 11.5 }] } }), /no tiene permiso/);
  });
});

test('permisos: todas las tablas con RLS; funciones internas no ejecutables', async () => {
  await enTransaccion(async (t) => {
    const sinRls = await t.sql(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and relkind = 'r' and not relrowsecurity`);
    assert.deepEqual(sinRls, []);
    const internas = await t.sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like '\\_%'
        and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`);
    assert.deepEqual(internas, []);
    const anonEjecuta = await t.sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`);
    assert.deepEqual(anonEjecuta, []);
    const sinDefiner = await t.sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname not like '\\_%' and not p.prosecdef`);
    assert.deepEqual(sinDefiner, []);
    const sinPath = await t.sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and not exists (select 1 from unnest(p.proconfig) c where c = 'search_path=public, pg_temp')`);
    assert.deepEqual(sinPath, []);
    const vistas = await t.sql(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and relkind = 'v' and not coalesce('security_invoker=true' = any(reloptions), false)`);
    // Única excepción: v_conteo_items corre como su dueño para poder ocultar stock_sistema (filtra ella misma por perfil).
    assert.deepEqual(vistas, [{ relname: 'v_conteo_items' }]);
  });
});
