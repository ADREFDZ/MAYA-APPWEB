-- =============================================================================
-- Costo aterrizado como SPS (ADR-050)
-- Revisado en SPS en solo lectura (SIPL 1399, Freight Bills, Bill, New Bill):
--  * Cada gasto del embarque es una factura de proveedor de servicios («Freight Bill»)
--    ligada a la SIPL: «This Bill shall be applied to Inventory landed cost in SIPL#».
--  * Los cargos capturados en la propia SIPL cuentan como gasto («Other charges added in this SIPL»).
--  * Reparto «Item Freight Allocation (Based on Received Quantities)», en moneda local (MXN):
--      A = cantidad recibida del renglón
--      B = FOB extendido = cantidad facturada × costo unitario × tipo de cambio de la SIPL
--      C = costo neto unitario = B / A
--      D = gasto del renglón = gastos «por cantidad» × A / ΣA  +  gastos «por arancel» × B / ΣB
--      E = D / A ;  F = C + E (costo aterrizado unitario) ;  G = F × A
--  * Cada gasto se reparte «Por cantidad/peso» (lo que usa MAYA) o «Por arancel».
-- El costo de cada placa se ajusta con capas nuevas (nunca se editan las anteriores).
-- Idempotente.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) Serie y concepto de costo
-- ---------------------------------------------------------------------------
insert into public.document_series (doc_type, name, prefix, next_number, padding)
values ('gasto', 'Factura de proveedor de servicios (Bill / Transaction# de SPS)', 'GAS', 1, 1)
on conflict (doc_type) do nothing;

alter table public.stock_unit_cost_layers drop constraint if exists stock_unit_cost_layers_concept_check;
alter table public.stock_unit_cost_layers add constraint stock_unit_cost_layers_concept_check
  check (concept in ('fob', 'flete_maritimo', 'seguro', 'aduana', 'flete_nacional', 'maniobras', 'otro', 'ajuste_tardio', 'saldo_inicial', 'gastos_embarque'));

-- ---------------------------------------------------------------------------
-- 2) Facturas de gasto (Bills de SPS)
-- ---------------------------------------------------------------------------
create table if not exists public.vendor_bills (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  bill_kind text not null default 'flete' check (bill_kind in ('flete', 'gasto')),
  vendor_id uuid not null references public.accounts (id),
  warehouse_id uuid references public.warehouses (id),
  invoice_number text check (char_length(invoice_number) <= 60),
  invoice_date date not null,
  due_date date,
  payment_terms_code text references public.payment_terms (code),
  tax_code text references public.tax_rates (code),
  currency_code char(3) not null default 'MXN' references public.currencies (code),
  exchange_rate numeric(14, 6) not null default 1 check (exchange_rate > 0),
  sipl_id uuid references public.supplier_invoices (id),
  sales_order_id uuid references public.sales_orders (id),
  alloc_by_tariff numeric(18, 2) not null default 0 check (alloc_by_tariff >= 0),
  hold_payment boolean not null default false,
  hold_reason text check (char_length(hold_reason) <= 500),
  printed_notes text check (char_length(printed_notes) <= 2000),
  internal_notes text check (char_length(internal_notes) <= 2000),
  subtotal numeric(18, 2) not null default 0,
  tax_total numeric(18, 2) not null default 0,
  total numeric(18, 2) not null default 0,
  status text not null default 'abierta' check (status in ('abierta', 'cancelada')),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  cancel_reason text check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references public.profiles (id)
);
create index if not exists vendor_bills_vendor_idx on public.vendor_bills (vendor_id);
create index if not exists vendor_bills_sipl_idx on public.vendor_bills (sipl_id);
create index if not exists vendor_bills_so_idx on public.vendor_bills (sales_order_id);
create index if not exists vendor_bills_warehouse_idx on public.vendor_bills (warehouse_id);
create index if not exists vendor_bills_terms_idx on public.vendor_bills (payment_terms_code);
create index if not exists vendor_bills_tax_idx on public.vendor_bills (tax_code);
create index if not exists vendor_bills_currency_idx on public.vendor_bills (currency_code);
create index if not exists vendor_bills_date_idx on public.vendor_bills (invoice_date desc);
create index if not exists vendor_bills_created_by_idx on public.vendor_bills (created_by);
create index if not exists vendor_bills_updated_by_idx on public.vendor_bills (updated_by);
create index if not exists vendor_bills_cancelled_by_idx on public.vendor_bills (cancelled_by);

