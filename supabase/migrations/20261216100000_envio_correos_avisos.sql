-- Envío de avisos por correo (16 dic 2026).
-- Cada 2 minutos pg_cron llama a la Edge Function «enviar-avisos», que manda por Gmail (notificaciones@) los avisos
-- cuyo tipo administración prendió en Administración → Avisos; los demás quedan «omitido» (solo campanita).
-- La clave del encabezado x-cron-key vive en Vault («avisos_key»); la función la comprueba con avisos_check_key.

alter table public.notifications add column if not exists email_attempts integer not null default 0;
alter table public.notifications add column if not exists email_error text;

-- Los avisos que ya existen no se mandan (no queremos correos viejos de golpe).
update public.notifications set email_status = 'omitido' where email_status = 'pendiente';

create extension if not exists pg_net;

-- Clave aleatoria para que solo el cron pueda pedir el envío.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'avisos_key') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'avisos_key', 'Clave del cron de enviar-avisos');
  end if;
end $$;

create or replace function public.avisos_check_key(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'avisos_key' and decrypted_secret = p_key and length(coalesce(p_key, '')) > 20);
$$;
revoke all on function public.avisos_check_key(text) from public, anon, authenticated;
grant execute on function public.avisos_check_key(text) to service_role;

create or replace function private.enviar_avisos()
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_key text;
begin
  -- Sin avisos pendientes no se llama a la función.
  if not exists (select 1 from public.notifications where email_status = 'pendiente') then return null; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'avisos_key';
  if v_key is null then return null; end if;
  return net.http_post(
    url := 'https://uneytrpriolciztgrznx.supabase.co/functions/v1/enviar-avisos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_key),
    body := '{"action":"queue"}'::jsonb
  );
end $$;
revoke all on function private.enviar_avisos() from public, anon, authenticated;

select cron.unschedule('enviar-avisos') where exists (select 1 from cron.job where jobname = 'enviar-avisos');
select cron.schedule('enviar-avisos', '*/2 * * * *', $$select private.enviar_avisos()$$);

-- Correos recientes (Administración → Avisos).
create or replace function public.admin_email_log(p_limit integer default 50)
returns table (id uuid, created_at timestamptz, person text, email text, title text, kind text, email_status text, email_sent_at timestamptz, email_error text, email_attempts integer)
language sql stable security definer set search_path = '' as $$
  select n.id, n.created_at, p.full_name, p.email, n.title, n.kind, n.email_status, n.email_sent_at, n.email_error, n.email_attempts
    from public.notifications n
    left join public.profiles p on p.id = n.user_id
   where private.has_permission('admin.users.manage')
     and n.email_status in ('pendiente', 'enviado', 'fallido')
   order by n.created_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;
revoke all on function public.admin_email_log(integer) from public, anon;
grant execute on function public.admin_email_log(integer) to authenticated;

-- Comprobación (debe dar 3 renglones con «ok»):
select 'clave' as que, case when exists (select 1 from vault.secrets where name = 'avisos_key') then 'ok' end as estado
union all select 'cron', case when exists (select 1 from cron.job where jobname = 'enviar-avisos') then 'ok' end
union all select 'bitacora', case when exists (select 1 from pg_proc where proname = 'admin_email_log') then 'ok' end;

-- Reversa:
-- select cron.unschedule('enviar-avisos');
-- drop function if exists private.enviar_avisos(); drop function if exists public.admin_email_log(integer); drop function if exists public.avisos_check_key(text);
-- delete from vault.secrets where name = 'avisos_key';
