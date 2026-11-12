-- =====================================================================
-- MAYA Systems · maya-erp
-- Migraciones: crm_seguridad_permisos_roles + whatsapp_bot
-- Aplicada el 5 nov 2026 desde el SQL Editor (idempotente).
-- =====================================================================

-- ---------------------------------------------------------------------
-- PARTE 1 · SEGURIDAD, PERMISOS Y ROLES
-- ---------------------------------------------------------------------

-- 1) Roles duplicados en inglés → se fusionan en los roles originales
do $$
declare
  pairs text[][] := array[
    array['sales_manager','gerencia_ventas'],
    array['finance','finanzas'],
    array['sales','vendedor'],
    array['warehouse','almacen'],
    array['admin','admin_sistema']
  ];
  i int; v_from uuid; v_to uuid;
begin
  for i in 1..array_length(pairs,1) loop
    select id into v_from from public.roles where code = pairs[i][1];
    select id into v_to   from public.roles where code = pairs[i][2];
    if v_from is null or v_to is null then continue; end if;
    insert into public.role_permissions (role_id, permission_code)
      select v_to, rp.permission_code from public.role_permissions rp
       where rp.role_id = v_from
         and not exists (select 1 from public.role_permissions x
                          where x.role_id = v_to and x.permission_code = rp.permission_code);
    insert into public.user_roles (user_id, role_id, granted_at, granted_by)
      select ur.user_id, v_to, ur.granted_at, ur.granted_by from public.user_roles ur
       where ur.role_id = v_from
         and not exists (select 1 from public.user_roles x
                          where x.user_id = ur.user_id and x.role_id = v_to);
    delete from public.roles where id = v_from;
  end loop;
end $$;

-- 2) Permisos del CRM
insert into public.permissions (code, description) values
  ('crm.deals.read',       'Ver todas las oportunidades'),
  ('crm.deals.read_own',   'Ver oportunidades asignadas a uno mismo'),
  ('crm.deals.create',     'Crear oportunidades'),
  ('crm.deals.update_all', 'Editar y reasignar cualquier oportunidad'),
  ('crm.deals.update_own', 'Editar oportunidades asignadas a uno mismo'),
  ('crm.deals.delete',     'Eliminar oportunidades'),
  ('crm.leads.read',       'Ver conversaciones y leads entrantes (WhatsApp)'),
  ('crm.config.manage',    'Configurar embudos, etapas, columnas, regiones y ruteo')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, v.perm
from (values
  ('direccion','crm.deals.read'),('direccion','crm.deals.create'),('direccion','crm.deals.update_all'),
  ('direccion','crm.deals.delete'),('direccion','crm.leads.read'),('direccion','crm.config.manage'),
  ('gerencia_ventas','crm.deals.read'),('gerencia_ventas','crm.deals.create'),('gerencia_ventas','crm.deals.update_all'),
  ('gerencia_ventas','crm.deals.delete'),('gerencia_ventas','crm.leads.read'),('gerencia_ventas','crm.config.manage'),
  ('vendedor','crm.deals.read_own'),('vendedor','crm.deals.create'),('vendedor','crm.deals.update_own'),
  ('marketing','crm.deals.read'),('marketing','crm.deals.create'),('marketing','crm.leads.read'),
  ('admin_sistema','crm.config.manage')
) as v(role_code, perm)
join public.roles r on r.code = v.role_code
where not exists (select 1 from public.role_permissions x where x.role_id = r.id and x.permission_code = v.perm);

-- 3) Cuentas: quitar la regla extra que ampliaba el acceso por nombre de rol
drop policy if exists "Vendedores solo ven sus cuentas asignadas" on public.accounts;

-- 4) whatsapp_sessions: cerrada; solo el bot (service role) escribe
drop policy if exists "Permitir servicio en whatsapp_sessions" on public.whatsapp_sessions;
revoke all on public.whatsapp_sessions from anon;
revoke insert, update, delete, truncate on public.whatsapp_sessions from authenticated;
drop policy if exists whatsapp_sessions_select on public.whatsapp_sessions;
create policy whatsapp_sessions_select on public.whatsapp_sessions
  for select to authenticated using ((select private.has_permission('crm.leads.read')));

