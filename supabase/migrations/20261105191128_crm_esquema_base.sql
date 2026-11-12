-- Registra en migraciones las tablas del CRM que se crearon directamente en la base
-- (regiones, embudos, oportunidades, sesiones de WhatsApp). En la base remota es un no-op;
-- en una base nueva las crea igual que en producción. Aplicada el 5 nov 2026.

create table if not exists public.sales_regions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  seller_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz default now()
);

create sequence if not exists public.region_states_id_seq;
create table if not exists public.region_states (
  id integer primary key default nextval('public.region_states_id_seq'),
  region_id uuid references public.sales_regions(id) on delete cascade,
  state_name text not null,
  normalized_name text not null
);
alter sequence public.region_states_id_seq owned by public.region_states.id;

create table if not exists public.whatsapp_sessions (
  phone text primary key,
  step text not null default 'greeting',
  client_name text,
  detected_role text,
  updated_at timestamptz default now()
);

create table if not exists public.pipelines (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  is_default boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  pipeline_id uuid references public.pipelines(id) on delete cascade,
  name text not null,
  color text not null default '#6b7280',
  position integer not null default 0,
  is_won boolean default false,
  is_lost boolean default false,
  created_at timestamptz default now()
);
create index if not exists idx_pipeline_stages_pipeline_id on public.pipeline_stages(pipeline_id);

