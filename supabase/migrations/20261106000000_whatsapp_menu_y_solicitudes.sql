-- MAYA Systems · WhatsApp: menú de perfiles y solicitudes para asignar (6 nov 2026, ADR-017)
--
-- Flujo: bienvenida → perfil profesional → ciudad → mensaje de cierre (ventas le contactará en 48 h).
-- El bot NO comparte números: registra una solicitud con el vendedor sugerido por región.
-- El administrador la revisa en Administración → WhatsApp → Solicitudes y la asigna.
--
-- Acciones de cada opción del menú:
--   ubicacion → pregunta la ciudad y registra al prospecto (vendedor sugerido por región)
--   registro  → registra la solicitud para un área o responsable fijo (p. ej. Compras)
--   mensaje   → solo responde con información (el menú sigue disponible)
--   chat      → registra la solicitud y avisa que le responderán en este chat
-- Todo en una transacción; se puede correr más de una vez.

begin;

-- 1) Permiso: la bandeja de WhatsApp solo la ve quien la administra (no los vendedores)
insert into public.permissions (code, description) values
  ('crm.whatsapp.manage', 'Ver y asignar conversaciones y solicitudes de WhatsApp')
on conflict (code) do nothing;
insert into public.role_permissions (role_id, permission_code)
select r.id, 'crm.whatsapp.manage' from public.roles r
where r.code in ('direccion','marketing')
  and not exists (select 1 from public.role_permissions x where x.role_id = r.id and x.permission_code = 'crm.whatsapp.manage');

do $$
declare t text;
begin
  foreach t in array array['channels','channel_identities','conversations','messages','assignment_log','whatsapp_sessions'] loop
    execute format('drop policy if exists %I on public.%I', t||'_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.has_permission(''crm.whatsapp.manage'')))', t||'_select', t);
  end loop;
end $$;

-- 2) Responsables adicionales (además de vendedores por región y Compras)
alter table public.routing_contacts drop constraint if exists routing_contacts_kind_check;
alter table public.routing_contacts add constraint routing_contacts_kind_check
  check (kind in ('region','compras','general','persona'));
drop index if exists public.routing_contacts_kind_uq;
create unique index if not exists routing_contacts_kind_uq
  on public.routing_contacts(kind) where kind in ('compras','general');

-- 3) Opciones del menú
create table if not exists public.bot_menu_options (
  id uuid primary key default gen_random_uuid(),
  position integer not null default 0,
  title text not null check (char_length(title) between 1 and 20),
  description text check (description is null or char_length(description) <= 72),
  action text not null check (action in ('ubicacion','registro','mensaje','chat')),
  reply text not null check (char_length(reply) between 1 and 1024),
  routing_contact_id uuid references public.routing_contacts(id) on delete set null,
  keywords text[] not null default '{}',
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint bot_menu_options_contact_ck check (action <> 'registro' or routing_contact_id is not null)
);
create index if not exists bot_menu_options_position_idx on public.bot_menu_options(position);
create index if not exists bot_menu_options_contact_idx on public.bot_menu_options(routing_contact_id);
create index if not exists bot_menu_options_updated_by_idx on public.bot_menu_options(updated_by);
comment on table public.bot_menu_options is 'Opciones del menú de bienvenida del bot (hasta 3 = botones; 4 a 10 = lista).';

drop trigger if exists bot_menu_options_stamp on public.bot_menu_options;
create trigger bot_menu_options_stamp before insert or update on public.bot_menu_options
  for each row execute function private.stamp_updated();
drop trigger if exists bot_menu_options_audit on public.bot_menu_options;
create trigger bot_menu_options_audit after insert or update or delete on public.bot_menu_options
  for each row execute function private.audit_row();

alter table public.bot_menu_options enable row level security;
drop policy if exists bot_menu_options_select on public.bot_menu_options;
drop policy if exists bot_menu_options_insert on public.bot_menu_options;
drop policy if exists bot_menu_options_update on public.bot_menu_options;
drop policy if exists bot_menu_options_delete on public.bot_menu_options;
create policy bot_menu_options_select on public.bot_menu_options for select to authenticated using (true);
create policy bot_menu_options_insert on public.bot_menu_options for insert to authenticated
  with check ((select private.has_permission('crm.config.manage')));
create policy bot_menu_options_update on public.bot_menu_options for update to authenticated
  using ((select private.has_permission('crm.config.manage'))) with check ((select private.has_permission('crm.config.manage')));
create policy bot_menu_options_delete on public.bot_menu_options for delete to authenticated
  using ((select private.has_permission('crm.config.manage')));

alter table public.conversations
  add column if not exists menu_option_id uuid references public.bot_menu_options(id) on delete set null;
create index if not exists conversations_menu_option_idx on public.conversations(menu_option_id);