-- 5) Oportunidades
drop policy if exists "Permitir todo a autenticados en oportunidades" on public.opportunities;
drop policy if exists opportunities_select on public.opportunities;
drop policy if exists opportunities_insert on public.opportunities;
drop policy if exists opportunities_update on public.opportunities;
drop policy if exists opportunities_delete on public.opportunities;
create policy opportunities_select on public.opportunities for select to authenticated using (
  (select private.has_permission('crm.deals.read'))
  or (assigned_to = (select auth.uid()) and (select private.has_permission('crm.deals.read_own'))));
create policy opportunities_insert on public.opportunities for insert to authenticated with check (
  (select private.has_permission('crm.deals.update_all'))
  or ((select private.has_permission('crm.deals.create'))
      and (assigned_to is null or assigned_to = (select auth.uid())
           or (select private.has_permission('crm.deals.read')))));
create policy opportunities_update on public.opportunities for update to authenticated
  using ((select private.has_permission('crm.deals.update_all'))
         or (assigned_to = (select auth.uid()) and (select private.has_permission('crm.deals.update_own'))))
  with check ((select private.has_permission('crm.deals.update_all'))
         or (assigned_to = (select auth.uid()) and (select private.has_permission('crm.deals.update_own'))));
create policy opportunities_delete on public.opportunities for delete to authenticated
  using ((select private.has_permission('crm.deals.delete')));

-- 6) Actividades: visibles si se ve la oportunidad; cada quien edita las suyas
drop policy if exists "Permitir todo a autenticados en actividades" on public.deal_activities;
drop policy if exists deal_activities_select on public.deal_activities;
drop policy if exists deal_activities_insert on public.deal_activities;
drop policy if exists deal_activities_update on public.deal_activities;
drop policy if exists deal_activities_delete on public.deal_activities;
create policy deal_activities_select on public.deal_activities for select to authenticated using (
  exists (select 1 from public.opportunities o where o.id = deal_activities.opportunity_id));
create policy deal_activities_insert on public.deal_activities for insert to authenticated with check (
  user_id = (select auth.uid())
  and exists (select 1 from public.opportunities o where o.id = deal_activities.opportunity_id));
create policy deal_activities_update on public.deal_activities for update to authenticated
  using (user_id = (select auth.uid()) or (select private.has_permission('crm.deals.update_all')))
  with check (user_id = (select auth.uid()) or (select private.has_permission('crm.deals.update_all')));
create policy deal_activities_delete on public.deal_activities for delete to authenticated
  using (user_id = (select auth.uid()) or (select private.has_permission('crm.deals.delete')));

-- 7) Catálogos de configuración: lectura para todos, escritura con crm.config.manage
drop policy if exists "Permitir lectura general a autenticados en pipelines" on public.pipelines;
drop policy if exists "Permitir lectura general a autenticados en etapas" on public.pipeline_stages;
drop policy if exists "Permitir escritura a autenticados en stage_columns" on public.stage_columns;
drop policy if exists "Permitir lectura general a autenticados en stage_columns" on public.stage_columns;
drop policy if exists "Lectura general de regiones" on public.sales_regions;
drop policy if exists "Solo admin gestiona regiones" on public.sales_regions;
drop policy if exists "Lectura general de estados" on public.region_states;

-- ---------------------------------------------------------------------
-- PARTE 2 · BOT DE WHATSAPP
-- ---------------------------------------------------------------------

