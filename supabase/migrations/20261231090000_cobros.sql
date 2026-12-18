-- Cobros de clientes (ADR-131): un depósito se aplica a varias facturas y pedidos del mismo cliente, como
-- «Customer Receipts» de SPS pero amarrado.
--
-- * customer_receipts: el depósito que ya llegó al banco (la app no mueve dinero): cliente, cuenta, fecha, método,
--   referencia, moneda, tipo de cambio y monto. Folio COB-.
-- * Cada aplicación es un renglón de sales_order_payments (cobro de una factura o anticipo de un pedido) creado con
--   erp_order_add_payment: se conservan todas sus reglas (confirmar el pedido con el anticipo mínimo, deal ganado,
--   pólizas V1/V4 con su diferencia cambiaria). receipt_id liga el renglón con su cobro.
-- * Todo el monto se aplica: lo que no va a una factura es anticipo de un pedido del cliente. No hay saldo a favor
--   suelto (decisión de Adrian, 18 dic 2026).
-- * Redondeo: si una factura queda con un saldo de hasta 1.00 de su moneda, se cierra con un ajuste
--   (sales_invoice_roundings) y su póliza V8, que valida el contador.
-- * El anticipo que se registra desde el pedido también crea su cobro, así todo el dinero queda en la misma lista.
-- * Anular: se anula el cobro completo (sus renglones y ajustes), con su reversa; nada se borra.

-- ---------------------------------------------------------------------------
-- 1) Tablas
-- ---------------------------------------------------------------------------
create table if not exists public.customer_receipts (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  account_id uuid not null references public.accounts (id),
  account_name text not null check (char_length(account_name) <= 300),
  received_on date not null,
  bank_account_id uuid not null references public.bank_accounts (id),
  method text not null check (method in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro')),
  reference text check (char_length(reference) <= 120),
  currency_code char(3) not null references public.currencies (code),
  exchange_rate numeric(18, 6) check (exchange_rate > 0),
  amount numeric(14, 2) not null check (amount > 0),
  notes text check (char_length(notes) <= 1000),
  status text not null default 'registrado' check (status in ('registrado', 'anulado')),
  voided_on date,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  void_reason text check (char_length(void_reason) <= 500),
  request_key uuid unique,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id)
);
comment on table public.customer_receipts is 'Cobro de cliente (depósito ya recibido). Se aplica a facturas y anticipos de pedidos en sales_order_payments.';
create index if not exists customer_receipts_account_idx on public.customer_receipts (account_id, received_on desc);
create index if not exists customer_receipts_date_idx on public.customer_receipts (received_on desc, folio desc);
create index if not exists customer_receipts_bank_idx on public.customer_receipts (bank_account_id);
create index if not exists customer_receipts_created_by_idx on public.customer_receipts (created_by);
create index if not exists customer_receipts_voided_by_idx on public.customer_receipts (voided_by);

alter table public.sales_order_payments add column if not exists receipt_id uuid references public.customer_receipts (id);
create index if not exists sales_order_payments_receipt_idx on public.sales_order_payments (receipt_id);
comment on column public.sales_order_payments.receipt_id is 'Cobro (depósito) del que sale este renglón.';

create table if not exists public.sales_invoice_roundings (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.sales_invoices (id),
  receipt_id uuid not null references public.customer_receipts (id),
  amount numeric(14, 2) not null check (amount > 0 and amount <= 1),
  adjusted_on date not null,
  status text not null default 'vigente' check (status in ('vigente', 'anulado')),
  voided_on date,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id)
);
comment on table public.sales_invoice_roundings is 'Saldo de centavos (hasta 1.00) que se cierra al cobrar una factura. Póliza V8.';
create index if not exists sales_invoice_roundings_invoice_idx on public.sales_invoice_roundings (invoice_id);
create index if not exists sales_invoice_roundings_receipt_idx on public.sales_invoice_roundings (receipt_id);
create index if not exists sales_invoice_roundings_created_by_idx on public.sales_invoice_roundings (created_by);
create unique index if not exists sales_invoice_roundings_one_uq on public.sales_invoice_roundings (invoice_id) where status = 'vigente';

-- Solo lectura para Finanzas, Dirección y Contador; todo cambio pasa por las funciones de abajo.
alter table public.customer_receipts enable row level security;
alter table public.sales_invoice_roundings enable row level security;
drop policy if exists customer_receipts_select on public.customer_receipts;
create policy customer_receipts_select on public.customer_receipts for select to authenticated using ((select private.ar_can_read()));
drop policy if exists sales_invoice_roundings_select on public.sales_invoice_roundings;
create policy sales_invoice_roundings_select on public.sales_invoice_roundings for select to authenticated using ((select private.ar_can_read()));
revoke insert, update, delete on public.customer_receipts, public.sales_invoice_roundings from anon, authenticated;

drop trigger if exists customer_receipts_audit on public.customer_receipts;
create trigger customer_receipts_audit after insert or update or delete on public.customer_receipts for each row execute function private.audit_row();
drop trigger if exists sales_invoice_roundings_audit on public.sales_invoice_roundings;
create trigger sales_invoice_roundings_audit after insert or update or delete on public.sales_invoice_roundings for each row execute function private.audit_row();

