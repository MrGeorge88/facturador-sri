-- =====================================================================================
-- Facturador SRI · LIMPIEZA DE PRUEBAS (se corre UNA vez, antes del día del cambio)
--
-- Qué hace: borra todo lo que se hizo para probar el sistema y lo deja como recién cargado.
--   SE BORRA:   ventas, facturas y notas de crédito de prueba (con sus XML), cuentas abiertas y
--               abonos, conteos, compras ingresadas a mano o por XML, y el kardex de esas pruebas.
--               La numeración de facturas y notas de crédito vuelve a 0.
--   NO SE TOCA: productos, precios, costos, clientes, proveedores, historial de compras de
--               Kohinor, usuarios, datos del negocio, firma electrónica (.p12), importaciones.
--
-- Qué NO arregla: el stock, lo vendido en el año y los costos que las pruebas hayan movido.
--   Eso lo corrige la carga del día del cambio (docs/IMPORTACION.md §3) con los reportes frescos
--   de Kohinor: aplique «Todo menos precios» y marque «Poner stock 0 a lo que el archivo no trae».
--
-- Seguros: no corre si el sistema ya está en PRODUCCIÓN ni si existe algún comprobante de
--   producción. Todo va en una transacción: si algo falla, no se borra nada.
--
-- Cómo usarlo: Supabase → SQL Editor → New query → pegue TODO este archivo → Run.
--   Al final muestra cuántas filas quedan (ventas, notas de crédito, cuentas y conteos: 0).
-- =====================================================================================

begin;

do $$
begin
  if (select ambiente_sri from public.config where id = 1) <> 1 then
    raise exception 'El sistema ya está en PRODUCCIÓN: esta limpieza es solo para antes del día del cambio. No se borró nada.';
  end if;
  if exists (select 1 from public.ventas where sri_ambiente = 2)
     or exists (select 1 from public.notas_credito where sri_ambiente = 2) then
    raise exception 'Hay comprobantes emitidos en PRODUCCIÓN: no se puede limpiar. No se borró nada.';
  end if;
end $$;

do $$
begin
  -- Notas de crédito
  delete from public.nc_xml;
  delete from public.nc_items;
  delete from public.notas_credito;

  -- Ventas (las cuentas cerradas apuntan a su venta: se suelta ese enlace primero)
  update public.cuentas set venta_id = null where venta_id is not null;
  delete from public.venta_xml;
  delete from public.venta_item_costos;
  delete from public.venta_items;
  delete from public.ventas;

  -- Cuentas abiertas
  delete from public.cuenta_abonos;
  delete from public.cuenta_items;
  delete from public.cuentas;

  -- Conteos
  delete from public.conteo_items;
  delete from public.conteos;

  -- Compras de prueba (las de Kohinor son historial y se quedan)
  delete from public.compra_items ci using public.compras c
   where ci.compra_id = c.id and c.origen <> 'kohinor';
  delete from public.compras where origen <> 'kohinor';

  -- Kardex: se queda solo la carga inicial desde Kohinor
  delete from public.movimientos where tipo <> 'carga';

  -- Numeración
  update public.config set secuencial_factura = 0, secuencial_nc = 0 where id = 1;
end $$;

-- Los números internos vuelven a empezar en 1 (solo en las tablas que quedaron vacías).
alter table public.ventas         alter column id restart with 1;
alter table public.venta_items    alter column id restart with 1;
alter table public.notas_credito  alter column id restart with 1;
alter table public.nc_items       alter column id restart with 1;
alter table public.cuentas        alter column id restart with 1;
alter table public.cuenta_items   alter column id restart with 1;
alter table public.cuenta_abonos  alter column id restart with 1;
alter table public.conteos        alter column id restart with 1;

-- Resultado: lo que queda (las cuatro primeras deben dar 0).
select 'QUEDAN: ventas' as dato, (select count(*) from public.ventas) as filas
union all select 'QUEDAN: notas de crédito', (select count(*) from public.notas_credito)
union all select 'QUEDAN: cuentas', (select count(*) from public.cuentas)
union all select 'QUEDAN: conteos', (select count(*) from public.conteos)
union all select 'SIGUEN: productos', (select count(*) from public.productos)
union all select 'SIGUEN: clientes', (select count(*) from public.clientes)
union all select 'SIGUEN: compras de Kohinor', (select count(*) from public.compras)
union all select 'SIGUEN: usuarios', (select count(*) from public.perfiles)
union all select 'SIGUE: firma electrónica', (select count(*) from public.sri_firma);

commit;
