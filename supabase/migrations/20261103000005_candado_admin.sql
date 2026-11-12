-- 0005 · Candado: el sistema nunca se queda sin al menos un administrador activo.
-- Evita que alguien se quite a sí mismo (o al último) el rol admin_sistema o lo desactive.

create or replace function private.ensure_active_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id and r.code = 'admin_sistema'
    join public.profiles p on p.id = ur.user_id and p.is_active
  ) then
    raise exception 'Debe quedar al menos un administrador de sistema activo' using errcode = '23514';
  end if;
  return null;
end;
$$;
revoke all on function private.ensure_active_admin() from public, anon, authenticated;

create trigger user_roles_keep_admin
  after delete or update on public.user_roles
  for each statement execute function private.ensure_active_admin();

create trigger profiles_keep_admin
  after update of is_active on public.profiles
  for each statement execute function private.ensure_active_admin();
