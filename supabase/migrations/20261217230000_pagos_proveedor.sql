-- Compras con control (parte 2a): pagos a proveedor y anticipos, como «Payments» de SPS pero amarrados.
--
-- * Un pago a proveedor registra el dinero que ya salió del banco (la app no mueve dinero). Se aplica a las
--   facturas abiertas del proveedor (SIPL o facturas de gasto) en la misma moneda.
-- * Lo que no se aplica queda como ANTICIPO y debe ligarse a su OC (proveedor de material) o a la SIPL / embarque
--   que cubre (agente aduanal o forwarder): «todo pago va a una factura o es anticipo ligado» (control de Marco).
-- * Después, el anticipo se aplica a la factura cuando llega.
-- * Pólizas: C7 pago aplicado al momento (proveedor contra banco), C1 anticipo (1108 contra banco),
--   C3 aplicación posterior (proveedor contra 1108 al tipo de cambio del anticipo; la diferencia cambiaria la
--   pone el motor). Nada se borra: cancelar o revertir genera su reversa.

insert into public.document_series (doc_type, name, prefix, next_number, padding, is_active)
values ('pago_proveedor', 'Pago a proveedor', 'PP', 1, 4, true)
on conflict (doc_type) do nothing;

-- ------------------------------------------------------------------ tablas
create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  supplier_id uuid not null references public.accounts(id),
  paid_on date not null,
  bank_account_id uuid not null references public.bank_accounts(id),
  method text not null check (method in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro')),
  reference text check (char_length(reference) <= 80),
  currency_code character(3) not null,
  exchange_rate numeric not null check (exchange_rate > 0),
  amount numeric not null check (amount > 0),
  po_id uuid references public.purchase_orders(id),
  sipl_id uuid references public.supplier_invoices(id),
  notes text check (char_length(notes) <= 1000),
  status text not null default 'registrado' check (status in ('registrado', 'cancelado')),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id),
  cancel_reason text check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  updated_at timestamptz not null default now()
);
create index if not exists supplier_payments_supplier_idx on public.supplier_payments (supplier_id, paid_on desc);
create index if not exists supplier_payments_po_idx on public.supplier_payments (po_id) where po_id is not null;
create index if not exists supplier_payments_sipl_idx on public.supplier_payments (sipl_id) where sipl_id is not null;

