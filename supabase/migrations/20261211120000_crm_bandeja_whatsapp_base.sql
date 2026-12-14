-- MAYA Systems · Bandeja de WhatsApp — Parte 1: base (ADR-077, propuesta)
-- Objetivo: que el administrador vea y conteste las conversaciones de WhatsApp desde CRM → Bandeja.
-- 1) Permiso nuevo crm.inbox.manage (Administrador de sistema y Marketing).
--    El bot (crm.whatsapp.manage) también queda solo para Administrador de sistema y Marketing.
-- 2) Resumen por conversación: último mensaje, sin leer, quién la tomó.
-- 3) Datos de archivos por mensaje (imagen, documento, audio, video, sticker) guardados en un bucket privado.
-- 4) Seguridad: los mensajes y los datos del cliente solo los lee crm.inbox.manage.
-- 5) Tiempo real (§11): cambios fila por fila en el canal privado whatsapp:inbox:all.
-- Reversible: ver «Reversa» al final. No borra ni modifica mensajes existentes.

-- ---------------------------------------------------------------------------
-- 1) Permiso
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description) values
  ('crm.inbox.manage', 'CRM: ver y contestar las conversaciones de WhatsApp (Bandeja)')
on conflict (code) do update set description = excluded.description;

insert into public.role_permissions (role_id, permission_code)
select r.id, 'crm.inbox.manage' from public.roles r where r.code in ('admin_sistema', 'marketing')
on conflict do nothing;

-- Configurar el bot: solo Administrador de sistema y Marketing (decisión del 11 dic 2026).
insert into public.role_permissions (role_id, permission_code)
select r.id, 'crm.whatsapp.manage' from public.roles r where r.code in ('admin_sistema', 'marketing')
on conflict do nothing;
delete from public.role_permissions rp using public.roles r
where rp.role_id = r.id and rp.permission_code = 'crm.whatsapp.manage' and r.code not in ('admin_sistema', 'marketing');

-- Las tablas del bot dejan de aceptar crm.config.manage (Gerencia de ventas y Dirección siguen configurando el resto del CRM).
do $$
declare
  t text;
  pol record;
  perm constant text := '(select private.has_permission(''crm.whatsapp.manage''))';
begin
  -- Tablas con política única «manage» (ALL) o de lectura
  foreach t in array array['bot_ai_settings','bot_catalogs','bot_examples','bot_knowledge'] loop
    execute format('drop policy if exists %I on public.%I', t||'_manage', t);
    execute format('create policy %I on public.%I for all to authenticated using (%s) with check (%s)', t||'_manage', t, perm, perm);
  end loop;
  execute 'drop policy if exists bot_ai_runs_select on public.bot_ai_runs';
  execute format('create policy bot_ai_runs_select on public.bot_ai_runs for select to authenticated using (%s)', perm);
  execute 'drop policy if exists bot_gaps_select on public.bot_gaps';
  execute format('create policy bot_gaps_select on public.bot_gaps for select to authenticated using (%s)', perm);
  execute 'drop policy if exists bot_gaps_update on public.bot_gaps';
  execute format('create policy bot_gaps_update on public.bot_gaps for update to authenticated using (%s) with check (%s)', perm, perm);
  -- Tablas con insert / update / delete por separado (la lectura sigue abierta como hoy)
  foreach t in array array['bot_menu_options','bot_messages','bot_settings','routing_contacts'] loop
    for pol in select policyname, cmd from pg_policies where schemaname = 'public' and tablename = t and cmd in ('INSERT','UPDATE','DELETE') loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
      if pol.cmd = 'INSERT' then
        execute format('create policy %I on public.%I for insert to authenticated with check (%s)', pol.policyname, t, perm);
      elsif pol.cmd = 'UPDATE' then
        execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', pol.policyname, t, perm, perm);
      else
        execute format('create policy %I on public.%I for delete to authenticated using (%s)', pol.policyname, t, perm);
      end if;
    end loop;
  end loop;
end $$;

