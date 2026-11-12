-- MAYA Systems · Bandeja omnicanal v1 (docs/12 §3–4)
-- Canales, identidades por canal, conversaciones, mensajes (idempotentes por external_id)
-- y bitácora de asignación. Solo escribe el bot (service role); se lee con crm.leads.read.
-- Sustituye a whatsapp_sessions / whatsapp_messages (vacías), que se retiran en una migración aparte.

create table if not exists public.channels (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('whatsapp','instagram','web')),
  name text not null,
  external_id text not null,            -- WhatsApp: phone_number_id · Instagram: IG user id
  is_test boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (kind, external_id)
);
comment on table public.channels is 'Números de WhatsApp, cuentas de Instagram y formularios conectados.';

create table if not exists public.channel_identities (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('whatsapp','instagram','web')),
  external_id text not null,            -- WhatsApp: wa_id · Instagram: IGSID
  display_name text,
  contact_id uuid references public.contacts(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (kind, external_id)
);
create index if not exists channel_identities_contact_idx on public.channel_identities(contact_id);
comment on table public.channel_identities is 'Identidad de una persona en un canal (wa_id, IGSID) ligada a un contacto.';

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete restrict,
  identity_id uuid not null references public.channel_identities(id) on delete restrict,
  contact_id uuid references public.contacts(id) on delete set null,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  status text not null default 'bot' check (status in ('bot','routed','human','closed')),
  bot_step text not null default 'start'
    check (bot_step in ('start','awaiting_intent','awaiting_location','awaiting_region','done')),
  intent text check (intent in ('cotizar','proveedor','otro')),
  location_text text,
  region_id uuid references public.sales_regions(id) on delete set null,
  routing_contact_id uuid references public.routing_contacts(id) on delete set null,
  assigned_to uuid references public.profiles(id) on delete set null,
  bot_paused_until timestamptz,
  last_inbound_at timestamptz,
  window_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel_id, identity_id)
);
create index if not exists conversations_identity_idx on public.conversations(identity_id);
create index if not exists conversations_contact_idx on public.conversations(contact_id);
create index if not exists conversations_opportunity_idx on public.conversations(opportunity_id);
create index if not exists conversations_region_idx on public.conversations(region_id);
create index if not exists conversations_routing_idx on public.conversations(routing_contact_id);
create index if not exists conversations_assigned_idx on public.conversations(assigned_to);
create index if not exists conversations_last_inbound_idx on public.conversations(last_inbound_at desc);
comment on table public.conversations is 'Una conversación por persona y canal. status/bot_step guían al bot; window_expires_at = ventana de 24 h.';

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  direction text not null check (direction in ('in','out')),
  author text not null check (author in ('customer','bot','user','agent_ai')),
  msg_type text not null default 'text',
  body text,
  payload jsonb not null default '{}'::jsonb,
  external_id text unique,              -- wamid de Meta: idempotencia
  status text,                          -- received · sent · delivered · read · failed
  error text,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation_idx on public.messages(conversation_id, created_at desc);
comment on table public.messages is 'Mensajes entrantes y salientes. El entrante se guarda crudo antes de procesarse.';

create table if not exists public.assignment_log (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations(id) on delete cascade,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  routing_contact_id uuid references public.routing_contacts(id) on delete set null,
  assigned_to uuid references public.profiles(id) on delete set null,
  rule text not null,                   -- region · compras · general · manual
  reason text not null default '',
  actor text not null default 'bot',
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists assignment_log_conversation_idx on public.assignment_log(conversation_id);
create index if not exists assignment_log_opportunity_idx on public.assignment_log(opportunity_id);
create index if not exists assignment_log_routing_idx on public.assignment_log(routing_contact_id);
create index if not exists assignment_log_assigned_idx on public.assignment_log(assigned_to);
create index if not exists assignment_log_actor_idx on public.assignment_log(actor_id);
comment on table public.assignment_log is 'Cada asignación de conversación/lead: regla, motivo y actor (docs/12 §4.2).';

drop trigger if exists conversations_touch on public.conversations;
create trigger conversations_touch before update on public.conversations
  for each row execute function private.touch_updated_at();

-- Seguridad: lectura con crm.leads.read; escritura solo service role (sin políticas de escritura)
do $$
declare t text;
begin
  foreach t in array array['channels','channel_identities','conversations','messages','assignment_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.has_permission(''crm.leads.read'')))', t||'_select', t);
  end loop;
end $$;

-- Canal de prueba de Meta (número +1 555-622-7784)
insert into public.channels (kind, name, external_id, is_test)
values ('whatsapp', 'WhatsApp · número de prueba Meta', '1393753200492257', true)
on conflict (kind, external_id) do nothing;
