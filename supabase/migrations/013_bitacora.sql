-- ============================================================
-- FASE 0: Bitácora de cambios y gestión de usuarios
-- Ejecutar en el SQL Editor de Supabase DESPUÉS de 012
--
-- Registra quién cambió qué y cuándo en recetas, insumos, productos,
-- precios, clientes y usuarios. Solo la ve el dueño de la empresa
-- (los cambios de una receta contienen la fórmula).
-- ============================================================

begin;

create table if not exists bitacora (
  id bigint generated always as identity primary key,
  tabla text not null,
  registro_id text not null,
  accion text not null check (accion in ('ALTA','CAMBIO','BAJA')),
  antes jsonb,
  despues jsonb,
  empresa_id uuid references empresas(id), -- null = registro compartido
  usuario_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists bitacora_empresa_fecha_idx on bitacora (empresa_id, created_at desc);

alter table bitacora enable row level security;

create policy "dueno ve la bitacora de su empresa" on bitacora for select
  using (public.tiene_rol('dueno') and (empresa_id is null or public.pertenece_empresa(empresa_id)));

grant select on bitacora to authenticated;
grant all on bitacora to service_role;

create or replace function public.registrar_bitacora()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  fila jsonb := to_jsonb(coalesce(new, old));
  accion text;
  empresa uuid;
begin
  if tg_op = 'INSERT' then
    accion := 'ALTA';
  elsif tg_op = 'DELETE' then
    accion := 'BAJA';
  elsif (to_jsonb(old) ->> 'activo')::boolean and not (to_jsonb(new) ->> 'activo')::boolean then
    accion := 'BAJA';
  else
    accion := 'CAMBIO';
  end if;

  -- Sin cambios reales (p. ej. un update que deja todo igual): no se registra
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return new;
  end if;

  -- Los descuentos automáticos de existencias (producción, ventas) ya quedan
  -- en movimientos_inventario; aquí solo se registran los cambios hechos a mano
  if tg_op = 'UPDATE' and auth.uid() is null
     and to_jsonb(old) - 'stock_actual' = to_jsonb(new) - 'stock_actual' then
    return new;
  end if;

  if tg_table_name = 'producto_precios' then
    select empresa_id into empresa from productos where id = (fila ->> 'producto_id')::uuid;
  elsif tg_table_name = 'perfil_empresas' then
    empresa := (fila ->> 'empresa_id')::uuid;
  elsif tg_table_name = 'perfiles' then
    empresa := null;
  else
    empresa := (fila ->> 'empresa_id')::uuid;
  end if;

  insert into bitacora (tabla, registro_id, accion, antes, despues, empresa_id, usuario_id)
  values (
    tg_table_name,
    coalesce(fila ->> 'id', fila ->> 'perfil_id'),
    accion,
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
    empresa,
    auth.uid() -- null = movimiento automático del sistema
  );

  return coalesce(new, old);
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'recetas','receta_insumos','insumos','productos','producto_precios',
    'marcas','clientes','perfiles','perfil_empresas'
  ]
  loop
    execute format('drop trigger if exists bitacora on public.%I', t);
    execute format(
      'create trigger bitacora after insert or update or delete on public.%I
         for each row execute function public.registrar_bitacora()', t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- Gestión de usuarios por el dueño
-- Se llama con el token del dueño (no con service role) para que
-- la bitácora sepa quién hizo el cambio.
-- ------------------------------------------------------------
create or replace function public.asignar_usuario(
  p_perfil uuid,
  p_nombre text,
  p_rol text,
  p_empresas uuid[],
  p_activo boolean
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  mias uuid[] := array(select public.mis_empresas());
  externas int;
begin
  if not public.tiene_rol('dueno') then
    raise exception 'Solo un dueño puede administrar usuarios';
  end if;
  if p_perfil = auth.uid() and (not p_activo or p_rol <> 'dueno') then
    raise exception 'No puedes darte de baja ni quitarte el rol de dueño';
  end if;
  if coalesce(array_length(p_empresas, 1), 0) = 0 then
    raise exception 'El usuario debe pertenecer al menos a una empresa';
  end if;
  -- Operación y Vendedor son roles compartidos: se pueden asignar a
  -- cualquier empresa. Los demás, solo a las empresas del dueño.
  if p_rol not in ('operacion','vendedor') and not (p_empresas <@ mias) then
    raise exception 'Solo puedes asignar usuarios a tus empresas';
  end if;
  if exists (select 1 from unnest(p_empresas) e where e not in (select id from empresas where activo)) then
    raise exception 'Empresa no válida';
  end if;

  -- Debe ser un usuario nuevo (sin empresas) o de alguna de mis empresas
  if exists (select 1 from perfil_empresas where perfil_id = p_perfil)
     and not exists (select 1 from perfil_empresas where perfil_id = p_perfil and empresa_id = any(mias)) then
    raise exception 'El usuario no pertenece a tus empresas';
  end if;

  -- Los roles con datos privados no pueden quedar en una empresa ajena
  select count(*) into externas from perfil_empresas
  where perfil_id = p_perfil and not (empresa_id = any(mias));
  if externas > 0 and p_rol in ('dueno','administracion','produccion') then
    raise exception 'Este usuario también pertenece a otra empresa; solo puede ser de Operación o Vendedor';
  end if;

  update perfiles set nombre = p_nombre, rol = p_rol, activo = p_activo where id = p_perfil;

  delete from perfil_empresas
  where perfil_id = p_perfil and empresa_id = any(mias) and not (empresa_id = any(p_empresas));

  insert into perfil_empresas (perfil_id, empresa_id)
  select p_perfil, unnest(p_empresas)
  on conflict do nothing;
end;
$$;

grant execute on function public.asignar_usuario(uuid, text, text, uuid[], boolean) to authenticated;

commit;

notify pgrst, 'reload schema';
