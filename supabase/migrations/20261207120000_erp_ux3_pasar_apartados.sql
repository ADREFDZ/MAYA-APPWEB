-- =============================================================================
-- Inventario UX-3 (ADR-069): «Pasar a otra vendedora» (solo Gerencia).
--   · Cambia la dueña de uno o varios apartados activos sin liberarlos.
--   · Solo quien puede liberar apartados de otros (erp.holds.release_any).
--   · La nueva dueña debe estar activa y poder apartar (erp.holds.manage).
--   · Deja en las notas del apartado «Pasó de X a Y el dd/mm/aaaa: motivo» y avisa en la
--     campana a la vendedora nueva y a la anterior. El cambio queda en tiempo real
--     (stock_holds_realtime) y en audit_log si la tabla lo tiene.
-- =============================================================================

create or replace function public.erp_hold_transfer(p_holds uuid[], p_to uuid, p_reason text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_h public.stock_holds;
  v_to_name text;
  v_from_name text;
  v_serial text;
  v_line text;
  v_reason text := left(nullif(trim(p_reason), ''), 200);
  v_today text := to_char((now() at time zone 'America/Mexico_City')::date, 'DD/MM/YYYY');
  n int := 0;
begin
  if not (select private.has_permission('erp.holds.release_any')) then
    raise exception 'Solo Gerencia puede pasar apartados a otra vendedora.' using errcode = '42501';
  end if;
  if coalesce(array_length(p_holds, 1), 0) = 0 then raise exception 'Elige al menos un apartado.' using errcode = '23514'; end if;
  if array_length(p_holds, 1) > 200 then raise exception 'Máximo 200 apartados a la vez.' using errcode = '23514'; end if;

  select coalesce(nullif(p.full_name, ''), p.email) into v_to_name
    from public.profiles p
   where p.id = p_to and p.is_active
     and exists (select 1 from public.user_roles ur join public.role_permissions rp on rp.role_id = ur.role_id
                  where ur.user_id = p.id and rp.permission_code = 'erp.holds.manage');
  if v_to_name is null then
    raise exception 'La vendedora elegida no está activa o no puede apartar placas.' using errcode = '23514';
  end if;

  for v_h in select * from public.stock_holds where id = any(p_holds) for update loop
    if v_h.status <> 'activo' then raise exception 'Uno de los apartados ya estaba liberado.' using errcode = '23514'; end if;
    if v_h.held_by = p_to then continue; end if;
    select coalesce(nullif(full_name, ''), email) into v_from_name from public.profiles where id = v_h.held_by;
    select serial into v_serial from public.stock_units where id = v_h.stock_unit_id;
    v_line := 'Pasó de ' || coalesce(v_from_name, '—') || ' a ' || v_to_name || ' el ' || v_today || coalesce(': ' || v_reason, '');
    update public.stock_holds
       set held_by = p_to,
           notes = left(concat_ws(E'\n', nullif(notes, ''), v_line), 1000),
           updated_at = now()
     where id = v_h.id;

    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, actor_id, email_status)
    values (p_to, 'sistema', left('Te pasaron el apartado de la placa ' || coalesce(v_serial, '—'), 200),
            left(v_h.customer_name || coalesce(' · ' || v_h.project, '') || '. ' || v_line, 500),
            '/erp/inventory/apartados', 'stock_hold', v_h.id, (select auth.uid()), 'omitido');
    if v_h.held_by is distinct from (select auth.uid()) then
      insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, actor_id, email_status)
      values (v_h.held_by, 'sistema', left('Tu apartado de la placa ' || coalesce(v_serial, '—') || ' pasó a ' || v_to_name, 200),
              left(v_h.customer_name || coalesce(' · ' || v_h.project, '') || '. ' || v_line, 500),
              '/erp/inventory/apartados', 'stock_hold', v_h.id, (select auth.uid()), 'omitido');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.erp_hold_transfer(uuid[], uuid, text) from public, anon;
grant execute on function public.erp_hold_transfer(uuid[], uuid, text) to authenticated;
