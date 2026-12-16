-- Contabilidad: pólizas automáticas desde los movimientos que ya existen (bloque 1).
--  · Cobro del pedido (V1) y su anulación (reversa).
--  · SIPL capturada (C2), factura de flete o gasto ligada a la SIPL (C4), y su cancelación (reversa).
--  · Recepción del contenedor (C5) y faltantes (C6), recalculadas si cambian los gastos (fletes que llegan después).
--  · Ajuste de inventario aprobado (I1 baja / I2 alta), con la cuenta del motivo.
-- Mecánica: cada movimiento «sincroniza» su póliza. Si el movimiento cambia, la póliza anterior se revierte y se hace
-- una nueva; si se cancela, solo se revierte. Mientras la regla no esté validada, queda en «pendientes» y se registra
-- después con «Generar pólizas pendientes». Todo corre al final de la transacción (disparadores diferidos).
-- Las placas dañadas entran al inventario con su costo; se resuelven después con una baja o una reclamación (C8).

-- 1) Cobros: cuenta bancaria obligatoria (la cuenta contable sale de ahí)
alter table public.sales_order_payments add column if not exists bank_account_id uuid references public.bank_accounts (id);
alter table public.bank_accounts drop constraint if exists bank_accounts_ledger_account_fkey;
alter table public.bank_accounts add constraint bank_accounts_ledger_account_fkey
  foreign key (ledger_account) references public.acc_accounts (code) on update cascade;
comment on column public.bank_accounts.ledger_account is 'Cuenta contable del banco en el catálogo (p. ej. 1102-001-000). Se usa en las pólizas.';

create or replace function public.erp_order_add_payment(p_order uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_id uuid;
  v_amount numeric := nullif(p ->> 'amount', '')::numeric;
  v_date date := coalesce(nullif(p ->> 'received_on', '')::date, current_date);
  v_key uuid := nullif(p ->> 'request_key', '')::uuid;
  v_bank public.bank_accounts;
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
  -- La póliza necesita saber a qué banco entró el dinero.
  select * into v_bank from public.bank_accounts where id = nullif(p ->> 'bank_account_id', '')::uuid and is_active;
  if not found then raise exception 'Elige la cuenta bancaria donde se depositó.' using errcode = '23514'; end if;
  -- No se registra más de lo que se debe (ADR-060): un error de captura no puede inflar lo cobrado.
  if round(v_amount, 2) > round(v_o.total - coalesce(v_o.paid_total, 0), 2) then
    raise exception 'El anticipo (%) es mayor que el saldo pendiente del pedido (%). Revisa el importe.',
      to_char(round(v_amount, 2), 'FM999,999,999,990.00'), to_char(round(v_o.total - coalesce(v_o.paid_total, 0), 2), 'FM999,999,999,990.00')
      using errcode = '23514';
  end if;
  insert into public.sales_order_payments (order_id, folio, received_on, amount, currency_code, exchange_rate, method, reference, deposit_to, bank_account_id, notes, request_key)
  values (p_order, private.next_folio('anticipo'), v_date, round(v_amount, 2), v_o.currency_code,
          nullif(p ->> 'exchange_rate', '')::numeric, p ->> 'method',
          left(nullif(trim(p ->> 'reference'), ''), 120),
          left(v_bank.bank_name || ' ' || v_bank.currency_code || coalesce(' ·' || right(v_bank.account_number, 4), ''), 120),
          v_bank.id, left(nullif(trim(p ->> 'notes'), ''), 1000), v_key)
  returning id into v_id;
  perform private.erp_order_recalc(p_order);

  v_min := private.erp_order_min_deposit(p_order);  -- % del deal o el general (ADR-060)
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

-- 2) Regla C2 con renglón de cargos de la SIPL (van a gastos por capitalizar, como los fletes)
--    y C6 que saca de tránsito y de gastos: los renglones se cargan en el SQL de datos.

-- 3) Estado de sincronización: qué póliza corresponde hoy a cada movimiento y regla
create table if not exists public.acc_sync_state (
  source_type text not null,
  source_id uuid not null,
  rule_code text not null references public.acc_rules (code),
  hash text not null,
  entry_id uuid references public.acc_entries (id),
  updated_at timestamptz not null default now(),
  primary key (source_type, source_id, rule_code)
);
comment on table public.acc_sync_state is 'Última versión de cada movimiento que generó (o intentó) su póliza. Si el movimiento cambia, se revierte la póliza y se hace otra.';
alter table public.acc_sync_state enable row level security;
drop policy if exists acc_sync_state_read on public.acc_sync_state;
create policy acc_sync_state_read on public.acc_sync_state for select to authenticated
  using ((select private.has_permission('finance.accounting.read')));
