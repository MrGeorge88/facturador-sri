-- 0002 · Roles de la app, RLS y permisos
-- Contrato: docs/ESPEC.md §2 y §3.
-- Regla: lectura para perfiles activos salvo costos/compras/importación;
-- escritura directa prohibida (solo funciones security definer).

-- ---------------------------------------------------------------- helpers de rol
create or replace function public.mi_rol() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select p.rol from public.perfiles p where p.id = auth.uid() and p.activo
$$;

create or replace function public.es_propietario() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.mi_rol() = 'propietario', false)
$$;

create or replace function public.puede_vender() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.mi_rol() in ('propietario', 'cajero'), false)
$$;

create or replace function public.ve_costos() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.mi_rol() in ('propietario', 'contadora'), false)
$$;

-- Guardias internas: lanzan el error en español apto para la pantalla.
create or replace function public._exigir_propietario() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.es_propietario() then
    raise exception 'Solo el propietario puede hacer esto' using errcode = '42501';
  end if;
end $$;

create or replace function public._exigir_vendedor() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.puede_vender() then
    raise exception 'Su usuario no tiene permiso para esta operación' using errcode = '42501';
  end if;
end $$;

create or replace function public._exigir_activo() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public.mi_rol() is null then
    raise exception 'Su usuario no tiene un perfil activo' using errcode = '42501';
  end if;
end $$;

create or replace function public._exigir_ve_costos() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.ve_costos() then
    raise exception 'Su usuario no puede ver costos ni reportes de este tipo' using errcode = '42501';
  end if;
end $$;

-- Fecha del negocio (America/Guayaquil)
create or replace function public._hoy() returns date
language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone 'America/Guayaquil')::date
$$;

-- ---------------------------------------------------------------- permisos genéricos
-- Se llama al final de cada migración. Deja:
--  · RLS activo en todas las tablas de public.
--  · anon: nada. authenticated: solo SELECT (lo filtra RLS). service_role: todo.
--  · Funciones: las que empiezan con "_" no son RPC (nadie las ejecuta salvo el dueño);
--    venta_marcar_sri / nc_marcar_sri solo service_role; el resto, authenticated.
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
    if r.relname not in ('venta_xml', 'nc_xml', 'sri_firma') then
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

-- ---------------------------------------------------------------- políticas
-- Todas "to authenticated"; anon no tiene ni privilegios ni políticas.
-- (select f()) hace que Postgres evalúe la función una vez por consulta.

create policy perfiles_lectura on public.perfiles for select to authenticated
  using (id = (select auth.uid()) or (select public.mi_rol()) is not null);

create policy config_lectura on public.config for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy productos_lectura on public.productos for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy producto_costos_lectura on public.producto_costos for select to authenticated
  using ((select public.ve_costos()));

create policy clientes_lectura on public.clientes for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy proveedores_lectura on public.proveedores for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy producto_equivalencias_lectura on public.producto_equivalencias for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy cuentas_lectura on public.cuentas for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy cuenta_items_lectura on public.cuenta_items for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy cuenta_abonos_lectura on public.cuenta_abonos for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy ventas_lectura on public.ventas for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy venta_items_lectura on public.venta_items for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy venta_item_costos_lectura on public.venta_item_costos for select to authenticated
  using ((select public.ve_costos()));

create policy notas_credito_lectura on public.notas_credito for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy nc_items_lectura on public.nc_items for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy compras_lectura on public.compras for select to authenticated
  using ((select public.ve_costos()));

create policy compra_items_lectura on public.compra_items for select to authenticated
  using ((select public.ve_costos()));

create policy movimientos_lectura on public.movimientos for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy conteos_lectura on public.conteos for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy conteo_items_lectura on public.conteo_items for select to authenticated
  using ((select public.mi_rol()) is not null);

create policy importaciones_lectura on public.importaciones for select to authenticated
  using ((select public.es_propietario()));

create policy importacion_cambios_lectura on public.importacion_cambios for select to authenticated
  using ((select public.es_propietario()));

-- venta_xml, nc_xml, sri_firma: RLS activo y sin políticas => solo service_role.

select public._aplicar_permisos();