create table if not exists public.supplier_payment_applications (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.supplier_payments(id),
  doc_type text not null check (doc_type in ('sipl', 'gasto')),
  sipl_id uuid references public.supplier_invoices(id),
  bill_id uuid references public.vendor_bills(id),
  amount numeric not null check (amount > 0),
  applied_on date not null,
  with_payment boolean not null default false,   -- aplicada al registrar el pago (C7) o después a un anticipo (C3)
  status text not null default 'vigente' check (status in ('vigente', 'revertida')),
  reverted_at timestamptz,
  reverted_by uuid references auth.users(id),
  revert_reason text check (char_length(revert_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  check ((doc_type = 'sipl') = (sipl_id is not null) and (doc_type = 'gasto') = (bill_id is not null))
);
create index if not exists spa_payment_idx on public.supplier_payment_applications (payment_id);
create index if not exists spa_sipl_idx on public.supplier_payment_applications (sipl_id) where sipl_id is not null;
create index if not exists spa_bill_idx on public.supplier_payment_applications (bill_id) where bill_id is not null;

-- Quién ve pagos: Cuentas por pagar, Finanzas y quien ve costos de compra.
create or replace function private.can_read_supplier_payments()
returns boolean language sql stable security definer set search_path to '' as $$
  select (select private.has_permission('finance.payables.manage')) or (select private.has_permission('finance.read'))
      or (select private.can_read_purchase_costs());
$$;

alter table public.supplier_payments enable row level security;
alter table public.supplier_payment_applications enable row level security;
drop policy if exists supplier_payments_select on public.supplier_payments;
create policy supplier_payments_select on public.supplier_payments for select to authenticated using ((select private.can_read_supplier_payments()));
drop policy if exists supplier_payment_applications_select on public.supplier_payment_applications;
create policy supplier_payment_applications_select on public.supplier_payment_applications for select to authenticated using ((select private.can_read_supplier_payments()));
grant select on public.supplier_payments, public.supplier_payment_applications to authenticated;

-- ------------------------------------------------------------------ saldos
-- Documento por pagar: proveedor, moneda, total, pagado (aplicaciones vigentes de pagos registrados) y estado.
create or replace function private.erp_payable_doc(p_type text, p_id uuid)
returns table (supplier_id uuid, currency_code text, total numeric, paid numeric, is_open boolean, held boolean, folio text, doc_date date, fx numeric, iva numeric)
language sql stable security definer set search_path to '' as $$
  select s.supplier_id, s.currency_code::text, s.total,
         coalesce((select sum(a.amount) from public.supplier_payment_applications a join public.supplier_payments p on p.id = a.payment_id
                    where a.sipl_id = s.id and a.status = 'vigente' and p.status = 'registrado'), 0),
         s.status <> 'cancelada', false, s.folio, coalesce(s.invoice_date, s.created_at::date),
         case when s.currency_code = 'MXN' then 1 else coalesce(nullif(s.exchange_rate, 0), private.acc_fx(s.currency_code, coalesce(s.invoice_date, s.created_at::date))) end,
         greatest(round(s.total - s.subtotal, 2), 0)
    from public.supplier_invoices s where p_type = 'sipl' and s.id = p_id
  union all
  select b.vendor_id, b.currency_code::text, b.total,
         coalesce((select sum(a.amount) from public.supplier_payment_applications a join public.supplier_payments p on p.id = a.payment_id
                    where a.bill_id = b.id and a.status = 'vigente' and p.status = 'registrado'), 0),
         b.status = 'abierta', b.hold_payment, b.folio, coalesce(b.invoice_date, b.created_at::date),
         case when b.currency_code = 'MXN' then 1 else coalesce(nullif(b.exchange_rate, 0), private.acc_fx(b.currency_code, b.invoice_date)) end,
         b.tax_total
    from public.vendor_bills b where p_type = 'gasto' and b.id = p_id;
$$;

create or replace function private.erp_payment_unapplied(p_payment uuid)
returns numeric language sql stable security definer set search_path to '' as $$
  select p.amount - coalesce((select sum(a.amount) from public.supplier_payment_applications a where a.payment_id = p.id and a.status = 'vigente'), 0)
    from public.supplier_payments p where p.id = p_payment;
$$;

-- Valida y guarda una aplicación (bloquea el pago para no aplicar dos veces lo mismo).
create or replace function private.erp_payment_add_application(p_payment uuid, p_type text, p_doc uuid, p_amount numeric, p_date date, p_with boolean)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_p public.supplier_payments; d record; v_id uuid; v_amount numeric := round(coalesce(p_amount, 0), 2);
begin
  select * into v_p from public.supplier_payments where id = p_payment for update;
  if not found or v_p.status <> 'registrado' then raise exception 'El pago no existe o está cancelado.' using errcode = '23514'; end if;
  if p_type not in ('sipl', 'gasto') then raise exception 'Documento inválido.' using errcode = '23514'; end if;
  if p_type = 'sipl' then perform 1 from public.supplier_invoices where id = p_doc for update;
  else perform 1 from public.vendor_bills where id = p_doc for update; end if;
  select * into d from private.erp_payable_doc(p_type, p_doc);
  if d.supplier_id is null then raise exception 'La factura no existe.' using errcode = '23503'; end if;
  if not d.is_open then raise exception 'La factura % está cancelada.', d.folio using errcode = '23514'; end if;
  if d.held then raise exception 'La factura % tiene el pago retenido.', d.folio using errcode = '23514'; end if;
  if d.supplier_id <> v_p.supplier_id then raise exception 'La factura % es de otro proveedor.', d.folio using errcode = '23514'; end if;
  if d.currency_code <> v_p.currency_code then raise exception 'La factura % está en %; el pago en %.', d.folio, d.currency_code, v_p.currency_code using errcode = '23514'; end if;
  if v_amount <= 0 then raise exception 'El importe a aplicar debe ser mayor a 0.' using errcode = '23514'; end if;
  if v_amount > round(d.total - d.paid, 2) then raise exception 'A la factura % solo le faltan % %.', d.folio, round(d.total - d.paid, 2), d.currency_code using errcode = '23514'; end if;
  if v_amount > round(private.erp_payment_unapplied(p_payment), 2) then raise exception 'El pago % no tiene tanto por aplicar.', v_p.folio using errcode = '23514'; end if;
  insert into public.supplier_payment_applications (payment_id, doc_type, sipl_id, bill_id, amount, applied_on, with_payment)
  values (p_payment, p_type, case when p_type = 'sipl' then p_doc end, case when p_type = 'gasto' then p_doc end, v_amount,
          greatest(coalesce(p_date, current_date), v_p.paid_on), p_with)
  returning id into v_id;
  return v_id;
end $$;

-- ------------------------------------------------------------------ RPC
create or replace function public.erp_supplier_payment_create(p jsonb)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  v_id uuid; v_bank public.bank_accounts; v_sup uuid := nullif(p ->> 'supplier_id', '')::uuid;
  v_amount numeric := round(coalesce(nullif(p ->> 'amount', '')::numeric, 0), 2);
  v_date date := coalesce(nullif(p ->> 'paid_on', '')::date, current_date);
  v_fx numeric; v_po uuid := nullif(p ->> 'po_id', '')::uuid; v_sipl uuid := nullif(p ->> 'sipl_id', '')::uuid;
  v_apply numeric := 0; a jsonb; v_po_row public.purchase_orders;
begin
  if not (select private.has_permission('finance.payables.manage')) then
    raise exception 'Los pagos a proveedor los registra Cuentas por pagar.' using errcode = '42501';
  end if;
  if v_sup is null or not exists (select 1 from public.accounts where id = v_sup and is_supplier and is_active) then
    raise exception 'Elige un proveedor activo.' using errcode = '23514';
  end if;
  select * into v_bank from public.bank_accounts where id = nullif(p ->> 'bank_account_id', '')::uuid and is_active;
  if not found then raise exception 'Elige la cuenta bancaria de donde salió el pago.' using errcode = '23514'; end if;
  if v_amount <= 0 then raise exception 'Escribe el monto pagado.' using errcode = '23514'; end if;
  if v_date > current_date then raise exception 'La fecha del pago no puede ser futura.' using errcode = '23514'; end if;
  if coalesce(p ->> 'method', '') not in ('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro') then
    raise exception 'Elige el método de pago.' using errcode = '23514';
  end if;
  v_fx := case when v_bank.currency_code = 'MXN' then 1 else coalesce(nullif(p ->> 'exchange_rate', '')::numeric, private.acc_fx(v_bank.currency_code, v_date)) end;
  if coalesce(v_fx, 0) <= 0 then raise exception 'Captura el tipo de cambio del pago.' using errcode = '23514'; end if;

  for a in select * from jsonb_array_elements(coalesce(p -> 'applications', '[]'::jsonb)) loop
    v_apply := v_apply + round(coalesce(nullif(a ->> 'amount', '')::numeric, 0), 2);
  end loop;
  if v_apply > v_amount then raise exception 'Lo aplicado no puede pasar del monto del pago.' using errcode = '23514'; end if;

  -- Lo que queda sin aplicar es anticipo: debe ir ligado a su OC o a la SIPL / embarque que cubre.
  if v_apply < v_amount then
    if v_po is null and v_sipl is null then
      raise exception 'Lo que no se aplica a una factura es anticipo: ligalo a la OC o a la SIPL que cubre.' using errcode = '23514';
    end if;
  end if;
  if v_po is not null then
    select * into v_po_row from public.purchase_orders where id = v_po;
    if not found or v_po_row.supplier_id <> v_sup then raise exception 'La OC no es de este proveedor.' using errcode = '23514'; end if;
    if v_po_row.status not in ('emitida', 'parcial', 'recibida', 'cerrada') then
      raise exception 'La OC % todavía no está emitida.', v_po_row.folio using errcode = '23514';
    end if;
  end if;
  if v_sipl is not null and not exists (select 1 from public.supplier_invoices where id = v_sipl and status <> 'cancelada') then
    raise exception 'La SIPL no existe o está cancelada.' using errcode = '23514';
  end if;

  insert into public.supplier_payments (folio, supplier_id, paid_on, bank_account_id, method, reference, currency_code, exchange_rate, amount, po_id, sipl_id, notes)
  values (private.next_folio('pago_proveedor'), v_sup, v_date, v_bank.id, p ->> 'method', left(nullif(trim(p ->> 'reference'), ''), 80),
          v_bank.currency_code, v_fx, v_amount, v_po, v_sipl, left(nullif(trim(p ->> 'notes'), ''), 1000))
  returning id into v_id;

  for a in select * from jsonb_array_elements(coalesce(p -> 'applications', '[]'::jsonb)) loop
    if coalesce(nullif(a ->> 'amount', '')::numeric, 0) > 0 then
      perform private.erp_payment_add_application(v_id, a ->> 'doc_type', (a ->> 'doc_id')::uuid, (a ->> 'amount')::numeric, v_date, true);
    end if;
  end loop;
  return v_id;
end $$;

-- Aplica (parte de) un anticipo a una factura que ya llegó.
create or replace function public.erp_supplier_payment_apply(p_payment uuid, p_doc_type text, p_doc uuid, p_amount numeric, p_date date)
returns uuid language plpgsql security definer set search_path to '' as $$
begin
  if not (select private.has_permission('finance.payables.manage')) then
    raise exception 'Los pagos a proveedor los maneja Cuentas por pagar.' using errcode = '42501';
  end if;
  if coalesce(p_date, current_date) > current_date then raise exception 'La fecha no puede ser futura.' using errcode = '23514'; end if;
  return private.erp_payment_add_application(p_payment, p_doc_type, p_doc, p_amount, p_date, false);
end $$;

-- Revierte una aplicación: el importe vuelve a quedar por aplicar (anticipo) y su póliza se revierte.
create or replace function public.erp_supplier_payment_unapply(p_app uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_a public.supplier_payment_applications; v_p public.supplier_payments;
begin
  if not (select private.has_permission('finance.payables.manage')) then
    raise exception 'Los pagos a proveedor los maneja Cuentas por pagar.' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  select * into v_a from public.supplier_payment_applications where id = p_app for update;
  if not found or v_a.status <> 'vigente' then raise exception 'La aplicación no existe o ya se revirtió.' using errcode = '23514'; end if;
  select * into v_p from public.supplier_payments where id = v_a.payment_id for update;
  if v_p.po_id is null and v_p.sipl_id is null then
    raise exception 'Este pago no está ligado a una OC o SIPL: al revertir quedaría un anticipo suelto. Cancela el pago completo.' using errcode = '23514';
  end if;
  update public.supplier_payment_applications set status = 'revertida', reverted_at = now(), reverted_by = auth.uid(), revert_reason = left(trim(p_reason), 500)
   where id = p_app;
end $$;

-- Cancela un pago capturado por error (con sus aplicaciones del momento). Si su anticipo ya se aplicó después,
-- primero se revierten esas aplicaciones.
create or replace function public.erp_supplier_payment_cancel(p_payment uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_p public.supplier_payments;
begin
  if not (select private.has_permission('finance.payables.manage')) then
    raise exception 'Los pagos a proveedor los maneja Cuentas por pagar.' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  select * into v_p from public.supplier_payments where id = p_payment for update;
  if not found or v_p.status <> 'registrado' then raise exception 'El pago no existe o ya está cancelado.' using errcode = '23514'; end if;
  if exists (select 1 from public.supplier_payment_applications where payment_id = p_payment and status = 'vigente' and not with_payment) then
    raise exception 'El anticipo ya se aplicó a una factura: revierte esa aplicación primero.' using errcode = '23514';
  end if;
  update public.supplier_payment_applications set status = 'revertida', reverted_at = now(), reverted_by = auth.uid(), revert_reason = 'Se canceló el pago.'
   where payment_id = p_payment and status = 'vigente';
  update public.supplier_payments set status = 'cancelado', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = left(trim(p_reason), 500), updated_at = now()
   where id = p_payment;
end $$;

-- Facturas abiertas del proveedor (para el pago) y pagos con saldo por aplicar (para aplicar anticipos).
create or replace function public.erp_supplier_payables(p_supplier uuid, p_currency text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not (select private.can_read_supplier_payments()) then return null; end if;
  return jsonb_build_object(
    'docs', coalesce((select jsonb_agg(x order by x ->> 'date', x ->> 'folio') from (
      select jsonb_build_object('doc_type', 'sipl', 'id', s.id, 'folio', 'SIPL ' || s.folio, 'number', s.invoice_number, 'date', d.doc_date, 'due', s.due_date,
                                'currency', d.currency_code, 'total', d.total, 'paid', d.paid, 'balance', round(d.total - d.paid, 2), 'held', false) x
        from public.supplier_invoices s cross join lateral private.erp_payable_doc('sipl', s.id) d
       where s.supplier_id = p_supplier and s.status <> 'cancelada' and (p_currency is null or s.currency_code = p_currency) and round(d.total - d.paid, 2) > 0
      union all
      select jsonb_build_object('doc_type', 'gasto', 'id', b.id, 'folio', 'Gasto ' || b.folio, 'number', b.invoice_number, 'date', d.doc_date, 'due', b.due_date,
                                'currency', d.currency_code, 'total', d.total, 'paid', d.paid, 'balance', round(d.total - d.paid, 2), 'held', b.hold_payment) x
        from public.vendor_bills b cross join lateral private.erp_payable_doc('gasto', b.id) d
       where b.vendor_id = p_supplier and b.status = 'abierta' and (p_currency is null or b.currency_code = p_currency) and round(d.total - d.paid, 2) > 0) q), '[]'::jsonb),
    'advances', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'folio', p.folio, 'paid_on', p.paid_on, 'currency', p.currency_code,
                                                              'amount', p.amount, 'unapplied', private.erp_payment_unapplied(p.id), 'fx', p.exchange_rate,
                                                              'po_folio', o.folio, 'sipl_folio', s.folio) order by p.paid_on)
                            from public.supplier_payments p left join public.purchase_orders o on o.id = p.po_id left join public.supplier_invoices s on s.id = p.sipl_id
                           where p.supplier_id = p_supplier and p.status = 'registrado' and (p_currency is null or p.currency_code = p_currency)
                             and private.erp_payment_unapplied(p.id) > 0), '[]'::jsonb));
end $$;

-- Total, pagado y pagos de una factura (tarjeta «Pagos» de la SIPL y de la factura de gasto).
create or replace function public.erp_doc_payments(p_doc_type text, p_doc uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare d record;
begin
  if not (select private.can_read_supplier_payments()) then return null; end if;
  select * into d from private.erp_payable_doc(p_doc_type, p_doc);
  if d.supplier_id is null then return null; end if;
  return jsonb_build_object('total', d.total, 'paid', d.paid, 'balance', round(d.total - d.paid, 2), 'currency', d.currency_code, 'supplier_id', d.supplier_id,
    'applications', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'payment_id', p.id, 'folio', p.folio, 'applied_on', a.applied_on, 'amount', a.amount,
                                                                  'with_payment', a.with_payment, 'reference', p.reference) order by a.applied_on, p.folio)
                                from public.supplier_payment_applications a join public.supplier_payments p on p.id = a.payment_id
                               where (case when p_doc_type = 'sipl' then a.sipl_id else a.bill_id end) = p_doc and a.status = 'vigente' and p.status = 'registrado'), '[]'::jsonb),
    'advances', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'folio', p.folio, 'paid_on', p.paid_on, 'unapplied', private.erp_payment_unapplied(p.id),
                                                              'po_folio', o.folio, 'sipl_folio', s.folio) order by p.paid_on)
                            from public.supplier_payments p left join public.purchase_orders o on o.id = p.po_id left join public.supplier_invoices s on s.id = p.sipl_id
                           where p.supplier_id = d.supplier_id and p.status = 'registrado' and p.currency_code = d.currency_code
                             and private.erp_payment_unapplied(p.id) > 0), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------ candados en las facturas
