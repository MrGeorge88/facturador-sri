-- 0003 · Perfil, configuración, productos, precios, costos y clientes
-- Contrato: docs/ESPEC.md §2, §4 "Productos, precios y costos", §8 (adiciones).

-- ---------------------------------------------------------------- identificaciones
-- Cédula ecuatoriana: 10 dígitos, provincia 01-24 o 30, tercer dígito < 6, módulo 10.
create or replace function public._cedula_valida(p text) returns boolean
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  suma int := 0;
  d int;
  i int;
  prov int;
begin
  if p is null or p !~ '^[0-9]{10}$' then
    return false;
  end if;
  prov := substr(p, 1, 2)::int;
  if not (prov between 1 and 24 or prov = 30) then
    return false;
  end if;
  if substr(p, 3, 1)::int >= 6 then
    return false;
  end if;
  for i in 1..9 loop
    d := substr(p, i, 1)::int * (case when i % 2 = 1 then 2 else 1 end);
    if d > 9 then d := d - 9; end if;
    suma := suma + d;
  end loop;
  return (10 - suma % 10) % 10 = substr(p, 10, 1)::int;
end $$;

-- RUC: 13 dígitos que terminan en 001. Persona natural (tercer dígito < 6): los 10
-- primeros deben ser una cédula válida. Sociedades y públicas: solo la forma.
create or replace function public._ruc_valido(p text) returns boolean
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p is null or p !~ '^[0-9]{13}$' or right(p, 3) <> '001' then
    return false;
  end if;
  if substr(p, 3, 1)::int < 6 then
    return public._cedula_valida(left(p, 10));
  end if;
  return true;
end $$;

-- ---------------------------------------------------------------- movimiento de stock
-- Cambia el stock de UN producto y deja el kardex. Quien llama ya tiene (o toma aquí)
-- el bloqueo de la fila. Devuelve el stock resultante.
create or replace function public._mover_stock(
  p_producto_id bigint, p_delta numeric, p_tipo text,
  p_ref_tabla text, p_ref_id bigint, p_nota text default null
) returns numeric
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_stock numeric;
begin
  update public.productos set stock = stock + p_delta
   where id = p_producto_id
   returning stock into v_stock;
  if not found then
    raise exception 'El artículo % no existe', p_producto_id;
  end if;
  insert into public.movimientos (producto_id, tipo, cantidad, stock_despues, ref_tabla, ref_id, usuario_id, nota)
  values (p_producto_id, p_tipo, p_delta, v_stock, p_ref_tabla, p_ref_id, auth.uid(), p_nota);
  return v_stock;
end $$;

-- ---------------------------------------------------------------- perfil
create or replace function public.reclamar_propietario(p_nombre text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'Debe iniciar sesión' using errcode = '42501';
  end if;
  if coalesce(btrim(p_nombre), '') = '' then
    raise exception 'Escriba su nombre';
  end if;
  -- Serializa reclamos simultáneos
  perform pg_advisory_xact_lock(hashtext('reclamar_propietario'));
  if exists (select 1 from public.perfiles) then
    raise exception 'El sistema ya tiene propietario. Pídale que le cree su usuario.';
  end if;
  insert into public.perfiles (id, nombre, rol) values (auth.uid(), btrim(p_nombre), 'propietario');
  return jsonb_build_object('ok', true, 'rol', 'propietario');
end $$;

create or replace function public.mi_perfil() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p.id, 'nombre', p.nombre, 'rol', p.rol, 'activo', p.activo,
                            'email', u.email, 'hay_propietario', true)
  from public.perfiles p left join auth.users u on u.id = p.id
  where p.id = auth.uid()
  union all
  select jsonb_build_object('id', auth.uid(), 'nombre', null, 'rol', null, 'activo', false,
                            'email', (select email from auth.users where id = auth.uid()),
                            'hay_propietario', exists (select 1 from public.perfiles where rol = 'propietario'))
  where auth.uid() is not null and not exists (select 1 from public.perfiles where id = auth.uid())
$$;

-- ---------------------------------------------------------------- configuración
create or replace function public.config_guardar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.config;
  n public.config;
  v_max bigint;
