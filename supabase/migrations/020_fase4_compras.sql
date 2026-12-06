-- ============================================================
-- FASE 4: Compras, proveedores y cuentas por pagar
--
-- * Proveedores por empresa (privados), con días de crédito.
-- * Cada insumo tiene su proveedor habitual y su presentación de compra
--   (bulto de 10 kg): la lista sugerida redondea a bultos completos.
-- * Orden de compra (se manda por WhatsApp) → recepción de lo que
--   realmente llegó. También se puede recibir sin orden (el chilero
--   llega con la mercancía). Al recibir sube el inventario, se crea el
--   lote y se actualiza el costo promedio.
-- * Compra a crédito = cargo al proveedor; cada pago es un abono y se
--   aplica a lo más viejo.
-- Las escrituras las hace el servidor después de validar.
-- ============================================================

-- ------------------------------------------------------------
-- 1. PROVEEDORES
-- ------------------------------------------------------------
create table if not exists proveedores (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id),
  nombre text not null,
  contacto text,
  telefono text,
  dias_credito integer not null default 0 check (dias_credito between 0 and 180),
  notas text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists proveedores_nombre_idx on proveedores (empresa_id, lower(nombre)) where activo;

alter table proveedores enable row level security;
create policy "leen proveedores de su empresa" on proveedores for select
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));
create policy "gestionan proveedores de su empresa" on proveedores for all
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id))
  with check (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

-- Proveedor habitual y presentación de compra de cada insumo
alter table insumos add column if not exists proveedor_id uuid references proveedores(id);
alter table insumos add column if not exists presentacion_compra text;
alter table insumos add column if not exists contenido_compra numeric
  check (contenido_compra is null or contenido_compra > 0);

-- ------------------------------------------------------------
-- 2. ÓRDENES DE COMPRA
-- ------------------------------------------------------------
create table if not exists ordenes_compra (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id),
  folio integer not null,
  proveedor_id uuid not null references proveedores(id),
  estado text not null default 'abierta' check (estado in ('abierta','parcial','recibida','cancelada')),
  notas text,
  creada_por uuid references perfiles(id),
  enviada_en timestamptz,
  created_at timestamptz not null default now(),
  unique (empresa_id, folio)
);
create index if not exists ordenes_compra_estado_idx on ordenes_compra (empresa_id, estado);

create table if not exists orden_compra_lineas (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references ordenes_compra(id) on delete cascade,
  empresa_id uuid not null references empresas(id),
  insumo_id uuid not null references insumos(id),
  cantidad numeric not null check (cantidad > 0),
  precio_unitario numeric not null default 0 check (precio_unitario >= 0),
  cantidad_recibida numeric not null default 0 check (cantidad_recibida >= 0)
);
create index if not exists orden_compra_lineas_orden_idx on orden_compra_lineas (orden_id);

-- ------------------------------------------------------------
-- 3. RECEPCIONES (lo que llegó) Y SUS LÍNEAS
-- ------------------------------------------------------------
create table if not exists recepciones (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id),
  folio integer not null,
  proveedor_id uuid not null references proveedores(id),
  orden_id uuid references ordenes_compra(id),
  fecha date not null default current_date,
  forma_pago text not null check (forma_pago in ('contado','credito')),
  total numeric not null default 0 check (total >= 0),
  vence_en date,
  factura text,
  notas text,
  recibida_por uuid references perfiles(id),
  created_at timestamptz not null default now(),
  unique (empresa_id, folio)
);
create index if not exists recepciones_proveedor_idx on recepciones (proveedor_id, fecha);

create table if not exists recepcion_lineas (
  id uuid primary key default gen_random_uuid(),
  recepcion_id uuid not null references recepciones(id) on delete cascade,
  empresa_id uuid not null references empresas(id),
  insumo_id uuid not null references insumos(id),
  orden_linea_id uuid references orden_compra_lineas(id),
  cantidad numeric not null check (cantidad > 0),
  precio_unitario numeric not null default 0 check (precio_unitario >= 0),
  lote_id uuid references lotes(id)
);
create index if not exists recepcion_lineas_recepcion_idx on recepcion_lineas (recepcion_id);

