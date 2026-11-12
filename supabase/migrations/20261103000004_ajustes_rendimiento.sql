-- ESTADO: pendiente de aplicar en maya-erp (requiere tu confirmación en Supabase porque elimina y recrea políticas).
-- 0004 · Ajustes de rendimiento señalados por el linter de Supabase:
-- índices para llaves foráneas y una sola política permisiva por acción.

create index accounts_branch_idx on public.accounts (branch_id);
create index accounts_credit_currency_idx on public.accounts (credit_currency);
create index accounts_preferred_currency_idx on public.accounts (preferred_currency);
create index exchange_rates_base_currency_idx on public.exchange_rates (base_currency_code);
create index profiles_branch_idx on public.profiles (branch_id);
create index role_permissions_permission_idx on public.role_permissions (permission_code);

-- Políticas "for all" divididas en insert/update/delete para no duplicar la de select
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('roles', 'roles_write', 'admin.users.manage', true),
      ('role_permissions', 'role_permissions_write', 'admin.users.manage', true),
      ('user_roles', 'user_roles_write', 'admin.users.manage', true),
      ('branches', 'branches_write', 'admin.config.manage', false),
      ('warehouses', 'warehouses_write', 'admin.config.manage', false),
      ('currencies', 'currencies_write', 'admin.config.manage', false),
      ('units_of_measure', 'units_write', 'admin.config.manage', false),
      ('account_types', 'account_types_write', 'admin.config.manage', false)
    ) as v(tbl, pol, perm, can_delete)
  loop
    execute format('drop policy %I on public.%I', t.pol, t.tbl);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.has_permission(%L)))',
                   t.pol || '_ins', t.tbl, t.perm);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.has_permission(%L))) with check ((select private.has_permission(%L)))',
                   t.pol || '_upd', t.tbl, t.perm, t.perm);
    if t.can_delete then  -- configuración maestra se inactiva, no se borra
      execute format('create policy %I on public.%I for delete to authenticated using ((select private.has_permission(%L)))',
                     t.pol || '_del', t.tbl, t.perm);
    end if;
  end loop;
end $$;

-- Cuentas: una sola política de actualización (vendedor dueño, gerencia o finanzas)
drop policy accounts_update on public.accounts;
drop policy accounts_update_credit on public.accounts;
create policy accounts_update on public.accounts for update to authenticated
  using (
    (select private.has_permission('crm.accounts.update_all'))
    or (select private.has_permission('finance.credit.manage'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.update_own')))
  )
  with check (
    (select private.has_permission('crm.accounts.update_all'))
    or (select private.has_permission('crm.accounts.reassign'))
    or (select private.has_permission('finance.credit.manage'))
    or (owner_id = (select auth.uid()) and (select private.has_permission('crm.accounts.update_own')))
  );
