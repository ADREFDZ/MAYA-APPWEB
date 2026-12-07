-- =============================================================================
-- Inventario I-1 (ADR-066): apartados y asignaciones con fecha límite.
--   · Las placas asignadas a un pedido «Por confirmar» quedan apartadas 15 días
--     (sales_settings.allocation_hold_days). La fecha es por pedido: sales_orders.hold_until.
--     Al confirmarse el pedido la fecha desaparece (ya hay anticipo); si regresa a por confirmar
--     vuelve a contar desde ese día.
--   · Se puede alargar a mano (vendedor dueño o Gerencia): public.erp_order_extend_hold.
--   · 2 días antes avisa al vendedor y le agenda «Placas del Pedido N vencen el …».
--     Al vencer avisa al vendedor y a Gerencia; NO se liberan solas: Gerencia decide.
--     Lo revisa pg_cron cada mañana (7:25 a. m., México).
--   · Si la placa estaba apartada (Hold) antes de entrar al pedido y el pedido se cancela o la
--     placa se quita del pedido, regresa a ese apartado; si no, queda disponible.
--   · v_stock_units agrega folio, estado y fecha límite del pedido (para «quién la tiene y
--     hasta cuándo»). Es security_invoker: quien no puede ver el pedido ve esos campos vacíos.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Columnas
-- ---------------------------------------------------------------------------
alter table public.sales_settings
  add column if not exists allocation_hold_days integer not null default 15
  check (allocation_hold_days between 1 and 90);

alter table public.sales_orders
  add column if not exists hold_until date,
  add column if not exists hold_warned_on date,
  add column if not exists hold_expired_notified_on date;

comment on column public.sales_orders.hold_until is 'Fecha límite de las placas asignadas mientras el pedido está por confirmar (ADR-066).';

alter table public.sales_order_allocations
  add column if not exists prior_hold_id uuid references public.stock_holds(id) on delete set null;
create index if not exists sales_order_allocations_prior_hold_idx on public.sales_order_allocations (prior_hold_id) where prior_hold_id is not null;

comment on column public.sales_order_allocations.prior_hold_id is 'Apartado que tenía la placa antes de entrar al pedido; si se libera, la placa regresa a él (ADR-066).';

create or replace function private.erp_today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Mexico_City')::date;
$$;

create or replace function private.erp_hold_days()
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select allocation_hold_days from public.sales_settings limit 1), 15);
$$;
revoke all on function private.erp_hold_days() from public, anon;

-- ---------------------------------------------------------------------------
-- Asignar: guarda el apartado que tenía la placa (si lo libera al pasar al pedido).
-- ---------------------------------------------------------------------------
create or replace function private.erp_order_allocate_unit(p_line public.sales_order_lines, p_account uuid, p_folio text, p_unit uuid)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v_unit public.stock_units;
  v_hold public.stock_holds;
  v_prior uuid;
  v_on_hand numeric;
  v_override text;
begin
  select * into v_unit from public.stock_units where id = p_unit for update;
  if not found then raise exception 'La placa no existe.' using errcode = '23503'; end if;
  if v_unit.product_id is distinct from p_line.product_id then
    raise exception 'La placa % no es del material de la línea.', v_unit.serial using errcode = '23514';
  end if;
  if v_unit.condition_status = 'baja' then raise exception 'La placa % está dada de baja.', v_unit.serial using errcode = '23514'; end if;
  if v_unit.condition_status in ('danada', 'pendiente_inspeccion') then
    if not (select private.has_permission('erp.holds.release_any')) then
      raise exception 'La placa % está %: Almacén debe marcarla como buena o Gerencia autorizarla.', v_unit.serial,
        case v_unit.condition_status when 'danada' then 'dañada' else 'pendiente de revisar' end using errcode = '23514';
    end if;
    v_override := v_unit.condition_status;
  end if;
  if v_unit.logistics_status <> 'recibida' then raise exception 'La placa % sigue en tránsito.', v_unit.serial using errcode = '23514'; end if;
  select coalesce(sum(qty), 0) into v_on_hand from public.inventory_movements where stock_unit_id = p_unit;
  if v_on_hand <= 0 then raise exception 'La placa % no tiene existencia.', v_unit.serial using errcode = '23514'; end if;
  if v_unit.status = 'apartada' then
    select * into v_hold from public.stock_holds where stock_unit_id = p_unit and status = 'activo' for update;
    if found and (v_hold.held_by = (select auth.uid()) or (select private.has_permission('erp.holds.release_any'))) then
      update public.stock_holds set status = 'liberado', released_at = now(), released_by = (select auth.uid()),
             release_reason = left('Pasó al pedido ' || p_folio, 500), updated_at = now()
       where id = v_hold.id;
      v_prior := v_hold.id;
    else
      raise exception 'La placa % está apartada por otro vendedor (%). Pídele que la libere.', v_unit.serial, coalesce(v_hold.customer_name, '—') using errcode = '23514';
    end if;
  elsif v_unit.status <> 'disponible' then
    raise exception 'La placa % ya está asignada o vendida.', v_unit.serial using errcode = '23514';
  end if;
  insert into public.sales_order_allocations (order_id, order_line_id, stock_unit_id, condition_override, prior_hold_id)
  values (p_line.order_id, p_line.id, p_unit, v_override, v_prior);
  update public.stock_units set status = 'asignada' where id = p_unit;
