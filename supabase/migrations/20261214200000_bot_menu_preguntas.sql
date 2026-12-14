-- Bot de menú: hasta 3 preguntas abiertas por opción antes de registrar la solicitud (14 dic 2026).
-- Las respuestas se guardan en whatsapp_requests.details.data con las mismas claves que usa el asistente
-- (empresa, ofrece, origen, necesidad…), así llegan a Solicitudes, a Compras y al lead.

alter table public.bot_menu_options
  add column if not exists questions jsonb not null default '[]'::jsonb;
alter table public.bot_menu_options drop constraint if exists bot_menu_options_questions_check;
alter table public.bot_menu_options add constraint bot_menu_options_questions_check
  check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 3);

-- Lo que el bot lleva contestado mientras hace las preguntas (se borra al registrar la solicitud).
alter table public.conversations add column if not exists bot_flow jsonb;
alter table public.conversations drop constraint if exists conversations_bot_step_check;
alter table public.conversations add constraint conversations_bot_step_check
  check (bot_step in ('start', 'awaiting_intent', 'awaiting_location', 'awaiting_region', 'awaiting_answer', 'done'));

-- Preguntas iniciales (se editan en WhatsApp → Menú del bot). Solo a opciones que aún no tienen.
update public.bot_menu_options
   set questions = '[
     {"key":"empresa","text":"Para canalizarlo con Compras, ¿cuál es el nombre de su empresa?"},
     {"key":"ofrece","text":"¿Qué material o servicio ofrece?"},
     {"key":"origen","text":"¿Desde qué país o ciudad trabajan?"}
   ]'::jsonb
 where action = 'registro' and questions = '[]'::jsonb;

update public.bot_menu_options
   set questions = '[
     {"key":"necesidad","text":"¿Qué material o proyecto tiene en mente? Por ejemplo: cubierta de cocina en cuarzita."}
   ]'::jsonb
 where action = 'ubicacion' and questions = '[]'::jsonb;

-- Comprobación (debe dar 3 renglones con «ok»):
select 'questions' as que, case when exists (select 1 from information_schema.columns where table_name = 'bot_menu_options' and column_name = 'questions') then 'ok' end as estado
union all select 'bot_flow', case when exists (select 1 from information_schema.columns where table_name = 'conversations' and column_name = 'bot_flow') then 'ok' end
union all select 'awaiting_answer', case when pg_get_constraintdef(oid) like '%awaiting_answer%' then 'ok' end from pg_constraint where conname = 'conversations_bot_step_check';

-- Reversa:
-- update public.conversations set bot_step = 'start', bot_flow = null where bot_step = 'awaiting_answer';
-- alter table public.conversations drop constraint conversations_bot_step_check;
-- alter table public.conversations add constraint conversations_bot_step_check check (bot_step in ('start','awaiting_intent','awaiting_location','awaiting_region','done'));
-- alter table public.conversations drop column if exists bot_flow;
-- alter table public.bot_menu_options drop constraint if exists bot_menu_options_questions_check;
-- alter table public.bot_menu_options drop column if exists questions;
