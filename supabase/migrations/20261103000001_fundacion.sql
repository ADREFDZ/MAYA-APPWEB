-- 0001 · Fundación: perfiles, roles, permisos, auditoría, sucursales, almacenes, monedas, unidades
-- MAYA Systems · ver docs/13-plan-de-construccion-y-modelo-v1.md

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Utilidades: timestamps y actor
-- ---------------------------------------------------------------------------
create or replace function private.set_audit_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;
revoke all on function private.set_audit_fields() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Identidad y permisos
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  email text not null unique,
  full_name text not null default '',
  branch_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.profiles is 'Perfil interno de cada usuario (1:1 con auth.users).';

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table public.permissions (
  code text primary key check (code ~ '^[a-z]+(\.[a-z_]+)+$'),
  description text not null
);

create table public.role_permissions (
  role_id uuid not null references public.roles (id) on delete cascade,
  permission_code text not null references public.permissions (code) on delete cascade,
  primary key (role_id, permission_code)
);

create table public.user_roles (
  user_id uuid not null references public.profiles (id) on delete cascade,
  role_id uuid not null references public.roles (id) on delete cascade,
  granted_at timestamptz not null default now(),
  granted_by uuid default auth.uid(),
  primary key (user_id, role_id)
);
create index user_roles_role_idx on public.user_roles (role_id);

create or replace function private.has_permission(p_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_id = ur.role_id
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = (select auth.uid())
      and p.is_active
      and rp.permission_code = p_code
  );
$$;
revoke all on function private.has_permission(text) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.has_permission(text) to authenticated;

-- Crea el perfil al registrarse un usuario en Supabase Auth
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, lower(new.email), coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Organización física
-- ---------------------------------------------------------------------------
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  city text not null default '',
  state text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.profiles
  add constraint profiles_branch_fk foreign key (branch_id) references public.branches (id);

create table public.warehouses (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  branch_id uuid not null references public.branches (id),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index warehouses_branch_idx on public.warehouses (branch_id);

-- ---------------------------------------------------------------------------
-- Monedas, tipos de cambio y unidades
-- ---------------------------------------------------------------------------
create table public.currencies (
  code char(3) primary key check (code ~ '^[A-Z]{3}$'),
  name text not null,
  decimals smallint not null default 2 check (decimals between 0 and 4),
  is_active boolean not null default true
);

create table public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  currency_code char(3) not null references public.currencies (code),
  base_currency_code char(3) not null default 'MXN' references public.currencies (code),
  rate_date date not null,
  rate numeric(18, 6) not null check (rate > 0),
  source text not null default 'manual' check (source in ('manual', 'dof', 'banxico', 'documento')),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (currency_code, base_currency_code, rate_date, source),
  check (currency_code <> base_currency_code)
);
comment on column public.exchange_rates.rate is 'Unidades de base_currency por 1 unidad de currency_code.';

create table public.units_of_measure (
  code text primary key check (code ~ '^[A-Z0-9]{1,10}$'),
  name text not null,
  dimension text not null check (dimension in ('area', 'pieza', 'longitud', 'peso', 'volumen', 'otro')),
  decimals smallint not null default 2 check (decimals between 0 and 4),
  is_active boolean not null default true
);

-- ---------------------------------------------------------------------------
-- Auditoría
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id uuid,
  table_name text not null,
  record_id text not null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data jsonb,
  new_data jsonb
);
create index audit_log_record_idx on public.audit_log (table_name, record_id, occurred_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, occurred_at desc);

create or replace function private.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_id text := coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'code', v_old ->> 'code', '');
begin
  if tg_op = 'UPDATE' then
    -- conservar solo los campos que cambiaron
    select jsonb_object_agg(n.key, n.value), jsonb_object_agg(n.key, v_old -> n.key)
      into v_new, v_old
      from jsonb_each(v_new) n
     where n.value is distinct from v_old -> n.key
       and n.key not in ('updated_at', 'updated_by');
    if v_new is null then
      return new;
    end if;
  end if;
  insert into public.audit_log (actor_id, table_name, record_id, action, old_data, new_data)
  values (auth.uid(), tg_table_name, v_id, tg_op, v_old, v_new);
  return coalesce(new, old);
