-- =============================================================================
-- Paso 5 (ADR-062): bitácora unificada. Cada movimiento de un documento del ERP deja una
-- línea «documento» en el historial del deal, en el mismo momento y con enlace:
--   · Cotización: enviada, descuento en revisión / aprobado / rechazado, aceptada (→ pedido),
--     rechazada por el cliente, cancelada.
--   · Pedido: confirmado, regresó a por confirmar, cerrado, cancelado (con motivo).
--   · Anticipo: registrado (monto y % del pedido), anulado (con motivo).
--   · Entrega: hoja de surtido creada, surtida, remisión entregada (quién recibió), cancelada.
--   · Devolución registrada.
--   · Valor del deal: cuando cambia el monto o el origen (no por el tipo de cambio diario).
-- Sin movimientos hacia atrás (decisión de Adrian). Requiere 20261203140000_crm_paso5_bitacora_documentos.sql.
-- =============================================================================

-- Importe para el historial: «$30,000.00» o «USD 1,000.00».
create or replace function private.erp_money(p_amount numeric, p_currency text)
returns text language sql immutable set search_path = '' as $$
  select case when p_amount is null then null
    else case when p_currency = 'USD' then 'USD ' else '$' end
         || to_char(p_amount, 'FM999,999,999,990.00')
         || case when p_currency not in ('USD', 'MXN') then ' ' || p_currency else '' end
  end
$$;

-- Porcentaje sin ceros de sobra: 12.50 → «12.5», 10.00 → «10».
create or replace function private.erp_pct_text(p numeric)
returns text language sql immutable set search_path = '' as $$
  select rtrim(rtrim(round(coalesce(p, 0), 2)::text, '0'), '.')
$$;

-- ---------------------------------------------------------------------------
-- Cotizaciones
-- ---------------------------------------------------------------------------
create or replace function private.erp_quote_log_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_txt text;
  v_pct numeric;
  v_o public.sales_orders;
  v_ref_type text := 'cotizacion';
  v_ref uuid := new.id;
begin
  if new.deal_id is null or new.status is not distinct from old.status then return null; end if;
  if new.status = 'enviada' then
    v_txt := 'Cotización ' || new.folio || ' enviada · '
             || private.erp_money(new.subtotal - new.discount_total, new.currency_code) || ' sin IVA';
  elsif new.status = 'por_aprobar' then
    select max(discount_pct) into v_pct from public.quote_lines where quote_id = new.id;
    v_txt := 'Cotización ' || new.folio || ': descuento de ' || private.erp_pct_text(v_pct) || '% en revisión de gerencia';
  elsif new.status = 'aprobada' and old.status = 'por_aprobar' then
    v_txt := 'Cotización ' || new.folio || ': descuento aprobado';
  elsif new.status = 'borrador' and old.status = 'por_aprobar' then
    v_txt := 'Cotización ' || new.folio || ': descuento rechazado' || coalesce(': ' || nullif(trim(new.approval_notes), ''), '');
  elsif new.status = 'aceptada' then
    select * into v_o from public.sales_orders where quote_id = new.id order by created_at desc limit 1;
    v_txt := 'Cotización ' || new.folio || ' aceptada';
    if v_o.id is not null then
      v_txt := v_txt || ' → Pedido ' || v_o.folio || ' por confirmar · '
               || private.erp_money(v_o.subtotal - v_o.discount_total, v_o.currency_code) || ' sin IVA';
      v_ref_type := 'pedido'; v_ref := v_o.id;
    end if;
  elsif new.status = 'rechazada' then
    v_txt := 'Cotización ' || new.folio || ' rechazada por el cliente';
  elsif new.status = 'cancelada' then
    v_txt := 'Cotización ' || new.folio || ' cancelada';
  else
    return null;   -- borrador, lista para enviar sin descuento, reemplazada: sin línea
  end if;
  perform private.crm_log_doc(new.deal_id, v_txt, v_ref_type, v_ref);
  return null;
end $$;

drop trigger if exists quotes_log_deal on public.quotes;
create trigger quotes_log_deal
  after update of status on public.quotes
  for each row execute function private.erp_quote_log_deal();

-- ---------------------------------------------------------------------------
-- Pedidos
-- ---------------------------------------------------------------------------
create or replace function private.erp_order_log_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_txt text;
begin
  if new.deal_id is null or new.status is not distinct from old.status then return null; end if;
  v_txt := case
    when new.status = 'confirmado' then 'Pedido ' || new.folio || ' confirmado: se cubrió el anticipo mínimo'
    when new.status = 'por_confirmar' then 'Pedido ' || new.folio || ' regresó a por confirmar: el anticipo quedó abajo del mínimo'
    when new.status = 'cerrado' then 'Pedido ' || new.folio || ' cerrado'
    when new.status = 'cancelado' then 'Pedido ' || new.folio || ' cancelado' || coalesce(': ' || nullif(trim(new.cancel_reason), ''), '')
  end;
  perform private.crm_log_doc(new.deal_id, v_txt, 'pedido', new.id);
  return null;
