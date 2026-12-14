-- 0009 · Reportes
-- Contrato: docs/ESPEC.md §4 "Reportes" y §8 (reporte_margen).
-- Fechas en hora de Ecuador; rangos [desde 00:00, hasta+1 00:00) para usar el índice de fecha.

create or replace function public._ini(p date) returns timestamptz
language sql immutable set search_path = public, pg_temp as $$
  select (p::timestamp at time zone 'America/Guayaquil')
$$;

create or replace function public.reporte_ventas(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ini timestamptz := public._ini(p_desde);
  v_fin timestamptz := public._ini(p_hasta + 1);
  v jsonb;
  v_gan numeric;
begin
  perform public._exigir_activo();
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Rango de fechas inválido';
  end if;
  if p_hasta - p_desde > 400 then
    raise exception 'El rango máximo es de 400 días';
  end if;

  select jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'dias', coalesce((
      select jsonb_agg(jsonb_build_object('fecha', d, 'n', n, 'subtotal', subtotal, 'iva', iva, 'total', total) order by d)
      from (select (fecha at time zone 'America/Guayaquil')::date as d, count(*) as n,
                   sum(subtotal_iva + subtotal_0) as subtotal, sum(iva) as iva, sum(total) as total
            from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'emitida' group by 1) x), '[]'::jsonb),
    'por_metodo', coalesce((
      select jsonb_agg(jsonb_build_object('metodo', metodo, 'monto', monto) order by monto desc)
      from (select pg->>'metodo' as metodo, sum((pg->>'monto')::numeric) as monto
            from public.ventas v cross join lateral jsonb_array_elements(v.pagos) pg
            where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' group by 1) x), '[]'::jsonb),
    'por_usuario', coalesce((
      select jsonb_agg(jsonb_build_object('usuario_id', usuario_id, 'nombre', nombre, 'n', n, 'total', total) order by total desc)
      from (select v.usuario_id, coalesce(pf.nombre, '(sin usuario)') as nombre, count(*) as n, sum(v.total) as total
            from public.ventas v left join public.perfiles pf on pf.id = v.usuario_id
            where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' group by 1, 2) x), '[]'::jsonb),
    'totales', (select jsonb_build_object('n', count(*), 'subtotal', coalesce(sum(subtotal_iva + subtotal_0), 0),
                                          'iva', coalesce(sum(iva), 0), 'total', coalesce(sum(total), 0))
                from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'emitida'),
    'anuladas', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0))
                 from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'anulada'),
    'notas_credito', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0))
                      from public.notas_credito where fecha >= v_ini and fecha < v_fin and estado = 'emitida')
  ) into v;

  if public.ve_costos() then
    select coalesce(sum(g), 0) into v_gan from (
      select vi.total - vi.cantidad * c.costo_unit as g
      from public.ventas v join public.venta_items vi on vi.venta_id = v.id
      join public.venta_item_costos c on c.venta_item_id = vi.id
      where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' and c.costo_unit is not null
      union all
      select -(ni.total - ni.cantidad * c.costo_unit)
      from public.notas_credito nc join public.nc_items ni on ni.nc_id = nc.id
      join public.venta_item_costos c on c.venta_item_id = ni.venta_item_id
      where nc.fecha >= v_ini and nc.fecha < v_fin and nc.estado = 'emitida' and c.costo_unit is not null
    ) x;
    v := v || jsonb_build_object('ganancia', round(v_gan, 2));
  end if;
  return v;
end $$;

-- Cierre de caja del día: dinero que entró (ventas del día sin crédito ni la parte ya
-- cobrada como abono) + abonos del día.
create or replace function public.reporte_caja(p_fecha date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ini timestamptz := public._ini(p_fecha);
  v_fin timestamptz := public._ini(p_fecha + 1);
  v_metodos jsonb;
begin
  perform public._exigir_activo();
  if p_fecha is null then raise exception 'Indique la fecha'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('metodo', metodo, 'monto', monto) order by metodo), '[]'::jsonb)
    into v_metodos
  from (
    select metodo, sum(monto) as monto from (
      select pg->>'metodo' as metodo, (pg->>'monto')::numeric as monto
      from public.ventas v cross join lateral jsonb_array_elements(v.pagos) pg
      where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida'
        and not pg ? 'abono_id' and pg->>'metodo' <> 'credito'
      union all
      select a.metodo, a.monto from public.cuenta_abonos a where a.fecha >= v_ini and a.fecha < v_fin
    ) x group by metodo
  ) y;

  return jsonb_build_object(
    'fecha', p_fecha,
    'ventas', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0))
               from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'emitida'),
    'abonos', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(monto), 0))
               from public.cuenta_abonos where fecha >= v_ini and fecha < v_fin),
    'credito', (select coalesce(sum((pg->>'monto')::numeric), 0)
                from public.ventas v cross join lateral jsonb_array_elements(v.pagos) pg
                where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' and pg->>'metodo' = 'credito'),
    'anuladas', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0))
                 from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'anulada'),
    'por_metodo', v_metodos,
    'total', (select coalesce(sum((m->>'monto')::numeric), 0) from jsonb_array_elements(v_metodos) m));