-- El lote de materia prima recuerda de qué compra vino
alter table lotes add column if not exists recepcion_id uuid references recepciones(id);

-- ------------------------------------------------------------
-- 4. PAGOS A PROVEEDORES
-- ------------------------------------------------------------
create table if not exists pagos_proveedor (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id),
  proveedor_id uuid not null references proveedores(id),
  monto numeric not null check (monto > 0),
  fecha date not null default current_date,
  metodo text,
  referencia text,
  notas text,
  registrado_por uuid references perfiles(id),
  created_at timestamptz not null default now()
);
create index if not exists pagos_proveedor_idx on pagos_proveedor (proveedor_id);

-- ------------------------------------------------------------
-- 5. EMPRESA Y FOLIO AUTOMÁTICOS (del proveedor)
-- ------------------------------------------------------------
create or replace function public.preparar_compra()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  select empresa_id into new.empresa_id from proveedores where id = new.proveedor_id;
  if tg_table_name = 'ordenes_compra' then
    select coalesce(max(folio), 0) + 1 into new.folio from ordenes_compra where empresa_id = new.empresa_id;
  elsif tg_table_name = 'recepciones' then
    select coalesce(max(folio), 0) + 1 into new.folio from recepciones where empresa_id = new.empresa_id;
  end if;
  return new;
end;
$$;

drop trigger if exists preparar_compra on ordenes_compra;
create trigger preparar_compra before insert on ordenes_compra
  for each row execute function public.preparar_compra();
drop trigger if exists preparar_compra on recepciones;
create trigger preparar_compra before insert on recepciones
  for each row execute function public.preparar_compra();
drop trigger if exists preparar_compra on pagos_proveedor;
create trigger preparar_compra before insert on pagos_proveedor
  for each row execute function public.preparar_compra();

-- Las líneas toman la empresa de su orden o recepción y solo aceptan insumos de esa empresa
create or replace function public.empresa_de_linea_compra()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_table_name = 'orden_compra_lineas' then
    select empresa_id into new.empresa_id from ordenes_compra where id = new.orden_id;
  else
    select empresa_id into new.empresa_id from recepciones where id = new.recepcion_id;
  end if;
  if not exists (select 1 from insumos where id = new.insumo_id and empresa_id = new.empresa_id) then
    raise exception 'El insumo no pertenece a la empresa de la compra';
  end if;
  return new;
end;
$$;

drop trigger if exists empresa_de_linea on orden_compra_lineas;
create trigger empresa_de_linea before insert on orden_compra_lineas
  for each row execute function public.empresa_de_linea_compra();
drop trigger if exists empresa_de_linea on recepcion_lineas;
create trigger empresa_de_linea before insert on recepcion_lineas
  for each row execute function public.empresa_de_linea_compra();

-- ------------------------------------------------------------
-- 6. LECTURA: dueño y administración de la empresa
-- ------------------------------------------------------------
alter table ordenes_compra      enable row level security;
alter table orden_compra_lineas enable row level security;
alter table recepciones         enable row level security;
alter table recepcion_lineas    enable row level security;
alter table pagos_proveedor     enable row level security;

create policy "leen ordenes de compra" on ordenes_compra for select
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));
create policy "leen lineas de orden de compra" on orden_compra_lineas for select
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));
create policy "leen recepciones" on recepciones for select
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));
create policy "leen lineas de recepcion" on recepcion_lineas for select
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));
create policy "leen pagos a proveedores" on pagos_proveedor for select
  using (public.tiene_rol('dueno','administracion') and public.pertenece_empresa(empresa_id));

