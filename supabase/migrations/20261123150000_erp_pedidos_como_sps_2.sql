-- ERP · Pedidos como SPS, parte 2 (ADR-042, 23 nov 2026). Se corre DESPUÉS de 20261123120000.
-- Revisado contra vSaleOrder de SPS (pedidos 1389 y 1393, solo lectura): se agregan los datos de cabecera que SPS
-- muestra y faltaban — vendedor 2, End-Use Segment, Project Type (STOCK / ORIGIN), tipo de cambio del pedido — y
-- las notas internas como bitácora con quién y cuándo («Add More Internal Notes»). Solo agrega; no borra datos.

alter table public.sales_orders
  add column if not exists secondary_owner_id uuid references public.profiles (id),
  add column if not exists end_use_segment text check (end_use_segment in ('arquitecto', 'interiorista', 'constructor', 'desarrollador', 'particular', 'distribuidor', 'otro')),
  add column if not exists project_type text not null default 'stock' check (project_type in ('stock', 'origen')),
  add column if not exists exchange_rate numeric(18, 6) check (exchange_rate > 0);
create index if not exists sales_orders_secondary_owner_idx on public.sales_orders (secondary_owner_id);
comment on column public.sales_orders.project_type is 'Project Type de SPS: stock = se surte de bodega; origen = se importa para este pedido.';
comment on column public.sales_orders.exchange_rate is 'Pesos por unidad de la moneda del pedido (1 USD = 18.67 MXN), como SPS. Vacío en MXN.';
comment on column public.sales_orders.internal_notes is 'En desuso: las notas internas viven en sales_order_notes.';

create table if not exists public.sales_order_notes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders (id),
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id)
);
create index if not exists sales_order_notes_order_idx on public.sales_order_notes (order_id, created_at);
create index if not exists sales_order_notes_created_by_idx on public.sales_order_notes (created_by);
create or replace trigger sales_order_notes_audit after insert or update or delete on public.sales_order_notes for each row execute function private.audit_row();
insert into public.sales_order_notes (order_id, body, created_at, created_by)
select id, left(trim(internal_notes), 1000), created_at, created_by from public.sales_orders
 where nullif(trim(internal_notes), '') is not null
   and not exists (select 1 from public.sales_order_notes n where n.order_id = sales_orders.id);

-- Lectura y edición: el vendedor 2 también ve y edita el pedido.
create or replace function private.can_read_order(p_order uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sales_orders o where o.id = p_order and (
      (select private.has_permission('erp.orders.read'))
      or (select private.has_permission('finance.receivables.manage'))
      or ((o.owner_id = (select auth.uid()) or o.secondary_owner_id = (select auth.uid())) and (select private.has_permission('erp.orders.manage')))
      or (o.deal_id is not null and (
            (select private.has_permission('crm.deals.read'))
            or (exists (select 1 from public.deals d where d.id = o.deal_id and d.owner_id = (select auth.uid()))
                and (select private.has_permission('crm.deals.read_own')))))
    )
  );
$$;
revoke all on function private.can_read_order(uuid) from public, anon;
grant execute on function private.can_read_order(uuid) to authenticated;

-- Puede editar el pedido (encabezado, líneas, asignación): vendedor dueño o quien edita todos los deals.
create or replace function private.can_edit_order(p_order uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.orders.manage')) and exists (
    select 1 from public.sales_orders o where o.id = p_order and (
      o.owner_id = (select auth.uid())
      or o.secondary_owner_id = (select auth.uid())
      or (select private.has_permission('crm.deals.update_all'))
      or (o.deal_id is not null and private.can_update_deal(o.deal_id))
    )
  );
$$;
revoke all on function private.can_edit_order(uuid) from public, anon;
grant execute on function private.can_edit_order(uuid) to authenticated;


alter table public.sales_order_notes enable row level security;
drop policy if exists sales_order_notes_select on public.sales_order_notes;
create policy sales_order_notes_select on public.sales_order_notes for select to authenticated using (private.can_read_order(order_id));
grant select on public.sales_order_notes to authenticated;

-- ---------------------------------------------------------------------------
-- Aceptar la cotización → pedido «Por confirmar». Idempotente: si ya existe el pedido, lo regresa.
-- ---------------------------------------------------------------------------
create or replace function public.erp_quote_accept(p_quote uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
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
                                   exchange_rate, tax_code, payment_terms_code, notes, created_by, updated_by)
  values (v_folio, v_q.id, v_q.deal_id, v_q.account_id, v_q.contact_id, coalesce((select owner_id from public.deals where id = v_q.deal_id), v_q.owner_id),
          v_wh,
          case when exists (select 1 from public.quote_lines where quote_id = p_quote and line_kind = 'sobre_pedido') then 'origen' else 'stock' end,
          v_q.currency_code, v_rate, v_q.tax_code, v_q.payment_terms_code, v_q.notes, auth.uid(), auth.uid())
  returning id into v_order;
  if nullif(trim(v_q.internal_notes), '') is not null then
    insert into public.sales_order_notes (order_id, body) values (v_order, left(trim(v_q.internal_notes), 1000));
  end if;

  for v_ql in select * from public.quote_lines where quote_id = p_quote order by position loop
    insert into public.sales_order_lines (order_id, position, quote_line_id, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, notes)
    values (v_order, v_ql.position, v_ql.id, v_ql.line_kind, v_ql.product_id, v_ql.description, v_ql.unit_code, v_ql.qty, v_ql.unit_price, v_ql.discount_pct, v_ql.notes)
    returning * into v_line;
    for v_unit in select stock_unit_id from public.quote_line_units where quote_line_id = v_ql.id loop
      perform private.erp_order_allocate_unit(v_line, v_q.account_id, v_folio, v_unit);
    end loop;
  end loop;
  perform private.erp_order_recalc(v_order);

  update public.quotes set status = 'aceptada', decided_at = now(), updated_at = now() where id = p_quote;
  update public.deals set so_sps = coalesce(nullif(so_sps, ''), v_folio) where id = v_q.deal_id;
  return v_order;