end $function$;

-- ---------------------------------------------------------------------------
-- Placa nueva en un pedido por confirmar sin fecha → empieza a contar.
-- ---------------------------------------------------------------------------
create or replace function private.erp_alloc_hold_start()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.sales_orders
     set hold_until = private.erp_today() + private.erp_hold_days(), hold_warned_on = null, hold_expired_notified_on = null
   where id = new.order_id and status = 'por_confirmar' and hold_until is null;
  return null;
end $$;

drop trigger if exists sales_order_allocations_hold_start on public.sales_order_allocations;
create trigger sales_order_allocations_hold_start
  after insert on public.sales_order_allocations
  for each row when (new.status = 'activa') execute function private.erp_alloc_hold_start();

-- ---------------------------------------------------------------------------
-- Placa liberada (pedido cancelado o se quitó del pedido):
--   · regresa a su apartado anterior si lo tenía (y la placa sigue libre de otros apartados);
--   · si el pedido ya no tiene placas, se quita la fecha límite.
-- Corre DESPUÉS de cambiar la asignación; erp_order_deallocate solo pone «disponible» si la
-- placa sigue «asignada», así que no pisa el «apartada» que se pone aquí.
-- ---------------------------------------------------------------------------
create or replace function private.erp_alloc_released()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_hold public.stock_holds;
begin
  if new.prior_hold_id is not null and new.status = 'liberada' then
    select * into v_hold from public.stock_holds where id = new.prior_hold_id for update;
    if found and v_hold.status = 'liberado'
       and not exists (select 1 from public.stock_holds x where x.stock_unit_id = v_hold.stock_unit_id and x.status = 'activo')
       and exists (select 1 from public.stock_units su where su.id = new.stock_unit_id
                    and su.status in ('disponible', 'asignada') and su.condition_status <> 'baja') then
      update public.stock_holds
         set status = 'activo', released_at = null, released_by = null, release_reason = null, updated_at = now()
       where id = v_hold.id;
      update public.stock_units set status = 'apartada' where id = new.stock_unit_id and status in ('disponible', 'asignada');
    end if;
  end if;

  if not exists (select 1 from public.sales_order_allocations where order_id = new.order_id and status = 'activa') then
    update public.sales_orders set hold_until = null, hold_warned_on = null, hold_expired_notified_on = null
     where id = new.order_id and hold_until is not null;
    delete from public.crm_tasks where auto_key = 'apartado:' || new.order_id and done_at is null;
  end if;
  return null;
end $$;

drop trigger if exists sales_order_allocations_released on public.sales_order_allocations;
create trigger sales_order_allocations_released
  after update of status on public.sales_order_allocations
  for each row when (old.status = 'activa' and new.status = 'liberada') execute function private.erp_alloc_released();

-- ---------------------------------------------------------------------------
-- Cambio de estado del pedido: confirmado/cerrado/cancelado → sin fecha;
-- regresa a por confirmar con placas → vuelve a contar desde hoy.
-- ---------------------------------------------------------------------------
create or replace function private.erp_order_hold_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'por_confirmar' then
    new.hold_until := null;
    new.hold_warned_on := null;
    new.hold_expired_notified_on := null;
  elsif old.status <> 'por_confirmar'
        and exists (select 1 from public.sales_order_allocations where order_id = new.id and status = 'activa') then
    new.hold_until := private.erp_today() + private.erp_hold_days();
    new.hold_warned_on := null;
    new.hold_expired_notified_on := null;
  end if;
  return new;
end $$;

drop trigger if exists sales_orders_hold_status on public.sales_orders;
create trigger sales_orders_hold_status
  before update of status on public.sales_orders
  for each row when (old.status is distinct from new.status) execute function private.erp_order_hold_status();

-- La actividad automática «Placas … vencen» se quita sola si el pedido deja de estar por confirmar.
create or replace function private.erp_order_hold_task_cleanup()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.crm_tasks where auto_key = 'apartado:' || new.id and done_at is null;
  return null;
end $$;

