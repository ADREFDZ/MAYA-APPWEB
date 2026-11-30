-- ERP · Decisiones del equipo (30 nov 2026) y cotización como SPS (ADR-048). Se corre a mano. Solo agrega o redefine.
--
-- Decisiones de Adrian con su equipo:
--   · Anticipo mínimo para confirmar un pedido: 50% del total (configurable en sales_settings).
--   · Una placa apartada por otro vendedor no se puede pasar a un pedido: hay que pedir que la liberen
--     (salvo Gerencia, con erp.holds.release_any).
--   · Almacén NO ve precios de compra ni costos: los importes de OC y SIPL ya no se leen con un SELECT normal;
--     solo con erp_purchase_costs / erp_purchase_totals, que exigen Compras, quien aprueba o quien ve costos.
--   · Cotización como SPS (revisado en solo lectura: New Opportunity + Quote, vQuote, Add Item): obra (job name),
--     OC del cliente, entrega o recoge, dirección de envío, segmento, tipo de proyecto (stock / origen),
--     vendedor 2, fecha de vencimiento opcional; por línea «Sold as» (se imprime la descripción en lugar del
--     nombre del producto), «Hide line» (no se imprime) y nota para Compras. Todo pasa al pedido al aceptarla.

-- ---------------------------------------------------------------------------
-- 1) Configuración de ventas
-- ---------------------------------------------------------------------------
alter table public.sales_settings
  add column if not exists min_deposit_pct numeric(5, 2) not null default 50 check (min_deposit_pct between 0 and 100),
  add column if not exists quote_valid_days int check (quote_valid_days between 1 and 365);
comment on column public.sales_settings.min_deposit_pct is 'Anticipo mínimo (% del total) para que un pedido quede confirmado.';
comment on column public.sales_settings.quote_valid_days is 'Días de vigencia que se proponen al crear una cotización (vacío = sin vencimiento; SPS usa 15).';

-- ---------------------------------------------------------------------------
-- 2) Anticipo mínimo: el pedido se confirma (y el deal pasa a Ganado) cuando lo cobrado llega al mínimo.
-- ---------------------------------------------------------------------------
create or replace function public.erp_order_add_payment(p_order uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare
  v_o public.sales_orders;
  v_id uuid;
  v_amount numeric := nullif(p ->> 'amount', '')::numeric;
  v_date date := coalesce(nullif(p ->> 'received_on', '')::date, current_date);
  v_min numeric;
  v_paid numeric;
  v_total numeric;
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
end $function$;

-- ---------------------------------------------------------------------------
-- 3) Apartados: solo quien apartó (o Gerencia) pasa la placa a un pedido.
-- ---------------------------------------------------------------------------
create or replace function private.erp_order_allocate_unit(p_line public.sales_order_lines, p_account uuid, p_folio text, p_unit uuid)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v_unit public.stock_units;
  v_hold public.stock_holds;
  v_on_hand numeric;
begin
  select * into v_unit from public.stock_units where id = p_unit for update;
  if not found then raise exception 'La placa no existe.' using errcode = '23503'; end if;
  if v_unit.product_id is distinct from p_line.product_id then
    raise exception 'La placa % no es del material de la línea.', v_unit.serial using errcode = '23514';
  end if;
  if v_unit.condition_status = 'baja' then raise exception 'La placa % está dada de baja.', v_unit.serial using errcode = '23514'; end if;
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
  insert into public.sales_order_allocations (order_id, order_line_id, stock_unit_id) values (p_line.order_id, p_line.id, p_unit);
  update public.stock_units set status = 'asignada' where id = p_unit;
end $function$;
revoke all on function private.erp_order_allocate_unit(public.sales_order_lines, uuid, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4) Costos de compra solo para quien debe verlos (Almacén recibe sin ver importes).
-- ---------------------------------------------------------------------------
create or replace function private.can_read_purchase_costs()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.purchasing.approve'))
      or (select private.has_permission('erp.landed_cost.manage')) or (select private.has_permission('finance.costs.read'));
$$;
revoke all on function private.can_read_purchase_costs() from public, anon;
grant execute on function private.can_read_purchase_costs() to authenticated;

