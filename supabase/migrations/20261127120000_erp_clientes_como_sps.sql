-- ERP · Clientes como SPS (ADR-044, 27 nov 2026). Se corre a mano en el SQL Editor, después de 20261123150000.
-- Revisado contra SPS en solo lectura: Lists → Customers (lista, 216 clientes), Customer Detail y New Customer.
-- La ficha de cliente de SPS tiene: número de cliente, tipo, nombre impreso / DBA, cliente padre, referido por,
-- teléfonos y correos, dirección de facturación y de envío, ubicación, vendedor 1 y 2, project manager, nivel de
-- precio, IVA (exento y motivo), condiciones de pago, ¿cómo nos conoció?, tipo de proyecto, segmento, forma de entrega
-- por omisión, controles (OC obligatoria, cargos moratorios, días de gracia para el candado de vencidos, cómo enviarle
-- documentos), moneda, cliente desde, RFC, crédito (límite, exento del candado, nota de alerta y nota de bloqueo),
-- instrucciones de entrega, notas de cobranza y notas internas. Aquí se agregan a `accounts` (la misma cuenta del CRM:
-- un solo tercero con roles, como pidió el documento de Marco) y se arma el saldo del cliente.
-- Solo agrega; no borra datos.

-- ---------------------------------------------------------------------------
-- 1) Tipos de cliente con su nombre en SPS (para la importación de la Fase 6)
-- ---------------------------------------------------------------------------
alter table public.account_types add column if not exists sps_name text check (char_length(sps_name) <= 60);
insert into public.account_types (code, name, is_active) values
  ('track_builder', 'Constructor de vivienda en serie', true),
  ('kb_dealer', 'Distribuidor de cocinas y baños', true)
on conflict (code) do nothing;
update public.account_types set sps_name = v.sps
  from (values ('track_builder', 'Track Builder'), ('constructor', 'Custom Builder'), ('particular', 'Homeowner'),
               ('arquitecto', 'Architect'), ('kb_dealer', 'KB Dealer'), ('interiorista', 'Designer'),
               ('distribuidor', 'Wholesale&Retailer')) as v(code, sps)
 where account_types.code = v.code and account_types.sps_name is null;

