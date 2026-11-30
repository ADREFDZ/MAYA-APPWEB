-- ERP · Ajustes que salieron de la prueba de punta a punta del 28 nov 2026 (cuenta Ventas Demo, Almacén Demo y
-- Finanzas Demo). Se corre a mano después de 20261128120000. Solo reemplaza funciones y una política; no borra datos.
--
-- 1) El anticipo pasa el deal a «Ganado» aunque el deal siga en «Cot. solicitada» (cuando se acepta una cotización
--    sin marcarla antes como enviada). El guardián de etapas solo deja pasar Enviada/Negociación/Pausa → Ganado;
--    aquí es un movimiento del sistema, como las automatizaciones (maya.crm_auto).
-- 2) La dirección de envío que el pedido toma del cliente salía con comas de más («Blvd. Prueba 100, , León»).
-- 3) Almacén no veía el nombre del cliente en la remisión: ahora ve las cuentas que tienen pedidos (solo esas).

create or replace function public.erp_order_add_payment(p_order uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_id uuid;
  v_amount numeric := nullif(p ->> 'amount', '')::numeric;
  v_date date := coalesce(nullif(p ->> 'received_on', '')::date, current_date);
begin
  if not (select private.has_permission('finance.receivables.manage')) then
    raise exception 'Los anticipos los registra Cobranza (permiso «finance.receivables.manage»).' using errcode = '42501';
  end if;
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if v_o.status in ('cerrado', 'cancelado') then raise exception 'El pedido está %.', v_o.status using errcode = '23514'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Captura el importe del anticipo.' using errcode = '23514'; end if;
  if v_date > current_date then raise exception 'La fecha del anticipo no puede ser futura.' using errcode = '23514'; end if;
  if coalesce(p ->> 'method', '') not in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro') then
    raise exception 'Elige la forma de pago.' using errcode = '23514';
  end if;
  insert into public.sales_order_payments (order_id, folio, received_on, amount, currency_code, exchange_rate, method, reference, deposit_to, notes)
  values (p_order, private.next_folio('anticipo'), v_date, round(v_amount, 2), v_o.currency_code,
          nullif(p ->> 'exchange_rate', '')::numeric, p ->> 'method',
          left(nullif(trim(p ->> 'reference'), ''), 120), left(nullif(trim(p ->> 'deposit_to'), ''), 120), left(nullif(trim(p ->> 'notes'), ''), 1000))
  returning id into v_id;
  perform private.erp_order_recalc(p_order);
  if v_o.status = 'por_confirmar' then
    update public.sales_orders set status = 'confirmado', confirmed_at = now() where id = p_order;
  end if;
  if v_o.deal_id is not null then
    perform set_config('maya.crm_auto', 'on', true);
    update public.deals set
      stage = case when stage <> 'ganada' then 'ganada' else stage end,
      amount_paid = (select paid_total from public.sales_orders where id = p_order),
      so_sps = coalesce(nullif(so_sps, ''), v_o.folio)
    where id = v_o.deal_id;
    perform set_config('maya.crm_auto', 'off', true);
  end if;
  return v_id;
end $$;
revoke all on function public.erp_order_add_payment(uuid, jsonb) from public, anon;
grant execute on function public.erp_order_add_payment(uuid, jsonb) to authenticated;

create or replace function private.sales_orders_customer_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_a public.accounts;
begin
  select * into v_a from public.accounts where id = new.account_id;
  if found then
    new.secondary_owner_id := coalesce(new.secondary_owner_id, v_a.secondary_owner_id);
    new.end_use_segment := coalesce(new.end_use_segment, v_a.end_use_segment);
    if new.fulfillment_type = 'entrega' and v_a.default_fulfillment <> 'entrega' then
      new.fulfillment_type := v_a.default_fulfillment;
    end if;
    if new.project_type = 'stock' and v_a.default_project_type = 'origen' then
      new.project_type := 'origen';
    end if;
    if new.ship_to is null then
      select nullif(concat_ws(', ',
               nullif(trim(concat_ws(' ', nullif(trim(street), ''), nullif(trim(ext_number), ''),
                                     case when nullif(trim(int_number), '') is not null then 'Int. ' || trim(int_number) end)), ''),
               nullif(trim(neighborhood), ''), nullif(trim(city), ''), nullif(trim(state), ''), nullif(trim(postal_code), '')), '')
        into new.ship_to
        from public.addresses where account_id = new.account_id and kind = 'entrega' and is_active
       order by is_default desc, created_at limit 1;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.sales_orders_customer_defaults() from public, anon, authenticated;

-- Corrige las direcciones de envío ya copiadas con comas de más (solo el formato, el texto es el mismo).
update public.sales_orders set ship_to = regexp_replace(regexp_replace(ship_to, '(,\s*)+,', ',', 'g'), ',\s*$', '')
 where ship_to ~ ',\s*,';
update public.sales_deliveries set ship_to = regexp_replace(regexp_replace(ship_to, '(,\s*)+,', ',', 'g'), ',\s*$', '')
 where ship_to ~ ',\s*,';

drop policy if exists accounts_select on public.accounts;
create policy accounts_select on public.accounts for select to authenticated using (
  (select private.has_permission('crm.accounts.read_all'))
  or ((owner_id = (select auth.uid()) or secondary_owner_id = (select auth.uid())) and (select private.has_permission('crm.accounts.read_own')))
  or ((select private.has_permission('erp.deliveries.manage')) and exists (select 1 from public.sales_orders o where o.account_id = accounts.id))
);