grant select, insert, update on proveedores to authenticated;
grant select on ordenes_compra, orden_compra_lineas, recepciones, recepcion_lineas, pagos_proveedor to authenticated;
grant all on proveedores, ordenes_compra, orden_compra_lineas, recepciones, recepcion_lineas, pagos_proveedor to service_role;

do $$
declare t text;
begin
  foreach t in array array['proveedores','ordenes_compra','recepciones','pagos_proveedor'] loop
    execute format('drop trigger if exists bitacora on public.%I', t);
    execute format(
      'create trigger bitacora after insert or update or delete on public.%I
         for each row execute function public.registrar_bitacora()', t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- 7. DATOS DEMO (el cliente debe dar sus proveedores reales)
-- ------------------------------------------------------------
insert into proveedores (empresa_id, nombre, contacto, telefono, dias_credito, notas)
select e.id, p.nombre, p.contacto, p.telefono, p.dias, p.notas
from empresas e,
  (values
    ('ATICAMA', 'Mariscos La Bahía',          'Don Beto',  '3221234567', 8,  'Camarón, pulpo, calamar y jaiba'),
    ('ATICAMA', 'Chiles y Especias del Nayar', 'Rosa',     '3111234567', 15, 'Chiles secos, especias y verdura'),
    ('ATICAMA', 'Envases del Pacífico',        'Mostrador', '3337654321', 30, 'Botellas, etiquetas, cajas y film'),
    ('LITIBU',  'Chilero Don Ramón',           'Ramón',    '3119876543', 30, 'Chile pachanga a crédito, entrega por toneladas'),
    ('LITIBU',  'Cereales y Granos La Central', 'Mostrador', '3112223344', 0, 'Granel: sal, vinagre, colorante'),
    ('LITIBU',  'Envases Tepic',               'Lupita',   '3115556677', 15, 'Botellas, especieros y playo')
  ) as p(clave, nombre, contacto, telefono, dias, notas)
where e.clave = p.clave
  and not exists (select 1 from proveedores x where x.empresa_id = e.id and x.nombre = p.nombre);

-- El chile que compra Litibú antes de hacerlo pasta
insert into insumos (empresa_id, nombre, unidad_medida, stock_actual, stock_minimo, costo_unitario)
select e.id, 'Chile pachanga', 'KG', 0, 0, 12.00
from empresas e
where e.clave = 'LITIBU'
  and not exists (select 1 from insumos x where x.empresa_id = e.id and x.nombre = 'Chile pachanga');

-- Proveedor habitual por tipo de insumo
update insumos i set proveedor_id = p.id
from proveedores p
where p.empresa_id = i.empresa_id and i.proveedor_id is null
  and (
    (p.nombre = 'Mariscos La Bahía' and i.nombre ~* '(camar|pulpo|calamar|jaiba)')
    or (p.nombre = 'Chiles y Especias del Nayar' and i.categoria = 'materia_prima' and i.nombre !~* '(camar|pulpo|calamar|jaiba)')
    or (p.nombre in ('Envases del Pacífico', 'Envases Tepic') and i.categoria = 'empaque')
    or (p.nombre = 'Chilero Don Ramón' and i.nombre ~* 'chile pachanga')
    or (p.nombre = 'Cereales y Granos La Central' and i.categoria = 'materia_prima' and i.nombre !~* 'chile')
  );

-- Presentaciones de compra de ejemplo
update insumos set presentacion_compra = 'Bulto de 25 kg', contenido_compra = 25 where nombre in ('Sal de mar', 'Sal refinada') and contenido_compra is null;
update insumos set presentacion_compra = 'Bidón de 20 L',  contenido_compra = 20 where nombre in ('Vinagre blanco', 'Vinagre de caña', 'Aceite vegetal') and contenido_compra is null;
update insumos set presentacion_compra = 'Caja de 100',    contenido_compra = 100 where nombre ilike 'botella%' and contenido_compra is null;
update insumos set presentacion_compra = 'Rollo de 500',   contenido_compra = 500 where nombre = 'Etiqueta adhesiva' and contenido_compra is null;
