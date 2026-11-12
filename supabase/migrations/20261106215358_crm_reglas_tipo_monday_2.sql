-- MAYA Systems · Reglas tipo Monday (parte 2): motor, recetas y archivos (6 nov 2026)

-- ---------------------------------------------------------------------------
-- 4) Motor
-- ---------------------------------------------------------------------------
-- Valor de un campo (de fábrica o columna propia «c_…») en el registro como JSON
create or replace function private.crm_val(rec jsonb, p_field text)
returns jsonb language sql immutable set search_path = '' as $$
  select case when p_field like 'c\_%' then rec->'custom_fields'->p_field else rec->p_field end
$$;

-- ¿Cumple las condiciones «y solo si…»?
create or replace function private.crm_rule_check(p_conditions jsonb, rec jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare c jsonb; v jsonb; t text; want text; ok boolean;
begin
  for c in select * from jsonb_array_elements(coalesce(p_conditions, '[]'::jsonb)) loop
    v := private.crm_val(rec, c->>'field');
    t := case when v is null or jsonb_typeof(v) = 'null' then null when jsonb_typeof(v) = 'string' then v #>> '{}' else v::text end;
    want := c->>'value';
    ok := case c->>'op'
      when 'es'       then case when jsonb_typeof(v) = 'array' then v ? want else t = want end
      when 'no_es'    then case when jsonb_typeof(v) = 'array' then not (v ? want) else t is distinct from want end
      when 'vacio'    then t is null or t = '' or t = '[]'
      when 'no_vacio' then not (t is null or t = '' or t = '[]')
      when 'contiene' then t is not null and position(lower(want) in lower(t)) > 0
      when 'mayor'    then t is not null and case when t ~ '^-?[0-9.]+$' and want ~ '^-?[0-9.]+$' then t::numeric > want::numeric else t > want end
      when 'menor'    then t is not null and case when t ~ '^-?[0-9.]+$' and want ~ '^-?[0-9.]+$' then t::numeric < want::numeric else t < want end
      else true end;
    if not coalesce(ok, false) then return false; end if;
  end loop;
  return true;
end $$;

-- Campos que una regla puede cambiar
create or replace function private.crm_rule_field_ok(p_kind text, p_field text)
returns boolean language sql immutable set search_path = '' as $$
  select p_field ~ '^c_[a-z0-9_]{1,40}$' or p_field = any(case p_kind
    when 'lead' then array['origin','client_type','location','whatsapp_e164','email','instagram','quote_sps','disqualify_reason','next_follow_up']
    else array['business_line','value_mxn','expected_close','forecast','samples','quote_sps','amount_paid','so_sps','loss_reason','next_follow_up'] end)
$$;

-- Ejecuta las acciones de una regla sobre un registro. Devuelve cuántas acciones hizo y los errores.
create or replace function private.crm_rule_apply(r public.crm_rules, p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb; a jsonb; v_tbl text := case r.kind when 'lead' then 'leads' else 'deals' end;
  v_done int := 0; v_errors text[] := '{}'; v_n int; v_val text; v_msg text; v_stage_label text; v_owner_name text;
begin
  for a in select * from jsonb_array_elements(r.actions) loop
    begin
      execute format('select to_jsonb(t) from public.%I t where id = $1', v_tbl) into rec using p_id;
      exit when rec is null;
      v_n := 0;
      case a->>'type'
      when 'avisar' then
        select coalesce(nullif(full_name, ''), email) into v_owner_name from public.profiles where id = (rec->>'owner_id')::uuid;
        v_msg := coalesce(nullif(a->>'mensaje', ''), r.name);
        v_msg := replace(replace(replace(replace(v_msg, '{nombre}', coalesce(rec->>'name', '')), '{codigo}', coalesce(rec->>'code', '')),
                 '{etapa}', coalesce(rec->>'stage', '')), '{vendedor}', coalesce(v_owner_name, 'sin vendedor'));
        insert into public.notifications (user_id, kind, title, body, link, actor_id, entity, entity_id)
        select distinct u, 'crm_alerta', r.name, v_msg,
               case r.kind when 'lead' then '/leads?lead=' else '/deals?deal=' end || p_id, auth.uid(), r.kind, p_id
          from (
            select (rec->>'owner_id')::uuid as u where coalesce(a->>'to', 'vendedor') in ('vendedor','ambos')
            union
            select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id join public.profiles p on p.id = ur.user_id
             where ro.code = 'gerencia_ventas' and p.is_active and coalesce(a->>'to', 'vendedor') in ('gerencia','ambos')
            union
            select (a->>'user_id')::uuid where a->>'to' = 'usuario' and a->>'user_id' ~ '^[0-9a-f-]{36}$'
          ) t where u is not null;
        get diagnostics v_n = row_count;

      when 'mover_etapa' then
        if (a->>'to_stage') is not null and a->>'to_stage' <> rec->>'stage' and not (r.kind = 'lead' and a->>'to_stage' = 'deal') then
          if r.kind = 'lead' then
            update public.leads set stage = a->>'to_stage',
                   disqualify_reason = case when a->>'to_stage' = 'no_calificado' then coalesce(disqualify_reason, nullif(a->>'motivo', ''), 'sin_respuesta') else disqualify_reason end
             where id = p_id;
          else
            update public.deals set stage = a->>'to_stage',
                   loss_reason = case when a->>'to_stage' = 'perdida' then coalesce(loss_reason, nullif(a->>'motivo', ''), 'sin_respuesta') else loss_reason end
             where id = p_id;
          end if;
          get diagnostics v_n = row_count;
        end if;

      when 'cambiar_campo' then
        if not private.crm_rule_field_ok(r.kind, a->>'field') then raise exception 'Campo no permitido: %', a->>'field'; end if;
        v_val := case a->>'value' when '__hoy__' then current_date::text when '__vacio__' then null else a->>'value' end;
        if a->>'field' like 'c\_%' then
          execute format('update public.%I set custom_fields = case when $1 is null then custom_fields - $2 else jsonb_set(custom_fields, array[$2], to_jsonb($1)) end where id = $3', v_tbl)
            using v_val, a->>'field', p_id;
        else
          execute format('update public.%I set %I = %L where id = %L', v_tbl, a->>'field', v_val, p_id);
        end if;
        get diagnostics v_n = row_count;

      when 'asignar' then
        if a->>'user_id' ~ '^[0-9a-f-]{36}$' and (rec->>'owner_id') is distinct from a->>'user_id' then
          execute format('update public.%I set owner_id = $1 where id = $2', v_tbl) using (a->>'user_id')::uuid, p_id;
          get diagnostics v_n = row_count;
        end if;

      when 'programar_seguimiento' then
        execute format('update public.%I set next_follow_up = current_date + $1 where id = $2', v_tbl)
          using greatest(0, least(365, coalesce((a->>'days')::int, 7))), p_id;
        get diagnostics v_n = row_count;

      when 'nota' then
        insert into public.crm_activities (lead_id, deal_id, kind, content)
        values (case when r.kind = 'lead' then p_id end, case when r.kind = 'deal' then p_id end, 'nota',
                coalesce(nullif(a->>'texto', ''), r.name));
        v_n := 1;

      when 'convertir_deal' then
        if r.kind = 'lead' and rec->>'deal_id' is null and rec->>'stage' = 'calificado' then
          perform private.crm_convert(p_id, coalesce(a->>'business_line', ''));
          v_n := 1;
        end if;
      else
        null;
      end case;
      if v_n > 0 then v_done := v_done + 1; end if;
    exception when others then
      v_errors := v_errors || (coalesce(a->>'type', '?') || ': ' || left(sqlerrm, 200));
    end;
  end loop;

  if v_done > 0 and exists (select 1 from jsonb_array_elements(r.actions) x where x->>'type' in ('mover_etapa','cambiar_campo','asignar','programar_seguimiento')) then
    insert into public.crm_activities (lead_id, deal_id, kind, content)
    values (case when r.kind = 'lead' then p_id end, case when r.kind = 'deal' then p_id end, 'sistema', 'Automatización: ' || r.name);
  end if;
  return jsonb_build_object('done', v_done, 'errors', to_jsonb(v_errors));
end $$;
revoke all on function private.crm_rule_apply(public.crm_rules, uuid) from public;

-- Registra una ejecución por evento
create or replace function private.crm_rule_log(r public.crm_rules, p_code text, p_result jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_err text := nullif(array_to_string(array(select jsonb_array_elements_text(p_result->'errors')), '; '), '');
begin
  if (p_result->>'done')::int = 0 and v_err is null then return; end if;
  insert into public.crm_rule_runs (rule_id, source, finished_at, affected, status, error, items, triggered_by)
  values (r.id, 'evento', now(), case when (p_result->>'done')::int > 0 then 1 else 0 end,
          case when v_err is null then 'ok' else 'error' end, v_err, jsonb_build_array(p_code), auth.uid());
  if (p_result->>'done')::int > 0 then
    update public.crm_rules set run_count = run_count + 1, affected_total = affected_total + 1, last_run_at = now(), last_affected = 1 where id = r.id;
  end if;
end $$;
revoke all on function private.crm_rule_log(public.crm_rules, text, jsonb) from public;

-- Eventos de leads y deals: creado, cambio de etapa, cambio de columna, vendedor asignado
create or replace function private.crm_rules_on_record()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r public.crm_rules%rowtype; v_kind text := case tg_table_name when 'leads' then 'lead' else 'deal' end;
  n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end; hit boolean;
begin
  if pg_trigger_depth() > 3 then return null; end if;
  for r in select * from public.crm_rules
            where is_active and kind = v_kind and trigger_type in ('registro_creado','cambio_etapa','cambio_columna','asignado')
            order by created_at loop
    hit := case r.trigger_type
      when 'registro_creado' then tg_op = 'INSERT'
      when 'cambio_etapa' then tg_op = 'UPDATE' and n->>'stage' is distinct from o->>'stage'
           and coalesce(r.trigger_config->>'from_stage', '') in ('', o->>'stage')
           and coalesce(r.trigger_config->>'to_stage', '') in ('', n->>'stage')
      when 'asignado' then tg_op = 'UPDATE' and n->>'owner_id' is distinct from o->>'owner_id' and n->>'owner_id' is not null
      when 'cambio_columna' then tg_op = 'UPDATE'
           and private.crm_val(n, r.trigger_config->>'column') is distinct from private.crm_val(o, r.trigger_config->>'column')
           and (coalesce(r.trigger_config->>'to_value', '') = ''
                or private.crm_val(n, r.trigger_config->>'column') #>> '{}' = r.trigger_config->>'to_value'
                or (jsonb_typeof(private.crm_val(n, r.trigger_config->>'column')) = 'array' and private.crm_val(n, r.trigger_config->>'column') ? (r.trigger_config->>'to_value')))
      else false end;
    if hit and private.crm_rule_check(r.conditions, n) then
      perform private.crm_rule_log(r, n->>'code', private.crm_rule_apply(r, new.id));
    end if;
  end loop;
  return null;
end $$;
create or replace trigger leads_events after insert or update on public.leads for each row execute function private.crm_rules_on_record();
create or replace trigger deals_events after insert or update on public.deals for each row execute function private.crm_rules_on_record();

-- Evento: se registró una actividad (intento, respuesta o nota)
create or replace function private.crm_rules_on_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.crm_rules%rowtype; v_kind text := case when new.lead_id is not null then 'lead' else 'deal' end; rec jsonb;
begin
  if pg_trigger_depth() > 3 or new.kind not in ('intento','respuesta','nota') then return null; end if;
  if v_kind = 'lead' then select to_jsonb(l) into rec from public.leads l where id = new.lead_id;
  else select to_jsonb(d) into rec from public.deals d where id = new.deal_id; end if;
  if rec is null then return null; end if;
  for r in select * from public.crm_rules
            where is_active and kind = v_kind and trigger_type = 'actividad_registrada'
              and coalesce(trigger_config->>'activity', '') in ('', new.kind) loop
    if private.crm_rule_check(r.conditions, rec) then
      perform private.crm_rule_log(r, rec->>'code', private.crm_rule_apply(r, (rec->>'id')::uuid));
    end if;
  end loop;
  return null;
end $$;
create or replace trigger crm_activities_rules after insert on public.crm_activities for each row execute function private.crm_rules_on_activity();

-- ¿Le toca hoy a una regla periódica?
create or replace function private.crm_rule_due_today(cfg jsonb)
returns boolean language sql stable set search_path = '' as $$
  select case coalesce(cfg->>'frequency', 'diario')
    when 'diario' then true
    when 'semanal' then extract(isodow from current_date) = coalesce((cfg->>'weekday')::int, 1)
    when 'mensual' then extract(day from current_date) = least(coalesce((cfg->>'monthday')::int, 1),
                         extract(day from (date_trunc('month', current_date) + interval '1 month - 1 day'))::int)
    else false end
$$;

-- Reglas programadas: tiempo en etapa, llega una fecha y periódicas. Cada una queda en el historial.
create or replace function private.crm_run_rules(p_source text, p_only uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.crm_rules%rowtype; rec jsonb; v_run uuid; v_n int; v_items jsonb; v_total int := 0; v_err text;
  v_anchor timestamptz; v_match boolean; v_date date; v_res jsonb; t jsonb;
begin
  for r in select * from public.crm_rules
            where trigger_type in ('tiempo_en_etapa','fecha_llega','periodico')
              and (p_only is null or id = p_only) and (is_active or p_only is not null)
            order by created_at loop
    continue when r.trigger_type = 'periodico' and p_source = 'programada' and not private.crm_rule_due_today(r.trigger_config);
    v_n := 0; v_items := '[]'::jsonb; v_err := null; t := r.trigger_config;
    insert into public.crm_rule_runs (rule_id, source, triggered_by) values (r.id, p_source, auth.uid()) returning id into v_run;
    begin
      for rec in execute format('select to_jsonb(x) from public.%I x', case r.kind when 'lead' then 'leads' else 'deals' end) loop
        continue when r.kind = 'lead' and rec->>'deal_id' is not null;   -- leads convertidos = historial
        v_match := false; v_anchor := null;
        if r.trigger_type = 'tiempo_en_etapa' then
          v_anchor := case when r.kind = 'deal' and t->>'desde' = 'cotizacion'
                           then coalesce((rec->>'quote_sent_at')::timestamptz, (rec->>'stage_changed_at')::timestamptz)
                           else (rec->>'stage_changed_at')::timestamptz end;
          v_match := rec->>'stage' = t->>'stage'
            and v_anchor <= now() - make_interval(days => greatest(0, coalesce((t->>'days')::int, 0)))
            and (nullif(t->>'min_intentos', '') is null or (
                  select count(*) from public.crm_activities x
                   where (x.lead_id = (rec->>'id')::uuid or x.deal_id = (rec->>'id')::uuid) and x.kind = 'intento'
                     and x.created_at >= (rec->>'stage_changed_at')::timestamptz) >= (t->>'min_intentos')::int)
            and (not coalesce((t->>'sin_respuesta')::boolean, false) or not exists (
                  select 1 from public.crm_activities x
                   where (x.lead_id = (rec->>'id')::uuid or x.deal_id = (rec->>'id')::uuid) and x.kind = 'respuesta'
                     and x.created_at >= (rec->>'stage_changed_at')::timestamptz));
        elsif r.trigger_type = 'fecha_llega' then
          v_date := nullif(private.crm_val(rec, t->>'column') #>> '{}', '')::date + coalesce((t->>'offset_days')::int, 0);
          v_match := v_date is not null and v_date between current_date - 2 and current_date;
          v_anchor := v_date::timestamptz;
        else
          v_match := true;
          v_anchor := current_date::timestamptz;
        end if;
        continue when not v_match or not private.crm_rule_check(r.conditions, rec);
        continue when exists (select 1 from public.crm_rule_hits h where h.rule_id = r.id and h.entity_id = (rec->>'id')::uuid and h.anchor = v_anchor);
        v_res := private.crm_rule_apply(r, (rec->>'id')::uuid);
        if (v_res->>'done')::int > 0 then
          v_n := v_n + 1;
          if jsonb_array_length(v_items) < 50 then v_items := v_items || to_jsonb(rec->>'code'); end if;
        end if;
        if jsonb_array_length(v_res->'errors') > 0 then
          v_err := left(coalesce(v_err || '; ', '') || (rec->>'code') || ' → ' || array_to_string(array(select jsonb_array_elements_text(v_res->'errors')), ', '), 1000);
        end if;
        insert into public.crm_rule_hits (rule_id, entity_id, anchor) values (r.id, (rec->>'id')::uuid, v_anchor) on conflict do nothing;
      end loop;
      update public.crm_rule_runs set finished_at = now(), affected = v_n, items = v_items,
             status = case when v_err is null then 'ok' else 'error' end, error = v_err where id = v_run;
    exception when others then
      update public.crm_rule_runs set finished_at = now(), status = 'error', error = left(sqlerrm, 500) where id = v_run;
    end;
    update public.crm_rules set run_count = run_count + 1, affected_total = affected_total + v_n, last_run_at = now(), last_affected = v_n where id = r.id;
    v_total := v_total + v_n;
  end loop;
  return jsonb_build_object('afectados', v_total, 'ejecutado', now());
end $$;
revoke all on function private.crm_run_rules(text, uuid) from public;

-- La tarea diaria (pg_cron) y el botón «Ejecutar ahora» usan el motor nuevo
create or replace function private.crm_run_automations()
returns jsonb language sql security definer set search_path = '' as $$
  select private.crm_run_rules('programada', null)
$$;
create or replace function public.crm_run_automation_now(p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission('crm.config.manage') then raise exception 'Sin permiso' using errcode = '42501'; end if;
  return private.crm_run_rules('manual', p_id);
end $$;

-- ---------------------------------------------------------------------------
-- 5) Pasar las automatizaciones existentes al formato nuevo
-- ---------------------------------------------------------------------------
insert into public.crm_rules (kind, name, is_active, is_system, trigger_type, trigger_config, conditions, actions)
select a.kind, a.name, a.is_active, a.is_system, a.trigger_type, a.trigger_config, '[]'::jsonb,
       jsonb_build_array(jsonb_build_object('type', a.action_type) || a.action_config)
  from public.crm_automations a
 where not exists (select 1 from public.crm_rules r where r.name = a.name);

insert into public.crm_rules (kind, name, is_active, trigger_type, trigger_config, conditions, actions)
select * from (values
  ('lead', 'Lead asignado → avisar al vendedor', true, 'asignado', '{}'::jsonb, '[]'::jsonb,
     '[{"type":"avisar","to":"vendedor","mensaje":"Se te asignó {nombre} ({codigo})."}]'::jsonb),
  ('deal', 'Deal asignado → avisar al vendedor', true, 'asignado', '{}'::jsonb, '[]'::jsonb,
     '[{"type":"avisar","to":"vendedor","mensaje":"Se te asignó {nombre} ({codigo})."}]'::jsonb),
  ('deal', 'Llega la fecha de cierre estimada → avisar', true, 'fecha_llega', '{"column":"expected_close","offset_days":0}'::jsonb,
     '[{"field":"stage","op":"no_es","value":"ganada"},{"field":"stage","op":"no_es","value":"perdida"}]'::jsonb,
     '[{"type":"avisar","to":"vendedor","mensaje":"Hoy es la fecha de cierre estimada de {nombre} ({codigo})."}]'::jsonb)
) v(kind, name, is_active, trigger_type, trigger_config, conditions, actions)
where not exists (select 1 from public.crm_rules r where r.name = v.name);

-- ---------------------------------------------------------------------------
-- 6) Archivos de las columnas «Archivo» (bucket privado; mismos permisos que el registro)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('crm-archivos', 'crm-archivos', false, 10485760)
on conflict (id) do nothing;

do $$ begin if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='crm_archivos_select') then
  create policy crm_archivos_select on storage.objects for select to authenticated using (
    bucket_id = 'crm-archivos' and (
      ((storage.foldername(name))[1] = 'lead' and exists (select 1 from public.leads l where l.id::text = (storage.foldername(name))[2]))
      or ((storage.foldername(name))[1] = 'deal' and exists (select 1 from public.deals d where d.id::text = (storage.foldername(name))[2]))));
  create policy crm_archivos_insert on storage.objects for insert to authenticated with check (
    bucket_id = 'crm-archivos' and (
      ((storage.foldername(name))[1] = 'lead' and exists (select 1 from public.leads l where l.id::text = (storage.foldername(name))[2]))
      or ((storage.foldername(name))[1] = 'deal' and exists (select 1 from public.deals d where d.id::text = (storage.foldername(name))[2]))));
  create policy crm_archivos_delete on storage.objects for delete to authenticated using (
    bucket_id = 'crm-archivos' and (
      ((storage.foldername(name))[1] = 'lead' and exists (select 1 from public.leads l where l.id::text = (storage.foldername(name))[2]))
      or ((storage.foldername(name))[1] = 'deal' and exists (select 1 from public.deals d where d.id::text = (storage.foldername(name))[2]))));
end if; end $$;