-- Importes fuera del SELECT normal: se leen solo con las funciones de abajo.
revoke select on public.purchase_orders, public.purchase_order_lines, public.supplier_invoices, public.supplier_invoice_lines from authenticated;
grant select (id, folio, supplier_id, status, currency_code, exchange_rate, tax_code, payment_terms_text, purchase_warehouse_id,
              ship_to_warehouse_id, sales_order_id, supplier_so, requested_ship_date, notes, internal_notes, issued_at, issued_by,
              closed_at, closed_by, close_reason, created_at, created_by, updated_at, updated_by)
  on public.purchase_orders to authenticated;
grant select (id, po_id, position, line_kind, product_id, description, unit_code, qty, sales_order_line_id, eta, notes)
  on public.purchase_order_lines to authenticated;
grant select (id, folio, po_id, supplier_id, status, transit_status, invoice_number, invoice_date, bl_date, due_date, eta,
              payment_terms_text, shipment_method, shipment_terms, container_number, freight_forwarder, currency_code, exchange_rate,
              warehouse_id, notes, internal_notes, received_on, received_at, received_by, cancelled_at, cancel_reason,
              created_at, created_by, updated_at)
  on public.supplier_invoices to authenticated;
grant select (id, sipl_id, po_line_id, position, line_kind, product_id, description, unit_code, billed_qty)
  on public.supplier_invoice_lines to authenticated;