end;
$$;
revoke all on function private.audit_row() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create trigger profiles_audit_fields before insert or update on public.profiles
  for each row execute function private.set_audit_fields();
create trigger branches_audit_fields before insert or update on public.branches
  for each row execute function private.set_audit_fields();
create trigger warehouses_audit_fields before insert or update on public.warehouses
  for each row execute function private.set_audit_fields();
create trigger exchange_rates_audit_fields before insert or update on public.exchange_rates
  for each row execute function private.set_audit_fields();

create trigger profiles_audit after insert or update or delete on public.profiles
  for each row execute function private.audit_row();
create trigger user_roles_audit after insert or update or delete on public.user_roles
  for each row execute function private.audit_row();
create trigger role_permissions_audit after insert or update or delete on public.role_permissions
  for each row execute function private.audit_row();
create trigger branches_audit after insert or update or delete on public.branches
  for each row execute function private.audit_row();
create trigger warehouses_audit after insert or update or delete on public.warehouses
  for each row execute function private.audit_row();
create trigger exchange_rates_audit after insert or update or delete on public.exchange_rates
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.user_roles enable row level security;
alter table public.branches enable row level security;
alter table public.warehouses enable row level security;
alter table public.currencies enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.units_of_measure enable row level security;
alter table public.audit_log enable row level security;

-- Perfiles: cada quien ve el suyo; con permiso, todos (para asignar vendedores, etc.)
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.has_permission('admin.users.read')));
create policy profiles_update_admin on public.profiles for update to authenticated
  using ((select private.has_permission('admin.users.manage')))
  with check ((select private.has_permission('admin.users.manage')));

-- Catálogos de seguridad: lectura para usuarios autenticados, escritura para administración
create policy roles_select on public.roles for select to authenticated using (true);
create policy roles_write on public.roles for all to authenticated
  using ((select private.has_permission('admin.users.manage')))
  with check ((select private.has_permission('admin.users.manage')));
create policy permissions_select on public.permissions for select to authenticated using (true);
create policy role_permissions_select on public.role_permissions for select to authenticated using (true);
create policy role_permissions_write on public.role_permissions for all to authenticated
  using ((select private.has_permission('admin.users.manage')))
  with check ((select private.has_permission('admin.users.manage')));
create policy user_roles_select on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_permission('admin.users.read')));
create policy user_roles_write on public.user_roles for all to authenticated
  using ((select private.has_permission('admin.users.manage')))
  with check ((select private.has_permission('admin.users.manage')));

-- Configuración
create policy branches_select on public.branches for select to authenticated using (true);
create policy branches_write on public.branches for all to authenticated
  using ((select private.has_permission('admin.config.manage')))
  with check ((select private.has_permission('admin.config.manage')));
create policy warehouses_select on public.warehouses for select to authenticated using (true);
create policy warehouses_write on public.warehouses for all to authenticated
  using ((select private.has_permission('admin.config.manage')))
  with check ((select private.has_permission('admin.config.manage')));
create policy currencies_select on public.currencies for select to authenticated using (true);
create policy currencies_write on public.currencies for all to authenticated
  using ((select private.has_permission('admin.config.manage')))
  with check ((select private.has_permission('admin.config.manage')));
create policy units_select on public.units_of_measure for select to authenticated using (true);
create policy units_write on public.units_of_measure for all to authenticated
  using ((select private.has_permission('admin.config.manage')))
  with check ((select private.has_permission('admin.config.manage')));
create policy exchange_rates_select on public.exchange_rates for select to authenticated using (true);
create policy exchange_rates_insert on public.exchange_rates for insert to authenticated
  with check ((select private.has_permission('finance.fx.manage')));
create policy exchange_rates_update on public.exchange_rates for update to authenticated
  using ((select private.has_permission('finance.fx.manage')))
  with check ((select private.has_permission('finance.fx.manage')));

-- Auditoría: solo lectura con permiso; nadie escribe por la API (solo triggers)
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select private.has_permission('admin.audit.read')));

-- ---------------------------------------------------------------------------
-- Semillas de configuración (no son datos de clientes)
-- ---------------------------------------------------------------------------
insert into public.currencies (code, name, decimals) values
  ('MXN', 'Peso mexicano', 2),
  ('USD', 'Dólar estadounidense', 2),
  ('EUR', 'Euro', 2);

