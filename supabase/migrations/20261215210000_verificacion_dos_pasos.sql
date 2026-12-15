-- Verificación en dos pasos para todos (15 dic 2026). App de códigos (TOTP), gratis en Supabase.
-- Regla: quien ya tiene la verificación activada solo usa el sistema después de escribir su código (sesión aal2).
-- Quien aún no la activa puede seguir mientras tenga la contraseña temporal; al poner su contraseña propia,
-- la app le pide activarla y la base deja de darle acceso hasta que lo haga.
-- Las cuentas de prueba (@test.local) quedan fuera; se borran al publicar.

create or replace function private.mfa_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select
    coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
    or (
      not exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified')
      and exists (
        select 1 from public.profiles p
         where p.id = (select auth.uid())
           and (p.must_change_password or lower(p.email) like '%@test.local')
      )
    )
$$;
revoke all on function private.mfa_ok() from public, anon;
grant execute on function private.mfa_ok() to authenticated;

-- Todos los permisos (162 reglas de acceso los usan) exigen la verificación.
create or replace function private.has_permission(p_code text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.mfa_ok() and exists (
    select 1
      from public.user_roles ur
      join public.role_permissions rp on rp.role_id = ur.role_id
      join public.profiles p on p.id = ur.user_id
     where ur.user_id = (select auth.uid())
       and p.is_active
       and rp.permission_code = p_code
  );
$$;

-- ¿Tiene la verificación activada? (para la lista de usuarios)
create or replace function public.admin_users_mfa()
returns table (user_id uuid, devices integer)
language sql stable security definer set search_path = '' as $$
  select f.user_id, count(*)::int
    from auth.mfa_factors f
   where f.status = 'verified' and private.has_permission('admin.users.read')
   group by f.user_id
$$;
revoke all on function public.admin_users_mfa() from public, anon;
grant execute on function public.admin_users_mfa() to authenticated;

-- Restablecer: borra sus dispositivos para que vuelva a activarla (perdió o cambió de celular).
create or replace function public.admin_reset_mfa(p_user uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if not private.has_permission('admin.users.manage') then
    raise exception 'Solo administración puede restablecer la verificación' using errcode = '42501';
  end if;
  if p_user = auth.uid() then
    raise exception 'No puedes restablecer tu propia verificación; pide a otro administrador' using errcode = '22023';
  end if;
  delete from auth.mfa_factors where user_id = p_user;
  get diagnostics v_n = row_count;
  insert into public.audit_log (actor_id, table_name, record_id, action, old_data, new_data)
  values (auth.uid(), 'auth.mfa_factors', p_user::text, 'DELETE', jsonb_build_object('devices', v_n), jsonb_build_object('reset_mfa', true));
  return v_n;
end $$;
revoke all on function public.admin_reset_mfa(uuid) from public, anon;
grant execute on function public.admin_reset_mfa(uuid) to authenticated;

-- Comprobación (debe dar 3 renglones con «ok»):
select 'mfa_ok' as que, case when exists (select 1 from pg_proc where proname = 'mfa_ok') then 'ok' end as estado
union all select 'has_permission', case when pg_get_functiondef('private.has_permission(text)'::regprocedure) like '%mfa_ok%' then 'ok' end
union all select 'reset', case when exists (select 1 from pg_proc where proname = 'admin_reset_mfa') then 'ok' end;

-- Reversa (vuelve a como estaba):
-- create or replace function private.has_permission(p_code text) returns boolean language sql stable security definer set search_path = '' as $$
--   select exists (select 1 from public.user_roles ur join public.role_permissions rp on rp.role_id = ur.role_id
--     join public.profiles p on p.id = ur.user_id where ur.user_id = (select auth.uid()) and p.is_active and rp.permission_code = p_code); $$;
-- drop function if exists public.admin_reset_mfa(uuid); drop function if exists public.admin_users_mfa(); drop function if exists private.mfa_ok();
