-- Avisos: «¿Quién lo recibe?» y aviso de WhatsApp sin atender (16 dic 2026).
-- Cada aviso configurable tiene un destinatario fijo (vendedor del pedido, responsable de Compras, vendedor
-- asignado) y administración agrega «También avisar a» por rol o por persona. Las copias se hacen en la base,
-- así que funcionan igual para la campanita y para el correo (que sigue apagado hasta que se prenda en Avisos).

-- 0) Nuevo tipo de aviso (WhatsApp sin atender) y estado «fallido» del correo (tras 3 intentos)
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind = any (array['lead_asignado', 'solicitud_area', 'crm_alerta', 'sistema', 'whatsapp_persona']));
alter table public.notifications drop constraint if exists notifications_email_status_check;
alter table public.notifications add constraint notifications_email_status_check
  check (email_status = any (array['pendiente', 'enviado', 'omitido', 'error', 'fallido']));

-- 1) Destinatarios extra por aviso
create table if not exists public.notification_recipients (
  id uuid primary key default gen_random_uuid(),
  event text not null references public.notification_settings (event) on delete cascade,
  role_code text references public.roles (code) on delete cascade,
  user_id uuid references public.profiles (id) on delete cascade,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint notification_recipients_one check ((role_code is null) <> (user_id is null))
);
create unique index if not exists notification_recipients_role_uq on public.notification_recipients (event, role_code) where role_code is not null;
create unique index if not exists notification_recipients_user_uq on public.notification_recipients (event, user_id) where user_id is not null;
comment on table public.notification_recipients is 'Además del destinatario fijo, a quién más le llega cada aviso (por rol o persona). Lo cambia administración.';

alter table public.notification_recipients enable row level security;
drop policy if exists notification_recipients_read on public.notification_recipients;
create policy notification_recipients_read on public.notification_recipients for select to authenticated
  using ((select private.has_permission('admin.users.manage')));
revoke insert, update, delete on public.notification_recipients from anon, authenticated;

do $$ begin
  drop trigger if exists notification_recipients_audit on public.notification_recipients;
  create trigger notification_recipients_audit after insert or update or delete on public.notification_recipients
    for each row execute function private.audit_row();
end $$;

-- Valores iniciales: lo que ya pasaba hoy (gerencia en pedido cancelado) y Adrian (administrador de sistema) en WhatsApp.
insert into public.notification_recipients (event, role_code) values
  ('pedido_cancelado', 'gerencia_ventas'),
  ('whatsapp_persona', 'admin_sistema')
on conflict do nothing;

-- Tiempo real (§11): la pantalla de Avisos se actualiza si otra persona de administración cambia algo.
create or replace function private.avisos_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('admin:avisos:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists notification_recipients_realtime on public.notification_recipients;
create trigger notification_recipients_realtime after insert or update or delete on public.notification_recipients
  for each row execute function private.avisos_broadcast();
drop trigger if exists notification_settings_realtime on public.notification_settings;
create trigger notification_settings_realtime after insert or update or delete on public.notification_settings
  for each row execute function private.avisos_broadcast();
drop policy if exists maya_realtime_avisos_read on realtime.messages;
create policy maya_realtime_avisos_read on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'admin:avisos:all' and (select private.has_permission('admin.users.manage')));

-- 2) Tipo de aviso de una notificación (el pedido cancelado viaja como alerta del CRM)
create or replace function private.notification_event(p_kind text, p_title text)
returns text language sql immutable set search_path = '' as $$
  select case when p_kind = 'crm_alerta' and p_title ~ '^Pedido .+ cancelado$' then 'pedido_cancelado' else p_kind end;
$$;

-- Personas activas que además reciben un aviso
create or replace function private.notification_extra_users(p_event text)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select distinct p.id
    from public.notification_recipients nr
    left join public.user_roles ur on ur.role_id = (select r.id from public.roles r where r.code = nr.role_code)
    join public.profiles p on p.id = coalesce(nr.user_id, ur.user_id)
   where nr.event = p_event and p.is_active;
$$;
revoke all on function private.notification_extra_users(text) from public, anon, authenticated;

-- 3) Copias: al crear un aviso configurable, se manda también a «También avisar a» (una sola vez por persona).
create or replace function private.notifications_fanout()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_event text := private.notification_event(new.kind, new.title);
begin
  if coalesce(current_setting('maya.fanout', true), '') = 'on' then return null; end if; -- las copias no vuelven a copiarse
  if v_event not in ('solicitud_area', 'pedido_cancelado', 'lead_asignado', 'whatsapp_persona') then return null; end if;
  perform set_config('maya.fanout', 'on', true);
  insert into public.notifications (user_id, kind, title, body, link, actor_id, entity, entity_id)
  select u, new.kind, new.title, new.body, new.link, new.actor_id, new.entity, new.entity_id
    from private.notification_extra_users(v_event) u
   where not exists (
     select 1 from public.notifications n
      where n.user_id = u and n.kind = new.kind and n.title = new.title
        and n.link is not distinct from new.link and n.created_at = new.created_at);
  perform set_config('maya.fanout', 'off', true);
  return null;
