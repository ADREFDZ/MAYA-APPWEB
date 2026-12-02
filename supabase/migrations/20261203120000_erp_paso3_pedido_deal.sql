-- =============================================================================
-- Paso 3 de la integración CRM ↔ ERP: Pedido → Deal Ganado (3 dic 2026, ADR-060)
-- Migración del ERP (sales_orders y sus funciones). Actualiza el deal como ya lo hacían los anticipos.
--
-- A. Al crear el pedido (aceptar la cotización): el deal pasa a «Cot. En Negociación» (si estaba antes)
--    y su pronóstico a Commit.
-- B. Si se cancela el pedido (oportunidad en riesgo): el deal regresa a «Cot. En Negociación», seguimiento
--    mañana, nota en su historial, se limpia la SO de este pedido, el pronóstico baja de Commit a Probably,
--    tarea para mañana en la Agenda del vendedor y aviso en la campana a Gerencia de ventas y al vendedor.
-- C. El anticipo mínimo del pedido sale del «% Anticipo» del deal (100/70/60/50); si es «Revisar» o vacío,
--    el general (sales_settings.min_deposit_pct).
-- D. Un anticipo no puede ser mayor al saldo pendiente del pedido.
-- Seguro de correr dos veces.
-- =============================================================================

-- C. Anticipo mínimo por pedido
alter table public.sales_orders add column if not exists min_deposit_pct numeric(5, 2)
  check (min_deposit_pct is null or min_deposit_pct between 0 and 100);
comment on column public.sales_orders.min_deposit_pct is 'Anticipo mínimo (% del total) acordado en el deal; vacío = el general de sales_settings.';

create or replace function private.erp_order_min_deposit(p_order uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select min_deposit_pct from public.sales_orders where id = p_order),
    (select min_deposit_pct from public.sales_settings limit 1),
    50);
$$;

create or replace function private.erp_order_deal_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.min_deposit_pct is null and new.deal_id is not null then
    select case advance_pct when 'p100' then 100 when 'p70' then 70 when 'p60' then 60 when 'p50' then 50 end
      into new.min_deposit_pct
      from public.deals where id = new.deal_id;
  end if;
  return new;
end $$;

drop trigger if exists sales_orders_deal_defaults on public.sales_orders;
create trigger sales_orders_deal_defaults
  before insert on public.sales_orders
  for each row execute function private.erp_order_deal_defaults();

-- A. Pedido creado → deal en Negociación y Commit
create or replace function private.erp_order_created_deal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deal_id is null then return null; end if;
  perform set_config('maya.crm_auto', 'on', true);
  update public.deals set
    stage = case when stage in ('cotizacion_solicitada', 'cotizacion_enviada', 'en_pausa') then 'en_negociacion' else stage end,
    forecast = 'compromiso_pago',
    next_follow_up = coalesce(next_follow_up, current_date + 1)
  where id = new.deal_id and stage not in ('ganada', 'perdida');
  perform set_config('maya.crm_auto', 'off', true);
  return null;
end $$;

drop trigger if exists sales_orders_created_deal on public.sales_orders;
create trigger sales_orders_created_deal
  after insert on public.sales_orders
  for each row execute function private.erp_order_created_deal();

-- B. Pedido cancelado = oportunidad en riesgo
create or replace function private.erp_order_cancelled_deal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deal public.deals;
  v_account text;
  v_owner_name text;
  v_reason text := nullif(trim(new.cancel_reason), '');