-- Una factura con pagos aplicados no se cancela ni baja de lo pagado.
create or replace function private.erp_payable_guard()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_paid numeric; v_type text := case when tg_table_name = 'supplier_invoices' then 'sipl' else 'gasto' end;
begin
  select coalesce(sum(a.amount), 0) into v_paid from public.supplier_payment_applications a join public.supplier_payments p on p.id = a.payment_id
   where (case when v_type = 'sipl' then a.sipl_id else a.bill_id end) = new.id and a.status = 'vigente' and p.status = 'registrado';
  if v_paid > 0 and new.status = 'cancelada' and old.status <> 'cancelada' then
    raise exception 'La factura tiene pagos aplicados: revierte la aplicación del pago antes de cancelarla.' using errcode = '23514';
  end if;
  if v_paid > 0 and new.total < v_paid then
    raise exception 'El total no puede quedar abajo de lo ya pagado (%).', v_paid using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists supplier_invoices_payable_guard on public.supplier_invoices;
create trigger supplier_invoices_payable_guard before update of status, total on public.supplier_invoices
  for each row execute function private.erp_payable_guard();
drop trigger if exists vendor_bills_payable_guard on public.vendor_bills;
create trigger vendor_bills_payable_guard before update of status, total on public.vendor_bills
  for each row execute function private.erp_payable_guard();

