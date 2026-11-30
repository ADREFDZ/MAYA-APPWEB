-- ERP · Pedidos de venta como SPS (ADR-042) y ajustes de inventario del documento «SPS: conocimiento operativo»
-- (Marco, 23 nov 2026). Solo crea y agrega; no borra datos. Se corre a mano en el SQL Editor.
--
-- Lo que aprendimos de SPS y aplicamos aquí:
--   · La re-medición en SPS cambia la placa pero no el pedido ni la existencia («saldos fantasma», SO 1004).
--     Aquí la re-medición es un MOVIMIENTO de la bitácora (kind = 'remedicion') con la diferencia de m², y la
--     línea del pedido muestra los m² asignados calculados desde las placas (nunca una copia).
--   · Motivos de baja de SPS (Not found, Broken, Sample, Internal, lost, Inventory Correction, Transformation),
--     con su nombre de SPS para la importación de la Fase 6.
--   · Pedido (Sale Order): nace de la cotización aceptada con una operación explícita e idempotente; tipo
--     Entrega / Recoge / Dropship; asignación por placa a cada línea (Allocate / Deallocate); anticipos ligados al
--     pedido; anular un anticipo NO lo borra (Void con fecha y motivo, como SPS).
--   · Reserva, salida física y entrega son eventos distintos: asignar una placa NO la saca del inventario.
-- Decisiones de Adrian (Fase 2): aceptar la cotización crea el pedido «Por confirmar» y aparta (asigna) las placas
-- elegidas; con el anticipo pasa a «Confirmado» y el deal a «Ganada». Folio del pedido numérico como SPS.

-- ===========================================================================
-- A) INVENTARIO
-- ===========================================================================

-- A1) Motivos de ajuste como SPS
alter table public.inventory_adjust_reasons add column if not exists sps_name text check (char_length(sps_name) <= 80);
comment on column public.inventory_adjust_reasons.sps_name is 'Nombre del motivo en Stone Profit (para importar ajustes en la Fase 6).';

insert into public.inventory_adjust_reasons (code, name, direction, requires_approval, position, is_active) values
  ('no_encontrada', 'No se encontró el material', 'salida', true, 7, true),
  ('uso_interno', 'Uso interno', 'salida', true, 8, true),
  ('perdida', 'Pérdida', 'salida', true, 9, true),
  ('correccion', 'Corrección de inventario', 'ambos', true, 10, true),
  ('transformacion', 'Transformación (corte o cambio de producto)', 'ambos', true, 11, true)
on conflict (code) do nothing;
update public.inventory_adjust_reasons set sps_name = v.sps
  from (values ('no_encontrada', 'Not found the material'), ('rotura', 'Broken'), ('muestra', 'Sample'),
               ('uso_interno', 'Internal'), ('perdida', 'lost'), ('correccion', 'Inventory Correction'),
               ('transformacion', 'Transformation')) as v(code, sps)
 where inventory_adjust_reasons.code = v.code and inventory_adjust_reasons.sps_name is null;

-- A2) Re-medición como movimiento de la bitácora
alter table public.inventory_movements drop constraint if exists inventory_movements_kind_check;
alter table public.inventory_movements add constraint inventory_movements_kind_check
  check (kind in ('alta', 'recepcion', 'salida', 'devolucion', 'ajuste', 'reubicacion', 'traspaso', 'remedicion'));