end $$;

-- Encabezado. p: fulfillment_type?, warehouse_id?, contact_id?, project_name?, customer_po?, ship_to?,
-- requested_date?, notes?, payment_terms_code?, secondary_owner_id?, end_use_segment?, project_type?, exchange_rate?
create or replace function public.erp_order_update(p_order uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_o public.sales_orders;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not private.can_edit_order(p_order) then raise exception 'No puedes editar este pedido.' using errcode = '42501'; end if;
  if v_o.status in ('cerrado', 'cancelado') then raise exception 'El pedido está %: ya no se edita.', v_o.status using errcode = '23514'; end if;
  if p ? 'fulfillment_type' and p ->> 'fulfillment_type' not in ('entrega', 'recoge', 'dropship') then
    raise exception 'Tipo de pedido inválido.' using errcode = '23514';
  end if;
  if p ? 'project_type' and p ->> 'project_type' not in ('stock', 'origen') then
    raise exception 'Tipo de proyecto inválido.' using errcode = '23514';
  end if;
  if nullif(p ->> 'end_use_segment', '') is not null and p ->> 'end_use_segment' not in ('arquitecto', 'interiorista', 'constructor', 'desarrollador', 'particular', 'distribuidor', 'otro') then
    raise exception 'Segmento inválido.' using errcode = '23514';
  end if;
  if p ? 'exchange_rate' and v_o.currency_code = 'MXN' and nullif(p ->> 'exchange_rate', '') is not null then
    raise exception 'Un pedido en pesos no lleva tipo de cambio.' using errcode = '23514';
  end if;
  if nullif(p ->> 'exchange_rate', '') is not null and (p ->> 'exchange_rate')::numeric <= 0 then
    raise exception 'El tipo de cambio debe ser mayor a 0.' using errcode = '23514';
  end if;
  if nullif(p ->> 'warehouse_id', '') is not null and not exists (
    select 1 from public.warehouses where id = (p ->> 'warehouse_id')::uuid and is_active
  ) then
    raise exception 'La ubicación no está activa.' using errcode = '23514';
  end if;
  if nullif(p ->> 'contact_id', '') is not null and not exists (
    select 1 from public.contacts where id = (p ->> 'contact_id')::uuid and account_id = v_o.account_id
  ) then
    raise exception 'El contacto no es de este cliente.' using errcode = '23514';
  end if;
  update public.sales_orders set
    fulfillment_type = case when p ? 'fulfillment_type' then p ->> 'fulfillment_type' else fulfillment_type end,
    warehouse_id = case when p ? 'warehouse_id' then nullif(p ->> 'warehouse_id', '')::uuid else warehouse_id end,
    contact_id = case when p ? 'contact_id' then nullif(p ->> 'contact_id', '')::uuid else contact_id end,
    payment_terms_code = case when p ? 'payment_terms_code' then nullif(p ->> 'payment_terms_code', '') else payment_terms_code end,
    project_name = case when p ? 'project_name' then left(nullif(trim(p ->> 'project_name'), ''), 200) else project_name end,
    customer_po = case when p ? 'customer_po' then left(nullif(trim(p ->> 'customer_po'), ''), 80) else customer_po end,
    ship_to = case when p ? 'ship_to' then left(nullif(trim(p ->> 'ship_to'), ''), 500) else ship_to end,
    requested_date = case when p ? 'requested_date' then nullif(p ->> 'requested_date', '')::date else requested_date end,
    notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 2000) else notes end,
    secondary_owner_id = case when p ? 'secondary_owner_id' then nullif(p ->> 'secondary_owner_id', '')::uuid else secondary_owner_id end,
    end_use_segment = case when p ? 'end_use_segment' then nullif(p ->> 'end_use_segment', '') else end_use_segment end,
    project_type = case when p ? 'project_type' then p ->> 'project_type' else project_type end,
    exchange_rate = case when p ? 'exchange_rate' then nullif(p ->> 'exchange_rate', '')::numeric else exchange_rate end,
    updated_at = now(), updated_by = auth.uid()
  where id = p_order;
end $$;


-- Agregar nota interna (cualquiera que vea el pedido y trabaje en ventas o cobranza).
create or replace function public.erp_order_add_note(p_order uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not (private.can_read_order(p_order) and ((select private.has_permission('erp.orders.manage'))
          or (select private.has_permission('erp.orders.read')) or (select private.has_permission('finance.receivables.manage')))) then
    raise exception 'No puedes anotar en este pedido.' using errcode = '42501';
  end if;
  if nullif(trim(p_body), '') is null then raise exception 'Escribe la nota.' using errcode = '23514'; end if;
  insert into public.sales_order_notes (order_id, body) values (p_order, left(trim(p_body), 1000)) returning id into v_id;
  update public.sales_orders set updated_at = now() where id = p_order;
  return v_id;
end $$;


do $$
declare f text;
begin
  foreach f in array array['public.erp_quote_accept(uuid)', 'public.erp_order_update(uuid, jsonb)', 'public.erp_order_add_note(uuid, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- Tiempo real: también al vendedor 2.
create or replace function private.erp_broadcast_orders()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('erp:orders:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    perform realtime.broadcast_changes('erp:orders:owner:' || new.owner_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    if new.secondary_owner_id is not null and new.secondary_owner_id <> new.owner_id then
      perform realtime.broadcast_changes('erp:orders:owner:' || new.secondary_owner_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_orders() from public, anon, authenticated;
