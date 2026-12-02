-- =============================================================================
-- Estabilización (ADR-051). Correcciones confirmadas en la revisión técnica del 1 dic 2026:
--  1) Solo placas en condición «buena» se apartan o asignan a un pedido. Una dañada o por revisar
--     solo con autorización de Gerencia (erp.holds.release_any), que queda registrada en la asignación.
--  2) El recálculo del costo aterrizado bloquea la SIPL (dos facturas al mismo tiempo no duplican ajustes).
--  3) Anular el anticipo que confirmó un pedido: si lo pagado queda abajo del mínimo, el pedido vuelve a
--     «por confirmar» y el deal sale de Ganada (a Negociación). Si ya salió material, se queda confirmado.
--  4) Anticipos con llave de operación: un doble clic o reintento no registra dos veces el mismo anticipo.
--  5) CRM: registrar una actividad y su cambio de etapa en una sola operación (crm_add_activity).
-- Idempotente.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) Condición física al apartar y asignar
-- ---------------------------------------------------------------------------
alter table public.sales_order_allocations
  add column if not exists condition_override text check (condition_override in ('danada', 'pendiente_inspeccion'));
comment on column public.sales_order_allocations.condition_override is
  'Condición de la placa cuando Gerencia autorizó asignarla sin estar en «buena» (quien la asignó queda en allocated_by).';

create or replace function private.erp_order_allocate_unit(p_line public.sales_order_lines, p_account uuid, p_folio text, p_unit uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_unit public.stock_units;
  v_hold public.stock_holds;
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
    else
      raise exception 'La placa % está apartada por otro vendedor (%). Pídele que la libere.', v_unit.serial, coalesce(v_hold.customer_name, '—') using errcode = '23514';
    end if;
  elsif v_unit.status <> 'disponible' then
    raise exception 'La placa % ya está asignada o vendida.', v_unit.serial using errcode = '23514';
  end if;
  insert into public.sales_order_allocations (order_id, order_line_id, stock_unit_id, condition_override)
  values (p_line.order_id, p_line.id, p_unit, v_override);
  update public.stock_units set status = 'asignada' where id = p_unit;
end $$;

create or replace function public.erp_hold_stock_unit(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_unit public.stock_units;
  v_id uuid;
  v_customer text := nullif(trim(p ->> 'customer_name'), '');
  v_account uuid := nullif(p ->> 'account_id', '')::uuid;
begin
  if not (select private.has_permission('erp.holds.manage')) then
    raise exception 'No tienes permiso para apartar placas.' using errcode = '42501';
  end if;
  select * into v_unit from public.stock_units where id = p_id for update;
  if not found then raise exception 'La placa no existe.' using errcode = '23503'; end if;
  if v_unit.condition_status = 'baja' then raise exception 'La placa está dada de baja.' using errcode = '23514'; end if;
  if v_unit.condition_status in ('danada', 'pendiente_inspeccion') and not (select private.has_permission('erp.holds.release_any')) then
    raise exception 'La placa está %: Almacén debe marcarla como buena o Gerencia autorizar el apartado.',
      case v_unit.condition_status when 'danada' then 'dañada' else 'pendiente de revisar' end using errcode = '23514';
  end if;
  if v_unit.status <> 'disponible' then
    raise exception 'La placa no está disponible (ya está apartada, asignada o vendida).' using errcode = '23514';
  end if;
  if v_account is not null and v_customer is null then
    select coalesce(trade_name, legal_name) into v_customer from public.accounts where id = v_account;
  end if;
  if v_customer is null then raise exception 'Indica para quién es el apartado.' using errcode = '23514'; end if;

  insert into public.stock_holds (stock_unit_id, product_id, account_id, customer_name, project, notes)
  values (p_id, v_unit.product_id, v_account, left(v_customer, 200),
          left(nullif(trim(p ->> 'project'), ''), 200),
          left(concat_ws(' · ', nullif(trim(p ->> 'notes'), ''),
                         case when v_unit.condition_status in ('danada', 'pendiente_inspeccion')
                              then 'Autorizado por Gerencia con la placa ' || case v_unit.condition_status when 'danada' then 'dañada' else 'por revisar' end end), 1000))
  returning id into v_id;
  update public.stock_units set status = 'apartada' where id = p_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 2) Costo aterrizado: un recálculo a la vez por SIPL
-- ---------------------------------------------------------------------------
create or replace function private.erp_sipl_apply_landed(p_sipl uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_s public.supplier_invoices;
  v_l record;
  v_u record;
  v_fob numeric;
  v_frt numeric;
  v_d numeric;
  v_n int := 0;
begin
  -- El candado de la SIPL serializa los recálculos: el segundo espera y calcula contra lo que dejó el primero.
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found or v_s.status <> 'recibida' then return 0; end if;
  if v_s.currency_code <> 'MXN' and coalesce(v_s.exchange_rate, 0) <= 0 then
    raise exception 'Captura el tipo de cambio de la SIPL %: el costo se lleva en pesos, como SPS.', v_s.folio using errcode = '23514';
  end if;
  for v_l in select * from private.erp_sipl_landed_lines(p_sipl) where received_qty > 0 loop
    for v_u in select su.id from public.stock_units su where su.supplier_invoice_line_id = v_l.line_id and su.logistics_status = 'recibida' for update of su loop
      if exists (select 1 from public.stock_unit_cost_layers where stock_unit_id = v_u.id and currency_code <> 'MXN') then
        continue;
      end if;
      select coalesce(sum(unit_amount) filter (where concept = 'fob'), 0), coalesce(sum(unit_amount) filter (where concept = 'gastos_embarque'), 0)
        into v_fob, v_frt from public.stock_unit_cost_layers where stock_unit_id = v_u.id;
      v_d := round(coalesce(v_l.net_unit, 0) - v_fob, 4);
      if v_d <> 0 then
        insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref, occurred_on)
        values (v_u.id, 'fob', 'MXN', v_d, left('SIPL ' || v_s.folio, 120), coalesce(v_s.invoice_date, current_date));
      end if;
      v_d := round(coalesce(v_l.unit_freight, 0) - v_frt, 4);
      if v_d <> 0 then
        insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref, occurred_on)
        values (v_u.id, 'gastos_embarque', 'MXN', v_d, left('Gastos SIPL ' || v_s.folio, 120), current_date);
      end if;
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end $$;
revoke all on function private.erp_sipl_apply_landed(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) y 4) Anticipos: llave de operación y efecto de anular
-- ---------------------------------------------------------------------------
alter table public.sales_order_payments add column if not exists request_key uuid;
create unique index if not exists sales_order_payments_request_key on public.sales_order_payments (order_id, request_key) where request_key is not null;
comment on column public.sales_order_payments.request_key is
  'Llave de la operación (la genera la pantalla al abrir «Recibir anticipo»): el mismo envío repetido regresa el mismo anticipo.';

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
  insert into public.sales_order_payments (order_id, folio, received_on, amount, currency_code, exchange_rate, method, reference, deposit_to, notes, request_key)
  values (p_order, private.next_folio('anticipo'), v_date, round(v_amount, 2), v_o.currency_code,
          nullif(p ->> 'exchange_rate', '')::numeric, p ->> 'method',
          left(nullif(trim(p ->> 'reference'), ''), 120), left(nullif(trim(p ->> 'deposit_to'), ''), 120), left(nullif(trim(p ->> 'notes'), ''), 1000), v_key)
  returning id into v_id;
  perform private.erp_order_recalc(p_order);

  select coalesce(min_deposit_pct, 50) into v_min from public.sales_settings limit 1;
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
  select coalesce(min_deposit_pct, 50) into v_min from public.sales_settings limit 1;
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