-- Igual que antes para «packing_list» y «recibida». La medida «actual» ahora deja movimiento con la diferencia
-- de existencia (solo productos en m² y placas recibidas que no se han vendido ni dado de baja).
create or replace function public.erp_set_stock_unit_measure(p_id uuid, p_stage text, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_len numeric := nullif(p ->> 'length_cm', '')::numeric;
  v_wid numeric := nullif(p ->> 'width_cm', '')::numeric;
  v_qty numeric := nullif(p ->> 'qty', '')::numeric;
  v_unit public.stock_units;
  v_unit_code text;
  v_on_hand numeric;
  v_delta numeric;
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para editar inventario.' using errcode = '42501';
  end if;
  if p_stage not in ('packing_list', 'recibida', 'actual') then
    raise exception 'Etapa de medida inválida.' using errcode = '23514';
  end if;
  if (v_len is null) <> (v_wid is null) or coalesce(v_len, 1) <= 0 or coalesce(v_wid, 1) <= 0 then
    raise exception 'Captura largo y ancho mayores a 0.' using errcode = '23514';
  end if;
  select * into v_unit from public.stock_units where id = p_id for update;
  if not found then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;

  if p_stage = 'actual' then
    if v_len is null then
      raise exception 'Captura largo y ancho.' using errcode = '23514';
    end if;
    if v_unit.status = 'vendida' or v_unit.condition_status = 'baja' then
      raise exception 'La placa ya salió del inventario: no se puede re-medir.' using errcode = '23514';
    end if;
    select unit_code into v_unit_code from public.products where id = v_unit.product_id;
    update public.stock_units set length_cm = v_len, width_cm = v_wid where id = p_id;
    if v_unit_code = 'M2' and v_unit.logistics_status = 'recibida' then
      select coalesce(sum(qty), 0) into v_on_hand from public.inventory_movements where stock_unit_id = p_id;
      v_delta := round(v_len * v_wid / 10000.0, 4) - v_on_hand;
      if v_delta <> 0 then
        insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
        values ('remedicion', p_id, v_unit.product_id, v_unit.warehouse_id, v_unit.location_id, v_delta, v_unit_code, 'Re-medición',
                left(coalesce(nullif(trim(p ->> 'notes'), '') || ' · ', '') ||
                     format('De %s × %s a %s × %s cm', coalesce(v_unit.length_cm::text, '—'), coalesce(v_unit.width_cm::text, '—'), v_len, v_wid), 1000));
      end if;
    end if;
    return;
  end if;

  if v_len is not null then
    v_qty := coalesce(v_qty, round(v_len * v_wid / 10000.0, 4));
  end if;
  if v_qty is null or v_qty <= 0 then
    raise exception 'Captura las medidas o la cantidad.' using errcode = '23514';
  end if;
  insert into public.stock_unit_measures (stock_unit_id, stage, length_cm, width_cm, thickness_mm, qty, measured_on, source, notes)
  values (p_id, p_stage, v_len, v_wid, nullif(p ->> 'thickness_mm', '')::numeric, v_qty,
          nullif(p ->> 'measured_on', '')::date, 'manual', nullif(trim(p ->> 'notes'), ''))
  on conflict (stock_unit_id, stage) do update set
    length_cm = excluded.length_cm, width_cm = excluded.width_cm, thickness_mm = excluded.thickness_mm, qty = excluded.qty,
    measured_on = excluded.measured_on, source = excluded.source, notes = excluded.notes;
  update public.stock_units set updated_at = now() where id = p_id;
end;
$$;
revoke all on function public.erp_set_stock_unit_measure(uuid, text, jsonb) from public, anon;
grant execute on function public.erp_set_stock_unit_measure(uuid, text, jsonb) to authenticated;

-- ===========================================================================
-- B) PEDIDOS DE VENTA (Sale Order)
-- ===========================================================================

-- Folio numérico como SPS (1543). En el corte se pone el siguiente número de SPS.
update public.document_series set name = 'Pedido de venta (numérico, como SPS)', updated_at = now() where doc_type = 'pedido';

