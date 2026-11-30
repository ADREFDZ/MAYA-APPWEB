-- MAYA Systems · WhatsApp por coexistencia (número real en la app de WhatsApp Business y en la API a la vez)
-- - channels: datos de la conexión (WABA, número visible, estado y sincronizaciones de contactos/historial).
-- - channel_identities: nombre con el que el número de MAYA tiene guardado al contacto (agenda del celular).
-- - messages: autor 'business_app' = lo que el administrador contesta desde el celular (ecos) o el historial.
-- Escribe solo la función (service role). Lectura de channels: crm.leads.read (ya existe).
-- Reversible: ver bloque «Reversa» al final.

alter table public.channels
  add column if not exists waba_id text,
  add column if not exists display_phone text,
  add column if not exists verified_name text,
  add column if not exists coexistence boolean not null default false,
  add column if not exists connection_status text not null default 'connected',
  add column if not exists connected_at timestamptz,
  add column if not exists disconnected_at timestamptz,
  add column if not exists disconnect_reason text,
  add column if not exists contacts_sync_status text not null default 'not_requested',
  add column if not exists contacts_sync_request_id text,
  add column if not exists contacts_synced_count integer not null default 0,
  add column if not exists history_sync_status text not null default 'not_requested',
  add column if not exists history_sync_request_id text,
  add column if not exists history_progress integer,
  add column if not exists history_imported_count integer not null default 0,
  add column if not exists last_error text,
  add column if not exists updated_at timestamptz not null default now();

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'channels_connection_status_check') then
    alter table public.channels add constraint channels_connection_status_check
      check (connection_status in ('connected','disconnected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'channels_contacts_sync_status_check') then
    alter table public.channels add constraint channels_contacts_sync_status_check
      check (contacts_sync_status in ('not_requested','requested','receiving','done','failed'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'channels_history_sync_status_check') then
    alter table public.channels add constraint channels_history_sync_status_check
      check (history_sync_status in ('not_requested','requested','receiving','done','declined','failed'));
  end if;
end $$;

create index if not exists channels_waba_idx on public.channels(waba_id);
comment on column public.channels.coexistence is 'true = número conectado por coexistencia (sigue en la app de WhatsApp Business).';
comment on column public.channels.connection_status is 'connected · disconnected (Meta avisó PARTNER_REMOVED / ACCOUNT_OFFBOARDED).';

drop trigger if exists channels_touch on public.channels;
create trigger channels_touch before update on public.channels
  for each row execute function private.touch_updated_at();

alter table public.channel_identities add column if not exists address_book_name text;
comment on column public.channel_identities.address_book_name is 'Nombre guardado en la agenda del celular de MAYA (sincronización de coexistencia).';

-- Autor nuevo: mensajes enviados desde la app de WhatsApp Business (celular o dispositivo vinculado)
alter table public.messages drop constraint if exists messages_author_check;
alter table public.messages add constraint messages_author_check
  check (author in ('customer','bot','user','agent_ai','business_app'));

-- Tiempo real (§11): la pantalla Conexión ve el avance de la sincronización sin recargar.
create or replace function private.whatsapp_channels_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.broadcast_changes('whatsapp:channels:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then
    null;
  end;
  return null;
end;
$$;

create or replace trigger channels_realtime after insert or update or delete on public.channels
  for each row execute function private.whatsapp_channels_broadcast();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_whatsapp_channels_read') then
    create policy maya_realtime_whatsapp_channels_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast'
      and (select realtime.topic()) = 'whatsapp:channels:all'
      and (select private.has_permission('crm.leads.read'))
    );
  end if;
end $$;

-- Reversa (manual, si hiciera falta):
-- drop policy if exists maya_realtime_whatsapp_channels_read on realtime.messages;
-- drop trigger if exists channels_realtime on public.channels; drop function if exists private.whatsapp_channels_broadcast();
-- drop trigger if exists channels_touch on public.channels;
-- alter table public.messages drop constraint messages_author_check;
-- alter table public.messages add constraint messages_author_check check (author in ('customer','bot','user','agent_ai'));
-- alter table public.channel_identities drop column if exists address_book_name;
-- alter table public.channels drop column if exists waba_id, drop column if exists display_phone, ... (columnas de arriba)
