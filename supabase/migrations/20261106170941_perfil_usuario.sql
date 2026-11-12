-- MAYA Systems · Perfil de usuario (6 nov 2026)
-- Cada persona edita su nombre, teléfono y puesto, y cambia su contraseña.
-- Los usuarios nuevos deben cambiar la contraseña temporal al primer ingreso.

alter table public.profiles
  add column if not exists phone_e164 text,
  add column if not exists job_title text not null default '',
  add column if not exists must_change_password boolean not null default false,
  add column if not exists password_changed_at timestamptz;

do $$ begin
  alter table public.profiles add constraint profiles_phone_e164_ck
    check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$');
exception when duplicate_object then null; end $$;

comment on column public.profiles.must_change_password is 'true = debe cambiar la contraseña temporal antes de usar el sistema.';

-- Usuarios nuevos: cambio de contraseña obligatorio al primer ingreso
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  insert into public.profiles (id, email, full_name, must_change_password)
  values (new.id, lower(new.email), coalesce(new.raw_user_meta_data ->> 'full_name', ''), true);
  return new;
end;
$function$;

-- Cada quien edita solo sus datos personales (no roles, sucursal ni estado)
create or replace function public.update_my_profile(p_full_name text, p_phone_e164 text, p_job_title text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if char_length(coalesce(trim(p_full_name), '')) < 2 or char_length(p_full_name) > 120 then
    raise exception 'Nombre inválido' using errcode = '22023';
  end if;
  if char_length(coalesce(p_job_title, '')) > 80 then
    raise exception 'Puesto demasiado largo' using errcode = '22023';
  end if;
  update public.profiles
     set full_name = trim(p_full_name),
         phone_e164 = nullif(trim(coalesce(p_phone_e164, '')), ''),
         job_title = trim(coalesce(p_job_title, '')),
         updated_at = now(),
         updated_by = v_uid
   where id = v_uid;
end;
$function$;

-- Se llama después de cambiar la contraseña en Supabase Auth
create or replace function public.mark_password_changed()
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  update public.profiles
     set must_change_password = false,
         password_changed_at = now()
   where id = (select auth.uid());
end;
$function$;

revoke all on function public.update_my_profile(text, text, text) from public, anon;
revoke all on function public.mark_password_changed() from public, anon;
grant execute on function public.update_my_profile(text, text, text) to authenticated;
grant execute on function public.mark_password_changed() to authenticated;