exception when others then
  perform set_config('maya.fanout', 'off', true);
  return null; -- un aviso extra nunca bloquea la operación original
end $$;
drop trigger if exists notifications_fanout on public.notifications;
create trigger notifications_fanout after insert on public.notifications
  for each row execute function private.notifications_fanout();

-- 4) Pedido cancelado: el vendedor siempre; gerencia ya no va fija, ahora está en «También avisar a».
create or replace function private.erp_order_cancelled_deal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_deal public.deals;
  v_account text;
  v_owner_name text;
  v_reason text := nullif(trim(new.cancel_reason), '');
begin
  if new.deal_id is null then return null; end if;
  select * into v_deal from public.deals where id = new.deal_id;
  if not found then return null; end if;

  perform set_config('maya.crm_auto', 'on', true);
  update public.deals set
    stage = case when stage not in ('ganada', 'perdida') then 'en_negociacion' else stage end,
    next_follow_up = case when stage not in ('ganada', 'perdida') then current_date + 1 else next_follow_up end,
    forecast = case when forecast = 'compromiso_pago' then 'probable' else forecast end,
    so_sps = case when so_sps = new.folio then null else so_sps end
  where id = new.deal_id;
  perform set_config('maya.crm_auto', 'off', true);

  -- La línea del historial la escribe sales_orders_log_deal (Paso 5).

  -- Tarea para el vendedor (si el deal sigue abierto)
  if v_deal.stage not in ('ganada', 'perdida') then
    insert into public.crm_tasks (deal_id, owner_id, kind, title, due_date, notes)
    values (new.deal_id, v_deal.owner_id, 'tarea',
            left('Pedido ' || new.folio || ' cancelado: decidir si se renegocia o se marca Perdido', 200),
            current_date + 1, v_reason);
  end if;

  -- Aviso: al vendedor del pedido. Si no tiene vendedor, a los de «También avisar a» directamente.
  select coalesce(nullif(trade_name, ''), legal_name) into v_account from public.accounts where id = new.account_id;
  select coalesce(nullif(full_name, ''), email) into v_owner_name from public.profiles where id = v_deal.owner_id;
  insert into public.notifications (user_id, kind, title, body, link, actor_id, entity, entity_id)
  select u, 'crm_alerta', 'Pedido ' || new.folio || ' cancelado',
         left(concat_ws(' · ', v_account, v_deal.name, v_owner_name, v_reason), 500),
         '/crm/deals?deal=' || new.deal_id, auth.uid(), 'deal', new.deal_id
    from (
      select v_deal.owner_id as u where v_deal.owner_id is not null
      union
      select x from private.notification_extra_users('pedido_cancelado') x where v_deal.owner_id is null
    ) t;
  return null;
end $$;

-- 5) WhatsApp: cliente pide una persona o el asistente no sabe qué responder, y nadie la toma en 10 minutos.
alter table public.conversations add column if not exists needs_human_at timestamptz;
alter table public.conversations add column if not exists human_notified_at timestamptz;

create or replace function private.conversations_needs_human_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.needs_human and (tg_op = 'INSERT' or not coalesce(old.needs_human, false)) then
    new.needs_human_at := now();
    new.human_notified_at := null;
  elsif not new.needs_human then
    new.needs_human_at := null;
  end if;
  return new;
end $$;
drop trigger if exists conversations_needs_human_at on public.conversations;
create trigger conversations_needs_human_at before insert or update of needs_human on public.conversations
  for each row execute function private.conversations_needs_human_at();

create or replace function private.whatsapp_persona_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0; v_name text;
begin
  for r in
    select c.id, c.human_reason, c.identity_id
      from public.conversations c
     where c.needs_human and c.taken_by is null and c.human_notified_at is null
       and c.needs_human_at < now() - interval '10 minutes'
       and c.needs_human_at > now() - interval '1 day'
     order by c.needs_human_at
     limit 50
     for update skip locked
  loop
    select coalesce(nullif(ci.address_book_name, ''), nullif(ci.display_name, ''), ci.external_id) into v_name
      from public.channel_identities ci where ci.id = r.identity_id;
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
    select u, 'whatsapp_persona', 'Cliente de WhatsApp sin atender',
           left(coalesce(v_name, 'Cliente') || ' lleva más de 10 minutos esperando a una persona.'
                || coalesce(E'\n' || nullif(trim(r.human_reason), ''), ''), 500),
           '/whatsapp?c=' || r.id, 'conversation', r.id
      from private.notification_extra_users('whatsapp_persona') u;
    update public.conversations set human_notified_at = now() where id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function private.whatsapp_persona_alerts() from public, anon, authenticated;

