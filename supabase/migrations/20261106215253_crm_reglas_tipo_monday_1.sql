-- MAYA Systems · Reglas tipo Monday, avisos completos, Deal sin sacar el lead de su grupo y archivos (6 nov 2026)
--
-- Reglas = 1 disparador + condiciones («y solo si…») + 1 o más acciones.
-- Disparadores: registro creado · cambio de etapa (de/a) · cambio de columna · vendedor asignado ·
--               actividad registrada · tiempo en etapa · llega una fecha · cada día/semana/mes.
-- Acciones: avisar · mover de etapa · cambiar columna · asignar vendedor · programar seguimiento ·
--           agregar nota · convertir en Deal.
-- Reemplaza a crm_automations (queda sin uso; se limpia después).

-- ---------------------------------------------------------------------------
-- 1) Avisos con autor, registro y archivo (centro de notificaciones)
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column if not exists actor_id uuid references public.profiles(id) on delete set null,
  add column if not exists entity text,
  add column if not exists entity_id uuid,
  add column if not exists archived_at timestamptz;
create index if not exists notifications_actor_idx on public.notifications(actor_id);

create or replace function public.notifications_set(p_ids uuid[], p_read boolean default null, p_archived boolean default null)
returns void language sql security definer set search_path = '' as $$
  update public.notifications
     set read_at = case when p_read is null then read_at when p_read then coalesce(read_at, now()) else null end,
         archived_at = case when p_archived is null then archived_at when p_archived then coalesce(archived_at, now()) else null end
   where user_id = (select auth.uid()) and (p_ids is null or id = any(p_ids))