-- 8) Contactos de ruteo (vendedores por región, Compras, atención general).
--    Por ahora sin usuario; profile_id se liga cuando existan usuarios.
create table if not exists public.routing_contacts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('region','compras','general')),
  region_id uuid unique references public.sales_regions(id) on delete cascade,
  label text not null,
  contact_name text not null,
  whatsapp_e164 text check (whatsapp_e164 is null or whatsapp_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  profile_id uuid references public.profiles(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint routing_contacts_region_ck check ((kind = 'region') = (region_id is not null))
);
create unique index if not exists routing_contacts_kind_uq
  on public.routing_contacts(kind) where kind <> 'region';
create index if not exists routing_contacts_profile_idx on public.routing_contacts(profile_id);
comment on table public.routing_contacts is
  'A quién canaliza el bot de WhatsApp: un vendedor por región, Compras (proveedores) y atención general.';

drop trigger if exists routing_contacts_audit_fields on public.routing_contacts;
create trigger routing_contacts_audit_fields before insert or update on public.routing_contacts
  for each row execute function private.set_audit_fields();
drop trigger if exists routing_contacts_audit on public.routing_contacts;
create trigger routing_contacts_audit after insert or update or delete on public.routing_contacts
  for each row execute function private.audit_row();

insert into public.routing_contacts (kind, region_id, label, contact_name)
select 'region', r.id, 'Ventas ' || r.name, v.contact_name
from (values ('Centro','Evelyn'),('Norte','Denisse'),('Occidente','Paulina'),
             ('Bajío','Raquel'),('Sureste','Rodrigo')) as v(region_name, contact_name)
join public.sales_regions r on r.name = v.region_name
on conflict (region_id) do nothing;

insert into public.routing_contacts (kind, label, contact_name)
select 'compras', 'Compras · Proveedores', 'Compras'
where not exists (select 1 from public.routing_contacts where kind = 'compras');
insert into public.routing_contacts (kind, label, contact_name)
select 'general', 'Atención general', 'MAYA Stone Imports'
where not exists (select 1 from public.routing_contacts where kind = 'general');

-- 9) Estados y alias: distinguir estado vs. ciudad/abreviatura, evitar duplicados
alter table public.region_states
  add column if not exists kind text not null default 'estado';
do $$ begin
  alter table public.region_states
    add constraint region_states_kind_ck check (kind in ('estado','alias'));
exception when duplicate_object then null; end $$;
update public.region_states set kind = 'alias'
 where normalized_name in ('cdmx','edomex','monterrey','guadalajara','leon','cancun','merida');
create unique index if not exists region_states_normalized_uq on public.region_states(normalized_name);
create index if not exists region_states_region_idx on public.region_states(region_id);
comment on table public.region_states is
  'Estados y alias (ciudades, abreviaturas) → región. normalized_name: minúsculas, sin acentos ni signos. El bot toma la coincidencia más larga.';

