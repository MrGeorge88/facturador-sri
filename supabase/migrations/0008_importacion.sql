-- 0008 · Importación desde Kohinor (propietario)
-- Contrato: docs/ESPEC.md §4 "Importación". Todo en SQL por conjuntos (sin N+1):
-- 1.000 artículos por llamada deben entrar muy por debajo de 2 s.
-- "Campo presente" = clave con valor no nulo (y texto no vacío). Lo ausente o nulo no pisa.

create or replace function public._importacion_abierta(p_id bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.importaciones where id = p_id) then
    raise exception 'La importación % no existe', p_id;
  end if;
  if exists (select 1 from public.importaciones where id = p_id and cerrada_en is not null) then
    raise exception 'La importación % ya está cerrada', p_id;
  end if;
end $$;

create or replace function public.importacion_abrir(p_tipo text, p_archivo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint;
begin
  perform public._exigir_propietario();
  if coalesce(btrim(p_tipo), '') = '' then
    raise exception 'Indique el tipo de importación';
  end if;
  insert into public.importaciones (tipo, archivo, usuario_id)
  values (btrim(p_tipo), p_archivo, auth.uid()) returning id into v_id;
  return jsonb_build_object('importacion_id', v_id);
end $$;

create or replace function public.importacion_cerrar(p_importacion_id bigint, p_resumen jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_propietario();
  perform public._importacion_abierta(p_importacion_id);
  update public.importaciones set resumen = p_resumen, cerrada_en = now() where id = p_importacion_id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- productos
create or replace function public.importar_productos(p_importacion_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_total int;
  v_nuevos int;
  v_cambiados int;
  v_malo text;
begin
  perform public._exigir_propietario();
  perform public._importacion_abierta(p_importacion_id);
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'La lista de artículos no es válida';
  end if;
  if jsonb_array_length(p) > 1000 then
    raise exception 'Máximo 1.000 artículos por llamada (llegaron %)', jsonb_array_length(p);
  end if;

  drop table if exists pg_temp._imp_prod;
  create temp table _imp_prod on commit drop as
  select distinct on (codigo) *
  from (
    select btrim(r.codigo) as codigo,
           nullif(btrim(r.nombre), '') as nombre,
           nullif(btrim(r.alterno), '') as alterno,
           nullif(btrim(r.aplicacion), '') as aplicacion,
           nullif(btrim(r.categoria), '') as categoria,
           nullif(btrim(r.unidad), '') as unidad,
           round(r.precio, 4) as precio,
           round(r.stock, 2) as stock,
           round(r.costo_ultimo, 4) as costo_ultimo,
           round(r.costo_promedio, 4) as costo_promedio,
           r.costo_confiable,
           nullif(btrim(r.costo_fuente), '') as costo_fuente,
           round(r.vendido_anio, 2) as vendido_anio,
           r.ultima_venta,
           o.ord,
           null::bigint as pid,
           null::numeric as stock_antes,
           false as es_nuevo
    from jsonb_array_elements(p) with ordinality as o(e, ord)
    cross join lateral jsonb_to_record(o.e) as r(
      codigo text, nombre text, alterno text, aplicacion text, categoria text, unidad text,
      precio numeric, stock numeric, costo_ultimo numeric, costo_promedio numeric,
      costo_confiable boolean, costo_fuente text, vendido_anio numeric, ultima_venta date)
    where coalesce(btrim(r.codigo), '') <> ''
  ) s
  order by codigo, ord desc;   -- si un código se repite, gana la última fila

  select codigo into v_malo from _imp_prod
   where precio < 0 or costo_ultimo < 0 or costo_promedio < 0
      or (costo_fuente is not null and costo_fuente not in ('compra', 'kohinor', 'estimado', 'manual'))
   limit 1;
  if found then
    raise exception 'Datos inválidos en el artículo % (precio/costo negativo o fuente desconocida)', v_malo;
  end if;

  -- Bloqueo en orden de id (mismo orden que ventas y compras: sin interbloqueos)
  perform 1 from public.productos where codigo in (select codigo from _imp_prod) order by id for update;

  update _imp_prod i set pid = pr.id, stock_antes = pr.stock
    from public.productos pr where pr.codigo = i.codigo;
  update _imp_prod set es_nuevo = true where pid is null;

  select codigo into v_malo from _imp_prod where es_nuevo and nombre is null limit 1;
  if found then
    raise exception 'El artículo % es nuevo y no trae nombre', v_malo;
  end if;

  select count(*), count(*) filter (where es_nuevo) into v_total, v_nuevos from _imp_prod;

  -- Cambios en artículos existentes (antes de aplicarlos)
  with ins as (
    insert into public.importacion_cambios (importacion_id, entidad, clave, campo, antes, despues)
    select p_importacion_id, 'producto', i.codigo, c.campo, c.antes, c.despues
    from _imp_prod i
    join public.productos pr on pr.id = i.pid
    left join public.producto_costos pc on pc.producto_id = i.pid
    cross join lateral (values
      ('nombre', pr.nombre, i.nombre),
      ('alterno', pr.alterno, i.alterno),
      ('aplicacion', pr.aplicacion, i.aplicacion),
      ('categoria', pr.categoria, i.categoria),
      ('unidad', pr.unidad, i.unidad),
      ('precio', pr.precio::text, i.precio::text),
      ('stock', pr.stock::text, i.stock::text),
      ('vendido_anio', pr.vendido_anio::text, i.vendido_anio::text),
      ('ultima_venta', pr.ultima_venta::text, i.ultima_venta::text),
      ('costo_ultimo', pc.costo_ultimo::text, i.costo_ultimo::text),
      ('costo_promedio', pc.costo_promedio::text, i.costo_promedio::text),
      ('costo_confiable', pc.confiable::text, i.costo_confiable::text),
      ('costo_fuente', pc.fuente, i.costo_fuente)
    ) as c(campo, antes, despues)
    where not i.es_nuevo and c.despues is not null and c.antes is distinct from c.despues
    returning clave
  )
  select count(distinct clave) into v_cambiados from ins;

  insert into public.importacion_cambios (importacion_id, entidad, clave, campo, antes, despues)
  select p_importacion_id, 'producto', codigo, 'nuevo', null, nombre from _imp_prod where es_nuevo;

  update public.productos pr set
    nombre = coalesce(i.nombre, pr.nombre),
    alterno = coalesce(i.alterno, pr.alterno),
    aplicacion = coalesce(i.aplicacion, pr.aplicacion),
    categoria = coalesce(i.categoria, pr.categoria),
    unidad = coalesce(i.unidad, pr.unidad),
    precio = coalesce(i.precio, pr.precio),
    stock = coalesce(i.stock, pr.stock),
    vendido_anio = coalesce(i.vendido_anio, pr.vendido_anio),
    ultima_venta = coalesce(i.ultima_venta, pr.ultima_venta)
  from _imp_prod i
  where pr.id = i.pid and not i.es_nuevo
    and (   (i.nombre is not null and i.nombre is distinct from pr.nombre)
         or (i.alterno is not null and i.alterno is distinct from pr.alterno)
         or (i.aplicacion is not null and i.aplicacion is distinct from pr.aplicacion)
         or (i.categoria is not null and i.categoria is distinct from pr.categoria)
         or (i.unidad is not null and i.unidad is distinct from pr.unidad)
         or (i.precio is not null and i.precio is distinct from pr.precio)
         or (i.stock is not null and i.stock is distinct from pr.stock)
         or (i.vendido_anio is not null and i.vendido_anio is distinct from pr.vendido_anio)
         or (i.ultima_venta is not null and i.ultima_venta is distinct from pr.ultima_venta));

  insert into public.productos (codigo, nombre, alterno, aplicacion, categoria, unidad, precio, iva_pct,
                                stock, vendido_anio, ultima_venta)
  select codigo, nombre, alterno, aplicacion, categoria, coalesce(unidad, 'UND'), coalesce(precio, 0),
         (select iva_pct from public.config where id = 1),
         coalesce(stock, 0), coalesce(vendido_anio, 0), ultima_venta
  from _imp_prod where es_nuevo;

  update _imp_prod i set pid = pr.id from public.productos pr where pr.codigo = i.codigo and i.es_nuevo;

  -- Kardex: todo cambio de stock por carga
  insert into public.movimientos (producto_id, tipo, cantidad, stock_despues, ref_tabla, ref_id, usuario_id, nota)
  select pid, 'carga', stock - coalesce(stock_antes, 0), stock, 'importaciones', p_importacion_id, auth.uid(),
         'Carga desde importación'
  from _imp_prod
  where stock is not null and stock is distinct from coalesce(stock_antes, 0);

  -- Costos: actualizar los existentes (solo campos presentes) e insertar los que faltan
  update public.producto_costos pc set
    costo_ultimo = coalesce(i.costo_ultimo, pc.costo_ultimo),
    costo_promedio = coalesce(i.costo_promedio, pc.costo_promedio),
    confiable = coalesce(i.costo_confiable, pc.confiable),
    fuente = coalesce(i.costo_fuente, pc.fuente)
  from _imp_prod i
  where pc.producto_id = i.pid
    and (   (i.costo_ultimo is not null and i.costo_ultimo is distinct from pc.costo_ultimo)
         or (i.costo_promedio is not null and i.costo_promedio is distinct from pc.costo_promedio)
         or (i.costo_confiable is not null and i.costo_confiable is distinct from pc.confiable)
         or (i.costo_fuente is not null and i.costo_fuente is distinct from pc.fuente));

  insert into public.producto_costos (producto_id, costo_ultimo, costo_promedio, confiable, fuente)
  select i.pid, i.costo_ultimo, i.costo_promedio, coalesce(i.costo_confiable, true), coalesce(i.costo_fuente, 'kohinor')
  from _imp_prod i
  where (i.costo_ultimo is not null or i.costo_promedio is not null or i.costo_confiable is not null or i.costo_fuente is not null)
    and not exists (select 1 from public.producto_costos pc where pc.producto_id = i.pid);

  return jsonb_build_object('nuevos', v_nuevos, 'cambiados', v_cambiados,
                            'iguales', v_total - v_nuevos - v_cambiados);
end $$;

-- ---------------------------------------------------------------- clientes
-- Por identificación. Tolerante con datos viejos: no valida dígito verificador,
-- solo infiere el tipo. Omite vacíos y consumidor final.
create or replace function public.importar_clientes(p_importacion_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_total int;
  v_nuevos int;
  v_cambiados int;
  v_omitidos int;
begin
  perform public._exigir_propietario();
  perform public._importacion_abierta(p_importacion_id);
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'La lista de clientes no es válida';
  end if;
  if jsonb_array_length(p) > 1000 then
    raise exception 'Máximo 1.000 clientes por llamada';
  end if;

  drop table if exists pg_temp._imp_cli;
  create temp table _imp_cli on commit drop as
  select distinct on (identificacion) *
  from (
    select regexp_replace(coalesce(r.identificacion, ''), '\s', '', 'g') as identificacion,
           coalesce(nullif(btrim(r.tipo_id), ''),
             case when regexp_replace(coalesce(r.identificacion, ''), '\s', '', 'g') ~ '^[0-9]{10}$' then 'cedula'
                  when regexp_replace(coalesce(r.identificacion, ''), '\s', '', 'g') ~ '^[0-9]{13}$' then 'ruc'
                  else 'pasaporte' end) as tipo_id,
           nullif(btrim(r.nombre), '') as nombre,
           nullif(btrim(r.telefono), '') as telefono,
           nullif(btrim(r.email), '') as email,
           nullif(btrim(r.direccion), '') as direccion,
           o.ord, null::bigint as cid
    from jsonb_array_elements(p) with ordinality as o(e, ord)
    cross join lateral jsonb_to_record(o.e) as r(identificacion text, tipo_id text, nombre text,
                                                 telefono text, email text, direccion text)
  ) s
  where identificacion <> '' and identificacion <> '9999999999999' and nombre is not null
    and tipo_id in ('cedula', 'ruc', 'pasaporte')
  order by identificacion, ord desc;

  select count(*) into v_total from _imp_cli;
  v_omitidos := jsonb_array_length(p) - v_total;

  perform 1 from public.clientes where identificacion in (select identificacion from _imp_cli) order by id for update;
  update _imp_cli i set cid = c.id from public.clientes c where c.identificacion = i.identificacion;
  select count(*) into v_nuevos from _imp_cli where cid is null;

  with ins as (
    insert into public.importacion_cambios (importacion_id, entidad, clave, campo, antes, despues)
    select p_importacion_id, 'cliente', i.identificacion, c.campo, c.antes, c.despues
    from _imp_cli i join public.clientes cl on cl.id = i.cid
    cross join lateral (values
      ('nombre', cl.nombre, i.nombre), ('tipo_id', cl.tipo_id, i.tipo_id),
      ('telefono', cl.telefono, i.telefono), ('email', cl.email, i.email), ('direccion', cl.direccion, i.direccion)
    ) as c(campo, antes, despues)
    where c.despues is not null and c.antes is distinct from c.despues
    returning clave
  )
  select count(distinct clave) into v_cambiados from ins;

  insert into public.importacion_cambios (importacion_id, entidad, clave, campo, antes, despues)
  select p_importacion_id, 'cliente', identificacion, 'nuevo', null, nombre from _imp_cli where cid is null;

  update public.clientes c set
    nombre = coalesce(i.nombre, c.nombre), tipo_id = coalesce(i.tipo_id, c.tipo_id),
    telefono = coalesce(i.telefono, c.telefono), email = coalesce(i.email, c.email),
    direccion = coalesce(i.direccion, c.direccion)
  from _imp_cli i where c.id = i.cid;

  insert into public.clientes (identificacion, tipo_id, nombre, telefono, email, direccion)
  select identificacion, tipo_id, nombre, telefono, email, direccion from _imp_cli where cid is null;

  return jsonb_build_object('nuevos', v_nuevos, 'cambiados', v_cambiados,
                            'iguales', v_total - v_nuevos - v_cambiados, 'omitidos', v_omitidos);
end $$;

-- ---------------------------------------------------------------- proveedores
create or replace function public.importar_proveedores(p_importacion_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_total int;
  v_nuevos int;
  v_cambiados int;
begin
  perform public._exigir_propietario();
  perform public._importacion_abierta(p_importacion_id);
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'La lista de proveedores no es válida';
  end if;
  if jsonb_array_length(p) > 1000 then
    raise exception 'Máximo 1.000 proveedores por llamada';
  end if;

  drop table if exists pg_temp._imp_prov;
  create temp table _imp_prov on commit drop as
  select distinct on (ruc) *
  from (
    select regexp_replace(coalesce(r.ruc, ''), '\s', '', 'g') as ruc,
           nullif(btrim(r.nombre), '') as nombre,
           nullif(btrim(r.telefono), '') as telefono,
           nullif(btrim(r.email), '') as email,
           o.ord, null::bigint as pid
    from jsonb_array_elements(p) with ordinality as o(e, ord)
    cross join lateral jsonb_to_record(o.e) as r(ruc text, nombre text, telefono text, email text)
  ) s
  where ruc <> '' and nombre is not null
  order by ruc, ord desc;

  select count(*) into v_total from _imp_prov;
  perform 1 from public.proveedores where ruc in (select ruc from _imp_prov) order by id for update;
  update _imp_prov i set pid = pv.id from public.proveedores pv where pv.ruc = i.ruc;
  select count(*) into v_nuevos from _imp_prov where pid is null;

  with ins as (
    insert into public.importacion_cambios (importacion_id, entidad, clave, campo, antes, despues)
    select p_importacion_id, 'proveedor', i.ruc, c.campo, c.antes, c.despues
    from _imp_prov i join public.proveedores pv on pv.id = i.pid
    cross join lateral (values
      ('nombre', pv.nombre, i.nombre), ('telefono', pv.telefono, i.telefono), ('email', pv.email, i.email)
    ) as c(campo, antes, despues)
    where c.despues is not null and c.antes is distinct from c.despues
    returning clave
  )
  select count(distinct clave) into v_cambiados from ins;

  insert into public.importacion_cambios (importacion_id, entidad, clave, campo, antes, despues)
  select p_importacion_id, 'proveedor', ruc, 'nuevo', null, nombre from _imp_prov where pid is null;

  update public.proveedores pv set
    nombre = coalesce(i.nombre, pv.nombre), telefono = coalesce(i.telefono, pv.telefono),
    email = coalesce(i.email, pv.email)
  from _imp_prov i where pv.id = i.pid;

  insert into public.proveedores (ruc, nombre, telefono, email)
  select ruc, nombre, telefono, email from _imp_prov where pid is null;

  return jsonb_build_object('nuevos', v_nuevos, 'cambiados', v_cambiados,
                            'iguales', v_total - v_nuevos - v_cambiados,
                            'omitidos', jsonb_array_length(p) - v_total);
end $$;

-- ---------------------------------------------------------------- historial de compras
-- p = [{proveedor:{ruc, nombre}, numero_factura, clave_acceso?, fecha, subtotal?, iva?, total?,
--       items:[{codigo? | producto_id?, codigo_proveedor?, descripcion, cantidad, costo_unit, iva_pct?}]}]
-- Origen 'kohinor'. NO toca stock ni costos. Omite facturas ya registradas (misma clave de
-- acceso, o mismo proveedor + número). Marca atípicas las líneas fuera de rango.
create or replace function public.importar_compras_historial(p_importacion_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c jsonb;
  v_prov bigint;
  v_compra bigint;
  v_compras int := 0;
  v_items int := 0;
  v_omitidas int := 0;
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

  -- Proveedores de una vez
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
    if coalesce(c->'proveedor'->>'ruc', '') <> '' then
      select id into v_prov from public.proveedores
       where ruc = regexp_replace(c->'proveedor'->>'ruc', '\s', '', 'g');
    elsif coalesce(btrim(c->'proveedor'->>'nombre'), '') <> '' then
      select id into v_prov from public.proveedores where upper(nombre) = upper(btrim(c->'proveedor'->>'nombre')) limit 1;
      if v_prov is null then
        insert into public.proveedores (nombre) values (btrim(c->'proveedor'->>'nombre')) returning id into v_prov;
      end if;
    end if;

    if (nullif(c->>'clave_acceso', '') is not null
          and exists (select 1 from public.compras where clave_acceso = c->>'clave_acceso'))
       or (nullif(c->>'numero_factura', '') is not null
          and exists (select 1 from public.compras where proveedor_id is not distinct from v_prov
                                                     and numero_factura = c->>'numero_factura')) then
      v_omitidas := v_omitidas + 1;
      continue;
    end if;

    insert into public.compras (proveedor_id, numero_factura, clave_acceso, fecha, subtotal, iva, total, origen, usuario_id)
    values (v_prov, nullif(c->>'numero_factura', ''), nullif(c->>'clave_acceso', ''), (c->>'fecha')::date,
            0, 0, 0, 'kohinor', auth.uid())
    returning id into v_compra;

    insert into public.compra_items (compra_id, producto_id, codigo_proveedor, descripcion, cantidad, costo_unit,
                                     iva_pct, total, atipico)
    select v_compra, pr.id, nullif(btrim(r.codigo_proveedor), ''), r.descripcion, r.cantidad, round(r.costo_unit, 4),
           coalesce(r.iva_pct, v_iva_def), round(r.cantidad * r.costo_unit, 2),
           coalesce(
             (pr.precio > 0 and r.costo_unit > pr.precio)
             or (pc.confiable and coalesce(pc.costo_promedio, pc.costo_ultimo) > 0
                 and (r.costo_unit > 3 * coalesce(pc.costo_promedio, pc.costo_ultimo)
                      or r.costo_unit < coalesce(pc.costo_promedio, pc.costo_ultimo) / 3)),
             false)
    from jsonb_array_elements(coalesce(c->'items', '[]'::jsonb)) with ordinality as o(e, ord)
    cross join lateral jsonb_to_record(o.e) as r(
      producto_id bigint, codigo text, codigo_proveedor text, descripcion text,
      cantidad numeric, costo_unit numeric, iva_pct numeric)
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

  return jsonb_build_object('compras', v_compras, 'items', v_items, 'omitidas', v_omitidas);
end $$;

select public._aplicar_permisos();
