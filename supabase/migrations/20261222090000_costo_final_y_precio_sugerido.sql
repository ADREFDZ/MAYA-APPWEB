-- ADR-116 · Costo final por fracción y precio sugerido.
--
-- 1. Fracciones arancelarias (catálogo con la tasa de IGI). Cada producto lleva la suya y cada renglón de la SIPL
--    la puede corregir (también la tasa, p. ej. 0 % por tratado con el origen).
-- 2. Tipo de gasto nuevo «IGI (por fracción)»: su parte se reparte entre los materiales de la SIPL por
--    valor × tasa de su fracción (si ninguna tiene tasa, por valor). DTA y prevalidación siguen «por valor».
--    Con una sola tasa el resultado es igual al «por arancel» de SPS.
-- 3. Márgenes en sales_settings (mínimo importado/nacional, lista sugerida, comisión).
-- 4. Funciones: costo final y precios por producto (solo quien ve costos) y revisión de precio mínimo para la
--    cotización (el vendedor solo recibe «debajo del mínimo», sin cifras).

-- ---------------------------------------------------------------- 1. fracciones
create table if not exists public.tariff_fractions (
  code text primary key check (code ~ '^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{2})?$'),
  description text not null check (char_length(description) between 2 and 160),
  igi_rate numeric(7,4) not null default 0 check (igi_rate >= 0 and igi_rate <= 1),
  position int not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.tariff_fractions enable row level security;
drop policy if exists tariff_fractions_select on public.tariff_fractions;
create policy tariff_fractions_select on public.tariff_fractions for select to authenticated using (true);
drop trigger if exists tariff_fractions_audit on public.tariff_fractions;
create trigger tariff_fractions_audit after insert or update or delete on public.tariff_fractions for each row execute function private.audit_row();

alter table public.products add column if not exists tariff_code text references public.tariff_fractions(code) on update cascade;
alter table public.supplier_invoice_lines add column if not exists tariff_code text references public.tariff_fractions(code) on update cascade;
alter table public.supplier_invoice_lines add column if not exists igi_rate numeric(7,4) check (igi_rate is null or (igi_rate >= 0 and igi_rate <= 1));
create index if not exists products_tariff_code_idx on public.products (tariff_code);
create index if not exists supplier_invoice_lines_tariff_code_idx on public.supplier_invoice_lines (tariff_code);

create or replace function public.erp_tariff_fractions_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v jsonb; v_pos int := 0; v_code text;
begin
  if not ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))
          or (select private.has_permission('erp.landed_cost.manage')) or (select private.has_permission('erp.purchasing.manage'))) then
    raise exception 'Las fracciones las cambia Configuración, Compras o Costos.' using errcode = '42501';
  end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 200 then raise exception 'Lista inválida.' using errcode = '23514'; end if;
  for v in select * from jsonb_array_elements(p) loop
    v_pos := v_pos + 10;
    v_code := trim(coalesce(v ->> 'code', ''));
    if v_code !~ '^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{2})?$' then
      raise exception 'La fracción «%» no es válida: escríbela como 6802.91.01.', v_code using errcode = '23514';
    end if;
    if char_length(trim(coalesce(v ->> 'description', ''))) < 2 then raise exception 'Cada fracción necesita descripción.' using errcode = '23514'; end if;
    if coalesce(nullif(v ->> 'igi_rate', '')::numeric, -1) not between 0 and 1 then raise exception 'La tasa de IGI va de 0 a 100 por ciento.' using errcode = '23514'; end if;
    insert into public.tariff_fractions (code, description, igi_rate, position, is_active, updated_at, updated_by)
    values (v_code, left(trim(v ->> 'description'), 160), (v ->> 'igi_rate')::numeric, v_pos, coalesce((v ->> 'is_active')::boolean, true), now(), auth.uid())
    on conflict (code) do update set description = excluded.description, igi_rate = excluded.igi_rate, position = excluded.position,
      is_active = excluded.is_active, updated_at = now(), updated_by = auth.uid();
  end loop;
end $$;
revoke all on function public.erp_tariff_fractions_save(jsonb) from public, anon;
grant execute on function public.erp_tariff_fractions_save(jsonb) to authenticated;

