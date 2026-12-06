-- ============================================================
-- FASE 1: Clientes y mapa
-- Ejecutar en el SQL Editor de Supabase DESPUÉS de 015
--
-- - Datos de ubicación, contacto y foto de fachada en clientes
-- - Teléfono normalizado y búsqueda por cercanía (duplicados)
-- - El vendedor da de alta clientes y ve los de sus rutas
-- - Rutas con vendedor habitual, frecuencia, día y color
-- - Bucket privado "fachadas" para las fotos
-- ============================================================

begin;

-- ------------------------------------------------------------
-- 1. CLIENTES
-- ------------------------------------------------------------
alter table clientes add column if not exists nombre_contacto text;
alter table clientes add column if not exists whatsapp text;
alter table clientes add column if not exists municipio text;
alter table clientes add column if not exists latitud numeric check (latitud between -90 and 90);
alter table clientes add column if not exists longitud numeric check (longitud between -180 and 180);
alter table clientes add column if not exists foto_path text;
alter table clientes add column if not exists origen text; -- p. ej. 'Carlos', 'Socio', 'Campo'
alter table clientes add column if not exists notas text;
-- Últimos 10 dígitos: "311-123-4567", "+52 311 123 4567" y "3111234567" son el mismo
alter table clientes add column if not exists telefono_normalizado text
  generated always as (nullif(right(regexp_replace(coalesce(telefono, ''), '\D', '', 'g'), 10), '')) stored;

create index if not exists clientes_telefono_norm_idx on clientes (telefono_normalizado) where activo;
create index if not exists clientes_ubicacion_idx on clientes (latitud, longitud) where activo;

-- Clientes a menos de N metros de un punto (fórmula de haversine).
-- security definer: busca en TODAS las empresas para evitar duplicados;
-- el backend decide qué datos mostrar según lo que el usuario puede ver.
create or replace function public.clientes_cercanos(p_lat numeric, p_lng numeric, p_metros numeric default 50)
returns table (id uuid, distancia_m numeric)
language sql stable security definer set search_path = public
as $$
  select c.id, round(d.m) as distancia_m
  from clientes c,
  lateral (select 6371000 * 2 * asin(sqrt(
      power(sin(radians(c.latitud - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(c.latitud)) * power(sin(radians(c.longitud - p_lng) / 2), 2)
    )) as m) d
  where c.activo and c.latitud is not null and c.longitud is not null
    -- filtro rápido por caja (~1 km) antes del cálculo exacto
    and c.latitud between p_lat - 0.01 and p_lat + 0.01
    and c.longitud between p_lng - 0.01 and p_lng + 0.01
    and d.m <= p_metros
  order by d.m;
$$;

-- Solo el backend (service role) la usa
revoke execute on function public.clientes_cercanos(numeric, numeric, numeric) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 2. RUTAS
-- ------------------------------------------------------------
alter table rutas add column if not exists vendedor_id uuid references perfiles(id);
alter table rutas add column if not exists frecuencia text check (frecuencia in ('Semanal', 'Cada 15 días', 'Mensual', 'Otra'));
alter table rutas add column if not exists dia_visita text;
alter table rutas add column if not exists municipios text;
alter table rutas add column if not exists color text not null default '#0d9488';

-- ------------------------------------------------------------
-- 3. VISIBILIDAD Y ALTA DE CLIENTES PARA EL VENDEDOR
--    Ve: los que él registró, los de rutas que tiene asignadas y los
--    de rutas de sus entregas abiertas. Puede registrar clientes.
-- ------------------------------------------------------------
drop policy if exists "leen clientes de su empresa o compartidos" on clientes;
create policy "leen clientes de su empresa o compartidos" on clientes for select
  using (
    (public.tiene_rol('dueno','administracion','operacion')
      and (empresa_id is null or public.pertenece_empresa(empresa_id)))
    or (public.tiene_rol('vendedor') and (
      creado_por = auth.uid()
      or exists (
        select 1 from ruta_clientes rc
        join rutas r on r.id = rc.ruta_id
        where rc.cliente_id = clientes.id and r.activo and r.vendedor_id = auth.uid()
      )
      or exists (
        select 1 from ruta_clientes rc
        join entregas e on e.ruta_id = rc.ruta_id
        where rc.cliente_id = clientes.id and e.distribuidor_id = auth.uid() and e.estado = 'EN_RUTA'
      )
    ))
  );

drop policy if exists "vendedor registra clientes" on clientes;
create policy "vendedor registra clientes" on clientes for insert
  with check (
    public.tiene_rol('vendedor') and creado_por = auth.uid()
    and (empresa_id is null or public.pertenece_empresa(empresa_id))
  );

-- El vendedor puede completar (foto, ubicación) los clientes que él registró
drop policy if exists "vendedor corrige sus clientes" on clientes;
create policy "vendedor corrige sus clientes" on clientes for update
  using (public.tiene_rol('vendedor') and creado_por = auth.uid())
  with check (public.tiene_rol('vendedor') and creado_por = auth.uid());

-- ------------------------------------------------------------
-- 4. FOTOS DE FACHADA (Supabase Storage)
--    Bucket privado; el backend sube y firma las URLs con service role.
-- ------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public)
    values ('fachadas', 'fachadas', false)
    on conflict (id) do nothing;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
