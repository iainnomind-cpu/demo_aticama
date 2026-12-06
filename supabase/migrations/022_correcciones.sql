-- ============================================================
-- CORRECCIONES DE LA REVISIÓN (diciembre 2026)
--
-- 1. Solo el servidor escribe ventas, entregas y cortes: desde el
--    navegador nadie puede meter una venta con otro precio, reabrir
--    una ruta ni cambiar un corte.
-- 2. El crédito de un cliente solo lo cambian dueño o administración,
--    aunque se escriba directo en la base.
-- ============================================================

-- 1. Sin escritura directa en la operación de ruta
do $$
declare p record;
begin
  for p in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('ventas', 'entregas', 'cortes_ruta', 'entrega_detalle', 'entrega_lotes', 'visitas')
      and cmd <> 'SELECT'
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

revoke insert, update, delete on ventas, entregas, cortes_ruta, entrega_detalle, entrega_lotes, visitas from authenticated;
grant select on ventas, entregas, cortes_ruta, entrega_detalle, entrega_lotes, visitas to authenticated;

-- 2. Crédito protegido
create or replace function public.proteger_credito()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- El servidor (sin usuario) ya validó; dueño y administración pueden
  if auth.uid() is null or public.tiene_rol('dueno', 'administracion') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if coalesce(new.dias_credito, 0) <> 0 or new.limite_credito is not null then
      raise exception 'Solo el dueño o administración autorizan crédito';
    end if;
  elsif new.dias_credito is distinct from old.dias_credito
     or new.limite_credito is distinct from old.limite_credito then
    raise exception 'Solo el dueño o administración autorizan crédito';
  end if;
  return new;
end;
$$;

drop trigger if exists proteger_credito on clientes;
create trigger proteger_credito before insert or update on clientes
  for each row execute function public.proteger_credito();

-- ============================================================
-- 3. Operaciones todo-o-nada
--    El servidor calcula y valida; luego manda aquí la lista de cambios
--    (altas, ajustes de existencia, cambios con condición) y se aplican
--    en una sola transacción: si algo falla no queda nada a medias.
--    Los ajustes son relativos (existencia + delta), así dos operaciones
--    al mismo tiempo no se pisan, y las restricciones impiden negativos.
-- ============================================================

-- La camioneta no puede vender, devolver ni mermar más de lo que cargó
alter table entrega_detalle drop constraint if exists entrega_detalle_no_excede;
alter table entrega_detalle add constraint entrega_detalle_no_excede
  check (cantidad_vendida + cantidad_devuelta + coalesce(cantidad_merma, 0) <= cantidad_asignada) not valid;
alter table entrega_lotes drop constraint if exists entrega_lotes_no_excede;
alter table entrega_lotes add constraint entrega_lotes_no_excede
  check (cantidad_devuelta >= 0 and cantidad_devuelta <= cantidad) not valid;

create or replace function public.aplicar_operacion(p_ops jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  op jsonb;
  t text;
  col text;
  cols text;
  conds text;
  fila jsonb;
  nuevo numeric;
  afectadas int;
  resultado jsonb := '[]'::jsonb;
  permitidas constant text[] := array[
    'entregas', 'entrega_detalle', 'entrega_lotes', 'ventas', 'cortes_ruta', 'cargos_vendedor', 'incidencias',
    'productos', 'insumos', 'lotes', 'movimientos_inventario', 'producciones', 'produccion_consumos',
    'ordenes_produccion', 'recepciones', 'recepcion_lineas', 'orden_compra_lineas', 'ordenes_compra'];
  ajustables constant text[] := array[
    'productos.stock_actual', 'insumos.stock_actual', 'lotes.cantidad_disponible',
    'entrega_detalle.cantidad_vendida', 'entrega_detalle.cantidad_devuelta', 'entrega_detalle.cantidad_merma',
    'entrega_lotes.cantidad_devuelta', 'orden_compra_lineas.cantidad_recibida'];
begin
  for op in select value from jsonb_array_elements(p_ops) loop
    t := op ->> 'tabla';
    if not (t = any(permitidas)) then
      raise exception 'Tabla no permitida: %', t;
    end if;

    if op ->> 'op' = 'insertar' then
      for fila in
        select value from jsonb_array_elements(
          case jsonb_typeof(op -> 'filas') when 'array' then op -> 'filas' else jsonb_build_array(op -> 'filas') end)
      loop
        select string_agg(quote_ident(k), ', ') into cols from jsonb_object_keys(fila) as k;
        execute format('insert into %I (%s) select %s from jsonb_populate_record(null::%I, $1) returning to_jsonb(%I.*)',
                       t, cols, cols, t, t)
          into fila using fila;
        resultado := resultado || jsonb_build_array(jsonb_build_object('tabla', t, 'fila', fila));
      end loop;

    elsif op ->> 'op' = 'ajustar' then
      col := op ->> 'columna';
      if not ((t || '.' || col) = any(ajustables)) then
        raise exception 'Columna no ajustable: %.%', t, col;
      end if;
      execute format('update %I set %I = round((%I + $1)::numeric, 4) where id = $2 returning %I', t, col, col, col)
        into nuevo using (op ->> 'delta')::numeric, (op ->> 'id')::uuid;
      if nuevo is null then
        raise exception 'CONFLICTO: no se encontró el registro de % a ajustar', t;
      end if;

    elsif op ->> 'op' = 'actualizar' then
      select string_agg(format('%I = r.%I', k, k), ', ') into cols from jsonb_object_keys(op -> 'cambios') as k;
      select coalesce(string_agg(format(' and %I.%I is not distinct from d.%I', t, k, k), ''), '') into conds
        from jsonb_object_keys(coalesce(op -> 'donde', '{}'::jsonb)) as k;
      execute format('update %I set %s from jsonb_populate_record(null::%I, $1) r, jsonb_populate_record(null::%I, $3) d where %I.id = $2%s',
                     t, cols, t, t, t, conds)
        using op -> 'cambios', (op ->> 'id')::uuid, coalesce(op -> 'donde', '{}'::jsonb);
      get diagnostics afectadas = row_count;
      if afectadas = 0 and coalesce((op ->> 'exigir')::boolean, true) then
        raise exception 'CONFLICTO: %', coalesce(op ->> 'mensaje', 'el registro cambió mientras se guardaba');
      end if;

    else
      raise exception 'Operación desconocida: %', op ->> 'op';
    end if;
  end loop;
  return resultado;
end;
$$;

revoke all on function public.aplicar_operacion(jsonb) from public;
grant execute on function public.aplicar_operacion(jsonb) to service_role;

-- ============================================================
-- 4. Crédito dado sin señal
--    Si el vendedor fió sin poder consultar y al sincronizar el cliente
--    ya no tenía crédito (vencido, límite), la venta se guarda igual
--    (el producto ya se entregó) con el motivo, para que la oficina la revise.
-- ============================================================
alter table ventas add column if not exists credito_excepcion text;
