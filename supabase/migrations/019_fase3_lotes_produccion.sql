-- ============================================================
-- FASE 3: Lotes, caducidad, órdenes de producción e intermedios
--
-- * Cada producción crea un lote con código y caducidad automáticos.
-- * Las camionetas se cargan por lote (primero el que caduca antes) y al
--   cerrar la ruta lo devuelto regresa a su lote.
-- * El dueño manda órdenes a planta; planta ve solo lo que hay que surtir
--   y cierra la orden con lo que realmente salió (rendimiento).
-- * Una receta puede producir un insumo intermedio (pasta de chile).
--
-- El stock que ya existía (o que se ajusta a mano) queda "sin lote":
-- es la diferencia entre stock_actual y lo que suman los lotes.
-- ============================================================

-- ------------------------------------------------------------
-- 1. CATÁLOGO: vida útil y tipo de insumo
-- ------------------------------------------------------------
alter table productos add column if not exists vida_util_dias integer
  check (vida_util_dias is null or vida_util_dias > 0);
alter table insumos add column if not exists vida_util_dias integer
  check (vida_util_dias is null or vida_util_dias > 0);
alter table insumos add column if not exists categoria text not null default 'materia_prima'
  check (categoria in ('materia_prima', 'empaque', 'intermedio'));

-- ------------------------------------------------------------
-- 2. RECETAS Y PRODUCCIONES QUE DAN UN INTERMEDIO
-- ------------------------------------------------------------
alter table recetas alter column producto_id drop not null;
alter table recetas add column if not exists insumo_id uuid references insumos(id);
alter table recetas drop constraint if exists recetas_un_resultado;
alter table recetas add constraint recetas_un_resultado check ((producto_id is null) <> (insumo_id is null));

alter table producciones alter column producto_id drop not null;
alter table producciones add column if not exists insumo_id uuid references insumos(id);
alter table producciones add column if not exists cantidad_esperada numeric check (cantidad_esperada is null or cantidad_esperada > 0);
alter table producciones drop constraint if exists producciones_un_resultado;
alter table producciones add constraint producciones_un_resultado check ((producto_id is null) <> (insumo_id is null));

alter table movimientos_inventario add column if not exists lote_id uuid;

-- La empresa se hereda del producto o, si es intermedio, del insumo
create or replace function public.heredar_empresa()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_table_name = 'productos' then
    select empresa_id into new.empresa_id from marcas where id = new.marca_id;
  elsif tg_table_name in ('recetas', 'producciones') then
    if new.producto_id is not null then
      select empresa_id into new.empresa_id from productos where id = new.producto_id;
    else
      select empresa_id into new.empresa_id from insumos where id = new.insumo_id;
    end if;
  elsif tg_table_name = 'receta_insumos' then
    select empresa_id into new.empresa_id from recetas where id = new.receta_id;
    if not exists (select 1 from insumos where id = new.insumo_id and empresa_id = new.empresa_id) then
      raise exception 'El insumo no pertenece a la empresa de la receta';
    end if;
  elsif tg_table_name = 'ventas' then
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

drop trigger if exists heredar_empresa on recetas;
create trigger heredar_empresa before insert or update of producto_id, insumo_id on recetas
  for each row execute function public.heredar_empresa();

-- ------------------------------------------------------------
-- 3. LOTES
-- ------------------------------------------------------------
create table if not exists lotes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id),
  codigo text not null,
  producto_id uuid references productos(id),
  insumo_id uuid references insumos(id),
  produccion_id uuid references producciones(id),
  fecha_produccion date not null default current_date,
  caduca_en date,
  cantidad_inicial numeric not null check (cantidad_inicial > 0),
  cantidad_disponible numeric not null check (cantidad_disponible >= 0),
  notas text,
  created_at timestamptz not null default now(),
  constraint lotes_un_articulo check ((producto_id is null) <> (insumo_id is null)),
  unique (empresa_id, codigo)
);
create index if not exists lotes_producto_idx on lotes (producto_id, caduca_en) where cantidad_disponible > 0;
create index if not exists lotes_insumo_idx on lotes (insumo_id, caduca_en) where cantidad_disponible > 0;

-- Empresa, caducidad (fecha + vida útil) y código ATI-261205-01
create or replace function public.preparar_lote()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  vida integer;
  prefijo text;
  n integer;
begin
  if new.producto_id is not null then
    select empresa_id, vida_util_dias into new.empresa_id, vida from productos where id = new.producto_id;
  else
    select empresa_id, vida_util_dias into new.empresa_id, vida from insumos where id = new.insumo_id;
  end if;
  if new.caduca_en is null and vida is not null then
    new.caduca_en := new.fecha_produccion + vida;
  end if;
  if new.codigo is null then
    select upper(left(clave, 3)) into prefijo from empresas where id = new.empresa_id;
    select count(*) + 1 into n from lotes
      where empresa_id = new.empresa_id and fecha_produccion = new.fecha_produccion;
    new.codigo := prefijo || '-' || to_char(new.fecha_produccion, 'YYMMDD') || '-' || lpad(n::text, 2, '0');
  end if;
  return new;
end;
$$;
drop trigger if exists preparar_lote on lotes;
create trigger preparar_lote before insert on lotes
  for each row execute function public.preparar_lote();

alter table lotes enable row level security;
create policy "leen lotes de su empresa" on lotes for select
  using (public.tiene_rol('dueno','administracion','produccion','operacion') and public.pertenece_empresa(empresa_id));