end $$;

drop trigger if exists sales_orders_log_deal on public.sales_orders;
create trigger sales_orders_log_deal
  after update of status on public.sales_orders
  for each row execute function private.erp_order_log_deal();

-- Cancelar pedido: igual que en el Paso 3, sin su nota «sistema» (ahora la escribe sales_orders_log_deal).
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

  -- La línea del historial la escribe sales_orders_log_deal (Paso 5).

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
  for each row when (new.status = 'cancelado' and old.status is distinct from 'cancelado')
  execute function private.erp_order_cancelled_deal();

-- ---------------------------------------------------------------------------
-- Anticipos
-- ---------------------------------------------------------------------------
create or replace function private.erp_payment_log_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_o public.sales_orders; v_txt text;
begin
  select * into v_o from public.sales_orders where id = new.order_id;
  if v_o.deal_id is null then return null; end if;
  if tg_op = 'INSERT' and new.status = 'registrado' then
    v_txt := 'Anticipo ' || new.folio || ' · ' || private.erp_money(new.amount, new.currency_code)
             || case when new.currency_code = v_o.currency_code and v_o.total > 0
                     then ' (' || private.erp_pct_text(new.amount / v_o.total * 100) || '% del pedido ' || v_o.folio || ')'
                     else ' (pedido ' || v_o.folio || ')' end;
  elsif tg_op = 'UPDATE' and new.status = 'anulado' and old.status is distinct from 'anulado' then
    v_txt := 'Anticipo ' || new.folio || ' anulado' || coalesce(': ' || nullif(trim(new.void_reason), ''), '');
  else
    return null;
  end if;
  perform private.crm_log_doc(v_o.deal_id, v_txt, 'pedido', v_o.id);
  return null;
end $$;

drop trigger if exists sales_order_payments_log_deal on public.sales_order_payments;
create trigger sales_order_payments_log_deal
  after insert or update of status on public.sales_order_payments
  for each row execute function private.erp_payment_log_deal();

-- ---------------------------------------------------------------------------
-- Entregas (hoja de surtido → remisión)
-- ---------------------------------------------------------------------------
create or replace function private.erp_delivery_log_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_o public.sales_orders; v_txt text;
begin
  select * into v_o from public.sales_orders where id = new.order_id;
  if v_o.deal_id is null then return null; end if;
  if tg_op = 'INSERT' then
    v_txt := 'Hoja de surtido ' || new.folio || ' creada (pedido ' || v_o.folio || ')';
  elsif new.status is distinct from old.status then
    v_txt := case new.status
      when 'surtida' then 'Hoja de surtido ' || new.folio || ' surtida: lista para salir'
      when 'entregada' then 'Remisión ' || new.folio || ' entregada' || coalesce(' · recibió ' || nullif(trim(new.received_by_name), ''), '')
      when 'cancelada' then 'Hoja de surtido ' || new.folio || ' cancelada' || coalesce(': ' || nullif(trim(new.cancel_reason), ''), '')
      when 'por_surtir' then 'Hoja de surtido ' || new.folio || ' regresó a por surtir'
    end;
  else
    return null;
  end if;
  perform private.crm_log_doc(v_o.deal_id, v_txt, 'remision', new.id);
  return null;
end $$;

drop trigger if exists sales_deliveries_log_deal on public.sales_deliveries;
create trigger sales_deliveries_log_deal
  after insert or update of status on public.sales_deliveries
  for each row execute function private.erp_delivery_log_deal();

-- ---------------------------------------------------------------------------
-- Devoluciones
-- ---------------------------------------------------------------------------
create or replace function private.erp_return_log_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_o public.sales_orders;
begin
  select * into v_o from public.sales_orders where id = new.order_id;
  if v_o.deal_id is null then return null; end if;
  perform private.crm_log_doc(v_o.deal_id,
    'Devolución ' || new.folio || ' registrada (pedido ' || v_o.folio || ')' || coalesce(': ' || nullif(trim(new.reason), ''), ''),
    case when new.delivery_id is not null then 'remision' else 'pedido' end, coalesce(new.delivery_id, v_o.id));
  return null;
end $$;

drop trigger if exists sales_returns_log_deal on public.sales_returns;
create trigger sales_returns_log_deal
  after insert on public.sales_returns
  for each row execute function private.erp_return_log_deal();