select cron.unschedule('whatsapp-sin-atender') where exists (select 1 from cron.job where jobname = 'whatsapp-sin-atender');
select cron.schedule('whatsapp-sin-atender', '*/2 * * * *', 'select private.whatsapp_persona_alerts()');

-- 6) Administración: leer y guardar «También avisar a»
create or replace function public.admin_notification_recipients()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission('admin.users.manage') then
    raise exception 'Solo administración configura los avisos' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'recipients', coalesce((select jsonb_agg(jsonb_build_object('event', event, 'role_code', role_code, 'user_id', user_id) order by created_at)
                              from public.notification_recipients), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'name', name) order by name) from public.roles), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email),
                 'test', p.email ~* '\.local$',
                 'roles', coalesce((select jsonb_agg(r.code) from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p.id), '[]'::jsonb))
                 order by coalesce(nullif(p.full_name, ''), p.email))
               from public.profiles p where p.is_active), '[]'::jsonb),
    'compras', coalesce((select jsonb_agg(distinct rc.profile_id) from public.routing_contacts rc
                          where rc.kind = 'compras' and rc.is_active and rc.profile_id is not null), '[]'::jsonb)
  );
end $$;
revoke all on function public.admin_notification_recipients() from public, anon;
grant execute on function public.admin_notification_recipients() to authenticated;

create or replace function public.admin_notification_recipients_save(p_event text, p_roles text[], p_users uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission('admin.users.manage') then
    raise exception 'Solo administración configura los avisos' using errcode = '42501';
  end if;
  if p_event not in ('solicitud_area', 'pedido_cancelado', 'lead_asignado', 'whatsapp_persona') then
    raise exception 'Este aviso no tiene destinatarios configurables' using errcode = '22023';
  end if;
  if coalesce(array_length(p_roles, 1), 0) + coalesce(array_length(p_users, 1), 0) > 30 then
    raise exception 'Demasiados destinatarios' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_roles, '{}')) x where not exists (select 1 from public.roles r where r.code = x)) then
    raise exception 'Rol no válido' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_users, '{}')) x where not exists (select 1 from public.profiles p where p.id = x and p.is_active)) then
    raise exception 'Persona no válida' using errcode = '22023';
  end if;
  if p_event = 'whatsapp_persona' and coalesce(array_length(p_roles, 1), 0) + coalesce(array_length(p_users, 1), 0) = 0 then
    raise exception 'Este aviso necesita al menos una persona' using errcode = '22023';
  end if;

  delete from public.notification_recipients
   where event = p_event
     and (role_code is not null and not (role_code = any (coalesce(p_roles, '{}')))
       or user_id is not null and not (user_id = any (coalesce(p_users, '{}'))));
  insert into public.notification_recipients (event, role_code)
  select p_event, x from unnest(coalesce(p_roles, '{}')) x on conflict do nothing;
  insert into public.notification_recipients (event, user_id)
  select p_event, x from unnest(coalesce(p_users, '{}')) x on conflict do nothing;
end $$;
revoke all on function public.admin_notification_recipients_save(text, text[], uuid[]) from public, anon;
grant execute on function public.admin_notification_recipients_save(text, text[], uuid[]) to authenticated;

-- Comprobación (debe dar 4 renglones con «ok»):
select 'destinatarios' as que, case when (select count(*) from public.notification_recipients) >= 2 then 'ok' end as estado
union all select 'copias', case when exists (select 1 from pg_trigger where tgname = 'notifications_fanout') then 'ok' end
union all select 'whatsapp', case when exists (select 1 from cron.job where jobname = 'whatsapp-sin-atender') then 'ok' end
union all select 'admin', case when exists (select 1 from pg_proc where proname = 'admin_notification_recipients_save') then 'ok' end;

-- Reversa:
-- select cron.unschedule('whatsapp-sin-atender');
-- drop function if exists private.whatsapp_persona_alerts(); drop trigger if exists conversations_needs_human_at on public.conversations;
-- drop function if exists private.conversations_needs_human_at();
-- alter table public.conversations drop column if exists needs_human_at, drop column if exists human_notified_at;
-- drop trigger if exists notifications_fanout on public.notifications; drop function if exists private.notifications_fanout();
-- (erp_order_cancelled_deal: volver a la versión de 20261203120000 con gerencia fija)
-- drop function if exists public.admin_notification_recipients_save(text, text[], uuid[]); drop function if exists public.admin_notification_recipients();
-- drop policy if exists maya_realtime_avisos_read on realtime.messages;
-- drop trigger if exists notification_settings_realtime on public.notification_settings; drop function if exists private.avisos_broadcast() cascade;
-- drop table if exists public.notification_recipients; drop function if exists private.notification_extra_users(text); drop function if exists private.notification_event(text, text);
