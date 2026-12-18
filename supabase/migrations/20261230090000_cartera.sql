-- Cartera (ADR-130): cuentas por cobrar con antigüedad y estado de cuenta del cliente.
-- Solo lectura: no cambia ningún dato ni regla de cobro. Lo ven Finanzas, Dirección, Contador y Administración
-- (finance.read o finance.receivables.manage).
--
-- * Partida abierta = factura de entrega vigente con saldo (total − anticipo aplicado − cobros ligados) o el
--   anticipo de un pedido que todavía no se aplica a ninguna factura.
-- * «Al día» (p_as_of): cuenta lo que existía a esa fecha. Una factura cancelada después del corte o un cobro
--   anulado después del corte siguen contando para ese corte.
-- * Estado de cuenta: facturas = cargos; anticipos y cobros = abonos; una factura cancelada o un cobro anulado
--   aparecen otra vez en su fecha de cancelación con el signo contrario. Cada moneda por separado.

create or replace function private.ar_can_read()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('finance.read')) or (select private.has_permission('finance.receivables.manage'));
$$;
revoke all on function private.ar_can_read() from public, anon;
grant execute on function private.ar_can_read() to authenticated;

-- ---------------------------------------------------------------------------
-- Partidas abiertas al corte (una fila por factura con saldo y por pedido con anticipo sin aplicar)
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

-- ---------------------------------------------------------------------------
-- Movimientos del cliente para su estado de cuenta (todas las monedas; la pantalla filtra el periodo)
-- ---------------------------------------------------------------------------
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
         case when p.invoice_id is null then 'Anticipo ' else 'Cobro ' end || p.folio,
         o.id, o.folio, nullif(concat_ws(' · ', initcap(p.method), nullif(p.reference, '')), ''), p.currency_code::text, 0::numeric, p.amount
    from public.sales_order_payments p
    join public.sales_orders o on o.id = p.order_id
   where o.account_id = p_account
  union all
  -- Cobro anulado: se revierte en la fecha de anulación
  select p.id, coalesce(p.voided_on, (p.voided_at at time zone 'America/Mexico_City')::date), 'cancelacion'::text, 'Anulación ' || p.folio,
         o.id, o.folio, nullif(p.void_reason, ''), p.currency_code::text, p.amount, 0::numeric
    from public.sales_order_payments p
    join public.sales_orders o on o.id = p.order_id
   where o.account_id = p_account and p.status = 'anulado' and coalesce(p.voided_on, (p.voided_at at time zone 'America/Mexico_City')::date) is not null;
end $$;
revoke all on function public.erp_customer_moves(uuid) from public, anon;
grant execute on function public.erp_customer_moves(uuid) to authenticated;

-- Datos del cliente para el estado de cuenta (Finanzas puede no tener permiso de ver cuentas del CRM)
create or replace function public.erp_customer_header(p_account uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.ar_can_read()) then
    raise exception 'La cartera la ven Finanzas y Dirección.' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'id', a.id, 'name', coalesce(nullif(a.trade_name, ''), a.legal_name), 'legal_name', a.legal_name,
      'code', coalesce(a.code, a.customer_number::text), 'rfc', a.rfc, 'seller', nullif(pr.full_name, ''),
      'terms', coalesce(pt.name, a.payment_terms_code), 'credit_days', coalesce(nullif(a.credit_days, 0), pt.days, 0),
      'credit_limit', a.credit_limit, 'credit_currency', a.credit_currency, 'credit_blocked', coalesce(a.credit_blocked, false),
      'email', coalesce(nullif(a.accounting_email, ''), a.email))
      from public.accounts a
      left join public.profiles pr on pr.id = a.owner_id
      left join public.payment_terms pt on pt.code = a.payment_terms_code
     where a.id = p_account and a.is_customer
  );
end $$;
revoke all on function public.erp_customer_header(uuid) from public, anon;
grant execute on function public.erp_customer_header(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Tiempo real: canal propio «erp:receivables:all» que solo dice qué pedido cambió (sin datos), para que Finanzas
-- de solo lectura (Dirección, Contador) refresque la cartera sin recibir pedidos que no puede leer.
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_receivables()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', tg_table_name, 'record', jsonb_build_object('order_id', coalesce(new.order_id, old.order_id))),
                          tg_op, 'erp:receivables:all', true);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_receivables() from public, anon, authenticated;
drop trigger if exists sales_invoices_receivables_rt on public.sales_invoices;
create trigger sales_invoices_receivables_rt after insert or update on public.sales_invoices for each row execute function private.erp_broadcast_receivables();
drop trigger if exists sales_order_payments_receivables_rt on public.sales_order_payments;
create trigger sales_order_payments_receivables_rt after insert or update on public.sales_order_payments for each row execute function private.erp_broadcast_receivables();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_receivables_read') then
    create policy maya_realtime_erp_receivables_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (select realtime.topic()) = 'erp:receivables:all' and (select private.ar_can_read())
    );
  end if;
end $$;

-- Avance del ERP: Cartera · Antigüedad y Estado de cuenta en construcción (Adrian decide «Listo»).
update public.erp_module_items set done = true where module_code = 'cartera' and label in ('Antigüedad', 'Estado de cuenta');
update public.erp_modules set status = 'construccion', updated_at = now() where code = 'cartera' and status = 'pendiente';
