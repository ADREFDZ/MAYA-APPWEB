-- Compras con control (parte 2b): tipos de gasto de importación.
--
-- Cada renglón de una factura de flete o gasto lleva su tipo. El tipo dice:
--   * si va al costo aterrizado de las placas o no (el IVA de importación NO: se acredita en 1104-002);
--   * cómo se reparte: por m² recibido (flete, maniobras, agente) o por valor (IGI, DTA, seguro).
-- El reparto sigue siendo el de SPS: «por cantidad» y «por arancel» (alloc_by_tariff). Con tipos, la parte «por
-- arancel» ya no se captura a mano: es la suma de los renglones «por valor». Sin tipos, todo sigue como antes.

create table if not exists public.import_expense_types (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null check (char_length(trim(name)) between 2 and 80),
  at_cost boolean not null default true,
  allocation text check (allocation in ('m2', 'valor')),
  position int not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) default auth.uid(),
  check ((at_cost and allocation is not null) or (not at_cost and allocation is null))
);
alter table public.import_expense_types enable row level security;
drop policy if exists import_expense_types_select on public.import_expense_types;
create policy import_expense_types_select on public.import_expense_types for select to authenticated using (true);
grant select on public.import_expense_types to authenticated;

insert into public.import_expense_types (code, name, at_cost, allocation, position) values
  ('flete_maritimo', 'Flete marítimo', true, 'm2', 10),
  ('flete_terrestre', 'Flete terrestre', true, 'm2', 20),
  ('agente_aduanal', 'Agente aduanal y maniobras', true, 'm2', 30),
  ('impuestos_importacion', 'Impuestos de importación (IGI, DTA)', true, 'valor', 40),
  ('seguro', 'Seguro', true, 'valor', 50),
  ('iva_importacion', 'IVA de importación', false, null, 60)
on conflict (code) do nothing;

alter table public.vendor_bill_lines add column if not exists expense_type_code text references public.import_expense_types(code);
grant select (expense_type_code) on public.vendor_bill_lines to authenticated;
-- Lo que la factura trae y NO va al costo (IVA de importación), en la moneda de la factura.
alter table public.vendor_bills add column if not exists non_cost numeric not null default 0 check (non_cost >= 0);

