-- Límite de crédito y candado (ADR-132): los datos de crédito de la ficha del cliente empiezan a actuar en la
-- salida de material. Como «Credit Limit / Hold Days / Past Due Lock» de SPS.
--
-- * Usado = saldo de sus facturas vigentes (incluida la de la entrega), en la moneda del crédito al tipo de cambio
--   del día. Los pedidos confirmados sin facturar se muestran solo como dato (decisión de Adrian, 18 dic 2026).
-- * Candado de vencidos: alguna factura con saldo pasa de su vencimiento (fecha del CFDI + días de crédito) más los
--   días de gracia. No aplica si el cliente está «exento del candado».
-- * Estado: retenido (Finanzas lo marcó) > vencido > excedido (usado > límite) > ok (con crédito) > contado.
-- * Salida de material sin autorización:
--     - vencido: no sale aunque esta factura esté pagada;
--     - con saldo en esta factura: sale «a crédito» solo si tiene crédito, no está retenido y no pasa su límite;
--       de contado, como hasta hoy, se cobra antes.
-- * Autorizan Gerencia o Cobranza (con motivo); si el crédito está retenido y la factura tiene saldo, solo Finanzas.
-- * En cotización y pedido solo se avisa: se sigue vendiendo y cobrando anticipos.

-- ---------------------------------------------------------------------------
-- 1) Estado de crédito del cliente
-- ---------------------------------------------------------------------------
create or replace function private.erp_customer_credit(p_account uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  a public.accounts;
  v_days integer;
  v_cur text;
  v_fxc numeric;
  v_used numeric := 0;
  v_over numeric := 0;
  v_late integer;
  v_orders numeric := 0;
  v_has boolean;
  v_status text;
begin
  select * into a from public.accounts where id = p_account;
  if not found then return null; end if;
  select coalesce(nullif(a.credit_days, 0), pt.days, 0) into v_days from (select 1) x left join public.payment_terms pt on pt.code = a.payment_terms_code;
  v_cur := coalesce(nullif(a.credit_currency::text, ''), 'MXN');
  v_fxc := coalesce(private.acc_fx(v_cur, current_date), 1);

  with inv as (
    select i.currency_code as cur, i.cfdi_date + coalesce(v_days, 0) as due,
           round(i.total - i.advance_applied - private.erp_invoice_paid(i.id), 2) as bal
      from public.sales_invoices i join public.sales_orders o on o.id = i.order_id
     where o.account_id = p_account and i.status = 'vigente'
  ), conv as (
    select bal * coalesce(private.acc_fx(cur, current_date), 1) / v_fxc as amt, current_date - due as late
      from inv where bal > 0
  )
  select coalesce(sum(amt), 0),
         coalesce(sum(amt) filter (where late > coalesce(a.hold_days, 0)), 0),
         max(late) filter (where late > 0)
    into v_used, v_over, v_late
    from conv;

  select coalesce(sum(greatest(o.total - coalesce((select sum(i.total) from public.sales_invoices i where i.order_id = o.id and i.status = 'vigente'), 0), 0)
                      * coalesce(private.acc_fx(o.currency_code, current_date), 1) / v_fxc), 0)
    into v_orders
    from public.sales_orders o where o.account_id = p_account and o.status = 'confirmado';

  v_has := coalesce(a.credit_limit, 0) > 0 and coalesce(v_days, 0) > 0;
  v_status := case
    when coalesce(a.credit_blocked, false) then 'retenido'
    when v_over > 0.005 and not coalesce(a.credit_lock_exempt, false) then 'vencido'
    when v_has and v_used > a.credit_limit + 0.005 then 'excedido'
    when v_has then 'ok'
    else 'contado' end;

  return jsonb_build_object(
    'account_id', a.id, 'status', v_status, 'has_credit', v_has,
    'limit', coalesce(a.credit_limit, 0), 'currency', v_cur, 'days', coalesce(v_days, 0), 'hold_days', coalesce(a.hold_days, 0),
    'blocked', coalesce(a.credit_blocked, false), 'exempt', coalesce(a.credit_lock_exempt, false), 'lock_note', nullif(a.sales_lock_note, ''),
    'used', round(v_used, 2), 'overdue', round(v_over, 2), 'max_late', v_late, 'open_orders', round(v_orders, 2),
    'available', case when v_has then round(a.credit_limit - v_used, 2) end);
end $$;
revoke all on function private.erp_customer_credit(uuid) from public, anon, authenticated;

-- Para avisos en cotización, pedido, hoja de surtido y ficha del cliente.
create or replace function public.erp_customer_credit_status(p_account uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not ((select private.ar_can_read()) or (select private.has_permission('erp.orders.read')) or (select private.has_permission('erp.orders.manage'))
          or (select private.has_permission('erp.deliveries.manage')) or (select private.has_permission('crm.deals.read'))
          or (select private.has_permission('crm.deals.read_own'))) then
    raise exception 'Sin acceso al crédito del cliente.' using errcode = '42501';
  end if;
  return private.erp_customer_credit(p_account);
end $$;
revoke all on function public.erp_customer_credit_status(uuid) from public, anon;
grant execute on function public.erp_customer_credit_status(uuid) to authenticated;

-- Para la pestaña «Con candado» de la cartera: clientes con crédito, retenidos o con facturas con saldo.
create or replace function public.erp_credit_status_all()
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.ar_can_read()) then
    raise exception 'La cartera la ven Finanzas y Dirección.' using errcode = '42501';
  end if;
  return query
  select private.erp_customer_credit(a.id)
    from public.accounts a
   where a.is_customer and (coalesce(a.credit_limit, 0) > 0 or coalesce(a.credit_blocked, false)
         or exists (select 1 from public.sales_invoices i join public.sales_orders o on o.id = i.order_id
                     where o.account_id = a.id and i.status = 'vigente' and round(i.total - i.advance_applied - private.erp_invoice_paid(i.id), 2) > 0));
end $$;
revoke all on function public.erp_credit_status_all() from public, anon;
grant execute on function public.erp_credit_status_all() to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Salida de material con el candado (mismo cuerpo que en facturar_entregas + el bloque «Crédito»)
-- ---------------------------------------------------------------------------
create or replace function public.erp_delivery_confirm(p_delivery uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_d public.sales_deliveries;
  v_o public.sales_orders;
  v_l record;
  v_unit public.stock_units;
  v_qty numeric;
  v_bal numeric;
  v_c jsonb;
  v_cur text;
  v_date date := coalesce(nullif(p ->> 'delivered_on', '')::date, current_date);
begin
  if not (select private.has_permission('erp.deliveries.manage')) then
    raise exception 'La salida la confirma Almacén.' using errcode = '42501';
  end if;
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if v_d.status not in ('por_surtir', 'surtida') then raise exception 'La hoja está %.', v_d.status using errcode = '23514'; end if;
  select * into v_o from public.sales_orders where id = v_d.order_id for update;
  if v_o.status not in ('por_confirmar', 'confirmado') then raise exception 'El pedido está %.', v_o.status using errcode = '23514'; end if;
  -- Plan de Marco: se factura antes de cargar y el saldo de la entrega se cobra antes de que salga.
  v_bal := private.erp_delivery_invoice_balance(p_delivery);
  if v_bal is null then
    raise exception 'Falta registrar la factura de esta entrega: se factura antes de cargar.' using errcode = '23514';
  end if;

  -- Crédito y candado (ADR-132). Una salida autorizada ya no se revisa.
  if v_d.authorized_at is null then
    v_c := private.erp_customer_credit(v_o.account_id);
    v_cur := v_c ->> 'currency';
    if v_c ->> 'status' = 'vencido' then
      raise exception 'El cliente tiene saldo vencido (% % con % días de atraso): se cobra lo vencido o Gerencia o Cobranza autorizan la salida.',
        to_char((v_c ->> 'overdue')::numeric, 'FM999,999,999,990.00'), v_cur, v_c ->> 'max_late' using errcode = '23514';
    end if;
    if v_bal > 0.005 then
      if v_c ->> 'status' = 'retenido' then
        raise exception 'El crédito del cliente está retenido: la factura se cobra antes de cargar o Finanzas autoriza la salida.' using errcode = '23514';
      elsif not (v_c ->> 'has_credit')::boolean then
        raise exception 'La factura tiene saldo por cobrar (%): se cobra antes de cargar o Gerencia o Cobranza autorizan la salida.', to_char(round(v_bal, 2), 'FM999,999,999,990.00') using errcode = '23514';
      elsif v_c ->> 'status' = 'excedido' then
        raise exception 'La factura pasa el crédito del cliente por % %: se cobra una parte o Gerencia o Cobranza autorizan la salida.',
          to_char(-(v_c ->> 'available')::numeric, 'FM999,999,999,990.00'), v_cur using errcode = '23514';
      end if;
    end if;
  end if;

  if v_date > current_date then raise exception 'La fecha de salida no puede ser futura.' using errcode = '23514'; end if;
  if nullif(trim(p ->> 'received_by_name'), '') is null then
    raise exception 'Escribe quién recibe el material.' using errcode = '23514';
  end if;

  for v_l in select * from public.sales_delivery_lines where delivery_id = p_delivery and stock_unit_id is not null loop
    select * into v_unit from public.stock_units where id = v_l.stock_unit_id for update;
    if v_unit.status <> 'asignada' then raise exception 'La placa % ya no está asignada al pedido.', v_unit.serial using errcode = '23514'; end if;
    select coalesce(sum(qty), 0) into v_qty from public.inventory_movements where stock_unit_id = v_unit.id;
    if v_qty > 0 then
      insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
      values ('salida', v_unit.id, v_unit.product_id, v_unit.warehouse_id, v_unit.location_id, -v_qty, v_l.unit_code,
              left(v_d.folio || ' · pedido ' || v_o.folio, 120), left(nullif(trim(p ->> 'received_by_name'), ''), 1000));
    end if;
    update public.sales_delivery_lines set qty = greatest(v_qty, 0.0001) where id = v_l.id;
    update public.stock_units set status = 'entregada' where id = v_unit.id;
    update public.sales_order_allocations set status = 'entregada' where id = v_l.allocation_id;
  end loop;

  update public.sales_deliveries set status = 'entregada', delivered_on = v_date, delivered_at = now(), delivered_by = auth.uid(),
         received_by_name = left(trim(p ->> 'received_by_name'), 200), vehicle = left(nullif(trim(p ->> 'vehicle'), ''), 120),
         driver = left(nullif(trim(p ->> 'driver'), ''), 120), delivery_notes = left(nullif(trim(p ->> 'delivery_notes'), ''), 1000),
         prepared_at = coalesce(prepared_at, now()), prepared_by = coalesce(prepared_by, auth.uid()), updated_at = now()
   where id = p_delivery;
  update public.sales_orders set updated_at = now() where id = v_o.id;
end $$;

create or replace function public.erp_delivery_authorize(p_delivery uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.sales_deliveries; v_balance numeric; v_c jsonb; v_account uuid;
begin
  if not ((select private.has_permission('erp.discounts.approve')) or (select private.has_permission('finance.receivables.manage'))
          or (select private.has_permission('finance.credit.manage'))) then
    raise exception 'La salida con saldo la autoriza Gerencia o Cobranza.' using errcode = '42501';
  end if;
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if v_d.status not in ('por_surtir', 'surtida') then raise exception 'La hoja está %.', v_d.status using errcode = '23514'; end if;
  if nullif(trim(p_note), '') is null then raise exception 'Escribe por qué se autoriza la salida.' using errcode = '23514'; end if;
  v_balance := coalesce(private.erp_delivery_invoice_balance(p_delivery), (select total - paid_total from public.sales_orders where id = v_d.order_id));
  -- Crédito retenido por Finanzas: solo Finanzas autoriza que salga con saldo (ADR-132).
  select account_id into v_account from public.sales_orders where id = v_d.order_id;
  v_c := private.erp_customer_credit(v_account);
  if v_c ->> 'status' = 'retenido' and v_balance > 0.005 and not (select private.has_permission('finance.credit.manage')) then
    raise exception 'El crédito del cliente está retenido: esta salida la autoriza Finanzas.' using errcode = '42501';
  end if;
  update public.sales_deliveries set authorized_by = auth.uid(), authorized_at = now(), balance_at_release = v_balance,
         authorization_note = left(trim(p_note), 500), updated_at = now()
   where id = p_delivery;
  update public.sales_orders set updated_at = now() where id = v_d.order_id;
end $$;

-- Avance del ERP: Cartera · Límite y bloqueo en construcción (Adrian decide «Listo»).
update public.erp_module_items set done = true where module_code = 'cartera' and label = 'Límite y bloqueo';