end $$;

create or replace function public.reporte_iva(p_anio int, p_mes int) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_desde date;
  v_ini timestamptz;
  v_fin timestamptz;
begin
  perform public._exigir_ve_costos();
  if p_mes is null or p_mes not between 1 and 12 or p_anio is null or p_anio not between 2000 and 2100 then
    raise exception 'Mes o año inválido';
  end if;
  v_desde := make_date(p_anio, p_mes, 1);
  v_ini := public._ini(v_desde);
  v_fin := public._ini((v_desde + interval '1 month')::date);

  return (
    select jsonb_build_object(
      'anio', p_anio, 'mes', p_mes,
      'n_ventas', count(*),
      'ventas_15', coalesce(sum(subtotal_iva), 0),
      'ventas_0', coalesce(sum(subtotal_0), 0),
      'iva_ventas', coalesce(sum(iva), 0))
    from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'emitida'
  ) || (
    select jsonb_build_object(
      'n_nc', count(*),
      'nc_15', coalesce(sum(subtotal_iva), 0),
      'nc_0', coalesce(sum(subtotal_0), 0),
      'iva_nc', coalesce(sum(iva), 0))
    from public.notas_credito where fecha >= v_ini and fecha < v_fin and estado = 'emitida'
  ) || (
    select jsonb_build_object(
      'n_compras', count(*),
      'compras', coalesce(sum(subtotal), 0),
      'iva_compras', coalesce(sum(iva), 0))
    from public.compras where fecha >= v_desde and fecha < (v_desde + interval '1 month')::date
  ) || (
    select jsonb_build_object(
      'compras_15', coalesce(sum(ci.total) filter (where ci.iva_pct > 0), 0),
      'compras_0', coalesce(sum(ci.total) filter (where ci.iva_pct = 0), 0))
    from public.compras co join public.compra_items ci on ci.compra_id = co.id
    where co.fecha >= v_desde and co.fecha < (v_desde + interval '1 month')::date
  );
end $$;

-- Margen por producto en el rango (ventas emitidas menos notas de crédito).
create or replace function public.reporte_margen(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ini timestamptz := public._ini(p_desde);
  v_fin timestamptz := public._ini(p_hasta + 1);
begin
  perform public._exigir_ve_costos();
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Rango de fechas inválido';
  end if;
  if p_hasta - p_desde > 400 then
    raise exception 'El rango máximo es de 400 días';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'producto_id', x.producto_id, 'codigo', pr.codigo, 'nombre', pr.nombre,
             'unidades', x.unidades, 'venta', x.venta, 'costo', round(x.costo, 2),
             'ganancia', round(x.venta - x.costo, 2),
             'margen', case when x.venta > 0 then round((x.venta - x.costo) / x.venta * 100, 2) end,
             'lineas_sin_costo', x.sin_costo)
           order by x.venta - x.costo desc)
    from (
      select producto_id, sum(cant) as unidades, sum(venta) as venta, sum(costo) as costo,
             count(*) filter (where sin_costo) as sin_costo
      from (
        select vi.producto_id, vi.cantidad as cant, vi.total as venta,
               vi.cantidad * coalesce(c.costo_unit, 0) as costo, c.costo_unit is null as sin_costo
        from public.ventas v join public.venta_items vi on vi.venta_id = v.id
        left join public.venta_item_costos c on c.venta_item_id = vi.id
        where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' and vi.producto_id is not null
        union all
        select ni.producto_id, -ni.cantidad, -ni.total, -ni.cantidad * coalesce(c.costo_unit, 0), false
        from public.notas_credito nc join public.nc_items ni on ni.nc_id = nc.id
        left join public.venta_item_costos c on c.venta_item_id = ni.venta_item_id
        where nc.fecha >= v_ini and nc.fecha < v_fin and nc.estado = 'emitida' and ni.producto_id is not null
      ) l
      group by producto_id
    ) x join public.productos pr on pr.id = x.producto_id
  ), '[]'::jsonb);
end $$;

select public._aplicar_permisos();