insert into public.region_states (region_id, state_name, normalized_name, kind)
select r.id, v.label, v.norm, 'alias'
from (values
  ('Centro','DF','df'),('Centro','Edo. Méx.','edo mex'),('Centro','Edo. de México','edo de mexico'),
  ('Centro','Estado de Méx.','estado de mex'),('Centro','Toluca','toluca'),('Centro','Metepec','metepec'),
  ('Centro','Cuernavaca','cuernavaca'),('Centro','Acapulco','acapulco'),('Centro','Pachuca','pachuca'),
  ('Norte','NL','nl'),('Norte','N.L.','n l'),('Norte','San Pedro Garza García','san pedro garza garcia'),
  ('Norte','BC','bc'),('Norte','BCS','bcs'),('Norte','Tijuana','tijuana'),('Norte','Mexicali','mexicali'),
  ('Norte','Ensenada','ensenada'),('Norte','Los Cabos','los cabos'),('Norte','Cabo San Lucas','cabo san lucas'),
  ('Norte','San José del Cabo','san jose del cabo'),('Norte','La Paz','la paz'),('Norte','Hermosillo','hermosillo'),
  ('Norte','Culiacán','culiacan'),('Norte','Mazatlán','mazatlan'),('Norte','Saltillo','saltillo'),
  ('Norte','Torreón','torreon'),('Norte','Ciudad Juárez','ciudad juarez'),('Norte','Reynosa','reynosa'),
  ('Norte','Tampico','tampico'),('Norte','Nuevo Laredo','nuevo laredo'),
  ('Occidente','GDL','gdl'),('Occidente','Zapopan','zapopan'),('Occidente','Puerto Vallarta','puerto vallarta'),
  ('Occidente','Vallarta','vallarta'),('Occidente','Nuevo Vallarta','nuevo vallarta'),('Occidente','Punta Mita','punta mita'),
  ('Occidente','Morelia','morelia'),('Occidente','Tepic','tepic'),('Occidente','Manzanillo','manzanillo'),
  ('Bajío','Gto','gto'),('Bajío','Qro','qro'),('Bajío','SLP','slp'),('Bajío','Ags','ags'),
  ('Bajío','San Miguel de Allende','san miguel de allende'),('Bajío','Irapuato','irapuato'),
  ('Bajío','Celaya','celaya'),('Bajío','Silao','silao'),('Bajío','Juriquilla','juriquilla'),
  ('Sureste','QRoo','qroo'),('Sureste','Q. Roo','q roo'),('Sureste','Tulum','tulum'),
  ('Sureste','Playa del Carmen','playa del carmen'),('Sureste','Cozumel','cozumel'),('Sureste','Bacalar','bacalar'),
  ('Sureste','Puerto Morelos','puerto morelos'),('Sureste','Holbox','holbox'),('Sureste','Valladolid','valladolid'),
  ('Sureste','Villahermosa','villahermosa'),('Sureste','Xalapa','xalapa'),('Sureste','Boca del Río','boca del rio'),
  ('Sureste','Huatulco','huatulco'),('Sureste','Puerto Escondido','puerto escondido'),
  ('Sureste','Tuxtla Gutiérrez','tuxtla gutierrez'),('Sureste','Tuxtla','tuxtla'),
  ('Sureste','San Cristóbal de las Casas','san cristobal de las casas')
) as v(region_name, label, norm)
join public.sales_regions r on r.name = v.region_name
on conflict (normalized_name) do nothing;

-- 10) Sesión del bot: más contexto
alter table public.whatsapp_sessions
  add column if not exists profile_name text,
  add column if not exists intent text,
  add column if not exists region_id uuid references public.sales_regions(id) on delete set null,
  add column if not exists routing_contact_id uuid references public.routing_contacts(id) on delete set null,
  add column if not exists contact_id uuid references public.contacts(id) on delete set null,
  add column if not exists opportunity_id uuid references public.opportunities(id) on delete set null,
  add column if not exists bot_paused_until timestamptz,
  add column if not exists last_inbound_at timestamptz,
  add column if not exists created_at timestamptz not null default now();
do $$ begin
  alter table public.whatsapp_sessions add constraint whatsapp_sessions_intent_ck
    check (intent is null or intent in ('cotizar','proveedor','otro'));
  alter table public.whatsapp_sessions add constraint whatsapp_sessions_step_ck
    check (step in ('greeting','awaiting_intent','awaiting_state','routed','handoff'));
exception when duplicate_object then null; end $$;
create index if not exists whatsapp_sessions_region_idx on public.whatsapp_sessions(region_id);
create index if not exists whatsapp_sessions_routing_idx on public.whatsapp_sessions(routing_contact_id);
create index if not exists whatsapp_sessions_contact_idx on public.whatsapp_sessions(contact_id);
create index if not exists whatsapp_sessions_opportunity_idx on public.whatsapp_sessions(opportunity_id);
comment on table public.whatsapp_sessions is
  'Estado de la conversación del bot por número (wa_id). Solo escribe el bot con service role.';

-- 11) Bitácora de mensajes: evita respuestas duplicadas (Meta reintenta) y guarda historial
create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  wamid text unique,
  phone text not null,
  direction text not null check (direction in ('in','out')),
  msg_type text not null default 'text',
  body text,
  payload jsonb not null default '{}'::jsonb,
  status text,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_messages_phone_idx on public.whatsapp_messages(phone, created_at desc);
