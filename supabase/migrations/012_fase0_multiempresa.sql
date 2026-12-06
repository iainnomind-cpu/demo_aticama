-- ============================================================
-- FASE 0: Multiempresa (Aticama / Litibú), roles nuevos y RLS
-- Ejecutar en el SQL Editor de Supabase DESPUÉS de 001–011
--
-- "Juntos pero no revueltos":
--   Privado por empresa: recetas, insumos, producción, movimientos,
--                        marcas/productos, líneas de venta.
--   Compartido:          rutas, entregas, vendedores, clientes con
--                        empresa_id = null.
--
-- Nota: después de correr este script, 011_datos_demo.sql ya no se
-- puede volver a correr tal cual (las tablas exigen empresa_id).
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. EMPRESAS
-- ------------------------------------------------------------
create table if not exists empresas (
  id uuid primary key default gen_random_uuid(),
  clave text not null unique,
  nombre text not null,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

insert into empresas (clave, nombre) values
  ('ATICAMA', 'Aticama'),
  ('LITIBU', 'Litibú')
on conflict (clave) do nothing;

create table if not exists perfil_empresas (
  perfil_id uuid not null references perfiles(id) on delete cascade,
  empresa_id uuid not null references empresas(id),
  created_at timestamptz not null default now(),
  primary key (perfil_id, empresa_id)
);

-- ------------------------------------------------------------
-- 2. ROLES NUEVOS
--    admin → dueno, compras → administracion, ventas → operacion,
--    cocina → produccion, distribuidor → vendedor
-- ------------------------------------------------------------
alter table perfiles drop constraint if exists perfiles_rol_check;

update perfiles set rol = case rol
  when 'admin'        then 'dueno'
  when 'compras'      then 'administracion'
  when 'ventas'       then 'operacion'
  when 'cocina'       then 'produccion'
  when 'distribuidor' then 'vendedor'
  else rol
end;

alter table perfiles add constraint perfiles_rol_check
  check (rol in ('dueno','administracion','operacion','produccion','vendedor'));

-- Usuarios existentes: Operación y Vendedores quedan en ambas empresas;
-- el resto en Aticama (los datos demo actuales son de Aticama).
insert into perfil_empresas (perfil_id, empresa_id)
select p.id, e.id
from perfiles p
cross join empresas e
where p.rol in ('operacion','vendedor') or e.clave = 'ATICAMA'
on conflict do nothing;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.perfiles (id, nombre, rol)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'rol', 'vendedor')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- ------------------------------------------------------------
-- 3. FUNCIONES DE APOYO PARA RLS
--    security definer para no caer en recursión con perfiles
-- ------------------------------------------------------------
create or replace function public.get_user_role()
returns text
language sql stable security definer set search_path = public
as $$
  select rol from perfiles where id = auth.uid() and activo;
$$;

create or replace function public.mis_empresas()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select pe.empresa_id
  from perfil_empresas pe
  join perfiles p on p.id = pe.perfil_id
  where pe.perfil_id = auth.uid() and p.activo;
$$;