$$;
revoke all on function public.notifications_set(uuid[], boolean, boolean) from public, anon;
grant execute on function public.notifications_set(uuid[], boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Convertir en Deal: solo desde «Calificado» y el lead se queda en su grupo como historial
-- ---------------------------------------------------------------------------
create or replace function private.crm_convert(p_lead_id uuid, p_business_line text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_lead public.leads%rowtype; v_deal uuid;
begin
  select * into v_lead from public.leads where id = p_lead_id for update;
  if not found then raise exception 'Lead no encontrado' using errcode = 'P0002'; end if;
  if v_lead.deal_id is not null then return v_lead.deal_id; end if;
  if v_lead.stage <> 'calificado' then raise exception 'Solo un lead calificado se convierte en Deal' using errcode = '22023'; end if;
  insert into public.deals (lead_id, name, owner_id, business_line, quote_sps, comments)
  values (v_lead.id, v_lead.name, v_lead.owner_id, nullif(p_business_line, ''), v_lead.quote_sps, '')
  returning id into v_deal;
  update public.leads set deal_id = v_deal, next_follow_up = null where id = v_lead.id;
  insert into public.crm_activities (lead_id, kind, content, created_by) values (v_lead.id, 'sistema', 'Convertido en Deal', auth.uid());
  insert into public.crm_activities (deal_id, kind, content, created_by) values (v_deal, 'sistema', 'Creado desde el lead ' || v_lead.code, auth.uid());
  return v_deal;
end $$;
revoke all on function private.crm_convert(uuid, text) from public;

-- Versión para la pantalla: respeta permisos (RLS) de quien convierte
create or replace function public.crm_convert_lead(p_lead_id uuid, p_business_line text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_stage text; v_deal uuid;
begin
  select stage, deal_id into v_stage, v_deal from public.leads where id = p_lead_id;   -- RLS: solo si lo puede ver
  if not found then raise exception 'Lead no encontrado o sin permiso' using errcode = '42501'; end if;
  if v_deal is not null then return v_deal; end if;
  if v_stage <> 'calificado' then raise exception 'Solo un lead calificado se convierte en Deal' using errcode = '22023'; end if;
  if not (private.has_permission('crm.deals.update_all') or private.has_permission('crm.deals.create')) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return private.crm_convert(p_lead_id, p_business_line);
end $$;
grant execute on function public.crm_convert_lead(uuid, text) to authenticated;

-- Al borrar un Deal, el lead solo pierde la marca
create or replace function private.crm_deal_before_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.leads set deal_id = null, stage = case when stage = 'deal' then 'calificado' else stage end where deal_id = old.id;
  return old;
end $$;

-- Alertas: los leads ya convertidos son historial (sin alertas)
create or replace view public.crm_alerts with (security_invoker = true) as
  select 'lead'::text as entity, l.id, l.code, l.name, l.owner_id, l.stage,
         case when l.next_follow_up < current_date then 'vencido' else 'hoy' end as severity,
         'Seguimiento ' || case when l.next_follow_up < current_date then 'vencido' else 'para hoy' end as title,
         l.next_follow_up as due_date
    from public.leads l
   where l.next_follow_up <= current_date and l.stage not in ('no_calificado','deal') and l.deal_id is null
  union all
  select 'deal', d.id, d.code, d.name, d.owner_id, d.stage,
         case when d.next_follow_up < current_date then 'vencido' else 'hoy' end,
         'Seguimiento ' || case when d.next_follow_up < current_date then 'vencido' else 'para hoy' end,
         d.next_follow_up
    from public.deals d
   where d.next_follow_up <= current_date and d.stage not in ('ganada','perdida')
  union all
  select 'lead', l.id, l.code, l.name, l.owner_id, l.stage, 'regla',
         'Más de 2 días en «Por contactar»', (l.stage_changed_at::date + 2)
    from public.leads l
   where l.stage = 'por_contactar' and l.stage_changed_at < now() - interval '2 days' and l.deal_id is null
  union all
  select 'deal', d.id, d.code, d.name, d.owner_id, d.stage, 'regla',
         'Cotización sin enviar (máx. 2 días hábiles)', private.add_business_days(d.stage_changed_at::date, 2)
    from public.deals d
   where d.stage = 'cotizacion_solicitada' and private.add_business_days(d.stage_changed_at::date, 2) < current_date
  union all
  select 'deal', d.id, d.code, d.name, d.owner_id, d.stage, 'cadencia',
         case m.day
           when 7  then 'Día 7: WhatsApp o llamada breve; confirmar que recibió la cotización'
           when 14 then 'Día 14: enviar algo útil (proyecto similar, ficha técnica o inventario)'
           when 30 then 'Día 30: llamada — ¿en qué etapa va el proyecto?'
           when 60 then 'Día 60: material nuevo, promoción o fotos del lote'
           else         'Día 90: mensaje de cierre — ¿lo damos por cerrado?'
         end,
         (coalesce(d.quote_sent_at, d.stage_changed_at)::date + m.day)
    from public.deals d
    cross join lateral (
      select max(x) as day from unnest(array[7,14,30,60,90]) as x
       where coalesce(d.quote_sent_at, d.stage_changed_at)::date + x <= current_date
    ) m
   where d.stage = 'sin_respuesta' and m.day is not null
     and not exists (select 1 from public.crm_activities a
                      where a.deal_id = d.id and a.kind in ('intento','respuesta')
                        and a.created_at::date >= coalesce(d.quote_sent_at, d.stage_changed_at)::date + m.day);

-- ---------------------------------------------------------------------------
-- 3) Reglas
-- ---------------------------------------------------------------------------
create table if not exists public.crm_rules (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('lead','deal')),
  name text not null check (char_length(trim(name)) between 3 and 120),
  is_active boolean not null default true,
  is_system boolean not null default false,
  trigger_type text not null check (trigger_type in
    ('registro_creado','cambio_etapa','cambio_columna','asignado','actividad_registrada','tiempo_en_etapa','fecha_llega','periodico')),
  trigger_config jsonb not null default '{}'::jsonb,
  conditions jsonb not null default '[]'::jsonb check (jsonb_typeof(conditions) = 'array'),
  actions jsonb not null default '[]'::jsonb check (jsonb_typeof(actions) = 'array' and jsonb_array_length(actions) between 1 and 10),
  run_count integer not null default 0,
  affected_total integer not null default 0,
  last_run_at timestamptz,
  last_affected integer,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists crm_rules_kind_idx on public.crm_rules(kind, trigger_type) where is_active;
create index if not exists crm_rules_created_by_idx on public.crm_rules(created_by);
create index if not exists crm_rules_updated_by_idx on public.crm_rules(updated_by);
comment on table public.crm_rules is 'Reglas tipo Monday: disparador + condiciones + acciones. Las editan administración y gerencia.';

create table if not exists public.crm_rule_runs (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid references public.crm_rules(id) on delete cascade,
  source text not null check (source in ('programada','manual','evento')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  affected integer not null default 0,
  status text not null default 'ok' check (status in ('ok','error')),
  error text,
  items jsonb not null default '[]'::jsonb,
  triggered_by uuid references public.profiles(id) on delete set null
);
create index if not exists crm_rule_runs_rule_idx on public.crm_rule_runs(rule_id, started_at desc);
create index if not exists crm_rule_runs_started_idx on public.crm_rule_runs(started_at desc);
create index if not exists crm_rule_runs_by_idx on public.crm_rule_runs(triggered_by);

create table if not exists public.crm_rule_hits (
  rule_id uuid not null references public.crm_rules(id) on delete cascade,
  entity_id uuid not null,
  anchor timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (rule_id, entity_id, anchor)
);

create or replace function private.crm_rule_stamp()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.is_system := old.is_system;
  end if;
  if tg_op = 'INSERT' or row(new.name, new.is_active, new.trigger_type, new.trigger_config, new.conditions, new.actions)
     is distinct from row(old.name, old.is_active, old.trigger_type, old.trigger_config, old.conditions, old.actions) then
    new.updated_at := now();
    new.updated_by := coalesce(auth.uid(), new.updated_by);
  end if;
  return new;
end $$;
create or replace trigger crm_rules_stamp before insert or update on public.crm_rules for each row execute function private.crm_rule_stamp();

alter table public.crm_rules enable row level security;
alter table public.crm_rule_runs enable row level security;
alter table public.crm_rule_hits enable row level security;
revoke all on public.crm_rules, public.crm_rule_runs, public.crm_rule_hits from anon;
do $$ begin if not exists (select 1 from pg_policies where schemaname='public' and tablename='crm_rules') then
  create policy crm_rules_select on public.crm_rules for select to authenticated using ((select private.has_permission('crm.config.manage')));
  create policy crm_rules_insert on public.crm_rules for insert to authenticated with check ((select private.has_permission('crm.config.manage')) and not is_system);
  create policy crm_rules_update on public.crm_rules for update to authenticated
    using ((select private.has_permission('crm.config.manage'))) with check ((select private.has_permission('crm.config.manage')));
  create policy crm_rules_delete on public.crm_rules for delete to authenticated using ((select private.has_permission('crm.config.manage')) and not is_system);
  create policy crm_rule_runs_select on public.crm_rule_runs for select to authenticated using ((select private.has_permission('crm.config.manage')));
end if; end $$;