drop trigger if exists sales_orders_hold_task_cleanup on public.sales_orders;
create trigger sales_orders_hold_task_cleanup
  after update of status on public.sales_orders
  for each row when (old.status = 'por_confirmar' and new.status <> 'por_confirmar') execute function private.erp_order_hold_task_cleanup();

-- ---------------------------------------------------------------------------
-- Alargar la fecha (vendedor dueño del pedido o Gerencia).
-- ---------------------------------------------------------------------------
create or replace function public.erp_order_extend_hold(p_order uuid, p_until date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_today date := private.erp_today();
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not (private.can_edit_order(p_order) or (select private.has_permission('erp.holds.release_any'))) then
    raise exception 'No puedes cambiar la fecha de este pedido.' using errcode = '42501';
  end if;
  if v_o.status <> 'por_confirmar' then
    raise exception 'Solo los pedidos por confirmar tienen fecha límite para sus placas.' using errcode = '23514';
  end if;
  if not exists (select 1 from public.sales_order_allocations where order_id = p_order and status = 'activa') then
    raise exception 'El pedido no tiene placas asignadas.' using errcode = '23514';
  end if;
  if p_until is null or p_until <= v_today then raise exception 'Elige una fecha a partir de mañana.' using errcode = '23514'; end if;
  if p_until > v_today + 90 then raise exception 'La fecha puede ser hasta 90 días a partir de hoy.' using errcode = '23514'; end if;

  update public.sales_orders
     set hold_until = p_until, hold_warned_on = null, hold_expired_notified_on = null,
         updated_at = now(), updated_by = (select auth.uid())
   where id = p_order;
  delete from public.crm_tasks where auto_key = 'apartado:' || p_order and done_at is null;

  if v_o.deal_id is not null then
    perform private.crm_log_doc(v_o.deal_id,
      'Placas del Pedido ' || v_o.folio || ' apartadas hasta el ' || to_char(p_until, 'DD/MM/YYYY'), 'pedido', p_order);
  end if;
end $$;
revoke all on function public.erp_order_extend_hold(uuid, date) from public, anon;
grant execute on function public.erp_order_extend_hold(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Avisos diarios: por vencer (≤ 2 días) y vencidas. No libera nada.
-- ---------------------------------------------------------------------------
create or replace function private.erp_allocation_hold_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  u uuid;
  n int := 0;
  v_today date := private.erp_today();
  v_prev text := current_setting('maya.erp_auto', true);
begin
  -- Por vencer: vendedor (y vendedor 2) + actividad en la agenda.
  for r in
    select o.id, o.folio, o.deal_id, o.owner_id, o.secondary_owner_id, o.hold_until,
           coalesce(nullif(a.trade_name, ''), a.legal_name) as customer,
           (select count(*) from public.sales_order_allocations x where x.order_id = o.id and x.status = 'activa') as slabs
      from public.sales_orders o
      join public.accounts a on a.id = o.account_id
     where o.status = 'por_confirmar' and o.hold_until between v_today and v_today + 2 and o.hold_warned_on is null
     for update of o skip locked
  loop
    if r.slabs > 0 then
      foreach u in array array_remove(array[r.owner_id, r.secondary_owner_id], null) loop
        insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, email_status)
        values (u, 'sistema',
                left('Las placas del Pedido ' || r.folio || ' vencen ' ||
                     case when r.hold_until = v_today then 'hoy' else 'el ' || to_char(r.hold_until, 'DD/MM') end, 200),
                left(r.slabs || case when r.slabs = 1 then ' placa' else ' placas' end || ' · ' || coalesce(r.customer, '—') ||
                     '. Cobra el anticipo o alarga la fecha.', 500),
                '/erp/sales/pedidos/' || r.id, 'sales_order', r.id, 'omitido');
      end loop;
      if r.deal_id is not null then
        perform set_config('maya.erp_auto', 'on', true);
        insert into public.crm_tasks (deal_id, owner_id, kind, title, due_date, notes, ref_type, ref_id, auto_key)
        values (r.deal_id, r.owner_id, 'llamada',
                left('Placas del Pedido ' || r.folio || ' vencen el ' || to_char(r.hold_until, 'DD/MM') || ': cobrar anticipo o alargar', 160),
                r.hold_until, 'Automática: se quita sola si el pedido se confirma o se alarga la fecha.',
                'pedido', r.id, 'apartado:' || r.id)
        on conflict (auto_key) where auto_key is not null and done_at is null do nothing;
        perform set_config('maya.erp_auto', coalesce(v_prev, ''), true);
      end if;
      n := n + 1;
    end if;
    update public.sales_orders set hold_warned_on = v_today where id = r.id;
  end loop;

  -- Vencidas: vendedor + Gerencia (quien puede liberar apartados de otros y editar pedidos).
  for r in
    select o.id, o.folio, o.owner_id, o.secondary_owner_id, o.hold_until,
           coalesce(nullif(a.trade_name, ''), a.legal_name) as customer,
           (select count(*) from public.sales_order_allocations x where x.order_id = o.id and x.status = 'activa') as slabs
      from public.sales_orders o
      join public.accounts a on a.id = o.account_id
     where o.status = 'por_confirmar' and o.hold_until < v_today and o.hold_expired_notified_on is null
     for update of o skip locked
  loop
    if r.slabs > 0 then
      for u in
        select x from unnest(array_remove(array[r.owner_id, r.secondary_owner_id], null)) as x
        union
        select ur.user_id
          from public.user_roles ur
          join public.role_permissions rp on rp.role_id = ur.role_id
          join public.profiles p on p.id = ur.user_id
         where p.is_active and rp.permission_code in ('erp.holds.release_any', 'erp.orders.manage')
         group by ur.user_id
        having count(distinct rp.permission_code) = 2
      loop
        insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, email_status)
        values (u, 'sistema',
                left('Venció el apartado de placas del Pedido ' || r.folio, 200),
                left(r.slabs || case when r.slabs = 1 then ' placa sigue asignada' else ' placas siguen asignadas' end ||
                     ' a ' || coalesce(r.customer, '—') || ' desde el ' || to_char(r.hold_until, 'DD/MM') ||
                     '. Gerencia decide si se liberan o se alarga la fecha.', 500),
                '/erp/sales/pedidos/' || r.id, 'sales_order', r.id, 'omitido');
      end loop;
      n := n + 1;
    end if;
    update public.sales_orders set hold_expired_notified_on = v_today where id = r.id;
  end loop;
  return n;