create or replace function public.erp_expense_types_save(p jsonb)
returns void language plpgsql security definer set search_path to '' as $$
declare v jsonb; v_code text; v_pos int := 0;
begin
  if not ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))
          or (select private.has_permission('erp.landed_cost.manage'))) then
    raise exception 'Los tipos de gasto los cambia Configuración o Costos.' using errcode = '42501';
  end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 40 then raise exception 'Lista inválida.' using errcode = '23514'; end if;
  for v in select * from jsonb_array_elements(p) loop
    v_pos := v_pos + 10;
    if char_length(trim(coalesce(v ->> 'name', ''))) < 2 then raise exception 'Cada tipo necesita nombre.' using errcode = '23514'; end if;
    v_code := nullif(v ->> 'code', '');
    if v_code is null then
      v_code := left(regexp_replace(lower(translate(trim(v ->> 'name'), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z0-9]+', '_', 'g'), 40);
      v_code := regexp_replace(regexp_replace(v_code, '^_+|_+$', '', 'g'), '^([^a-z])', 't_\1');
      while exists (select 1 from public.import_expense_types where code = v_code) loop v_code := left(v_code, 36) || '_' || (floor(random() * 900) + 100)::int; end loop;
    end if;
    insert into public.import_expense_types (code, name, at_cost, allocation, position, is_active, updated_at, updated_by)
    values (v_code, trim(v ->> 'name'), coalesce((v ->> 'at_cost')::boolean, true),
            case when coalesce((v ->> 'at_cost')::boolean, true) then coalesce(nullif(v ->> 'allocation', ''), 'm2') end,
            v_pos, coalesce((v ->> 'is_active')::boolean, true), now(), auth.uid())
    on conflict (code) do update set name = excluded.name, at_cost = excluded.at_cost, allocation = excluded.allocation,
      position = excluded.position, is_active = excluded.is_active, updated_at = now(), updated_by = auth.uid();
  end loop;
end $$;
revoke all on function public.erp_expense_types_save(jsonb) from public, anon;
grant execute on function public.erp_expense_types_save(jsonb) to authenticated;

-- ------------------------------------------------------------------ guardar la factura con tipos
create or replace function public.erp_bill_save(p_id uuid, p jsonb)
 returns uuid language plpgsql security definer set search_path to '' as $function$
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
  v_type public.import_expense_types;
  v_typed boolean := false;
  v_by_value numeric := 0;
  v_non_cost numeric := 0;
  v_is_taxable boolean;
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
    v_type := null;
    if nullif(v_item ->> 'expense_type_code', '') is not null then
      select * into v_type from public.import_expense_types where code = v_item ->> 'expense_type_code';
      if not found then raise exception 'Tipo de gasto inválido.' using errcode = '23514'; end if;
      v_typed := true;
    end if;
    -- El IVA de importación (no va al costo) no lleva IVA encima.
    v_is_taxable := coalesce((v_item ->> 'taxable')::boolean, true) and coalesce(v_type.at_cost, true);
    insert into public.vendor_bill_lines (bill_id, position, account_name, service, description, qty, unit_code, unit_price, line_total, taxable, expense_type_code)
    values (v_id, v_pos, left(nullif(trim(v_item ->> 'account_name'), ''), 120), left(nullif(trim(v_item ->> 'service'), ''), 120),
            left(nullif(trim(v_item ->> 'description'), ''), 500), (v_item ->> 'qty')::numeric, nullif(v_item ->> 'unit_code', ''),
            coalesce(nullif(v_item ->> 'unit_price', '')::numeric, 0), v_line, v_is_taxable, v_type.code);
    v_sub := v_sub + v_line;
    if v_is_taxable then v_taxable := v_taxable + v_line; end if;
    if v_type.code is not null and not v_type.at_cost then v_non_cost := v_non_cost + v_line; end if;
    if v_type.code is not null and v_type.at_cost and v_type.allocation = 'valor' then v_by_value := v_by_value + v_line; end if;
  end loop;
  -- Con tipos, la parte «por arancel» (MXN) es la suma de los renglones que se reparten por valor.
  if v_typed then v_tariff := round(v_by_value * v_rate, 2); end if;
  if v_tariff > round((v_sub - v_non_cost) * v_rate, 2) then
    raise exception 'La parte «por arancel» no puede ser mayor que lo que va al costo, en pesos.' using errcode = '23514';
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
    non_cost = round(v_non_cost, 2),
    hold_payment = coalesce((p ->> 'hold_payment')::boolean, false),
    hold_reason = left(nullif(trim(p ->> 'hold_reason'), ''), 500),
    printed_notes = left(nullif(trim(p ->> 'printed_notes'), ''), 2000),
    internal_notes = left(nullif(trim(p ->> 'internal_notes'), ''), 2000),
    subtotal = round(v_sub, 2),
    tax_total = round(v_taxable * v_tax, 2),
    total = round(v_sub + v_taxable * v_tax, 2),
    updated_at = now(), updated_by = auth.uid()
  where id = v_id;

  if v_old.sipl_id is not null and v_old.sipl_id is distinct from v_sipl then perform private.erp_sipl_apply_landed(v_old.sipl_id); end if;
  if v_sipl is not null then perform private.erp_sipl_apply_landed(v_sipl); end if;
  return v_id;
end $function$;

-- ------------------------------------------------------------------ costo aterrizado sin lo que no va al costo
create or replace function private.erp_sipl_landed_lines(p_sipl uuid)
 returns table(line_id uuid, product_id uuid, description text, unit_code text, billed_qty numeric, unit_cost numeric, received_qty numeric, fob_ext numeric, net_unit numeric, by_qty numeric, by_tariff numeric, freight numeric, unit_freight numeric, unit_landed numeric, landed_ext numeric)
 language plpgsql stable security definer set search_path to '' as $function$
declare
  v_s public.supplier_invoices;
  v_rate numeric;
  v_qty_pool numeric;
  v_tariff_pool numeric;
begin
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found then return; end if;
  v_rate := case when v_s.currency_code = 'MXN' then 1 else coalesce(v_s.exchange_rate, 0) end;
  -- Gastos «por cantidad»: facturas vigentes (en MXN, sin IVA, sin lo que no va al costo y menos su parte por
  -- arancel) + cargos de la SIPL.
  select coalesce(sum((b.subtotal - b.non_cost) * b.exchange_rate - b.alloc_by_tariff), 0), coalesce(sum(b.alloc_by_tariff), 0)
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
end $function$;

create or replace function public.erp_sipl_landed(p_sipl uuid)
 returns jsonb language plpgsql stable security definer set search_path to '' as $function$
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
        'by_qty', round((b.subtotal - b.non_cost) * b.exchange_rate - b.alloc_by_tariff, 2), 'by_tariff', b.alloc_by_tariff,
        'extended', round((b.subtotal - b.non_cost) * b.exchange_rate, 2),
        'non_cost', round(b.non_cost * b.exchange_rate, 2)) order by coalesce(a.trade_name, a.legal_name), b.invoice_date)
      from public.vendor_bills b join public.accounts a on a.id = b.vendor_id
     where b.sipl_id = p_sipl and b.status = 'abierta'), '[]'::jsonb),
    'other_charges', round(coalesce((select sum(l.billed_qty * l.unit_cost) from public.supplier_invoice_lines l
                                     where l.sipl_id = p_sipl and l.line_kind = 'cargo'), 0) * v_rate, 2),
    'lines', coalesce((select jsonb_agg(to_jsonb(x)) from private.erp_sipl_landed_lines(p_sipl) x), '[]'::jsonb));
