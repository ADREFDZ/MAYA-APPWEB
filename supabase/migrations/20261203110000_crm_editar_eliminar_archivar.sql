-- =============================================================================
-- Paso 1b: editar, eliminar y archivar cuentas y contactos (3 dic 2026, ADR-059)
-- Migración del CRM (accounts, contacts y sus políticas/funciones son del CRM).
--
-- 1. Editan la vendedora que CREÓ la cuenta y la ASIGNADA (además de gerente, dirección y admin).
-- 2. Archivar/reactivar (is_active) solo con crm.accounts.update_all (gerente, dirección, admin).
-- 3. crm_delete_account / crm_delete_contact: eliminan de verdad solo si no hay historia;
--    si la hay, explican qué tiene y piden archivar.
-- Seguro de correr dos veces.
-- =============================================================================

-- 1. Lectura y edición también para quien creó la cuenta
create or replace function private.can_read_account(p_account_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission('crm.accounts.read_all')
      or exists (
        select 1 from public.accounts a
        where a.id = p_account_id
          and (a.owner_id = (select auth.uid()) or a.secondary_owner_id = (select auth.uid()) or a.created_by = (select auth.uid()))
          and private.has_permission('crm.accounts.read_own')
      );
$$;

create or replace function private.can_update_account(p_account_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission('crm.accounts.update_all')
      or exists (
        select 1 from public.accounts a
        where a.id = p_account_id
          and (a.owner_id = (select auth.uid()) or a.created_by = (select auth.uid()))
          and private.has_permission('crm.accounts.update_own')
      );
$$;

drop policy if exists accounts_select on public.accounts;
create policy accounts_select on public.accounts for select to authenticated using (
  (select private.has_permission('crm.accounts.read_all'))
  or ((owner_id = (select auth.uid()) or secondary_owner_id = (select auth.uid()) or created_by = (select auth.uid()))
      and (select private.has_permission('crm.accounts.read_own')))
  or ((select private.has_permission('erp.deliveries.manage')) and exists (select 1 from public.sales_orders o where o.account_id = accounts.id))
  or (is_supplier and (select private.can_read_purchasing()))
);

drop policy if exists accounts_update on public.accounts;
create policy accounts_update on public.accounts for update to authenticated
  using (
    (select private.has_permission('crm.accounts.update_all'))
    or ((owner_id = (select auth.uid()) or created_by = (select auth.uid())) and (select private.has_permission('crm.accounts.update_own')))
  )
  with check (
    (select private.has_permission('crm.accounts.update_all'))
    or (select private.has_permission('crm.accounts.reassign'))
    or ((owner_id = (select auth.uid()) or created_by = (select auth.uid())) and (select private.has_permission('crm.accounts.update_own')))
  );

drop policy if exists contacts_update on public.contacts;
create policy contacts_update on public.contacts for update to authenticated
  using (
    (select private.has_permission('crm.accounts.update_all'))
    or ((owner_id = (select auth.uid()) or created_by = (select auth.uid())) and (select private.has_permission('crm.accounts.update_own')))
    or (account_id is not null and private.can_update_account(account_id))
  )
  with check (
    (select private.has_permission('crm.accounts.update_all'))
    or ((owner_id = (select auth.uid()) or created_by = (select auth.uid())) and (select private.has_permission('crm.accounts.update_own')))
    or (account_id is not null and private.can_update_account(account_id))
  );

-- 2. Guardián de cuentas: la creadora también edita; archivar solo gerente, dirección y admin
create or replace function private.guard_accounts()
returns trigger
language plpgsql
set search_path = ''
as $$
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

  -- Archivar o reactivar: solo gerente, dirección y admin (ADR-059).
  if new.is_active is distinct from old.is_active and not private.has_permission('crm.accounts.update_all') then
    raise exception 'Solo gerencia o administración pueden archivar o reactivar una cuenta.' using errcode = '42501';
  end if;

  if (select jsonb_object_agg(k, to_jsonb(new) -> k) from unnest(v_credit) k)
     is distinct from (select jsonb_object_agg(k, to_jsonb(old) -> k) from unnest(v_credit) k)
     and not private.has_permission('finance.credit.manage') then
    raise exception 'Sin permiso para cambiar condiciones de crédito' using errcode = '42501';
  end if;

  if not (private.has_permission('crm.accounts.update_all')
          or private.has_permission('crm.accounts.reassign')
          or ((old.owner_id = v_uid or old.secondary_owner_id = v_uid or old.created_by = v_uid) and private.has_permission('crm.accounts.update_own')))
     and (to_jsonb(new) - v_ignore) is distinct from (to_jsonb(old) - v_ignore) then
    raise exception 'Solo puede modificar las condiciones de crédito' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Archivar o reactivar un contacto: solo gerente, dirección y admin
create or replace function private.crm_contacts_archive_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and new.is_active is distinct from old.is_active
     and not private.has_permission('crm.accounts.update_all') then
    raise exception 'Solo gerencia o administración pueden archivar o reactivar un contacto.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists contacts_archive_guard on public.contacts;
create trigger contacts_archive_guard
  before update of is_active on public.contacts
  for each row execute function private.crm_contacts_archive_guard();

-- 3a. Historia de un contacto (texto para el aviso; vacío = se puede eliminar)
create or replace function private.crm_contact_history(p_contact uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(concat_ws(', ',
    case when n_deals > 0 then n_deals || ' deal(s)' end,
    case when n_quotes > 0 then n_quotes || ' cotización(es)' end,
    case when n_orders > 0 then n_orders || ' pedido(s)' end,
    case when n_chats > 0 then 'conversaciones de WhatsApp' end), '')
  from (select
    (select count(*) from public.deal_contacts where contact_id = p_contact)
      + (select count(*) from public.deals d where d.contact_id = p_contact
          and not exists (select 1 from public.deal_contacts x where x.deal_id = d.id and x.contact_id = p_contact)) as n_deals,
    (select count(*) from public.quotes where contact_id = p_contact) as n_quotes,
    (select count(*) from public.sales_orders where contact_id = p_contact) as n_orders,
    (select count(*) from public.conversations where contact_id = p_contact)
      + (select count(*) from public.whatsapp_sessions where contact_id = p_contact)
      + (select count(*) from public.channel_identities where contact_id = p_contact) as n_chats
  ) x;
$$;

-- 3b. Eliminar contacto
create or replace function public.crm_delete_contact(p_contact uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.contacts;
  v_hist text;
begin
  select * into v_c from public.contacts where id = p_contact for update;
  if not found then raise exception 'El contacto no existe.' using errcode = '23514'; end if;
  if not (private.has_permission('crm.accounts.update_all')
          or ((v_c.owner_id = auth.uid() or v_c.created_by = auth.uid()) and private.has_permission('crm.accounts.update_own'))
          or (v_c.account_id is not null and private.can_update_account(v_c.account_id))) then
    raise exception 'No puedes eliminar este contacto.' using errcode = '42501';
  end if;
  v_hist := private.crm_contact_history(p_contact);
  if v_hist is not null then
    raise exception 'No se puede eliminar: tiene %. Pide a gerencia que lo archive.', v_hist using errcode = '23514';
  end if;
  delete from public.contacts where id = p_contact;
exception when foreign_key_violation then
  raise exception 'No se puede eliminar: tiene historial ligado. Pide a gerencia que lo archive.' using errcode = '23503';
end $$;

-- 3c. Eliminar cuenta (con sus direcciones, notas, relaciones y contactos sin historia)
create or replace function public.crm_delete_account(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.accounts;
  v_hist text;
  v_contacts int;
begin
  select * into v_a from public.accounts where id = p_account for update;
  if not found then raise exception 'La cuenta no existe.' using errcode = '23514'; end if;
  if not (private.has_permission('crm.accounts.update_all')
          or ((v_a.owner_id = auth.uid() or v_a.created_by = auth.uid()) and private.has_permission('crm.accounts.update_own'))) then
    raise exception 'No puedes eliminar esta cuenta.' using errcode = '42501';
  end if;

  select count(*) into v_contacts from public.contacts c
   where c.account_id = p_account and private.crm_contact_history(c.id) is not null;

  select nullif(concat_ws(', ',
    case when n_deals > 0 then n_deals || ' deal(s)' end,
    case when n_quotes > 0 then n_quotes || ' cotización(es)' end,
    case when n_orders > 0 then n_orders || ' pedido(s)' end,
    case when n_erp > 0 then 'movimientos del ERP (apartados, precios especiales o compras)' end,
    case when n_children > 0 then n_children || ' cuenta(s) hija(s)' end,
    case when v_contacts > 0 then v_contacts || ' contacto(s) con historial' end), '')
  into v_hist
  from (select
    (select count(*) from public.deals where account_id = p_account) as n_deals,
    (select count(*) from public.quotes where account_id = p_account) as n_quotes,
    (select count(*) from public.sales_orders where account_id = p_account) as n_orders,
    (select count(*) from public.stock_holds where account_id = p_account)
      + (select count(*) from public.customer_prices where account_id = p_account)
      + (select count(*) from public.purchase_orders where supplier_id = p_account)
      + (select count(*) from public.supplier_invoices where supplier_id = p_account)
      + (select count(*) from public.vendor_bills where vendor_id = p_account)
      + (select count(*) from public.products where preferred_supplier_id = p_account)
      + (select count(*) from public.stock_units where supplier_id = p_account) as n_erp,
    (select count(*) from public.accounts where parent_account_id = p_account) as n_children
  ) x;

  if v_hist is not null then
    raise exception 'No se puede eliminar: tiene %. Pide a gerencia que la archive.', v_hist using errcode = '23514';
  end if;

  delete from public.account_relationships where from_account_id = p_account or to_account_id = p_account;
  delete from public.addresses where account_id = p_account;
  delete from public.account_notes where account_id = p_account;
  delete from public.contacts where account_id = p_account;
  delete from public.accounts where id = p_account;
exception when foreign_key_violation then
  raise exception 'No se puede eliminar: tiene historial ligado. Pide a gerencia que la archive.' using errcode = '23503';
end $$;

revoke all on function public.crm_delete_contact(uuid) from public, anon;
revoke all on function public.crm_delete_account(uuid) from public, anon;
grant execute on function public.crm_delete_contact(uuid) to authenticated;
grant execute on function public.crm_delete_account(uuid) to authenticated;
