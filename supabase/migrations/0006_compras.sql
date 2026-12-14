-- 0006 · Compras (ingreso de facturas de proveedor) y su historial
-- Contrato: docs/ESPEC.md §4 "Compras".

create or replace function public.compra_ingresar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  cfg public.config;
  v_prov_id bigint;
  v_prov_nombre text;
  v_ruc text := regexp_replace(coalesce(p->'proveedor'->>'ruc', ''), '\s', '', 'g');
  v_clave text := nullif(btrim(coalesce(p->>'clave_acceso', '')), '');
  v_numero text := nullif(btrim(coalesce(p->>'numero_factura', '')), '');
  v_origen text := coalesce(nullif(p->>'origen', ''), 'manual');
  v_fecha date;
  v_compra_id bigint;
  v_alertas jsonb := '[]'::jsonb;
  v_lineas jsonb := '[]'::jsonb;
  v_tot jsonb;
  r record;
  pr public.productos;
  pc public.producto_costos;
  v_pid bigint;
  v_ref numeric;
  v_atipico boolean;
  v_prom numeric;
  v_margen numeric;
  v_stock_antes numeric;
begin
  perform public._exigir_propietario();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos de la compra inválidos';
  end if;
  if v_origen not in ('manual', 'xml', 'sri') then
    raise exception 'Origen de compra inválido (manual, xml o sri)';
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'La compra no tiene artículos';
  end if;
  v_fecha := coalesce(nullif(p->>'fecha', '')::date, public._hoy());
  if v_fecha > public._hoy() + 1 then
    raise exception 'La fecha de la factura está en el futuro';
  end if;
  select * into cfg from public.config where id = 1;

  -- Proveedor (por RUC; sin RUC se exige nombre)
  if v_ruc <> '' then
    insert into public.proveedores (ruc, nombre)
    values (v_ruc, coalesce(nullif(btrim(p->'proveedor'->>'nombre'), ''), 'PROVEEDOR ' || v_ruc))
    on conflict (ruc) do update set nombre = coalesce(nullif(btrim(excluded.nombre), ''), public.proveedores.nombre)
      where nullif(btrim(p->'proveedor'->>'nombre'), '') is not null
    returning id, nombre into v_prov_id, v_prov_nombre;
    if v_prov_id is null then
      select id, nombre into v_prov_id, v_prov_nombre from public.proveedores where ruc = v_ruc;
    end if;
  elsif coalesce(btrim(p->'proveedor'->>'nombre'), '') <> '' then
    select id, nombre into v_prov_id, v_prov_nombre from public.proveedores
     where upper(nombre) = upper(btrim(p->'proveedor'->>'nombre')) order by id limit 1;
    if v_prov_id is null then
      insert into public.proveedores (nombre) values (btrim(p->'proveedor'->>'nombre'))
      returning id, nombre into v_prov_id, v_prov_nombre;
    end if;
  else
    raise exception 'Falta el proveedor (RUC o nombre)';
  end if;

  -- Duplicados
  if v_clave is not null and exists (select 1 from public.compras where clave_acceso = v_clave) then
    raise exception 'Esta factura ya fue ingresada (clave de acceso %)', v_clave;
  end if;
  if v_numero is not null and exists (select 1 from public.compras where proveedor_id = v_prov_id and numero_factura = v_numero) then
    raise exception 'La factura % de % ya fue ingresada', v_numero, v_prov_nombre;
  end if;

  begin
    insert into public.compras (proveedor_id, numero_factura, clave_acceso, fecha, origen, usuario_id)
    values (v_prov_id, v_numero, v_clave, v_fecha, v_origen, auth.uid())
    returning id into v_compra_id;
  exception when unique_violation then
    raise exception 'Esta factura ya fue ingresada (clave de acceso %)', v_clave;
  end;

  -- Bloqueo de productos en orden de id (los emparejados por equivalencia también)
  perform 1 from public.productos
   where id in (
     select coalesce((e->>'producto_id')::bigint,
                     (select eq.producto_id from public.producto_equivalencias eq
                       where eq.proveedor_id = v_prov_id and eq.codigo_proveedor = btrim(e->>'codigo_proveedor')))
     from jsonb_array_elements(p->'items') e)
   order by id for update;

  for r in
    select (e->>'producto_id')::bigint as producto_id, nullif(btrim(e->>'codigo_proveedor'), '') as codigo_proveedor,
           e->>'descripcion' as descripcion, round((e->>'cantidad')::numeric, 2) as cantidad,
           round((e->>'costo_unit')::numeric, 4) as costo_unit,
           coalesce((e->>'iva_pct')::numeric, cfg.iva_pct) as iva_pct, o.ord
    from jsonb_array_elements(p->'items') with ordinality as o(e, ord)
    order by coalesce((e->>'producto_id')::bigint, 0), o.ord
  loop
    if r.cantidad is null or r.cantidad <= 0 then
      raise exception 'Cantidad inválida en la línea %', r.ord;
    end if;
    if r.costo_unit is null or r.costo_unit < 0 then
      raise exception 'Costo inválido en la línea %', r.ord;
    end if;
    v_pid := r.producto_id;
    if v_pid is null and r.codigo_proveedor is not null then
      select producto_id into v_pid from public.producto_equivalencias
       where proveedor_id = v_prov_id and codigo_proveedor = r.codigo_proveedor;
    end if;
    v_atipico := false;

    if v_pid is not null then
      select * into pr from public.productos where id = v_pid;
      if not found then
        raise exception 'El artículo % de la línea % no existe', v_pid, r.ord;
      end if;
      select * into pc from public.producto_costos where producto_id = v_pid;
      v_ref := case when pc.confiable then coalesce(pc.costo_promedio, pc.costo_ultimo) end;
      v_atipico := (v_ref > 0 and (r.costo_unit > 3 * v_ref or r.costo_unit * 3 < v_ref))
                   or (pr.precio > 0 and r.costo_unit > pr.precio);
      v_atipico := coalesce(v_atipico, false);

      v_stock_antes := pr.stock;
      perform public._mover_stock(v_pid, r.cantidad, 'compra', 'compras', v_compra_id,
                                  coalesce('Fact. ' || v_numero, 'Compra') || ' · ' || v_prov_nombre);

      if r.codigo_proveedor is not null then
        insert into public.producto_equivalencias (proveedor_id, codigo_proveedor, producto_id)
        values (v_prov_id, r.codigo_proveedor, v_pid)
        on conflict (proveedor_id, codigo_proveedor) do update set producto_id = excluded.producto_id;
      end if;

      if v_atipico then
        v_alertas := v_alertas || jsonb_build_object(
          'producto_id', v_pid, 'codigo', pr.codigo, 'costo_antes', coalesce(pc.costo_promedio, pc.costo_ultimo),
          'costo_nuevo', r.costo_unit, 'margen_ahora', null, 'precio_sugerido', null, 'atipico', true);
      else
        -- Promedio ponderado; si no había costo confiable, arranca del costo de esta compra
        v_prom := case
          when pc.producto_id is null or not pc.confiable or coalesce(pc.costo_promedio, pc.costo_ultimo) is null
            then r.costo_unit
          else round((greatest(v_stock_antes, 0) * coalesce(pc.costo_promedio, pc.costo_ultimo) + r.cantidad * r.costo_unit)
                     / (greatest(v_stock_antes, 0) + r.cantidad), 4)
        end;
        insert into public.producto_costos (producto_id, costo_ultimo, costo_promedio, confiable, fuente,
                                            ultima_compra, ultimo_proveedor)
        values (v_pid, r.costo_unit, v_prom, true, 'compra', v_fecha, v_prov_nombre)
        on conflict (producto_id) do update set
          costo_ultimo = excluded.costo_ultimo, costo_promedio = excluded.costo_promedio, confiable = true,
          fuente = 'compra', ultima_compra = greatest(public.producto_costos.ultima_compra, excluded.ultima_compra),
          ultimo_proveedor = excluded.ultimo_proveedor;

        v_margen := case when pr.precio > 0 then round((pr.precio - r.costo_unit) / pr.precio * 100, 2) end;
        if v_margen is null or v_margen < cfg.margen_defecto then
          v_alertas := v_alertas || jsonb_build_object(
            'producto_id', v_pid, 'codigo', pr.codigo, 'costo_antes', coalesce(pc.costo_ultimo, pc.costo_promedio),
            'costo_nuevo', r.costo_unit, 'margen_ahora', v_margen,
            'precio_sugerido', round(r.costo_unit / (1 - cfg.margen_defecto / 100.0), 4), 'atipico', false);
        end if;
      end if;
    end if;

    v_lineas := v_lineas || jsonb_build_object('total', round(r.cantidad * r.costo_unit, 2), 'iva_pct', r.iva_pct);
    insert into public.compra_items (compra_id, producto_id, codigo_proveedor, descripcion, cantidad, costo_unit,
                                     iva_pct, total, atipico)
    values (v_compra_id, v_pid, r.codigo_proveedor, r.descripcion, r.cantidad, r.costo_unit, r.iva_pct,
            round(r.cantidad * r.costo_unit, 2), v_atipico);
  end loop;

  v_tot := public._totales(v_lineas);
  update public.compras set
    subtotal = (v_tot->>'subtotal_iva')::numeric + (v_tot->>'subtotal_0')::numeric,
    iva = (v_tot->>'iva')::numeric, total = (v_tot->>'total')::numeric
  where id = v_compra_id;

  return jsonb_build_object('compra_id', v_compra_id, 'total', (v_tot->>'total')::numeric, 'alertas', v_alertas);
end $$;

-- Historial de compras por producto. security_invoker: el cajero no ve nada (RLS de compras).
create or replace view public.v_producto_compras with (security_invoker = true) as
select ci.producto_id, ci.id as compra_item_id, co.id as compra_id, co.fecha, co.numero_factura, co.origen,
       co.proveedor_id, pv.nombre as proveedor, ci.codigo_proveedor, ci.cantidad, ci.costo_unit, ci.atipico
from public.compra_items ci
join public.compras co on co.id = ci.compra_id
left join public.proveedores pv on pv.id = co.proveedor_id
where ci.producto_id is not null;

select public._aplicar_permisos();
