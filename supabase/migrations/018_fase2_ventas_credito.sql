-- ============================================================
-- 018 · Fase 2: venta en ruta, mayoreo configurable, crédito,
--       incidencias (merma / caducidad), faltantes del vendedor,
--       corte por empresa y sucursales.
-- ============================================================
begin;

-- ------------------------------------------------------------
-- 1. ESCALAS DE MAYOREO POR EMPRESA
--    Cada empresa configura su esquema: a partir de N cajas en un
--    pedido, X % de descuento sobre el precio de menudeo. Un precio
--    fijo de mayoreo en el producto tiene prioridad sobre la escala.
-- ------------------------------------------------------------
create table if not exists escalas_mayoreo (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id),
  cajas_minimas integer not null check (cajas_minimas > 0),
  descuento_pct numeric not null check (descuento_pct > 0 and descuento_pct < 100),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (empresa_id, cajas_minimas)
);

alter table escalas_mayoreo enable row level security;
create policy "leen escalas de sus empresas" on escalas_mayoreo for select
  using (public.pertenece_empresa(empresa_id));
create policy "dueno y administracion gestionan escalas" on escalas_mayoreo for all
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

-- ------------------------------------------------------------
-- 2. VENTAS: pedido, forma de pago, precio aplicado, ubicación
--    pedido_id lo genera el celular: si la venta se reintenta al
--    recuperar señal, no se duplica.
-- ------------------------------------------------------------
alter table ventas add column if not exists pedido_id uuid;
alter table ventas add column if not exists forma_pago text not null default 'contado';
alter table ventas add column if not exists tipo_precio text not null default 'menudeo';
alter table ventas add column if not exists registrada_en timestamptz;
alter table ventas add column if not exists latitud numeric;
alter table ventas add column if not exists longitud numeric;
alter table ventas add column if not exists vence_en date;