create or replace function public.pertenece_empresa(e uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select e in (select public.mis_empresas());
$$;

create or replace function public.tiene_rol(variadic roles text[])
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(public.get_user_role() = any(roles), false);
$$;

grant execute on function public.get_user_role() to authenticated;
grant execute on function public.mis_empresas() to authenticated;
grant execute on function public.pertenece_empresa(uuid) to authenticated;
grant execute on function public.tiene_rol(text[]) to authenticated;

-- ------------------------------------------------------------
-- 4. empresa_id EN TABLAS PRIVADAS
-- ------------------------------------------------------------
alter table marcas                 add column if not exists empresa_id uuid references empresas(id);
alter table productos              add column if not exists empresa_id uuid references empresas(id);
alter table insumos                add column if not exists empresa_id uuid references empresas(id);
alter table recetas                add column if not exists empresa_id uuid references empresas(id);
alter table receta_insumos         add column if not exists empresa_id uuid references empresas(id);
alter table producciones           add column if not exists empresa_id uuid references empresas(id);
alter table movimientos_inventario add column if not exists empresa_id uuid references empresas(id);
alter table ventas                 add column if not exists empresa_id uuid references empresas(id);
-- clientes: empresa_id null = compartido entre las dos empresas
alter table clientes               add column if not exists empresa_id uuid references empresas(id);
alter table clientes               add column if not exists creado_por uuid references perfiles(id);

-- El nombre de marca ya no es único global, sino por empresa
alter table marcas drop constraint if exists marcas_nombre_key;
create unique index if not exists marcas_empresa_nombre_key on marcas (empresa_id, nombre);

-- Backfill: todo lo existente es de Aticama
do $$
declare aticama uuid := (select id from empresas where clave = 'ATICAMA');
begin
  update marcas    set empresa_id = aticama where empresa_id is null;
  update insumos   set empresa_id = aticama where empresa_id is null;
  update productos p set empresa_id = m.empresa_id from marcas m where m.id = p.marca_id and p.empresa_id is null;
  update recetas r set empresa_id = p.empresa_id from productos p where p.id = r.producto_id and r.empresa_id is null;
  update receta_insumos ri set empresa_id = r.empresa_id from recetas r where r.id = ri.receta_id and ri.empresa_id is null;
  update producciones pr set empresa_id = p.empresa_id from productos p where p.id = pr.producto_id and pr.empresa_id is null;
  update ventas v set empresa_id = p.empresa_id from productos p where p.id = v.producto_id and v.empresa_id is null;
  update movimientos_inventario mi set empresa_id = i.empresa_id from insumos i
    where mi.entidad_tipo = 'INSUMO' and i.id = mi.entidad_id and mi.empresa_id is null;
  update movimientos_inventario mi set empresa_id = p.empresa_id from productos p
    where mi.entidad_tipo = 'PRODUCTO' and p.id = mi.entidad_id and mi.empresa_id is null;
  update movimientos_inventario set empresa_id = aticama where empresa_id is null;
  update clientes set empresa_id = aticama where empresa_id is null and creado_por is null;
end $$;

alter table marcas                 alter column empresa_id set not null;
alter table productos              alter column empresa_id set not null;
alter table insumos                alter column empresa_id set not null;
alter table recetas                alter column empresa_id set not null;
alter table receta_insumos         alter column empresa_id set not null;
alter table producciones           alter column empresa_id set not null;
alter table movimientos_inventario alter column empresa_id set not null;
alter table ventas                 alter column empresa_id set not null;

-- Las tablas hijas heredan la empresa de su padre: así nadie puede
-- "mover" un producto o una venta a otra empresa desde el cliente.
create or replace function public.heredar_empresa()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_table_name = 'productos' then
    select empresa_id into new.empresa_id from marcas where id = new.marca_id;
  elsif tg_table_name = 'recetas' then
    select empresa_id into new.empresa_id from productos where id = new.producto_id;
  elsif tg_table_name = 'receta_insumos' then
    select empresa_id into new.empresa_id from recetas where id = new.receta_id;
    if not exists (select 1 from insumos where id = new.insumo_id and empresa_id = new.empresa_id) then
      raise exception 'El insumo no pertenece a la empresa de la receta';
    end if;
  elsif tg_table_name in ('producciones', 'ventas') then
    select empresa_id into new.empresa_id from productos where id = new.producto_id;
  elsif tg_table_name = 'movimientos_inventario' then
    if new.entidad_tipo = 'INSUMO' then
      select empresa_id into new.empresa_id from insumos where id = new.entidad_id;
    else
      select empresa_id into new.empresa_id from productos where id = new.entidad_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists heredar_empresa on productos;
create trigger heredar_empresa before insert or update of marca_id on productos
  for each row execute function public.heredar_empresa();
drop trigger if exists heredar_empresa on recetas;
create trigger heredar_empresa before insert or update of producto_id on recetas
  for each row execute function public.heredar_empresa();
drop trigger if exists heredar_empresa on receta_insumos;
create trigger heredar_empresa before insert or update on receta_insumos
  for each row execute function public.heredar_empresa();
drop trigger if exists heredar_empresa on producciones;
create trigger heredar_empresa before insert on producciones
  for each row execute function public.heredar_empresa();
drop trigger if exists heredar_empresa on ventas;
create trigger heredar_empresa before insert on ventas
  for each row execute function public.heredar_empresa();
drop trigger if exists heredar_empresa on movimientos_inventario;
create trigger heredar_empresa before insert on movimientos_inventario
  for each row execute function public.heredar_empresa();

create index if not exists insumos_empresa_idx      on insumos (empresa_id);
create index if not exists productos_empresa_idx    on productos (empresa_id);
create index if not exists recetas_empresa_idx      on recetas (empresa_id);
create index if not exists ventas_empresa_idx       on ventas (empresa_id);
create index if not exists clientes_empresa_idx     on clientes (empresa_id);
create index if not exists movimientos_empresa_idx  on movimientos_inventario (empresa_id);

-- ------------------------------------------------------------
-- 5. CATÁLOGO: presentación, piezas por caja y precios
-- ------------------------------------------------------------
alter table productos add column if not exists presentacion text;
alter table productos add column if not exists piezas_por_caja integer not null default 1 check (piezas_por_caja > 0);

-- precio_venta de productos es el precio de menudeo (tiendita)
create table if not exists producto_precios (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references productos(id) on delete cascade,
  tipo text not null check (tipo in ('mayoreo','distribuidor')),
  precio numeric not null check (precio >= 0),
  cajas_minimas integer not null default 0 check (cajas_minimas >= 0),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (producto_id, tipo)
);

alter table clientes add column if not exists tipo_cliente text not null default 'tienda'
  check (tipo_cliente in ('tienda','distribuidor'));

-- ------------------------------------------------------------
-- 6. POLÍTICAS RLS (se reemplazan todas las anteriores)
-- ------------------------------------------------------------
do $$
declare pol record;
begin
  for pol in
    select policyname, tablename from pg_policies
    where schemaname = 'public' and tablename in (
      'perfiles','marcas','productos','insumos','recetas','receta_insumos',
      'producciones','movimientos_inventario','clientes','rutas','ruta_clientes',
      'entregas','entrega_detalle','ventas','cortes_ruta'
    )
  loop
    execute format('drop policy %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

alter table empresas         enable row level security;
alter table perfil_empresas  enable row level security;
alter table producto_precios enable row level security;

-- Empresas: el catálogo (nombre) no es sensible; lo privado es su data
create policy "leen empresas" on empresas for select
  using (auth.uid() is not null);

-- Perfiles: uno mismo, o el dueño a la gente de sus empresas.
-- Altas y cambios se hacen desde el backend (service role).
create policy "ve su perfil" on perfiles for select
  using (id = auth.uid());
create policy "dueno ve perfiles de sus empresas" on perfiles for select
  using (public.tiene_rol('dueno') and exists (
    select 1 from perfil_empresas pe
    where pe.perfil_id = perfiles.id and public.pertenece_empresa(pe.empresa_id)
  ));

create policy "ve sus membresias" on perfil_empresas for select
  using (perfil_id = auth.uid() or (public.tiene_rol('dueno') and public.pertenece_empresa(empresa_id)));

-- Marcas y productos: los ve todo el que pertenece a la empresa
create policy "leen marcas de su empresa" on marcas for select
  using (public.pertenece_empresa(empresa_id));
create policy "dueno y administracion gestionan marcas" on marcas for all
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

create policy "leen productos de su empresa" on productos for select
  using (public.pertenece_empresa(empresa_id));
create policy "dueno y administracion gestionan productos" on productos for all
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

create policy "leen precios de su empresa" on producto_precios for select
  using (exists (select 1 from productos p where p.id = producto_id and public.pertenece_empresa(p.empresa_id)));
create policy "dueno y administracion gestionan precios" on producto_precios for all
  using (public.tiene_rol('dueno','administracion') and exists (
    select 1 from productos p where p.id = producto_id and public.pertenece_empresa(p.empresa_id)))
  with check (public.tiene_rol('dueno','administracion') and exists (
    select 1 from productos p where p.id = producto_id and public.pertenece_empresa(p.empresa_id)));

-- Insumos: dueño y administración editan; producción solo ve
create policy "leen insumos de su empresa" on insumos for select
  using (public.tiene_rol('dueno','administracion','produccion') and public.pertenece_empresa(empresa_id));
create policy "dueno y administracion gestionan insumos" on insumos for all
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

-- Recetas: SOLO el dueño de la empresa
create policy "solo dueno ve y edita recetas" on recetas for all
  using (public.tiene_rol('dueno') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno') and public.pertenece_empresa(empresa_id));
create policy "solo dueno ve y edita receta_insumos" on receta_insumos for all
  using (public.tiene_rol('dueno') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno') and public.pertenece_empresa(empresa_id));

-- Producción: dueño registra; administración y producción consultan
create policy "leen producciones de su empresa" on producciones for select
  using (public.tiene_rol('dueno','administracion','produccion') and public.pertenece_empresa(empresa_id));
create policy "dueno registra producciones" on producciones for insert
  with check (public.tiene_rol('dueno') and public.pertenece_empresa(empresa_id));

create policy "leen movimientos de su empresa" on movimientos_inventario for select
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

-- Clientes: propios de su empresa o compartidos (empresa_id null).
-- El vendedor solo ve los clientes de las rutas de sus entregas abiertas
-- y los que él mismo dio de alta.
create policy "leen clientes de su empresa o compartidos" on clientes for select
  using (
    (public.tiene_rol('dueno','administracion','operacion')
      and (empresa_id is null or public.pertenece_empresa(empresa_id)))
    or (public.tiene_rol('vendedor') and (
      creado_por = auth.uid()
      or exists (
        select 1 from ruta_clientes rc
        join entregas e on e.ruta_id = rc.ruta_id
        where rc.cliente_id = clientes.id and e.distribuidor_id = auth.uid() and e.estado = 'EN_RUTA'
      )
    ))
  );
create policy "gestionan clientes de su empresa o compartidos" on clientes for all
  using (public.tiene_rol('dueno','administracion','operacion')
    and (empresa_id is null or public.pertenece_empresa(empresa_id)))
  with check (public.tiene_rol('dueno','administracion','operacion')
    and (empresa_id is null or public.pertenece_empresa(empresa_id)));

-- Rutas: compartidas
create policy "leen rutas" on rutas for select
  using (public.tiene_rol('dueno','administracion','operacion','vendedor'));
create policy "dueno y operacion gestionan rutas" on rutas for all
  using (public.tiene_rol('dueno','operacion'))
  with check (public.tiene_rol('dueno','operacion'));

create policy "leen ruta_clientes" on ruta_clientes for select
  using (public.tiene_rol('dueno','administracion','operacion','vendedor'));
create policy "dueno y operacion gestionan ruta_clientes" on ruta_clientes for all
  using (public.tiene_rol('dueno','operacion'))
  with check (public.tiene_rol('dueno','operacion'));

-- Entregas: el vendedor las suyas; el resto de la operación todas
create policy "leen entregas" on entregas for select
  using (distribuidor_id = auth.uid() or public.tiene_rol('dueno','administracion','operacion'));
create policy "gestionan entregas" on entregas for all
  using (public.tiene_rol('dueno','administracion','operacion'))
  with check (public.tiene_rol('dueno','administracion','operacion'));

create policy "leen detalle de entrega" on entrega_detalle for select
  using (exists (
    select 1 from entregas e where e.id = entrega_id
      and (e.distribuidor_id = auth.uid() or public.tiene_rol('dueno','administracion','operacion'))
  ));

-- Ventas: cada empresa ve solo sus líneas
create policy "leen ventas" on ventas for select
  using (
    public.pertenece_empresa(empresa_id)
    and exists (
      select 1 from entregas e where e.id = entrega_id
        and (e.distribuidor_id = auth.uid() or public.tiene_rol('dueno','administracion','operacion'))
    )
  );
create policy "vendedor registra ventas de su entrega" on ventas for insert
  with check (exists (
    select 1 from entregas e
    where e.id = entrega_id and e.estado = 'EN_RUTA'
      and (e.distribuidor_id = auth.uid() or public.tiene_rol('dueno','operacion'))
  ));

create policy "leen cortes" on cortes_ruta for select
  using (exists (
    select 1 from entregas e where e.id = entrega_id
      and (e.distribuidor_id = auth.uid() or public.tiene_rol('dueno','administracion','operacion'))
  ));
create policy "gestionan cortes" on cortes_ruta for all
  using (public.tiene_rol('dueno','administracion','operacion'))
  with check (public.tiene_rol('dueno','administracion','operacion'));

grant all on empresas, perfil_empresas, producto_precios to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
