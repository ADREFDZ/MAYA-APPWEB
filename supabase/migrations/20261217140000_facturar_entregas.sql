-- Ventas: facturar cada entrega antes de cargar (plan de Marco, bloque 2).
--  · sales_invoices: el CFDI de cada remisión (UUID, fecha, PPD/PUE, importes, anticipo aplicado y su CFDI de egreso 07).
--    Hoy se timbra en la plataforma actual; aquí se liga por UUID. Una factura vigente por remisión.
--  · El cobro puede ligarse a una factura (cobro del saldo); sin factura es anticipo.
--  · La carga exige factura vigente y su saldo cobrado (o autorización de Gerencia/Cobranza).
--  · Pólizas: factura (V2, con costo y cuentas de orden), aplicación del anticipo (V3), cobro del saldo (V4), carga (V5).
-- Decisiones (Adrian, 16 dic 2026): registra Cobranza; solo remisiones surtidas; el anticipo sugerido se puede bajar, nunca subir.

-- 1) Tablas
create table if not exists public.sales_invoices (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders (id),
  delivery_id uuid not null references public.sales_deliveries (id),
  cfdi_uuid text not null check (cfdi_uuid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  cfdi_date date not null,
  payment_method text not null check (payment_method in ('PPD', 'PUE')),
  currency_code text not null,
  exchange_rate numeric check (exchange_rate is null or exchange_rate > 0),
  subtotal numeric(14, 2) not null check (subtotal >= 0),
  tax_total numeric(14, 2) not null check (tax_total >= 0),
  total numeric(14, 2) not null check (total > 0),
  advance_applied numeric(14, 2) not null default 0 check (advance_applied >= 0),
  advance_base numeric(14, 2) not null default 0,
  advance_tax numeric(14, 2) not null default 0,
  credit_note_uuid text check (credit_note_uuid is null or credit_note_uuid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  status text not null default 'vigente' check (status in ('vigente', 'cancelada')),
  cancel_reason text check (char_length(cancel_reason) <= 500),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  constraint sales_invoices_advance_le_total check (advance_applied <= total),
  constraint sales_invoices_credit_note check (advance_applied = 0 or credit_note_uuid is not null)
);
comment on table public.sales_invoices is 'CFDI de cada entrega (remisión). Se registra antes de cargar; el anticipo se aplica con CFDI de egreso (relación 07).';
create unique index if not exists sales_invoices_delivery_uq on public.sales_invoices (delivery_id) where status = 'vigente';
create unique index if not exists sales_invoices_uuid_uq on public.sales_invoices (lower(cfdi_uuid)) where status = 'vigente';
create index if not exists sales_invoices_order_idx on public.sales_invoices (order_id);

alter table public.sales_invoices enable row level security;
drop policy if exists sales_invoices_select on public.sales_invoices;
create policy sales_invoices_select on public.sales_invoices for select to authenticated
  using ((select private.can_read_delivery_order(order_id)));
revoke insert, update, delete on public.sales_invoices from anon, authenticated;
drop trigger if exists sales_invoices_audit on public.sales_invoices;
create trigger sales_invoices_audit after insert or update or delete on public.sales_invoices
  for each row execute function private.audit_row();

alter table public.sales_order_payments add column if not exists invoice_id uuid references public.sales_invoices (id);
comment on column public.sales_order_payments.invoice_id is 'Si trae factura, es el cobro del saldo de esa entrega; sin factura, es anticipo.';

-- Costo de lo facturado (solo para la póliza; Ventas no lo ve: vive fuera de public)
create table if not exists private.sales_invoice_costs (
  invoice_id uuid primary key references public.sales_invoices (id),
  cost_mxn numeric(14, 2) not null,
  computed_at timestamptz not null default now()
);

-- 2) Cálculos
create or replace function private.erp_delivery_amounts(p_delivery uuid)
returns table (subtotal numeric, tax_total numeric, total numeric) language sql stable security definer set search_path = '' as $$
  with l as (
    select coalesce(sum(round(round(dl.qty * ol.unit_price, 2) * (1 - coalesce(ol.discount_pct, 0) / 100), 2)), 0) as sub
      from public.sales_delivery_lines dl join public.sales_order_lines ol on ol.id = dl.order_line_id
     where dl.delivery_id = p_delivery
  ), r as (
    select coalesce(t.rate, 0) as rate from public.sales_deliveries d join public.sales_orders o on o.id = d.order_id
      left join public.tax_rates t on t.code = o.tax_code where d.id = p_delivery
  )
  select l.sub, round(l.sub * r.rate, 2), l.sub + round(l.sub * r.rate, 2) from l, r;
$$;

create or replace function private.erp_invoice_paid(p_invoice uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0) from public.sales_order_payments where invoice_id = p_invoice and status = 'registrado';
$$;

-- Anticipo del pedido: cobrado (cobros sin factura), aplicado (facturas vigentes) y disponible.
create or replace function private.erp_order_advance(p_order uuid)
returns table (collected numeric, applied numeric, available numeric, pct numeric) language sql stable security definer set search_path = '' as $$
  with c as (select coalesce(sum(amount), 0) v from public.sales_order_payments where order_id = p_order and status = 'registrado' and invoice_id is null),
       a as (select coalesce(sum(advance_applied), 0) v from public.sales_invoices where order_id = p_order and status = 'vigente'),
       o as (select total from public.sales_orders where id = p_order)
  select c.v, a.v, greatest(c.v - a.v, 0), case when o.total > 0 then least(c.v / o.total, 1) else 0 end from c, a, o;
$$;

-- Estado de cuenta del pedido por entrega (sin costos: lo ve Ventas)
create or replace function public.erp_order_statement(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.sales_orders; adv record; v_rows jsonb; v_inv numeric; v_due numeric; v_deliv numeric;
begin
  if not (select private.can_read_delivery_order(p_order)) then raise exception 'Sin acceso al pedido.' using errcode = '42501'; end if;
  select * into o from public.sales_orders where id = p_order;
  if not found then return null; end if;
  select * into adv from private.erp_order_advance(p_order);
  select coalesce(jsonb_agg(x order by x ->> 'created_at'), '[]'::jsonb) into v_rows from (
    select jsonb_build_object(
      'delivery_id', d.id, 'folio', d.folio, 'status', d.status, 'created_at', d.created_at, 'authorized', d.authorized_at is not null,
      'slabs', (select count(*) from public.sales_delivery_lines dl where dl.delivery_id = d.id and dl.stock_unit_id is not null),
      'qty_m2', (select coalesce(sum(dl.qty), 0) from public.sales_delivery_lines dl where dl.delivery_id = d.id and dl.unit_code = 'M2'),
      'subtotal', a.subtotal, 'tax_total', a.tax_total, 'total', a.total,
      'suggested_advance', least(round(adv.pct * a.total, 2), adv.available),
      'invoice', case when i.id is null then null else jsonb_build_object(
          'id', i.id, 'cfdi_uuid', i.cfdi_uuid, 'cfdi_date', i.cfdi_date, 'payment_method', i.payment_method,
          'subtotal', i.subtotal, 'tax_total', i.tax_total, 'total', i.total, 'advance_applied', i.advance_applied,
          'credit_note_uuid', i.credit_note_uuid, 'paid', private.erp_invoice_paid(i.id),
          'balance', i.total - i.advance_applied - private.erp_invoice_paid(i.id)) end
    ) as x
      from public.sales_deliveries d
      cross join lateral private.erp_delivery_amounts(d.id) a
      left join public.sales_invoices i on i.delivery_id = d.id and i.status = 'vigente'
     where d.order_id = p_order and d.status <> 'cancelada'
  ) s;
  select coalesce(sum(total), 0) into v_inv from public.sales_invoices where order_id = p_order and status = 'vigente';
  select coalesce(sum(i.total - i.advance_applied - private.erp_invoice_paid(i.id)), 0) into v_due
    from public.sales_invoices i join public.sales_deliveries d on d.id = i.delivery_id
   where i.order_id = p_order and i.status = 'vigente' and d.status <> 'entregada';
  select coalesce(sum((r ->> 'total')::numeric), 0) into v_deliv from jsonb_array_elements(v_rows) r;
  return jsonb_build_object('order_total', o.total, 'currency', o.currency_code,
    'collected', adv.collected, 'applied', adv.applied, 'available', adv.available, 'pct', adv.pct,
    'invoiced', v_inv, 'due_before_load', v_due, 'not_in_delivery', greatest(o.total - v_deliv, 0), 'rows', v_rows);
end $$;

-- 3) Registrar y cancelar la factura
create or replace function public.erp_invoice_register(p_delivery uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare d public.sales_deliveries; o public.sales_orders; a record; adv record; v_rate numeric; v_suggest numeric; v_adv numeric;
        v_id uuid; v_date date := nullif(p ->> 'cfdi_date', '')::date; v_uuid text := lower(btrim(coalesce(p ->> 'cfdi_uuid', '')));
        v_credit text := lower(nullif(btrim(coalesce(p ->> 'credit_note_uuid', '')), ''));
begin
  if not (select private.has_permission('finance.receivables.manage')) then
    raise exception 'Las facturas las registra Cobranza.' using errcode = '42501';
  end if;
  select * into d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if d.status <> 'surtida' then raise exception 'Solo se factura una hoja surtida (está %).', d.status using errcode = '23514'; end if;
  if exists (select 1 from public.sales_invoices where delivery_id = p_delivery and status = 'vigente') then
    raise exception 'Esta entrega ya tiene su factura.' using errcode = '23514';
  end if;
  select * into o from public.sales_orders where id = d.order_id for update;
  if o.status not in ('por_confirmar', 'confirmado') then raise exception 'El pedido está %.', o.status using errcode = '23514'; end if;
  if v_uuid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'El UUID de la factura no es válido.' using errcode = '23514';
  end if;
  if exists (select 1 from public.sales_invoices where lower(cfdi_uuid) = v_uuid and status = 'vigente') then
    raise exception 'Ese UUID ya está registrado en otra entrega.' using errcode = '23514';
  end if;
  if v_date is null or v_date > current_date then raise exception 'Captura la fecha del CFDI (no futura).' using errcode = '23514'; end if;
  if coalesce(p ->> 'payment_method', '') not in ('PPD', 'PUE') then raise exception 'Elige PPD o PUE.' using errcode = '23514'; end if;
  select * into a from private.erp_delivery_amounts(p_delivery);
  if a.total <= 0 then raise exception 'La entrega no tiene importe.' using errcode = '23514'; end if;
  select * into adv from private.erp_order_advance(o.id);
  v_suggest := least(round(adv.pct * a.total, 2), adv.available);
  v_adv := round(coalesce(nullif(p ->> 'advance_applied', '')::numeric, v_suggest), 2);
  if v_adv < 0 then raise exception 'El anticipo no puede ser negativo.' using errcode = '23514'; end if;
  if v_adv > v_suggest + 0.005 then
    raise exception 'El anticipo a aplicar (%) no puede pasar del sugerido (%).', v_adv, v_suggest using errcode = '23514';
  end if;
  if v_adv > 0 and (v_credit is null or v_credit !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Captura el UUID del CFDI de egreso que aplica el anticipo.' using errcode = '23514';
  end if;
  if p ->> 'payment_method' = 'PUE' and a.total - v_adv > 0.005 then
    raise exception 'PUE solo si la entrega ya está pagada; con saldo va PPD.' using errcode = '23514';
  end if;
  select coalesce(t.rate, 0) into v_rate from public.tax_rates t where t.code = o.tax_code;
  insert into public.sales_invoices (order_id, delivery_id, cfdi_uuid, cfdi_date, payment_method, currency_code, exchange_rate,
                                     subtotal, tax_total, total, advance_applied, advance_base, advance_tax, credit_note_uuid)
  values (o.id, d.id, v_uuid, v_date, p ->> 'payment_method', o.currency_code,
          case when o.currency_code = 'MXN' then null else coalesce(nullif(p ->> 'exchange_rate', '')::numeric, private.acc_fx(o.currency_code, v_date)) end,
          a.subtotal, a.tax_total, a.total, v_adv, round(v_adv / (1 + coalesce(v_rate, 0)), 2),
          v_adv - round(v_adv / (1 + coalesce(v_rate, 0)), 2), case when v_adv > 0 then v_credit end)
  returning id into v_id;
  -- Costo de las placas de esta entrega (pesos), para la póliza
  insert into private.sales_invoice_costs (invoice_id, cost_mxn)
  select v_id, coalesce(round(sum(dl.qty * coalesce(c.landed_cost, 0)), 2), 0)
    from public.sales_delivery_lines dl left join public.stock_unit_costs c on c.stock_unit_id = dl.stock_unit_id and c.currency_code = 'MXN'
   where dl.delivery_id = p_delivery and dl.stock_unit_id is not null;
  update public.sales_deliveries set updated_at = now() where id = d.id;
  update public.sales_orders set updated_at = now() where id = o.id;
  return v_id;
end $$;

create or replace function public.erp_invoice_cancel(p_invoice uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.sales_invoices; d public.sales_deliveries;
begin
  if not (select private.has_permission('finance.receivables.manage')) then
    raise exception 'Las facturas las cancela Cobranza.' using errcode = '42501';
  end if;
  select * into i from public.sales_invoices where id = p_invoice for update;
  if not found or i.status <> 'vigente' then raise exception 'La factura no está vigente.' using errcode = '23514'; end if;
  select * into d from public.sales_deliveries where id = i.delivery_id;
  if d.status = 'entregada' then raise exception 'El material ya salió: se corrige con nota de crédito o devolución.' using errcode = '23514'; end if;
  if exists (select 1 from public.sales_order_payments where invoice_id = p_invoice and status = 'registrado') then
    raise exception 'La factura tiene cobros: anúlalos primero.' using errcode = '23514';
  end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se cancela.' using errcode = '23514'; end if;
  update public.sales_invoices set status = 'cancelada', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = left(trim(p_reason), 500)
   where id = p_invoice;
  update public.sales_deliveries set updated_at = now() where id = i.delivery_id;
  update public.sales_orders set updated_at = now() where id = i.order_id;
end $$;

-- 4) Cobro: anticipo o cobro del saldo de una factura
create or replace function public.erp_order_add_payment(p_order uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_id uuid;
  v_amount numeric := nullif(p ->> 'amount', '')::numeric;
  v_date date := coalesce(nullif(p ->> 'received_on', '')::date, current_date);
  v_key uuid := nullif(p ->> 'request_key', '')::uuid;
  v_bank public.bank_accounts;
  v_inv public.sales_invoices;
  v_min numeric;
  v_paid numeric;
  v_total numeric;
begin
  if not (select private.has_permission('finance.receivables.manage')) then
    raise exception 'Los cobros los registra Cobranza (permiso «finance.receivables.manage»).' using errcode = '42501';
  end if;
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if v_key is not null then
    select id into v_id from public.sales_order_payments where order_id = p_order and request_key = v_key;
    if v_id is not null then return v_id; end if;
  end if;
  if v_o.status in ('cerrado', 'cancelado') then raise exception 'El pedido está %.', v_o.status using errcode = '23514'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Captura el importe.' using errcode = '23514'; end if;
  if v_date > current_date then raise exception 'La fecha del cobro no puede ser futura.' using errcode = '23514'; end if;
  if coalesce(p ->> 'method', '') not in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro') then
    raise exception 'Elige la forma de pago.' using errcode = '23514';
  end if;
  select * into v_bank from public.bank_accounts where id = nullif(p ->> 'bank_account_id', '')::uuid and is_active;
  if not found then raise exception 'Elige la cuenta bancaria donde se depositó.' using errcode = '23514'; end if;
  if nullif(p ->> 'invoice_id', '') is not null then
    select * into v_inv from public.sales_invoices where id = (p ->> 'invoice_id')::uuid and order_id = p_order and status = 'vigente' for update;
    if not found then raise exception 'La factura no es de este pedido o ya no está vigente.' using errcode = '23514'; end if;
    if round(v_amount, 2) > round(v_inv.total - v_inv.advance_applied - private.erp_invoice_paid(v_inv.id), 2) then
      raise exception 'El cobro es mayor que el saldo de la factura (%).',
        to_char(round(v_inv.total - v_inv.advance_applied - private.erp_invoice_paid(v_inv.id), 2), 'FM999,999,999,990.00') using errcode = '23514';
    end if;
  end if;
  if round(v_amount, 2) > round(v_o.total - coalesce(v_o.paid_total, 0), 2) then
    raise exception 'El cobro (%) es mayor que el saldo pendiente del pedido (%). Revisa el importe.',
      to_char(round(v_amount, 2), 'FM999,999,999,990.00'), to_char(round(v_o.total - coalesce(v_o.paid_total, 0), 2), 'FM999,999,999,990.00')
      using errcode = '23514';
  end if;
  insert into public.sales_order_payments (order_id, folio, received_on, amount, currency_code, exchange_rate, method, reference, deposit_to, bank_account_id, invoice_id, notes, request_key)
  values (p_order, private.next_folio('anticipo'), v_date, round(v_amount, 2), v_o.currency_code,
          nullif(p ->> 'exchange_rate', '')::numeric, p ->> 'method',
          left(nullif(trim(p ->> 'reference'), ''), 120),
          left(v_bank.bank_name || ' ' || v_bank.currency_code || coalesce(' ·' || right(v_bank.account_number, 4), ''), 120),
          v_bank.id, v_inv.id, left(nullif(trim(p ->> 'notes'), ''), 1000), v_key)
  returning id into v_id;
  perform private.erp_order_recalc(p_order);

  v_min := private.erp_order_min_deposit(p_order);
  select paid_total, total into v_paid, v_total from public.sales_orders where id = p_order;
  if v_o.status = 'por_confirmar' and v_paid >= round(v_total * coalesce(v_min, 50) / 100, 2) then
    update public.sales_orders set status = 'confirmado', confirmed_at = now() where id = p_order;
    v_o.status := 'confirmado';
  end if;
  if v_inv.id is not null then update public.sales_deliveries set updated_at = now() where id = v_inv.delivery_id; end if;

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

-- 5) Salida: exige factura vigente y su saldo cobrado (o autorización)
create or replace function private.erp_delivery_invoice_balance(p_delivery uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select i.total - i.advance_applied - private.erp_invoice_paid(i.id) from public.sales_invoices i
   where i.delivery_id = p_delivery and i.status = 'vigente';
$$;

create or replace function public.erp_delivery_authorize(p_delivery uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.sales_deliveries; v_balance numeric;
begin
  if not ((select private.has_permission('erp.discounts.approve')) or (select private.has_permission('finance.receivables.manage'))
          or (select private.has_permission('finance.credit.manage'))) then
    raise exception 'La salida con saldo la autoriza Gerencia o Cobranza.' using errcode = '42501';
  end if;
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if v_d.status not in ('por_surtir', 'surtida') then raise exception 'La hoja está %.', v_d.status using errcode = '23514'; end if;
  if nullif(trim(p_note), '') is null then raise exception 'Escribe por qué se autoriza la salida con saldo.' using errcode = '23514'; end if;
  v_balance := coalesce(private.erp_delivery_invoice_balance(p_delivery), (select total - paid_total from public.sales_orders where id = v_d.order_id));
  update public.sales_deliveries set authorized_by = auth.uid(), authorized_at = now(), balance_at_release = v_balance,
         authorization_note = left(trim(p_note), 500), updated_at = now()
   where id = p_delivery;
  update public.sales_orders set updated_at = now() where id = v_d.order_id;
end $$;

create or replace function public.erp_delivery_confirm(p_delivery uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_d public.sales_deliveries;
  v_o public.sales_orders;
  v_l record;
  v_unit public.stock_units;
  v_qty numeric;
  v_bal numeric;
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
  if v_bal > 0.005 and v_d.authorized_at is null then
    raise exception 'La factura tiene saldo por cobrar (%): la salida necesita autorización de Gerencia o Cobranza.', round(v_bal, 2) using errcode = '23514';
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

-- Cancelar la hoja: primero su factura
create or replace function private.erp_delivery_invoice_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelada' and old.status <> 'cancelada'
     and exists (select 1 from public.sales_invoices where delivery_id = new.id and status = 'vigente') then
    raise exception 'La hoja tiene factura vigente: cancélala primero.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists sales_deliveries_invoice_guard on public.sales_deliveries;
create trigger sales_deliveries_invoice_guard before update of status on public.sales_deliveries
  for each row execute function private.erp_delivery_invoice_guard();

-- 6) Pólizas
create or replace function private.acc_sync_invoice(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.sales_invoices; o public.sales_orders; v_cust text; v_cost numeric; v_fx numeric; v_fxo numeric; v_on boolean; v_label text;
begin
  select * into i from public.sales_invoices where id = p_id;
  if not found then return; end if;
  select * into o from public.sales_orders where id = i.order_id;
  select a.legal_name into v_cust from public.accounts a where a.id = o.account_id;
  select cost_mxn into v_cost from private.sales_invoice_costs where invoice_id = p_id;
  v_fx := case when i.currency_code = 'MXN' then 1 else coalesce(i.exchange_rate, private.acc_fx(i.currency_code, i.cfdi_date)) end;
  -- Tipo de cambio de los anticipos (promedio ponderado): con él sale el anticipo de 2107.
  select case when sum(p.amount) > 0 then sum(p.amount * coalesce(p.exchange_rate, o.exchange_rate, private.acc_fx(p.currency_code, p.received_on))) / sum(p.amount) end
    into v_fxo from public.sales_order_payments p where p.order_id = o.id and p.status = 'registrado' and p.invoice_id is null;
  v_on := i.status = 'vigente';
  v_label := left('Factura pedido ' || o.folio || ' · ' || upper(left(i.cfdi_uuid, 8)) || coalesce(' · ' || v_cust, ''), 200);
  perform private.acc_sync('V2', i.cfdi_date, 'factura_venta', i.id, v_label,
    case when v_on then jsonb_build_object('total', i.total, 'base', i.subtotal, 'iva', i.tax_total,
                                           'costo', case when coalesce(v_fx, 0) > 0 then coalesce(v_cost, 0) / v_fx else 0 end) end,
    jsonb_build_object('cliente', jsonb_build_object('id', o.account_id, 'label', v_cust), 'pedido', jsonb_build_object('id', o.id, 'label', o.folio)),
    i.currency_code, v_fx, i.cfdi_uuid, null, null, null, i.cancelled_at::date);
  perform private.acc_sync('V3', i.cfdi_date, 'factura_venta', i.id, left('Aplicación de anticipo · ' || v_label, 200),
    case when v_on and i.advance_applied > 0 then jsonb_build_object('base_aplicada', i.advance_base, 'iva_aplicado', i.advance_tax, 'total_aplicado', i.advance_applied) end,
    jsonb_build_object('cliente', jsonb_build_object('id', o.account_id, 'label', v_cust), 'pedido', jsonb_build_object('id', o.id, 'label', o.folio)),
    i.currency_code, v_fx, i.cfdi_uuid, coalesce(v_fxo, v_fx), i.credit_note_uuid, '07', i.cancelled_at::date);
end $$;

create or replace function private.acc_sync_delivery(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.sales_deliveries; o public.sales_orders; v_cost numeric;
begin
  select * into d from public.sales_deliveries where id = p_id;
  if not found then return; end if;
  select * into o from public.sales_orders where id = d.order_id;
  select c.cost_mxn into v_cost from public.sales_invoices i join private.sales_invoice_costs c on c.invoice_id = i.id
   where i.delivery_id = p_id and i.status = 'vigente';
  perform private.acc_sync('V5', coalesce(d.delivered_on, current_date), 'remision', d.id, left('Carga ' || d.folio || ' · pedido ' || o.folio, 200),
    case when d.status = 'entregada' and coalesce(v_cost, 0) > 0 then jsonb_build_object('costo', v_cost) end,
    jsonb_build_object('pedido', jsonb_build_object('id', o.id, 'label', o.folio)), 'MXN', 1);
end $$;

-- Cobro: sin factura = anticipo (V1); con factura = cobro del saldo (V4)
create or replace function private.acc_sync_payment(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.sales_order_payments; o public.sales_orders; b public.bank_accounts; i public.sales_invoices;
        v_rate numeric; v_base numeric; v_cust text; v_fx numeric; v_on boolean; v_aux jsonb;
begin
  select * into p from public.sales_order_payments where id = p_id;
  if not found then return; end if;
  select * into o from public.sales_orders where id = p.order_id;
  select * into b from public.bank_accounts where id = p.bank_account_id;
  select * into i from public.sales_invoices where id = p.invoice_id;
  select t.rate into v_rate from public.tax_rates t where t.code = o.tax_code;
  v_rate := coalesce(v_rate, 0.16);
  v_base := round(p.amount / (1 + v_rate), 2);
  select a.legal_name into v_cust from public.accounts a where a.id = o.account_id;
  v_fx := coalesce(p.exchange_rate, o.exchange_rate, private.acc_fx(p.currency_code, p.received_on));
  v_on := p.status = 'registrado';
  v_aux := jsonb_build_object('pedido', jsonb_build_object('id', o.id, 'label', o.folio),
                              'cliente', jsonb_build_object('id', o.account_id, 'label', v_cust),
                              'banco', jsonb_build_object('id', b.id, 'label', b.bank_name, 'account', b.ledger_account));
  if p.invoice_id is null then
    perform private.acc_sync('V1', p.received_on, 'cobro', p.id,
      left('Anticipo ' || coalesce(p.folio, '') || ' · pedido ' || o.folio || coalesce(' · ' || v_cust, ''), 200),
      case when v_on then jsonb_build_object('total', p.amount, 'base', v_base, 'iva', p.amount - v_base) end,
      v_aux, p.currency_code, v_fx, null, null, null, null, p.voided_on,
      case when b.id is null then 'Cobro sin cuenta bancaria' end);
  else
    perform private.acc_sync('V4', p.received_on, 'cobro', p.id,
      left('Cobro ' || coalesce(p.folio, '') || ' · factura ' || upper(left(i.cfdi_uuid, 8)) || ' · pedido ' || o.folio || coalesce(' · ' || v_cust, ''), 200),
      case when v_on then jsonb_build_object('total', p.amount, 'iva', p.amount - v_base) end,
      v_aux, p.currency_code, v_fx, null,
      case when i.currency_code = 'MXN' then 1 else coalesce(i.exchange_rate, private.acc_fx(i.currency_code, i.cfdi_date)) end,
      null, null, p.voided_on, case when b.id is null then 'Cobro sin cuenta bancaria' end);
  end if;
end $$;

create or replace function private.acc_on_invoice() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.acc_sync_invoice(new.id); return null; end $$;
create or replace function private.acc_on_delivery() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.acc_sync_delivery(new.id); return null; end $$;
drop trigger if exists acc_sync_invoice on public.sales_invoices;
create constraint trigger acc_sync_invoice after insert or update on public.sales_invoices
  deferrable initially deferred for each row execute function private.acc_on_invoice();
drop trigger if exists acc_sync_delivery on public.sales_deliveries;
create constraint trigger acc_sync_delivery after update on public.sales_deliveries
  deferrable initially deferred for each row execute function private.acc_on_delivery();

-- Reversa (si hiciera falta): borrar disparadores acc_sync_invoice/acc_sync_delivery y sales_deliveries_invoice_guard,
-- las funciones nuevas, la columna invoice_id y las tablas sales_invoices y private.sales_invoice_costs; volver a crear
-- erp_order_add_payment, erp_delivery_confirm y erp_delivery_authorize de las migraciones anteriores.
