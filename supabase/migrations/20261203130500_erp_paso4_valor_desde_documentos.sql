-- =============================================================================
-- Paso 4 (ADR-061): el ERP llena el valor del deal desde sus documentos.
--   · Pedido activo (por confirmar, confirmado o cerrado) → su subtotal menos descuento.
--   · Si no hay pedido: la cotización enviada más reciente (enviada o aceptada). Los borradores,
--     reemplazadas, rechazadas y canceladas no cuentan.
--   · Si no queda ninguno: vuelve la estimación de la vendedora.
-- El valor en pesos se escribe en value_mxn y en «SPS (MXN S/IVA)» (sps_mxn), la columna del tablero.
-- En USD: value_usd = monto y value_mxn = monto × tipo de cambio DOF del día. Con el pedido
-- confirmado (deal Ganada) se usa el DOF del día de la confirmación y ya no se mueve.
-- Requiere 20261203130000_crm_paso4_valor_deal.sql.
-- =============================================================================

-- Tipo de cambio USD→MXN vigente en una fecha: el más reciente hasta esa fecha; si hay varios
-- el mismo día, gana el DOF.
create or replace function private.fx_usd_mxn(p_on date, out rate numeric, out rate_date date)
language sql stable security definer set search_path = '' as $$
  select r.rate, r.rate_date
  from public.exchange_rates r
  where r.currency_code = 'USD' and r.base_currency_code = 'MXN' and r.rate_date <= p_on
  order by r.rate_date desc,
           case r.source when 'dof' then 0 when 'banxico' then 1 when 'manual' then 2 else 3 end
  limit 1
$$;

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
begin
  if p_deal is null then return; end if;
  select * into v_d from public.deals where id = p_deal for update;
  if not found then return; end if;

  select * into v_o from public.sales_orders
  where deal_id = p_deal and status in ('por_confirmar', 'confirmado', 'cerrado')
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
  perform set_config('maya.crm_auto', coalesce(v_prev, ''), true);
end $$;

-- Cotizaciones: al enviar, aceptar, reemplazar, rechazar, cancelar, borrar o cambiar montos.
create or replace function private.erp_quote_value_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform private.erp_deal_value_sync(old.deal_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and new.deal_id is distinct from (case when tg_op = 'UPDATE' then old.deal_id end) then
    perform private.erp_deal_value_sync(new.deal_id);
  end if;
  return null;
end $$;

drop trigger if exists quotes_value_deal on public.quotes;
create trigger quotes_value_deal
  after insert or delete or update of status, subtotal, discount_total, currency_code, deal_id, sent_at on public.quotes
  for each row execute function private.erp_quote_value_deal();

-- Pedidos: al crearse, editarse, confirmarse, cancelarse o cerrarse.
create or replace function private.erp_order_value_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform private.erp_deal_value_sync(old.deal_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and new.deal_id is distinct from (case when tg_op = 'UPDATE' then old.deal_id end) then
    perform private.erp_deal_value_sync(new.deal_id);
  end if;
  return null;
end $$;

drop trigger if exists sales_orders_value_deal on public.sales_orders;
create trigger sales_orders_value_deal
  after insert or delete or update of status, subtotal, discount_total, currency_code, deal_id, confirmed_at on public.sales_orders
  for each row execute function private.erp_order_value_deal();

-- Tipo de cambio nuevo (DOF diario o captura manual) → se actualizan los deals en USD.
-- Los Ganados no cambian: usan el tipo de cambio del día en que se confirmó el pedido.
create or replace function private.erp_fx_value_deals()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if new.currency_code <> 'USD' or new.base_currency_code <> 'MXN' then return null; end if;
  for r in select id from public.deals where value_currency = 'USD' and value_source <> 'manual' and stage <> 'perdida' loop
    perform private.erp_deal_value_sync(r.id);
  end loop;
  return null;
end $$;

drop trigger if exists exchange_rates_value_deals on public.exchange_rates;
create trigger exchange_rates_value_deals
  after insert or update of rate, rate_date on public.exchange_rates
  for each row execute function private.erp_fx_value_deals();

-- Enviar cotización: igual que antes, pero el valor ya lo pone el disparador de arriba.
create or replace function public.erp_quote_mark_sent(p_quote uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_q public.quotes;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23503'; end if;
  if not ((select private.has_permission('erp.orders.manage')) and private.can_update_deal(v_q.deal_id)) then
    raise exception 'No puedes editar esta cotización.' using errcode = '42501';
  end if;
  if v_q.status <> 'aprobada' then
    raise exception 'Primero manda la cotización a revisión (y que se apruebe el descuento si hace falta).' using errcode = '23514';
  end if;
  update public.quotes set status = 'enviada', sent_at = now(), updated_at = now() where id = p_quote;
  update public.deals set
    stage = case when stage = 'cotizacion_solicitada' then 'cotizacion_enviada' else stage end,
    quote_sent_at = coalesce(quote_sent_at, now())
  where id = v_q.deal_id;
end $$;

-- Deals que ya tienen cotización enviada o pedido: se recalculan una vez.
select private.erp_deal_value_sync(d.id)
from public.deals d
where exists (select 1 from public.quotes q where q.deal_id = d.id and q.status in ('enviada', 'aceptada'))
   or exists (select 1 from public.sales_orders o where o.deal_id = d.id and o.status in ('por_confirmar', 'confirmado', 'cerrado'));
