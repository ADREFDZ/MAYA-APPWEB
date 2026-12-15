-- Avisos: sonido y correo por tipo de aviso (15 dic 2026).
-- Administración decide qué avisos se mandan por correo y qué sonido tiene cada uno; cada persona solo puede
-- apagar o encender el sonido para sí misma (Mi perfil). La campanita recibe siempre todos los avisos.

create table if not exists public.notification_settings (
  event text primary key check (event ~ '^[a-z_]{2,40}$'),
  email_enabled boolean not null default false,
  sound text not null default 'suave' check (sound in ('suave', 'importante', 'discreto', 'ninguno')),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.notification_settings is 'Por tipo de aviso: si se manda por correo y qué sonido tiene en la app. Lo cambia administración (admin_notification_setting).';

insert into public.notification_settings (event, email_enabled, sound) values
  ('solicitud_area', true, 'importante'),     -- solicitud de proveedor / área
  ('pedido_cancelado', true, 'importante'),
  ('lead_asignado', false, 'importante'),      -- correo: se enciende después de importar Monday
  ('whatsapp_persona', false, 'importante'),   -- correo: se enciende al publicar
  ('crm_alerta', false, 'suave'),              -- alertas y recordatorios del CRM
  ('sistema', false, 'discreto')               -- avisos del ERP (placas, apartados, recepción)
on conflict (event) do nothing;

alter table public.notification_settings enable row level security;
drop policy if exists notification_settings_read on public.notification_settings;
create policy notification_settings_read on public.notification_settings for select to authenticated using (true);
revoke insert, update, delete on public.notification_settings from anon, authenticated;

do $$ begin
  drop trigger if exists notification_settings_audit on public.notification_settings;
  create trigger notification_settings_audit after insert or update or delete on public.notification_settings
    for each row execute function private.audit_row();
end $$;

create or replace function public.admin_notification_setting(p_event text, p_email boolean, p_sound text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission('admin.users.manage') then
    raise exception 'Solo administración configura los avisos' using errcode = '42501';
  end if;
  if p_sound not in ('suave', 'importante', 'discreto', 'ninguno') then
    raise exception 'Sonido no válido' using errcode = '22023';
  end if;
  update public.notification_settings
     set email_enabled = coalesce(p_email, email_enabled), sound = p_sound, updated_by = auth.uid(), updated_at = now()
   where event = p_event;
  if not found then raise exception 'Aviso no encontrado' using errcode = 'P0002'; end if;
end $$;
revoke all on function public.admin_notification_setting(text, boolean, text) from public, anon;
grant execute on function public.admin_notification_setting(text, boolean, text) to authenticated;

-- Sonido de avisos de cada persona (solo prender o apagar).
alter table public.profiles add column if not exists notification_sound boolean not null default true;

create or replace function public.set_my_notification_sound(p_on boolean)
returns void language sql security definer set search_path = '' as $$
  update public.profiles set notification_sound = coalesce(p_on, true) where id = (select auth.uid());
$$;
revoke all on function public.set_my_notification_sound(boolean) from public, anon;
grant execute on function public.set_my_notification_sound(boolean) to authenticated;

-- Comprobación (debe dar 3 renglones con «ok»):
select 'avisos' as que, case when (select count(*) from public.notification_settings) >= 6 then 'ok' end as estado
union all select 'admin', case when exists (select 1 from pg_proc where proname = 'admin_notification_setting') then 'ok' end
union all select 'sonido', case when exists (select 1 from information_schema.columns where table_name = 'profiles' and column_name = 'notification_sound') then 'ok' end;

-- Reversa:
-- drop function if exists public.set_my_notification_sound(boolean); alter table public.profiles drop column if exists notification_sound;
-- drop function if exists public.admin_notification_setting(text, boolean, text); drop table if exists public.notification_settings;