-- ------------------------------------------------------------------ pólizas
alter table public.acc_rule_lines drop constraint if exists acc_rule_lines_aux_kind_check;
alter table public.acc_rule_lines add constraint acc_rule_lines_aux_kind_check
  check (aux_kind in ('ninguno', 'cliente', 'proveedor', 'pedido', 'placa', 'banco', 'sipl', 'motivo', 'anticipo'));
-- El catálogo de cuentas acepta los mismos auxiliares que las reglas (antes faltaba «motivo»).
alter table public.acc_accounts drop constraint if exists acc_accounts_link_kind_check;
alter table public.acc_accounts add constraint acc_accounts_link_kind_check
  check (link_kind in ('ninguno', 'banco', 'cliente', 'proveedor', 'placa', 'pedido', 'sipl', 'motivo', 'anticipo'));

-- C1 y C3 tenían nombre pero no cuentas: se proponen (quedan «por validar» para Marco).
insert into public.acc_rule_lines (rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
select * from (values
  ('C1', 1, 'cargo', '1108-000-000', null, 'total', 'proveedor', 'documento'),
  ('C1', 2, 'abono', '1102-001-000', '1102-004-000', 'total', 'banco', 'documento'),
  ('C3', 1, 'cargo', '2101-000-000', null, 'total', 'proveedor', 'origen'),
  ('C3', 2, 'abono', '1108-000-000', null, 'total', 'anticipo', 'documento'),
  ('C3', 3, 'cargo', '1104-001-000', null, 'iva', 'ninguno', 'documento'),
  ('C3', 4, 'abono', '1105-000-000', null, 'iva', 'ninguno', 'origen'),
  ('C3', 5, 'cargo', '5004-002-000', null, 'perdida_cambiaria', 'ninguno', 'documento'),
  ('C3', 6, 'abono', '4004-000-000', null, 'utilidad_cambiaria', 'ninguno', 'documento')
) v(rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
where not exists (select 1 from public.acc_rule_lines x where x.rule_code = v.rule_code);
update public.acc_rules set status = 'por_validar', updated_at = now()
 where code in ('C1', 'C3') and status = 'sin_regla' and exists (select 1 from public.acc_rule_lines x where x.rule_code = acc_rules.code);
update public.acc_rules set trigger_text = 'Al registrar un pago a proveedor que no se aplica a una factura (anticipo ligado a la OC o a la SIPL).'
 where code = 'C1';
update public.acc_rules set trigger_text = 'Al aplicar un anticipo a la factura del proveedor (SIPL o factura de gasto), al tipo de cambio del anticipo.'
 where code = 'C3';
update public.acc_rules set trigger_text = 'Al registrar un pago a proveedor aplicado a sus facturas.' where code = 'C7';

-- Anticipo (C1): lo que el pago no aplicó al momento.
create or replace function private.acc_sync_supplier_payment(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare p public.supplier_payments; b public.bank_accounts; v_sup text; v_adv numeric; v_link text;
begin
  select * into p from public.supplier_payments where id = p_id;
  if not found then return; end if;
  select * into b from public.bank_accounts where id = p.bank_account_id;
  select a.legal_name into v_sup from public.accounts a where a.id = p.supplier_id;
  v_adv := p.amount - coalesce((select sum(a.amount) from public.supplier_payment_applications a
                                 where a.payment_id = p.id and a.with_payment and a.status = 'vigente'), 0);
  v_link := coalesce(' · OC ' || (select folio from public.purchase_orders where id = p.po_id), '')
         || coalesce(' · SIPL ' || (select folio from public.supplier_invoices where id = p.sipl_id), '');
  perform private.acc_sync('C1', p.paid_on, 'pago_proveedor', p.id,
    left('Anticipo ' || p.folio || v_link || coalesce(' · ' || v_sup, ''), 200),
    case when p.status = 'registrado' and v_adv > 0 then jsonb_build_object('total', round(v_adv, 2)) end,
    jsonb_build_object('proveedor', jsonb_build_object('id', p.supplier_id, 'label', v_sup),
                       'banco', jsonb_build_object('id', b.id, 'label', b.bank_name, 'account', b.ledger_account)),
    p.currency_code, p.exchange_rate, null, null, null, null, p.cancelled_at::date,
    case when nullif(b.ledger_account, '') is null then 'Cuenta bancaria sin cuenta contable' end);
end $$;

-- Aplicación: C7 si se aplicó al pagar (proveedor contra banco); C3 si es un anticipo aplicado después
-- (proveedor contra 1108 al tipo de cambio del anticipo).
create or replace function private.acc_sync_supplier_application(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare a public.supplier_payment_applications; p public.supplier_payments; b public.bank_accounts; d record;
        v_sup text; v_iva numeric; v_on boolean; v_payable text;
begin
  select * into a from public.supplier_payment_applications where id = p_id;
  if not found then return; end if;
  select * into p from public.supplier_payments where id = a.payment_id;
  select * into b from public.bank_accounts where id = p.bank_account_id;
  select * into d from private.erp_payable_doc(a.doc_type, coalesce(a.sipl_id, a.bill_id));
  select x.legal_name into v_sup from public.accounts x where x.id = p.supplier_id;
  v_on := a.status = 'vigente' and p.status = 'registrado';
  v_iva := case when coalesce(d.total, 0) > 0 then round(a.amount * coalesce(d.iva, 0) / d.total, 2) else 0 end;
  -- La cuenta del proveedor es la misma que abonó su factura: SIPL (C2) → extranjeros; gasto (C4) → nacionales.
  v_payable := case when a.doc_type = 'sipl' then '2102-000-000' else '2101-000-000' end;
  perform private.acc_sync(case when a.with_payment then 'C7' else 'C3' end, a.applied_on, 'pago_proveedor_aplicacion', a.id,
    left(case when a.with_payment then 'Pago ' else 'Aplicación de anticipo ' end || p.folio || ' a ' || case when a.doc_type = 'sipl' then 'SIPL ' else 'gasto ' end || coalesce(d.folio, '') || coalesce(' · ' || v_sup, ''), 200),
    case when v_on then jsonb_build_object('total', round(a.amount, 2), 'iva', v_iva) end,
    jsonb_build_object('proveedor', jsonb_build_object('id', p.supplier_id, 'label', v_sup, 'account', v_payable),
                       'anticipo', jsonb_build_object('id', p.supplier_id, 'label', v_sup),
                       'banco', jsonb_build_object('id', b.id, 'label', b.bank_name, 'account', b.ledger_account)),
    p.currency_code, p.exchange_rate, null, coalesce(d.fx, 1), null, null,
    coalesce(a.reverted_at, p.cancelled_at)::date,
    case when a.with_payment and nullif(b.ledger_account, '') is null then 'Cuenta bancaria sin cuenta contable' end);
end $$;

create or replace function private.acc_on_supplier_payment()
returns trigger language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  perform private.acc_sync_supplier_payment(new.id);
  for r in select id from public.supplier_payment_applications where payment_id = new.id loop
    perform private.acc_sync_supplier_application(r.id);
  end loop;
  return null;
end $$;
create or replace function private.acc_on_supplier_application()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform private.acc_sync_supplier_application(new.id);
  if new.with_payment then perform private.acc_sync_supplier_payment(new.payment_id); end if;
  return null;
end $$;
-- Al final de la transacción: el pago y sus aplicaciones ya están completos y el anticipo sale con el importe correcto.
drop trigger if exists acc_sync_supplier_payment on public.supplier_payments;
create constraint trigger acc_sync_supplier_payment after insert or update on public.supplier_payments
  deferrable initially deferred for each row execute function private.acc_on_supplier_payment();
drop trigger if exists acc_sync_supplier_application on public.supplier_payment_applications;
create constraint trigger acc_sync_supplier_application after insert or update on public.supplier_payment_applications
  deferrable initially deferred for each row execute function private.acc_on_supplier_application();

-- ------------------------------------------------------------------ tiempo real y bitácora
drop trigger if exists supplier_payments_realtime on public.supplier_payments;
create trigger supplier_payments_realtime after insert or update on public.supplier_payments
  for each row execute function private.erp_broadcast_purchasing();
drop trigger if exists supplier_payment_applications_realtime on public.supplier_payment_applications;
create trigger supplier_payment_applications_realtime after insert or update on public.supplier_payment_applications
  for each row execute function private.erp_broadcast_purchasing();
drop trigger if exists supplier_payments_audit on public.supplier_payments;
create trigger supplier_payments_audit after insert or update or delete on public.supplier_payments
  for each row execute function private.audit_row();
drop trigger if exists supplier_payment_applications_audit on public.supplier_payment_applications;
create trigger supplier_payment_applications_audit after insert or update or delete on public.supplier_payment_applications
  for each row execute function private.audit_row();

revoke all on function public.erp_supplier_payment_create(jsonb), public.erp_supplier_payment_apply(uuid, text, uuid, numeric, date),
  public.erp_supplier_payment_unapply(uuid, text), public.erp_supplier_payment_cancel(uuid, text),
  public.erp_supplier_payables(uuid, text), public.erp_doc_payments(text, uuid) from public, anon;
grant execute on function public.erp_supplier_payment_create(jsonb), public.erp_supplier_payment_apply(uuid, text, uuid, numeric, date),
  public.erp_supplier_payment_unapply(uuid, text), public.erp_supplier_payment_cancel(uuid, text),
  public.erp_supplier_payables(uuid, text), public.erp_doc_payments(text, uuid) to authenticated;
revoke all on function private.erp_payable_doc(text, uuid), private.erp_payment_unapplied(uuid),
  private.erp_payment_add_application(uuid, text, uuid, numeric, date, boolean) from public, anon, authenticated;