drop policy if exists bot_catalogos_manage on storage.objects;
create policy bot_catalogos_manage on storage.objects for all to authenticated
  using (bucket_id = 'bot-catalogos' and (select private.has_permission('crm.whatsapp.manage')))
  with check (bucket_id = 'bot-catalogos' and (select private.has_permission('crm.whatsapp.manage')));

drop policy if exists maya_realtime_bot_ai_read on realtime.messages;
create policy maya_realtime_bot_ai_read on realtime.messages for select to authenticated using (
  realtime.messages.extension = 'broadcast'
  and (select realtime.topic()) = 'bot:ai'
  and (select private.has_permission('crm.whatsapp.manage'))
);

-- ---------------------------------------------------------------------------
-- 2) Resumen por conversación
-- ---------------------------------------------------------------------------
alter table public.conversations
  add column if not exists last_message_at timestamptz,
  add column if not exists last_message_preview text,
  add column if not exists last_message_direction text,
  add column if not exists last_message_author text,
  add column if not exists unread_count integer not null default 0,
  add column if not exists last_read_at timestamptz,
  add column if not exists taken_by uuid references public.profiles(id) on delete set null,
  add column if not exists taken_at timestamptz;

create index if not exists conversations_last_message_idx on public.conversations(last_message_at desc nulls last);
create index if not exists conversations_taken_by_idx on public.conversations(taken_by);
comment on column public.conversations.unread_count is 'Mensajes del cliente sin leer en la Bandeja (se reinicia con inbox_mark_read).';
comment on column public.conversations.taken_by is 'Persona que tomó la conversación desde la Bandeja (el bot se calla).';

-- ---------------------------------------------------------------------------
-- 3) Mensajes: quién contestó, archivos e idempotencia de envíos
-- ---------------------------------------------------------------------------
alter table public.messages
  add column if not exists sent_by uuid references public.profiles(id) on delete set null,
  add column if not exists client_ref uuid,
  add column if not exists reply_to_external_id text,
  add column if not exists media_id text,              -- ID del archivo en Meta (dura ~30 días)
  add column if not exists media_mime text,
  add column if not exists media_filename text,
  add column if not exists media_size bigint,
  add column if not exists media_sha256 text,
  add column if not exists media_path text,            -- ruta en el bucket whatsapp-media
  add column if not exists media_status text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'messages_media_status_check') then
    alter table public.messages add constraint messages_media_status_check
      check (media_status is null or media_status in ('pending','stored','failed','uploading'));
  end if;
end $$;

create unique index if not exists messages_client_ref_key on public.messages(client_ref) where client_ref is not null;
create index if not exists messages_sent_by_idx on public.messages(sent_by);
create index if not exists messages_media_pending_idx on public.messages(media_status) where media_status = 'pending';
comment on column public.messages.client_ref is 'ID que genera la Bandeja al enviar: evita duplicados si se reintenta.';

-- Al guardar un mensaje se actualiza el resumen de su conversación (no bloquea el guardado).
create or replace function private.inbox_after_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    update public.conversations c set
      last_message_at = greatest(coalesce(c.last_message_at, new.created_at), new.created_at),
      last_message_preview = case when c.last_message_at is null or new.created_at >= c.last_message_at
        then left(coalesce(nullif(new.body, ''), '[' || new.msg_type || ']'), 160) else c.last_message_preview end,
      last_message_direction = case when c.last_message_at is null or new.created_at >= c.last_message_at then new.direction else c.last_message_direction end,
      last_message_author = case when c.last_message_at is null or new.created_at >= c.last_message_at then new.author else c.last_message_author end,
      unread_count = c.unread_count + case when new.direction = 'in' and new.created_at > coalesce(c.last_read_at, '-infinity'::timestamptz) then 1 else 0 end
    where c.id = new.conversation_id;
  exception when others then
    null;
  end;
  return null;
end;
$$;

drop trigger if exists messages_inbox_summary on public.messages;
create trigger messages_inbox_summary after insert on public.messages
  for each row execute function private.inbox_after_message();