-- El saldo de la factura descuenta cobros y ajustes por redondeo vigentes.
create or replace function private.erp_invoice_paid(p_invoice uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(amount) from public.sales_order_payments where invoice_id = p_invoice and status = 'registrado'), 0)
       + coalesce((select sum(amount) from public.sales_invoice_roundings where invoice_id = p_invoice and status = 'vigente'), 0);
$$;

-- ---------------------------------------------------------------------------
-- 2) El anticipo desde el pedido también crea su cobro; anularlo anula el cobro si era lo único que tenía.
--    (Mismo cuerpo que en facturar_entregas + el bloque «Cobro».)
-- ---------------------------------------------------------------------------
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
  v_receipt uuid;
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
    raise exception 'El cobro (%) es mayor que el saldo pendiente del pedido % (%). Revisa el importe.',
      to_char(round(v_amount, 2), 'FM999,999,999,990.00'), v_o.folio, to_char(round(v_o.total - coalesce(v_o.paid_total, 0), 2), 'FM999,999,999,990.00')
      using errcode = '23514';
  end if;
  insert into public.sales_order_payments (order_id, folio, received_on, amount, currency_code, exchange_rate, method, reference, deposit_to, bank_account_id, invoice_id, notes, request_key)
  values (p_order, private.next_folio('anticipo'), v_date, round(v_amount, 2), v_o.currency_code,
          nullif(p ->> 'exchange_rate', '')::numeric, p ->> 'method',
          left(nullif(trim(p ->> 'reference'), ''), 120),
          left(v_bank.bank_name || ' ' || v_bank.currency_code || coalesce(' ·' || right(v_bank.account_number, 4), ''), 120),
          v_bank.id, v_inv.id, left(nullif(trim(p ->> 'notes'), ''), 1000), v_key)
  returning id into v_id;

  -- Cobro: si no viene de «Nuevo cobro», el renglón es su propio cobro (para que todo el dinero esté en Cobros).
  if coalesce(current_setting('maya.in_receipt', true), '') <> 'on' then
    insert into public.customer_receipts (folio, account_id, account_name, received_on, bank_account_id, method, reference, currency_code, exchange_rate, amount, notes)
    select private.next_folio('cobro'), a.id, left(coalesce(nullif(a.trade_name, ''), a.legal_name), 300), v_date, v_bank.id, p ->> 'method',
           left(nullif(trim(p ->> 'reference'), ''), 120), v_o.currency_code, nullif(p ->> 'exchange_rate', '')::numeric, round(v_amount, 2),
           left(nullif(trim(p ->> 'notes'), ''), 1000)
      from public.accounts a where a.id = v_o.account_id
    returning id into v_receipt;
    update public.sales_order_payments set receipt_id = v_receipt where id = v_id;
  end if;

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

create or replace function public.erp_order_void_payment(p_payment uuid, p_reason text, p_date date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_p public.sales_order_payments;
  v_o public.sales_orders;
  v_min numeric;
  v_r public.customer_receipts;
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
  -- Un renglón de un cobro con varios documentos se anula desde Cobros (se anula el depósito completo).
  if v_p.receipt_id is not null and coalesce(current_setting('maya.in_receipt', true), '') <> 'on' then
    select * into v_r from public.customer_receipts where id = v_p.receipt_id for update;
    if exists (select 1 from public.sales_order_payments x where x.receipt_id = v_p.receipt_id and x.id <> v_p.id and x.status = 'registrado')
       or exists (select 1 from public.sales_invoice_roundings r where r.receipt_id = v_p.receipt_id and r.status = 'vigente') then
      raise exception 'Este anticipo es parte del cobro %, que también se aplicó a otros documentos. Anúlalo desde Finanzas → Cobros.', v_r.folio
        using errcode = '23514';
    end if;
    update public.customer_receipts set status = 'anulado', voided_on = coalesce(p_date, current_date), voided_at = now(),
           voided_by = auth.uid(), void_reason = left(trim(p_reason), 500)
     where id = v_p.receipt_id and status = 'registrado';
  end if;
  update public.sales_order_payments set status = 'anulado', voided_on = coalesce(p_date, current_date), voided_at = now(),
         voided_by = auth.uid(), void_reason = left(trim(p_reason), 500)
   where id = p_payment;
  perform private.erp_order_recalc(v_p.order_id);
  select * into v_o from public.sales_orders where id = v_p.order_id;

  -- Decisión de Adrian (ADR-051): sin el mínimo de anticipo el pedido vuelve a «por confirmar» y el deal sale de Ganada.
  -- Si ya salió material (remisión entregada) se queda confirmado: lo entregado no se «des-confirma».
  v_min := private.erp_order_min_deposit(v_o.id);  -- % del deal o el general (ADR-060)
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

-- Renglones que ya existían sin cobro: cada uno queda como su propio cobro (con su folio y su anulación).
do $$
declare r record; v_receipt uuid;
begin
  for r in
    select p.*, o.account_id, left(coalesce(nullif(a.trade_name, ''), a.legal_name), 300) as account_name
      from public.sales_order_payments p
      join public.sales_orders o on o.id = p.order_id
      join public.accounts a on a.id = o.account_id
     where p.receipt_id is null and p.bank_account_id is not null
     order by p.created_at
  loop
    insert into public.customer_receipts (folio, account_id, account_name, received_on, bank_account_id, method, reference, currency_code,
                                          exchange_rate, amount, notes, status, voided_on, voided_at, voided_by, void_reason, created_at, created_by)
    values (private.next_folio('cobro'), r.account_id, r.account_name, r.received_on, r.bank_account_id, r.method, r.reference, r.currency_code,
            r.exchange_rate, r.amount, r.notes, r.status, r.voided_on, r.voided_at, r.voided_by, r.void_reason, r.created_at, r.created_by)
    returning id into v_receipt;
    update public.sales_order_payments set receipt_id = v_receipt where id = r.id;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3) Datos para «Nuevo cobro»