insert into public.units_of_measure (code, name, dimension, decimals) values
  ('M2', 'Metro cuadrado', 'area', 4),
  ('PZA', 'Pieza', 'pieza', 0),
  ('ML', 'Metro lineal', 'longitud', 4),
  ('KG', 'Kilogramo', 'peso', 3),
  ('JGO', 'Juego', 'pieza', 0);

insert into public.branches (code, name, city, state) values
  ('MSI', 'Centro de distribución León', 'León', 'Guanajuato'),
  ('MSI-SURESTE', 'Showroom Cancún', 'Cancún', 'Quintana Roo');

insert into public.warehouses (code, name, branch_id)
select 'LEON', 'Almacén León', id from public.branches where code = 'MSI';
insert into public.warehouses (code, name, branch_id)
select 'CANCUN', 'Showroom Cancún', id from public.branches where code = 'MSI-SURESTE';

insert into public.permissions (code, description) values
  ('admin.users.read', 'Ver usuarios y sus roles'),
  ('admin.users.manage', 'Dar de alta usuarios y asignar roles'),
  ('admin.config.manage', 'Configurar sucursales, almacenes, monedas y unidades'),
  ('admin.audit.read', 'Consultar la bitácora de auditoría'),
  ('crm.accounts.read_all', 'Ver todas las cuentas'),
  ('crm.accounts.read_own', 'Ver las cuentas asignadas'),
  ('crm.accounts.create', 'Crear cuentas y contactos'),
  ('crm.accounts.update_all', 'Editar cualquier cuenta'),
  ('crm.accounts.update_own', 'Editar las cuentas asignadas'),
  ('crm.accounts.reassign', 'Cambiar el vendedor responsable de una cuenta'),
  ('finance.credit.manage', 'Definir límite, días y bloqueo de crédito'),
  ('finance.fx.manage', 'Registrar tipos de cambio'),
  ('finance.costs.read', 'Ver costos y márgenes');

insert into public.roles (code, name, description) values
  ('direccion', 'Dirección', 'Vista global y aprobaciones'),
  ('admin_sistema', 'Administrador de sistema', 'Usuarios, roles y configuración'),
  ('gerencia_ventas', 'Gerencia de ventas', 'Cartera y equipo comercial completos'),
  ('vendedor', 'Vendedor', 'Cartera asignada'),
  ('marketing', 'Marketing', 'Fuentes, campañas y leads'),
  ('compras', 'Compras', 'Proveedores, órdenes y recepciones'),
  ('almacen', 'Almacén', 'Existencias y movimientos'),
  ('finanzas', 'Finanzas', 'Cobranza, pagos, crédito y costos'),
  ('contador', 'Contador', 'Consulta y exportaciones autorizadas');

insert into public.role_permissions (role_id, permission_code)
select r.id, p.code
from public.roles r
join public.permissions p on (
     (r.code = 'admin_sistema' and p.code in ('admin.users.read', 'admin.users.manage', 'admin.config.manage', 'admin.audit.read'))
  or (r.code = 'direccion' and p.code in ('admin.users.read', 'admin.audit.read', 'crm.accounts.read_all', 'crm.accounts.create',
                                          'crm.accounts.update_all', 'crm.accounts.reassign', 'finance.costs.read'))
  or (r.code = 'gerencia_ventas' and p.code in ('admin.users.read', 'crm.accounts.read_all', 'crm.accounts.create',
                                                'crm.accounts.update_all', 'crm.accounts.reassign'))
  or (r.code = 'vendedor' and p.code in ('crm.accounts.read_own', 'crm.accounts.create', 'crm.accounts.update_own'))
  or (r.code = 'marketing' and p.code in ('crm.accounts.read_all', 'crm.accounts.create'))
  or (r.code = 'compras' and p.code in ('crm.accounts.read_all', 'crm.accounts.create'))
  or (r.code = 'finanzas' and p.code in ('crm.accounts.read_all', 'finance.credit.manage', 'finance.fx.manage', 'finance.costs.read'))
  or (r.code = 'contador' and p.code in ('crm.accounts.read_all', 'finance.costs.read'))
);
