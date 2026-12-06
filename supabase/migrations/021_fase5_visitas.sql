-- ============================================================
-- FASE 5: Visitas, jornada del vendedor y reportes
--
-- * Con la app abierta en ruta, el celular marca la llegada al estar a
--   ~50 m de un cliente y la salida al alejarse. Solo se guardan esos dos
--   momentos (no el recorrido), así no se llena la base.
-- * De las visitas y las ventas salen la jornada (inicio, fin, tiempo en
--   tiendas, tiempos muertos), los clientes sin visitar y el rendimiento
--   de cada ruta.
-- * Horario de trabajo por empresa para marcar lo que pasa fuera de horario.
-- ============================================================

create table if not exists visitas (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null references entregas(id) on delete cascade,
  vendedor_id uuid not null references perfiles(id),
  cliente_id uuid not null references clientes(id),
  id_local uuid not null,               -- lo genera el celular: reenviar no duplica
  llegada timestamptz not null,
  salida timestamptz,
  latitud numeric,
  longitud numeric,
  precision_m numeric,
  distancia_m numeric,                  -- del celular al pin del cliente al llegar
  created_at timestamptz not null default now(),
  unique (entrega_id, id_local),
  constraint visitas_salida_despues check (salida is null or salida >= llegada)
);
create index if not exists visitas_vendedor_idx on visitas (vendedor_id, llegada);
create index if not exists visitas_cliente_idx on visitas (cliente_id, llegada);
create index if not exists visitas_entrega_idx on visitas (entrega_id);

alter table visitas enable row level security;
-- Las rutas y los clientes son compartidos: la oficina ve todas las visitas;
-- el vendedor, las suyas. Las escribe el servidor después de validar.
create policy "leen visitas" on visitas for select
  using (vendedor_id = auth.uid() or public.tiene_rol('dueno','administracion','operacion'));

grant select on visitas to authenticated;
grant all on visitas to service_role;

-- Horario de la jornada (hora de México)
alter table empresas add column if not exists horario_inicio time not null default '07:00';
alter table empresas add column if not exists horario_fin time not null default '19:00';