begin
  perform public._exigir_propietario();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos de configuración inválidos';
  end if;
  select * into c from public.config where id = 1 for update;
  n := jsonb_populate_record(c, p - 'id');

  if n.margen_defecto is null or n.margen_defecto < 0 or n.margen_defecto >= 100 then
    raise exception 'El margen por defecto debe estar entre 0 y 99';
  end if;
  if n.descuento_max_cajero is null or n.descuento_max_cajero < 0 or n.descuento_max_cajero > 100 then
    raise exception 'El descuento máximo del cajero debe estar entre 0 y 100';
  end if;
  if n.establecimiento !~ '^[0-9]{3}$' or n.punto_emision !~ '^[0-9]{3}$' then
    raise exception 'Establecimiento y punto de emisión son de 3 dígitos';
  end if;
  if n.ruc is not null and not public._ruc_valido(n.ruc) then
    raise exception 'El RUC del negocio no es válido';
  end if;

  -- Los secuenciales solo pueden fijarse para continuar la numeración, nunca por
  -- debajo de un número ya emitido en ese establecimiento/punto.
  if n.secuencial_factura is distinct from c.secuencial_factura then
    select max(split_part(numero, '-', 3)::bigint) into v_max
      from public.ventas where numero like n.establecimiento || '-' || n.punto_emision || '-%';
    if n.secuencial_factura < coalesce(v_max, 0) then
      raise exception 'El secuencial de factura no puede ser menor que el último emitido (%)', v_max;
    end if;
  end if;
  if n.secuencial_nc is distinct from c.secuencial_nc then
    select max(split_part(numero, '-', 3)::bigint) into v_max
      from public.notas_credito where numero like n.establecimiento || '-' || n.punto_emision || '-%';
    if n.secuencial_nc < coalesce(v_max, 0) then
      raise exception 'El secuencial de nota de crédito no puede ser menor que el último emitido (%)', v_max;
    end if;
  end if;

  update public.config set
    razon_social = n.razon_social, nombre_comercial = n.nombre_comercial, ruc = n.ruc,
    direccion = n.direccion, telefono = n.telefono, email = n.email,
    establecimiento = n.establecimiento, punto_emision = n.punto_emision,
    secuencial_factura = n.secuencial_factura, secuencial_nc = n.secuencial_nc,
    iva_pct = n.iva_pct, margenes = n.margenes, margen_defecto = n.margen_defecto,
    descuento_max_cajero = n.descuento_max_cajero, permitir_stock_negativo = n.permitir_stock_negativo,
    ambiente_sri = n.ambiente_sri, obligado_contabilidad = n.obligado_contabilidad,
    leyenda_regimen = n.leyenda_regimen, ruc_proveedor_sistema = n.ruc_proveedor_sistema
  where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- productos
create or replace function public.producto_guardar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint;
  o public.productos;
  n public.productos;
  -- campos que esta función nunca toca
  v_p jsonb := p - 'id' - 'stock' - 'ultima_venta' - 'vendido_anio' - 'creado_en' - 'updated_at';
begin
  perform public._exigir_propietario();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos del artículo inválidos';
  end if;
  v_id := nullif(p->>'id', '')::bigint;

  if v_id is not null then
    select * into o from public.productos where id = v_id for update;
    if not found then
      raise exception 'El artículo no existe';
    end if;
  else
    o := jsonb_populate_record(null::public.productos,
           jsonb_build_object('unidad', 'UND', 'precio', 0, 'iva_pct', (select iva_pct from public.config where id = 1),
                              'stock', 0, 'stock_min', 0, 'vendido_anio', 0, 'activo', true));
  end if;
  n := jsonb_populate_record(o, v_p);
  n.codigo := btrim(n.codigo);
  n.nombre := btrim(n.nombre);

  if coalesce(n.codigo, '') = '' then raise exception 'Falta el código del artículo'; end if;
  if coalesce(n.nombre, '') = '' then raise exception 'Falta el nombre del artículo'; end if;
  if n.precio is null or n.precio < 0 then raise exception 'El precio no puede ser negativo'; end if;
  if n.precio_oferta is not null and n.precio_oferta < 0 then raise exception 'El precio de oferta no puede ser negativo'; end if;
  if n.iva_pct is null or n.iva_pct < 0 then raise exception 'El IVA del artículo no es válido'; end if;
  if exists (select 1 from public.productos where codigo = n.codigo and id is distinct from v_id) then
    raise exception 'Ya existe un artículo con el código %', n.codigo;
  end if;

  if v_id is null then
    insert into public.productos (codigo, nombre, alterno, aplicacion, categoria, unidad, ubicacion,
                                  precio, precio_oferta, iva_pct, stock_min, activo)
    values (n.codigo, n.nombre, n.alterno, n.aplicacion, n.categoria, coalesce(n.unidad, 'UND'), n.ubicacion,
            n.precio, n.precio_oferta, n.iva_pct, coalesce(n.stock_min, 0), coalesce(n.activo, true))
    returning id into v_id;
  else
    update public.productos set
      codigo = n.codigo, nombre = n.nombre, alterno = n.alterno, aplicacion = n.aplicacion,
      categoria = n.categoria, unidad = coalesce(n.unidad, 'UND'), ubicacion = n.ubicacion,
      precio = n.precio, precio_oferta = n.precio_oferta, iva_pct = n.iva_pct,
      stock_min = n.stock_min, activo = coalesce(n.activo, true)
    where id = v_id;
  end if;
  return jsonb_build_object('producto_id', v_id);
