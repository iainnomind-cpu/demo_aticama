-- ============================================================
-- Correcciones Fase 0 sobre usuarios visibles
-- Ejecutar en el SQL Editor de Supabase DESPUÉS de 014.
--
-- 1. Operación y Administración no veían el nombre de los vendedores
--    (en entregas salía "Repartidor:" vacío).
-- 2. El dueño veía a un usuario compartido solo con sus propias
--    empresas (Juan Luis aparecía solo en "Aticama").
-- 3. En la bitácora, un dueño veía altas y cambios de usuarios de
--    la otra empresa.
-- ============================================================

begin;

-- ¿El usuario p comparte alguna empresa conmigo?
-- security definer para no caer en recursión con las políticas de perfil_empresas
create or replace function public.comparte_empresa(p uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from perfil_empresas pe
    where pe.perfil_id = p and pe.empresa_id in (select public.mis_empresas())
  );
$$;

grant execute on function public.comparte_empresa(uuid) to authenticated;

drop policy if exists "dueno ve perfiles de sus empresas" on perfiles;
drop policy if exists "ven perfiles de sus empresas" on perfiles;
create policy "ven perfiles de sus empresas" on perfiles for select
  using (public.tiene_rol('dueno', 'administracion', 'operacion') and public.comparte_empresa(id));

-- Las membresías (qué empresas tiene alguien) no son sensibles: se ven
-- completas para la gente con la que se comparte alguna empresa
drop policy if exists "ve sus membresias" on perfil_empresas;
drop policy if exists "ven membresias de su gente" on perfil_empresas;
create policy "ven membresias de su gente" on perfil_empresas for select
  using (perfil_id = auth.uid()
    or (public.tiene_rol('dueno', 'administracion', 'operacion') and public.comparte_empresa(perfil_id)));

-- Bitácora: los cambios de usuarios (empresa_id null) solo si ese usuario
-- comparte empresa con el dueño
drop policy if exists "dueno ve la bitacora de su empresa" on bitacora;
create policy "dueno ve la bitacora de su empresa" on bitacora for select
  using (public.tiene_rol('dueno') and (
    public.pertenece_empresa(empresa_id)
    or (empresa_id is null and tabla <> 'perfiles')
    or (tabla = 'perfiles' and public.comparte_empresa(registro_id::uuid))
  ));

commit;

notify pgrst, 'reload schema';