revoke insert, update, delete on public.acc_sync_state from anon, authenticated;

create or replace function private.acc_fx(p_currency text, p_date date)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when coalesce(p_currency, 'MXN') = 'MXN' then 1::numeric else
    (select r.rate from public.exchange_rates r
      where r.currency_code = p_currency and r.rate_date <= coalesce(p_date, current_date)
      order by r.rate_date desc limit 1) end;
$$;

create or replace function private.acc_reverse(p_id uuid, p_reason text, p_date date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.acc_entries; v_new uuid; v_lines jsonb;
begin
  select * into e from public.acc_entries where id = p_id for update;
  if not found or e.reversed_by_id is not null or e.origin = 'reversa' then return null; end if;
  select jsonb_agg(jsonb_build_object('account_code', account_code, 'debit', credit, 'credit', debit, 'aux_kind', aux_kind, 'aux_id', aux_id,
                   'aux_label', aux_label, 'currency_code', currency_code, 'fx_rate', fx_rate, 'amount_fx', amount_fx, 'memo', memo) order by position)
    into v_lines from public.acc_entry_lines where entry_id = p_id;
  v_new := private.acc_insert_entry(greatest(coalesce(p_date, current_date), e.entry_date), 'reversa', e.rule_code, e.source_type, e.source_id,
                                    e.source_label, 'Reversa de ' || e.folio || ': ' || p_reason, e.cfdi_uuid, e.id, v_lines);
  update public.acc_entries set reversed_by_id = v_new where id = e.id;
  return v_new;
end $$;

-- p_amounts nulo = el movimiento ya no debe tener póliza (cancelado). p_hold: deja pendiente con ese motivo sin intentar.
create or replace function private.acc_sync(p_rule text, p_date date, p_source_type text, p_source_id uuid, p_label text,
  p_amounts jsonb, p_aux jsonb, p_currency text default 'MXN', p_fx numeric default 1, p_cfdi text default null,
  p_fx_origen numeric default null, p_cfdi_related text default null, p_cfdi_relation text default null,
  p_reverse_date date default null, p_hold text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.acc_sync_state;
  v_hash text;
  v_id uuid;
begin
  v_hash := case when p_amounts is null then null else md5(jsonb_build_array(p_date, p_amounts, p_aux, coalesce(p_currency, 'MXN'), p_fx,
              p_cfdi, p_fx_origen, p_cfdi_related, p_cfdi_relation, p_hold)::text) end;
  select * into s from public.acc_sync_state where source_type = p_source_type and source_id = p_source_id and rule_code = p_rule for update;
  if found and s.hash is not distinct from v_hash then return; end if;
  if not found and v_hash is null then return; end if;

  if s.entry_id is not null then
    perform private.acc_reverse(s.entry_id, case when v_hash is null then 'se canceló el movimiento' else 'cambió el movimiento' end,
                                coalesce(p_reverse_date, current_date));
  end if;
  delete from public.acc_pending where source_type = p_source_type and source_id = p_source_id and rule_code = p_rule and resolved_at is null;

  if v_hash is null then
    delete from public.acc_sync_state where source_type = p_source_type and source_id = p_source_id and rule_code = p_rule;
    return;
  end if;

  if p_hold is not null then
    insert into public.acc_pending (rule_code, source_type, source_id, source_label, event_date, reason, payload)
    values (p_rule, p_source_type, p_source_id, p_label, p_date, p_hold,
            jsonb_build_object('amounts', p_amounts, 'aux', p_aux, 'currency', p_currency, 'fx', p_fx, 'fx_origen', p_fx_origen,
                               'cfdi', p_cfdi, 'cfdi_related', p_cfdi_related, 'cfdi_relation', p_cfdi_relation));
  else
    v_id := private.acc_post(p_rule, p_date, p_source_type, p_source_id, p_label, p_amounts, p_aux, p_currency, p_fx, p_cfdi,
                             p_fx_origen, p_cfdi_related, p_cfdi_relation);
  end if;
  insert into public.acc_sync_state (source_type, source_id, rule_code, hash, entry_id, updated_at)
  values (p_source_type, p_source_id, p_rule, v_hash, v_id, now())
  on conflict (source_type, source_id, rule_code) do update set hash = excluded.hash, entry_id = excluded.entry_id, updated_at = now();
end $$;

-- 4) Cada movimiento → su regla
create or replace function private.acc_sync_payment(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.sales_order_payments; o public.sales_orders; b public.bank_accounts; v_rate numeric; v_base numeric; v_cust text;
begin
  select * into p from public.sales_order_payments where id = p_id;
  if not found then return; end if;
  select * into o from public.sales_orders where id = p.order_id;
  select * into b from public.bank_accounts where id = p.bank_account_id;
  select coalesce(t.rate, 0.16) into v_rate from public.tax_rates t where t.code = o.tax_code;
  v_rate := coalesce(v_rate, 0.16);
  v_base := round(p.amount / (1 + v_rate), 2);
  select a.legal_name into v_cust from public.accounts a where a.id = o.account_id;
  perform private.acc_sync('V1', p.received_on, 'cobro', p.id,
    left('Anticipo ' || p.folio || ' · pedido ' || o.folio || coalesce(' · ' || v_cust, ''), 200),
    case when p.status = 'registrado' then jsonb_build_object('total', p.amount, 'base', v_base, 'iva', p.amount - v_base) end,
    jsonb_build_object('pedido', jsonb_build_object('id', o.id, 'label', o.folio),
                       'banco', jsonb_build_object('id', b.id, 'label', b.bank_name, 'account', b.ledger_account)),
    p.currency_code, coalesce(p.exchange_rate, o.exchange_rate, private.acc_fx(p.currency_code, p.received_on)),
    null, null, null, null, p.voided_on,
    case when b.id is null then 'Cobro sin cuenta bancaria' end);
end $$;

create or replace function private.acc_sync_sipl(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.supplier_invoices; v_prod numeric; v_cargo numeric; v_sup text;
begin
  select * into s from public.supplier_invoices where id = p_id;
  if not found then return; end if;
  select coalesce(sum(l.line_total) filter (where l.line_kind = 'producto'), 0), coalesce(sum(l.line_total) filter (where l.line_kind = 'cargo'), 0)
    into v_prod, v_cargo from public.supplier_invoice_lines l where l.sipl_id = p_id;
  select a.legal_name into v_sup from public.accounts a where a.id = s.supplier_id;
  perform private.acc_sync('C2', coalesce(s.invoice_date, s.created_at::date), 'sipl', s.id,
    left('SIPL ' || s.folio || coalesce(' · ' || s.invoice_number, '') || coalesce(' · ' || v_sup, ''), 200),
    case when s.status <> 'cancelada' then jsonb_build_object('total', round(s.total, 2), 'base', round(v_prod, 2), 'gastos', round(v_cargo, 2),
                                                              'iva', greatest(round(s.total - s.subtotal, 2), 0)) end,
    jsonb_build_object('proveedor', jsonb_build_object('id', s.supplier_id, 'label', v_sup), 'sipl', jsonb_build_object('id', s.id, 'label', s.folio)),
    s.currency_code, coalesce(nullif(s.exchange_rate, 0), private.acc_fx(s.currency_code, coalesce(s.invoice_date, s.created_at::date))),
    null, null, null, null, s.cancelled_at::date);
end $$;

-- Recepción (C5) y faltantes (C6), en pesos, con el mismo cálculo del costo aterrizado.
create or replace function private.acc_sync_sipl_receipt(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.supplier_invoices; r record; v_ok boolean;
begin
  select * into s from public.supplier_invoices where id = p_id;
  if not found then return; end if;
  v_ok := s.status = 'recibida';
  with ll as (select * from private.erp_sipl_landed_lines(p_id)),
  u as (
    select su.logistics_status = 'recibida' as got,
           exists (select 1 from public.sipl_receipt_checks c where c.stock_unit_id = su.id and c.sipl_id = p_id and c.result = 'falta'
                    and c.checked_at = (select max(c2.checked_at) from public.sipl_receipt_checks c2 where c2.stock_unit_id = su.id and c2.sipl_id = p_id)) as miss,
           coalesce(rc.qty, rc.area_m2, pl.qty, pl.area_m2, 0) as q, ll.net_unit, ll.unit_freight
      from ll join public.stock_units su on su.supplier_invoice_line_id = ll.line_id
      left join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
      left join public.stock_unit_measures pl on pl.stock_unit_id = su.id and pl.stage = 'packing_list'
  ),
  nu as ( -- renglones sin placas (p. ej. accesorios por pieza): cuentan completos al recibir
    select ll.fob_ext, ll.freight from ll where ll.received_qty > 0
      and not exists (select 1 from public.stock_units su where su.supplier_invoice_line_id = ll.line_id)
  )
  select round(coalesce((select sum(q * coalesce(net_unit, 0)) from u where got), 0) + coalesce((select sum(fob_ext) from nu), 0), 2) as fob_r,
         round(coalesce((select sum(q * coalesce(unit_freight, 0)) from u where got), 0) + coalesce((select sum(freight) from nu), 0), 2) as frt_r,
         round(coalesce((select sum(q * coalesce(net_unit, 0)) from u where not got and miss), 0), 2) as fob_m,
         round(coalesce((select sum(q * coalesce(unit_freight, 0)) from u where not got and miss), 0), 2) as frt_m
    into r;
  perform private.acc_sync('C5', coalesce(s.received_on, current_date), 'recepcion', s.id, left('Recepción SIPL ' || s.folio, 200),
    case when v_ok then jsonb_build_object('costo', r.fob_r + r.frt_r, 'base', r.fob_r, 'gastos', r.frt_r) end,
    jsonb_build_object('sipl', jsonb_build_object('id', s.id, 'label', s.folio)), 'MXN', 1);
  perform private.acc_sync('C6', coalesce(s.received_on, current_date), 'recepcion', s.id, left('Faltantes SIPL ' || s.folio, 200),
    case when v_ok and r.fob_m + r.frt_m > 0 then jsonb_build_object('costo', r.fob_m + r.frt_m, 'base', r.fob_m, 'gastos', r.frt_m) end,
    jsonb_build_object('sipl', jsonb_build_object('id', s.id, 'label', s.folio)), 'MXN', 1);
end $$;

create or replace function private.acc_sync_bill(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.vendor_bills; v_sup text; v_sipl text;
begin
  select * into b from public.vendor_bills where id = p_id;
  if not found then return; end if;
  select a.legal_name into v_sup from public.accounts a where a.id = b.vendor_id;
  select folio into v_sipl from public.supplier_invoices where id = b.sipl_id;
  -- Solo los gastos ligados a una SIPL se capitalizan; los demás gastos llegan en la fase 4.
  perform private.acc_sync('C4', coalesce(b.invoice_date, b.created_at::date), 'factura_servicio', b.id,
    left('Gasto ' || b.folio || coalesce(' · ' || b.invoice_number, '') || coalesce(' · SIPL ' || v_sipl, '') || coalesce(' · ' || v_sup, ''), 200),
    case when b.status = 'abierta' and b.sipl_id is not null
         then jsonb_build_object('total', round(b.total, 2), 'base', round(b.subtotal, 2), 'iva', round(b.tax_total, 2)) end,
    jsonb_build_object('proveedor', jsonb_build_object('id', b.vendor_id, 'label', v_sup), 'sipl', jsonb_build_object('id', b.sipl_id, 'label', v_sipl)),
    b.currency_code, coalesce(nullif(b.exchange_rate, 0), private.acc_fx(b.currency_code, coalesce(b.invoice_date, b.created_at::date))),
    null, null, null, null, b.cancelled_at::date);
end $$;

create or replace function private.acc_sync_adjustment(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.inventory_adjustments; rs public.inventory_adjust_reasons; c public.stock_unit_costs; u public.stock_units;
        v_val numeric; v_rule text; v_hold text; v_on boolean;
begin
  select * into a from public.inventory_adjustments where id = p_id;
  if not found then return; end if;
  select * into rs from public.inventory_adjust_reasons where code = a.reason_code;
  select * into c from public.stock_unit_costs where stock_unit_id = a.stock_unit_id;
  select * into u from public.stock_units where id = a.stock_unit_id;
  v_on := a.status = 'aprobado' and coalesce(rs.posts_entry, true) and coalesce(a.qty_delta, 0) <> 0;
  v_rule := case when a.qty_delta < 0 then 'I1' else 'I2' end;
  v_val := round(abs(coalesce(a.qty_delta, 0)) * coalesce(c.landed_cost, 0), 2);
  v_hold := case when c.landed_cost is null then 'Placa sin costo'
                 when c.currency_code <> 'MXN' then 'Costo de la placa en otra moneda' end;
  perform private.acc_sync(v_rule, coalesce(a.decided_at::date, current_date), 'ajuste', a.id,
    left('Ajuste ' || a.folio || ' · ' || coalesce(u.serial, '') || ' · ' || coalesce(rs.name, a.reason_code), 200),
    case when v_on then jsonb_build_object('costo', v_val) end,
    jsonb_build_object('placa', jsonb_build_object('id', u.id, 'label', u.serial),
                       'motivo', jsonb_build_object('label', rs.name, 'account', rs.account_code)),
    'MXN', 1, null, null, null, null, null, case when v_on then v_hold end);
end $$;

-- 5) Disparadores diferidos (corren al final de la transacción, con los datos ya completos)
create or replace function private.acc_on_payment() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.acc_sync_payment(new.id); return null; end $$;
create or replace function private.acc_on_sipl() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.acc_sync_sipl(new.id); perform private.acc_sync_sipl_receipt(new.id); return null; end $$;
create or replace function private.acc_on_bill() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.acc_sync_bill(new.id);
  if new.sipl_id is not null then perform private.acc_sync_sipl_receipt(new.sipl_id); end if;
  if tg_op = 'UPDATE' and old.sipl_id is distinct from new.sipl_id and old.sipl_id is not null then perform private.acc_sync_sipl_receipt(old.sipl_id); end if;
  return null;
end $$;
create or replace function private.acc_on_unit() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_sipl uuid;
begin
  select l.sipl_id into v_sipl from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id
   where su.id = new.stock_unit_id;
  if v_sipl is not null then perform private.acc_sync_sipl_receipt(v_sipl); end if;
  return null;
end $$;
create or replace function private.acc_on_adjustment() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.acc_sync_adjustment(new.id); return null; end $$;

drop trigger if exists acc_sync_payment on public.sales_order_payments;
create constraint trigger acc_sync_payment after insert or update on public.sales_order_payments
  deferrable initially deferred for each row execute function private.acc_on_payment();
drop trigger if exists acc_sync_sipl on public.supplier_invoices;
create constraint trigger acc_sync_sipl after insert or update on public.supplier_invoices
  deferrable initially deferred for each row execute function private.acc_on_sipl();
drop trigger if exists acc_sync_bill on public.vendor_bills;
create constraint trigger acc_sync_bill after insert or update on public.vendor_bills
  deferrable initially deferred for each row execute function private.acc_on_bill();
drop trigger if exists acc_sync_unit_cost on public.stock_unit_costs;
create constraint trigger acc_sync_unit_cost after insert or update on public.stock_unit_costs
  deferrable initially deferred for each row execute function private.acc_on_unit();
drop trigger if exists acc_sync_receipt_check on public.sipl_receipt_checks;
create constraint trigger acc_sync_receipt_check after insert or update on public.sipl_receipt_checks
  deferrable initially deferred for each row execute function private.acc_on_unit();
drop trigger if exists acc_sync_adjustment on public.inventory_adjustments;
create constraint trigger acc_sync_adjustment after update on public.inventory_adjustments
  deferrable initially deferred for each row execute function private.acc_on_adjustment();

-- 6) Generar pólizas pendientes (cuando Marco valide las reglas)
create or replace function public.acc_pending_retry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p record; v_id uuid; v_ok int := 0; v_left int := 0;
begin
  perform private.acc_need('finance.accounting.manage');
  for p in select * from public.acc_pending where resolved_at is null and rule_code is not null order by event_date, created_at loop
    begin
      v_id := private.acc_post(p.rule_code, p.event_date, p.source_type, p.source_id, p.source_label,
                p.payload -> 'amounts', p.payload -> 'aux', coalesce(p.payload ->> 'currency', 'MXN'), (p.payload ->> 'fx')::numeric,
                p.payload ->> 'cfdi', (p.payload ->> 'fx_origen')::numeric, p.payload ->> 'cfdi_related', p.payload ->> 'cfdi_relation');
      if v_id is null then raise exception 'sigue pendiente'; end if; -- deshace el pendiente nuevo
      update public.acc_pending set resolved_at = now(), resolved_entry_id = v_id where id = p.id;
      update public.acc_sync_state set entry_id = v_id, updated_at = now()
       where source_type = p.source_type and source_id = p.source_id and rule_code = p.rule_code;
      v_ok := v_ok + 1;
    exception when others then
      v_left := v_left + 1;
    end;
  end loop;
  return jsonb_build_object('posted', v_ok, 'left', v_left);
end $$;

-- 7) Movimientos que ya existían: se sincronizan una vez (con las reglas por validar, quedan como pendientes)
do $$ declare r record; begin
  for r in select id from public.sales_order_payments loop perform private.acc_sync_payment(r.id); end loop;
  for r in select id from public.supplier_invoices loop perform private.acc_sync_sipl(r.id); perform private.acc_sync_sipl_receipt(r.id); end loop;
  for r in select id from public.vendor_bills loop perform private.acc_sync_bill(r.id); end loop;
  for r in select id from public.inventory_adjustments where status = 'aprobado' loop perform private.acc_sync_adjustment(r.id); end loop;
end $$;

-- Reversa (si hiciera falta): borrar los disparadores acc_sync_*, las funciones private.acc_sync*/acc_on_*,
-- public.acc_pending_retry y la tabla acc_sync_state; volver a crear erp_order_add_payment de 20261123120000.
