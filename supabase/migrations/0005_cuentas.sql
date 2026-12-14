-- 0005 · Cuentas abiertas de talleres
-- Contrato: docs/ESPEC.md §4 "Cuentas abiertas".
-- El stock se mueve al AGREGAR (movimiento 'cuenta') y vuelve al QUITAR; al CERRAR se
-- factura con los ítems vigentes sin volver a mover stock. Bloqueos: cuenta → config → productos.

-- Piso de precio del cajero (misma regla que venta_crear)
create or replace function public._validar_precio_cajero(p_producto public.productos, p_cantidad numeric,
                                                         p_total numeric) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_piso numeric;
begin
  if public.mi_rol() = 'cajero' then
    v_piso := coalesce(p_producto.precio_oferta, p_producto.precio)
              * (1 - (select descuento_max_cajero from public.config where id = 1) / 100);
    if p_total < round(p_cantidad * v_piso, 2) then
      raise exception 'Precio por debajo de lo permitido en % (mínimo $% sin IVA por unidad)',
        p_producto.codigo, round(v_piso, 4);
    end if;
  end if;
end $$;

create or replace function public._cuenta_totales(p_cuenta_id bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select public._totales(coalesce(jsonb_agg(jsonb_build_object('total', round(ci.cantidad * ci.precio_unit, 2),
                                                               'iva_pct', ci.iva_pct)), '[]'::jsonb))
           || jsonb_build_object('abonado', (select coalesce(sum(monto), 0) from public.cuenta_abonos where cuenta_id = p_cuenta_id),
                                 'n_items', count(*))
  from public.cuenta_items ci
  where ci.cuenta_id = p_cuenta_id and not ci.quitado
$$;

create or replace function public.cuenta_abrir(p_cliente_id bigint, p_nota text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint;
begin
  perform public._exigir_vendedor();
  if not exists (select 1 from public.clientes where id = p_cliente_id) then
    raise exception 'El cliente no existe';
  end if;
  select id into v_id from public.cuentas where cliente_id = p_cliente_id and estado = 'abierta';
  if found then
    raise exception 'Este cliente ya tiene una cuenta abierta (N.º %)', v_id;
  end if;
  begin
    insert into public.cuentas (cliente_id, nota, abierta_por)
    values (p_cliente_id, nullif(btrim(p_nota), ''), auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Este cliente ya tiene una cuenta abierta';
  end;
  return jsonb_build_object('cuenta_id', v_id);
end $$;

create or replace function public.cuenta_agregar(p_cuenta_id bigint, p_producto_id bigint, p_cantidad numeric,
                                                 p_precio_unit numeric) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.cuentas;
  pr public.productos;
  v_cant numeric := round(p_cantidad, 2);
  v_precio numeric := round(p_precio_unit, 4);
  v_item bigint;
begin
  perform public._exigir_vendedor();
  select * into c from public.cuentas where id = p_cuenta_id for update;
  if not found then raise exception 'La cuenta no existe'; end if;
  if c.estado <> 'abierta' then raise exception 'La cuenta N.º % no está abierta', c.id; end if;
  select * into pr from public.productos where id = p_producto_id for update;
  if not found then raise exception 'El artículo no existe'; end if;
  if not pr.activo then raise exception 'El artículo % está desactivado', pr.codigo; end if;
  if v_cant is null or v_cant <= 0 then raise exception 'Cantidad inválida'; end if;
  if v_precio is null or v_precio < 0 then raise exception 'Precio inválido'; end if;
  perform public._validar_precio_cajero(pr, v_cant, round(v_cant * v_precio, 2));
  if not (select permitir_stock_negativo from public.config where id = 1) and pr.stock < v_cant then
    raise exception 'Stock insuficiente de % (hay %)', pr.codigo, pr.stock;
  end if;

  insert into public.cuenta_items (cuenta_id, producto_id, codigo, descripcion, cantidad, precio_unit, iva_pct, usuario_id)
  values (c.id, pr.id, pr.codigo, pr.nombre, v_cant, v_precio, pr.iva_pct, auth.uid())
  returning id into v_item;
  perform public._mover_stock(pr.id, -v_cant, 'cuenta', 'cuenta_items', v_item, 'Cuenta N.º ' || c.id);
  return jsonb_build_object('item_id', v_item);
end $$;

-- El propietario quita cualquier ítem; el cajero solo los que él agregó hoy.
create or replace function public.cuenta_quitar(p_item_id bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  it public.cuenta_items;
  c public.cuentas;
begin
  perform public._exigir_vendedor();
  select * into it from public.cuenta_items where id = p_item_id;
  if not found then raise exception 'El ítem no existe'; end if;
  select * into c from public.cuentas where id = it.cuenta_id for update;
  select * into it from public.cuenta_items where id = p_item_id for update;
  if c.estado <> 'abierta' then raise exception 'La cuenta N.º % no está abierta', c.id; end if;
  if it.quitado then raise exception 'Ese ítem ya fue quitado'; end if;
  if not public.es_propietario()
     and (it.usuario_id is distinct from auth.uid() or (it.fecha at time zone 'America/Guayaquil')::date <> public._hoy()) then
    raise exception 'Solo puede quitar ítems que usted agregó hoy. Pida al propietario.';
  end if;
  update public.cuenta_items set quitado = true, quitado_en = now() where id = it.id;
  perform public._mover_stock(it.producto_id, it.cantidad, 'cuenta', 'cuenta_items', it.id,
                              'Quitado de cuenta N.º ' || c.id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.cuenta_abonar(p_cuenta_id bigint, p_monto numeric, p_metodo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.cuentas;
  t jsonb;
  v_saldo numeric;
  v_id bigint;
  v_monto numeric := round(p_monto, 2);
begin
  perform public._exigir_vendedor();
  select * into c from public.cuentas where id = p_cuenta_id for update;
  if not found then raise exception 'La cuenta no existe'; end if;
  if c.estado <> 'abierta' then raise exception 'La cuenta N.º % no está abierta', c.id; end if;
  if v_monto is null or v_monto <= 0 then raise exception 'El abono debe ser mayor que cero'; end if;
  if coalesce(p_metodo, '') not in ('efectivo', 'transferencia', 'tarjeta') then
    raise exception 'Forma de pago del abono no válida (efectivo, transferencia o tarjeta)';
  end if;
  t := public._cuenta_totales(c.id);
  v_saldo := (t->>'total')::numeric - (t->>'abonado')::numeric;
  if v_monto > v_saldo + 0.01 then
    raise exception 'El abono ($%) supera el saldo de la cuenta ($%)', v_monto, v_saldo;
  end if;
  insert into public.cuenta_abonos (cuenta_id, monto, metodo, usuario_id)
  values (c.id, v_monto, p_metodo, auth.uid()) returning id into v_id;
  return jsonb_build_object('abono_id', v_id, 'saldo', v_saldo - v_monto);
end $$;

create or replace function public.cuenta_cerrar(p_cuenta_id bigint, p_pagos jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.cuentas;
  v_items jsonb;
  v_pagos jsonb;
  v_res jsonb;
begin
  perform public._exigir_vendedor();
  select * into c from public.cuentas where id = p_cuenta_id for update;
  if not found then raise exception 'La cuenta no existe'; end if;
  if c.estado <> 'abierta' then raise exception 'La cuenta N.º % no está abierta', c.id; end if;

  select jsonb_agg(jsonb_build_object('producto_id', producto_id, 'cantidad', cantidad, 'precio_unit', precio_unit,
                                      'iva_pct', iva_pct, 'codigo', codigo, 'descripcion', descripcion) order by id)
    into v_items
    from public.cuenta_items where cuenta_id = c.id and not quitado;
  if v_items is null then
    raise exception 'La cuenta no tiene artículos para facturar';
  end if;

  -- Los abonos cuentan como pagos (marcados con abono_id para no contarlos dos veces en caja)
  select coalesce(jsonb_agg(jsonb_build_object('metodo', metodo, 'monto', monto, 'abono_id', id) order by id), '[]'::jsonb)
    into v_pagos from public.cuenta_abonos where cuenta_id = c.id;
  if p_pagos is not null and jsonb_typeof(p_pagos) = 'array' then
    v_pagos := v_pagos || p_pagos;
  elsif p_pagos is not null and jsonb_typeof(p_pagos) <> 'null' then
    raise exception 'Formas de pago inválidas';
  end if;

  v_res := public._venta_registrar(
    jsonb_build_object('cliente_id', c.cliente_id, 'items', v_items, 'pagos', v_pagos), c.id);

  update public.cuentas set estado = 'cerrada', cerrada_en = now(), venta_id = (v_res->>'venta_id')::bigint
   where id = c.id;
  return v_res;
end $$;

-- Vista de cuentas (security_invoker: aplica la RLS de quien consulta)
create or replace view public.v_cuentas with (security_invoker = true) as
select c.id, c.cliente_id, cl.nombre as cliente_nombre, cl.identificacion as cliente_identificacion,
       cl.telefono as cliente_telefono, c.estado, c.nota, c.abierta_en, c.abierta_por, c.cerrada_en, c.venta_id,
       coalesce(t.n_items, 0)::int as n_items,
       coalesce(t.subtotal, 0)::numeric(12,2) as subtotal,
       coalesce(t.iva, 0)::numeric(12,2) as iva,
       coalesce(t.total, 0)::numeric(12,2) as total,
       coalesce(a.abonado, 0)::numeric(12,2) as abonado,
       (coalesce(t.total, 0) - coalesce(a.abonado, 0))::numeric(12,2) as saldo,
       ((coalesce(c.cerrada_en, now()) at time zone 'America/Guayaquil')::date
         - (c.abierta_en at time zone 'America/Guayaquil')::date) as dias_abierta
from public.cuentas c
join public.clientes cl on cl.id = c.cliente_id
left join lateral (
  select sum(g.n) as n_items, sum(g.base) as subtotal, sum(round(g.base * g.iva_pct / 100, 2)) as iva,
         sum(g.base + round(g.base * g.iva_pct / 100, 2)) as total
  from (select ci.iva_pct, count(*) as n, sum(round(ci.cantidad * ci.precio_unit, 2)) as base
        from public.cuenta_items ci where ci.cuenta_id = c.id and not ci.quitado group by ci.iva_pct) g
) t on true
left join lateral (
  select sum(ab.monto) as abonado from public.cuenta_abonos ab where ab.cuenta_id = c.id
) a on true;

select public._aplicar_permisos();
