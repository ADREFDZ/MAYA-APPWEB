-- 0002 · Terceros: cuentas (cliente / proveedor / especificador), contactos, direcciones,
-- relaciones entre cuentas y referencias a sistemas externos (Monday, SPS).
-- Un solo registro por cliente aunque opere en varias monedas (corrige el duplicado por moneda de SPS).

create extension if not exists pg_trgm with schema extensions;

create table public.account_types (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z_]{2,40}$'),
  name text not null,
  is_active boolean not null default true
);

create sequence public.account_code_seq;

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('CTA-' || lpad(nextval('public.account_code_seq')::text, 6, '0')),
  kind text not null default 'empresa' check (kind in ('empresa', 'persona')),
  legal_name text not null check (length(trim(legal_name)) > 1),
  trade_name text,
  is_customer boolean not null default true,
  is_supplier boolean not null default false,
  is_specifier boolean not null default false,
  account_type_id uuid references public.account_types (id),
  rfc text check (rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  tax_regime text check (tax_regime ~ '^[0-9]{3}$'),
  cfdi_use text check (cfdi_use ~ '^[A-Z0-9]{3,4}$'),
  fiscal_postal_code text check (fiscal_postal_code ~ '^[0-9]{5}$'),
  country char(2) not null default 'MX' check (country ~ '^[A-Z]{2}$'),
  preferred_currency char(3) not null default 'MXN' references public.currencies (code),
  owner_id uuid references public.profiles (id),
  branch_id uuid references public.branches (id),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  website text,
  credit_limit numeric(18, 2) not null default 0 check (credit_limit >= 0),
  credit_currency char(3) not null default 'MXN' references public.currencies (code),
  credit_days integer not null default 0 check (credit_days between 0 and 365),
  credit_blocked boolean not null default false,
  notes text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check (is_customer or is_supplier or is_specifier)
);
comment on table public.accounts is 'Cliente, proveedor y/o especificador (despacho, arquitecto). Un registro por tercero, multimoneda.';
comment on column public.accounts.rfc is 'RFC en mayúsculas sin guiones. Los genéricos XAXX010101000 / XEXX010101000 pueden repetirse.';

create unique index accounts_rfc_unique on public.accounts (rfc)
  where rfc is not null and rfc not in ('XAXX010101000', 'XEXX010101000');
