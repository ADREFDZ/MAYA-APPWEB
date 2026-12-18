-- Pagos programados (ADR-120): cuándo y cuánto se le paga al proveedor de una OC o SIPL.
--
-- * Compras o Cuentas por pagar programa los pagos (concepto, monto, fecha y quién paga) con una propuesta que
--   sale de las condiciones del proveedor; la app no interpreta el texto de condiciones de la OC.
-- * Cada pago programado crea un pendiente (tipo «pago») para quien paga: le llega a su bandeja, aviso y recordatorio.
-- * Se cierra al registrar el pago desde él (erp_supplier_payment_create_scheduled, una sola transacción); el
--   pendiente se cierra solo. Si después se cancela ese pago, vuelve a «programado» y su pendiente se reabre.
-- * Nada se paga solo: es la agenda de pagos. Nunca se borra: se cancela con motivo.
-- * Lo ven quienes ven pagos a proveedor (private.can_read_supplier_payments), igual que los montos de la OC.

-- ------------------------------------------------------------------ tabla
create table if not exists public.scheduled_payments (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check (doc_type in ('oc', 'sipl')),
  po_id uuid references public.purchase_orders (id),
  sipl_id uuid references public.supplier_invoices (id),
  supplier_id uuid not null references public.accounts (id),
  currency_code character(3) not null,
  amount numeric(14, 2) not null check (amount > 0),
  pct numeric(5, 2) check (pct > 0 and pct <= 100),
  concept text not null check (char_length(trim(concept)) between 1 and 120),
  due_date date not null,
  payer_id uuid not null references public.profiles (id),
  notes text check (char_length(notes) <= 1000),
  status text not null default 'programado' check (status in ('programado', 'pagado', 'cancelado')),
  payment_id uuid references public.supplier_payments (id),
  paid_at timestamptz,
  task_id uuid references public.tasks (id),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  cancel_reason text check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) default auth.uid(),
  updated_at timestamptz not null default now(),
  check ((doc_type = 'oc') = (po_id is not null) and (doc_type = 'sipl') = (sipl_id is not null)),
  check ((status = 'pagado') = (payment_id is not null))
);
comment on table public.scheduled_payments is 'Agenda de pagos a proveedor por OC o SIPL (ADR-120). Se cierran al registrar el pago; no se borran.';
create index if not exists scheduled_payments_open_idx on public.scheduled_payments (due_date) where status = 'programado';
create index if not exists scheduled_payments_po_idx on public.scheduled_payments (po_id) where po_id is not null;
create index if not exists scheduled_payments_sipl_idx on public.scheduled_payments (sipl_id) where sipl_id is not null;
create index if not exists scheduled_payments_payment_idx on public.scheduled_payments (payment_id) where payment_id is not null;
create index if not exists scheduled_payments_supplier_idx on public.scheduled_payments (supplier_id);
create index if not exists scheduled_payments_payer_idx on public.scheduled_payments (payer_id);
create index if not exists scheduled_payments_task_idx on public.scheduled_payments (task_id) where task_id is not null;
create index if not exists scheduled_payments_created_by_idx on public.scheduled_payments (created_by);
create index if not exists scheduled_payments_cancelled_by_idx on public.scheduled_payments (cancelled_by) where cancelled_by is not null;

alter table public.scheduled_payments enable row level security;
drop policy if exists scheduled_payments_select on public.scheduled_payments;
create policy scheduled_payments_select on public.scheduled_payments for select to authenticated using ((select private.can_read_supplier_payments()));
revoke insert, update, delete on public.scheduled_payments from anon, authenticated;
grant select on public.scheduled_payments to authenticated;

drop trigger if exists scheduled_payments_audit on public.scheduled_payments;
create trigger scheduled_payments_audit after insert or update or delete on public.scheduled_payments for each row execute function private.audit_row();
-- Tiempo real: el mismo canal de Compras (sus pantallas ya lo escuchan; la política del canal ya filtra quién lo ve).
drop trigger if exists scheduled_payments_realtime on public.scheduled_payments;
create trigger scheduled_payments_realtime after insert or update on public.scheduled_payments for each row execute function private.erp_broadcast_purchasing();

-- El pendiente de pago se cierra con el pago, no a mano.
alter table public.tasks drop constraint if exists tasks_kind_check;
alter table public.tasks add constraint tasks_kind_check check (kind in ('tarea', 'llamada', 'visita', 'pago'));