-- Importes de una OC, sus renglones, sus SIPL y los renglones de esas SIPL.
create or replace function public.erp_purchase_costs(p_po uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_read_purchase_costs() then return null; end if;
  return jsonb_build_object(
    'po', (select jsonb_build_object('subtotal', subtotal, 'tax_total', tax_total, 'total', total) from public.purchase_orders where id = p_po),
    'lines', coalesce((select jsonb_object_agg(id, jsonb_build_object('unit_cost', unit_cost, 'line_total', line_total)) from public.purchase_order_lines where po_id = p_po), '{}'::jsonb),
    'sipls', coalesce((select jsonb_object_agg(id, jsonb_build_object('subtotal', subtotal, 'total', total)) from public.supplier_invoices where po_id = p_po), '{}'::jsonb),
    'sipl_lines', coalesce((select jsonb_object_agg(l.id, jsonb_build_object('unit_cost', l.unit_cost, 'line_total', l.line_total))
                              from public.supplier_invoice_lines l join public.supplier_invoices s on s.id = l.sipl_id where s.po_id = p_po), '{}'::jsonb));
end $$;

-- Totales para las listas de OC y SIPL.
create or replace function public.erp_purchase_totals()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_read_purchase_costs() then return null; end if;
  return jsonb_build_object(
    'po', coalesce((select jsonb_object_agg(id, total) from (select id, total from public.purchase_orders order by created_at desc limit 2000) x), '{}'::jsonb),
    'sipl', coalesce((select jsonb_object_agg(id, total) from (select id, total from public.supplier_invoices order by created_at desc limit 2000) x), '{}'::jsonb));
end $$;
revoke all on function public.erp_purchase_costs(uuid), public.erp_purchase_totals() from public, anon;
grant execute on function public.erp_purchase_costs(uuid), public.erp_purchase_totals() to authenticated;

-- El tiempo real de Compras ya no manda la fila completa (traía importes): solo el id y datos sin costo.
create or replace function private.erp_broadcast_purchasing()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_rec jsonb;
begin
  begin
    v_rec := case tg_table_name
      when 'supplier_invoices' then jsonb_build_object('id', new.id, 'po_id', new.po_id, 'status', new.status, 'transit_status', new.transit_status)
      when 'purchase_orders' then jsonb_build_object('id', new.id, 'status', new.status)
      else jsonb_build_object('id', new.id)
    end;
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', tg_table_name, 'record', v_rec), tg_op, 'erp:purchasing:all', true);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_purchasing() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5) Cotización como SPS
-- ---------------------------------------------------------------------------
alter table public.quotes
  add column if not exists expiry_date date,
  add column if not exists customer_po text check (char_length(customer_po) <= 80),
  add column if not exists project_name text check (char_length(project_name) <= 200),
  add column if not exists fulfillment_type text not null default 'entrega' check (fulfillment_type in ('entrega', 'recoge', 'dropship')),
  add column if not exists ship_to text check (char_length(ship_to) <= 500),
  add column if not exists end_use_segment text check (end_use_segment in ('arquitecto', 'interiorista', 'constructor', 'desarrollador', 'particular', 'distribuidor', 'otro')),
  add column if not exists project_type text not null default 'stock' check (project_type in ('stock', 'origen')),
  add column if not exists secondary_owner_id uuid references public.profiles (id);
create index if not exists quotes_secondary_owner_idx on public.quotes (secondary_owner_id);

alter table public.quote_lines
  add column if not exists sold_as boolean not null default false,
  add column if not exists hide_line boolean not null default false,
  add column if not exists purchasing_note text check (char_length(purchasing_note) <= 300);
alter table public.sales_order_lines
  add column if not exists sold_as boolean not null default false,
  add column if not exists hide_line boolean not null default false,
  add column if not exists purchasing_note text check (char_length(purchasing_note) <= 300);
comment on column public.quote_lines.sold_as is '«Sold as» de SPS: se imprime la descripción escrita en lugar del nombre del producto.';
comment on column public.quote_lines.hide_line is '«Hide line» de SPS: la línea no se imprime (su importe sí cuenta).';

-- Al crear la cotización: datos del cliente como en SPS (segmento, tipo de proyecto, entrega, vendedor 2, envío) y vigencia.
create or replace function private.quotes_customer_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_a public.accounts; v_days int;
begin
  select * into v_a from public.accounts where id = new.account_id;
  if found then
    new.secondary_owner_id := coalesce(new.secondary_owner_id, v_a.secondary_owner_id);
    new.end_use_segment := coalesce(new.end_use_segment, v_a.end_use_segment);
    if new.copied_from is null then -- una copia conserva lo que eligió el vendedor
      if new.fulfillment_type = 'entrega' and v_a.default_fulfillment <> 'entrega' then new.fulfillment_type := v_a.default_fulfillment; end if;
      if new.project_type = 'stock' and v_a.default_project_type = 'origen' then new.project_type := 'origen'; end if;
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
  if new.expiry_date is null then
    select quote_valid_days into v_days from public.sales_settings limit 1;
    if v_days is not null then new.expiry_date := current_date + v_days; end if;
  end if;
  return new;
end $$;
revoke all on function private.quotes_customer_defaults() from public, anon, authenticated;
drop trigger if exists quotes_customer_defaults on public.quotes;
create trigger quotes_customer_defaults before insert on public.quotes for each row execute function private.quotes_customer_defaults();

-- Guardar: los datos nuevos del encabezado y de cada línea.
create or replace function public.erp_quote_save(p_quote uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v_q public.quotes;
  l jsonb;
  v_line uuid;
  v_pos int := 0;
  v_unit uuid;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23503'; end if;
  if not ((select private.has_permission('erp.orders.manage')) and private.can_update_deal(v_q.deal_id)) then
    raise exception 'No puedes editar esta cotización.' using errcode = '42501';
  end if;
  if v_q.status not in ('borrador', 'por_aprobar', 'aprobada') then
    raise exception 'Una cotización enviada no se edita: duplícala para hacer otra versión.' using errcode = '23514';
  end if;
  if p ? 'fulfillment_type' and coalesce(p ->> 'fulfillment_type', '') not in ('entrega', 'recoge', 'dropship') then
    raise exception 'Tipo de entrega inválido.' using errcode = '23514';
  end if;
  if p ? 'project_type' and coalesce(p ->> 'project_type', '') not in ('stock', 'origen') then
    raise exception 'Tipo de proyecto inválido.' using errcode = '23514';
  end if;

  update public.quotes set
    currency_code = coalesce(nullif(upper(p ->> 'currency_code'), ''), currency_code),
    tax_code = coalesce(nullif(p ->> 'tax_code', ''), tax_code),
    payment_terms_code = case when p ? 'payment_terms_code' then nullif(p ->> 'payment_terms_code', '') else payment_terms_code end,
    contact_id = case when p ? 'contact_id' then nullif(p ->> 'contact_id', '')::uuid else contact_id end,
    notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 2000) else notes end,
    internal_notes = case when p ? 'internal_notes' then left(nullif(trim(p ->> 'internal_notes'), ''), 2000) else internal_notes end,
    expiry_date = case when p ? 'expiry_date' then nullif(p ->> 'expiry_date', '')::date else expiry_date end,
    customer_po = case when p ? 'customer_po' then left(nullif(trim(p ->> 'customer_po'), ''), 80) else customer_po end,
    project_name = case when p ? 'project_name' then left(nullif(trim(p ->> 'project_name'), ''), 200) else project_name end,
    fulfillment_type = case when p ? 'fulfillment_type' then p ->> 'fulfillment_type' else fulfillment_type end,
    ship_to = case when p ? 'ship_to' then left(nullif(trim(p ->> 'ship_to'), ''), 500) else ship_to end,
    end_use_segment = case when p ? 'end_use_segment' then nullif(p ->> 'end_use_segment', '') else end_use_segment end,
    project_type = case when p ? 'project_type' then p ->> 'project_type' else project_type end,
    secondary_owner_id = case when p ? 'secondary_owner_id' then nullif(p ->> 'secondary_owner_id', '')::uuid else secondary_owner_id end,
    status = 'borrador', approved_by = null, approved_at = null, approval_notes = null
  where id = p_quote;

  if p ? 'lines' then
    delete from public.quote_lines where quote_id = p_quote;
    for l in select * from jsonb_array_elements(p -> 'lines') loop
      v_pos := v_pos + 1;
      insert into public.quote_lines (quote_id, position, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, notes,
                                      sold_as, hide_line, purchasing_note)
      values (p_quote, v_pos, l ->> 'line_kind', nullif(l ->> 'product_id', '')::uuid, trim(l ->> 'description'),
              l ->> 'unit_code', (l ->> 'qty')::numeric, (l ->> 'unit_price')::numeric,
              coalesce(nullif(l ->> 'discount_pct', '')::numeric, 0), left(nullif(trim(l ->> 'notes'), ''), 500),
              coalesce((l ->> 'sold_as')::boolean, false), coalesce((l ->> 'hide_line')::boolean, false),
              left(nullif(trim(l ->> 'purchasing_note'), ''), 300))
      returning id into v_line;
      if jsonb_typeof(l -> 'stock_unit_ids') = 'array' then
        for v_unit in select (x #>> '{}')::uuid from jsonb_array_elements(l -> 'stock_unit_ids') x loop
          if not exists (select 1 from public.stock_units su where su.id = v_unit and su.product_id = nullif(l ->> 'product_id', '')::uuid) then
            raise exception 'Una placa elegida no es del material de su línea.' using errcode = '23514';
          end if;
          insert into public.quote_line_units (quote_line_id, stock_unit_id) values (v_line, v_unit) on conflict do nothing;
        end loop;
      end if;
    end loop;
  end if;
  perform private.erp_quote_recalc(p_quote);
end $function$;

-- Duplicar copia también los datos nuevos (como «Duplicate Quote» de SPS).
create or replace function public.erp_quote_create(p_deal uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare
  v_deal public.deals;
  v_src public.quotes;
  v_cur text := upper(coalesce(nullif(p ->> 'currency_code', ''), 'MXN'));
  v_ver int;
  v_id uuid;
  v_rate numeric;
begin
  if not (select private.has_permission('erp.orders.manage')) then
    raise exception 'No tienes permiso para cotizar.' using errcode = '42501';
  end if;
  if not private.can_update_deal(p_deal) then
    raise exception 'No puedes cotizar en este deal.' using errcode = '42501';
  end if;
  select * into v_deal from public.deals where id = p_deal for update;
  if v_deal.account_id is null then
    raise exception 'Primero liga el deal a la cuenta del cliente.' using errcode = '23514';
  end if;
  if v_deal.stage in ('ganada', 'perdida') then
    raise exception 'El deal está cerrado.' using errcode = '23514';
  end if;
  if not exists (select 1 from public.currencies where code = v_cur and is_active) then
    raise exception 'Moneda inválida.' using errcode = '23514';
  end if;
  if v_deal.opportunity_number is null then
    update public.deals set opportunity_number = private.next_number('oportunidad') where id = p_deal
    returning * into v_deal;
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.quotes where deal_id = p_deal;

  if nullif(p ->> 'copy_from', '') is not null then
    select * into v_src from public.quotes where id = (p ->> 'copy_from')::uuid and deal_id = p_deal;
    if not found then raise exception 'La cotización a duplicar no es de este deal.' using errcode = '23503'; end if;
  end if;

  insert into public.quotes (deal_id, version, folio, account_id, contact_id, currency_code, tax_code, payment_terms_code, notes, internal_notes, copied_from,
                             customer_po, project_name, fulfillment_type, ship_to, end_use_segment, project_type, secondary_owner_id)
  values (p_deal, v_ver, v_deal.opportunity_number || '-' || v_ver, v_deal.account_id, v_deal.contact_id, v_cur,
          coalesce(nullif(p ->> 'tax_code', ''), v_src.tax_code, 'IVA16'),
          coalesce(nullif(p ->> 'payment_terms_code', ''), v_src.payment_terms_code),
          coalesce(nullif(trim(p ->> 'notes'), ''), v_src.notes), v_src.internal_notes, v_src.id,
          v_src.customer_po, coalesce(v_src.project_name, nullif(v_deal.name, '')), coalesce(v_src.fulfillment_type, 'entrega'), v_src.ship_to,
          v_src.end_use_segment, coalesce(v_src.project_type, 'stock'), v_src.secondary_owner_id)
  returning id into v_id;

  if v_src.id is not null then
    if v_src.currency_code <> v_cur then
      select rate into v_rate from public.exchange_rates
       where currency_code = case when v_cur = 'MXN' then v_src.currency_code else v_cur end and base_currency_code = 'MXN'
       order by rate_date desc limit 1;
    end if;
    insert into public.quote_lines (quote_id, position, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, notes,
                                    sold_as, hide_line, purchasing_note)
    select v_id, l.position, l.line_kind, l.product_id, l.description, l.unit_code, l.qty,
      case
        when v_src.currency_code = v_cur then l.unit_price
        when pp.price is not null then pp.price
        when v_rate is not null and v_cur = 'MXN' then round(l.unit_price * v_rate, 4)
        when v_rate is not null then round(l.unit_price / v_rate, 4)
        else l.unit_price
      end,
      l.discount_pct,
      case when v_src.currency_code <> v_cur and pp.price is null and v_rate is null
           then left(concat_ws(' · ', l.notes, 'Revisar precio: sin lista ni tipo de cambio en ' || v_cur), 500) else l.notes end,
      l.sold_as, l.hide_line, l.purchasing_note
    from public.quote_lines l
    left join public.product_prices pp on pp.product_id = l.product_id and pp.price_list = 'lista' and pp.currency_code = v_cur and pp.is_active
    where l.quote_id = v_src.id;
    insert into public.quote_line_units (quote_line_id, stock_unit_id)
    select nl.id, u.stock_unit_id
    from public.quote_lines ol
    join public.quote_line_units u on u.quote_line_id = ol.id
    join public.quote_lines nl on nl.quote_id = v_id and nl.position = ol.position
    where ol.quote_id = v_src.id;
  end if;
  perform private.erp_quote_recalc(v_id);
  return v_id;
end $function$;

-- Aceptar: el pedido nace con la obra, OC, entrega, envío, segmento, tipo de proyecto y vendedor 2 de la cotización.
create or replace function public.erp_quote_accept(p_quote uuid)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare
  v_q public.quotes;
  v_order uuid;
  v_folio text;
  v_wh uuid;
  v_ql record;
  v_line public.sales_order_lines;
  v_unit uuid;
  v_rate numeric;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23503'; end if;
  select id into v_order from public.sales_orders where quote_id = p_quote;
  if v_order is not null then return v_order; end if;
  if not ((select private.has_permission('erp.orders.manage')) and private.can_update_deal(v_q.deal_id)) then
    raise exception 'No puedes aceptar esta cotización.' using errcode = '42501';
  end if;
  if v_q.status not in ('enviada', 'aprobada') then
    raise exception 'Solo se acepta una cotización lista para enviar o enviada (está «%»).', v_q.status using errcode = '23514';
  end if;
  if v_q.expiry_date is not null and v_q.expiry_date < current_date then
    raise exception 'La cotización venció el %: duplícala para actualizar precios.', to_char(v_q.expiry_date, 'DD/MM/YYYY') using errcode = '23514';
  end if;
  if not exists (select 1 from public.quote_lines where quote_id = p_quote) then
    raise exception 'La cotización no tiene líneas.' using errcode = '23514';
  end if;

  v_folio := private.next_number('pedido')::text;
  select id into v_wh from public.warehouses where is_active and holds_stock order by code limit 1;
  if v_q.currency_code <> 'MXN' then
    select rate into v_rate from public.exchange_rates
     where currency_code = v_q.currency_code and base_currency_code = 'MXN' order by rate_date desc limit 1;
  end if;
  insert into public.sales_orders (folio, quote_id, deal_id, account_id, contact_id, owner_id, warehouse_id, project_type, currency_code,
                                   exchange_rate, tax_code, payment_terms_code, notes, project_name, customer_po, fulfillment_type, ship_to,
                                   end_use_segment, secondary_owner_id, created_by, updated_by)
  values (v_folio, v_q.id, v_q.deal_id, v_q.account_id, v_q.contact_id, coalesce((select owner_id from public.deals where id = v_q.deal_id), v_q.owner_id),
          v_wh,
          case when v_q.project_type = 'origen' or exists (select 1 from public.quote_lines where quote_id = p_quote and line_kind = 'sobre_pedido') then 'origen' else 'stock' end,
          v_q.currency_code, v_rate, v_q.tax_code, v_q.payment_terms_code, v_q.notes, v_q.project_name, v_q.customer_po, v_q.fulfillment_type, v_q.ship_to,
          v_q.end_use_segment, v_q.secondary_owner_id, auth.uid(), auth.uid())
  returning id into v_order;
  if nullif(trim(v_q.internal_notes), '') is not null then
    insert into public.sales_order_notes (order_id, body) values (v_order, left(trim(v_q.internal_notes), 1000));
  end if;

  for v_ql in select * from public.quote_lines where quote_id = p_quote order by position loop
    insert into public.sales_order_lines (order_id, position, quote_line_id, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, notes,
                                          sold_as, hide_line, purchasing_note)
    values (v_order, v_ql.position, v_ql.id, v_ql.line_kind, v_ql.product_id, v_ql.description, v_ql.unit_code, v_ql.qty, v_ql.unit_price, v_ql.discount_pct, v_ql.notes,
            v_ql.sold_as, v_ql.hide_line, v_ql.purchasing_note)
    returning * into v_line;
    for v_unit in select stock_unit_id from public.quote_line_units where quote_line_id = v_ql.id loop
      perform private.erp_order_allocate_unit(v_line, v_q.account_id, v_folio, v_unit);
    end loop;
  end loop;
  perform private.erp_order_recalc(v_order);

  update public.quotes set status = 'aceptada', decided_at = now(), updated_at = now() where id = p_quote;
  update public.deals set so_sps = coalesce(nullif(so_sps, ''), v_folio) where id = v_q.deal_id;
  return v_order;
end $function$;

-- El pedido que nace de una cotización ya trae entrega y tipo de proyecto elegidos: no se cambian por los del cliente.
create or replace function private.sales_orders_customer_defaults()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare v_a public.accounts;
begin
  select * into v_a from public.accounts where id = new.account_id;
  if found then
    new.secondary_owner_id := coalesce(new.secondary_owner_id, v_a.secondary_owner_id);
    new.end_use_segment := coalesce(new.end_use_segment, v_a.end_use_segment);
    if new.quote_id is null then
      if new.fulfillment_type = 'entrega' and v_a.default_fulfillment <> 'entrega' then new.fulfillment_type := v_a.default_fulfillment; end if;
      if new.project_type = 'stock' and v_a.default_project_type = 'origen' then new.project_type := 'origen'; end if;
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
end $function$;

-- ---------------------------------------------------------------------------
-- 6) Avance
-- ---------------------------------------------------------------------------
update public.erp_module_items set done = true, updated_at = now()
 where module_code = 'cotizaciones' and label ilike any (array['%varias versiones%', '%duplicar%']);