-- Qué lote se cargó en cada camioneta (lote_id null = producto sin lote)
create table if not exists entrega_lotes (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas(id) on delete cascade,
  producto_id uuid not null references productos(id),
  lote_id uuid references lotes(id),
  empresa_id uuid not null references empresas(id),
  cantidad numeric not null check (cantidad > 0),
  cantidad_devuelta numeric not null default 0 check (cantidad_devuelta >= 0),
  orden integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists entrega_lotes_entrega_idx on entrega_lotes (entrega_id);
create index if not exists entrega_lotes_lote_idx on entrega_lotes (lote_id);

drop trigger if exists heredar_empresa on entrega_lotes;
create trigger heredar_empresa before insert on entrega_lotes
  for each row execute function public.empresa_del_producto();

alter table entrega_lotes enable row level security;
create policy "leen lotes de la entrega" on entrega_lotes for select
  using (public.pertenece_empresa(empresa_id) and exists (
    select 1 from entregas e where e.id = entrega_id
      and (e.distribuidor_id = auth.uid() or public.tiene_rol('dueno','administracion','operacion'))
  ));

-- El vendedor ve el código y caducidad de lo que lleva en su camioneta
create policy "vendedor ve los lotes que lleva" on lotes for select
  using (public.tiene_rol('vendedor') and exists (
    select 1 from entrega_lotes el join entregas e on e.id = el.entrega_id
    where el.lote_id = lotes.id and e.distribuidor_id = auth.uid()
  ));

-- ------------------------------------------------------------
-- 4. ÓRDENES DE PRODUCCIÓN PARA PLANTA
-- ------------------------------------------------------------
create table if not exists ordenes_produccion (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id),
  folio integer not null,
  receta_id uuid not null references recetas(id),
  producto_id uuid references productos(id),
  insumo_id uuid references insumos(id),
  multiplicador numeric not null check (multiplicador > 0),
  cantidad_esperada numeric not null check (cantidad_esperada > 0),
  estado text not null default 'pendiente' check (estado in ('pendiente','terminada','cancelada')),
  notas text,
  creada_por uuid references perfiles(id),
  cerrada_por uuid references perfiles(id),
  cerrada_en timestamptz,
  produccion_id uuid references producciones(id),
  created_at timestamptz not null default now(),
  constraint ordenes_un_resultado check ((producto_id is null) <> (insumo_id is null)),
  unique (empresa_id, folio)
);
create index if not exists ordenes_estado_idx on ordenes_produccion (empresa_id, estado);

alter table producciones add column if not exists orden_id uuid references ordenes_produccion(id);

create or replace function public.preparar_orden()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  select empresa_id into new.empresa_id from recetas where id = new.receta_id;
  select coalesce(max(folio), 0) + 1 into new.folio from ordenes_produccion where empresa_id = new.empresa_id;
  return new;
end;
$$;
drop trigger if exists preparar_orden on ordenes_produccion;
create trigger preparar_orden before insert on ordenes_produccion
  for each row execute function public.preparar_orden();

-- Lo que hay que surtir (ya multiplicado). Planta ve esto, nunca la receta.
create table if not exists orden_insumos (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references ordenes_produccion(id) on delete cascade,
  empresa_id uuid not null references empresas(id),
  insumo_id uuid not null references insumos(id),
  cantidad numeric not null check (cantidad > 0)
);
create index if not exists orden_insumos_orden_idx on orden_insumos (orden_id);

-- Lo que consumió cada producción y de qué lote (para trazabilidad)
create table if not exists produccion_consumos (
  id uuid primary key default gen_random_uuid(),
  produccion_id uuid not null references producciones(id) on delete cascade,
  empresa_id uuid not null references empresas(id),
  insumo_id uuid not null references insumos(id),
  lote_id uuid references lotes(id),
  cantidad numeric not null check (cantidad > 0)
);
create index if not exists produccion_consumos_prod_idx on produccion_consumos (produccion_id);
create index if not exists produccion_consumos_lote_idx on produccion_consumos (lote_id);

alter table ordenes_produccion  enable row level security;
alter table orden_insumos       enable row level security;
alter table produccion_consumos enable row level security;

create policy "leen ordenes de su empresa" on ordenes_produccion for select
  using (public.tiene_rol('dueno','administracion','produccion') and public.pertenece_empresa(empresa_id));
create policy "leen insumos de la orden" on orden_insumos for select
  using (public.tiene_rol('dueno','administracion','produccion') and public.pertenece_empresa(empresa_id));
create policy "leen consumos de produccion" on produccion_consumos for select
  using (public.tiene_rol('dueno','administracion','produccion') and public.pertenece_empresa(empresa_id));

-- ------------------------------------------------------------
-- 5. PERMISOS Y BITÁCORA
-- (las escrituras las hace el servidor después de validar)
-- ------------------------------------------------------------
grant select on lotes, entrega_lotes, ordenes_produccion, orden_insumos, produccion_consumos to authenticated;
grant all on lotes, entrega_lotes, ordenes_produccion, orden_insumos, produccion_consumos to service_role;

do $$
declare t text;
begin
  foreach t in array array['lotes','ordenes_produccion'] loop
    execute format('drop trigger if exists bitacora on public.%I', t);
    execute format(
      'create trigger bitacora after insert or update or delete on public.%I
         for each row execute function public.registrar_bitacora()', t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- 6. DATOS DEMO
-- Vida útil de ejemplo (el cliente debe dar la real de cada producto)
-- y material de empaque marcado como tal.
-- ------------------------------------------------------------
update productos set vida_util_dias = 180 where vida_util_dias is null;
update insumos set categoria = 'empaque'
  where categoria = 'materia_prima'
    and (nombre ilike any (array['%envase%','%frasco%','%botella%','%tapa%','%etiqueta%','%playo%','%film%','%stretch%','%caja%','%sobre%','%bolsa%','%cubeta%']));