create table if not exists public.sales_orders (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  quote_id uuid unique references public.quotes (id),
  deal_id uuid references public.deals (id),
  account_id uuid not null references public.accounts (id),
  contact_id uuid references public.contacts (id),
  owner_id uuid not null references public.profiles (id),
  warehouse_id uuid references public.warehouses (id),
  fulfillment_type text not null default 'entrega' check (fulfillment_type in ('entrega', 'recoge', 'dropship')),
  status text not null default 'por_confirmar' check (status in ('por_confirmar', 'confirmado', 'cerrado', 'cancelado')),
  currency_code char(3) not null references public.currencies (code),
  tax_code text not null references public.tax_rates (code),
  payment_terms_code text references public.payment_terms (code),
  subtotal numeric(18, 2) not null default 0,
  discount_total numeric(18, 2) not null default 0,
  tax_total numeric(18, 2) not null default 0,
  total numeric(18, 2) not null default 0,
  paid_total numeric(18, 2) not null default 0,
  project_name text check (char_length(project_name) <= 200),
  customer_po text check (char_length(customer_po) <= 80),
  ship_to text check (char_length(ship_to) <= 500),
  requested_date date,
  notes text check (char_length(notes) <= 2000),
  internal_notes text check (char_length(internal_notes) <= 2000),
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  cancel_reason text check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists sales_orders_deal_idx on public.sales_orders (deal_id);
create index if not exists sales_orders_account_idx on public.sales_orders (account_id);
create index if not exists sales_orders_contact_idx on public.sales_orders (contact_id);
create index if not exists sales_orders_owner_idx on public.sales_orders (owner_id);
create index if not exists sales_orders_status_idx on public.sales_orders (status, updated_at desc);
create index if not exists sales_orders_warehouse_idx on public.sales_orders (warehouse_id);
create index if not exists sales_orders_currency_idx on public.sales_orders (currency_code);
create index if not exists sales_orders_tax_idx on public.sales_orders (tax_code);
create index if not exists sales_orders_terms_idx on public.sales_orders (payment_terms_code);
create index if not exists sales_orders_cancelled_by_idx on public.sales_orders (cancelled_by);

-- Líneas: copia (snapshot) de la cotización al aceptarla. Los m² asignados NO se copian: salen de las placas.
create table if not exists public.sales_order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders (id),
  position int not null default 0,
  quote_line_id uuid references public.quote_lines (id),
  line_kind text not null check (line_kind in ('piedra', 'sobre_pedido', 'accesorio', 'otro')),
  product_id uuid references public.products (id),
  description text not null check (char_length(trim(description)) between 1 and 300),
  unit_code text not null references public.units_of_measure (code),
  qty numeric(14, 4) not null check (qty > 0),
  unit_price numeric(18, 4) not null check (unit_price >= 0),
  discount_pct numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  line_subtotal numeric(18, 2) not null default 0,
  line_discount numeric(18, 2) not null default 0,
  line_total numeric(18, 2) not null default 0,
  notes text check (char_length(notes) <= 500),
  updated_at timestamptz not null default now()
);
create index if not exists sales_order_lines_order_idx on public.sales_order_lines (order_id, position);
create index if not exists sales_order_lines_product_idx on public.sales_order_lines (product_id);
create index if not exists sales_order_lines_unit_idx on public.sales_order_lines (unit_code);
create index if not exists sales_order_lines_quote_line_idx on public.sales_order_lines (quote_line_id);

-- Asignación de placas a una línea (Allocate Inventory). Liberar no borra: queda el historial.
create table if not exists public.sales_order_allocations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders (id),
  order_line_id uuid not null references public.sales_order_lines (id),
  stock_unit_id uuid not null references public.stock_units (id),
  status text not null default 'activa' check (status in ('activa', 'liberada')),
  allocated_at timestamptz not null default now(),
  allocated_by uuid default auth.uid() references public.profiles (id),
  released_at timestamptz,
  released_by uuid references public.profiles (id),
  release_reason text check (char_length(release_reason) <= 500)
);
create unique index if not exists sales_order_allocations_one_active on public.sales_order_allocations (stock_unit_id) where status = 'activa';
create index if not exists sales_order_allocations_order_idx on public.sales_order_allocations (order_id);
create index if not exists sales_order_allocations_line_idx on public.sales_order_allocations (order_line_id);
create index if not exists sales_order_allocations_allocated_by_idx on public.sales_order_allocations (allocated_by);
create index if not exists sales_order_allocations_released_by_idx on public.sales_order_allocations (released_by);