create table if not exists public.vendor_bill_lines (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.vendor_bills (id) on delete cascade,
  position int not null,
  account_name text check (char_length(account_name) <= 120),
  service text check (char_length(service) <= 120),
  description text check (char_length(description) <= 500),
  qty numeric(14, 4) not null default 1 check (qty > 0),
  unit_code text references public.units_of_measure (code),
  unit_price numeric(18, 4) not null default 0,
  line_total numeric(18, 2) not null default 0,
  taxable boolean not null default true
);
create index if not exists vendor_bill_lines_bill_idx on public.vendor_bill_lines (bill_id, position);
create index if not exists vendor_bill_lines_unit_idx on public.vendor_bill_lines (unit_code);

alter table public.vendor_bills enable row level security;
alter table public.vendor_bill_lines enable row level security;
-- Son importes: los ven quienes ven costos de compra y Cuentas por pagar. Almacén no.
drop policy if exists vendor_bills_select on public.vendor_bills;
create policy vendor_bills_select on public.vendor_bills for select to authenticated using (
  (select private.can_read_purchase_costs()) or (select private.has_permission('finance.payables.manage')) or (select private.has_permission('finance.read'))
);
drop policy if exists vendor_bill_lines_select on public.vendor_bill_lines;
create policy vendor_bill_lines_select on public.vendor_bill_lines for select to authenticated using (
  exists (select 1 from public.vendor_bills b where b.id = bill_id)
);
grant select on public.vendor_bills, public.vendor_bill_lines to authenticated;
create or replace trigger vendor_bills_audit after insert or update or delete on public.vendor_bills for each row execute function private.audit_row();
create or replace trigger vendor_bill_lines_audit after insert or update or delete on public.vendor_bill_lines for each row execute function private.audit_row();
-- Tiempo real: mismo canal de Compras, sin importes (solo id, SIPL y estado).
create or replace function private.erp_broadcast_purchasing()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_rec jsonb;
begin
  begin
    v_rec := case tg_table_name
      when 'supplier_invoices' then jsonb_build_object('id', new.id, 'po_id', new.po_id, 'status', new.status, 'transit_status', new.transit_status)
      when 'purchase_orders' then jsonb_build_object('id', new.id, 'status', new.status)
      when 'vendor_bills' then jsonb_build_object('id', new.id, 'sipl_id', new.sipl_id, 'status', new.status)
      else jsonb_build_object('id', new.id)
    end;
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', tg_table_name, 'record', v_rec), tg_op, 'erp:purchasing:all', true);
  exception when others then null;
  end;
  return null;
end $$;
create or replace trigger vendor_bills_realtime after insert or update on public.vendor_bills
  for each row execute function private.erp_broadcast_purchasing();

