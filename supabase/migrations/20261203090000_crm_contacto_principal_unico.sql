-- =============================================================================
-- Paso 1 de la integración CRM ↔ ERP: cliente único (3 dic 2026, ADR-057)
-- Objeto del CRM (deals, deal_contacts, crm_set_deal_customer): migración del CRM.
--
-- 1. La lista de contactos del deal (deal_contacts) es la única fuente.
--    deals.contact_id = el contacto principal de esa lista, siempre. Es el que toma la cotización.
-- 2. Si se quita el contacto principal, el siguiente de la lista (el más antiguo) pasa a principal.
--    Cambiar el principal se hace en una sola operación (crm_set_deal_primary_contact).
-- 3. crm_set_deal_customer liga la cuenta sin borrar los contactos del deal; si se manda un contacto,
--    entra a la lista como principal.
-- Seguro de correr dos veces.
-- =============================================================================

-- 1. Sincroniza deals.contact_id con el principal de deal_contacts
create or replace function private.crm_deal_contact_sync(p_deal uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_primary uuid;
begin
  select contact_id into v_primary from public.deal_contacts where deal_id = p_deal and is_primary;

  update public.deals set contact_id = v_primary
  where id = p_deal and contact_id is distinct from v_primary;
end $$;

create or replace function private.crm_deal_contacts_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Si se quitó el contacto principal, el más antiguo que quede pasa a principal.
  if tg_op = 'DELETE' and old.is_primary then
    update public.deal_contacts set is_primary = true
    where deal_id = old.deal_id
      and contact_id = (select contact_id from public.deal_contacts where deal_id = old.deal_id order by created_at, contact_id limit 1);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform private.crm_deal_contact_sync(old.deal_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.deal_id is distinct from old.deal_id) then
    perform private.crm_deal_contact_sync(new.deal_id);
  end if;
  return null;
end $$;

drop trigger if exists deal_contacts_sync on public.deal_contacts;
create trigger deal_contacts_sync
  after insert or update or delete on public.deal_contacts
  for each row execute function private.crm_deal_contacts_after();

-- 2. Ligar la cuenta del deal sin tocar sus contactos
create or replace function public.crm_set_deal_customer(p_deal uuid, p_account uuid, p_contact uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.can_update_deal(p_deal) then
    raise exception 'No puedes editar este deal.' using errcode = '42501';
  end if;
  if p_account is not null and not private.can_read_account(p_account) then
    raise exception 'No tienes acceso a esa cuenta.' using errcode = '42501';
  end if;
  if p_contact is not null and not exists (select 1 from public.contacts where id = p_contact and is_active) then
    raise exception 'El contacto no existe.' using errcode = '23514';
  end if;

  update public.deals set account_id = p_account where id = p_deal and account_id is distinct from p_account;

  if p_contact is not null then
    update public.deal_contacts set is_primary = false where deal_id = p_deal and is_primary and contact_id <> p_contact;
    insert into public.deal_contacts (deal_id, contact_id, role, is_primary)
    values (p_deal, p_contact, 'otro', true)
    on conflict (deal_id, contact_id) do update set is_primary = true;
  end if;
end $$;

revoke all on function public.crm_set_deal_customer(uuid, uuid, uuid) from public, anon;
grant execute on function public.crm_set_deal_customer(uuid, uuid, uuid) to authenticated;


-- 2b. Cambiar el contacto principal en una sola operación
create or replace function public.crm_set_deal_primary_contact(p_deal uuid, p_contact uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.can_update_deal(p_deal) then
    raise exception 'No puedes editar este deal.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.deal_contacts where deal_id = p_deal and contact_id = p_contact) then
    raise exception 'Ese contacto no está en el deal.' using errcode = '23514';
  end if;
  update public.deal_contacts set is_primary = false where deal_id = p_deal and is_primary and contact_id <> p_contact;
  update public.deal_contacts set is_primary = true where deal_id = p_deal and contact_id = p_contact and not is_primary;
end $$;

revoke all on function public.crm_set_deal_primary_contact(uuid, uuid) from public, anon;
grant execute on function public.crm_set_deal_primary_contact(uuid, uuid) to authenticated;

-- 3. Datos existentes: el contacto del deal que no esté en la lista entra como principal; luego se sincroniza todo.
insert into public.deal_contacts (deal_id, contact_id, role, is_primary, created_by)
select d.id, d.contact_id, 'otro', not exists (select 1 from public.deal_contacts x where x.deal_id = d.id and x.is_primary), null
from public.deals d
where d.contact_id is not null
  and not exists (select 1 from public.deal_contacts x where x.deal_id = d.id and x.contact_id = d.contact_id);

do $$
declare r record;
begin
  for r in select id from public.deals where contact_id is not null or exists (select 1 from public.deal_contacts x where x.deal_id = deals.id) loop
    perform private.crm_deal_contact_sync(r.id);
  end loop;
end $$;