-- ---------------------------------------------------------------- 2. tipo de gasto IGI
alter table public.import_expense_types drop constraint if exists import_expense_types_allocation_check;
alter table public.import_expense_types add constraint import_expense_types_allocation_check check (allocation in ('m2', 'valor', 'igi'));
insert into public.import_expense_types (code, name, at_cost, allocation, position)
values ('igi', 'IGI (por fracción)', true, 'igi', 35)
on conflict (code) do nothing;
-- El tipo de siempre se queda con lo que va por valor (DTA y prevalidación), si nadie lo había renombrado.
update public.import_expense_types set name = 'DTA y prevalidación'
 where code = 'impuestos_importacion' and name = 'Impuestos de importación (IGI, DTA)';

alter table public.vendor_bills add column if not exists alloc_by_igi numeric(14,2) not null default 0 check (alloc_by_igi >= 0);

create or replace function public.erp_bill_save(p_id uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_by_igi numeric := 0;
  v_igi numeric := 0;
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
    if v_type.code is not null and v_type.at_cost and v_type.allocation = 'igi' then v_by_igi := v_by_igi + v_line; end if;
  end loop;
  -- Con tipos, la parte «por arancel» (MXN) es la suma de los renglones que se reparten por valor.
  -- El IGI (ADR-116) va aparte: se reparte por valor × la tasa de la fracción de cada renglón de la SIPL.
  if v_typed then v_tariff := round(v_by_value * v_rate, 2); v_igi := round(v_by_igi * v_rate, 2); end if;
  if v_tariff + v_igi > round((v_sub - v_non_cost) * v_rate, 2) then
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
    alloc_by_igi = case when v_sipl is null then 0 else v_igi end,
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
end $function$
;

-- ---------------------------------------------------------------- costo aterrizado con IGI por fracción
drop function if exists private.erp_sipl_landed_lines(uuid);
create function private.erp_sipl_landed_lines(p_sipl uuid)
returns table(line_id uuid, product_id uuid, description text, unit_code text, billed_qty numeric, unit_cost numeric, received_qty numeric,
              fob_ext numeric, net_unit numeric, by_qty numeric, by_tariff numeric, freight numeric, unit_freight numeric,
              unit_landed numeric, landed_ext numeric, by_igi numeric, tariff_code text, igi_rate numeric)
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_s public.supplier_invoices;
  v_rate numeric;
  v_qty_pool numeric;
  v_tariff_pool numeric;
  v_igi_pool numeric;
begin
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found then return; end if;
  v_rate := case when v_s.currency_code = 'MXN' then 1 else coalesce(v_s.exchange_rate, 0) end;
  -- Gastos «por cantidad»: facturas vigentes (en MXN, sin IVA, sin lo que no va al costo y menos su parte por
  -- arancel y por IGI) + cargos de la SIPL.
  select coalesce(sum((b.subtotal - b.non_cost) * b.exchange_rate - b.alloc_by_tariff - b.alloc_by_igi), 0),
         coalesce(sum(b.alloc_by_tariff), 0), coalesce(sum(b.alloc_by_igi), 0)
    into v_qty_pool, v_tariff_pool, v_igi_pool
    from public.vendor_bills b where b.sipl_id = p_sipl and b.status = 'abierta';
  v_qty_pool := v_qty_pool + coalesce((select sum(l.billed_qty * l.unit_cost) from public.supplier_invoice_lines l
                                        where l.sipl_id = p_sipl and l.line_kind = 'cargo'), 0) * v_rate;

  return query
  with base as (
    select l.id, l.product_id, l.description, l.unit_code, l.billed_qty, l.unit_cost, l.position as pos,
           coalesce(l.tariff_code, p.tariff_code) as tcode,
           coalesce(l.igi_rate, f.igi_rate, 0)::numeric as trate,
           (l.billed_qty * l.unit_cost * v_rate)::numeric as fob,
           coalesce((select sum(coalesce(rc.qty, rc.area_m2, pl.qty, pl.area_m2))
                       from public.stock_units su
                       left join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
                       left join public.stock_unit_measures pl on pl.stock_unit_id = su.id and pl.stage = 'packing_list'
                      where su.supplier_invoice_line_id = l.id), 0)::numeric as units_qty,
           exists (select 1 from public.stock_units su where su.supplier_invoice_line_id = l.id) as has_units
      from public.supplier_invoice_lines l
      left join public.products p on p.id = l.product_id
      left join public.tariff_fractions f on f.code = coalesce(l.tariff_code, p.tariff_code)
     where l.sipl_id = p_sipl and l.line_kind = 'producto'
  ), q as (
    select b.*, case when b.has_units then b.units_qty else b.billed_qty end as rq from base b
  ), t as (
    select coalesce(sum(rq), 0) as sum_q, coalesce(sum(fob) filter (where rq > 0), 0) as sum_fob,
           coalesce(sum(fob * trate) filter (where rq > 0), 0) as sum_w,
           case when coalesce(sum(rq), 0) > 0 then round(v_qty_pool / sum(rq), 2) else 0 end as rate2,
           (select max(pos) from q where rq > 0) as last_pos
      from q
  ), r as (
    -- Como SPS: gasto por unidad redondeado a centavos y el residuo de redondeo al último renglón.
    select q.*, t.sum_fob,
           case when q.rq <= 0 then 0
                when q.pos = t.last_pos then v_qty_pool - coalesce((select sum(t.rate2 * q2.rq) from q q2 where q2.rq > 0 and q2.pos <> t.last_pos), 0)
                else t.rate2 * q.rq end as bq,
           case when t.sum_fob > 0 and q.rq > 0 then v_tariff_pool * q.fob / t.sum_fob else 0 end as bt,
           -- IGI: por valor × tasa de la fracción; si ningún renglón tiene tasa, por valor (no se pierde el gasto).
           case when q.rq <= 0 then 0
                when t.sum_w > 0 then v_igi_pool * q.fob * q.trate / t.sum_w
                when t.sum_fob > 0 then v_igi_pool * q.fob / t.sum_fob
                else 0 end as bi
      from q cross join t
  )
  select r.id, r.product_id, r.description, r.unit_code, r.billed_qty, r.unit_cost, r.rq, round(r.fob, 2),
         case when r.rq > 0 then r.fob / r.rq end,
         round(r.bq, 2), round(r.bt, 2), round(r.bq + r.bt + r.bi, 2),
         case when r.rq > 0 then (r.bq + r.bt + r.bi) / r.rq end,
         case when r.rq > 0 then (r.fob + r.bq + r.bt + r.bi) / r.rq end,
         round(r.fob + r.bq + r.bt + r.bi, 2),
         round(r.bi, 2), r.tcode, r.trate
    from r
   order by r.pos;
end $$;
revoke all on function private.erp_sipl_landed_lines(uuid) from public, anon, authenticated;

create or replace function public.erp_sipl_landed(p_sipl uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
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
        'by_qty', round((b.subtotal - b.non_cost) * b.exchange_rate - b.alloc_by_tariff - b.alloc_by_igi, 2), 'by_tariff', b.alloc_by_tariff,
        'by_igi', b.alloc_by_igi,
        'extended', round((b.subtotal - b.non_cost) * b.exchange_rate, 2),
        'non_cost', round(b.non_cost * b.exchange_rate, 2)) order by coalesce(a.trade_name, a.legal_name), b.invoice_date)
      from public.vendor_bills b join public.accounts a on a.id = b.vendor_id
     where b.sipl_id = p_sipl and b.status = 'abierta'), '[]'::jsonb),
    'other_charges', round(coalesce((select sum(l.billed_qty * l.unit_cost) from public.supplier_invoice_lines l
                                     where l.sipl_id = p_sipl and l.line_kind = 'cargo'), 0) * v_rate, 2),
    'lines', coalesce((select jsonb_agg(to_jsonb(x)) from private.erp_sipl_landed_lines(p_sipl) x), '[]'::jsonb));
