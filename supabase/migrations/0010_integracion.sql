-- 0010 · Integración: cierres de brechas encontradas al probar todo junto.
-- Contrato: docs/ESPEC.md §8 ("0010").
--  1. Historial de compras de Kohinor ligado a los productos (código, atípico, total, motivo).
--  2. Clave de idempotencia en ventas (venta_crear / cuenta_cerrar): un reintento por red no factura dos veces.
--  3. Conteo a ciegas de verdad: columnas propias y stock_sistema oculto al cajero mientras el conteo esté abierto.
--  4. reporte_margen: las líneas sin costo no entran a ganancia ni margen (como reporte_ventas).

-- ================================================================ 1. historial de compras
alter table public.compra_items add column if not exists codigo text;          -- NUESTRO código al importar (historial)
alter table public.compra_items add column if not exists motivo_atipico text;  -- por qué se marcó atípica

-- Datos importados antes de esta migración: el código del artículo viajó en codigo_proveedor.
update public.compra_items ci set codigo = btrim(ci.codigo_proveedor)
  from public.compras co
 where co.id = ci.compra_id and co.origen = 'kohinor' and ci.codigo is null and ci.codigo_proveedor is not null;
update public.compra_items ci set producto_id = pr.id
  from public.compras co, public.productos pr
 where co.id = ci.compra_id and co.origen = 'kohinor' and ci.producto_id is null and pr.codigo = ci.codigo;

