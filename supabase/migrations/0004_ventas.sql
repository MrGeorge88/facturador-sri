-- 0004 · Ventas, anulación, notas de crédito y estado SRI
-- Contrato: docs/ESPEC.md §4 "Ventas" y §7.
-- Orden de bloqueos (igual en todo el sistema): config → productos por id ascendente.

-- Totales por tarifa: IVA = Σ por tarifa de round(Σ bases × tarifa / 100, 2).
-- p_lineas: [{total, iva_pct}] (total de línea ya redondeado a 2 y sin IVA).
create or replace function public._totales(p_lineas jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  with g as (
    select x.iva_pct, sum(x.total) as base
    from jsonb_to_recordset(coalesce(p_lineas, '[]'::jsonb)) as x(total numeric, iva_pct numeric)
    group by x.iva_pct
  )
  select jsonb_build_object(
    'subtotal_iva', coalesce(sum(base) filter (where iva_pct > 0), 0),
    'subtotal_0',   coalesce(sum(base) filter (where iva_pct = 0), 0),
    'iva',          coalesce(sum(round(base * iva_pct / 100, 2)), 0),
    'total',        coalesce(sum(base) + sum(round(base * iva_pct / 100, 2)), 0))
  from g
$$;

-- Valida y normaliza pagos. Con método 'credito', su monto pasa a ser el saldo
-- (total − lo pagado por otros medios), así lo guardado siempre suma el total.
create or replace function public._pagos_normalizar(p_pagos jsonb, p_total numeric, p_hay_cliente boolean)
returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_suma numeric := 0;
  v_credito boolean := false;
  v_out jsonb := '[]'::jsonb;
  e jsonb;
  v_m numeric;
begin
  if p_pagos is null or jsonb_typeof(p_pagos) <> 'array' then
    raise exception 'Faltan las formas de pago';
  end if;
  for e in select x from jsonb_array_elements(p_pagos) x loop
    if coalesce(e->>'metodo', '') not in ('efectivo', 'transferencia', 'tarjeta', 'credito') then
      raise exception 'Forma de pago no válida: %', coalesce(e->>'metodo', '(vacía)');
    end if;
    if e->>'metodo' = 'credito' then
      v_credito := true;
      continue;
    end if;
    v_m := round((e->>'monto')::numeric, 2);
    if v_m is null or v_m <= 0 then
      raise exception 'Cada pago debe tener un monto mayor que cero';
    end if;
    v_suma := v_suma + v_m;
    v_out := v_out || (jsonb_build_object('metodo', e->>'metodo', 'monto', v_m)
                       || case when e ? 'abono_id' then jsonb_build_object('abono_id', (e->>'abono_id')::bigint) else '{}'::jsonb end);
  end loop;

  if v_credito then
    if not p_hay_cliente then
      raise exception 'La venta a crédito necesita un cliente con nombre y cédula o RUC';
    end if;
    if v_suma > p_total + 0.01 then
      raise exception 'Los pagos ($%) superan el total ($%)', v_suma, p_total;
    end if;
    if p_total - v_suma > 0 then
      v_out := v_out || jsonb_build_object('metodo', 'credito', 'monto', round(p_total - v_suma, 2));
    end if;
  elsif abs(v_suma - p_total) > 0.01 then
    raise exception 'Los pagos ($%) no cuadran con el total ($%)', v_suma, p_total;
  end if;
  return v_out;
end $$;

-- Núcleo de la venta. p_cuenta_id no nulo = viene de cuenta_cerrar: los ítems traen
-- precio e IVA de la cuenta, no se revisa el piso de precio ni se mueve stock (ya se
-- movió al agregar a la cuenta).
create or replace function public._venta_registrar(p jsonb, p_cuenta_id bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  cfg public.config;
  v_rol text := public.mi_rol();
  v_desde_cuenta boolean := p_cuenta_id is not null;
  v_cf boolean := coalesce((p->>'consumidor_final')::boolean, false);
  v_cli public.clientes;
  v_cli_id bigint;
  v_lineas jsonb := '[]'::jsonb;
  v_tot jsonb;
  v_total numeric;
  v_desc numeric := 0;
  v_pagos jsonb;
  v_venta_id bigint;
  v_numero text;
  v_item_id bigint;
  v_ganancia numeric := 0;
  v_hoy date := public._hoy();
  r record;
  pr public.productos;
  v_bruto numeric;
  v_linea_total numeric;
  v_piso numeric;
  v_costo numeric;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos de la venta inválidos';
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'La venta no tiene artículos';
  end if;
  if jsonb_array_length(p->'items') > 300 then
    raise exception 'Demasiados artículos en una sola venta (máximo 300)';
  end if;

  -- 1) Secuencial: bloquea la fila de config (serializa la numeración)
  select * into cfg from public.config where id = 1 for update;

  -- 2) Bloquea los productos en orden de id
  perform 1 from public.productos
    where id in (select (e->>'producto_id')::bigint from jsonb_array_elements(p->'items') e)
    order by id for update;

  -- 3) Líneas
  for r in
    select (e->>'producto_id')::bigint as producto_id,
           round((e->>'cantidad')::numeric, 2) as cantidad,
           round((e->>'precio_unit')::numeric, 4) as precio_unit,
           round(coalesce((e->>'descuento')::numeric, 0), 2) as descuento,
           (e->>'iva_pct')::numeric as iva_pct_cuenta,
           e->>'codigo' as codigo_cuenta, e->>'descripcion' as descripcion_cuenta,
           o.ord
    from jsonb_array_elements(p->'items') with ordinality as o(e, ord)
    order by o.ord
  loop
    select * into pr from public.productos where id = r.producto_id;
    if not found then
      raise exception 'El artículo % no existe', coalesce(r.producto_id::text, '(sin id)');
    end if;
    if r.cantidad is null or r.cantidad <= 0 then
      raise exception 'Cantidad inválida para %', pr.codigo;
    end if;
    if r.precio_unit is null or r.precio_unit < 0 then
      raise exception 'Precio inválido para %', pr.codigo;
    end if;
    if not v_desde_cuenta and not pr.activo then
      raise exception 'El artículo % está desactivado', pr.codigo;
    end if;
    v_bruto := r.cantidad * r.precio_unit;
    if r.descuento < 0 or r.descuento > round(v_bruto, 2) then
      raise exception 'Descuento inválido en %', pr.codigo;
    end if;
    v_linea_total := round(v_bruto - r.descuento, 2);

    if not v_desde_cuenta and v_rol = 'cajero' then
      v_piso := coalesce(pr.precio_oferta, pr.precio) * (1 - cfg.descuento_max_cajero / 100);
      if v_linea_total < round(r.cantidad * v_piso, 2) then
        raise exception 'Precio por debajo de lo permitido en % (mínimo $% sin IVA por unidad)',
          pr.codigo, round(v_piso, 4);
      end if;
    end if;

    v_desc := v_desc + r.descuento;
    v_lineas := v_lineas || jsonb_build_object(
      'producto_id', pr.id,
      'codigo', case when v_desde_cuenta then coalesce(r.codigo_cuenta, pr.codigo) else pr.codigo end,
      'descripcion', case when v_desde_cuenta then coalesce(r.descripcion_cuenta, pr.nombre) else pr.nombre end,
      'cantidad', r.cantidad, 'precio_unit', r.precio_unit, 'descuento', r.descuento,
      'iva_pct', case when v_desde_cuenta then coalesce(r.iva_pct_cuenta, pr.iva_pct) else pr.iva_pct end,
      'total', v_linea_total);
  end loop;

  -- 4) Stock suficiente (si la configuración lo exige)
  if not v_desde_cuenta and not cfg.permitir_stock_negativo then
    select x.codigo, pr2.stock into r
    from (select (l->>'producto_id')::bigint as producto_id, l->>'codigo' as codigo, sum((l->>'cantidad')::numeric) as cant
          from jsonb_array_elements(v_lineas) l group by 1, 2) x
    join public.productos pr2 on pr2.id = x.producto_id
    where pr2.stock < x.cant
    limit 1;
    if found then
      raise exception 'Stock insuficiente de % (hay %)', r.codigo, r.stock;
    end if;
  end if;

  -- 5) Totales
  v_tot := public._totales(v_lineas);
  v_total := (v_tot->>'total')::numeric;

  -- 6) Cliente
  if jsonb_typeof(p->'cliente') = 'object' then
    if v_cf then
      raise exception 'Indique cliente o consumidor final, no ambos';
    end if;
    v_cli_id := public._cliente_upsert(p->'cliente');
  elsif nullif(p->>'cliente_id', '') is not null then
    if v_cf then
      raise exception 'Indique cliente o consumidor final, no ambos';
    end if;
    v_cli_id := (p->>'cliente_id')::bigint;
  elsif not v_cf then
    raise exception 'Falta el cliente o confirmar que es consumidor final';
  end if;
  if v_cli_id is not null then
    select * into v_cli from public.clientes where id = v_cli_id;
    if not found then
      raise exception 'El cliente no existe';
    end if;
  elsif v_total > 50 then
    raise exception 'A consumidor final no se puede facturar más de $50 (total $%). Pida la cédula o RUC del cliente.', v_total;
  end if;

  -- 7) Pagos
  v_pagos := public._pagos_normalizar(p->'pagos', v_total, v_cli_id is not null);

  -- 8) Número
  update public.config set secuencial_factura = secuencial_factura + 1 where id = 1
    returning establecimiento || '-' || punto_emision || '-' || lpad(secuencial_factura::text, 9, '0')
    into v_numero;

  insert into public.ventas (numero, usuario_id, cliente_id, cliente_identificacion, cliente_nombre,
                             cliente_email, cliente_direccion, subtotal_iva, subtotal_0, descuento, iva, total,
                             pagos, cuenta_id)
  values (v_numero, auth.uid(), v_cli_id,
          coalesce(v_cli.identificacion, '9999999999999'), coalesce(v_cli.nombre, 'CONSUMIDOR FINAL'),
          v_cli.email, v_cli.direccion,
          (v_tot->>'subtotal_iva')::numeric, (v_tot->>'subtotal_0')::numeric, v_desc,
          (v_tot->>'iva')::numeric, v_total, v_pagos, p_cuenta_id)
  returning id into v_venta_id;

  -- 9) Ítems + costo al momento de vender
  for r in select * from jsonb_to_recordset(v_lineas) as x(producto_id bigint, codigo text, descripcion text,
             cantidad numeric, precio_unit numeric, descuento numeric, iva_pct numeric, total numeric)
  loop
    insert into public.venta_items (venta_id, producto_id, codigo, descripcion, cantidad, precio_unit, descuento, iva_pct, total)
    values (v_venta_id, r.producto_id, r.codigo, r.descripcion, r.cantidad, r.precio_unit, r.descuento, r.iva_pct, r.total)
    returning id into v_item_id;
    select coalesce(pc.costo_ultimo, pc.costo_promedio) into v_costo
      from public.producto_costos pc where pc.producto_id = r.producto_id;
    insert into public.venta_item_costos (venta_item_id, costo_unit) values (v_item_id, v_costo);
    if v_costo is not null then
      v_ganancia := v_ganancia + r.total - r.cantidad * v_costo;
    end if;
  end loop;

  -- 10) Stock, kardex y estadística de venta (por producto, en orden de id)
  for r in
    select (l->>'producto_id')::bigint as producto_id, sum((l->>'cantidad')::numeric) as cant
    from jsonb_array_elements(v_lineas) l group by 1 order by 1
  loop
    if not v_desde_cuenta then
      perform public._mover_stock(r.producto_id, -r.cant, 'venta', 'ventas', v_venta_id);
    end if;
    update public.productos set
      vendido_anio = case when ultima_venta is null or extract(year from ultima_venta) < extract(year from v_hoy)
                          then r.cant else vendido_anio + r.cant end,
      ultima_venta = greatest(coalesce(ultima_venta, v_hoy), v_hoy)
    where id = r.producto_id;
  end loop;

  return jsonb_build_object('venta_id', v_venta_id, 'numero', v_numero, 'total', v_total)
      || case when public.ve_costos() then jsonb_build_object('ganancia', round(v_ganancia, 2)) else '{}'::jsonb end;
