-- Contabilidad: el catálogo base pasa a ser el de CONTPAQi (contabilidad oficial).
-- Solo estructura: las cuentas y subcuentas reales se cargan con un SQL aparte que no va al repositorio.
--  1) Tipo de cuenta «orden» (cuentas de orden 8001/8002: mercancía facturada por entregar).
--  2) Origen «contpaqi» para las cuentas que vienen del catálogo oficial; «app» = creada en MAYA Systems
--     (si aún no existe en CONTPAQi, el contador la da de alta con el mismo número).
--  3) acc_subaccounts: subcuentas de CONTPAQi por tercero (clientes, anticipos, proveedores).
--     MAYA Systems registra en la cuenta mayor con el tercero como auxiliar y, al exportar,
--     lo traduce a su subcuenta. account_id se liga cuando se importen clientes y proveedores (Fase 6).

alter table public.acc_accounts drop constraint if exists acc_accounts_class_check;
alter table public.acc_accounts add constraint acc_accounts_class_check
  check (class in ('activo', 'pasivo', 'capital', 'ingreso', 'costo', 'gasto', 'orden'));

alter table public.acc_accounts drop constraint if exists acc_accounts_source_check;
alter table public.acc_accounts add constraint acc_accounts_source_check
  check (source in ('app', 'sps', 'contpaqi'));

comment on table public.acc_accounts is 'Catálogo de cuentas: la base es el de CONTPAQi (source = contpaqi); las de source = app las creó MAYA Systems. Solo las cuentas que aceptan movimientos van en pólizas.';

create table if not exists public.acc_subaccounts (
  code text primary key check (code ~ '^[0-9]{4}-[0-9]{3}-[0-9]{3}$'),
  parent_code text not null references public.acc_accounts (code) on update cascade on delete restrict,
  name text not null check (char_length(name) between 2 and 160),
  kind text not null check (kind in ('cliente', 'anticipo_cliente', 'proveedor', 'anticipo_proveedor')),
  account_id uuid references public.accounts (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null
);
comment on table public.acc_subaccounts is 'Subcuentas de CONTPAQi por cliente o proveedor. Las pólizas usan la cuenta mayor con el tercero como auxiliar; al exportar se traduce a la subcuenta.';
create index if not exists acc_subaccounts_parent_idx on public.acc_subaccounts (parent_code);
create unique index if not exists acc_subaccounts_kind_account_uq on public.acc_subaccounts (kind, account_id) where account_id is not null;

alter table public.acc_subaccounts enable row level security;
drop policy if exists acc_subaccounts_read on public.acc_subaccounts;
create policy acc_subaccounts_read on public.acc_subaccounts for select to authenticated
  using ((select private.has_permission('finance.accounting.read')));
revoke insert, update, delete on public.acc_subaccounts from anon, authenticated;

drop trigger if exists acc_subaccounts_audit on public.acc_subaccounts;
create trigger acc_subaccounts_audit after insert or update or delete on public.acc_subaccounts
  for each row execute function private.audit_row();
drop trigger if exists acc_subaccounts_realtime on public.acc_subaccounts;
create trigger acc_subaccounts_realtime after insert or update or delete on public.acc_subaccounts
  for each row execute function private.acc_broadcast();

-- Reversa (si hiciera falta):
-- drop table if exists public.acc_subaccounts;
-- (las restricciones de class/source solo se pueden volver atrás si ninguna cuenta usa 'orden' o 'contpaqi')
