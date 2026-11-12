-- MAYA Systems · Automatizaciones editables (tipo Monday), borrado de registros y lista de vendedores (6 nov 2026)

-- ---------------------------------------------------------------------------
-- 1) Borrar leads y deals: gerencia/dirección (crm.deals.delete, ya existía) y cada vendedor los suyos
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='leads' and policyname='leads_delete_own') then
    create policy leads_delete_own on public.leads for delete to authenticated
      using (owner_id = (select auth.uid()) and (select private.has_permission('crm.deals.update_own')));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='deals' and policyname='deals_delete_own') then
    create policy deals_delete_own on public.deals for delete to authenticated
      using (owner_id = (select auth.uid()) and (select private.has_permission('crm.deals.update_own')));
  end if;
end $$;

-- Si se borra un Deal, su lead regresa a «Calificado» (no se queda en la etapa 5 sin Deal)
create or replace function private.crm_deal_before_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.leads set stage = 'calificado', deal_id = null where deal_id = old.id;
  return old;
end $$;
create or replace trigger deals_before_delete before delete on public.deals for each row execute function private.crm_deal_before_delete();

-- ---------------------------------------------------------------------------
-- 2) Personas para los tableros: nombres de usuarios activos y quién es vendedor
-- ---------------------------------------------------------------------------
create or replace function public.crm_people()
returns table (id uuid, name text, is_seller boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(nullif(p.full_name, ''), p.email),
         exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                  where ur.user_id = p.id and r.code = 'vendedor')
    from public.profiles p
   where p.is_active and (select auth.uid()) is not null
   order by 2
$$;
revoke all on function public.crm_people() from public, anon;
grant execute on function public.crm_people() to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Automatizaciones
-- ---------------------------------------------------------------------------
create table if not exists public.crm_automations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('lead','deal')),
  name text not null check (char_length(trim(name)) between 3 and 120),
  is_active boolean not null default true,
  is_system boolean not null default false,
  trigger_type text not null check (trigger_type in ('tiempo_en_etapa','cambio_etapa','registro_creado')),
  trigger_config jsonb not null default '{}'::jsonb,
  action_type text not null check (action_type in ('mover_etapa','avisar','programar_seguimiento')),
  action_config jsonb not null default '{}'::jsonb,
  run_count integer not null default 0,
  affected_total integer not null default 0,
  last_run_at timestamptz,
  last_affected integer,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists crm_automations_kind_idx on public.crm_automations(kind, trigger_type) where is_active;
create index if not exists crm_automations_created_by_idx on public.crm_automations(created_by);
create index if not exists crm_automations_updated_by_idx on public.crm_automations(updated_by);
comment on table public.crm_automations is 'Recetas «Cuando… entonces…» del CRM, editables por administración y gerencia.';