end $$;
revoke all on function private.erp_allocation_hold_alerts() from public, anon, authenticated;

select cron.unschedule('erp-apartados-por-vencer') where exists (select 1 from cron.job where jobname = 'erp-apartados-por-vencer');
select cron.schedule('erp-apartados-por-vencer', '25 13 * * *', $$select private.erp_allocation_hold_alerts()$$);

-- ---------------------------------------------------------------------------
-- v_stock_units: + folio, estado y fecha límite del pedido que tiene la placa.
-- ---------------------------------------------------------------------------
create or replace view public.v_stock_units with (security_invoker = true) as
 select su.id, su.serial, su.barcode, su.product_id, su.warehouse_id, su.location_id, su.block, su.bundle,
    su.length_cm, su.width_cm, su.area_m2, su.status, su.supplier_id, su.received_on, su.notes, su.created_at, su.updated_at,
    p.sku, p.name as product_name, p.product_type, p.material, p.finish, p.thickness_mm, p.unit_code,
    w.code as warehouse_code, w.name as warehouse_name, l.code as location_code,
    (coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0::numeric))::numeric(14,4) as qty_on_hand,
    su.supplier_ref, su.logistics_status, su.condition_status, su.is_remnant, su.supplier_barcode, su.parent_unit_id,
    pl.length_cm as pl_length_cm, pl.width_cm as pl_width_cm, coalesce(pl.qty, pl.area_m2) as pl_qty,
    rc.length_cm as rec_length_cm, rc.width_cm as rec_width_cm, coalesce(rc.qty, rc.area_m2) as rec_qty,
    h.id as hold_id, h.customer_name as hold_customer, h.held_by as hold_by, h.created_at as held_at,
    a.id as allocation_id, a.order_id as alloc_order_id, a.order_line_id as alloc_line_id,
    so.folio as alloc_order_folio, so.status as alloc_order_status, so.hold_until as alloc_hold_until
   from public.stock_units su
     join public.products p on p.id = su.product_id
     left join public.warehouses w on w.id = su.warehouse_id
     left join public.warehouse_locations l on l.id = su.location_id
     left join public.stock_unit_measures pl on pl.stock_unit_id = su.id and pl.stage = 'packing_list'
     left join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
     left join public.stock_holds h on h.stock_unit_id = su.id and h.status = 'activo'
     left join public.sales_order_allocations a on a.stock_unit_id = su.id and a.status = 'activa'
     left join public.sales_orders so on so.id = a.order_id;

-- ---------------------------------------------------------------------------
-- Pedidos por confirmar que ya tienen placas: empiezan a contar hoy.
-- ---------------------------------------------------------------------------
update public.sales_orders o
   set hold_until = private.erp_today() + private.erp_hold_days()
 where o.status = 'por_confirmar' and o.hold_until is null
   and exists (select 1 from public.sales_order_allocations x where x.order_id = o.id and x.status = 'activa');