-- ---------------------------------------------------------------------------
-- 2) Datos de cliente en la cuenta
-- ---------------------------------------------------------------------------
alter table public.accounts
  add column if not exists customer_number bigint unique,
  add column if not exists parent_account_id uuid references public.accounts (id),
  add column if not exists referred_by text check (char_length(referred_by) <= 200),
  add column if not exists secondary_owner_id uuid references public.profiles (id),
  add column if not exists project_manager_id uuid references public.profiles (id),
  add column if not exists phone_secondary text check (char_length(phone_secondary) <= 30),
  add column if not exists mobile text check (char_length(mobile) <= 30),
  add column if not exists accounting_email text check (accounting_email is null or accounting_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column if not exists price_level text not null default 'lista' check (char_length(price_level) <= 30),
  add column if not exists tax_code text references public.tax_rates (code),
  add column if not exists tax_exempt boolean not null default false,
  add column if not exists tax_exempt_reason text check (tax_exempt_reason in ('revendedor', 'prestador_servicios')),
  add column if not exists payment_terms_code text references public.payment_terms (code),
  add column if not exists lead_source text check (char_length(lead_source) <= 120),
  add column if not exists end_use_segment text check (end_use_segment in ('arquitecto', 'interiorista', 'constructor', 'desarrollador', 'particular', 'distribuidor', 'otro')),
  add column if not exists default_project_type text not null default 'stock' check (default_project_type in ('stock', 'origen')),
  add column if not exists default_fulfillment text not null default 'entrega' check (default_fulfillment in ('entrega', 'recoge', 'dropship')),
  add column if not exists po_required boolean not null default false,
  add column if not exists finance_charges boolean not null default true,
  add column if not exists doc_delivery text check (doc_delivery in ('correo', 'whatsapp', 'impreso', 'fax')),
  add column if not exists hold_days int not null default 0 check (hold_days between 0 and 365),
  add column if not exists customer_since date,
  add column if not exists credit_lock_exempt boolean not null default false,
  add column if not exists sales_alert_note text check (char_length(sales_alert_note) <= 500),
  add column if not exists sales_lock_note text check (char_length(sales_lock_note) <= 500),
  add column if not exists delivery_instructions text check (char_length(delivery_instructions) <= 1000),
  add column if not exists collection_notes text check (char_length(collection_notes) <= 1000),
  add column if not exists is_generic boolean not null default false,
  add column if not exists is_multi_location boolean not null default false;

create index if not exists accounts_parent_idx on public.accounts (parent_account_id);
create index if not exists accounts_secondary_owner_idx on public.accounts (secondary_owner_id);
create index if not exists accounts_project_manager_idx on public.accounts (project_manager_id);
create index if not exists accounts_tax_code_idx on public.accounts (tax_code);
create index if not exists accounts_terms_idx on public.accounts (payment_terms_code);
create index if not exists accounts_branch_idx on public.accounts (branch_id);

comment on column public.accounts.customer_number is 'Número de cliente como SPS (Cust. ID, p. ej. 1029). En el corte la serie «cliente» sigue al último de SPS.';
comment on column public.accounts.price_level is 'Nivel de precio (Price Level de SPS). «lista» = RET-Retail, la lista de precios actual.';
comment on column public.accounts.hold_days is 'Días de gracia antes de considerar vencida una factura para el candado de vencidos (SPS). Lo cambia Crédito.';
comment on column public.accounts.sales_lock_note is 'Nota de bloqueo de ventas (Sales Lock Note de SPS). Se muestra en cotizaciones y pedidos. La pone Crédito.';
comment on column public.accounts.is_generic is 'Cliente genérico (p. ej. «Venta al público en general»).';

-- Número de cliente: lo asigna la base de datos (serie «cliente») al marcar la cuenta como cliente.
insert into public.document_series (doc_type, name, prefix, next_number, padding)
values ('cliente', 'Número de cliente (como SPS)', 'CLI', 1, 1)
on conflict (doc_type) do nothing;

create or replace function private.accounts_customer_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_customer and new.customer_number is null then
    new.customer_number := private.next_number('cliente');
  end if;
  if tg_op = 'UPDATE' and old.customer_number is not null and new.customer_number is distinct from old.customer_number then
    new.customer_number := old.customer_number; -- el número no cambia nunca
  end if;
  return new;
end $$;
revoke all on function private.accounts_customer_number() from public, anon, authenticated;
drop trigger if exists accounts_customer_number on public.accounts;
create trigger accounts_customer_number before insert or update of is_customer, customer_number on public.accounts
  for each row execute function private.accounts_customer_number();
update public.accounts set customer_number = private.next_number('cliente') where is_customer and customer_number is null;

-- Guardián: los datos de crédito (incluidos los nuevos) solo los cambia quien tiene finance.credit.manage.
create or replace function private.guard_accounts()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_credit text[] := array['credit_limit', 'credit_currency', 'credit_days', 'credit_blocked',
                           'hold_days', 'credit_lock_exempt', 'sales_lock_note', 'collection_notes'];
  v_ignore text[] := v_credit || array['updated_at', 'updated_by', 'created_at', 'created_by', 'customer_number'];
begin
  new.rfc := nullif(upper(regexp_replace(coalesce(new.rfc, ''), '[\s-]', '', 'g')), '');
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');
  new.accounting_email := nullif(lower(trim(coalesce(new.accounting_email, ''))), '');

  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := coalesce(new.owner_id, v_uid);
    if new.owner_id <> v_uid and not private.has_permission('crm.accounts.reassign') then
      raise exception 'Sin permiso para asignar la cuenta a otro vendedor' using errcode = '42501';
    end if;
    if (new.credit_limit <> 0 or new.credit_days <> 0 or new.credit_blocked or new.hold_days <> 0 or new.credit_lock_exempt
        or new.sales_lock_note is not null or new.collection_notes is not null)
       and not private.has_permission('finance.credit.manage') then
      raise exception 'Sin permiso para definir condiciones de crédito' using errcode = '42501';
    end if;
    return new;
  end if;

  new.code := old.code;

  if new.owner_id is distinct from old.owner_id and not private.has_permission('crm.accounts.reassign') then
    raise exception 'Sin permiso para reasignar la cuenta' using errcode = '42501';
  end if;

  if (select jsonb_object_agg(k, to_jsonb(new) -> k) from unnest(v_credit) k)
     is distinct from (select jsonb_object_agg(k, to_jsonb(old) -> k) from unnest(v_credit) k)
     and not private.has_permission('finance.credit.manage') then
    raise exception 'Sin permiso para cambiar condiciones de crédito' using errcode = '42501';
  end if;

  if not (private.has_permission('crm.accounts.update_all')
          or private.has_permission('crm.accounts.reassign')
          or ((old.owner_id = v_uid or old.secondary_owner_id = v_uid) and private.has_permission('crm.accounts.update_own')))
     and (to_jsonb(new) - v_ignore) is distinct from (to_jsonb(old) - v_ignore) then
    raise exception 'Solo puede modificar las condiciones de crédito' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- El vendedor 2 también ve la cuenta (como en SPS, Sales Rep 2).
create or replace function private.can_read_account(p_account_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission('crm.accounts.read_all')
      or exists (
        select 1 from public.accounts a
        where a.id = p_account_id
          and (a.owner_id = (select auth.uid()) or a.secondary_owner_id = (select auth.uid()))
          and private.has_permission('crm.accounts.read_own')
      );
$$;
drop policy if exists accounts_select on public.accounts;
create policy accounts_select on public.accounts for select to authenticated using (
  (select private.has_permission('crm.accounts.read_all'))
  or ((owner_id = (select auth.uid()) or secondary_owner_id = (select auth.uid())) and (select private.has_permission('crm.accounts.read_own')))
);

-- ---------------------------------------------------------------------------
-- 3) Notas internas del cliente (bitácora con quién y cuándo, como «Add More Internal Notes»)
-- ---------------------------------------------------------------------------
create table if not exists public.account_notes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id),
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id)
);
create index if not exists account_notes_account_idx on public.account_notes (account_id, created_at);
create index if not exists account_notes_created_by_idx on public.account_notes (created_by);
create or replace trigger account_notes_audit after insert or update or delete on public.account_notes for each row execute function private.audit_row();
alter table public.account_notes enable row level security;
create policy account_notes_select on public.account_notes for select to authenticated using (private.can_read_account(account_id));
grant select on public.account_notes to authenticated;