create table if not exists public.crm_automation_runs (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid references public.crm_automations(id) on delete cascade,
  source text not null check (source in ('programada','manual','evento')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  affected integer not null default 0,
  status text not null default 'ok' check (status in ('ok','error')),
  error text,
  items jsonb not null default '[]'::jsonb,
  triggered_by uuid references public.profiles(id) on delete set null
);
create index if not exists crm_automation_runs_auto_idx on public.crm_automation_runs(automation_id, started_at desc);
create index if not exists crm_automation_runs_started_idx on public.crm_automation_runs(started_at desc);
create index if not exists crm_automation_runs_by_idx on public.crm_automation_runs(triggered_by);

-- Evita repetir una automatización de tiempo sobre el mismo registro mientras siga en la misma etapa
create table if not exists public.crm_automation_hits (
  automation_id uuid not null references public.crm_automations(id) on delete cascade,
  entity_id uuid not null,
  anchor timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (automation_id, entity_id, anchor)
);

create or replace function private.crm_automation_stamp()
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
  -- Las estadísticas de ejecución solo las cambia el motor; editar la receta sí actualiza «modificada».
  if tg_op = 'INSERT' or row(new.name, new.is_active, new.trigger_type, new.trigger_config, new.action_type, new.action_config)
     is distinct from row(old.name, old.is_active, old.trigger_type, old.trigger_config, old.action_type, old.action_config) then
    new.updated_at := now();
    new.updated_by := coalesce(auth.uid(), new.updated_by);
  end if;
  return new;
end $$;
create or replace trigger crm_automations_stamp before insert or update on public.crm_automations
  for each row execute function private.crm_automation_stamp();

alter table public.crm_automations enable row level security;
alter table public.crm_automation_runs enable row level security;
alter table public.crm_automation_hits enable row level security;
revoke all on public.crm_automations, public.crm_automation_runs, public.crm_automation_hits from anon;
do $$ begin if not exists (select 1 from pg_policies where schemaname='public' and tablename='crm_automations') then
  create policy crm_automations_select on public.crm_automations for select to authenticated using ((select private.has_permission('crm.config.manage')));
  create policy crm_automations_insert on public.crm_automations for insert to authenticated with check ((select private.has_permission('crm.config.manage')) and not is_system);
  create policy crm_automations_update on public.crm_automations for update to authenticated
    using ((select private.has_permission('crm.config.manage'))) with check ((select private.has_permission('crm.config.manage')));
  create policy crm_automations_delete on public.crm_automations for delete to authenticated
    using ((select private.has_permission('crm.config.manage')) and not is_system);
  create policy crm_automation_runs_select on public.crm_automation_runs for select to authenticated using ((select private.has_permission('crm.config.manage')));
end if; end $$;

-- ---------------------------------------------------------------------------
-- 4) Motor
-- ---------------------------------------------------------------------------
-- Aplica la acción de una automatización a un registro. Devuelve true si hizo algo.
create or replace function private.crm_apply_action(a public.crm_automations, p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_code text; v_name text; v_owner uuid; v_stage text; v_msg text; v_to text; v_reason text; v_days int; v_n int := 0;
begin
  if a.kind = 'lead' then
    select code, name, owner_id, stage into v_code, v_name, v_owner, v_stage from public.leads where id = p_id;
  else
    select code, name, owner_id, stage into v_code, v_name, v_owner, v_stage from public.deals where id = p_id;
  end if;
  if v_code is null then return false; end if;

  if a.action_type = 'mover_etapa' then
    v_to := a.action_config->>'to_stage';
    v_reason := coalesce(nullif(a.action_config->>'motivo', ''), 'sin_respuesta');
    if v_to is null or v_to = v_stage or (a.kind = 'lead' and v_to = 'deal') then return false; end if;
    if a.kind = 'lead' then
      update public.leads set stage = v_to,
             disqualify_reason = case when v_to = 'no_calificado' then coalesce(disqualify_reason, v_reason) else disqualify_reason end
       where id = p_id;
    else
      update public.deals set stage = v_to,
             loss_reason = case when v_to = 'perdida' then coalesce(loss_reason, v_reason) else loss_reason end
       where id = p_id;
    end if;
    get diagnostics v_n = row_count;

  elsif a.action_type = 'programar_seguimiento' then
    v_days := greatest(0, least(365, coalesce((a.action_config->>'days')::int, 7)));
    if a.kind = 'lead' then update public.leads set next_follow_up = current_date + v_days where id = p_id;
    else update public.deals set next_follow_up = current_date + v_days where id = p_id; end if;
    get diagnostics v_n = row_count;

  elsif a.action_type = 'avisar' then
    v_msg := replace(replace(coalesce(nullif(a.action_config->>'mensaje', ''), a.name), '{nombre}', v_name), '{codigo}', v_code);
    insert into public.notifications (user_id, kind, title, body, link)
    select distinct u, 'crm_alerta', a.name, v_msg, case a.kind when 'lead' then '/leads?lead=' else '/deals?deal=' end || p_id
      from (
        select v_owner as u where coalesce(a.action_config->>'to', 'vendedor') in ('vendedor','ambos') and v_owner is not null
        union
        select ur.user_id from public.user_roles ur join public.roles r on r.id = ur.role_id join public.profiles p on p.id = ur.user_id
         where r.code = 'gerencia_ventas' and p.is_active and coalesce(a.action_config->>'to', 'vendedor') in ('gerencia','ambos')
      ) t where u is not null;
    get diagnostics v_n = row_count;
  end if;

  if v_n > 0 and a.action_type <> 'avisar' then
    insert into public.crm_activities (lead_id, deal_id, kind, content)
    values (case when a.kind = 'lead' then p_id end, case when a.kind = 'deal' then p_id end, 'sistema', 'Automatización: ' || a.name);
  end if;
  return v_n > 0;
end $$;
revoke all on function private.crm_apply_action(public.crm_automations, uuid) from public;

-- Registros que cumplen una automatización de tiempo (con la fecha desde la que se cuenta)
create or replace function private.crm_time_candidates(a public.crm_automations)
returns table (id uuid, anchor timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_stage text := a.trigger_config->>'stage';
  v_days int := greatest(0, coalesce((a.trigger_config->>'days')::int, 0));
  v_min int := nullif(a.trigger_config->>'min_intentos', '')::int;
  v_noreply boolean := coalesce((a.trigger_config->>'sin_respuesta')::boolean, false);
  v_quote boolean := a.kind = 'deal' and coalesce(a.trigger_config->>'desde', 'etapa') = 'cotizacion';
begin
  if a.kind = 'lead' then
    return query
      select l.id, l.stage_changed_at from public.leads l
       where l.stage = v_stage and l.stage_changed_at <= now() - make_interval(days => v_days)
         and (v_min is null or (select count(*) from public.crm_activities x where x.lead_id = l.id and x.kind = 'intento' and x.created_at >= l.stage_changed_at) >= v_min)
         and (not v_noreply or not exists (select 1 from public.crm_activities x where x.lead_id = l.id and x.kind = 'respuesta' and x.created_at >= l.stage_changed_at));
  else
    return query
      select d.id, case when v_quote then coalesce(d.quote_sent_at, d.stage_changed_at) else d.stage_changed_at end from public.deals d
       where d.stage = v_stage
         and (case when v_quote then coalesce(d.quote_sent_at, d.stage_changed_at) else d.stage_changed_at end) <= now() - make_interval(days => v_days)
         and (v_min is null or (select count(*) from public.crm_activities x where x.deal_id = d.id and x.kind = 'intento' and x.created_at >= d.stage_changed_at) >= v_min)
         and (not v_noreply or not exists (select 1 from public.crm_activities x where x.deal_id = d.id and x.kind = 'respuesta' and x.created_at >= d.stage_changed_at));
  end if;
end $$;
revoke all on function private.crm_time_candidates(public.crm_automations) from public;

-- Ejecuta las automatizaciones de tiempo (todas o una). Cada una queda en el historial.
create or replace function private.crm_run_time_automations(p_source text, p_only uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.crm_automations%rowtype; c record; v_run uuid; v_n int; v_items jsonb; v_total int := 0; v_code text;
begin
  for a in select * from public.crm_automations
            where trigger_type = 'tiempo_en_etapa' and (p_only is null or id = p_only) and (is_active or p_only is not null)
            order by created_at loop
    v_n := 0; v_items := '[]'::jsonb;
    insert into public.crm_automation_runs (automation_id, source, triggered_by) values (a.id, p_source, auth.uid()) returning id into v_run;
    begin
      for c in select * from private.crm_time_candidates(a) loop
        continue when exists (select 1 from public.crm_automation_hits h where h.automation_id = a.id and h.entity_id = c.id and h.anchor = c.anchor);
        if private.crm_apply_action(a, c.id) then
          v_n := v_n + 1;
          select code into v_code from public.leads where id = c.id;
          if v_code is null then select code into v_code from public.deals where id = c.id; end if;
          if jsonb_array_length(v_items) < 50 then v_items := v_items || to_jsonb(v_code); end if;
        end if;
        insert into public.crm_automation_hits (automation_id, entity_id, anchor) values (a.id, c.id, c.anchor) on conflict do nothing;
      end loop;
      update public.crm_automation_runs set finished_at = now(), affected = v_n, items = v_items where id = v_run;
    exception when others then
      update public.crm_automation_runs set finished_at = now(), status = 'error', error = left(sqlerrm, 500) where id = v_run;
    end;
    update public.crm_automations set run_count = run_count + 1, affected_total = affected_total + v_n, last_run_at = now(), last_affected = v_n where id = a.id;
    v_total := v_total + v_n;
  end loop;
  return jsonb_build_object('afectados', v_total, 'ejecutado', now());
end $$;
revoke all on function private.crm_run_time_automations(text, uuid) from public;

-- La tarea diaria (pg_cron) sigue llamando a esta función
create or replace function private.crm_run_automations()
returns jsonb language sql security definer set search_path = '' as $$
  select private.crm_run_time_automations('programada', null)
$$;

-- Botón «Ejecutar ahora» (administración y gerencia)
create or replace function public.crm_run_automation_now(p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission('crm.config.manage') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return private.crm_run_time_automations('manual', p_id);
end $$;
revoke all on function public.crm_run_automation_now(uuid) from public, anon;
grant execute on function public.crm_run_automation_now(uuid) to authenticated;

-- Automatizaciones por evento: al crear un registro o al cambiar de etapa
create or replace function private.crm_fire_events()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a public.crm_automations%rowtype; v_kind text := case tg_table_name when 'leads' then 'lead' else 'deal' end; v_run uuid;
begin
  if pg_trigger_depth() > 2 then return null; end if;   -- sin cadenas infinitas
  for a in select * from public.crm_automations
            where is_active and kind = v_kind
              and ((tg_op = 'INSERT' and trigger_type = 'registro_creado')
                or (tg_op = 'UPDATE' and trigger_type = 'cambio_etapa' and new.stage is distinct from old.stage
                    and coalesce(trigger_config->>'to_stage', '') in ('', new.stage))) loop
    begin
      if private.crm_apply_action(a, new.id) then
        insert into public.crm_automation_runs (automation_id, source, finished_at, affected, items, triggered_by)
        values (a.id, 'evento', now(), 1, jsonb_build_array(new.code), auth.uid());
        update public.crm_automations set run_count = run_count + 1, affected_total = affected_total + 1, last_run_at = now(), last_affected = 1 where id = a.id;
      end if;
    exception when others then
      insert into public.crm_automation_runs (automation_id, source, finished_at, status, error, items)
      values (a.id, 'evento', now(), 'error', left(sqlerrm, 500), jsonb_build_array(new.code));
    end;
  end loop;
  return null;
end $$;
create or replace trigger leads_events after insert or update of stage on public.leads for each row execute function private.crm_fire_events();
create or replace trigger deals_events after insert or update of stage on public.deals for each row execute function private.crm_fire_events();

-- ---------------------------------------------------------------------------
-- 5) Recetas iniciales (las 4 reglas de la propuesta + avisos útiles)
-- ---------------------------------------------------------------------------
insert into public.crm_automations (kind, name, is_system, trigger_type, trigger_config, action_type, action_config)
select * from (values
  ('deal', 'Cotización sin respuesta en 7 días → Sin respuesta', true, 'tiempo_en_etapa',
     '{"stage":"cotizacion_enviada","days":7,"desde":"cotizacion","sin_respuesta":true}'::jsonb, 'mover_etapa', '{"to_stage":"sin_respuesta"}'::jsonb),
  ('lead', '3 intentos en 2 semanas sin respuesta → No calificado', true, 'tiempo_en_etapa',
     '{"stage":"contactado_sin_respuesta","days":14,"min_intentos":3,"sin_respuesta":true}'::jsonb, 'mover_etapa', '{"to_stage":"no_calificado","motivo":"sin_respuesta"}'::jsonb),
  ('lead', '3 semanas sin respuesta clara → No calificado', true, 'tiempo_en_etapa',
     '{"stage":"contactado_con_respuesta","days":21,"min_intentos":3,"sin_respuesta":true}'::jsonb, 'mover_etapa', '{"to_stage":"no_calificado","motivo":"sin_respuesta"}'::jsonb),
  ('deal', 'Día 90 sin respuesta → Perdida', true, 'tiempo_en_etapa',
     '{"stage":"sin_respuesta","days":90,"desde":"cotizacion","sin_respuesta":true}'::jsonb, 'mover_etapa', '{"to_stage":"perdida","motivo":"sin_respuesta"}'::jsonb),
  ('lead', 'Lead sin primer contacto en 2 días', false, 'tiempo_en_etapa',
     '{"stage":"por_contactar","days":2}'::jsonb, 'avisar', '{"to":"vendedor","mensaje":"{nombre} ({codigo}) lleva 2 días sin primer contacto."}'::jsonb),
  ('deal', 'Cotización solicitada sin enviar en 2 días', false, 'tiempo_en_etapa',
     '{"stage":"cotizacion_solicitada","days":2}'::jsonb, 'avisar', '{"to":"ambos","mensaje":"La cotización de {nombre} ({codigo}) sigue sin enviarse."}'::jsonb),
  ('deal', 'Deal ganado → avisar a gerencia', false, 'cambio_etapa',
     '{"to_stage":"ganada"}'::jsonb, 'avisar', '{"to":"gerencia","mensaje":"Se ganó {nombre} ({codigo})."}'::jsonb)
) v(kind, name, is_system, trigger_type, trigger_config, action_type, action_config)
where not exists (select 1 from public.crm_automations x where x.name = v.name);
