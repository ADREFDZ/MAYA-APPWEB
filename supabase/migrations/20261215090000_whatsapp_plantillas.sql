-- Plantillas de WhatsApp (15 dic 2026). Se crean y se borran en Meta desde la Edge Function
-- `whatsapp-plantillas` (allí está el token); esta tabla es la copia local con su estado de aprobación.
-- La app solo lee; nadie escribe directo desde el navegador.

create table if not exists public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  waba_id text not null,
  meta_id text,
  name text not null check (name ~ '^[a-z0-9_]{1,100}$'),
  language text not null default 'es_MX' check (char_length(language) between 2 and 10),
  category text not null check (category in ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  status text not null default 'PENDING',
  body text not null default '' check (char_length(body) <= 1024),
  examples jsonb not null default '[]'::jsonb check (jsonb_typeof(examples) = 'array'),
  buttons jsonb not null default '[]'::jsonb check (jsonb_typeof(buttons) = 'array'),
  rejected_reason text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (waba_id, name, language)
);
comment on table public.whatsapp_templates is 'Plantillas de WhatsApp (copia de Meta con su estado). Las escribe solo la Edge Function whatsapp-plantillas.';

create or replace trigger whatsapp_templates_touch before update on public.whatsapp_templates
  for each row execute function private.touch_updated_at();

alter table public.whatsapp_templates enable row level security;
drop policy if exists whatsapp_templates_read on public.whatsapp_templates;
create policy whatsapp_templates_read on public.whatsapp_templates for select to authenticated
  using ((select private.has_permission('crm.whatsapp.manage')) or (select private.has_permission('crm.inbox.manage')));
revoke insert, update, delete on public.whatsapp_templates from anon, authenticated;

-- Auditoría
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'audit_row') then
    drop trigger if exists whatsapp_templates_audit on public.whatsapp_templates;
    create trigger whatsapp_templates_audit after insert or update or delete on public.whatsapp_templates
      for each row execute function private.audit_row();
  end if;
end $$;

-- Tiempo real (§11): fila por fila, mismos permisos que la tabla.
create or replace function private.whatsapp_templates_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('whatsapp:templates:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists whatsapp_templates_realtime on public.whatsapp_templates;
create trigger whatsapp_templates_realtime after insert or update or delete on public.whatsapp_templates
  for each row execute function private.whatsapp_templates_broadcast();

drop policy if exists maya_realtime_whatsapp_templates_read on realtime.messages;
create policy maya_realtime_whatsapp_templates_read on realtime.messages for select to authenticated
  using (extension = 'broadcast'
         and (select realtime.topic()) = 'whatsapp:templates:all'
         and ((select private.has_permission('crm.whatsapp.manage')) or (select private.has_permission('crm.inbox.manage'))));

-- Comprobación (debe dar 3 renglones con «ok»):
select 'tabla' as que, case when to_regclass('public.whatsapp_templates') is not null then 'ok' end as estado
union all select 'rls', case when exists (select 1 from pg_policies where policyname = 'whatsapp_templates_read') then 'ok' end
union all select 'realtime', case when exists (select 1 from pg_policies where policyname = 'maya_realtime_whatsapp_templates_read') then 'ok' end;

-- Reversa:
-- drop policy if exists maya_realtime_whatsapp_templates_read on realtime.messages;
-- drop table if exists public.whatsapp_templates;
-- drop function if exists private.whatsapp_templates_broadcast();