end $$;

create or replace function public.venta_crear(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_vendedor();
  if p ? 'cuenta_id' and nullif(p->>'cuenta_id', '') is not null then
    raise exception 'Para facturar una cuenta abierta use cerrar cuenta';
  end if;
  return public._venta_registrar(p, null);
end $$;

-- ---------------------------------------------------------------- anulación
create or replace function public.venta_anular(p_venta_id bigint, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.ventas;
  r record;
  v_limite date;
begin
  perform public._exigir_propietario();
  if coalesce(btrim(p_motivo), '') = '' then
    raise exception 'Escriba el motivo de la anulación';
  end if;
  select * into v from public.ventas where id = p_venta_id for update;
  if not found then
    raise exception 'La venta no existe';
  end if;
  if v.estado = 'anulada' then
    raise exception 'La venta % ya está anulada', v.numero;
  end if;
  if v.cliente_id is null and v.sri_estado = 'autorizada' then
    raise exception 'Una factura a consumidor final autorizada por el SRI no se puede anular (ni con nota de crédito)';
  end if;
  if v.sri_estado = 'autorizada' then
    -- El SRI permite anular hasta el día 7 del mes siguiente a la emisión
    v_limite := (date_trunc('month', (v.fecha at time zone 'America/Guayaquil')) + interval '1 month 6 days')::date;
    if public._hoy() > v_limite then
      raise exception 'Pasó el plazo del SRI para anular (hasta el %). Emita una nota de crédito.', to_char(v_limite, 'DD/MM/YYYY');
    end if;
  end if;
  if exists (select 1 from public.notas_credito where venta_id = v.id and estado = 'emitida') then
    raise exception 'La venta % tiene notas de crédito; no se puede anular', v.numero;
  end if;

  perform 1 from public.productos
    where id in (select producto_id from public.venta_items where venta_id = v.id) order by id for update;
  for r in
    select producto_id, sum(cantidad) as cant from public.venta_items
    where venta_id = v.id and producto_id is not null group by 1 order by 1
  loop
    perform public._mover_stock(r.producto_id, r.cant, 'anulacion', 'ventas', v.id, 'Anulación ' || v.numero);
    update public.productos set vendido_anio = greatest(vendido_anio - r.cant, 0)
     where id = r.producto_id
       and extract(year from ultima_venta) = extract(year from (v.fecha at time zone 'America/Guayaquil'));
  end loop;

  update public.ventas set estado = 'anulada', anulada_en = now(), anulada_por = auth.uid(),
         anulada_motivo = btrim(p_motivo)
   where id = v.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- notas de crédito
create or replace function public.nc_crear(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.ventas;
  vi public.venta_items;
  r record;
  v_lineas jsonb := '[]'::jsonb;
  v_tot jsonb;
  v_nc_id bigint;
  v_numero text;
  v_ya numeric;
  v_desc_linea numeric;
  v_desc numeric := 0;
  v_mov jsonb := '[]'::jsonb;
begin
  perform public._exigir_propietario();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos de la nota de crédito inválidos';
  end if;
  if coalesce(btrim(p->>'motivo'), '') = '' then
    raise exception 'Escriba el motivo de la nota de crédito';
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'La nota de crédito no tiene artículos';
  end if;

  perform 1 from public.config where id = 1 for update;
  -- La venta se bloquea para que dos NC simultáneas no devuelvan de más
  select * into v from public.ventas where id = (p->>'venta_id')::bigint for update;
  if not found then
    raise exception 'La venta no existe';
  end if;
  if v.estado <> 'emitida' then
    raise exception 'La venta % está anulada', v.numero;
  end if;
  if v.cliente_id is null then
    raise exception 'A una factura de consumidor final no se le puede hacer nota de crédito';
  end if;

  perform 1 from public.productos
    where id in (select producto_id from public.venta_items where venta_id = v.id) order by id for update;

  for r in
    select (e->>'venta_item_id')::bigint as venta_item_id, round((e->>'cantidad')::numeric, 2) as cantidad,
           coalesce((e->>'devuelve_stock')::boolean, true) as devuelve_stock
    from jsonb_array_elements(p->'items') e
  loop
    select * into vi from public.venta_items where id = r.venta_item_id and venta_id = v.id;
    if not found then
      raise exception 'Un artículo de la nota no pertenece a la venta %', v.numero;
    end if;
    if r.cantidad is null or r.cantidad <= 0 then
      raise exception 'Cantidad inválida para %', vi.codigo;
    end if;
    select coalesce(sum(ni.cantidad), 0) into v_ya
      from public.nc_items ni join public.notas_credito nc on nc.id = ni.nc_id
     where ni.venta_item_id = vi.id and nc.estado = 'emitida';
    -- incluye lo pedido en esta misma nota para el mismo ítem
    v_ya := v_ya + coalesce((select sum((l->>'cantidad')::numeric) from jsonb_array_elements(v_lineas) l
                             where (l->>'venta_item_id')::bigint = vi.id), 0);
    if r.cantidad > vi.cantidad - v_ya then
      raise exception 'No se puede devolver % de % (vendido %, ya devuelto %)', r.cantidad, vi.codigo, vi.cantidad, v_ya;
    end if;
    -- descuento de la línea, prorrateado
    v_desc_linea := case when r.cantidad = vi.cantidad - v_ya
                         then vi.descuento - coalesce((select sum(ni.descuento) from public.nc_items ni
                                join public.notas_credito nc on nc.id = ni.nc_id
                                where ni.venta_item_id = vi.id and nc.estado = 'emitida'), 0)
                              - coalesce((select sum((l->>'descuento')::numeric) from jsonb_array_elements(v_lineas) l
                                where (l->>'venta_item_id')::bigint = vi.id), 0)
                         else round(vi.descuento * r.cantidad / vi.cantidad, 2) end;
    v_desc := v_desc + v_desc_linea;
    v_lineas := v_lineas || jsonb_build_object(
      'venta_item_id', vi.id, 'producto_id', vi.producto_id, 'codigo', vi.codigo, 'descripcion', vi.descripcion,
      'cantidad', r.cantidad, 'precio_unit', vi.precio_unit, 'descuento', v_desc_linea, 'iva_pct', vi.iva_pct,
      'total', round(r.cantidad * vi.precio_unit - v_desc_linea, 2), 'devuelve_stock', r.devuelve_stock);
  end loop;

  v_tot := public._totales(v_lineas);

  update public.config set secuencial_nc = secuencial_nc + 1 where id = 1
    returning establecimiento || '-' || punto_emision || '-' || lpad(secuencial_nc::text, 9, '0')
    into v_numero;

  insert into public.notas_credito (numero, venta_id, motivo, usuario_id, cliente_id, cliente_identificacion,
                                    cliente_nombre, cliente_email, cliente_direccion,
                                    subtotal_iva, subtotal_0, descuento, iva, total)
  values (v_numero, v.id, btrim(p->>'motivo'), auth.uid(), v.cliente_id, v.cliente_identificacion,
          v.cliente_nombre, v.cliente_email, v.cliente_direccion,
          (v_tot->>'subtotal_iva')::numeric, (v_tot->>'subtotal_0')::numeric, v_desc,
          (v_tot->>'iva')::numeric, (v_tot->>'total')::numeric)
  returning id into v_nc_id;

  insert into public.nc_items (nc_id, venta_item_id, producto_id, codigo, descripcion, cantidad, precio_unit,
                               descuento, iva_pct, total, devuelve_stock)
  select v_nc_id, x.venta_item_id, x.producto_id, x.codigo, x.descripcion, x.cantidad, x.precio_unit,
         x.descuento, x.iva_pct, x.total, x.devuelve_stock
  from jsonb_to_recordset(v_lineas) as x(venta_item_id bigint, producto_id bigint, codigo text, descripcion text,
       cantidad numeric, precio_unit numeric, descuento numeric, iva_pct numeric, total numeric, devuelve_stock boolean);

  for r in
    select (l->>'producto_id')::bigint as producto_id, sum((l->>'cantidad')::numeric) as cant
    from jsonb_array_elements(v_lineas) l
    where (l->>'devuelve_stock')::boolean and l->>'producto_id' is not null
    group by 1 order by 1
  loop
    perform public._mover_stock(r.producto_id, r.cant, 'devolucion', 'notas_credito', v_nc_id, 'NC ' || v_numero);
  end loop;

  return jsonb_build_object('nc_id', v_nc_id, 'numero', v_numero, 'total', (v_tot->>'total')::numeric);
end $$;

-- ---------------------------------------------------------------- estado SRI (service role)
create or replace function public.venta_marcar_sri(p_venta_id bigint, p_estado text, p_clave text, p_mensaje text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_estado not in ('pendiente', 'enviada', 'autorizada', 'rechazada', 'no_aplica') then
    raise exception 'Estado SRI inválido: %', p_estado;
  end if;
  update public.ventas set
    sri_estado = p_estado,
    clave_acceso = coalesce(p_clave, clave_acceso),
    sri_mensaje = p_mensaje,
    sri_autorizada_en = case when p_estado = 'autorizada' then coalesce(sri_autorizada_en, now()) else sri_autorizada_en end
  where id = p_venta_id;
  if not found then
    raise exception 'La venta no existe';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.nc_marcar_sri(p_nc_id bigint, p_estado text, p_clave text, p_mensaje text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_estado not in ('pendiente', 'enviada', 'autorizada', 'rechazada', 'no_aplica') then
    raise exception 'Estado SRI inválido: %', p_estado;
  end if;
  update public.notas_credito set
    sri_estado = p_estado,
    clave_acceso = coalesce(p_clave, clave_acceso),
    sri_mensaje = p_mensaje,
    sri_autorizada_en = case when p_estado = 'autorizada' then coalesce(sri_autorizada_en, now()) else sri_autorizada_en end
  where id = p_nc_id;
  if not found then
    raise exception 'La nota de crédito no existe';
  end if;
  return jsonb_build_object('ok', true);
end $$;

select public._aplicar_permisos();