create table if not exists public.stage_columns (
  id uuid primary key default gen_random_uuid(),
  stage_id uuid references public.pipeline_stages(id) on delete cascade,
  title text not null,
  column_type text not null default 'text',
  position integer not null default 0,
  config jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create index if not exists idx_stage_columns_stage_id on public.stage_columns(stage_id);

create table if not exists public.opportunities (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  account_id uuid references public.accounts(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  stage_id uuid references public.pipeline_stages(id) on delete set null,
  pipeline_id uuid references public.pipelines(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  estimated_value numeric default 0,
  currency text not null default 'MXN',
  priority text not null default 'medium',
  next_action text,
  next_action_date date,
  expected_close_date date,
  last_activity_at timestamptz default now(),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  custom_fields jsonb default '{}'::jsonb
);
create index if not exists idx_opportunities_pipeline_id on public.opportunities(pipeline_id);
create index if not exists idx_opportunities_stage_id on public.opportunities(stage_id);

create table if not exists public.deal_activities (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid references public.opportunities(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  activity_type text not null default 'note',
  content text not null,
  created_at timestamptz default now()
);

alter table public.sales_regions enable row level security;
alter table public.region_states enable row level security;
alter table public.whatsapp_sessions enable row level security;
alter table public.pipelines enable row level security;
alter table public.pipeline_stages enable row level security;
alter table public.stage_columns enable row level security;
alter table public.opportunities enable row level security;
alter table public.deal_activities enable row level security;

-- Datos semilla (mismos ids que la base de desarrollo)
insert into public.sales_regions (id, name) values
  ('414ac551-06bd-496f-8a43-ab5a2bd205bb','Centro'),
  ('1793f4f6-b8fc-4ef9-a7b6-49281e401675','Norte'),
  ('f94ebc2f-9b73-408b-a5f4-96efd09de93f','Occidente'),
  ('163fa128-48a4-486f-b3a3-7aea5f549ea8','Bajío'),
  ('439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Sureste')
on conflict (id) do nothing;

insert into public.region_states (id, region_id, state_name, normalized_name) values
 (1,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Ciudad de México','ciudad de mexico'),
 (2,'414ac551-06bd-496f-8a43-ab5a2bd205bb','CDMX','cdmx'),
 (3,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Estado de México','estado de mexico'),
 (4,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Edomex','edomex'),
 (5,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Guerrero','guerrero'),
 (6,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Hidalgo','hidalgo'),
 (7,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Morelos','morelos'),
 (8,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Puebla','puebla'),
 (9,'414ac551-06bd-496f-8a43-ab5a2bd205bb','Tlaxcala','tlaxcala'),
 (10,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Baja California','baja california'),
 (11,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Baja California Sur','baja california sur'),
 (12,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Chihuahua','chihuahua'),
 (13,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Coahuila','coahuila'),
 (14,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Durango','durango'),
 (15,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Nuevo León','nuevo leon'),
 (16,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Monterrey','monterrey'),
 (17,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Sinaloa','sinaloa'),
 (18,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Sonora','sonora'),
 (19,'1793f4f6-b8fc-4ef9-a7b6-49281e401675','Tamaulipas','tamaulipas'),
 (20,'f94ebc2f-9b73-408b-a5f4-96efd09de93f','Colima','colima'),
 (21,'f94ebc2f-9b73-408b-a5f4-96efd09de93f','Jalisco','jalisco'),
 (22,'f94ebc2f-9b73-408b-a5f4-96efd09de93f','Guadalajara','guadalajara'),
 (23,'f94ebc2f-9b73-408b-a5f4-96efd09de93f','Michoacán','michoacan'),
 (24,'f94ebc2f-9b73-408b-a5f4-96efd09de93f','Nayarit','nayarit'),
 (25,'163fa128-48a4-486f-b3a3-7aea5f549ea8','Aguascalientes','aguascalientes'),
 (26,'163fa128-48a4-486f-b3a3-7aea5f549ea8','Guanajuato','guanajuato'),
 (27,'163fa128-48a4-486f-b3a3-7aea5f549ea8','León','leon'),
 (28,'163fa128-48a4-486f-b3a3-7aea5f549ea8','Querétaro','queretaro'),
 (29,'163fa128-48a4-486f-b3a3-7aea5f549ea8','San Luis Potosí','san luis potosi'),
 (30,'163fa128-48a4-486f-b3a3-7aea5f549ea8','Zacatecas','zacatecas'),
 (31,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Campeche','campeche'),
 (32,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Chiapas','chiapas'),
 (33,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Oaxaca','oaxaca'),
 (34,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Quintana Roo','quintana roo'),
 (35,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Cancún','cancun'),
 (36,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Tabasco','tabasco'),
 (37,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Veracruz','veracruz'),
 (38,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Yucatán','yucatan'),
 (39,'439c0c3b-9864-447a-9eb3-e96ea7df0d0e','Mérida','merida')
on conflict (id) do nothing;
select setval('public.region_states_id_seq', greatest((select max(id) from public.region_states), 1));

insert into public.pipelines (id, name, description, is_default) values
 ('52e0efb4-8d1b-40e0-aee7-2b40c2142275','Pipeline Comercial MAYA','Flujo principal de venta de piedra natural',true),
 ('910f9bae-42fe-4125-83a0-e0c36e87ab34','Leads y Prospectos','Embudo de entrada y calificación comercial',false)
on conflict (id) do nothing;

insert into public.pipeline_stages (id, pipeline_id, name, color, position, is_won, is_lost) values
 ('6a874d1e-2291-4f69-845e-50f07ddc83f5','52e0efb4-8d1b-40e0-aee7-2b40c2142275','Nuevo Prospecto','#6B7280',1,false,false),
 ('12614a34-8acb-4c43-afc0-90c1eed531f7','52e0efb4-8d1b-40e0-aee7-2b40c2142275','En Calificación','#3B82F6',2,false,false),
 ('e93baf56-89e0-41c5-b7a9-8a19324e12be','52e0efb4-8d1b-40e0-aee7-2b40c2142275','Cotización Enviada','#F59E0B',3,false,false),
 ('c06fc467-8a2f-478f-93f2-4419e44f421c','52e0efb4-8d1b-40e0-aee7-2b40c2142275','Apartado / Negociación','#8B5CF6',4,false,false),
 ('c3e86200-c01f-4852-bbba-bd1aeceeef35','52e0efb4-8d1b-40e0-aee7-2b40c2142275','Ganado','#10B981',5,true,false),
 ('ac8117c9-3db6-41b8-a519-73b95a48a66a','52e0efb4-8d1b-40e0-aee7-2b40c2142275','Perdido','#EF4444',6,false,true),
 ('503e843c-fa34-4757-ab57-d6dbfcc6ad0d','910f9bae-42fe-4125-83a0-e0c36e87ab34','Nuevo Prospecto','#6B7280',1,false,false),
 ('f872c306-d964-4f9c-9ff5-76b362221ff8','910f9bae-42fe-4125-83a0-e0c36e87ab34','Contacto Inicial','#0073ea',2,false,false),
 ('18bc877d-af90-4cb2-993d-5914601b517b','910f9bae-42fe-4125-83a0-e0c36e87ab34','En Calificación / Duda','#fdab3d',3,false,false),
 ('09eb3051-5d7e-4c94-b0d8-0ca1112f1589','910f9bae-42fe-4125-83a0-e0c36e87ab34','Calificado (Listo para Cotizar)','#00c875',4,false,false),
 ('3e4c346e-bcf5-4f17-a164-c26b15bf5b85','910f9bae-42fe-4125-83a0-e0c36e87ab34','Descartado / Spam','#e2445c',5,false,false)
on conflict (id) do nothing;