begin
  if new.deal_id is null then return null; end if;
  select * into v_deal from public.deals where id = new.deal_id;
  if not found then return null; end if;

  perform set_config('maya.crm_auto', 'on', true);
  update public.deals set
    stage = case when stage not in ('ganada', 'perdida') then 'en_negociacion' else stage end,
    next_follow_up = case when stage not in ('ganada', 'perdida') then current_date + 1 else next_follow_up end,
    forecast = case when forecast = 'compromiso_pago' then 'probable' else forecast end,
    so_sps = case when so_sps = new.folio then null else so_sps end
  where id = new.deal_id;
  perform set_config('maya.crm_auto', 'off', true);

  perform private.crm_log(null, new.deal_id,
    left('Pedido ' || new.folio || ' cancelado' || coalesce(': ' || v_reason, ''), 1000));

  -- Tarea para el vendedor (si el deal sigue abierto)
  if v_deal.stage not in ('ganada', 'perdida') then
    insert into public.crm_tasks (deal_id, owner_id, kind, title, due_date, notes)
    values (new.deal_id, v_deal.owner_id, 'tarea',
            left('Pedido ' || new.folio || ' cancelado: decidir si se renegocia o se marca Perdido', 200),
            current_date + 1, v_reason);
  end if;

  -- Aviso a Gerencia de ventas y al vendedor
  select coalesce(nullif(trade_name, ''), legal_name) into v_account from public.accounts where id = new.account_id;
  select coalesce(nullif(full_name, ''), email) into v_owner_name from public.profiles where id = v_deal.owner_id;
  insert into public.notifications (user_id, kind, title, body, link, actor_id, entity, entity_id)
  select distinct u, 'crm_alerta', 'Pedido ' || new.folio || ' cancelado',
         left(concat_ws(' · ', v_account, v_deal.name, v_owner_name, v_reason), 500),
         '/crm/deals?deal=' || new.deal_id, auth.uid(), 'deal', new.deal_id
    from (
      select v_deal.owner_id as u
      union
      select ur.user_id from public.user_roles ur
        join public.roles ro on ro.id = ur.role_id
        join public.profiles p on p.id = ur.user_id
       where ro.code = 'gerencia_ventas' and p.is_active
    ) t
   where u is not null;
  return null;
end $$;

drop trigger if exists sales_orders_cancelled_deal on public.sales_orders;
create trigger sales_orders_cancelled_deal
  after update of status on public.sales_orders
  for each row
  when (new.status = 'cancelado' and old.status is distinct from 'cancelado')
  execute function private.erp_order_cancelled_deal();