do $$ begin
  alter table ventas add constraint ventas_forma_pago_chk check (forma_pago in ('contado','credito'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table ventas add constraint ventas_tipo_precio_chk check (tipo_precio in ('menudeo','mayoreo','distribuidor'));
exception when duplicate_object then null; end $$;

create unique index if not exists ventas_pedido_producto_idx on ventas (pedido_id, producto_id) where pedido_id is not null;
create index if not exists ventas_cliente_idx on ventas (cliente_id, empresa_id);

-- ------------------------------------------------------------
-- 3. CRÉDITO Y SUCURSALES
-- ------------------------------------------------------------
alter table clientes add column if not exists dias_credito integer not null default 0;
alter table clientes add column if not exists limite_credito numeric;
alter table clientes add column if not exists cliente_padre_id uuid references clientes(id) on delete set null;

do $$ begin
  alter table clientes add constraint clientes_dias_credito_chk check (dias_credito between 0 and 120);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table clientes add constraint clientes_limite_credito_chk check (limite_credito is null or limite_credito >= 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table clientes add constraint clientes_padre_distinto_chk check (cliente_padre_id is null or cliente_padre_id <> id);
exception when duplicate_object then null; end $$;

-- Pagos de clientes a crédito. Si los cobra el vendedor en ruta,
-- llevan entrega_id y entran al efectivo esperado del corte.
create table if not exists abonos (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references clientes(id),
  empresa_id uuid not null references empresas(id),
  monto numeric not null check (monto > 0),
  entrega_id uuid references entregas(id),
  pedido_id uuid,
  registrado_por uuid references perfiles(id) default auth.uid(),
  notas text,
  created_at timestamptz not null default now()
);
create unique index if not exists abonos_pedido_idx on abonos (pedido_id, empresa_id) where pedido_id is not null;
create index if not exists abonos_cliente_idx on abonos (cliente_id, empresa_id);

alter table abonos enable row level security;
create policy "leen abonos de su empresa" on abonos for select
  using (public.pertenece_empresa(empresa_id)
    and (public.tiene_rol('dueno','administracion','operacion') or registrado_por = auth.uid()));
create policy "registran abonos de su empresa" on abonos for insert
  with check (public.tiene_rol('dueno','administracion','operacion') and public.pertenece_empresa(empresa_id));

-- ------------------------------------------------------------
-- 4. INCIDENCIAS: producto dañado o caducado
--    origen 'camioneta': se rompió en la ruta (sale del inventario
--    de la camioneta). origen 'tienda': se recogió caducado en un
--    cliente. Sin foto de evidencia cuenta como faltante del vendedor.
-- ------------------------------------------------------------
alter table entrega_detalle add column if not exists cantidad_merma numeric not null default 0;
do $$ begin
  alter table entrega_detalle add constraint entrega_detalle_merma_chk check (cantidad_merma >= 0);
exception when duplicate_object then null; end $$;

create table if not exists incidencias (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas(id),
  producto_id uuid not null references productos(id),
  empresa_id uuid references empresas(id),
  cliente_id uuid references clientes(id),
  tipo text not null check (tipo in ('danado','caducado')),
  origen text not null default 'camioneta' check (origen in ('camioneta','tienda')),
  cantidad numeric not null check (cantidad > 0),
  foto_path text,
  notas text,
  estado text not null default 'pendiente' check (estado in ('pendiente','aceptada','rechazada')),
  id_local uuid unique,
  reportada_por uuid references perfiles(id) default auth.uid(),
  revisada_por uuid references perfiles(id),
  revisada_en timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists incidencias_entrega_idx on incidencias (entrega_id);

create or replace function public.empresa_del_producto()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  select empresa_id into new.empresa_id from productos where id = new.producto_id;
  return new;
end;
$$;
drop trigger if exists heredar_empresa on incidencias;
create trigger heredar_empresa before insert on incidencias
  for each row execute function public.empresa_del_producto();

alter table incidencias enable row level security;
create policy "leen incidencias" on incidencias for select
  using (public.pertenece_empresa(empresa_id) and exists (
    select 1 from entregas e where e.id = entrega_id
      and (e.distribuidor_id = auth.uid() or public.tiene_rol('dueno','administracion','operacion'))
  ));

-- ------------------------------------------------------------
-- 5. FALTANTES A CARGO DEL VENDEDOR
-- ------------------------------------------------------------
create table if not exists cargos_vendedor (
  id uuid primary key default gen_random_uuid(),
  vendedor_id uuid not null references perfiles(id),
  entrega_id uuid references entregas(id),
  empresa_id uuid not null references empresas(id),
  concepto text not null,
  monto numeric not null check (monto > 0),
  estado text not null default 'pendiente' check (estado in ('pendiente','pagado','condonado')),
  resuelto_por uuid references perfiles(id),
  resuelto_en timestamptz,
  notas text,
  created_at timestamptz not null default now()
);
create index if not exists cargos_vendedor_idx on cargos_vendedor (vendedor_id, estado);

alter table cargos_vendedor enable row level security;
create policy "leen cargos" on cargos_vendedor for select
  using (vendedor_id = auth.uid()
    or (public.tiene_rol('dueno','administracion','operacion') and public.pertenece_empresa(empresa_id)));
create policy "registran cargos" on cargos_vendedor for insert
  with check (public.tiene_rol('dueno','administracion','operacion') and public.pertenece_empresa(empresa_id));
create policy "resuelven cargos" on cargos_vendedor for update
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

-- ------------------------------------------------------------
-- 6. CORTE POR EMPRESA
-- ------------------------------------------------------------
alter table cortes_ruta add column if not exists detalle_empresas jsonb not null default '[]'::jsonb;

-- ------------------------------------------------------------
-- 7. PERMISOS, BITÁCORA Y FOTOS
-- ------------------------------------------------------------
grant all on escalas_mayoreo, abonos, incidencias, cargos_vendedor to authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['escalas_mayoreo','abonos','incidencias','cargos_vendedor'] loop
    execute format('drop trigger if exists bitacora on public.%I', t);
    execute format(
      'create trigger bitacora after insert or update or delete on public.%I
         for each row execute function public.registrar_bitacora()', t);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public)
    values ('incidencias', 'incidencias', false)
    on conflict (id) do nothing;
  end if;
end $$;

-- Datos demo: esquema de mayoreo de cada empresa y crédito a un cliente
insert into escalas_mayoreo (empresa_id, cajas_minimas, descuento_pct)
select id, 10, 10 from empresas where clave in ('ATICAMA','LITIBU')
on conflict (empresa_id, cajas_minimas) do nothing;

commit;

notify pgrst, 'reload schema';