create or replace function public.crm_account_add_note(p_account uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.can_read_account(p_account) then raise exception 'No puedes anotar en esta cuenta.' using errcode = '42501'; end if;
  if nullif(trim(p_body), '') is null then raise exception 'Escribe la nota.' using errcode = '23514'; end if;
  insert into public.account_notes (account_id, body) values (p_account, left(trim(p_body), 1000)) returning id into v_id;
  -- Avisa a las pantallas abiertas de esta cuenta (sin tocar los datos de la cuenta).
  begin
    perform realtime.send(jsonb_build_object('operation', 'INSERT', 'table', 'account_notes', 'record', jsonb_build_object('account_id', p_account)),
                         'note', 'crm:account:' || p_account, true);
  exception when others then null;
  end;
  return v_id;
end $$;
revoke all on function public.crm_account_add_note(uuid, text) from public, anon;
grant execute on function public.crm_account_add_note(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Saldo del cliente (Customer Balance de SPS). Hoy: pedidos abiertos y anticipos por moneda. La antigüedad de
--    saldos (corriente, 1-30, 31-60, 61-90, +90) llega con la facturación (Fase 4). security_invoker: cada quien
--    solo suma los pedidos que puede ver.
-- ---------------------------------------------------------------------------
create or replace view public.v_customer_balances with (security_invoker = true) as
select o.account_id, o.currency_code,
       count(*) filter (where o.status in ('por_confirmar', 'confirmado'))::int as open_orders,
       coalesce(sum(o.total) filter (where o.status in ('por_confirmar', 'confirmado')), 0)::numeric(18, 2) as open_orders_total,
       coalesce(sum(o.paid_total) filter (where o.status in ('por_confirmar', 'confirmado')), 0)::numeric(18, 2) as deposits,
       coalesce(sum(o.total - o.paid_total) filter (where o.status in ('por_confirmar', 'confirmado')), 0)::numeric(18, 2) as open_balance,
       max(o.created_at) as last_order_at
from public.sales_orders o
group by o.account_id, o.currency_code;
grant select on public.v_customer_balances to authenticated;

-- ---------------------------------------------------------------------------
-- 5) El pedido toma del cliente: vendedor 2, segmento, tipo de proyecto y forma de entrega por omisión.
-- ---------------------------------------------------------------------------
create or replace function private.sales_orders_customer_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_a public.accounts;
begin
  select * into v_a from public.accounts where id = new.account_id;
  if found then
    new.secondary_owner_id := coalesce(new.secondary_owner_id, v_a.secondary_owner_id);
    new.end_use_segment := coalesce(new.end_use_segment, v_a.end_use_segment);
    if new.fulfillment_type = 'entrega' and v_a.default_fulfillment <> 'entrega' then
      new.fulfillment_type := v_a.default_fulfillment;
    end if;
    if new.project_type = 'stock' and v_a.default_project_type = 'origen' then
      new.project_type := 'origen';
    end if;
    if new.ship_to is null then
      select concat_ws(', ', nullif(concat_ws(' ', street, ext_number, nullif('Int. ' || int_number, 'Int. ')), ''), neighborhood,
                       city, state, postal_code)
        into new.ship_to
        from public.addresses where account_id = new.account_id and kind = 'entrega' and is_active
       order by is_default desc, created_at limit 1;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.sales_orders_customer_defaults() from public, anon, authenticated;
drop trigger if exists sales_orders_customer_defaults on public.sales_orders;
create trigger sales_orders_customer_defaults before insert on public.sales_orders
  for each row execute function private.sales_orders_customer_defaults();

-- ---------------------------------------------------------------------------
-- 6) Tiempo real de cuentas (regla del proyecto, ADR-026): «crm:accounts:all» para quien ve todas y
--    «crm:accounts:owner:<uid>» para el vendedor 1 y 2. Mismos permisos que la tabla.
-- ---------------------------------------------------------------------------
create or replace function private.crm_broadcast_accounts()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('crm:accounts:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    if new.owner_id is not null then
      perform realtime.broadcast_changes('crm:accounts:owner:' || new.owner_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
    if new.secondary_owner_id is not null and new.secondary_owner_id is distinct from new.owner_id then
      perform realtime.broadcast_changes('crm:accounts:owner:' || new.secondary_owner_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.crm_broadcast_accounts() from public, anon, authenticated;
drop trigger if exists accounts_realtime on public.accounts;
create trigger accounts_realtime after insert or update on public.accounts for each row execute function private.crm_broadcast_accounts();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_crm_accounts_read') then
    create policy maya_realtime_crm_accounts_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (
        ((select realtime.topic()) = 'crm:accounts:all' and (select private.has_permission('crm.accounts.read_all')))
        or ((select realtime.topic()) = 'crm:accounts:owner:' || (select auth.uid())::text and (select private.has_permission('crm.accounts.read_own')))
        or ((select realtime.topic()) ~ '^crm:account:[0-9a-f-]{36}$' and private.can_read_account(split_part((select realtime.topic()), ':', 3)::uuid))
      )
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7) Avance del ERP
-- ---------------------------------------------------------------------------
insert into public.erp_modules (code, name, phase, status, position)
values ('clientes', 'Clientes (Customers)', 2, 'pruebas', 5)
on conflict (code) do update set status = 'pruebas', updated_at = now();