-- 4) Solicitudes registradas por el bot, para que el administrador las asigne
create table if not exists public.whatsapp_requests (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  kind text not null check (kind in ('prospecto','area','chat')),
  phone_e164 text not null,
  display_name text,
  menu_option_id uuid references public.bot_menu_options(id) on delete set null,
  profile text,                                     -- perfil elegido (copia del título de la opción)
  location_text text,
  region_id uuid references public.sales_regions(id) on delete set null,
  suggested_contact_id uuid references public.routing_contacts(id) on delete set null,
  status text not null default 'nuevo' check (status in ('nuevo','asignado','descartado')),
  assigned_contact_id uuid references public.routing_contacts(id) on delete set null,
  assigned_by uuid references public.profiles(id) on delete set null,
  assigned_at timestamptz,
  lead_id uuid,                                     -- se liga al lead cuando exista la tabla de Leads (Fase 1 CRM)
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists whatsapp_requests_status_idx on public.whatsapp_requests(status, created_at desc);
create index if not exists whatsapp_requests_conversation_idx on public.whatsapp_requests(conversation_id);
create index if not exists whatsapp_requests_option_idx on public.whatsapp_requests(menu_option_id);
create index if not exists whatsapp_requests_region_idx on public.whatsapp_requests(region_id);
create index if not exists whatsapp_requests_suggested_idx on public.whatsapp_requests(suggested_contact_id);
create index if not exists whatsapp_requests_assigned_contact_idx on public.whatsapp_requests(assigned_contact_id);
create index if not exists whatsapp_requests_assigned_by_idx on public.whatsapp_requests(assigned_by);
create index if not exists whatsapp_requests_updated_by_idx on public.whatsapp_requests(updated_by);
comment on table public.whatsapp_requests is 'Prospectos y solicitudes que registra el bot; el administrador las asigna (después se convierten en lead).';

drop trigger if exists whatsapp_requests_stamp on public.whatsapp_requests;
create trigger whatsapp_requests_stamp before insert or update on public.whatsapp_requests
  for each row execute function private.stamp_updated();
drop trigger if exists whatsapp_requests_audit on public.whatsapp_requests;
create trigger whatsapp_requests_audit after insert or update or delete on public.whatsapp_requests
  for each row execute function private.audit_row();

alter table public.whatsapp_requests enable row level security;
revoke all on public.whatsapp_requests from anon;
drop policy if exists whatsapp_requests_select on public.whatsapp_requests;
drop policy if exists whatsapp_requests_update on public.whatsapp_requests;
create policy whatsapp_requests_select on public.whatsapp_requests for select to authenticated
  using ((select private.has_permission('crm.whatsapp.manage')));
create policy whatsapp_requests_update on public.whatsapp_requests for update to authenticated
  using ((select private.has_permission('crm.whatsapp.manage'))) with check ((select private.has_permission('crm.whatsapp.manage')));

-- 5) Mensajes nuevos del bot
insert into public.bot_messages (key, label, description, body, placeholders, is_optional, is_active, sort) values
 ('registro_prospecto', 'Cierre para prospectos', 'Después de la ciudad: confirma que ventas le contactará.',
  'Gracias. Nuestro equipo de ventas ya tiene sus datos y se pondrá en contacto con usted en un lapso máximo de 48 horas para brindarle una solución a su proyecto.',
  '{}', false, true, 55)
on conflict (key) do nothing;

update public.bot_messages
   set body = E'Bienvenido a MAYA Stone Imports.\nPara dirigir su mensaje a la persona indicada, ¿con qué perfil se identifica?',
       list_button = 'Elegir perfil',
       buttons = null
 where key = 'bienvenida';

-- 6) Opciones iniciales: perfil profesional (tipos de cliente de la propuesta de CRM) y proveedores
insert into public.bot_menu_options (position, title, description, action, reply, routing_contact_id, keywords)
select v.position, v.title, v.description, v.action, v.reply,
       case when v.action = 'registro' then (select id from public.routing_contacts where kind = 'compras' limit 1) end,
       v.keywords
from (values
  (1, 'Arquitecto', 'Despacho o proyecto de arquitectura', 'ubicacion',
      'Gracias. ¿En qué estado o ciudad se ubica su proyecto?', array['arquitecto','arquitecta','arquitectura','despacho']),
  (2, 'Interiorista', 'Diseño de interiores', 'ubicacion',
      'Gracias. ¿En qué estado o ciudad se ubica su proyecto?', array['interiorista','interiorismo','disenador','disenadora','interiores']),
  (3, 'Desarrollador', 'Desarrollos residenciales, hoteleros o comerciales', 'ubicacion',
      'Gracias. ¿En qué estado o ciudad se ubica su desarrollo?', array['desarrollador','desarrolladora','desarrollo','inmobiliaria','constructora']),
  (4, 'Marmolero', 'Taller de corte, fabricación o instalación', 'ubicacion',
      'Gracias. ¿En qué estado o ciudad se ubica su taller?', array['marmolero','marmoleria','taller','instalador']),
  (5, 'Comercializadora', 'Distribución o venta de materiales', 'ubicacion',
      'Gracias. ¿En qué estado o ciudad se ubica su empresa?', array['comercializadora','distribuidora','tienda']),
  (6, 'Cliente final', 'Proyecto para mi casa o negocio', 'ubicacion',
      'Gracias. ¿En qué estado o ciudad se ubica su proyecto?', array['casa','residencia','particular','cliente']),
  (7, 'Proveedor/servicios', 'Ofrecer productos o servicios a MAYA', 'registro',
      'Gracias por su interés en colaborar con MAYA. El área de Compras ya tiene sus datos, revisará su propuesta y se pondrá en contacto con usted.',
      array['proveedor','proveedores','fabricante','fabricamos','ofrecer','ofrecemos','importamos','exportamos','servicios'])
) as v(position, title, description, action, reply, keywords)
where not exists (select 1 from public.bot_menu_options);

commit;
