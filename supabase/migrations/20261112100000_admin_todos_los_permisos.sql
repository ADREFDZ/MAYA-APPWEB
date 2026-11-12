-- El rol «admin_sistema» puede todo (pedido de Adrian, 12 nov 2026).
-- 1) Recibe todos los permisos que existen hoy.
-- 2) Cada permiso que se cree después se le asigna solo (disparador), para que nunca se quede atrás.
-- Se hace con filas en role_permissions (no con una excepción en el código) para que la app y la base de datos
-- vean exactamente lo mismo y se pueda revisar en Administración → Roles y permisos.

insert into public.role_permissions (role_id, permission_code)
select r.id, p.code
from public.roles r
cross join public.permissions p
where r.code = 'admin_sistema'
  and not exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_code = p.code);

create or replace function private.grant_new_permission_to_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.role_permissions (role_id, permission_code)
  select r.id, new.code from public.roles r
  where r.code = 'admin_sistema'
    and not exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_code = new.code);
  return new;
end;
$$;
revoke all on function private.grant_new_permission_to_admin() from public, anon, authenticated;

drop trigger if exists permissions_grant_admin on public.permissions;
create trigger permissions_grant_admin after insert on public.permissions
  for each row execute function private.grant_new_permission_to_admin();
