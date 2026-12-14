-- 0007 · Toma de inventario
-- Contrato: docs/ESPEC.md §4 "Toma de inventario".
-- Al aplicar: stock = stock + (contado − stock_sistema), así no se pisan ventas hechas
-- después de contar.

create or replace function public.conteo_abrir(p_nombre text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint;
begin
  perform public._exigir_propietario();
  if coalesce(btrim(p_nombre), '') = '' then
    raise exception 'Ponga un nombre al conteo (por ejemplo "Percha 3")';
  end if;
  insert into public.conteos (nombre, creado_por) values (btrim(p_nombre), auth.uid()) returning id into v_id;
  return jsonb_build_object('conteo_id', v_id);
end $$;

create or replace function public.conteo_registrar(p_conteo_id bigint, p_producto_id bigint, p_contado numeric)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_estado text;
  v_stock numeric;
begin
  perform public._exigir_vendedor();
  select estado into v_estado from public.conteos where id = p_conteo_id for share;
  if not found then raise exception 'El conteo no existe'; end if;
  if v_estado <> 'abierto' then raise exception 'El conteo ya no está abierto'; end if;
  if p_contado is null or p_contado < 0 then raise exception 'La cantidad contada no puede ser negativa'; end if;
  -- FOR SHARE: espera a una venta en curso de ese artículo y lee su stock ya confirmado
  select stock into v_stock from public.productos where id = p_producto_id for share;
  if not found then raise exception 'El artículo no existe'; end if;
  insert into public.conteo_items (conteo_id, producto_id, contado, stock_sistema, contado_por, contado_en)
  values (p_conteo_id, p_producto_id, round(p_contado, 2), v_stock, auth.uid(), now())
  on conflict (conteo_id, producto_id) do update set
    contado = excluded.contado, stock_sistema = excluded.stock_sistema,
    contado_por = excluded.contado_por, contado_en = excluded.contado_en;
  return jsonb_build_object('ok', true);
end $$;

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
  )
  insert into public.movimientos (producto_id, tipo, cantidad, stock_despues, ref_tabla, ref_id, usuario_id, nota)
  select u.id, 'conteo', u.delta, u.stock, 'conteos', p_conteo_id, auth.uid(), 'Conteo: ' || v_nombre from u;

  update public.conteos set estado = 'aplicado', aplicado_en = now(), aplicado_por = auth.uid()
   where id = p_conteo_id;
  return jsonb_build_object('ajustados', v_ajustados, 'sin_cambio', v_sin);
end $$;

create or replace function public.conteo_descartar(p_conteo_id bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_estado text;
begin
  perform public._exigir_propietario();
  select estado into v_estado from public.conteos where id = p_conteo_id for update;
  if not found then raise exception 'El conteo no existe'; end if;
  if v_estado <> 'abierto' then raise exception 'El conteo ya fue %', v_estado; end if;
  update public.conteos set estado = 'descartado' where id = p_conteo_id;
  return jsonb_build_object('ok', true);
end $$;

select public._aplicar_permisos();