end $function$;

-- ------------------------------------------------------------------ póliza C4: lo que no va al costo se acredita
alter table public.acc_rule_lines drop constraint if exists acc_rule_lines_amount_key_check;
alter table public.acc_rule_lines add constraint acc_rule_lines_amount_key_check
  check (amount_key in ('total', 'base', 'iva', 'descuento', 'costo', 'gastos', 'base_aplicada', 'iva_aplicado', 'total_aplicado',
                        'utilidad_cambiaria', 'perdida_cambiaria', 'no_costo'));
insert into public.acc_rule_lines (rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
select 'C4', coalesce((select max(position) from public.acc_rule_lines where rule_code = 'C4'), 0) + 1, 'cargo', '1104-002-000', null, 'no_costo', 'ninguno', 'documento'
 where not exists (select 1 from public.acc_rule_lines where rule_code = 'C4' and amount_key = 'no_costo');

create or replace function private.acc_sync_bill(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $function$
declare b public.vendor_bills; v_sup text; v_sipl text;
begin
  select * into b from public.vendor_bills where id = p_id;
  if not found then return; end if;
  select a.legal_name into v_sup from public.accounts a where a.id = b.vendor_id;
  select folio into v_sipl from public.supplier_invoices where id = b.sipl_id;
  -- Solo los gastos ligados a una SIPL se capitalizan; lo que no va al costo (IVA de importación) se acredita.
  perform private.acc_sync('C4', coalesce(b.invoice_date, b.created_at::date), 'factura_servicio', b.id,
    left('Gasto ' || b.folio || coalesce(' · ' || b.invoice_number, '') || coalesce(' · SIPL ' || v_sipl, '') || coalesce(' · ' || v_sup, ''), 200),
    case when b.status = 'abierta' and b.sipl_id is not null
         then jsonb_build_object('total', round(b.total, 2), 'base', round(b.subtotal - b.non_cost, 2), 'iva', round(b.tax_total, 2),
                                 'no_costo', round(b.non_cost, 2)) end,
    jsonb_build_object('proveedor', jsonb_build_object('id', b.vendor_id, 'label', v_sup), 'sipl', jsonb_build_object('id', b.sipl_id, 'label', v_sipl)),
    b.currency_code, coalesce(nullif(b.exchange_rate, 0), private.acc_fx(b.currency_code, coalesce(b.invoice_date, b.created_at::date))),
    null, null, null, null, b.cancelled_at::date);
end $function$;