-- Anticipos (Receive Payment ligado al pedido). Anular = Void con fecha y motivo; nunca se borra.
create table if not exists public.sales_order_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders (id),
  folio text not null unique,
  received_on date not null,
  -- En la moneda del pedido. Si el cliente pagó en otra moneda, se anota el tipo de cambio usado.
  amount numeric(18, 2) not null check (amount > 0),
  currency_code char(3) not null references public.currencies (code),
  exchange_rate numeric(18, 6) check (exchange_rate > 0),
  method text not null check (method in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro')),
  reference text check (char_length(reference) <= 120),
  deposit_to text check (char_length(deposit_to) <= 120),
  notes text check (char_length(notes) <= 1000),
  status text not null default 'registrado' check (status in ('registrado', 'anulado')),
  voided_on date,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  void_reason text check (char_length(void_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id)
);
create index if not exists sales_order_payments_order_idx on public.sales_order_payments (order_id, received_on);
create index if not exists sales_order_payments_currency_idx on public.sales_order_payments (currency_code);
create index if not exists sales_order_payments_created_by_idx on public.sales_order_payments (created_by);
create index if not exists sales_order_payments_voided_by_idx on public.sales_order_payments (voided_by);

create or replace trigger sales_orders_audit after insert or update or delete on public.sales_orders for each row execute function private.audit_row();
create or replace trigger sales_order_lines_audit after insert or update or delete on public.sales_order_lines for each row execute function private.audit_row();
create or replace trigger sales_order_allocations_audit after insert or update or delete on public.sales_order_allocations for each row execute function private.audit_row();
create or replace trigger sales_order_payments_audit after insert or update or delete on public.sales_order_payments for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- Permisos de lectura: quien ve todos los pedidos (erp.orders.read), quien ve el deal, o el vendedor dueño.
-- Sin políticas de escritura: todo por las funciones de abajo.
-- ---------------------------------------------------------------------------
create or replace function private.can_read_order(p_order uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sales_orders o where o.id = p_order and (
      (select private.has_permission('erp.orders.read'))
      or (select private.has_permission('finance.receivables.manage'))
      or (o.owner_id = (select auth.uid()) and (select private.has_permission('erp.orders.manage')))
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
      or (select private.has_permission('crm.deals.update_all'))
      or (o.deal_id is not null and private.can_update_deal(o.deal_id))
    )
  );
$$;
revoke all on function private.can_edit_order(uuid) from public, anon;
grant execute on function private.can_edit_order(uuid) to authenticated;

alter table public.sales_orders enable row level security;
alter table public.sales_order_lines enable row level security;
alter table public.sales_order_allocations enable row level security;
alter table public.sales_order_payments enable row level security;
create policy sales_orders_select on public.sales_orders for select to authenticated using (private.can_read_order(id));
create policy sales_order_lines_select on public.sales_order_lines for select to authenticated using (private.can_read_order(order_id));
create policy sales_order_allocations_select on public.sales_order_allocations for select to authenticated using (private.can_read_order(order_id));
create policy sales_order_payments_select on public.sales_order_payments for select to authenticated using (private.can_read_order(order_id));
grant select on public.sales_orders, public.sales_order_lines, public.sales_order_allocations, public.sales_order_payments to authenticated;

-- ---------------------------------------------------------------------------
-- Cálculos
-- ---------------------------------------------------------------------------
create or replace function private.erp_order_recalc(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_rate numeric;
begin
  update public.sales_order_lines set
    line_subtotal = round(qty * unit_price, 2),
    line_discount = round(round(qty * unit_price, 2) * discount_pct / 100, 2),
    line_total = round(qty * unit_price, 2) - round(round(qty * unit_price, 2) * discount_pct / 100, 2)
  where order_id = p_order;
  select t.rate into v_rate from public.sales_orders o join public.tax_rates t on t.code = o.tax_code where o.id = p_order;
  update public.sales_orders o set
    subtotal = s.sub, discount_total = s.dis,
    tax_total = round((s.sub - s.dis) * coalesce(v_rate, 0), 2),
    total = (s.sub - s.dis) + round((s.sub - s.dis) * coalesce(v_rate, 0), 2),
    paid_total = (select coalesce(sum(amount), 0) from public.sales_order_payments where order_id = p_order and status = 'registrado'),
    updated_at = now(), updated_by = auth.uid()
  from (select coalesce(sum(line_subtotal), 0) sub, coalesce(sum(line_discount), 0) dis from public.sales_order_lines where order_id = p_order) s
  where o.id = p_order;
end $$;
revoke all on function private.erp_order_recalc(uuid) from public, anon, authenticated;

-- Asigna una placa a una línea. Si está apartada para el mismo cliente o por quien asigna, el apartado se libera
-- y pasa al pedido. Valida producto, existencia y estado.
create or replace function private.erp_order_allocate_unit(p_line public.sales_order_lines, p_account uuid, p_folio text, p_unit uuid)
returns void language plpgsql security definer set search_path = '' as $$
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
    if found and (v_hold.account_id = p_account or v_hold.held_by = (select auth.uid()) or (select private.has_permission('erp.holds.release_any'))) then
      update public.stock_holds set status = 'liberado', released_at = now(), released_by = (select auth.uid()),
             release_reason = left('Pasó al pedido ' || p_folio, 500), updated_at = now()
       where id = v_hold.id;
    else
      raise exception 'La placa % está apartada para otro cliente (%).', v_unit.serial, coalesce(v_hold.customer_name, '—') using errcode = '23514';
    end if;
  elsif v_unit.status <> 'disponible' then
    raise exception 'La placa % ya está asignada o vendida.', v_unit.serial using errcode = '23514';
  end if;
  insert into public.sales_order_allocations (order_id, order_line_id, stock_unit_id) values (p_line.order_id, p_line.id, p_unit);
  update public.stock_units set status = 'asignada' where id = p_unit;
end $$;
revoke all on function private.erp_order_allocate_unit(public.sales_order_lines, uuid, text, uuid) from public, anon, authenticated;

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
  insert into public.sales_orders (folio, quote_id, deal_id, account_id, contact_id, owner_id, warehouse_id, currency_code, tax_code,
                                   payment_terms_code, notes, internal_notes, created_by, updated_by)
  values (v_folio, v_q.id, v_q.deal_id, v_q.account_id, v_q.contact_id, coalesce((select owner_id from public.deals where id = v_q.deal_id), v_q.owner_id),
          v_wh, v_q.currency_code, v_q.tax_code, v_q.payment_terms_code, v_q.notes, v_q.internal_notes, auth.uid(), auth.uid())
  returning id into v_order;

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
-- requested_date?, notes?, internal_notes?, payment_terms_code?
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
    internal_notes = case when p ? 'internal_notes' then left(nullif(trim(p ->> 'internal_notes'), ''), 2000) else internal_notes end,
    updated_at = now(), updated_by = auth.uid()
  where id = p_order;
end $$;

-- Ajustar cantidad, precio o descuento de una línea (Update Item de SPS). No toca el inventario.
-- Un descuento mayor al tope solo lo pone quien aprueba descuentos.
create or replace function public.erp_order_line_update(p_line uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_l public.sales_order_lines;
  v_status text;
  v_qty numeric := nullif(p ->> 'qty', '')::numeric;
  v_price numeric := nullif(p ->> 'unit_price', '')::numeric;
  v_disc numeric := nullif(p ->> 'discount_pct', '')::numeric;
  v_max numeric;
begin
  select * into v_l from public.sales_order_lines where id = p_line for update;
  if not found then raise exception 'La línea no existe.' using errcode = '23503'; end if;
  if not private.can_edit_order(v_l.order_id) then raise exception 'No puedes editar este pedido.' using errcode = '42501'; end if;
  select status into v_status from public.sales_orders where id = v_l.order_id for update;
  if v_status in ('cerrado', 'cancelado') then raise exception 'El pedido está %: ya no se edita.', v_status using errcode = '23514'; end if;
  if coalesce(v_qty, v_l.qty) <= 0 then raise exception 'La cantidad debe ser mayor a 0.' using errcode = '23514'; end if;
  if coalesce(v_price, v_l.unit_price) < 0 then raise exception 'El precio no puede ser negativo.' using errcode = '23514'; end if;
  if coalesce(v_disc, v_l.discount_pct) not between 0 and 100 then raise exception 'El descuento va de 0 a 100%%.' using errcode = '23514'; end if;
  select discount_max_pct into v_max from public.sales_settings where id;
  if coalesce(v_disc, v_l.discount_pct) > greatest(coalesce(v_max, 0), v_l.discount_pct)
     and not (select private.has_permission('erp.discounts.approve')) then
    raise exception 'Ese descuento pasa del tope de % %%: lo aprueba Gerencia de ventas o Dirección.', coalesce(v_max, 0) using errcode = '42501';
  end if;
  update public.sales_order_lines set
    qty = coalesce(v_qty, qty), unit_price = coalesce(v_price, unit_price), discount_pct = coalesce(v_disc, discount_pct),
    notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 500) else notes end,
    updated_at = now()
  where id = p_line;
  perform private.erp_order_recalc(v_l.order_id);
end $$;

-- Asignar placas a una línea de piedra (Allocate Inventory).
create or replace function public.erp_order_allocate(p_line uuid, p_units uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_l public.sales_order_lines;
  v_o public.sales_orders;
  v_unit uuid;
begin
  select * into v_l from public.sales_order_lines where id = p_line;
  if not found then raise exception 'La línea no existe.' using errcode = '23503'; end if;
  select * into v_o from public.sales_orders where id = v_l.order_id for update;
  if not private.can_edit_order(v_o.id) then raise exception 'No puedes editar este pedido.' using errcode = '42501'; end if;
  if v_o.status in ('cerrado', 'cancelado') then raise exception 'El pedido está %.', v_o.status using errcode = '23514'; end if;
  if v_l.line_kind <> 'piedra' or v_l.product_id is null then
    raise exception 'Solo las líneas de piedra se asignan por placa.' using errcode = '23514';
  end if;
  if coalesce(array_length(p_units, 1), 0) = 0 then raise exception 'Elige al menos una placa.' using errcode = '23514'; end if;
  foreach v_unit in array p_units loop
    perform private.erp_order_allocate_unit(v_l, v_o.account_id, v_o.folio, v_unit);
  end loop;
  update public.sales_orders set updated_at = now(), updated_by = auth.uid() where id = v_o.id;
end $$;

-- Liberar placas asignadas (Deallocate Selected). Quedan disponibles; el historial se conserva.
create or replace function public.erp_order_deallocate(p_allocations uuid[], p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.sales_order_allocations;
  v_orders uuid[] := '{}';
begin
  if coalesce(array_length(p_allocations, 1), 0) = 0 then raise exception 'Elige al menos una placa.' using errcode = '23514'; end if;
  for v_a in select * from public.sales_order_allocations where id = any(p_allocations) for update loop
    if not private.can_edit_order(v_a.order_id) then raise exception 'No puedes editar este pedido.' using errcode = '42501'; end if;
    if v_a.status <> 'activa' then raise exception 'Una de las placas ya estaba liberada.' using errcode = '23514'; end if;
    update public.sales_order_allocations set status = 'liberada', released_at = now(), released_by = auth.uid(),
           release_reason = left(nullif(trim(p_reason), ''), 500)
     where id = v_a.id;
    update public.stock_units set status = 'disponible' where id = v_a.stock_unit_id and status = 'asignada';
    v_orders := v_orders || v_a.order_id;
  end loop;
  update public.sales_orders set updated_at = now(), updated_by = auth.uid() where id = any(v_orders);
end $$;

-- Registrar anticipo (Receive Payment). Lo registra Cobranza/Finanzas. El primer anticipo confirma el pedido y
-- mueve el deal a «Ganada».
-- p: received_on, amount, method, reference?, deposit_to?, exchange_rate?, notes?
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
    update public.deals set
      stage = case when stage <> 'ganada' then 'ganada' else stage end,
      amount_paid = (select paid_total from public.sales_orders where id = p_order),
      so_sps = coalesce(nullif(so_sps, ''), v_o.folio)
    where id = v_o.deal_id;
  end if;
  return v_id;
end $$;

-- Anular anticipo (Void): queda con fecha y motivo; el saldo vuelve a quedar pendiente.
create or replace function public.erp_order_void_payment(p_payment uuid, p_reason text, p_date date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_p public.sales_order_payments;
begin
  if not (select private.has_permission('finance.receivables.manage')) then
    raise exception 'Los anticipos los anula Cobranza.' using errcode = '42501';
  end if;
  select * into v_p from public.sales_order_payments where id = p_payment for update;
  if not found then raise exception 'El anticipo no existe.' using errcode = '23503'; end if;
  if v_p.status = 'anulado' then raise exception 'El anticipo ya estaba anulado.' using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se anula.' using errcode = '23514'; end if;
  if coalesce(p_date, current_date) < v_p.received_on then
    raise exception 'La fecha de anulación no puede ser anterior al anticipo.' using errcode = '23514';
  end if;
  update public.sales_order_payments set status = 'anulado', voided_on = coalesce(p_date, current_date), voided_at = now(),
         voided_by = auth.uid(), void_reason = left(trim(p_reason), 500)
   where id = p_payment;
  perform private.erp_order_recalc(v_p.order_id);
  update public.deals d set amount_paid = o.paid_total from public.sales_orders o where o.id = v_p.order_id and d.id = o.deal_id;
end $$;

-- Cancelar pedido: solo sin anticipos vigentes. Libera las placas asignadas; la cotización queda como estaba.
create or replace function public.erp_order_cancel(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_o public.sales_orders;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not private.can_edit_order(p_order) then raise exception 'No puedes cancelar este pedido.' using errcode = '42501'; end if;
  if v_o.status in ('cerrado', 'cancelado') then raise exception 'El pedido ya está %.', v_o.status using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se cancela.' using errcode = '23514'; end if;
  if exists (select 1 from public.sales_order_payments where order_id = p_order and status = 'registrado') then
    raise exception 'El pedido tiene anticipos vigentes: Cobranza debe anularlos o aplicarlos antes de cancelar.' using errcode = '23514';
  end if;
  update public.stock_units su set status = 'disponible'
    from public.sales_order_allocations a
   where a.order_id = p_order and a.status = 'activa' and su.id = a.stock_unit_id and su.status = 'asignada';
  update public.sales_order_allocations set status = 'liberada', released_at = now(), released_by = auth.uid(),
         release_reason = left('Pedido cancelado: ' || trim(p_reason), 500)
   where order_id = p_order and status = 'activa';
  update public.sales_orders set status = 'cancelado', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = left(trim(p_reason), 500), updated_at = now(), updated_by = auth.uid()
   where id = p_order;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.erp_quote_accept(uuid)', 'public.erp_order_update(uuid, jsonb)', 'public.erp_order_line_update(uuid, jsonb)',
    'public.erp_order_allocate(uuid, uuid[])', 'public.erp_order_deallocate(uuid[], text)',
    'public.erp_order_add_payment(uuid, jsonb)', 'public.erp_order_void_payment(uuid, text, date)', 'public.erp_order_cancel(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Vista de placas: a qué pedido está asignada (columnas nuevas al final).
-- ---------------------------------------------------------------------------
create or replace view public.v_stock_units with (security_invoker = true) as
select su.id, su.serial, su.barcode, su.product_id, su.warehouse_id, su.location_id, su.block, su.bundle, su.length_cm, su.width_cm,
       su.area_m2, su.status, su.supplier_id, su.received_on, su.notes, su.created_at, su.updated_at,
       p.sku, p.name as product_name, p.product_type, p.material, p.finish, p.thickness_mm, p.unit_code,
       w.code as warehouse_code, w.name as warehouse_name, l.code as location_code,
       (coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0))::numeric(14, 4) as qty_on_hand,
       su.supplier_ref,
       su.logistics_status, su.condition_status, su.is_remnant, su.supplier_barcode, su.parent_unit_id,
       pl.length_cm as pl_length_cm, pl.width_cm as pl_width_cm, coalesce(pl.qty, pl.area_m2) as pl_qty,
       rc.length_cm as rec_length_cm, rc.width_cm as rec_width_cm, coalesce(rc.qty, rc.area_m2) as rec_qty,
       h.id as hold_id, h.customer_name as hold_customer, h.held_by as hold_by, h.created_at as held_at,
       a.id as allocation_id, a.order_id as alloc_order_id, a.order_line_id as alloc_line_id
from public.stock_units su
join public.products p on p.id = su.product_id
left join public.warehouses w on w.id = su.warehouse_id
left join public.warehouse_locations l on l.id = su.location_id
left join public.stock_unit_measures pl on pl.stock_unit_id = su.id and pl.stage = 'packing_list'
left join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
left join public.stock_holds h on h.stock_unit_id = su.id and h.status = 'activo'
left join public.sales_order_allocations a on a.stock_unit_id = su.id and a.status = 'activa';
grant select on public.v_stock_units to authenticated;

-- ---------------------------------------------------------------------------
-- Tiempo real (regla del proyecto, ADR-026): «erp:orders:all» para quien ve todos los pedidos o deals y
-- «erp:orders:owner:<uid>» para el vendedor dueño. Las líneas, asignaciones y anticipos tocan el pedido
-- (updated_at), así que basta con avisar el pedido.
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_orders()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('erp:orders:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    perform realtime.broadcast_changes('erp:orders:owner:' || new.owner_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_orders() from public, anon, authenticated;
drop trigger if exists sales_orders_realtime on public.sales_orders;
create trigger sales_orders_realtime after insert or update on public.sales_orders for each row execute function private.erp_broadcast_orders();
create or replace trigger sales_order_allocations_realtime after insert or update on public.sales_order_allocations
  for each row execute function private.erp_broadcast_inventory();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_orders_read') then
    create policy maya_realtime_erp_orders_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (
        ((select realtime.topic()) = 'erp:orders:all'
          and ((select private.has_permission('erp.orders.read')) or (select private.has_permission('crm.deals.read'))
               or (select private.has_permission('finance.receivables.manage'))))
        or ((select realtime.topic()) = 'erp:orders:owner:' || (select auth.uid())::text
          and ((select private.has_permission('erp.orders.manage')) or (select private.has_permission('crm.deals.read_own'))))
      )
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_modules set status = 'pruebas', updated_at = now() where code in ('pedidos', 'anticipos', 'asignacion') and status in ('pendiente', 'construccion');
update public.erp_module_items set done = true, updated_at = now()
 where (module_code = 'pedidos' and label in ('Al aceptar la cotización', 'Aparta placas', 'Mueve el deal a Ganada', 'Marca lo que hay que comprar'))
    or (module_code = 'anticipos' and label in ('Registro contra pedido', 'Saldo pendiente'))
    or (module_code = 'asignacion' and label = 'Asignar placas al pedido');
update public.erp_modules set status = 'construccion', updated_at = now() where code = 'cotizaciones' and status = 'pendiente';
