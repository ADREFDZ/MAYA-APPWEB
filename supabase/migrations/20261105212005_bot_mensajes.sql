-- MAYA Systems · Mensajes y horario del bot de WhatsApp, editables desde la app
-- (Administración → Mensajes del bot). El bot usa estos textos; si falta uno, usa el de código.

create table if not exists public.bot_messages (
  key text primary key,
  label text not null,
  description text not null default '',
  body text not null check (char_length(body) between 1 and 1024),
  buttons jsonb,                      -- [{ "id": "...", "title": "..." }] (máx. 3, título ≤ 20)
  list_button text check (list_button is null or char_length(list_button) <= 20),
  placeholders text[] not null default '{}',
  is_optional boolean not null default false,
  is_active boolean not null default true,
  sort integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists bot_messages_updated_by_idx on public.bot_messages(updated_by);
comment on table public.bot_messages is 'Textos del bot de WhatsApp. {nombre} y {region} se reemplazan al enviar.';

create table if not exists public.bot_settings (
  id smallint primary key default 1 check (id = 1),
  timezone text not null default 'America/Mexico_City',
  hours_enabled boolean not null default false,
  -- Horario por día ISO (1 = lunes … 7 = domingo): { "1": ["09:00","18:00"], … }; día ausente = cerrado
  hours jsonb not null default '{}'::jsonb,
  pause_days integer not null default 7 check (pause_days between 1 and 60),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists bot_settings_updated_by_idx on public.bot_settings(updated_by);
comment on table public.bot_settings is 'Configuración del bot: horario de atención y días de silencio tras canalizar.';

create or replace function private.stamp_updated()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;

drop trigger if exists bot_messages_stamp on public.bot_messages;
create trigger bot_messages_stamp before insert or update on public.bot_messages
  for each row execute function private.stamp_updated();
drop trigger if exists bot_messages_audit on public.bot_messages;
create trigger bot_messages_audit after insert or update or delete on public.bot_messages
  for each row execute function private.audit_row();
drop trigger if exists bot_settings_stamp on public.bot_settings;
create trigger bot_settings_stamp before insert or update on public.bot_settings
  for each row execute function private.stamp_updated();
drop trigger if exists bot_settings_audit on public.bot_settings;
create trigger bot_settings_audit after insert or update or delete on public.bot_settings
  for each row execute function private.audit_row();

alter table public.bot_messages enable row level security;
alter table public.bot_settings enable row level security;
do $$
declare t text;
begin
  foreach t in array array['bot_messages','bot_settings'] loop
    execute format('drop policy if exists %I on public.%I', t||'_select', t);
    execute format('drop policy if exists %I on public.%I', t||'_insert', t);
    execute format('drop policy if exists %I on public.%I', t||'_update', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t||'_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.has_permission(''crm.config.manage'')))', t||'_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.has_permission(''crm.config.manage''))) with check ((select private.has_permission(''crm.config.manage'')))', t||'_update', t);
  end loop;
end $$;

insert into public.bot_settings (id) values (1) on conflict (id) do nothing;

insert into public.bot_messages (key, label, description, body, buttons, list_button, placeholders, is_optional, is_active, sort) values
 ('bienvenida', 'Bienvenida', 'Primer mensaje de cada conversación, con el menú de opciones.',
  E'Bienvenido a MAYA Stone Imports.\nPara dirigir su mensaje a la persona indicada, elija una opción.',
  '[{"id":"intent_cotizar","title":"Cotizar proyecto"},{"id":"intent_proveedor","title":"Soy proveedor"},{"id":"intent_otro","title":"Otro tema"}]'::jsonb,
  null, '{}', false, true, 10),
 ('menu_repetir', 'Repetir menú', 'Cuando la respuesta no corresponde a ninguna opción.',
  'Para dirigir su mensaje a la persona indicada, elija una de estas opciones.', null, null, '{}', false, true, 20),
 ('pedir_ubicacion', 'Pedir ubicación', 'Después de elegir «Cotizar proyecto».',
  '¿En qué estado o ciudad se ubica su proyecto?', null, null, '{}', false, true, 30),
 ('pedir_region', 'Elegir región', 'Cuando no se reconoce la ubicación; muestra la lista de regiones.',
  'No identificamos la ubicación. Elija la región de su proyecto.', null, 'Ver regiones', '{}', false, true, 40),
 ('canalizado_region', 'Canalizado a ventas', 'Antes de enviar la tarjeta del vendedor de la región.',
  'Gracias. Le compartimos el contacto de {nombre}, responsable de la región {region}, quien dará seguimiento a su proyecto.',
  null, null, '{nombre,region}', false, true, 50),
 ('canalizado_compras', 'Canalizado a Compras', 'Antes de enviar la tarjeta de Compras a un proveedor.',
  'Gracias por su interés en colaborar con MAYA. Le compartimos el contacto del área de Compras, que evaluará su propuesta.',
  null, null, '{nombre}', false, true, 60),
 ('atencion_en_chat', 'Atención en este chat', '«Otro tema», petición de hablar con una persona o región no identificada: se atiende en el mismo chat.',
  'Gracias. Un asesor de MAYA le escribirá en este mismo chat a la brevedad.', null, null, '{}', false, true, 70),
 ('fuera_de_horario', 'Fuera de horario', 'Se agrega al final si el mensaje llega fuera del horario de atención.',
  'Recibimos su mensaje fuera de nuestro horario de atención. Quedó registrado y le daremos seguimiento en cuanto abramos.',
  null, null, '{}', true, false, 80),
 ('despedida', 'Despedida', 'Último mensaje, después de compartir el contacto.',
  'MAYA Stone Imports · Curaduría de piedra natural.', null, null, '{}', true, false, 90)
on conflict (key) do nothing;