-- ---------------------------------------------------------------------------
create or replace function private.ar_can_manage()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('finance.receivables.manage'));
$$;
revoke all on function private.ar_can_manage() from public, anon;
grant execute on function private.ar_can_manage() to authenticated;

-- Clientes con algo por cobrar: pedidos abiertos o facturas con saldo.
create or replace function public.erp_receipt_customers()
returns table (id uuid, name text, code text, currencies text[])
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (select private.ar_can_manage()) then
    raise exception 'Los cobros los registra Cobranza.' using errcode = '42501';
  end if;
  return query
  with c as (
    select o.account_id, o.currency_code::text as cur from public.sales_orders o
     where o.status in ('por_confirmar', 'confirmado') and round(o.total - coalesce(o.paid_total, 0), 2) > 0
    union
    select o.account_id, i.currency_code from public.sales_invoices i join public.sales_orders o on o.id = i.order_id
     where i.status = 'vigente' and round(i.total - i.advance_applied - private.erp_invoice_paid(i.id), 2) > 0
  )
  select a.id, coalesce(nullif(a.trade_name, ''), a.legal_name), coalesce(a.code, a.customer_number::text), array_agg(distinct c.cur order by c.cur)
    from c join public.accounts a on a.id = c.account_id
   group by a.id, a.trade_name, a.legal_name, a.code, a.customer_number
   order by 2;
end $$;
revoke all on function public.erp_receipt_customers() from public, anon;
grant execute on function public.erp_receipt_customers() to authenticated;