create or replace function public.importar_compras_historial(p_importacion_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c jsonb;
  v_prov bigint;
  v_compra bigint;
  v_existente bigint;
  v_compras int := 0;
  v_items int := 0;
  v_omitidas int := 0;
  v_ligadas int := 0;
  v_n int;
  v_iva_def numeric := (select iva_pct from public.config where id = 1);
begin
  perform public._exigir_propietario();
  perform public._importacion_abierta(p_importacion_id);
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'La lista de compras no es válida';
  end if;
  if jsonb_array_length(p) > 1000 then
    raise exception 'Máximo 1.000 facturas por llamada';
  end if;

  insert into public.proveedores (ruc, nombre)
  select distinct on (ruc) ruc, nombre from (
    select regexp_replace(e->'proveedor'->>'ruc', '\s', '', 'g') as ruc,
           coalesce(nullif(btrim(e->'proveedor'->>'nombre'), ''), 'PROVEEDOR ' || (e->'proveedor'->>'ruc')) as nombre
    from jsonb_array_elements(p) e
    where coalesce(e->'proveedor'->>'ruc', '') <> ''
  ) s
  on conflict (ruc) do nothing;

  for c in select e from jsonb_array_elements(p) e loop
    v_prov := null;
    v_existente := null;
    if coalesce(c->'proveedor'->>'ruc', '') <> '' then
      select id into v_prov from public.proveedores
       where ruc = regexp_replace(c->'proveedor'->>'ruc', '\s', '', 'g');
    elsif coalesce(btrim(c->'proveedor'->>'nombre'), '') <> '' then
      select id into v_prov from public.proveedores where upper(nombre) = upper(btrim(c->'proveedor'->>'nombre')) limit 1;
      if v_prov is null then
        insert into public.proveedores (nombre) values (btrim(c->'proveedor'->>'nombre')) returning id into v_prov;
      end if;
    end if;

    select id into v_existente from public.compras
     where (nullif(c->>'clave_acceso', '') is not null and clave_acceso = c->>'clave_acceso')
        or (nullif(c->>'numero_factura', '') is not null and proveedor_id is not distinct from v_prov
            and numero_factura = c->>'numero_factura')
     limit 1;
    if v_existente is not null then
      -- Ya registrada: no se duplica. Si es historial de Kohinor con líneas sin producto
      -- (el catálogo llegó después), se ligan ahora por código.
      update public.compra_items ci set producto_id = pr.id
        from public.productos pr, public.compras co
       where ci.compra_id = v_existente and co.id = ci.compra_id and co.origen = 'kohinor'
         and ci.producto_id is null and pr.codigo = ci.codigo;
      get diagnostics v_n = row_count;
      v_ligadas := v_ligadas + v_n;
      v_omitidas := v_omitidas + 1;
      continue;
    end if;

    insert into public.compras (proveedor_id, numero_factura, clave_acceso, fecha, subtotal, iva, total, origen, usuario_id)
    values (v_prov, nullif(c->>'numero_factura', ''), nullif(c->>'clave_acceso', ''), (c->>'fecha')::date,
            0, 0, 0, 'kohinor', auth.uid())
    returning id into v_compra;

    insert into public.compra_items (compra_id, producto_id, codigo, codigo_proveedor, descripcion, cantidad, costo_unit,
                                     iva_pct, total, atipico, motivo_atipico)
    select v_compra, pr.id, nullif(btrim(r.codigo), ''), nullif(btrim(r.codigo_proveedor), ''), r.descripcion, r.cantidad,
           round(r.costo_unit, 4), coalesce(r.iva_pct, v_iva_def),
           coalesce(round(r.total, 2), round(r.cantidad * r.costo_unit, 2)),
           -- La librería de importación decide "atípico" con todas las compras del producto (mediana, precio
           -- viejo…); si lo manda, manda. Si no, la misma regla que compra_ingresar.
           coalesce(r.atipico,
             (pr.precio > 0 and r.costo_unit > pr.precio)
             or (pc.confiable and coalesce(pc.costo_promedio, pc.costo_ultimo) > 0
                 and (r.costo_unit > 3 * coalesce(pc.costo_promedio, pc.costo_ultimo)
                      or r.costo_unit < coalesce(pc.costo_promedio, pc.costo_ultimo) / 3)),
             false),
           nullif(btrim(r.motivo_atipico), '')
    from jsonb_array_elements(coalesce(c->'items', '[]'::jsonb)) with ordinality as o(e, ord)
    cross join lateral jsonb_to_record(o.e) as r(
      producto_id bigint, codigo text, codigo_proveedor text, descripcion text,
      cantidad numeric, costo_unit numeric, iva_pct numeric, total numeric, atipico boolean, motivo_atipico text)
    left join public.productos pr on pr.id = coalesce(r.producto_id,
                (select id from public.productos where codigo = btrim(r.codigo)),
                (select producto_id from public.producto_equivalencias
                  where proveedor_id = v_prov and codigo_proveedor = btrim(r.codigo_proveedor)))
    left join public.producto_costos pc on pc.producto_id = pr.id
    where r.cantidad is not null and r.costo_unit is not null
    order by o.ord;
    get diagnostics v_n = row_count;
    v_items := v_items + v_n;

    update public.compras co set
      subtotal = coalesce((c->>'subtotal')::numeric, t.subtotal),
      iva = coalesce((c->>'iva')::numeric, t.iva),
      total = coalesce((c->>'total')::numeric, t.subtotal + t.iva)
    from (
      select coalesce(sum(base), 0) as subtotal, coalesce(sum(round(base * iva_pct / 100, 2)), 0) as iva
      from (select iva_pct, sum(total) as base from public.compra_items where compra_id = v_compra group by iva_pct) g
    ) t
    where co.id = v_compra;
    v_compras := v_compras + 1;
  end loop;

  return jsonb_build_object('compras', v_compras, 'items', v_items, 'omitidas', v_omitidas, 'ligadas', v_ligadas);
end $$;

create or replace view public.v_producto_compras with (security_invoker = true) as
select ci.producto_id, ci.id as compra_item_id, co.id as compra_id, co.fecha, co.numero_factura, co.origen,
       co.proveedor_id, pv.nombre as proveedor, ci.codigo_proveedor, ci.cantidad, ci.costo_unit, ci.atipico,
       ci.motivo_atipico, ci.total
from public.compra_items ci
join public.compras co on co.id = ci.compra_id
left join public.proveedores pv on pv.id = co.proveedor_id
where ci.producto_id is not null;

-- ================================================================ 2. idempotencia de ventas
alter table public.ventas add column if not exists idem uuid;
create unique index if not exists ventas_idem_key on public.ventas (idem);

create or replace function public._uuid_o_error(p text) returns uuid
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  return nullif(btrim(p), '')::uuid;
exception when invalid_text_representation then
  raise exception 'La clave de la venta no es válida. Empiece una venta nueva.';
end $$;

-- Mismo resultado que devolvió venta_crear / cuenta_cerrar la primera vez (más "repetida": true).
create or replace function public._venta_resultado(p_venta_id bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('venta_id', v.id, 'numero', v.numero, 'total', v.total, 'repetida', true)
      || case when public.ve_costos() then jsonb_build_object('ganancia', (
           select round(coalesce(sum(vi.total - vi.cantidad * c.costo_unit), 0), 2)
             from public.venta_items vi join public.venta_item_costos c on c.venta_item_id = vi.id
            where vi.venta_id = v.id and c.costo_unit is not null)) else '{}'::jsonb end
  from public.ventas v where v.id = p_venta_id
$$;

create or replace function public.venta_crear(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_idem uuid;
  v_ya bigint;
  v_res jsonb;
begin
  perform public._exigir_vendedor();
  if p ? 'cuenta_id' and nullif(p->>'cuenta_id', '') is not null then
    raise exception 'Para facturar una cuenta abierta use cerrar cuenta';
  end if;
  v_idem := public._uuid_o_error(p->>'idem');
  if v_idem is not null then
    -- Toda venta bloquea la fila de config para numerar: tomarla aquí serializa los reintentos
    -- con la misma clave (el segundo espera y ve la venta ya confirmada).
    perform 1 from public.config where id = 1 for update;
    select id into v_ya from public.ventas where idem = v_idem;
    if v_ya is not null then
      return public._venta_resultado(v_ya);
    end if;
  end if;
  v_res := public._venta_registrar(p - 'idem', null);
  if v_idem is not null then
    update public.ventas set idem = v_idem where id = (v_res->>'venta_id')::bigint;
  end if;
  return v_res;
end $$;

drop function if exists public.cuenta_cerrar(bigint, jsonb);
create or replace function public.cuenta_cerrar(p_cuenta_id bigint, p_pagos jsonb, p_idem uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.cuentas;
  v_items jsonb;
  v_pagos jsonb;
  v_res jsonb;
  v_ya bigint;
begin
  perform public._exigir_vendedor();
  select * into c from public.cuentas where id = p_cuenta_id for update;
  if not found then raise exception 'La cuenta no existe'; end if;
  if p_idem is not null then
    select id into v_ya from public.ventas where idem = p_idem;
    if v_ya is not null then
      if c.venta_id is distinct from v_ya then
        raise exception 'Esa clave ya se usó en otra venta. Vuelva a abrir la cuenta.';
      end if;
      return public._venta_resultado(v_ya);
    end if;
  end if;
  if c.estado <> 'abierta' then raise exception 'La cuenta N.º % no está abierta', c.id; end if;

  select jsonb_agg(jsonb_build_object('producto_id', producto_id, 'cantidad', cantidad, 'precio_unit', precio_unit,
                                      'iva_pct', iva_pct, 'codigo', codigo, 'descripcion', descripcion) order by id)
    into v_items
    from public.cuenta_items where cuenta_id = c.id and not quitado;
  if v_items is null then
    raise exception 'La cuenta no tiene artículos para facturar';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('metodo', metodo, 'monto', monto, 'abono_id', id) order by id), '[]'::jsonb)
    into v_pagos from public.cuenta_abonos where cuenta_id = c.id;
  if p_pagos is not null and jsonb_typeof(p_pagos) = 'array' then
    v_pagos := v_pagos || p_pagos;
  elsif p_pagos is not null and jsonb_typeof(p_pagos) <> 'null' then
    raise exception 'Formas de pago inválidas';
  end if;

  v_res := public._venta_registrar(
    jsonb_build_object('cliente_id', c.cliente_id, 'items', v_items, 'pagos', v_pagos), c.id);

  update public.ventas set idem = p_idem where id = (v_res->>'venta_id')::bigint and p_idem is not null;
  update public.cuentas set estado = 'cerrada', cerrada_en = now(), venta_id = (v_res->>'venta_id')::bigint
   where id = c.id;
  return v_res;
end $$;

-- ================================================================ 3. conteo a ciegas
alter table public.conteos add column if not exists ciego boolean not null default true;
alter table public.conteos add column if not exists alcance jsonb;   -- {cat?: text, ub?: text}; null = lo que tiene stock

-- Conteos creados con las opciones pegadas al nombre ("Nombre [[ciego=1&cat=X]]"): pasarlas a columnas.
do $$
declare
  r record;
  v_q text;
  v_par text;
  v_k text;
  v_v text;
  v_ciego boolean;
  v_alc jsonb;
begin
  for r in select id, nombre from public.conteos where nombre ~ '\[\[[^\]]*\]\]\s*$' loop
    v_q := substring(r.nombre from '\[\[([^\]]*)\]\]\s*$');
    v_ciego := true;
    v_alc := null;
    foreach v_par in array string_to_array(v_q, '&') loop
      v_k := split_part(v_par, '=', 1);
      v_v := replace(substr(v_par, length(v_k) + 2), '+', ' ');
      -- %XX → carácter (UTF-8)
      while v_v ~ '%[0-9A-Fa-f]{2}' loop
        v_v := regexp_replace(v_v, '((%[0-9A-Fa-f]{2})+)',
                 convert_from(decode(replace(substring(v_v from '((?:%[0-9A-Fa-f]{2})+)'), '%', ''), 'hex'), 'UTF8'));
      end loop;
      if v_k = 'ciego' then v_ciego := v_v <> '0';
      elsif v_k in ('cat', 'ub') and v_v <> '' then v_alc := coalesce(v_alc, '{}'::jsonb) || jsonb_build_object(v_k, v_v);
      end if;
    end loop;
    update public.conteos
       set nombre = btrim(regexp_replace(nombre, '\s*\[\[[^\]]*\]\]\s*$', '')), ciego = v_ciego, alcance = v_alc
     where id = r.id;
  end loop;
end $$;

drop function if exists public.conteo_abrir(text);
create or replace function public.conteo_abrir(p_nombre text, p_ciego boolean default true, p_alcance jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint;
  v_alc jsonb;
begin
  perform public._exigir_propietario();
  if coalesce(btrim(p_nombre), '') = '' then
    raise exception 'Ponga un nombre al conteo (por ejemplo "Percha 3")';
  end if;
  if p_alcance is not null and jsonb_typeof(p_alcance) = 'object' then
    if nullif(btrim(p_alcance->>'cat'), '') is not null then
      v_alc := jsonb_build_object('cat', btrim(p_alcance->>'cat'));
    elsif nullif(btrim(p_alcance->>'ub'), '') is not null then
      v_alc := jsonb_build_object('ub', btrim(p_alcance->>'ub'));
    end if;
  elsif p_alcance is not null and jsonb_typeof(p_alcance) <> 'null' then
    raise exception 'El alcance del conteo no es válido';
  end if;
  insert into public.conteos (nombre, creado_por, ciego, alcance)
  values (btrim(p_nombre), auth.uid(), coalesce(p_ciego, true), v_alc) returning id into v_id;
  return jsonb_build_object('conteo_id', v_id);
end $$;

-- Lo que se cuenta, para todos. stock_sistema (el stock al momento de contar) solo lo ven quien
-- revisa (propietario, contadora) o, si el conteo no es a ciegas o ya se cerró, cualquiera.
-- La tabla conteo_items queda sin SELECT sobre stock_sistema para authenticated (ver _aplicar_permisos):
-- por REST solo se lee por esta vista. La vista corre con los permisos de su dueño (no security_invoker)
-- y filtra ella misma por perfil activo.
create or replace view public.v_conteo_items with (security_barrier = true) as
select ci.conteo_id, ci.producto_id, ci.contado, ci.contado_por, ci.contado_en,
       case when (select public.ve_costos()) or not co.ciego or co.estado <> 'abierto'
            then ci.stock_sistema end as stock_sistema
from public.conteo_items ci
join public.conteos co on co.id = ci.conteo_id
where (select public.mi_rol()) is not null;

-- Lista de conteos con cuántos artículos lleva cada uno (una sola consulta).
create or replace view public.v_conteos with (security_invoker = true) as
select co.id, co.nombre, co.estado, co.ciego, co.alcance, co.creado_por, co.creado_en, co.aplicado_en, co.aplicado_por,
       (select count(*) from public.conteo_items ci where ci.conteo_id = co.id)::int as n_items
from public.conteos co;

-- Permisos: igual que en 0002, salvo conteo_items (sin la columna stock_sistema).
create or replace function public._aplicar_permisos() returns void
language plpgsql set search_path = public, pg_temp as $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as obj, c.relname, c.relkind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  loop
    if r.relkind in ('r', 'p') then
      execute format('alter table %s enable row level security', r.obj);
    end if;
    execute format('revoke all on %s from public, anon, authenticated', r.obj);
    execute format('grant all on %s to service_role', r.obj);
    if r.relname in ('venta_xml', 'nc_xml', 'sri_firma') then
      null;
    elsif r.relname = 'conteo_items' then
      execute format('grant select (conteo_id, producto_id, contado, contado_por, contado_en) on %s to authenticated', r.obj);
    else
      execute format('grant select on %s to authenticated', r.obj);
    end if;
  end loop;

  for r in
    select c.oid::regclass as obj
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'S'
  loop
    execute format('revoke all on sequence %s from public, anon, authenticated', r.obj);
    execute format('grant all on sequence %s to service_role', r.obj);
  end loop;

  for r in
    select p.oid::regprocedure as fn, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.fn);
    if r.proname like '\_%' then
      null;
    elsif r.proname in ('venta_marcar_sri', 'nc_marcar_sri') then
      execute format('grant execute on function %s to service_role', r.fn);
    else
      execute format('grant execute on function %s to authenticated, service_role', r.fn);
    end if;
  end loop;
end $$;

-- ================================================================ 4. margen sin inventar costos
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
             'unidades', x.unidades, 'venta', x.venta,
             'venta_con_costo', coalesce(x.venta_con_costo, 0), 'venta_sin_costo', coalesce(x.venta_sin_costo, 0),
             'costo', round(coalesce(x.costo, 0), 2),
             'ganancia', case when x.n_con_costo > 0 then round(x.venta_con_costo - x.costo, 2) end,
             'margen', case when x.venta_con_costo > 0 then round((x.venta_con_costo - x.costo) / x.venta_con_costo * 100, 2) end,
             'lineas_sin_costo', x.sin_costo)
           order by case when x.n_con_costo > 0 then x.venta_con_costo - x.costo end desc nulls last, x.venta desc)
    from (
      select producto_id, sum(cant) as unidades, sum(venta) as venta,
             sum(venta) filter (where costo is not null) as venta_con_costo,
             sum(venta) filter (where costo is null) as venta_sin_costo,
             sum(costo) as costo,
             count(*) filter (where costo is not null) as n_con_costo,
             count(*) filter (where costo is null and es_venta) as sin_costo
      from (
        select vi.producto_id, vi.cantidad as cant, vi.total as venta,
               vi.cantidad * c.costo_unit as costo, true as es_venta
        from public.ventas v join public.venta_items vi on vi.venta_id = v.id
        left join public.venta_item_costos c on c.venta_item_id = vi.id
        where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' and vi.producto_id is not null
        union all
        select ni.producto_id, -ni.cantidad, -ni.total, -ni.cantidad * c.costo_unit, false
        from public.notas_credito nc join public.nc_items ni on ni.nc_id = nc.id
        left join public.venta_item_costos c on c.venta_item_id = ni.venta_item_id
        where nc.fecha >= v_ini and nc.fecha < v_fin and nc.estado = 'emitida' and ni.producto_id is not null
      ) l
      group by producto_id
    ) x join public.productos pr on pr.id = x.producto_id
  ), '[]'::jsonb);
end $$;

select public._aplicar_permisos();