-- C. Anticipos: confirman con el mínimo del pedido (antes, siempre el general)
create or replace function public.erp_order_add_payment(p_order uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_id uuid;
  v_amount numeric := nullif(p ->> 'amount', '')::numeric;
  v_date date := coalesce(nullif(p ->> 'received_on', '')::date, current_date);
  v_key uuid := nullif(p ->> 'request_key', '')::uuid;
  v_min numeric;
  v_paid numeric;
  v_total numeric;
begin
  if not (select private.has_permission('finance.receivables.manage')) then
    raise exception 'Los anticipos los registra Cobranza (permiso «finance.receivables.manage»).' using errcode = '42501';
  end if;
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  -- Mismo envío repetido (doble clic, reintento de red): se regresa el anticipo que ya se registró.
  if v_key is not null then
    select id into v_id from public.sales_order_payments where order_id = p_order and request_key = v_key;
    if v_id is not null then return v_id; end if;
  end if;
  if v_o.status in ('cerrado', 'cancelado') then raise exception 'El pedido está %.', v_o.status using errcode = '23514'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Captura el importe del anticipo.' using errcode = '23514'; end if;
  if v_date > current_date then raise exception 'La fecha del anticipo no puede ser futura.' using errcode = '23514'; end if;
  if coalesce(p ->> 'method', '') not in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro') then
    raise exception 'Elige la forma de pago.' using errcode = '23514';
  end if;
  -- No se registra más de lo que se debe (ADR-060): un error de captura no puede inflar lo cobrado.
  if round(v_amount, 2) > round(v_o.total - coalesce(v_o.paid_total, 0), 2) then
    raise exception 'El anticipo (%) es mayor que el saldo pendiente del pedido (%). Revisa el importe.',
      to_char(round(v_amount, 2), 'FM999,999,999,990.00'), to_char(round(v_o.total - coalesce(v_o.paid_total, 0), 2), 'FM999,999,999,990.00')
      using errcode = '23514';
  end if;
  insert into public.sales_order_payments (order_id, folio, received_on, amount, currency_code, exchange_rate, method, reference, deposit_to, notes, request_key)
  values (p_order, private.next_folio('anticipo'), v_date, round(v_amount, 2), v_o.currency_code,
          nullif(p ->> 'exchange_rate', '')::numeric, p ->> 'method',
          left(nullif(trim(p ->> 'reference'), ''), 120), left(nullif(trim(p ->> 'deposit_to'), ''), 120), left(nullif(trim(p ->> 'notes'), ''), 1000), v_key)
  returning id into v_id;
  perform private.erp_order_recalc(p_order);

  v_min := private.erp_order_min_deposit(p_order);  -- % del deal o el general (ADR-060)
  select paid_total, total into v_paid, v_total from public.sales_orders where id = p_order;
  if v_o.status = 'por_confirmar' and v_paid >= round(v_total * coalesce(v_min, 50) / 100, 2) then
    update public.sales_orders set status = 'confirmado', confirmed_at = now() where id = p_order;
    v_o.status := 'confirmado';
  end if;

  if v_o.deal_id is not null then
    perform set_config('maya.crm_auto', 'on', true);
    update public.deals set
      stage = case when v_o.status = 'confirmado' and stage <> 'ganada' then 'ganada' else stage end,
      amount_paid = v_paid,
      so_sps = coalesce(nullif(so_sps, ''), v_o.folio)
    where id = v_o.deal_id;
    perform set_config('maya.crm_auto', 'off', true);
  end if;
  return v_id;
end $$;

create or replace function public.erp_order_void_payment(p_payment uuid, p_reason text, p_date date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p public.sales_order_payments;
  v_o public.sales_orders;
  v_min numeric;
begin
  if not (select private.has_permission('finance.receivables.manage')) then
    raise exception 'Los anticipos los anula Cobranza.' using errcode = '42501';
  end if;
  select * into v_p from public.sales_order_payments where id = p_payment for update;
  if not found then raise exception 'El anticipo no existe.' using errcode = '23503'; end if;
  select * into v_o from public.sales_orders where id = v_p.order_id for update;
  if v_p.status = 'anulado' then raise exception 'El anticipo ya estaba anulado.' using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se anula.' using errcode = '23514'; end if;
  if coalesce(p_date, current_date) < v_p.received_on then
    raise exception 'La fecha de anulación no puede ser anterior al anticipo.' using errcode = '23514';
  end if;
  update public.sales_order_payments set status = 'anulado', voided_on = coalesce(p_date, current_date), voided_at = now(),
         voided_by = auth.uid(), void_reason = left(trim(p_reason), 500)
   where id = p_payment;
  perform private.erp_order_recalc(v_p.order_id);
  select * into v_o from public.sales_orders where id = v_p.order_id;

  -- Decisión de Adrian (ADR-051): sin el mínimo de anticipo el pedido vuelve a «por confirmar» y el deal sale de Ganada.
  -- Si ya salió material (remisión entregada) se queda confirmado: lo entregado no se «des-confirma».
  v_min := private.erp_order_min_deposit(v_o.id);  -- % del deal o el general (ADR-060)
  if v_o.status = 'confirmado' and v_o.paid_total < round(v_o.total * coalesce(v_min, 50) / 100, 2)
     and not exists (select 1 from public.sales_deliveries d where d.order_id = v_o.id and d.status = 'entregada') then
    update public.sales_orders set status = 'por_confirmar', confirmed_at = null, updated_at = now() where id = v_o.id;
    v_o.status := 'por_confirmar';
  end if;

  if v_o.deal_id is not null then
    perform set_config('maya.crm_auto', 'on', true);
    update public.deals set
      amount_paid = v_o.paid_total,
      stage = case when v_o.status = 'por_confirmar' and stage = 'ganada' then 'en_negociacion' else stage end,
      next_follow_up = case when v_o.status = 'por_confirmar' and stage = 'ganada' then coalesce(next_follow_up, current_date + 1) else next_follow_up end
    where id = v_o.deal_id;
    perform set_config('maya.crm_auto', 'off', true);
  end if;
end $$;
