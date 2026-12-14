-- MAYA Systems · Asistente IA: espera antes de contestar (agrupación de ráfagas).
-- Cada mensaje del cliente espera estos segundos; si llega otro, se espera de nuevo desde el último
-- y se contesta una sola vez con todo junto. Se ajusta en Administración → WhatsApp → Asistente IA.
alter table public.bot_ai_settings
  add column if not exists burst_wait_seconds integer not null default 10;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bot_ai_settings_burst_wait_check') then
    alter table public.bot_ai_settings add constraint bot_ai_settings_burst_wait_check check (burst_wait_seconds between 3 and 30);
  end if;
end $$;

update public.bot_ai_settings set burst_wait_seconds = 10 where id = 1;
comment on column public.bot_ai_settings.burst_wait_seconds is 'Segundos que espera el asistente desde el último mensaje del cliente antes de contestar (3 a 30).';
-- Reversa: alter table public.bot_ai_settings drop column if exists burst_wait_seconds;