alter table public.whatsapp_messages enable row level security;
revoke all on public.whatsapp_messages from anon;
revoke insert, update, delete, truncate on public.whatsapp_messages from authenticated;
drop policy if exists whatsapp_messages_select on public.whatsapp_messages;
create policy whatsapp_messages_select on public.whatsapp_messages
  for select to authenticated using ((select private.has_permission('crm.leads.read')));
comment on table public.whatsapp_messages is
  'Mensajes de WhatsApp entrantes y salientes. wamid = id de Meta (único) para no procesar dos veces.';

-- 12) Oportunidades: origen, región, fecha de modificación y auditoría
alter table public.opportunities
  add column if not exists source text not null default 'manual',
  add column if not exists region_id uuid references public.sales_regions(id) on delete set null;
do $$ begin
  alter table public.opportunities add constraint opportunities_source_ck
    check (source in ('manual','whatsapp','instagram','web','referido','otro'));
exception when duplicate_object then null; end $$;

create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists opportunities_touch on public.opportunities;
create trigger opportunities_touch before update on public.opportunities
  for each row execute function private.touch_updated_at();
drop trigger if exists opportunities_audit on public.opportunities;
create trigger opportunities_audit after insert or update or delete on public.opportunities
  for each row execute function private.audit_row();
drop trigger if exists pipelines_touch on public.pipelines;
create trigger pipelines_touch before update on public.pipelines
  for each row execute function private.touch_updated_at();

-- 13) Etapa "Descartado / Spam" cuenta como perdida
update public.pipeline_stages set is_lost = true
 where id = '3e4c346e-bcf5-4f17-a164-c26b15bf5b85';

-- ---------------------------------------------------------------------
-- PARTE 3 · POLÍTICAS DE CATÁLOGOS (incluye routing_contacts) E ÍNDICES
-- ---------------------------------------------------------------------
alter table public.routing_contacts enable row level security;

do $$
declare t text;
begin
  foreach t in array array['pipelines','pipeline_stages','stage_columns','sales_regions','region_states','routing_contacts'] loop
    execute format('drop policy if exists %I on public.%I', t||'_select', t);
    execute format('drop policy if exists %I on public.%I', t||'_insert', t);
    execute format('drop policy if exists %I on public.%I', t||'_update', t);
    execute format('drop policy if exists %I on public.%I', t||'_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t||'_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.has_permission(''crm.config.manage'')))', t||'_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.has_permission(''crm.config.manage''))) with check ((select private.has_permission(''crm.config.manage'')))', t||'_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select private.has_permission(''crm.config.manage'')))', t||'_delete', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

revoke all on public.opportunities from anon;
revoke all on public.deal_activities from anon;

-- Índices de llaves foráneas que faltaban
create index if not exists opportunities_account_idx    on public.opportunities(account_id);
create index if not exists opportunities_assigned_idx   on public.opportunities(assigned_to);
create index if not exists opportunities_contact_idx    on public.opportunities(contact_id);
create index if not exists opportunities_region_idx     on public.opportunities(region_id);
create index if not exists deal_activities_opp_idx      on public.deal_activities(opportunity_id);
create index if not exists deal_activities_user_idx     on public.deal_activities(user_id);
create index if not exists sales_regions_seller_idx     on public.sales_regions(seller_id);
create index if not exists accounts_branch_idx          on public.accounts(branch_id);
create index if not exists accounts_credit_currency_idx on public.accounts(credit_currency);
create index if not exists accounts_pref_currency_idx   on public.accounts(preferred_currency);
create index if not exists exchange_rates_base_idx      on public.exchange_rates(base_currency_code);
create index if not exists profiles_branch_idx          on public.profiles(branch_id);
create index if not exists role_permissions_perm_idx    on public.role_permissions(permission_code);

-- Índice duplicado en cuentas (se conserva accounts_owner_idx)
drop index if exists public.idx_accounts_owner_id;