-- ---------------------------------------------------------------------------
-- 3) Cálculo del reparto (igual que «Item Freight Allocation» de SPS)
-- ---------------------------------------------------------------------------
create or replace function private.erp_sipl_landed_lines(p_sipl uuid)
returns table (
  line_id uuid, product_id uuid, description text, unit_code text, billed_qty numeric, unit_cost numeric,
  received_qty numeric, fob_ext numeric, net_unit numeric, by_qty numeric, by_tariff numeric,
  freight numeric, unit_freight numeric, unit_landed numeric, landed_ext numeric
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.supplier_invoices;
  v_rate numeric;
  v_qty_pool numeric;
  v_tariff_pool numeric;
begin
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found then return; end if;
  v_rate := case when v_s.currency_code = 'MXN' then 1 else coalesce(v_s.exchange_rate, 0) end;
  -- Gastos «por cantidad»: facturas vigentes (en MXN, sin IVA, menos su parte por arancel) + cargos de la SIPL.
  select coalesce(sum(b.subtotal * b.exchange_rate - b.alloc_by_tariff), 0), coalesce(sum(b.alloc_by_tariff), 0)
    into v_qty_pool, v_tariff_pool
    from public.vendor_bills b where b.sipl_id = p_sipl and b.status = 'abierta';
  v_qty_pool := v_qty_pool + coalesce((select sum(l.billed_qty * l.unit_cost) from public.supplier_invoice_lines l
                                        where l.sipl_id = p_sipl and l.line_kind = 'cargo'), 0) * v_rate;

  return query
  with base as (
    select l.id, l.product_id, l.description, l.unit_code, l.billed_qty, l.unit_cost,
           (l.billed_qty * l.unit_cost * v_rate)::numeric as fob,
           coalesce((select sum(coalesce(rc.qty, rc.area_m2, pl.qty, pl.area_m2))
                       from public.stock_units su
                       left join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
                       left join public.stock_unit_measures pl on pl.stock_unit_id = su.id and pl.stage = 'packing_list'
                      where su.supplier_invoice_line_id = l.id), 0)::numeric as units_qty,
           exists (select 1 from public.stock_units su where su.supplier_invoice_line_id = l.id) as has_units
      from public.supplier_invoice_lines l
     where l.sipl_id = p_sipl and l.line_kind = 'producto'
  ), q as (
    select b.*, case when b.has_units then b.units_qty else b.billed_qty end as rq,
           (select position from public.supplier_invoice_lines x where x.id = b.id) as pos
      from base b
  ), t as (
    select coalesce(sum(rq), 0) as sum_q, coalesce(sum(fob) filter (where rq > 0), 0) as sum_fob,
           case when coalesce(sum(rq), 0) > 0 then round(v_qty_pool / sum(rq), 2) else 0 end as rate2,
           (select max(pos) from q where rq > 0) as last_pos
      from q
  ), r as (
    -- Como SPS: gasto por unidad redondeado a centavos y el residuo de redondeo al último renglón.
    select q.*, t.sum_fob,
           case when q.rq <= 0 then 0
                when q.pos = t.last_pos then v_qty_pool - coalesce((select sum(t.rate2 * q2.rq) from q q2 where q2.rq > 0 and q2.pos <> t.last_pos), 0)
                else t.rate2 * q.rq end as bq,
           case when t.sum_fob > 0 and q.rq > 0 then v_tariff_pool * q.fob / t.sum_fob else 0 end as bt
      from q cross join t
  )
  select r.id, r.product_id, r.description, r.unit_code, r.billed_qty, r.unit_cost, r.rq, round(r.fob, 2),
         case when r.rq > 0 then r.fob / r.rq end,
         round(r.bq, 2), round(r.bt, 2), round(r.bq + r.bt, 2),
         case when r.rq > 0 then (r.bq + r.bt) / r.rq end,
         case when r.rq > 0 then (r.fob + r.bq + r.bt) / r.rq end,
         round(r.fob + r.bq + r.bt, 2)
    from r
   order by r.pos;
end $$;
revoke all on function private.erp_sipl_landed_lines(uuid) from public, anon, authenticated;

-- Deja el costo de cada placa recibida igual al reparto: capas «fob» y «gastos_embarque» por la diferencia.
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
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found or v_s.status <> 'recibida' then return 0; end if;
  if v_s.currency_code <> 'MXN' and coalesce(v_s.exchange_rate, 0) <= 0 then
    raise exception 'Captura el tipo de cambio de la SIPL %: el costo se lleva en pesos, como SPS.', v_s.folio using errcode = '23514';
  end if;
  for v_l in select * from private.erp_sipl_landed_lines(p_sipl) where received_qty > 0 loop
    for v_u in select su.id from public.stock_units su where su.supplier_invoice_line_id = v_l.line_id and su.logistics_status = 'recibida' loop
      if exists (select 1 from public.stock_unit_cost_layers where stock_unit_id = v_u.id and currency_code <> 'MXN') then
        continue; -- capas en otra moneda (antes de este cambio): no se mezclan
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

-- Para la pantalla de la SIPL (pestaña «Fletes y gastos»): solo quien ve costos de compra.
create or replace function public.erp_sipl_landed(p_sipl uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_s public.supplier_invoices; v_rate numeric;
begin
  if not (private.can_read_purchase_costs() or (select private.has_permission('finance.payables.manage'))) then return null; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found then return null; end if;
  v_rate := case when v_s.currency_code = 'MXN' then 1 else coalesce(v_s.exchange_rate, 0) end;
  return jsonb_build_object(
    'status', v_s.status,
    'bills', coalesce((select jsonb_agg(jsonb_build_object(
        'id', b.id, 'folio', b.folio, 'invoice_number', b.invoice_number, 'invoice_date', b.invoice_date,
        'vendor', coalesce(a.trade_name, a.legal_name), 'currency_code', b.currency_code,
        'by_qty', round(b.subtotal * b.exchange_rate - b.alloc_by_tariff, 2), 'by_tariff', b.alloc_by_tariff,
        'extended', round(b.subtotal * b.exchange_rate, 2)) order by coalesce(a.trade_name, a.legal_name), b.invoice_date)
      from public.vendor_bills b join public.accounts a on a.id = b.vendor_id
     where b.sipl_id = p_sipl and b.status = 'abierta'), '[]'::jsonb),
    'other_charges', round(coalesce((select sum(l.billed_qty * l.unit_cost) from public.supplier_invoice_lines l
                                     where l.sipl_id = p_sipl and l.line_kind = 'cargo'), 0) * v_rate, 2),
    'lines', coalesce((select jsonb_agg(to_jsonb(x)) from private.erp_sipl_landed_lines(p_sipl) x), '[]'::jsonb));
end $$;
revoke all on function public.erp_sipl_landed(uuid) from public, anon;
grant execute on function public.erp_sipl_landed(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Guardar y cancelar facturas de gasto
-- p: vendor_id, bill_kind?, warehouse_id?, invoice_number?, invoice_date, due_date?, payment_terms_code, tax_code?,
--    currency_code, exchange_rate?, sipl_id?, sales_order_id?, alloc_by_tariff?, hold_payment?, hold_reason?,
--    printed_notes?, internal_notes?, lines [{account_name?, service?, description?, qty, unit_code?, unit_price, taxable?}]
-- ---------------------------------------------------------------------------
create or replace function public.erp_bill_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_old public.vendor_bills;
  v_id uuid := p_id;
  v_vendor uuid := nullif(p ->> 'vendor_id', '')::uuid;
  v_sipl uuid := nullif(p ->> 'sipl_id', '')::uuid;
  v_so uuid := nullif(p ->> 'sales_order_id', '')::uuid;
  v_cur text := coalesce(nullif(p ->> 'currency_code', ''), 'MXN');
  v_rate numeric := case when coalesce(nullif(p ->> 'currency_code', ''), 'MXN') = 'MXN' then 1 else nullif(p ->> 'exchange_rate', '')::numeric end;
  v_tax numeric := 0;
  v_item jsonb;
  v_pos int := 0;
  v_sub numeric := 0;
  v_taxable numeric := 0;
  v_line numeric;
  v_tariff numeric := coalesce(nullif(p ->> 'alloc_by_tariff', '')::numeric, 0);
begin
  if not ((select private.has_permission('erp.landed_cost.manage')) or (select private.has_permission('erp.purchasing.manage'))
          or (select private.has_permission('finance.payables.manage'))) then
    raise exception 'No tienes permiso para capturar facturas de gasto.' using errcode = '42501';
  end if;
  if v_id is not null then
    select * into v_old from public.vendor_bills where id = v_id for update;
    if not found then raise exception 'La factura no existe.' using errcode = '23503'; end if;
    if v_old.status <> 'abierta' then raise exception 'La factura está cancelada.' using errcode = '23514'; end if;
  end if;
  if v_vendor is null or not exists (select 1 from public.accounts where id = v_vendor and is_supplier and is_active) then
    raise exception 'Elige un proveedor activo.' using errcode = '23514';
  end if;
  if nullif(p ->> 'invoice_date', '') is null then raise exception 'Captura la fecha de la factura.' using errcode = '23514'; end if;
  if nullif(p ->> 'payment_terms_code', '') is null then raise exception 'Elige las condiciones de pago.' using errcode = '23514'; end if;
  if v_rate is null or v_rate <= 0 then raise exception 'Captura el tipo de cambio.' using errcode = '23514'; end if;
  if v_sipl is not null and not exists (select 1 from public.supplier_invoices where id = v_sipl and status <> 'cancelada') then
    raise exception 'La SIPL no existe o está cancelada.' using errcode = '23514';
  end if;
  if v_so is not null and not exists (select 1 from public.sales_orders where id = v_so) then
    raise exception 'El pedido no existe.' using errcode = '23514';
  end if;
  if jsonb_typeof(p -> 'lines') <> 'array' or jsonb_array_length(p -> 'lines') = 0 then
    raise exception 'Agrega al menos un renglón.' using errcode = '23514';
  end if;
  if nullif(p ->> 'tax_code', '') is not null then
    select rate into v_tax from public.tax_rates where code = p ->> 'tax_code';
    if not found then raise exception 'Impuesto no válido.' using errcode = '23514'; end if;
  end if;

  if v_id is null then
    insert into public.vendor_bills (folio, vendor_id, invoice_date, currency_code)
    values (private.next_number('gasto')::text, v_vendor, (p ->> 'invoice_date')::date, v_cur)
    returning id into v_id;
  end if;
  delete from public.vendor_bill_lines where bill_id = v_id;
  for v_item in select * from jsonb_array_elements(p -> 'lines') loop
    if coalesce(nullif(v_item ->> 'qty', '')::numeric, 0) <= 0 then raise exception 'Cantidad inválida en un renglón.' using errcode = '23514'; end if;
    v_pos := v_pos + 1;
    v_line := round((v_item ->> 'qty')::numeric * coalesce(nullif(v_item ->> 'unit_price', '')::numeric, 0), 2);
    insert into public.vendor_bill_lines (bill_id, position, account_name, service, description, qty, unit_code, unit_price, line_total, taxable)
    values (v_id, v_pos, left(nullif(trim(v_item ->> 'account_name'), ''), 120), left(nullif(trim(v_item ->> 'service'), ''), 120),
            left(nullif(trim(v_item ->> 'description'), ''), 500), (v_item ->> 'qty')::numeric, nullif(v_item ->> 'unit_code', ''),
            coalesce(nullif(v_item ->> 'unit_price', '')::numeric, 0), v_line, coalesce((v_item ->> 'taxable')::boolean, true));
    v_sub := v_sub + v_line;
    if coalesce((v_item ->> 'taxable')::boolean, true) then v_taxable := v_taxable + v_line; end if;
  end loop;
  if v_tariff > round(v_sub * v_rate, 2) then
    raise exception 'La parte «por arancel» no puede ser mayor que el subtotal en pesos.' using errcode = '23514';
  end if;

  update public.vendor_bills set
    bill_kind = coalesce(nullif(p ->> 'bill_kind', ''), bill_kind),
    vendor_id = v_vendor,
    warehouse_id = nullif(p ->> 'warehouse_id', '')::uuid,
    invoice_number = left(nullif(trim(p ->> 'invoice_number'), ''), 60),
    invoice_date = (p ->> 'invoice_date')::date,
    due_date = nullif(p ->> 'due_date', '')::date,
    payment_terms_code = p ->> 'payment_terms_code',
    tax_code = nullif(p ->> 'tax_code', ''),
    currency_code = v_cur,
    exchange_rate = v_rate,
    sipl_id = v_sipl,
    sales_order_id = v_so,
    alloc_by_tariff = case when v_sipl is null then 0 else v_tariff end,
    hold_payment = coalesce((p ->> 'hold_payment')::boolean, false),
    hold_reason = left(nullif(trim(p ->> 'hold_reason'), ''), 500),
    printed_notes = left(nullif(trim(p ->> 'printed_notes'), ''), 2000),
    internal_notes = left(nullif(trim(p ->> 'internal_notes'), ''), 2000),
    subtotal = round(v_sub, 2),
    tax_total = round(v_taxable * v_tax, 2),
    total = round(v_sub + v_taxable * v_tax, 2),
    updated_at = now(), updated_by = auth.uid()
  where id = v_id;

  -- Recalcular el costo de las placas de la SIPL anterior y de la nueva (si ya se recibieron).
  if v_old.sipl_id is not null and v_old.sipl_id is distinct from v_sipl then perform private.erp_sipl_apply_landed(v_old.sipl_id); end if;
  if v_sipl is not null then perform private.erp_sipl_apply_landed(v_sipl); end if;
  return v_id;
end $$;

create or replace function public.erp_bill_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_b public.vendor_bills;
begin
  if not ((select private.has_permission('erp.landed_cost.manage')) or (select private.has_permission('erp.purchasing.manage'))
          or (select private.has_permission('finance.payables.manage'))) then
    raise exception 'No tienes permiso para cancelar facturas de gasto.' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  select * into v_b from public.vendor_bills where id = p_id for update;
  if not found then raise exception 'La factura no existe.' using errcode = '23503'; end if;
  if v_b.status <> 'abierta' then raise exception 'La factura ya está cancelada.' using errcode = '23514'; end if;
  update public.vendor_bills set status = 'cancelada', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = left(trim(p_reason), 500), updated_at = now(), updated_by = auth.uid()
   where id = p_id;
  if v_b.sipl_id is not null then perform private.erp_sipl_apply_landed(v_b.sipl_id); end if;
end $$;
revoke all on function public.erp_bill_save(uuid, jsonb) from public, anon;
revoke all on function public.erp_bill_cancel(uuid, text) from public, anon;
grant execute on function public.erp_bill_save(uuid, jsonb) to authenticated;
grant execute on function public.erp_bill_cancel(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Recibir la SIPL: el costo entra en pesos con el reparto de SPS (FOB neto + gastos)
-- ---------------------------------------------------------------------------
create or replace function public.erp_sipl_receive(p_sipl uuid, p jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_s public.supplier_invoices;
  v_u record;
  v_over jsonb;
  v_wh uuid;
  v_count int := 0;
  v_po uuid;
  v_pending boolean;
begin
  if not (select private.has_permission('erp.inventory.manage')) then raise exception 'La recepción la registra Almacén.' using errcode = '42501'; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status <> 'capturada' then raise exception 'La SIPL ya está %.', v_s.status using errcode = '23514'; end if;
  if v_s.currency_code <> 'MXN' and coalesce(v_s.exchange_rate, 0) <= 0 then
    raise exception 'Falta el tipo de cambio de la SIPL: Compras debe capturarlo antes de recibir.' using errcode = '23514';
  end if;
  v_wh := coalesce(nullif(p ->> 'warehouse_id', '')::uuid, v_s.warehouse_id);
  if v_wh is null then raise exception 'Elige el almacén que recibe.' using errcode = '23514'; end if;

  for v_u in select su.id from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id
              where l.sipl_id = p_sipl and su.logistics_status = 'en_transito' order by su.serial loop
    select e into v_over from jsonb_array_elements(coalesce(p -> 'slabs', '[]'::jsonb)) e where e ->> 'id' = v_u.id::text limit 1;
    perform public.erp_receive_stock_unit(v_u.id, jsonb_build_object(
      'warehouse_id', v_wh,
      'location_id', coalesce(v_over ->> 'location_id', p ->> 'location_id'),
      'received_on', coalesce(nullif(p ->> 'received_on', ''), current_date::text),
      'length_cm', v_over ->> 'length_cm', 'width_cm', v_over ->> 'width_cm', 'qty', v_over ->> 'qty',
      'condition', coalesce(v_over ->> 'condition', p ->> 'condition', 'buena'),
      'reference', 'SIPL ' || v_s.folio));
    v_count := v_count + 1;
  end loop;

  update public.supplier_invoices set status = 'recibida', received_on = coalesce(nullif(p ->> 'received_on', '')::date, current_date),
         received_at = now(), received_by = auth.uid(), warehouse_id = v_wh, updated_at = now()
   where id = p_sipl;

  -- Costo de cada placa: FOB neto (facturado ÷ recibido) en pesos + gastos ya capturados.
  perform private.erp_sipl_apply_landed(p_sipl);

  v_po := v_s.po_id;
  select exists (
    select 1 from public.purchase_order_lines pl
     where pl.po_id = v_po and pl.line_kind = 'producto'
       and pl.qty > coalesce((
         select sum(coalesce(m.qty, sl.billed_qty))
           from public.supplier_invoice_lines sl
           join public.supplier_invoices si on si.id = sl.sipl_id and si.status = 'recibida'
           left join lateral (
             select sum(coalesce(rc.qty, rc.area_m2)) qty from public.stock_units su
               join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
              where su.supplier_invoice_line_id = sl.id) m on true
          where sl.po_line_id = pl.id), 0) * 1.0001
  ) into v_pending;
  update public.purchase_orders set status = case when v_pending then 'parcial' else 'recibida' end, updated_at = now()
   where id = v_po and status in ('emitida', 'parcial');
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- 6) Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_module_items set label = 'Gastos por embarque (facturas de flete ligadas a la SIPL, como SPS)', done = true, updated_at = now()
 where module_code = 'costo_aterrizado' and label = 'Gastos por embarque';
update public.erp_module_items set label = 'Regla de reparto (como SPS: por cantidad recibida o por arancel)', done = true, updated_at = now()
 where module_code = 'costo_aterrizado' and label = 'Regla de reparto';
update public.erp_module_items set done = true, updated_at = now()
 where module_code = 'costo_aterrizado' and label = 'Recalcular con gastos tardíos';
update public.erp_modules set status = 'pruebas', updated_at = now() where code = 'costo_aterrizado' and status in ('pendiente', 'construccion');
