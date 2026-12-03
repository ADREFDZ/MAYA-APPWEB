-- =============================================================================
-- Paso 6 (ADR-063): agenda desde los documentos del ERP.
--   · Una actividad del deal puede ligarse a una cotización, pedido o remisión de ese mismo
--     deal (lo valida la base y pone la etiqueta «Pedido 9006»).
--   · Al crearse un pedido se agenda sola «Dar seguimiento al anticipo del Pedido N» a
--     2 días hábiles; se borra sola cuando el pedido se confirma, cancela o cierra (y vuelve
--     si el pedido regresa a por confirmar).
--   · Cotización enviada que vence en 2 días o menos → «Cotización X vence el …» para la
--     vendedora; se borra sola si la cotización se acepta, rechaza, reemplaza o cancela.
--     Lo revisa pg_cron cada mañana (7:20 a. m., México) y también al enviarla.
-- Requiere 20261203150000_crm_paso6_agenda_documentos.sql.
-- =============================================================================

-- Días hábiles: se usa private.add_business_days(fecha, n), que ya existe (lunes a viernes).

-- ---------------------------------------------------------------------------
-- Enlace actividad ↔ documento: el documento debe ser del mismo deal.
-- Las vendedoras no pueden marcar actividades como automáticas.
-- ---------------------------------------------------------------------------
create or replace function private.erp_task_ref_check()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_auto boolean := coalesce(current_setting('maya.erp_auto', true), '') = 'on';
  v_deal uuid;
  v_folio text;
begin
  if not v_auto and auth.uid() is not null then
    new.auto_key := case when tg_op = 'UPDATE' then old.auto_key end;
  end if;
  if new.ref_id is null then
    new.ref_type := null; new.ref_label := null;
    return new;
  end if;
  if tg_op = 'UPDATE' and new.ref_id is not distinct from old.ref_id and new.ref_type is not distinct from old.ref_type then
    new.ref_label := old.ref_label;
    return new;
  end if;
  if new.ref_type = 'cotizacion' then
    select deal_id, folio into v_deal, v_folio from public.quotes where id = new.ref_id;
    new.ref_label := 'Cotización ' || v_folio;
  elsif new.ref_type = 'pedido' then
    select deal_id, folio into v_deal, v_folio from public.sales_orders where id = new.ref_id;
    new.ref_label := 'Pedido ' || v_folio;
  elsif new.ref_type = 'remision' then
    select o.deal_id, d.folio into v_deal, v_folio
      from public.sales_deliveries d join public.sales_orders o on o.id = d.order_id where d.id = new.ref_id;
    new.ref_label := 'Remisión ' || v_folio;
  end if;
  if v_deal is null or new.deal_id is distinct from v_deal then
    raise exception 'El documento no pertenece a este deal.' using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists crm_tasks_erp_ref on public.crm_tasks;
create trigger crm_tasks_erp_ref
  before insert or update of ref_type, ref_id, auto_key on public.crm_tasks
  for each row execute function private.erp_task_ref_check();

-- ---------------------------------------------------------------------------
-- Actividad automática del anticipo
-- ---------------------------------------------------------------------------
create or replace function private.erp_order_anticipo_task(p_order public.sales_orders)
returns void language plpgsql security definer set search_path = '' as $$
declare v_prev text := current_setting('maya.erp_auto', true);
begin
  if p_order.deal_id is null or p_order.status <> 'por_confirmar' then return; end if;
  perform set_config('maya.erp_auto', 'on', true);
  insert into public.crm_tasks (deal_id, owner_id, kind, title, due_date, notes, ref_type, ref_id, auto_key)
  values (p_order.deal_id, p_order.owner_id, 'llamada',
          'Dar seguimiento al anticipo del Pedido ' || p_order.folio,
          private.add_business_days((now() at time zone 'America/Mexico_City')::date, 2),
          'Automática: se quita sola cuando llegue el anticipo mínimo.',
          'pedido', p_order.id, 'anticipo:' || p_order.id)
  on conflict (auto_key) where auto_key is not null and done_at is null do nothing;
  perform set_config('maya.erp_auto', coalesce(v_prev, ''), true);
end $$;

create or replace function private.erp_order_tasks()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.erp_order_anticipo_task(new);
  elsif new.status is distinct from old.status then
    if new.status = 'por_confirmar' then
      perform private.erp_order_anticipo_task(new);
    else
      delete from public.crm_tasks where auto_key = 'anticipo:' || new.id and done_at is null;
    end if;
  end if;
  return null;
end $$;

-- «t» después de sales_orders_created_deal: el deal ya está en negociación cuando se agenda.
drop trigger if exists sales_orders_tasks on public.sales_orders;
create trigger sales_orders_tasks
  after insert or update of status on public.sales_orders
  for each row execute function private.erp_order_tasks();

-- ---------------------------------------------------------------------------
-- Aviso de cotización por vencer
-- ---------------------------------------------------------------------------
create or replace function private.erp_quote_expiry_task(p_quote uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotes;
  v_today date := (now() at time zone 'America/Mexico_City')::date;
  v_prev text := current_setting('maya.erp_auto', true);
begin
  select * into v_q from public.quotes where id = p_quote;
  if not found or v_q.deal_id is null or v_q.status <> 'enviada' or v_q.expiry_date is null
     or v_q.expiry_date < v_today or v_q.expiry_date > v_today + 2 then
    return;
  end if;
  perform set_config('maya.erp_auto', 'on', true);
  insert into public.crm_tasks (deal_id, kind, title, due_date, notes, ref_type, ref_id, auto_key)
  values (v_q.deal_id, 'llamada',
          left('Cotización ' || v_q.folio || ' vence el ' || to_char(v_q.expiry_date, 'DD/MM') || ': confirmar con el cliente o hacer nueva versión', 160),
          greatest(v_today, v_q.expiry_date - 2),
          'Automática: se quita sola si la cotización se acepta, rechaza o reemplaza.',
          'cotizacion', v_q.id, 'vence:' || v_q.id)
  on conflict (auto_key) where auto_key is not null and done_at is null do nothing;
  perform set_config('maya.erp_auto', coalesce(v_prev, ''), true);
end $$;

create or replace function private.erp_quote_expiry_tasks()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; v_today date := (now() at time zone 'America/Mexico_City')::date;
begin
  for r in select id from public.quotes
            where status = 'enviada' and deal_id is not null and expiry_date between v_today and v_today + 2 loop
    perform private.erp_quote_expiry_task(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function private.erp_quote_tasks()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from 'enviada' or new.expiry_date is distinct from old.expiry_date then
    delete from public.crm_tasks where auto_key = 'vence:' || new.id and done_at is null;
  end if;
  if new.status = 'enviada' then
    perform private.erp_quote_expiry_task(new.id);
  end if;
  return null;
end $$;

drop trigger if exists quotes_tasks on public.quotes;
create trigger quotes_tasks
  after update of status, expiry_date on public.quotes
  for each row execute function private.erp_quote_tasks();

revoke all on function private.erp_quote_expiry_tasks() from public, anon, authenticated;

select cron.unschedule('erp-cotizaciones-por-vencer') where exists (select 1 from cron.job where jobname = 'erp-cotizaciones-por-vencer');
select cron.schedule('erp-cotizaciones-por-vencer', '20 13 * * *', $$select private.erp_quote_expiry_tasks()$$);
