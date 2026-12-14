-- 0011 · Correcciones de la revisión de seguridad independiente (hallazgos 1–7, 9–11, 14 parcial, 15 parcial, 17).
-- Contrato: docs/ESPEC.md §8 ("0011"). Cada regla tiene su prueba en tests/db/seguridad2.test.mjs.

-- ================================================================ 2. números: nada de NaN ni Infinity
-- numeric acepta 'NaN' (y 'Infinity' si la columna no tiene precisión), y NaN > 0 es VERDADERO en
-- Postgres: los CHECK (cantidad > 0) no lo paraban. Toda columna numérica de public queda acotada.
-- NaN BETWEEN a AND b es falso, igual que ±Infinity.
do $$
declare r record;
begin
  for r in
    select c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.data_type = 'numeric' and t.table_type = 'BASE TABLE'
  loop
    execute format('alter table public.%I add constraint %I check (%I is null or %I between -1e12 and 1e12)',
                   r.table_name, left(r.table_name || '_' || r.column_name || '_finito', 63), r.column_name, r.column_name);
  end loop;
end $$;

-- Mensaje en español antes de tocar tablas: revisa cada clave numérica conocida de una carga jsonb
-- (a cualquier profundidad). Acepta números JSON y textos con un decimal simple; rechaza NaN,
-- Infinity, notación rara y magnitudes absurdas (> 1.000 millones).
create or replace function public._validar_numeros(p jsonb) returns void
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_malo record;
begin
  if p is null then return; end if;
  with recursive t(k, v) as (
    select null::text, p
    union all
    select coalesce(e.k, t.k), e.v
    from t, lateral (
      select key as k, value as v from jsonb_each(case when jsonb_typeof(t.v) = 'object' then t.v else '{}'::jsonb end)
      union all
      select null, value from jsonb_array_elements(case when jsonb_typeof(t.v) = 'array' then t.v else '[]'::jsonb end)
    ) e
  )
  select k, v #>> '{}' as txt into v_malo
  from t
  where k in ('cantidad', 'precio_unit', 'descuento', 'monto', 'costo_unit', 'precio', 'precio_oferta', 'stock',
              'stock_min', 'costo_ultimo', 'costo_promedio', 'vendido_anio', 'iva_pct', 'total', 'subtotal', 'iva',
              'contado', 'descuento_max_cajero', 'margen_defecto', 'secuencial_factura', 'secuencial_nc', 'sesion_horas')
    and jsonb_typeof(v) in ('string', 'number')
    and not (
      (jsonb_typeof(v) = 'string' and btrim(v #>> '{}') = '')
      or ((v #>> '{}') ~ '^\s*[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]{1,2})?\s*$'
          and abs((v #>> '{}')::numeric) <= 1e9)
    )
  limit 1;
  if found then
    raise exception 'El valor «%» de % no es un número válido', left(v_malo.txt, 30), v_malo.k;
  end if;
end $$;

-- Para parámetros sueltos (p_cantidad numeric…): PostgREST convierte el texto "NaN" en NaN.
create or replace function public._exigir_numero(p numeric, p_campo text) returns numeric
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p is not null and not (p between -1e9 and 1e9) then
    raise exception 'El valor de % no es un número válido', p_campo;
  end if;
  return p;
end $$;

-- Las RPC de parámetros sueltos: se renombra la original y una envoltura valida antes de llamarla.
alter function public.cuenta_agregar(bigint, bigint, numeric, numeric) rename to _cuenta_agregar_0005;
create function public.cuenta_agregar(p_cuenta_id bigint, p_producto_id bigint, p_cantidad numeric, p_precio_unit numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_numero(p_cantidad, 'la cantidad');
  perform public._exigir_numero(p_precio_unit, 'el precio');
  return public._cuenta_agregar_0005(p_cuenta_id, p_producto_id, p_cantidad, p_precio_unit);
end $$;

alter function public.cuenta_abonar(bigint, numeric, text) rename to _cuenta_abonar_0005;
create function public.cuenta_abonar(p_cuenta_id bigint, p_monto numeric, p_metodo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_numero(p_monto, 'el abono');
  return public._cuenta_abonar_0005(p_cuenta_id, p_monto, p_metodo);
end $$;

alter function public.stock_ajustar(bigint, numeric, text) rename to _stock_ajustar_0003;
create function public.stock_ajustar(p_producto_id bigint, p_nuevo_stock numeric, p_nota text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_numero(p_nuevo_stock, 'el stock');
  return public._stock_ajustar_0003(p_producto_id, p_nuevo_stock, p_nota);
end $$;

alter function public.costo_guardar(bigint, numeric, boolean) rename to _costo_guardar_0003;
create function public.costo_guardar(p_producto_id bigint, p_costo numeric, p_confiable boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_numero(p_costo, 'el costo');
  return public._costo_guardar_0003(p_producto_id, p_costo, p_confiable);
end $$;

alter function public.conteo_registrar(bigint, bigint, numeric) rename to _conteo_registrar_0007;
create function public.conteo_registrar(p_conteo_id bigint, p_producto_id bigint, p_contado numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_numero(p_contado, 'la cantidad contada');
  return public._conteo_registrar_0007(p_conteo_id, p_producto_id, p_contado);
end $$;

-- Las RPC con carga jsonb: envoltura que revisa los números de la carga.
alter function public.precios_aplicar(jsonb) rename to _precios_aplicar_0003;
create function public.precios_aplicar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._validar_numeros(p);
  return public._precios_aplicar_0003(p);
end $$;

alter function public.oferta_fijar(jsonb) rename to _oferta_fijar_0003;
create function public.oferta_fijar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._validar_numeros(p);
  return public._oferta_fijar_0003(p);
end $$;

alter function public.producto_guardar(jsonb) rename to _producto_guardar_0003;
create function public.producto_guardar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._validar_numeros(p);
  return public._producto_guardar_0003(p);
end $$;

alter function public.compra_ingresar(jsonb) rename to _compra_ingresar_0006;
create function public.compra_ingresar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._validar_numeros(p);
  return public._compra_ingresar_0006(p);
end $$;

alter function public.importar_productos(bigint, jsonb) rename to _importar_productos_0008;
create function public.importar_productos(p_importacion_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._validar_numeros(p);
  return public._importar_productos_0008(p_importacion_id, p);
end $$;

alter function public.importar_compras_historial(bigint, jsonb) rename to _importar_compras_historial_0010;
create function public.importar_compras_historial(p_importacion_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._validar_numeros(p);
  return public._importar_compras_historial_0010(p_importacion_id, p);
end $$;

-- ================================================================ 4/5. ambiente y envío al SRI
-- sri_ambiente: en qué ambiente quedó la clave de acceso (dígito 24). Una factura "autorizada" en
-- PRUEBAS no es una factura válida. sri_enviado: el XML pudo llegar al SRI (se intentó enviar y no
-- sabemos que no llegó); mientras sea true y el estado no esté resuelto, no se anula localmente.
alter table public.ventas add column if not exists sri_ambiente smallint check (sri_ambiente in (1, 2));
alter table public.ventas add column if not exists sri_enviado boolean not null default false;
alter table public.notas_credito add column if not exists sri_ambiente smallint check (sri_ambiente in (1, 2));
alter table public.notas_credito add column if not exists sri_enviado boolean not null default false;
update public.ventas set sri_ambiente = substr(clave_acceso, 24, 1)::smallint
 where clave_acceso ~ '^[0-9]{49}$' and substr(clave_acceso, 24, 1) in ('1', '2');
update public.notas_credito set sri_ambiente = substr(clave_acceso, 24, 1)::smallint
 where clave_acceso ~ '^[0-9]{49}$' and substr(clave_acceso, 24, 1) in ('1', '2');
update public.ventas set sri_enviado = true where sri_estado in ('enviada', 'autorizada');
update public.notas_credito set sri_enviado = true where sri_estado in ('enviada', 'autorizada');

drop function if exists public.venta_marcar_sri(bigint, text, text, text);
create function public.venta_marcar_sri(p_venta_id bigint, p_estado text, p_clave text, p_mensaje text,
                                        p_enviado boolean default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_estado not in ('pendiente', 'enviada', 'autorizada', 'rechazada', 'no_aplica') then
    raise exception 'Estado SRI inválido: %', p_estado;
  end if;
  update public.ventas set
    sri_estado = p_estado,
    clave_acceso = coalesce(p_clave, clave_acceso),
    sri_ambiente = case when coalesce(p_clave, clave_acceso) ~ '^[0-9]{49}$'
                        then substr(coalesce(p_clave, clave_acceso), 24, 1)::smallint else sri_ambiente end,
    sri_mensaje = p_mensaje,
    sri_enviado = coalesce(p_enviado, sri_enviado),
    sri_autorizada_en = case when p_estado = 'autorizada' then coalesce(sri_autorizada_en, now()) else sri_autorizada_en end
  where id = p_venta_id;
  if not found then
    raise exception 'La venta no existe';
  end if;
  return jsonb_build_object('ok', true);
end $$;

drop function if exists public.nc_marcar_sri(bigint, text, text, text);
create function public.nc_marcar_sri(p_nc_id bigint, p_estado text, p_clave text, p_mensaje text,
                                     p_enviado boolean default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_estado not in ('pendiente', 'enviada', 'autorizada', 'rechazada', 'no_aplica') then
    raise exception 'Estado SRI inválido: %', p_estado;
  end if;
  update public.notas_credito set
    sri_estado = p_estado,
    clave_acceso = coalesce(p_clave, clave_acceso),
    sri_ambiente = case when coalesce(p_clave, clave_acceso) ~ '^[0-9]{49}$'
                        then substr(coalesce(p_clave, clave_acceso), 24, 1)::smallint else sri_ambiente end,
    sri_mensaje = p_mensaje,
    sri_enviado = coalesce(p_enviado, sri_enviado),
    sri_autorizada_en = case when p_estado = 'autorizada' then coalesce(sri_autorizada_en, now()) else sri_autorizada_en end
  where id = p_nc_id;
  if not found then
    raise exception 'La nota de crédito no existe';
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- venta_anular: además de lo de 0004,
--  · no anula lo que pudo llegar al SRI y no sabemos cómo quedó ('enviada', o 'pendiente' ya enviada):
--    primero "Consultar en el SRI";
--  · el bloqueo de consumidor final y el plazo del día 7 solo valen para autorizaciones de PRODUCCIÓN.
create or replace function public.venta_anular(p_venta_id bigint, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.ventas;
  r record;
  v_limite date;
  v_produccion boolean;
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
  if v.sri_estado = 'enviada' or (v.sri_estado = 'pendiente' and v.sri_enviado) then
    raise exception 'La factura % pudo llegar al SRI y todavía no sabemos si quedó autorizada. Pulse «Consultar en el SRI» y después anule.', v.numero;
  end if;
  v_produccion := v.sri_estado = 'autorizada' and coalesce(v.sri_ambiente, 2) = 2;
  if v.cliente_id is null and v_produccion then
    raise exception 'Una factura a consumidor final autorizada por el SRI no se puede anular (ni con nota de crédito)';
  end if;
  if v_produccion then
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

-- ================================================================ 10. NC solo sobre facturas autorizadas
alter function public.nc_crear(jsonb) rename to _nc_crear_0004;
create function public.nc_crear(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.ventas;
begin
  perform public._exigir_propietario();
  perform public._validar_numeros(p);
  select * into v from public.ventas where id = nullif(p->>'venta_id', '')::bigint;
  if found and v.estado = 'emitida' and v.cliente_id is not null
     and (v.sri_estado <> 'autorizada'
          or coalesce(v.sri_ambiente, 2) <> (select ambiente_sri from public.config where id = 1)) then
    raise exception 'La factura % no está autorizada por el SRI en el ambiente actual: no lleva nota de crédito. Si no llegó al SRI, anúlela.', v.numero;
  end if;
  return public._nc_crear_0004(p);
end $$;

-- ================================================================ 1/9. ventas: abonos falsos y crédito del cajero
alter table public.config add column if not exists cajero_puede_fiar boolean not null default false;
alter table public.config add column if not exists sesion_horas int not null default 10 check (sesion_horas between 1 and 72);

-- Quita "abono_id" de pagos que vienen de la pantalla: solo cuenta_cerrar los pone, con abonos reales.
create or replace function public._pagos_sin_abono(p jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p) = 'array'
              then coalesce((select jsonb_agg(case when jsonb_typeof(e) = 'object' then e - 'abono_id' else e end)
                             from jsonb_array_elements(p) e), '[]'::jsonb)
              else p end
$$;

create or replace function public._exigir_puede_fiar(p_pagos jsonb) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public.mi_rol() = 'cajero'
     and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_pagos) = 'array' then p_pagos else '[]'::jsonb end) e
                 where e->>'metodo' = 'credito')
     and not (select cajero_puede_fiar from public.config where id = 1) then
    raise exception 'Solo el propietario puede vender a crédito. Para fiar a un taller use una cuenta abierta.' using errcode = '42501';
  end if;
end $$;

create or replace function public.venta_crear(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_idem uuid;
  v_ya bigint;
  v_res jsonb;
begin
  perform public._exigir_vendedor();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos de la venta inválidos';
  end if;
  if p ? 'cuenta_id' and nullif(p->>'cuenta_id', '') is not null then
    raise exception 'Para facturar una cuenta abierta use cerrar cuenta';
  end if;
  perform public._validar_numeros(p);
  p := jsonb_set(p, '{pagos}', public._pagos_sin_abono(coalesce(p->'pagos', 'null'::jsonb)));
  perform public._exigir_puede_fiar(p->'pagos');
  v_idem := public._uuid_o_error(p->>'idem');
  if v_idem is not null then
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

-- ================================================================ 7. abonos anulables; quitar sin dejar saldo negativo
alter table public.cuenta_abonos add column if not exists anulado boolean not null default false;
alter table public.cuenta_abonos add column if not exists anulado_en timestamptz;
alter table public.cuenta_abonos add column if not exists anulado_por uuid;
alter table public.cuenta_abonos add column if not exists anulado_motivo text;

create or replace function public._cuenta_totales(p_cuenta_id bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select public._totales(coalesce(jsonb_agg(jsonb_build_object('total', round(ci.cantidad * ci.precio_unit, 2),
                                                               'iva_pct', ci.iva_pct)), '[]'::jsonb))
           || jsonb_build_object('abonado', (select coalesce(sum(monto), 0) from public.cuenta_abonos
                                              where cuenta_id = p_cuenta_id and not anulado),
                                 'n_items', count(*))
  from public.cuenta_items ci
  where ci.cuenta_id = p_cuenta_id and not ci.quitado
$$;

create or replace function public.cuenta_cerrar(p_cuenta_id bigint, p_pagos jsonb, p_idem uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.cuentas;
  v_items jsonb;
  v_pagos jsonb;
  v_res jsonb;
  v_ya bigint;
  v_cliente_pagos jsonb;
begin
  perform public._exigir_vendedor();
  perform public._validar_numeros(p_pagos);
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

  -- Los abonos REALES (no anulados) cuentan como pagos, marcados con abono_id; lo que manda la
  -- pantalla nunca trae abono_id (se le quita).
  select coalesce(jsonb_agg(jsonb_build_object('metodo', metodo, 'monto', monto, 'abono_id', id) order by id), '[]'::jsonb)
    into v_pagos from public.cuenta_abonos where cuenta_id = c.id and not anulado;
  if p_pagos is not null and jsonb_typeof(p_pagos) = 'array' then
    v_cliente_pagos := public._pagos_sin_abono(p_pagos);
    perform public._exigir_puede_fiar(v_cliente_pagos);
    v_pagos := v_pagos || v_cliente_pagos;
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

-- Quitar un ítem no puede dejar lo abonado por encima del total de la cuenta.
alter function public.cuenta_quitar(bigint) rename to _cuenta_quitar_0005;
create function public.cuenta_quitar(p_item_id bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  it public.cuenta_items;
  t jsonb;
  v_resto numeric;
begin
  perform public._exigir_vendedor();
  select * into it from public.cuenta_items where id = p_item_id;
  if not found then raise exception 'El ítem no existe'; end if;
  perform 1 from public.cuentas where id = it.cuenta_id for update;
  t := public._cuenta_totales(it.cuenta_id);
  -- total con IVA sin ese ítem
  select (public._totales(coalesce(jsonb_agg(jsonb_build_object('total', round(ci.cantidad * ci.precio_unit, 2), 'iva_pct', ci.iva_pct)), '[]'::jsonb))->>'total')::numeric
    into v_resto
    from public.cuenta_items ci where ci.cuenta_id = it.cuenta_id and not ci.quitado and ci.id <> it.id;
  if v_resto + 0.005 < (t->>'abonado')::numeric then
    raise exception 'No se puede quitar: lo abonado ($%) quedaría por encima del total de la cuenta ($%). El propietario puede anular un abono.',
      (t->>'abonado')::numeric, v_resto;
  end if;
  return public._cuenta_quitar_0005(p_item_id);
end $$;

create or replace function public.abono_anular(p_abono_id bigint, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a public.cuenta_abonos;
  c public.cuentas;
begin
  perform public._exigir_propietario();
  if coalesce(btrim(p_motivo), '') = '' then raise exception 'Escriba el motivo'; end if;
  select * into a from public.cuenta_abonos where id = p_abono_id;
  if not found then raise exception 'El abono no existe'; end if;
  select * into c from public.cuentas where id = a.cuenta_id for update;
  select * into a from public.cuenta_abonos where id = p_abono_id for update;
  if c.estado <> 'abierta' then raise exception 'La cuenta N.º % ya no está abierta: su abono quedó en la factura', c.id; end if;
  if a.anulado then raise exception 'Ese abono ya fue anulado'; end if;
  update public.cuenta_abonos set anulado = true, anulado_en = now(), anulado_por = auth.uid(), anulado_motivo = btrim(p_motivo)
   where id = a.id;
  return jsonb_build_object('ok', true);
end $$;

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
  select sum(ab.monto) as abonado from public.cuenta_abonos ab where ab.cuenta_id = c.id and not ab.anulado
) a on true;

-- Caja: un pago se descuenta como "ya cobrado en abono" SOLO si ese abono existe, no está anulado
-- y es de la cuenta de esa venta. Los abonos anulados no son dinero que entró.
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
      where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' and pg->>'metodo' <> 'credito'
        and not exists (select 1 from public.cuenta_abonos ab
                         where pg ? 'abono_id' and ab.id = (pg->>'abono_id')::bigint
                           and ab.cuenta_id = v.cuenta_id and not ab.anulado)
      union all
      select a.metodo, a.monto from public.cuenta_abonos a where a.fecha >= v_ini and a.fecha < v_fin and not a.anulado
    ) x group by metodo
  ) y;

  return jsonb_build_object(
    'fecha', p_fecha,
    'ventas', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0))
               from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'emitida'),
    'abonos', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(monto), 0))
               from public.cuenta_abonos where fecha >= v_ini and fecha < v_fin and not anulado),
    'credito', (select coalesce(sum((pg->>'monto')::numeric), 0)
                from public.ventas v cross join lateral jsonb_array_elements(v.pagos) pg
                where v.fecha >= v_ini and v.fecha < v_fin and v.estado = 'emitida' and pg->>'metodo' = 'credito'),
    'anuladas', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0))
                 from public.ventas where fecha >= v_ini and fecha < v_fin and estado = 'anulada'),
    'por_metodo', v_metodos,
    'total', (select coalesce(sum((m->>'monto')::numeric), 0) from jsonb_array_elements(v_metodos) m));
end $$;

-- ================================================================ 3. un artículo en dos conteos abiertos
-- Al aplicar un conteo, el stock_sistema de ese artículo en los OTROS conteos abiertos se corre por el
-- mismo delta: para ellos el ajuste es como una venta posterior al conteo (no se aplica dos veces).
create or replace function public.conteo_aplicar(p_conteo_id bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_estado text;
  v_nombre text;
  v_ajustados int;
  v_sin int;
begin
  perform public._exigir_propietario();
  select estado, nombre into v_estado, v_nombre from public.conteos where id = p_conteo_id for update;
  if not found then raise exception 'El conteo no existe'; end if;
  if v_estado <> 'abierto' then raise exception 'El conteo ya fue % ', v_estado; end if;

  perform 1 from public.productos
   where id in (select producto_id from public.conteo_items where conteo_id = p_conteo_id)
   order by id for update;

  select count(*) filter (where contado <> stock_sistema), count(*) filter (where contado = stock_sistema)
    into v_ajustados, v_sin
    from public.conteo_items where conteo_id = p_conteo_id;

  with d as (
    select producto_id, contado - stock_sistema as delta
    from public.conteo_items where conteo_id = p_conteo_id and contado <> stock_sistema
  ), u as (
    update public.productos pr set stock = pr.stock + d.delta
      from d where pr.id = d.producto_id
    returning pr.id, d.delta, pr.stock
  ), m as (
    insert into public.movimientos (producto_id, tipo, cantidad, stock_despues, ref_tabla, ref_id, usuario_id, nota)
    select u.id, 'conteo', u.delta, u.stock, 'conteos', p_conteo_id, auth.uid(), 'Conteo: ' || v_nombre from u
    returning producto_id, cantidad
  )
  update public.conteo_items ci set stock_sistema = ci.stock_sistema + m.cantidad
    from m, public.conteos co
   where ci.producto_id = m.producto_id and ci.conteo_id <> p_conteo_id
     and co.id = ci.conteo_id and co.estado = 'abierto';

  update public.conteos set estado = 'aplicado', aplicado_en = now(), aplicado_por = auth.uid()
   where id = p_conteo_id;
  return jsonb_build_object('ajustados', v_ajustados, 'sin_cambio', v_sin);
end $$;

-- ================================================================ 6. el cajero no reescribe clientes
-- En un cliente que YA existe, quien no es propietario solo puede completar teléfono, correo o
-- dirección vacíos. No cambia identificación, tipo ni nombre (con id explícito, eso es un error;
-- emparejado por identificación —p. ej. desde la caja— lo distinto simplemente no se toca).
alter function public._cliente_upsert(jsonb) rename to _cliente_upsert_0003;
create function public._cliente_upsert(p jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint;
  v_ident text := regexp_replace(coalesce(p->>'identificacion', ''), '\s', '', 'g');
  o public.clientes;
  v_p jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos del cliente inválidos';
  end if;
  if public.es_propietario() then
    return public._cliente_upsert_0003(p);
  end if;
  if nullif(btrim(p->>'tipo_id'), '') is not null and btrim(p->>'tipo_id') not in ('cedula', 'ruc', 'pasaporte') then
    raise exception 'Tipo de identificación inválido (cedula, ruc o pasaporte)';
  end if;
  v_id := nullif(p->>'id', '')::bigint;
  if v_id is not null then
    select * into o from public.clientes where id = v_id;
    if not found then raise exception 'El cliente no existe'; end if;
    if (v_ident <> '' and v_ident is distinct from o.identificacion)
       or (nullif(btrim(p->>'nombre'), '') is not null and upper(btrim(p->>'nombre')) is distinct from upper(o.nombre))
       or (nullif(btrim(p->>'tipo_id'), '') is not null and btrim(p->>'tipo_id') is distinct from o.tipo_id) then
      raise exception 'Solo el propietario puede cambiar el nombre o la identificación de un cliente.' using errcode = '42501';
    end if;
  elsif v_ident <> '' then
    select * into o from public.clientes where identificacion = v_ident;
  end if;
  if o.id is null then
    return public._cliente_upsert_0003(p - 'id' - 'activo');   -- cliente nuevo: lo crea con las validaciones normales
  end if;
  -- existente: solo completar lo vacío
  v_p := jsonb_build_object('id', o.id);
  if o.telefono is null and nullif(btrim(p->>'telefono'), '') is not null then v_p := v_p || jsonb_build_object('telefono', p->>'telefono'); end if;
  if o.email is null and nullif(btrim(p->>'email'), '') is not null then v_p := v_p || jsonb_build_object('email', p->>'email'); end if;
  if o.direccion is null and nullif(btrim(p->>'direccion'), '') is not null then v_p := v_p || jsonb_build_object('direccion', p->>'direccion'); end if;
  return public._cliente_upsert_0003(v_p);
end $$;

-- ================================================================ 11. reclamar el sistema: solo el correo indicado al instalar
alter table public.config add column if not exists propietario_email text;
create or replace function public.reclamar_propietario(p_nombre text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_email text;
  v_esperado text;
begin
  if auth.uid() is null then
    raise exception 'Debe iniciar sesión' using errcode = '42501';
  end if;
  if coalesce(btrim(p_nombre), '') = '' then
    raise exception 'Escriba su nombre';
  end if;
  perform pg_advisory_xact_lock(hashtext('reclamar_propietario'));
  if exists (select 1 from public.perfiles) then
    raise exception 'El sistema ya tiene propietario. Pídale que le cree su usuario.';
  end if;
  select lower(btrim(propietario_email)) into v_esperado from public.config where id = 1;
  select lower(btrim(email)) into v_email from auth.users where id = auth.uid();
  if v_esperado is null or v_esperado = '' then
    raise exception 'Falta el correo del propietario en la instalación (ver docs/PUESTA-EN-MARCHA.md).' using errcode = '42501';
  end if;
  if v_email is distinct from v_esperado then
    raise exception 'Este usuario no es el propietario indicado al instalar el sistema.' using errcode = '42501';
  end if;
  insert into public.perfiles (id, nombre, rol) values (auth.uid(), btrim(p_nombre), 'propietario');
  return jsonb_build_object('ok', true, 'rol', 'propietario');
end $$;

-- mi_perfil dice si el usuario actual puede reclamar (sin revelar el correo esperado).
create or replace function public.mi_perfil() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p.id, 'nombre', p.nombre, 'rol', p.rol, 'activo', p.activo,
                            'email', u.email, 'hay_propietario', true, 'puede_reclamar', false)
  from public.perfiles p left join auth.users u on u.id = p.id
  where p.id = auth.uid()
  union all
  select jsonb_build_object('id', auth.uid(), 'nombre', null, 'rol', null, 'activo', false,
                            'email', (select email from auth.users where id = auth.uid()),
                            'hay_propietario', exists (select 1 from public.perfiles where rol = 'propietario'),
                            'puede_reclamar', not exists (select 1 from public.perfiles)
                               and (select lower(btrim(email)) from auth.users where id = auth.uid())
                                   = (select lower(btrim(propietario_email)) from public.config where id = 1))
  where auth.uid() is not null and not exists (select 1 from public.perfiles where id = auth.uid())
$$;

-- ================================================================ config_guardar con las claves nuevas
alter function public.config_guardar(jsonb) rename to _config_guardar_0003;
create function public.config_guardar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._exigir_propietario();
  perform public._validar_numeros(p);
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Datos de configuración inválidos';
  end if;
  if p ? 'propietario_email' then
    raise exception 'El correo del propietario solo se cambia en la instalación';
  end if;
  if p ? 'sesion_horas' and not coalesce((p->>'sesion_horas')::int between 1 and 72, false) then
    raise exception 'Las horas de sesión deben estar entre 1 y 72';
  end if;
  if p ? 'ambiente_sri' and coalesce((p->>'ambiente_sri')::int, 0) not in (1, 2) then
    raise exception 'Ambiente del SRI inválido (1 pruebas, 2 producción)';
  end if;
  perform public._config_guardar_0003(p - 'cajero_puede_fiar' - 'sesion_horas');
  update public.config set
    cajero_puede_fiar = case when p ? 'cajero_puede_fiar' then coalesce((p->>'cajero_puede_fiar')::boolean, false) else cajero_puede_fiar end,
    sesion_horas = case when p ? 'sesion_horas' then (p->>'sesion_horas')::int else sesion_horas end
  where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ 17. último propietario y privilegios por defecto
-- Nunca puede quedar el sistema sin un propietario activo (PATCH /api/usuarios lo revisa, pero
-- dos cambios simultáneos podían saltárselo: aquí se serializa y se exige en la base).
create or replace function public._perfiles_un_propietario() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('perfiles_propietario'));
  if exists (select 1 from public.perfiles) and not exists (select 1 from public.perfiles where rol = 'propietario' and activo) then
    raise exception 'Debe quedar al menos un propietario activo';
  end if;
  return null;
end $$;
drop trigger if exists perfiles_un_propietario on public.perfiles;
create constraint trigger perfiles_un_propietario after update or delete on public.perfiles
  deferrable initially immediate for each row execute function public._perfiles_un_propietario();

-- Lo que se cree en public en el futuro no queda abierto por defecto para anon/authenticated
-- (cada migración da los permisos que correspondan con _aplicar_permisos()).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;

select public._aplicar_permisos();
