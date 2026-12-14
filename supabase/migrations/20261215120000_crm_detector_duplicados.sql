-- Detector de duplicados al capturar (15 dic 2026). Paso 1 de «Duplicados»: avisa, no bloquea.
-- Busca en leads, cuentas y contactos por WhatsApp/teléfono (últimos 10 dígitos), correo o RFC.
-- Es security definer para que un vendedor sepa que el cliente ya lo lleva otra persona, pero solo
-- devuelve nombre, dueño y si lo puede abrir (nada más del registro ajeno).

create or replace function private.phone_key(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10), '')
$$;
create or replace function private.email_key(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(lower(trim(coalesce(p, ''))), '')
$$;

-- Índices para que la búsqueda siga rápida cuando se importe Monday.
create index if not exists leads_phone_key_idx on public.leads (private.phone_key(whatsapp_e164));
create index if not exists leads_email_key_idx on public.leads (private.email_key(email));
create index if not exists contacts_wa_key_idx on public.contacts (private.phone_key(whatsapp_e164));
create index if not exists contacts_phone_key_idx on public.contacts (private.phone_key(phone_e164));
create index if not exists contacts_email_key_idx on public.contacts (private.email_key(email));
create index if not exists accounts_phone_key_idx on public.accounts (private.phone_key(phone_e164));
create index if not exists accounts_mobile_key_idx on public.accounts (private.phone_key(mobile));
create index if not exists accounts_email_key_idx on public.accounts (private.email_key(email));
create index if not exists accounts_rfc_key_idx on public.accounts (upper(rfc));

create or replace function public.crm_find_duplicates(p_phone text default null, p_email text default null, p_rfc text default null, p_exclude uuid default null)
returns table (kind text, id uuid, label text, owner_name text, matched_by text, can_open boolean, account_id uuid)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_phone text := private.phone_key(p_phone);
  v_email text := private.email_key(p_email);
  v_rfc text := nullif(upper(trim(coalesce(p_rfc, ''))), '');
  v_deals_all boolean := private.has_permission('crm.deals.read');
begin
  if not (private.has_permission('crm.leads.read') or private.has_permission('crm.accounts.read_own')
          or private.has_permission('crm.accounts.read_all') or private.has_permission('crm.accounts.create')) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if length(coalesce(v_phone, '')) < 10 then v_phone := null; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
  -- RFC genéricos (público en general, extranjero) no cuentan.
  if v_rfc in ('XAXX010101000', 'XEXX010101000') or length(coalesce(v_rfc, '')) < 12 then v_rfc := null; end if;
  if v_phone is null and v_email is null and v_rfc is null then return; end if;

  return query
  select 'lead'::text, l.id, l.name, p.full_name,
         case when v_phone is not null and private.phone_key(l.whatsapp_e164) = v_phone then 'whatsapp' else 'correo' end,
         (v_deals_all or l.owner_id = auth.uid()), null::uuid
    from public.leads l left join public.profiles p on p.id = l.owner_id
   where l.id is distinct from p_exclude
     and ((v_phone is not null and private.phone_key(l.whatsapp_e164) = v_phone)
       or (v_email is not null and private.email_key(l.email) = v_email))
  union all
  select 'cuenta'::text, a.id, coalesce(nullif(a.trade_name, ''), a.legal_name), p.full_name,
         case when v_rfc is not null and upper(a.rfc) = v_rfc then 'rfc'
              when v_email is not null and private.email_key(a.email) = v_email then 'correo' else 'teléfono' end,
         private.can_read_account(a.id), a.id
    from public.accounts a left join public.profiles p on p.id = a.owner_id
   where a.id is distinct from p_exclude and a.is_active and not coalesce(a.is_generic, false)
     and ((v_rfc is not null and upper(a.rfc) = v_rfc)
       or (v_email is not null and private.email_key(a.email) = v_email)
       or (v_phone is not null and (private.phone_key(a.phone_e164) = v_phone or private.phone_key(a.mobile) = v_phone)))
  union all
  select 'contacto'::text, c.id, trim(c.first_name || ' ' || coalesce(c.last_name, '')), p.full_name,
         case when v_email is not null and private.email_key(c.email) = v_email then 'correo' else 'whatsapp' end,
         (private.has_permission('crm.accounts.read_all') or (c.account_id is not null and private.can_read_account(c.account_id))), c.account_id
    from public.contacts c left join public.profiles p on p.id = coalesce(c.owner_id, (select a2.owner_id from public.accounts a2 where a2.id = c.account_id))
   where c.id is distinct from p_exclude and c.is_active
     and ((v_email is not null and private.email_key(c.email) = v_email)
       or (v_phone is not null and (private.phone_key(c.whatsapp_e164) = v_phone or private.phone_key(c.phone_e164) = v_phone)))
  limit 10;
end $$;
revoke all on function public.crm_find_duplicates(text, text, text, uuid) from public, anon;
grant execute on function public.crm_find_duplicates(text, text, text, uuid) to authenticated;

-- Comprobación (debe dar 1 renglón con «ok»):
select 'crm_find_duplicates' as que, case when exists (select 1 from pg_proc where proname = 'crm_find_duplicates') then 'ok' end as estado;

-- Reversa:
-- drop function if exists public.crm_find_duplicates(text, text, text, uuid);
-- drop index if exists leads_phone_key_idx, leads_email_key_idx, contacts_wa_key_idx, contacts_phone_key_idx, contacts_email_key_idx,
--   accounts_phone_key_idx, accounts_mobile_key_idx, accounts_email_key_idx, accounts_rfc_key_idx;
-- drop function if exists private.phone_key(text); drop function if exists private.email_key(text);