-- ---------------------------------------------------------------------------
-- 5) CRM: actividad y cambio de etapa en una sola operación (con los permisos de quien llama)
-- ---------------------------------------------------------------------------
create or replace function public.crm_add_activity(p_kind text, p_id uuid, p_type text, p_channel text, p_content text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  if p_kind not in ('lead', 'deal') then raise exception 'Tipo inválido.' using errcode = '23514'; end if;
  insert into public.crm_activities (lead_id, deal_id, kind, channel, content, created_by)
  values (case when p_kind = 'lead' then p_id end, case when p_kind = 'deal' then p_id end, p_type, p_channel, p_content, auth.uid())
  returning id into v_id;
  -- Lead por contactar con un intento → «Contactado sin respuesta»; con respuesta → «Contactado con respuesta».
  -- La condición va en el mismo UPDATE: si otra persona ya lo movió, no se pisa su cambio.
  if p_kind = 'lead' and p_type = 'respuesta' then
    update public.leads set stage = 'contactado_con_respuesta' where id = p_id and stage in ('por_contactar', 'contactado_sin_respuesta');
  elsif p_kind = 'lead' and p_type = 'intento' then
    update public.leads set stage = 'contactado_sin_respuesta' where id = p_id and stage = 'por_contactar';
  end if;
  return v_id;
end $$;
revoke all on function public.crm_add_activity(text, uuid, text, text, text) from public, anon;
grant execute on function public.crm_add_activity(text, uuid, text, text, text) to authenticated;