-- Marcar como leída (solo quien puede usar la Bandeja).
create or replace function public.inbox_mark_read(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.has_permission('crm.inbox.manage')) then
    raise exception 'Sin permiso para la Bandeja' using errcode = '42501';
  end if;
  update public.conversations set unread_count = 0, last_read_at = now() where id = p_conversation_id;
end;
$$;
revoke all on function public.inbox_mark_read(uuid) from public, anon;
grant execute on function public.inbox_mark_read(uuid) to authenticated;

-- Llenar el resumen de las conversaciones que ya existen (todo cuenta como leído).
update public.conversations c set
  last_message_at = m.created_at,
  last_message_preview = left(coalesce(nullif(m.body, ''), '[' || m.msg_type || ']'), 160),
  last_message_direction = m.direction,
  last_message_author = m.author,
  last_read_at = coalesce(c.last_read_at, now())
from (
  select distinct on (conversation_id) conversation_id, created_at, body, msg_type, direction, author
  from public.messages order by conversation_id, created_at desc
) m
where m.conversation_id = c.id and c.last_message_at is null;

-- ---------------------------------------------------------------------------
-- 4) Seguridad
-- ---------------------------------------------------------------------------
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using ((select private.has_permission('crm.inbox.manage')));

drop policy if exists channel_identities_select on public.channel_identities;
create policy channel_identities_select on public.channel_identities for select to authenticated
  using ((select private.has_permission('crm.inbox.manage')));

-- Las conversaciones (sin mensajes) las sigue viendo la configuración del bot para sus conteos.
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations for select to authenticated
  using ((select private.has_permission('crm.inbox.manage')) or (select private.has_permission('crm.whatsapp.manage')));

-- Archivos: bucket privado. Lee y sube (envíos) solo crm.inbox.manage; la función del bot usa service role.
insert into storage.buckets (id, name, public, file_size_limit)
values ('whatsapp-media', 'whatsapp-media', false, 104857600)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'whatsapp_media_read') then
    create policy whatsapp_media_read on storage.objects for select to authenticated
      using (bucket_id = 'whatsapp-media' and (select private.has_permission('crm.inbox.manage')));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'whatsapp_media_upload') then
    create policy whatsapp_media_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'whatsapp-media' and (storage.foldername(name))[1] = 'outbound'
        and (select private.has_permission('crm.inbox.manage')));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5) Tiempo real: conversaciones y mensajes, fila por fila, canal privado
-- ---------------------------------------------------------------------------
create or replace function private.inbox_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.broadcast_changes('whatsapp:inbox:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then
    null;
  end;
  return null;
end;
$$;

create or replace trigger conversations_inbox_realtime after insert or update or delete on public.conversations
  for each row execute function private.inbox_broadcast();
create or replace trigger messages_inbox_realtime after insert or update or delete on public.messages
  for each row execute function private.inbox_broadcast();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_inbox_read') then
    create policy maya_realtime_inbox_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast'
      and (select realtime.topic()) = 'whatsapp:inbox:all'
      and (select private.has_permission('crm.inbox.manage'))
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Reversa (manual):
-- Bot: devolver crm.whatsapp.manage a Dirección y volver a poner «or crm.config.manage» en las políticas de bot_* y routing_contacts.
-- drop policy if exists maya_realtime_inbox_read on realtime.messages;
-- drop trigger if exists conversations_inbox_realtime on public.conversations;
-- drop trigger if exists messages_inbox_realtime on public.messages;
-- drop function if exists private.inbox_broadcast();
-- drop trigger if exists messages_inbox_summary on public.messages; drop function if exists private.inbox_after_message();
-- drop function if exists public.inbox_mark_read(uuid);
-- Políticas anteriores: messages/channel_identities/conversations select con crm.whatsapp.manage.
-- Columnas nuevas de conversations y messages: se pueden quitar con alter table ... drop column.
-- delete from public.role_permissions where permission_code = 'crm.inbox.manage'; delete from public.permissions where code = 'crm.inbox.manage';