-- Facturas con saldo (de la más vencida a la más nueva) y pedidos abiertos del cliente en una moneda.
create or replace function public.erp_receipt_open_docs(p_account uuid, p_currency text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_days integer; v_inv jsonb; v_ord jsonb;
begin
  if not (select private.ar_can_manage()) then
    raise exception 'Los cobros los registra Cobranza.' using errcode = '42501';
  end if;
  select coalesce(nullif(a.credit_days, 0), pt.days, 0) into v_days
    from public.accounts a left join public.payment_terms pt on pt.code = a.payment_terms_code where a.id = p_account;
  select coalesce(jsonb_agg(x order by x ->> 'due', x ->> 'date', x ->> 'delivery_folio'), '[]'::jsonb) into v_inv from (
    select jsonb_build_object('id', i.id, 'order_id', o.id, 'order_folio', o.folio, 'delivery_folio', d.folio, 'cfdi_uuid', i.cfdi_uuid,
             'date', i.cfdi_date, 'due', i.cfdi_date + coalesce(v_days, 0), 'total', i.total,
             'balance', round(i.total - i.advance_applied - private.erp_invoice_paid(i.id), 2)) as x
      from public.sales_invoices i
      join public.sales_orders o on o.id = i.order_id
      join public.sales_deliveries d on d.id = i.delivery_id
     where o.account_id = p_account and i.status = 'vigente' and i.currency_code = p_currency
       and round(i.total - i.advance_applied - private.erp_invoice_paid(i.id), 2) > 0
  ) s;
  select coalesce(jsonb_agg(x order by x ->> 'date', x ->> 'folio'), '[]'::jsonb) into v_ord from (
    select jsonb_build_object('id', o.id, 'folio', o.folio, 'project', o.project_name, 'status', o.status,
             'date', (o.created_at at time zone 'America/Mexico_City')::date, 'total', o.total, 'paid', coalesce(o.paid_total, 0),
             'room', round(o.total - coalesce(o.paid_total, 0), 2),
             'min_needed', case when o.status = 'por_confirmar'
                                then greatest(round(o.total * coalesce(private.erp_order_min_deposit(o.id), 50) / 100, 2) - coalesce(o.paid_total, 0), 0)
                                else 0 end) as x
      from public.sales_orders o
     where o.account_id = p_account and o.currency_code = p_currency and o.status in ('por_confirmar', 'confirmado')
       and round(o.total - coalesce(o.paid_total, 0), 2) > 0
  ) s;
  return jsonb_build_object('credit_days', coalesce(v_days, 0), 'invoices', v_inv, 'orders', v_ord);
end $$;
revoke all on function public.erp_receipt_open_docs(uuid, text) from public, anon;
grant execute on function public.erp_receipt_open_docs(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Registrar y anular el cobro
-- ---------------------------------------------------------------------------
create or replace function public.erp_receipt_create(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_key uuid := nullif(p ->> 'request_key', '')::uuid;
  v_acc public.accounts;
  v_bank public.bank_accounts;
  v_amount numeric := round(nullif(p ->> 'amount', '')::numeric, 2);
  v_date date := coalesce(nullif(p ->> 'received_on', '')::date, current_date);
  v_rate numeric := nullif(p ->> 'exchange_rate', '')::numeric;
  v_apps jsonb := coalesce(p -> 'applications', '[]'::jsonb);
  v_rounds jsonb := coalesce(p -> 'roundings', '[]'::jsonb);
  v_sum numeric;
  v_folio text;
  a jsonb;
  v_amt numeric;
  v_inv public.sales_invoices;
  v_o public.sales_orders;
  v_pay uuid;
  v_bal numeric;
begin
  if not (select private.ar_can_manage()) then
    raise exception 'Los cobros los registra Cobranza (permiso «finance.receivables.manage»).' using errcode = '42501';
  end if;
  if v_key is not null then
    select id into v_id from public.customer_receipts where request_key = v_key;
    if v_id is not null then return v_id; end if;
  end if;
  select * into v_acc from public.accounts where id = nullif(p ->> 'account_id', '')::uuid;
  if not found then raise exception 'Elige el cliente.' using errcode = '23514'; end if;
  select * into v_bank from public.bank_accounts where id = nullif(p ->> 'bank_account_id', '')::uuid and is_active;
  if not found then raise exception 'Elige la cuenta bancaria donde entró el depósito.' using errcode = '23514'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Escribe el monto recibido.' using errcode = '23514'; end if;
  if v_date > current_date then raise exception 'La fecha del depósito no puede ser futura.' using errcode = '23514'; end if;
  if coalesce(p ->> 'method', '') not in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro') then
    raise exception 'Elige el método.' using errcode = '23514';
  end if;
  if v_bank.currency_code = 'MXN' then
    v_rate := null;
  elsif v_rate is null or v_rate <= 0 then
    raise exception 'Escribe el tipo de cambio del depósito.' using errcode = '23514';
  end if;
  if jsonb_typeof(v_apps) <> 'array' or jsonb_typeof(v_rounds) <> 'array' then
    raise exception 'Revisa las aplicaciones del cobro.' using errcode = '22023';
  end if;
  select coalesce(sum(round((x ->> 'amount')::numeric, 2)), 0) into v_sum
    from jsonb_array_elements(v_apps) x where coalesce((x ->> 'amount')::numeric, 0) > 0;
  if v_sum <> v_amount then
    raise exception 'Aplica todo el monto (% de %): lo que no va a una factura queda como anticipo de un pedido del cliente.',
      to_char(v_sum, 'FM999,999,999,990.00'), to_char(v_amount, 'FM999,999,999,990.00') using errcode = '23514';
  end if;
  if (select count(*) from jsonb_array_elements(v_apps) x where coalesce((x ->> 'amount')::numeric, 0) > 0)
     <> (select count(distinct coalesce('f' || (x ->> 'invoice_id'), 'p' || (x ->> 'order_id'))) from jsonb_array_elements(v_apps) x where coalesce((x ->> 'amount')::numeric, 0) > 0) then
    raise exception 'Un documento aparece dos veces en el cobro.' using errcode = '23514';
  end if;

  v_folio := private.next_folio('cobro');
  insert into public.customer_receipts (folio, account_id, account_name, received_on, bank_account_id, method, reference, currency_code,
                                        exchange_rate, amount, notes, request_key)
  values (v_folio, v_acc.id, left(coalesce(nullif(v_acc.trade_name, ''), v_acc.legal_name), 300), v_date, v_bank.id, p ->> 'method',
          left(nullif(trim(p ->> 'reference'), ''), 120), v_bank.currency_code, v_rate, v_amount,
          left(nullif(trim(p ->> 'notes'), ''), 1000), v_key)
  returning id into v_id;

  perform set_config('maya.in_receipt', 'on', true);
  -- Primero las facturas y después los anticipos.
  for a in
    select x from jsonb_array_elements(v_apps) with ordinality as t(x, n)
     where coalesce((x ->> 'amount')::numeric, 0) > 0
     order by (x ->> 'invoice_id') is null, n
  loop
    v_amt := round((a ->> 'amount')::numeric, 2);
    v_inv := null;
    if nullif(a ->> 'invoice_id', '') is not null then
      select * into v_inv from public.sales_invoices where id = (a ->> 'invoice_id')::uuid and status = 'vigente';
      if not found then raise exception 'Una factura del cobro ya no está vigente. Vuelve a cargar sus documentos.' using errcode = '23514'; end if;
      select * into v_o from public.sales_orders where id = v_inv.order_id;
      if v_inv.currency_code <> v_bank.currency_code then
        raise exception 'La factura de la remisión del pedido % es en % y el depósito en %.', v_o.folio, v_inv.currency_code, v_bank.currency_code using errcode = '23514';
      end if;
    else
      select * into v_o from public.sales_orders where id = nullif(a ->> 'order_id', '')::uuid;
      if not found then raise exception 'Elige el pedido del anticipo.' using errcode = '23514'; end if;
      if v_o.status not in ('por_confirmar', 'confirmado') then
        raise exception 'El pedido % está %: no recibe anticipos.', v_o.folio, v_o.status using errcode = '23514';
      end if;
    end if;
    if v_o.account_id <> v_acc.id then
      raise exception 'El pedido % es de otro cliente.', v_o.folio using errcode = '23514';
    end if;
    if v_o.currency_code <> v_bank.currency_code then
      raise exception 'El pedido % es en % y el depósito en %.', v_o.folio, v_o.currency_code, v_bank.currency_code using errcode = '23514';
    end if;
    v_pay := public.erp_order_add_payment(v_o.id, jsonb_build_object(
      'amount', v_amt, 'received_on', v_date, 'method', p ->> 'method', 'reference', p ->> 'reference',
      'bank_account_id', v_bank.id, 'invoice_id', v_inv.id, 'exchange_rate', v_rate, 'notes', 'Cobro ' || v_folio));
    update public.sales_order_payments set receipt_id = v_id where id = v_pay;
  end loop;

  -- Saldos de centavos que se cierran con este cobro (solo facturas cobradas en él).
  for a in select x from jsonb_array_elements(v_rounds) x loop
    select * into v_inv from public.sales_invoices where id = nullif(a ->> 'invoice_id', '')::uuid and status = 'vigente' for update;
    if not found or not exists (select 1 from public.sales_order_payments x where x.receipt_id = v_id and x.invoice_id = v_inv.id) then
      raise exception 'El redondeo solo se aplica a una factura cobrada en este mismo cobro.' using errcode = '23514';
    end if;
    v_bal := round(v_inv.total - v_inv.advance_applied - private.erp_invoice_paid(v_inv.id), 2);
    if v_bal <= 0 or v_bal > 1 then
      raise exception 'El redondeo es para saldos de hasta 1.00; esta factura queda con %.', to_char(v_bal, 'FM999,999,999,990.00') using errcode = '23514';
    end if;
    if round(coalesce((a ->> 'amount')::numeric, 0), 2) <> v_bal then
      raise exception 'El redondeo debe ser igual al saldo que queda (%).', to_char(v_bal, 'FM999,999,999,990.00') using errcode = '23514';
    end if;
    insert into public.sales_invoice_roundings (invoice_id, receipt_id, amount, adjusted_on) values (v_inv.id, v_id, v_bal, v_date);
    update public.sales_deliveries set updated_at = now() where id = v_inv.delivery_id;
  end loop;
  perform set_config('maya.in_receipt', 'off', true);
  return v_id;
end $$;
revoke all on function public.erp_receipt_create(jsonb) from public, anon;
grant execute on function public.erp_receipt_create(jsonb) to authenticated;

create or replace function public.erp_receipt_void(p_receipt uuid, p_reason text, p_date date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_r public.customer_receipts; v_date date := coalesce(p_date, current_date); x record;
begin
  if not (select private.ar_can_manage()) then
    raise exception 'Los cobros los anula Cobranza.' using errcode = '42501';
  end if;
  select * into v_r from public.customer_receipts where id = p_receipt for update;
  if not found then raise exception 'El cobro no existe.' using errcode = '23503'; end if;
  if v_r.status = 'anulado' then raise exception 'El cobro ya estaba anulado.' using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se anula.' using errcode = '23514'; end if;
  if v_date < v_r.received_on then raise exception 'La fecha de anulación no puede ser anterior al depósito.' using errcode = '23514'; end if;
  if v_date > current_date then raise exception 'La fecha de anulación no puede ser futura.' using errcode = '23514'; end if;
  perform set_config('maya.in_receipt', 'on', true);
  update public.sales_invoice_roundings set status = 'anulado', voided_on = v_date where receipt_id = p_receipt and status = 'vigente';
  for x in select id from public.sales_order_payments where receipt_id = p_receipt and status = 'registrado' order by invoice_id is null loop
    perform public.erp_order_void_payment(x.id, p_reason, v_date);
  end loop;
  update public.customer_receipts set status = 'anulado', voided_on = v_date, voided_at = now(), voided_by = auth.uid(),
         void_reason = left(trim(p_reason), 500)
   where id = p_receipt;
  perform set_config('maya.in_receipt', 'off', true);
end $$;
revoke all on function public.erp_receipt_void(uuid, text, date) from public, anon;
grant execute on function public.erp_receipt_void(uuid, text, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Lista y detalle (Finanzas de solo lectura puede no ver pedidos: todo sale de aquí, sin costos)
-- ---------------------------------------------------------------------------
create or replace function public.erp_receipts(p_id uuid default null)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.ar_can_read()) then
    raise exception 'Los cobros los ven Finanzas y Dirección.' using errcode = '42501';
  end if;
  return query
  select jsonb_build_object(
    'id', r.id, 'folio', r.folio, 'account_id', r.account_id, 'account_name', r.account_name, 'received_on', r.received_on,
    'bank_account_id', r.bank_account_id, 'bank_name', b.bank_name, 'bank_last4', right(b.account_number, 4),
    'method', r.method, 'reference', r.reference, 'currency_code', r.currency_code, 'exchange_rate', r.exchange_rate,
    'amount', r.amount, 'notes', r.notes, 'status', r.status, 'voided_on', r.voided_on, 'void_reason', r.void_reason,
    'created_at', r.created_at, 'created_by', r.created_by,
    'apps', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'folio', p.folio, 'kind', case when p.invoice_id is null then 'anticipo' else 'factura' end,
               'order_id', o.id, 'order_folio', o.folio, 'project', o.project_name, 'invoice_id', p.invoice_id,
               'delivery_folio', d.folio, 'cfdi_uuid', i.cfdi_uuid, 'amount', p.amount, 'status', p.status)
             order by p.invoice_id is null, o.folio, d.folio)
        from public.sales_order_payments p
        join public.sales_orders o on o.id = p.order_id
        left join public.sales_invoices i on i.id = p.invoice_id
        left join public.sales_deliveries d on d.id = i.delivery_id
       where p.receipt_id = r.id), '[]'::jsonb),
    'roundings', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'invoice_id', x.invoice_id, 'delivery_folio', d.folio, 'order_folio', o.folio,
                                          'amount', x.amount, 'status', x.status))
        from public.sales_invoice_roundings x
        join public.sales_invoices i on i.id = x.invoice_id
        join public.sales_deliveries d on d.id = i.delivery_id
        join public.sales_orders o on o.id = i.order_id
       where x.receipt_id = r.id), '[]'::jsonb))
    from public.customer_receipts r
    left join public.bank_accounts b on b.id = r.bank_account_id
   where p_id is null or r.id = p_id
   order by r.received_on desc, r.folio desc
   limit 2000;