-- ---------------------------------------------------------------------------
-- Valor del deal (Paso 4): igual, más su línea en el historial y sin tomar un pedido
-- recién creado que aún no tiene importes.
-- ---------------------------------------------------------------------------
create or replace function private.erp_deal_value_sync(p_deal uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_d public.deals;
  v_o public.sales_orders;
  v_q public.quotes;
  v_today date := (now() at time zone 'America/Mexico_City')::date;
  v_src text := 'manual';
  v_ref text; v_qid uuid; v_oid uuid; v_cur char(3); v_amt numeric; v_on date := v_today;
  v_rate numeric; v_rate_date date; v_mxn numeric; v_usd numeric;
  v_prev text := current_setting('maya.crm_auto', true);
  v_log boolean; v_txt text;
begin
  if p_deal is null then return; end if;
  select * into v_d from public.deals where id = p_deal for update;
  if not found then return; end if;

  select * into v_o from public.sales_orders
  where deal_id = p_deal and status in ('por_confirmar', 'confirmado', 'cerrado')
    and (status <> 'por_confirmar' or subtotal - discount_total > 0)   -- recién creado, aún sin importes
  order by created_at desc limit 1;
  if found then
    v_src := 'pedido'; v_oid := v_o.id; v_ref := 'Pedido ' || v_o.folio;
    v_cur := v_o.currency_code; v_amt := v_o.subtotal - v_o.discount_total;
    if v_o.status in ('confirmado', 'cerrado') and v_o.confirmed_at is not null then
      v_on := (v_o.confirmed_at at time zone 'America/Mexico_City')::date;
    end if;
  else
    select * into v_q from public.quotes
    where deal_id = p_deal and status in ('enviada', 'aceptada')
    order by sent_at desc nulls last, version desc limit 1;
    if found then
      v_src := 'cotizacion'; v_qid := v_q.id; v_ref := 'Cotización ' || v_q.folio;
      v_cur := v_q.currency_code; v_amt := v_q.subtotal - v_q.discount_total;
    end if;
  end if;

  if v_src = 'manual' then
    if v_d.value_source = 'manual' then return; end if;   -- ya es estimación: no se toca
    v_mxn := v_d.value_estimate_mxn; v_usd := v_d.value_estimate_usd; v_cur := null;
  elsif v_cur = 'USD' then
    select f.rate, f.rate_date into v_rate, v_rate_date from private.fx_usd_mxn(v_on) f;
    v_usd := v_amt;
    v_mxn := case when v_rate is not null then round(v_amt * v_rate, 2) end;
  elsif v_cur = 'MXN' then
    v_mxn := v_amt;
  else
    v_mxn := null;   -- MAYA vende en MXN o USD; otra moneda queda sin valor en pesos
  end if;

  -- Línea en el historial solo si cambia el monto del documento o el origen (no por el tipo de cambio diario).
  v_log := (v_d.value_source = 'manual') is distinct from (v_src = 'manual')
        or v_d.value_currency is distinct from v_cur
        or (case when v_d.value_currency = 'USD' then v_d.value_usd else v_d.value_mxn end)
           is distinct from (case when v_cur = 'USD' then v_usd else v_mxn end);

  perform set_config('maya.crm_auto', 'on', true);
  update public.deals set
    value_estimate_mxn = case when value_source = 'manual' and v_src <> 'manual' then value_mxn else value_estimate_mxn end,
    value_estimate_usd = case when value_source = 'manual' and v_src <> 'manual' then value_usd else value_estimate_usd end,
    value_source = v_src, value_ref = v_ref, value_quote_id = v_qid, value_order_id = v_oid,
    value_currency = v_cur, value_fx_rate = v_rate, value_fx_date = v_rate_date,
    value_mxn = v_mxn, value_usd = v_usd, sps_mxn = v_mxn
  where id = p_deal
    and (value_source, value_ref, value_quote_id, value_order_id, value_currency, value_fx_rate, value_fx_date, value_mxn, value_usd, sps_mxn)
        is distinct from (v_src, v_ref, v_qid, v_oid, v_cur, v_rate, v_rate_date, v_mxn, v_usd, v_mxn);
  if found and v_log then
    v_txt := case
      when v_src = 'manual' then 'Valor: regresó a la estimación de la vendedora · ' || coalesce(private.erp_money(v_mxn, 'MXN'), '—')
      when v_cur = 'USD' then 'Valor: ' || private.erp_money(v_usd, 'USD')
           || coalesce(' ≈ ' || private.erp_money(v_mxn, 'MXN'), '') || ' sin IVA (de ' || v_ref || ')'
      else 'Valor: ' || coalesce(private.erp_money(v_mxn, v_cur), '—') || ' sin IVA (de ' || v_ref || ')'
    end;
    perform private.crm_log_doc(p_deal, v_txt,
      case when v_oid is not null then 'pedido' when v_qid is not null then 'cotizacion' end, coalesce(v_oid, v_qid));
  end if;
  perform set_config('maya.crm_auto', coalesce(v_prev, ''), true);
end $$;