create index accounts_owner_idx on public.accounts (owner_id);
create index accounts_type_idx on public.accounts (account_type_id);
create index accounts_name_trgm on public.accounts using gin (legal_name extensions.gin_trgm_ops);
create index accounts_trade_name_trgm on public.accounts using gin (trade_name extensions.gin_trgm_ops);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.accounts (id),
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null default '',
  job_title text not null default '',
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  whatsapp_e164 text check (whatsapp_e164 is null or whatsapp_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  instagram_handle text check (instagram_handle is null or instagram_handle ~ '^[A-Za-z0-9._]{1,30}$'),
  owner_id uuid references public.profiles (id),
  is_primary boolean not null default false,
  notes text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index contacts_account_idx on public.contacts (account_id);
create index contacts_owner_idx on public.contacts (owner_id);
create index contacts_whatsapp_idx on public.contacts (whatsapp_e164) where whatsapp_e164 is not null;
create index contacts_phone_idx on public.contacts (phone_e164) where phone_e164 is not null;
create index contacts_email_idx on public.contacts (lower(email)) where email is not null;
create index contacts_instagram_idx on public.contacts (lower(instagram_handle)) where instagram_handle is not null;

create table public.addresses (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id),
  kind text not null check (kind in ('fiscal', 'entrega', 'obra', 'otra')),
  label text not null default '',
  street text not null default '',
  ext_number text not null default '',
  int_number text not null default '',
  neighborhood text not null default '',
  city text not null default '',
  state text not null default '',
  postal_code text check (postal_code is null or postal_code ~ '^[0-9A-Z -]{3,10}$'),
  country char(2) not null default 'MX',
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index addresses_account_idx on public.addresses (account_id);

create table public.account_relationships (
  id uuid primary key default gen_random_uuid(),
  from_account_id uuid not null references public.accounts (id),
  to_account_id uuid not null references public.accounts (id),
  relation_type text not null check (relation_type in ('refiere', 'especifica', 'pertenece_a')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (from_account_id, to_account_id, relation_type),
  check (from_account_id <> to_account_id)
);
comment on table public.account_relationships is 'Ej.: un despacho (from) refiere o especifica para un cliente (to).';
create index account_rel_to_idx on public.account_relationships (to_account_id);

create table public.external_refs (
  id uuid primary key default gen_random_uuid(),
  source_system text not null check (source_system in ('monday', 'sps', 'web', 'whatsapp', 'instagram')),
  entity_table text not null,
  entity_id uuid not null,
  external_id text not null,
  payload_hash text,
  imported_at timestamptz not null default now(),
  unique (source_system, entity_table, external_id)
);
create index external_refs_entity_idx on public.external_refs (entity_table, entity_id);

-- ---------------------------------------------------------------------------
-- Reglas que el frontend no puede saltarse
-- ---------------------------------------------------------------------------
create or replace function private.guard_accounts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  new.rfc := nullif(upper(regexp_replace(coalesce(new.rfc, ''), '[\s-]', '', 'g')), '');
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');

  -- Procesos sin usuario (migraciones, importaciones con service role) no pasan por estas reglas
  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := coalesce(new.owner_id, v_uid);
    if new.owner_id <> v_uid and not private.has_permission('crm.accounts.reassign') then
      raise exception 'Sin permiso para asignar la cuenta a otro vendedor' using errcode = '42501';
    end if;
    if (new.credit_limit <> 0 or new.credit_days <> 0 or new.credit_blocked)
       and not private.has_permission('finance.credit.manage') then
      raise exception 'Sin permiso para definir condiciones de crédito' using errcode = '42501';
    end if;
  else
    if new.owner_id is distinct from old.owner_id and not private.has_permission('crm.accounts.reassign') then
      raise exception 'Sin permiso para reasignar la cuenta' using errcode = '42501';
    end if;
    if (new.credit_limit, new.credit_currency, new.credit_days, new.credit_blocked)
       is distinct from (old.credit_limit, old.credit_currency, old.credit_days, old.credit_blocked)
       and not private.has_permission('finance.credit.manage') then
      raise exception 'Sin permiso para cambiar condiciones de crédito' using errcode = '42501';
    end if;
    new.code := old.code; -- el código comercial no se reutiliza ni se cambia
  end if;
  return new;
end;
$$;
revoke all on function private.guard_accounts() from public, anon, authenticated;

create or replace function private.normalize_contacts()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');
  new.instagram_handle := nullif(lower(ltrim(trim(coalesce(new.instagram_handle, '')), '@')), '');
  if tg_op = 'INSERT' then
    new.owner_id := coalesce(new.owner_id, auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function private.normalize_contacts() from public, anon, authenticated;

-- Visibilidad de una cuenta para el usuario actual (usada por tablas hijas)
create or replace function private.can_read_account(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('crm.accounts.read_all')
      or exists (
        select 1 from public.accounts a
        where a.id = p_account_id
          and a.owner_id = (select auth.uid())
          and private.has_permission('crm.accounts.read_own')
      );
$$;
revoke all on function private.can_read_account(uuid) from public, anon;
grant execute on function private.can_read_account(uuid) to authenticated;

create or replace function private.can_update_account(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('crm.accounts.update_all')
      or exists (
        select 1 from public.accounts a
        where a.id = p_account_id
          and a.owner_id = (select auth.uid())
          and private.has_permission('crm.accounts.update_own')
      );
$$;
revoke all on function private.can_update_account(uuid) from public, anon;
grant execute on function private.can_update_account(uuid) to authenticated;

create trigger accounts_guard before insert or update on public.accounts
  for each row execute function private.guard_accounts();
create trigger contacts_normalize before insert or update on public.contacts
  for each row execute function private.normalize_contacts();

create trigger accounts_audit_fields before insert or update on public.accounts
  for each row execute function private.set_audit_fields();
create trigger contacts_audit_fields before insert or update on public.contacts
  for each row execute function private.set_audit_fields();
create trigger addresses_audit_fields before insert or update on public.addresses
  for each row execute function private.set_audit_fields();
create trigger account_rel_audit_fields before insert or update on public.account_relationships
  for each row execute function private.set_audit_fields();

create trigger accounts_audit after insert or update or delete on public.accounts
  for each row execute function private.audit_row();
create trigger contacts_audit after insert or update or delete on public.contacts
  for each row execute function private.audit_row();
create trigger addresses_audit after insert or update or delete on public.addresses
  for each row execute function private.audit_row();
create trigger account_rel_audit after insert or update or delete on public.account_relationships
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- RLS (sin políticas DELETE: las cuentas se inactivan, no se borran)
-- ---------------------------------------------------------------------------
alter table public.account_types enable row level security;
alter table public.accounts enable row level security;
alter table public.contacts enable row level security;
alter table public.addresses enable row level security;
alter table public.account_relationships enable row level security;
alter table public.external_refs enable row level security;

create policy account_types_select on public.account_types for select to authenticated using (true);
create policy account_types_write on public.account_types for all to authenticated
  using ((select private.has_permission('admin.config.manage')))
  with check ((select private.has_permission('admin.config.manage')));

create policy accounts_select on public.accounts for select to authenticated
  using (
    (select private.has_permission('crm.accounts.read_all'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.read_own')))
  );
create policy accounts_insert on public.accounts for insert to authenticated
  with check ((select private.has_permission('crm.accounts.create')));
create policy accounts_update on public.accounts for update to authenticated
  using (
    (select private.has_permission('crm.accounts.update_all'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.update_own')))
  )
  with check (
    (select private.has_permission('crm.accounts.update_all'))
    or (select private.has_permission('crm.accounts.reassign'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.update_own')))
  );

create policy contacts_select on public.contacts for select to authenticated
  using (
    (select private.has_permission('crm.accounts.read_all'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.read_own')))
    or (account_id is not null and private.can_read_account(account_id))
  );
create policy contacts_insert on public.contacts for insert to authenticated
  with check (
    (select private.has_permission('crm.accounts.create'))
    and (account_id is null or private.can_read_account(account_id))
  );
create policy contacts_update on public.contacts for update to authenticated
  using (
    (select private.has_permission('crm.accounts.update_all'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.update_own')))
    or (account_id is not null and private.can_update_account(account_id))
  )
  with check (
    (select private.has_permission('crm.accounts.update_all'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.update_own')))
    or (account_id is not null and private.can_update_account(account_id))
  );

create policy addresses_select on public.addresses for select to authenticated
  using (private.can_read_account(account_id));
create policy addresses_insert on public.addresses for insert to authenticated
  with check (private.can_update_account(account_id) or (
    (select private.has_permission('crm.accounts.create')) and private.can_read_account(account_id)));
create policy addresses_update on public.addresses for update to authenticated
  using (private.can_update_account(account_id))
  with check (private.can_update_account(account_id));

create policy account_rel_select on public.account_relationships for select to authenticated
  using (private.can_read_account(from_account_id) or private.can_read_account(to_account_id));
create policy account_rel_insert on public.account_relationships for insert to authenticated
  with check (private.can_update_account(to_account_id) or private.can_update_account(from_account_id));
create policy account_rel_update on public.account_relationships for update to authenticated
  using (private.can_update_account(to_account_id) or private.can_update_account(from_account_id))
  with check (private.can_update_account(to_account_id) or private.can_update_account(from_account_id));

-- Referencias externas: solo lectura para auditoría; las escriben los scripts de importación (service role)
create policy external_refs_select on public.external_refs for select to authenticated
  using ((select private.has_permission('admin.audit.read')));

grant usage on sequence public.account_code_seq to authenticated;

-- ---------------------------------------------------------------------------
-- Semillas
-- ---------------------------------------------------------------------------
insert into public.account_types (code, name) values
  ('arquitecto', 'Arquitecto'),
  ('despacho', 'Despacho de arquitectura'),
  ('interiorista', 'Interiorista'),
  ('constructor', 'Constructor / instalador'),
  ('desarrollador', 'Desarrollador inmobiliario'),
  ('hotel', 'Hotel / hospitalidad'),
  ('particular', 'Cliente particular'),
  ('distribuidor', 'Distribuidor'),
  ('proveedor_piedra', 'Proveedor de piedra / cantera'),
  ('proveedor_servicios', 'Proveedor de servicios (flete, aduana)');