end $$;

create or replace function public.stock_ajustar(p_producto_id bigint, p_nuevo_stock numeric, p_nota text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_stock numeric;
begin
  perform public._exigir_propietario();
  if p_nuevo_stock is null then
    raise exception 'Indique el stock nuevo';
  end if;
  select stock into v_stock from public.productos where id = p_producto_id for update;
  if not found then
    raise exception 'El artículo no existe';
  end if;
  if round(p_nuevo_stock, 2) <> v_stock then
    perform public._mover_stock(p_producto_id, round(p_nuevo_stock, 2) - v_stock, 'ajuste',
                                'productos', p_producto_id, nullif(btrim(p_nota), ''));
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.precios_aplicar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_n int;
begin
  perform public._exigir_propietario();
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'Lista de precios inválida';
  end if;
  if exists (select 1 from jsonb_to_recordset(p) as x(producto_id bigint, precio numeric)
             where x.precio is null or x.precio < 0 or x.producto_id is null) then
    raise exception 'Hay precios vacíos o negativos en la lista';
  end if;
  perform 1 from public.productos
    where id in (select (e->>'producto_id')::bigint from jsonb_array_elements(p) e)
    order by id for update;
  with x as (
    select distinct on (producto_id) producto_id, round(precio, 4) as precio
    from jsonb_to_recordset(p) as x(producto_id bigint, precio numeric)
  )
  update public.productos pr set precio = x.precio
    from x where pr.id = x.producto_id and pr.precio is distinct from x.precio;
  get diagnostics v_n = row_count;
  return jsonb_build_object('n', v_n);
end $$;

create or replace function public.oferta_fijar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_n int;
begin
  perform public._exigir_propietario();
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'Lista de ofertas inválida';
  end if;
  if exists (select 1 from jsonb_to_recordset(p) as x(producto_id bigint, precio_oferta numeric)
             where x.producto_id is null or x.precio_oferta < 0) then
    raise exception 'Hay ofertas inválidas en la lista';
  end if;
  perform 1 from public.productos
    where id in (select (e->>'producto_id')::bigint from jsonb_array_elements(p) e)
    order by id for update;
  with x as (
    select distinct on (producto_id) producto_id, round(precio_oferta, 4) as precio_oferta
    from jsonb_to_recordset(p) as x(producto_id bigint, precio_oferta numeric)
  )
  update public.productos pr set precio_oferta = x.precio_oferta
    from x where pr.id = x.producto_id and pr.precio_oferta is distinct from x.precio_oferta;
  get diagnostics v_n = row_count;
  return jsonb_build_object('n', v_n);
end $$;

-- Costo manual: fija costo_ultimo; el promedio solo se reemplaza si no había uno
-- confiable (si lo había, se conserva: lo mueven las compras).
create or replace function public.costo_guardar(p_producto_id bigint, p_costo numeric, p_confiable boolean)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_propietario();
  if p_costo is null or p_costo < 0 then
    raise exception 'El costo no puede ser negativo';
  end if;
  if not exists (select 1 from public.productos where id = p_producto_id) then
    raise exception 'El artículo no existe';
  end if;
  insert into public.producto_costos as pc (producto_id, costo_ultimo, costo_promedio, confiable, fuente)
  values (p_producto_id, round(p_costo, 4), round(p_costo, 4), coalesce(p_confiable, true), 'manual')
  on conflict (producto_id) do update set
    costo_ultimo = excluded.costo_ultimo,
    costo_promedio = case when pc.costo_promedio is null or not pc.confiable
                          then excluded.costo_promedio else pc.costo_promedio end,
    confiable = excluded.confiable,
    fuente = 'manual';
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- clientes
-- Crea o actualiza (por id, o por identificación). Valida cédula/RUC al crear o al
-- cambiar la identificación. Devuelve el id.
create or replace function public._cliente_upsert(p jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint := nullif(p->>'id', '')::bigint;
  v_ident text := regexp_replace(coalesce(p->>'identificacion', ''), '\s', '', 'g');
  v_tipo text := nullif(btrim(coalesce(p->>'tipo_id', '')), '');
  v_nombre text := nullif(btrim(coalesce(p->>'nombre', '')), '');
  o public.clientes;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos del cliente inválidos';
  end if;
  if v_id is not null then
    select * into o from public.clientes where id = v_id for update;
    if not found then raise exception 'El cliente no existe'; end if;
  elsif v_ident <> '' then
    select * into o from public.clientes where identificacion = v_ident for update;
    v_id := o.id;
  end if;

  if v_ident = '' then
    v_ident := o.identificacion;
  end if;
  if coalesce(v_ident, '') = '' then
    raise exception 'Falta la cédula, RUC o pasaporte del cliente';
  end if;
  if v_ident = '9999999999999' then
    raise exception 'El 9999999999999 es consumidor final: no se registra como cliente';
  end if;
  if v_tipo is null then
    v_tipo := case when v_ident = o.identificacion then coalesce(o.tipo_id, '') else '' end;
    if v_tipo = '' then
      v_tipo := case when v_ident ~ '^[0-9]{10}$' then 'cedula'
                     when v_ident ~ '^[0-9]{13}$' then 'ruc'
                     else 'pasaporte' end;
    end if;
  end if;
  if v_tipo not in ('cedula', 'ruc', 'pasaporte') then
    raise exception 'Tipo de identificación inválido (cedula, ruc o pasaporte)';
  end if;
  if v_ident is distinct from o.identificacion then
    if v_tipo = 'cedula' and not public._cedula_valida(v_ident) then
      raise exception 'La cédula % no es válida', v_ident;
    elsif v_tipo = 'ruc' and not public._ruc_valido(v_ident) then
      raise exception 'El RUC % no es válido', v_ident;
    elsif v_tipo = 'pasaporte' and length(v_ident) < 3 then
      raise exception 'El pasaporte es demasiado corto';
    end if;
    if exists (select 1 from public.clientes where identificacion = v_ident and id is distinct from v_id) then
      raise exception 'Ya existe otro cliente con la identificación %', v_ident;
    end if;
  end if;
  v_nombre := coalesce(v_nombre, o.nombre);
  if v_nombre is null then
    raise exception 'Falta el nombre del cliente';
  end if;

  if v_id is null then
    insert into public.clientes (identificacion, tipo_id, nombre, telefono, email, direccion, activo)
    values (v_ident, v_tipo, v_nombre,
            nullif(btrim(p->>'telefono'), ''), nullif(btrim(p->>'email'), ''), nullif(btrim(p->>'direccion'), ''),
            coalesce((p->>'activo')::boolean, true))
    returning id into v_id;
  else
    update public.clientes set
      identificacion = v_ident, tipo_id = v_tipo, nombre = v_nombre,
      telefono  = case when p ? 'telefono'  then nullif(btrim(p->>'telefono'), '')  else telefono end,
      email     = case when p ? 'email'     then nullif(btrim(p->>'email'), '')     else email end,
      direccion = case when p ? 'direccion' then nullif(btrim(p->>'direccion'), '') else direccion end,
      activo    = case when p ? 'activo' and public.es_propietario() then coalesce((p->>'activo')::boolean, true) else activo end
    where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.cliente_guardar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_vendedor();
  return jsonb_build_object('cliente_id', public._cliente_upsert(p));
end $$;

select public._aplicar_permisos();