end $$;

-- Fracción y tasa de un renglón de la SIPL (la tasa vacía = la de la fracción). Recalcula el costo si ya se recibió.
create or replace function public.erp_sipl_line_tariff(p_line uuid, p_code text, p_rate numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_l public.supplier_invoice_lines; v_status text;
begin
  if not ((select private.has_permission('erp.landed_cost.manage')) or (select private.has_permission('erp.purchasing.manage'))) then
    raise exception 'La fracción la cambia Compras o Costos.' using errcode = '42501';
  end if;
  select * into v_l from public.supplier_invoice_lines where id = p_line and line_kind = 'producto';
  if not found then raise exception 'El renglón no existe.' using errcode = '23503'; end if;
  select status into v_status from public.supplier_invoices where id = v_l.sipl_id;
  if v_status = 'cancelada' then raise exception 'La SIPL está cancelada.' using errcode = '23514'; end if;
  if nullif(p_code, '') is not null and not exists (select 1 from public.tariff_fractions where code = p_code) then
    raise exception 'Elige una fracción del catálogo.' using errcode = '23514';
  end if;
  if p_rate is not null and (p_rate < 0 or p_rate > 1) then raise exception 'La tasa de IGI va de 0 a 100 por ciento.' using errcode = '23514'; end if;
  update public.supplier_invoice_lines set tariff_code = nullif(p_code, ''), igi_rate = p_rate where id = p_line;
  perform private.erp_sipl_apply_landed(v_l.sipl_id);
end $$;
revoke all on function public.erp_sipl_line_tariff(uuid, text, numeric) from public, anon;
grant execute on function public.erp_sipl_line_tariff(uuid, text, numeric) to authenticated;

-- ---------------------------------------------------------------- 3. márgenes
alter table public.sales_settings add column if not exists min_margin_imported numeric(5,4) not null default 0.30 check (min_margin_imported >= 0 and min_margin_imported < 1);
alter table public.sales_settings add column if not exists min_margin_national numeric(5,4) not null default 0.20 check (min_margin_national >= 0 and min_margin_national < 1);
alter table public.sales_settings add column if not exists list_margin numeric(5,4) not null default 0.50 check (list_margin >= 0 and list_margin < 1);
alter table public.sales_settings add column if not exists commission_pct numeric(5,4) not null default 0.10 check (commission_pct >= 0 and commission_pct <= 1);

-- ---------------------------------------------------------------- 4. costo final y precios
-- Costo final por unidad del producto (MXN): promedio ponderado por cantidad de sus placas en existencia; si no hay,
-- el de la última placa con costo. Sin permiso no se llama (es privada).
create or replace function private.erp_product_pricing(p_ids uuid[])
returns table(product_id uuid, cost numeric, basis text, slabs int, qty numeric, is_national boolean,
              min_margin numeric, min_price numeric, suggested_price numeric)
language sql
stable security definer
set search_path = ''
as $$
  with cfg as (
    select coalesce(min_margin_imported, 0.30) mi, coalesce(min_margin_national, 0.20) mn, coalesce(list_margin, 0.50) ml
      from public.sales_settings limit 1
  ), cfg1 as (
    select coalesce((select mi from cfg), 0.30) mi, coalesce((select mn from cfg), 0.20) mn, coalesce((select ml from cfg), 0.50) ml
  ), stock as (
    select su.product_id,
           sum(c.landed_cost * w.q) / nullif(sum(w.q), 0) as cost, count(*)::int as slabs, sum(w.q) as qty
      from public.stock_units su
      join public.stock_unit_costs c on c.stock_unit_id = su.id and c.currency_code = 'MXN' and c.landed_cost > 0
      cross join lateral (
        select coalesce((select coalesce(m.qty, m.area_m2) from public.stock_unit_measures m where m.stock_unit_id = su.id and m.stage = 'recibida' limit 1),
                        (select coalesce(m.qty, m.area_m2) from public.stock_unit_measures m where m.stock_unit_id = su.id and m.stage = 'packing_list' limit 1),
                        su.area_m2, 1)::numeric as q
      ) w
     where su.status in ('disponible', 'apartada', 'asignada') and su.logistics_status = 'recibida'
       and (p_ids is null or su.product_id = any(p_ids))
     group by su.product_id
  ), last_cost as (
    select distinct on (su.product_id) su.product_id, c.landed_cost as cost
      from public.stock_units su
      join public.stock_unit_costs c on c.stock_unit_id = su.id and c.currency_code = 'MXN' and c.landed_cost > 0
     where (p_ids is null or su.product_id = any(p_ids))
     order by su.product_id, c.updated_at desc
  )
  select p.id,
         round(coalesce(s.cost, l.cost), 4),
         case when s.cost is not null then 'existencia' when l.cost is not null then 'ultimo' end,
         coalesce(s.slabs, 0), coalesce(s.qty, 0),
         coalesce(p.origin, '') in ('México', 'Mexico'),
         case when coalesce(p.origin, '') in ('México', 'Mexico') then cfg1.mn else cfg1.mi end,
         round(coalesce(s.cost, l.cost) / (1 - case when coalesce(p.origin, '') in ('México', 'Mexico') then cfg1.mn else cfg1.mi end), 2),
         round(coalesce(s.cost, l.cost) / (1 - cfg1.ml), 2)
    from public.products p
    cross join cfg1
    left join stock s on s.product_id = p.id
    left join last_cost l on l.product_id = p.id
   where (p_ids is null or p.id = any(p_ids)) and coalesce(s.cost, l.cost) is not null;
$$;
revoke all on function private.erp_product_pricing(uuid[]) from public, anon, authenticated;

create or replace function public.erp_product_pricing(p_ids uuid[] default null)
returns table(product_id uuid, cost numeric, basis text, slabs int, qty numeric, is_national boolean,
              min_margin numeric, min_price numeric, suggested_price numeric)
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if not private.can_read_purchase_costs() then
    raise exception 'Los costos solo los ve quien tiene permiso.' using errcode = '42501';
  end if;
  return query select * from private.erp_product_pricing(p_ids);
end $$;
revoke all on function public.erp_product_pricing(uuid[]) from public, anon;
grant execute on function public.erp_product_pricing(uuid[]) to authenticated;

-- Revisión del precio mínimo en una cotización. p_items: [{key, product_id, price}] con el precio neto (con descuento)
-- en la moneda de la cotización. El vendedor recibe solo «below»; quien ve costos, también costo y mínimo.
create or replace function public.erp_price_floor_check(p_currency text, p_items jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_costs boolean := private.can_read_purchase_costs();
  v_fx numeric := 1;
  v_ids uuid[];
begin
  if not ((select private.has_permission('erp.orders.read')) or (select private.has_permission('erp.orders.manage'))
          or (select private.has_permission('crm.deals.read')) or (select private.has_permission('crm.deals.read_own'))) then
    raise exception 'Sin permiso.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 300 then raise exception 'Lista inválida.' using errcode = '23514'; end if;
  if p_currency not in ('MXN', 'USD') then raise exception 'Moneda inválida.' using errcode = '23514'; end if;
  if p_currency = 'USD' then
    select rate into v_fx from public.exchange_rates where currency_code = 'USD' and base_currency_code = 'MXN' order by rate_date desc limit 1;
    if coalesce(v_fx, 0) <= 0 then return jsonb_build_object('fx', null, 'items', '[]'::jsonb, 'costs', v_costs); end if;
  end if;
  select array_agg(distinct (x ->> 'product_id')::uuid) into v_ids
    from jsonb_array_elements(p_items) x where nullif(x ->> 'product_id', '') is not null;
  return jsonb_build_object(
    'fx', case when p_currency = 'USD' then v_fx end,
    'costs', v_costs,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'key', x ->> 'key',
               'below', coalesce((x ->> 'price')::numeric < round(pr.min_price / v_fx, 2), false),
               'min', case when v_costs then round(pr.min_price / v_fx, 2) end,
               'cost', case when v_costs then round(pr.cost / v_fx, 4) end,
               'national', pr.is_national))
        from jsonb_array_elements(p_items) x
        join private.erp_product_pricing(v_ids) pr on pr.product_id = (x ->> 'product_id')::uuid
       where nullif(x ->> 'price', '') is not null), '[]'::jsonb));
end $$;
revoke all on function public.erp_price_floor_check(text, jsonb) from public, anon;
grant execute on function public.erp_price_floor_check(text, jsonb) to authenticated;