end $$;
revoke all on function public.erp_receipts(uuid) from public, anon;
grant execute on function public.erp_receipts(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Cartera con los ajustes por redondeo (mismo cuerpo que en cartera + los ajustes)
-- ---------------------------------------------------------------------------
create or replace function public.erp_receivables_open(p_as_of date default current_date, p_account uuid default null)
returns table (
  kind text, id uuid, account_id uuid, account_name text, account_code text, seller_name text, terms text,
  credit_days integer, credit_limit numeric, credit_currency text, credit_blocked boolean,
  order_id uuid, order_folio text, job_name text, delivery_folio text, cfdi_uuid text,
  date date, currency text, total numeric, paid numeric, balance numeric
) language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_as_of date := least(coalesce(p_as_of, current_date), current_date);
begin
  if not (select private.ar_can_read()) then
    raise exception 'La cartera la ven Finanzas y Dirección.' using errcode = '42501';
  end if;
  return query
  with pay as (
    -- Cobros vivos al corte
    select p.order_id, p.invoice_id, p.amount, p.received_on
      from public.sales_order_payments p
     where p.received_on <= v_as_of
       and (p.status = 'registrado' or (p.status = 'anulado' and coalesce(p.voided_on, (p.voided_at at time zone 'America/Mexico_City')::date) > v_as_of))
    union all
    -- Ajustes por redondeo vivos al corte (cuentan como cobro de la factura)
    select i.order_id, r.invoice_id, r.amount, r.adjusted_on
      from public.sales_invoice_roundings r
      join public.sales_invoices i on i.id = r.invoice_id
     where r.adjusted_on <= v_as_of
       and (r.status = 'vigente' or (r.status = 'anulado' and r.voided_on > v_as_of))
  ),
  inv as (
    -- Facturas vigentes al corte
    select i.*
      from public.sales_invoices i
     where i.cfdi_date <= v_as_of
       and (i.status = 'vigente' or (i.status = 'cancelada' and (i.cancelled_at at time zone 'America/Mexico_City')::date > v_as_of))
  ),
  cust as (
    select a.id, coalesce(nullif(a.trade_name, ''), a.legal_name) as name,
           coalesce(a.code, a.customer_number::text) as code,
           nullif(pr.full_name, '') as seller,
           coalesce(pt.name, a.payment_terms_code) as terms,
           coalesce(nullif(a.credit_days, 0), pt.days, 0) as credit_days,
           a.credit_limit, a.credit_currency::text as credit_currency, coalesce(a.credit_blocked, false) as credit_blocked
      from public.accounts a
      left join public.profiles pr on pr.id = a.owner_id
      left join public.payment_terms pt on pt.code = a.payment_terms_code
  )
  select 'factura'::text, i.id, o.account_id, c.name, c.code, c.seller, c.terms,
         c.credit_days, c.credit_limit, c.credit_currency, c.credit_blocked,
         o.id, o.folio, o.project_name, d.folio, i.cfdi_uuid,
         i.cfdi_date, i.currency_code::text, i.total,
         round(i.advance_applied + coalesce((select sum(x.amount) from pay x where x.invoice_id = i.id), 0), 2),
         round(i.total - i.advance_applied - coalesce((select sum(x.amount) from pay x where x.invoice_id = i.id), 0), 2)
    from inv i
    join public.sales_orders o on o.id = i.order_id
    join public.sales_deliveries d on d.id = i.delivery_id
    join cust c on c.id = o.account_id
   where (p_account is null or o.account_id = p_account)
     and round(i.total - i.advance_applied - coalesce((select sum(x.amount) from pay x where x.invoice_id = i.id), 0), 2) > 0
  union all
  select 'anticipo'::text, o.id, o.account_id, c.name, c.code, c.seller, c.terms,
         c.credit_days, c.credit_limit, c.credit_currency, c.credit_blocked,
         o.id, o.folio, o.project_name, null::text, null::text,
         (select max(x.received_on) from pay x where x.order_id = o.id and x.invoice_id is null),
         o.currency_code::text, dep.collected, dep.applied, round(dep.collected - dep.applied, 2)
    from public.sales_orders o
    join cust c on c.id = o.account_id
    cross join lateral (
      select coalesce((select sum(x.amount) from pay x where x.order_id = o.id and x.invoice_id is null), 0) as collected,
             coalesce((select sum(i.advance_applied) from inv i where i.order_id = o.id), 0) as applied
    ) dep
   where (p_account is null or o.account_id = p_account)
     and round(dep.collected - dep.applied, 2) > 0;
end $$;
revoke all on function public.erp_receivables_open(date, uuid) from public, anon;
grant execute on function public.erp_receivables_open(date, uuid) to authenticated;

create or replace function public.erp_customer_moves(p_account uuid)
returns table (id uuid, date date, kind text, doc text, order_id uuid, order_folio text, reference text, currency text, charge numeric, credit numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not (select private.ar_can_read()) then
    raise exception 'La cartera la ven Finanzas y Dirección.' using errcode = '42501';
  end if;
  return query
  -- Facturas: cargo en la fecha del CFDI
  select i.id, i.cfdi_date, 'factura'::text, 'Factura · remisión ' || d.folio, o.id, o.folio,
         'UUID ' || upper(left(i.cfdi_uuid, 8)), i.currency_code::text, i.total, 0::numeric
    from public.sales_invoices i
    join public.sales_orders o on o.id = i.order_id
    join public.sales_deliveries d on d.id = i.delivery_id
   where o.account_id = p_account
  union all
  -- Factura cancelada: se revierte en la fecha de cancelación
  select i.id, (i.cancelled_at at time zone 'America/Mexico_City')::date, 'cancelacion'::text, 'Cancelación de la factura · remisión ' || d.folio,
         o.id, o.folio, nullif(i.cancel_reason, ''), i.currency_code::text, 0::numeric, i.total
    from public.sales_invoices i
    join public.sales_orders o on o.id = i.order_id
    join public.sales_deliveries d on d.id = i.delivery_id
   where o.account_id = p_account and i.status = 'cancelada' and i.cancelled_at is not null
  union all
  -- Anticipos (sin factura) y cobros (ligados a una factura): abono en la fecha recibida
  select p.id, p.received_on, case when p.invoice_id is null then 'anticipo' else 'cobro' end,
         case when p.invoice_id is null then 'Anticipo ' else 'Cobro ' end || p.folio || coalesce(' · ' || r.folio, ''),
         o.id, o.folio, nullif(concat_ws(' · ', initcap(p.method), nullif(p.reference, '')), ''), p.currency_code::text, 0::numeric, p.amount
    from public.sales_order_payments p
    join public.sales_orders o on o.id = p.order_id
    left join public.customer_receipts r on r.id = p.receipt_id
   where o.account_id = p_account
  union all
  -- Cobro anulado: se revierte en la fecha de anulación
  select p.id, coalesce(p.voided_on, (p.voided_at at time zone 'America/Mexico_City')::date), 'cancelacion'::text, 'Anulación ' || p.folio,
         o.id, o.folio, nullif(p.void_reason, ''), p.currency_code::text, p.amount, 0::numeric
    from public.sales_order_payments p
    join public.sales_orders o on o.id = p.order_id
   where o.account_id = p_account and p.status = 'anulado' and coalesce(p.voided_on, (p.voided_at at time zone 'America/Mexico_City')::date) is not null
  union all
  -- Ajuste por redondeo: abono en la fecha del cobro
  select x.id, x.adjusted_on, 'ajuste'::text, 'Ajuste por redondeo · remisión ' || d.folio || ' · ' || r.folio,
         o.id, o.folio, null::text, i.currency_code::text, 0::numeric, x.amount
    from public.sales_invoice_roundings x
    join public.sales_invoices i on i.id = x.invoice_id
    join public.sales_deliveries d on d.id = i.delivery_id
    join public.sales_orders o on o.id = i.order_id
    join public.customer_receipts r on r.id = x.receipt_id
   where o.account_id = p_account
  union all
  -- Ajuste anulado
  select x.id, x.voided_on, 'cancelacion'::text, 'Anulación del ajuste por redondeo · ' || r.folio,
         o.id, o.folio, null::text, i.currency_code::text, x.amount, 0::numeric
    from public.sales_invoice_roundings x
    join public.sales_invoices i on i.id = x.invoice_id
    join public.sales_orders o on o.id = i.order_id
    join public.customer_receipts r on r.id = x.receipt_id
   where o.account_id = p_account and x.status = 'anulado' and x.voided_on is not null;
end $$;
revoke all on function public.erp_customer_moves(uuid) from public, anon;
grant execute on function public.erp_customer_moves(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7) Póliza del ajuste por redondeo (V8, por validar con el contador)
-- ---------------------------------------------------------------------------
insert into public.acc_rules (code, grp, name, trigger_text, date_basis, status, notes, position)
values ('V8', 'ventas', 'Ajuste por redondeo en cobro',
        'Al cerrar con el cobro un saldo de centavos de una factura (hasta 1.00 de su moneda).', 'deposito', 'por_validar',
        'Propuesta: cargo a descuentos y devoluciones sobre ventas, abono a clientes. El contador confirma la cuenta y si se separa el IVA.', 8)
on conflict (code) do nothing;
insert into public.acc_rule_lines (rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
select * from (values
  ('V8', 1, 'cargo', '4002-000-000', null::text, 'total', 'pedido', 'documento'),
  ('V8', 2, 'abono', '1103-000-000', null::text, 'total', 'cliente', 'documento')
) v(rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
where not exists (select 1 from public.acc_rule_lines where rule_code = 'V8');

create or replace function private.acc_sync_rounding(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.sales_invoice_roundings; i public.sales_invoices; o public.sales_orders; r public.customer_receipts; v_cust text; v_fx numeric;
begin
  select * into x from public.sales_invoice_roundings where id = p_id;
  if not found then return; end if;
  select * into i from public.sales_invoices where id = x.invoice_id;
  select * into o from public.sales_orders where id = i.order_id;
  select * into r from public.customer_receipts where id = x.receipt_id;
  select a.legal_name into v_cust from public.accounts a where a.id = o.account_id;
  -- Al tipo de cambio de la factura: el saldo que se cierra es el de la factura.
  v_fx := case when i.currency_code = 'MXN' then 1 else coalesce(i.exchange_rate, private.acc_fx(i.currency_code, i.cfdi_date)) end;
  perform private.acc_sync('V8', x.adjusted_on, 'redondeo', x.id,
    left('Ajuste por redondeo · ' || r.folio || ' · factura ' || upper(left(i.cfdi_uuid, 8)) || ' · pedido ' || o.folio || coalesce(' · ' || v_cust, ''), 200),
    case when x.status = 'vigente' then jsonb_build_object('total', x.amount) end,
    jsonb_build_object('pedido', jsonb_build_object('id', o.id, 'label', o.folio), 'cliente', jsonb_build_object('id', o.account_id, 'label', v_cust)),
    i.currency_code, v_fx, null, null, null, null, x.voided_on, null);
end $$;
revoke all on function private.acc_sync_rounding(uuid) from public, anon, authenticated;
create or replace function private.acc_on_rounding() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.acc_sync_rounding(new.id); return null; end $$;
revoke all on function private.acc_on_rounding() from public, anon, authenticated;
drop trigger if exists acc_sync_rounding on public.sales_invoice_roundings;
create constraint trigger acc_sync_rounding after insert or update on public.sales_invoice_roundings
  deferrable initially deferred for each row execute function private.acc_on_rounding();

-- ---------------------------------------------------------------------------
-- 8) Tiempo real: el canal de cartera también avisa de cobros y ajustes (solo ids, sin datos)
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_receivables()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v jsonb := to_jsonb(coalesce(new, old));
begin
  begin
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', tg_table_name, 'record', jsonb_build_object(
                            'id', v ->> 'id', 'order_id', v ->> 'order_id',
                            'receipt_id', case when tg_table_name = 'customer_receipts' then v ->> 'id' else v ->> 'receipt_id' end)),
                          tg_op, 'erp:receivables:all', true);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_receivables() from public, anon, authenticated;
drop trigger if exists customer_receipts_receivables_rt on public.customer_receipts;
create trigger customer_receipts_receivables_rt after insert or update on public.customer_receipts for each row execute function private.erp_broadcast_receivables();
drop trigger if exists sales_invoice_roundings_receivables_rt on public.sales_invoice_roundings;
create trigger sales_invoice_roundings_receivables_rt after insert or update on public.sales_invoice_roundings for each row execute function private.erp_broadcast_receivables();

-- Avance del ERP: Cobros en construcción (Adrian decide «Listo»).
update public.erp_module_items set done = true where module_code = 'cobros' and label in ('Aplicación automática', 'Residuos', 'Ganancia o pérdida cambiaria');
update public.erp_module_items set done = true where module_code = 'cartera' and label = 'Antigüedad';
update public.erp_modules set status = 'construccion', updated_at = now() where code = 'cobros' and status = 'pendiente';