-- ------------------------------------------------------------------ ayudantes
create or replace function private.sp_can_manage()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('finance.payables.manage')) or (select private.has_permission('erp.purchasing.manage'));
$$;
revoke all on function private.sp_can_manage() from public, anon, authenticated;

create or replace function private.sp_money(p_amount numeric, p_cur text)
returns text language sql immutable set search_path = '' as $$
  select p_cur || ' ' || to_char(p_amount, 'FM999,999,999,990.00');
$$;

-- Crea o pone al día el pendiente de quien paga (uno por pago programado).
create or replace function private.sp_sync_task(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.scheduled_payments; t public.tasks; v_label text; v_title text; v_new_payer boolean := false;
begin
  select * into s from public.scheduled_payments where id = p_id;
  v_title := left('Pagar ' || s.concept || ' · ' || private.sp_money(s.amount, s.currency_code), 160);
  if s.task_id is null then
    if s.status <> 'programado' then return; end if;
    v_label := coalesce(private.task_doc_label(s.doc_type, coalesce(s.po_id, s.sipl_id)),
                        case s.doc_type when 'oc' then (select 'OC ' || folio from public.purchase_orders where id = s.po_id)
                                        else (select 'SIPL ' || folio from public.supplier_invoices where id = s.sipl_id) end);
    insert into public.tasks (kind, title, notes, due_date, assignee_id, doc_type, doc_id, doc_label)
    values ('pago', v_title, s.notes, s.due_date, s.payer_id, s.doc_type, coalesce(s.po_id, s.sipl_id), v_label)
    returning * into t;
    update public.scheduled_payments set task_id = t.id where id = p_id;
    v_new_payer := true;
  else
    select * into t from public.tasks where id = s.task_id for update;
    v_new_payer := t.assignee_id is distinct from s.payer_id;
    update public.tasks set
      title = v_title, notes = s.notes, due_date = s.due_date, assignee_id = s.payer_id,
      status = case s.status when 'programado' then 'abierta' when 'pagado' then 'hecha' else 'cancelada' end,
      done_at = case when s.status = 'pagado' then coalesce(t.done_at, now()) end,
      done_by = case when s.status = 'pagado' then coalesce(t.done_by, auth.uid()) end,
      done_note = case s.status when 'pagado' then (select 'Pagado con ' || p.folio from public.supplier_payments p where p.id = s.payment_id)
                                when 'cancelado' then s.cancel_reason end,
      cancelled_at = case when s.status = 'cancelado' then coalesce(t.cancelled_at, now()) end,
      cancelled_by = case when s.status = 'cancelado' then coalesce(t.cancelled_by, auth.uid()) end,
      reminded_on = case when t.due_date is distinct from s.due_date or s.status = 'programado' and t.status <> 'abierta' then null else t.reminded_on end,
      updated_at = now()
     where id = t.id returning * into t;
  end if;
  if v_new_payer and s.status = 'programado' then
    perform private.task_notify(t, s.payer_id, 'Pago programado: ' || s.concept || ' · ' || private.sp_money(s.amount, s.currency_code),
                                t.doc_label || ' · ' || private.task_when(t));
  end if;
end $$;
revoke all on function private.sp_sync_task(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ programar
-- p: { doc_type, doc_id, items: [{ concept, amount, pct, due_date, payer_id, notes }] }
create or replace function public.erp_scheduled_payments_create(p jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_type text := p ->> 'doc_type'; v_doc uuid := nullif(p ->> 'doc_id', '')::uuid;
  v_sup uuid; v_cur text; v_status text; v_folio text; i jsonb; v_id uuid; v_n int := 0;
  v_amount numeric; v_due date; v_payer uuid;
begin
  if not (select private.sp_can_manage()) then raise exception 'Los pagos los programan Compras o Cuentas por pagar.' using errcode = '42501'; end if;
  if v_type = 'oc' then
    select supplier_id, currency_code, status, folio into v_sup, v_cur, v_status, v_folio from public.purchase_orders where id = v_doc;
    if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
    if v_status not in ('emitida', 'parcial', 'recibida') then raise exception 'Solo se programan pagos de una OC emitida y abierta.' using errcode = '23514'; end if;
  elsif v_type = 'sipl' then
    select supplier_id, currency_code, status, folio into v_sup, v_cur, v_status, v_folio from public.supplier_invoices where id = v_doc;
    if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
    if v_status = 'cancelada' then raise exception 'La SIPL está cancelada.' using errcode = '23514'; end if;
  else
    raise exception 'Documento inválido.' using errcode = '23514';
  end if;
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Agrega al menos un pago.' using errcode = '23514'; end if;
  if jsonb_array_length(p -> 'items') > 12 then raise exception 'Máximo 12 pagos a la vez.' using errcode = '23514'; end if;

  for i in select * from jsonb_array_elements(p -> 'items') loop
    v_amount := round(coalesce(nullif(i ->> 'amount', '')::numeric, 0), 2);
    v_due := nullif(i ->> 'due_date', '')::date;
    v_payer := nullif(i ->> 'payer_id', '')::uuid;
    if char_length(trim(coalesce(i ->> 'concept', ''))) = 0 then raise exception 'Escribe el concepto de cada pago.' using errcode = '23514'; end if;
    if v_amount <= 0 then raise exception 'Escribe el monto de «%».', trim(i ->> 'concept') using errcode = '23514'; end if;
    if v_due is null then raise exception 'Elige la fecha de «%».', trim(i ->> 'concept') using errcode = '23514'; end if;
    if v_payer is null or v_payer not in (select private.users_with_permission('finance.payables.manage')) then
      raise exception 'Quien paga debe ser de Cuentas por pagar.' using errcode = '23514';
    end if;
    insert into public.scheduled_payments (doc_type, po_id, sipl_id, supplier_id, currency_code, amount, pct, concept, due_date, payer_id, notes)
    values (v_type, case when v_type = 'oc' then v_doc end, case when v_type = 'sipl' then v_doc end, v_sup, v_cur, v_amount,
            nullif(i ->> 'pct', '')::numeric, left(trim(i ->> 'concept'), 120), v_due, v_payer, left(nullif(trim(i ->> 'notes'), ''), 1000))
    returning id into v_id;
    perform private.sp_sync_task(v_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Cambiar fecha, monto, concepto o quién paga (solo mientras está programado).
create or replace function public.erp_scheduled_payment_update(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.scheduled_payments; v_amount numeric; v_payer uuid;
begin
  if not (select private.sp_can_manage()) then raise exception 'Los pagos los programan Compras o Cuentas por pagar.' using errcode = '42501'; end if;
  select * into s from public.scheduled_payments where id = p_id for update;
  if not found then raise exception 'El pago programado no existe.' using errcode = '23503'; end if;
  if s.status <> 'programado' then raise exception 'Solo se cambia un pago que sigue programado.' using errcode = '23514'; end if;
  v_amount := round(coalesce(nullif(p ->> 'amount', '')::numeric, s.amount), 2);
  v_payer := coalesce(nullif(p ->> 'payer_id', '')::uuid, s.payer_id);
  if v_amount <= 0 then raise exception 'Escribe el monto.' using errcode = '23514'; end if;
  if v_payer not in (select private.users_with_permission('finance.payables.manage')) then
    raise exception 'Quien paga debe ser de Cuentas por pagar.' using errcode = '23514';
  end if;
  update public.scheduled_payments set
    concept = coalesce(left(nullif(trim(p ->> 'concept'), ''), 120), concept),
    amount = v_amount,
    pct = case when p ? 'pct' then nullif(p ->> 'pct', '')::numeric else pct end,
    due_date = coalesce(nullif(p ->> 'due_date', '')::date, due_date),
    payer_id = v_payer,
    notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 1000) else notes end,
    updated_at = now()
   where id = p_id;
  perform private.sp_sync_task(p_id);
end $$;

create or replace function public.erp_scheduled_payment_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.scheduled_payments;
begin
  if not (select private.sp_can_manage()) then raise exception 'Los pagos los programan Compras o Cuentas por pagar.' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  select * into s from public.scheduled_payments where id = p_id for update;
  if not found or s.status <> 'programado' then raise exception 'Solo se cancela un pago que sigue programado.' using errcode = '23514'; end if;
  update public.scheduled_payments set status = 'cancelado', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = left(trim(p_reason), 500), updated_at = now()
   where id = p_id;
  perform private.sp_sync_task(p_id);
end $$;

-- ------------------------------------------------------------------ pagar
-- Registra el pago (misma función de siempre) y cierra el pago programado en la misma transacción.
create or replace function public.erp_supplier_payment_create_scheduled(p jsonb, p_scheduled uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.scheduled_payments; v_pay uuid; v_cur text;
begin
  select * into s from public.scheduled_payments where id = p_scheduled for update;
  if not found or s.status <> 'programado' then raise exception 'El pago programado ya no está pendiente.' using errcode = '23514'; end if;
  if nullif(p ->> 'supplier_id', '')::uuid is distinct from s.supplier_id then
    raise exception 'El pago debe ser al mismo proveedor del pago programado.' using errcode = '23514';
  end if;
  select currency_code into v_cur from public.bank_accounts where id = nullif(p ->> 'bank_account_id', '')::uuid;
  if v_cur is distinct from s.currency_code then
    raise exception 'El pago programado es en %: paga desde una cuenta en esa moneda.', s.currency_code using errcode = '23514';
  end if;
  v_pay := public.erp_supplier_payment_create(p);
  update public.scheduled_payments set status = 'pagado', payment_id = v_pay, paid_at = now(), updated_at = now() where id = p_scheduled;
  perform private.sp_sync_task(p_scheduled);
  return v_pay;
end $$;

-- Si se cancela el pago, su pago programado vuelve a quedar pendiente.
create or replace function private.sp_on_payment_cancel()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if new.status = 'cancelado' and old.status <> 'cancelado' then
    for v_id in select id from public.scheduled_payments where payment_id = new.id and status = 'pagado' loop
      update public.scheduled_payments set status = 'programado', payment_id = null, paid_at = null, updated_at = now() where id = v_id;
      perform private.sp_sync_task(v_id);
    end loop;
  end if;
  return null;
end $$;
revoke all on function private.sp_on_payment_cancel() from public, anon, authenticated;
drop trigger if exists supplier_payments_reopen_scheduled on public.supplier_payments;
create trigger supplier_payments_reopen_scheduled after update of status on public.supplier_payments
  for each row execute function private.sp_on_payment_cancel();

-- Quién puede pagar (para elegir en «Quién paga»).
create or replace function public.erp_payers()
returns table (id uuid, name text) language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name from public.profiles p
   where (select private.can_read_supplier_payments()) and p.id in (select private.users_with_permission('finance.payables.manage'))
   order by p.full_name;
$$;

-- El pendiente de pago no se cierra, pospone ni cancela a mano: se maneja desde el pago programado.
create or replace function private.task_for_change(p_id uuid)
returns public.tasks language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = p_id for update;
  if not found then raise exception 'El pendiente no existe.' using errcode = '23503'; end if;
  if t.kind = 'pago' then raise exception 'Este pendiente se cierra al registrar el pago (o se cambia en «Pagos programados»).' using errcode = '23514'; end if;
  if not (t.assignee_id = auth.uid() or t.created_by = auth.uid() or (select private.has_permission('tasks.read_all'))) then
    raise exception 'Solo el responsable o quien lo asignó puede cambiarlo.' using errcode = '42501';
  end if;
  return t;
end $$;
revoke all on function private.task_for_change(uuid) from public, anon, authenticated;

revoke all on function public.erp_scheduled_payments_create(jsonb) from public, anon;
revoke all on function public.erp_scheduled_payment_update(uuid, jsonb) from public, anon;
revoke all on function public.erp_scheduled_payment_cancel(uuid, text) from public, anon;
revoke all on function public.erp_supplier_payment_create_scheduled(jsonb, uuid) from public, anon;
revoke all on function public.erp_payers() from public, anon;
grant execute on function public.erp_scheduled_payments_create(jsonb), public.erp_scheduled_payment_update(uuid, jsonb),
  public.erp_scheduled_payment_cancel(uuid, text), public.erp_supplier_payment_create_scheduled(jsonb, uuid), public.erp_payers() to authenticated;

-- Reversa (si hiciera falta): drop trigger supplier_payments_reopen_scheduled on public.supplier_payments; drop table public.scheduled_payments;
-- drop de erp_scheduled_payment*, erp_supplier_payment_create_scheduled, erp_payers y private.sp_*; regresar tasks_kind_check sin 'pago'
-- y private.task_for_change a la versión de 20261225090000_pendientes.sql.
