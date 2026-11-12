-- CRM · Deals según «Columnas del tablero / Los seis estatus / Seguimiento por estatus» (11 nov 2026).
-- 1 Cot. Solicitada · 2 Cot. Enviada · 3 Cot. En Negociación · 4 Cot. En Pausa · 5 Deals Ganados · 6 Deals Perdidos.
-- «Sin respuesta» deja de ser etapa: ahora es la secuencia de 12 semanas dentro de Cot. Enviada.
-- El «Compromiso de pago» con fecha y evidencia queda para después (decisión de Adrian).

-- ---------------------------------------------------------------------------
-- 1) Columnas nuevas y reglas de datos
-- ---------------------------------------------------------------------------
alter table public.deals add column if not exists value_usd numeric(14, 2) check (value_usd is null or value_usd >= 0);
alter table public.deals add column if not exists contact_name text check (char_length(contact_name) <= 200);
alter table public.deals add column if not exists comments_aa text not null default '';

update public.deals set stage = 'cotizacion_enviada' where stage = 'sin_respuesta';
update public.deals set forecast = 'sin_pronostico' where forecast is null;
alter table public.deals alter column forecast set default 'sin_pronostico';

alter table public.deals drop constraint if exists deals_stage_check;
alter table public.deals add constraint deals_stage_check
  check (stage in ('cotizacion_solicitada', 'cotizacion_enviada', 'en_negociacion', 'en_pausa', 'ganada', 'perdida'));
alter table public.deals add constraint deals_quote_sps_format check (quote_sps is null or quote_sps ~ '^[0-9]{4}-[0-9]{2}$');
alter table public.deals add constraint deals_so_sps_format check (so_sps is null or so_sps ~ '^[0-9]{4}-[0-9]{2}$');
alter table public.deals add constraint deals_won_ck check (stage <> 'ganada' or so_sps is not null);
alter table public.deals add constraint deals_loss_other_ck check (stage <> 'perdida' or loss_reason <> 'otro' or char_length(trim(comments)) > 0);

-- Listas de la hoja
insert into public.crm_options (list, code, label, position)
select 'linea_negocio', 'sps_wpc', 'SPS/WPC', coalesce(max(position), 0) + 1 from public.crm_options where list = 'linea_negocio'
on conflict do nothing;
update public.crm_options set label = 'Probable este mes' where list = 'pronostico' and code = 'probable';
update public.crm_options set label = 'Otro (detalle en Comentarios)' where list = 'motivo_perdida' and code = 'otro';
update public.crm_options set is_active = false where list = 'motivo_perdida' and code = 'otro_proveedor';

-- ---------------------------------------------------------------------------
-- 2) Próximo seguimiento por estatus
-- ---------------------------------------------------------------------------
-- Secuencia de Cot. Enviada (desde que entró al estatus): 3 días, semana 1, 3, 6 y 12.
create or replace function private.crm_deal_sequence_next(p_anchor date, p_today date)
returns date
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (select p_anchor + d from unnest(array[3, 7, 21, 42, 84]) d where p_anchor + d > p_today order by d limit 1),
    p_anchor + 90)
$$;
revoke all on function private.crm_deal_sequence_next(date, date) from public, anon, authenticated;

create or replace function private.crm_default_follow_up(p_kind text, p_stage text, p_from date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case p_kind || ':' || p_stage
    when 'lead:por_contactar'              then p_from + 2
    when 'lead:contactado_sin_respuesta'   then p_from + 4
    when 'lead:contactado_con_respuesta'   then p_from + 7
    when 'lead:calificado'                 then p_from + 30
    when 'deal:cotizacion_solicitada'      then private.add_business_days(p_from, 3)   -- enviar en máx. 3 días hábiles
    when 'deal:cotizacion_enviada'         then p_from + 3                             -- 3 días: confirmar que la recibió
    when 'deal:en_negociacion'             then private.add_business_days(p_from, 2)   -- responder en 24 a 48 h
    when 'deal:en_pausa'                   then p_from + 30                            -- contacto cada mes
    else null
  end
$$;

-- Movimientos permitidos (columna «Puede pasar a…»). Ganados y Perdidos son finales.
create or replace function private.crm_deal_move_ok(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_to = any (case p_from
    when 'cotizacion_solicitada' then array['cotizacion_enviada']
    when 'cotizacion_enviada'    then array['en_negociacion', 'en_pausa', 'ganada', 'perdida']
    when 'en_negociacion'        then array['en_pausa', 'ganada', 'perdida']
    when 'en_pausa'              then array['en_negociacion', 'ganada', 'perdida']
    else array[]::text[] end)
$$;

create or replace function private.crm_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_kind text := case tg_table_name when 'leads' then 'lead' else 'deal' end;
  v_auto boolean := coalesce(current_setting('maya.crm_auto', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.stage_changed_at := now();
    if new.next_follow_up is null then
      new.next_follow_up := private.crm_default_follow_up(v_kind, new.stage, current_date);
    end if;
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    if new.stage is distinct from old.stage then
      -- Deals: solo los movimientos de la hoja. Gerencia y dirección (crm.config.manage) pueden corregir cualquiera;
      -- las automatizaciones hacen los suyos (p. ej. 14 días sin respuesta en Negociación → regresa a Enviada).
      if v_kind = 'deal' and not v_auto and auth.uid() is not null
         and not private.crm_deal_move_ok(old.stage, new.stage)
         and not (select private.has_permission('crm.config.manage')) then
        raise exception 'No se puede pasar de «%» a «%».', old.stage, new.stage using errcode = '23514';
      end if;
      new.stage_changed_at := now();
      if new.next_follow_up is not distinct from old.next_follow_up then
        new.next_follow_up := private.crm_default_follow_up(v_kind, new.stage, current_date);
      end if;
    end if;
  end if;
  if tg_table_name = 'deals' then
    if new.stage = 'cotizacion_enviada' and new.quote_sent_at is null then
      new.quote_sent_at := now();
    end if;
    -- Ganados y Perdidos ya no llevan seguimiento; los activos siempre (si lo borran, vuelve el del estatus).
    if new.stage in ('ganada', 'perdida') then
      new.next_follow_up := null;
    elsif new.next_follow_up is null then
      new.next_follow_up := private.crm_default_follow_up(v_kind, new.stage, current_date);
    end if;
    -- Comentarios AA: los escribe gerencia/dirección; el vendedor solo los lee.
    if auth.uid() is not null and not (select private.has_permission('crm.config.manage'))
       and new.comments_aa is distinct from (case when tg_op = 'INSERT' then '' else old.comments_aa end) then
      raise exception 'Solo gerencia puede escribir en Comentarios AA.' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;

-- Al registrar un intento, el próximo seguimiento sigue la secuencia del estatus.
create or replace function private.crm_after_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'intento' and new.lead_id is not null then
    update public.leads set next_follow_up = private.crm_default_follow_up('lead', stage, current_date)
     where id = new.lead_id and stage in ('por_contactar','contactado_sin_respuesta','contactado_con_respuesta','calificado');
  elsif new.kind = 'intento' and new.deal_id is not null then
    update public.deals set next_follow_up = case stage
        when 'cotizacion_enviada' then private.crm_deal_sequence_next(stage_changed_at::date, current_date)
        when 'en_negociacion' then current_date + 7      -- contacto mínimo cada semana
        when 'en_pausa' then current_date + 30           -- contacto cada mes
        else private.crm_default_follow_up('deal', stage, current_date) end
     where id = new.deal_id and stage in ('cotizacion_solicitada','cotizacion_enviada','en_negociacion','en_pausa');
  end if;
  return null;
end $$;

alter table public.deals add constraint deals_follow_up_ck check (stage in ('ganada', 'perdida') or next_follow_up is not null) not valid;
update public.deals set next_follow_up = private.crm_default_follow_up('deal', stage, current_date)
 where next_follow_up is null and stage not in ('ganada', 'perdida');
alter table public.deals validate constraint deals_follow_up_ck;

-- Convertir lead → Deal: el contacto del lead queda como «Contacto» y se puede traer el QUOTE SPS.
drop function if exists public.crm_convert_lead(uuid, text);
drop function if exists private.crm_convert(uuid, text);
create or replace function private.crm_convert(p_lead_id uuid, p_business_line text, p_quote_sps text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_lead public.leads%rowtype; v_deal uuid;
begin
  select * into v_lead from public.leads where id = p_lead_id for update;
  if not found then raise exception 'Lead no encontrado' using errcode = 'P0002'; end if;
  if v_lead.deal_id is not null then return v_lead.deal_id; end if;
  if v_lead.stage <> 'calificado' then raise exception 'Solo un lead calificado se convierte en Deal' using errcode = '22023'; end if;
  insert into public.deals (lead_id, name, owner_id, business_line, quote_sps, contact_name, comments)
  values (v_lead.id, v_lead.name, v_lead.owner_id, nullif(p_business_line, ''),
          coalesce(nullif(trim(p_quote_sps), ''), case when v_lead.quote_sps ~ '^[0-9]{4}-[0-9]{2}$' then v_lead.quote_sps end),
          v_lead.name, '')
  returning id into v_deal;
  update public.leads set deal_id = v_deal, next_follow_up = null where id = v_lead.id;
  insert into public.crm_activities (lead_id, kind, content, created_by) values (v_lead.id, 'sistema', 'Convertido en Deal', auth.uid());
  insert into public.crm_activities (deal_id, kind, content, created_by) values (v_deal, 'sistema', 'Creado desde el lead ' || v_lead.code, auth.uid());
  return v_deal;
end $$;
revoke all on function private.crm_convert(uuid, text, text) from public, anon;
-- La llama crm_convert_lead (que corre como la persona); el esquema private no está expuesto en la API.
grant execute on function private.crm_convert(uuid, text, text) to authenticated;

create or replace function public.crm_convert_lead(p_lead_id uuid, p_business_line text, p_quote_sps text default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare v_stage text; v_deal uuid;
begin
  -- Igual que antes (se evalúa como la persona: RLS de leads) y ahora también recibe el QUOTE SPS.
  select stage, deal_id into v_stage, v_deal from public.leads where id = p_lead_id;
  if not found then raise exception 'Lead no encontrado o sin permiso' using errcode = '42501'; end if;
  if v_deal is not null then return v_deal; end if;
  if v_stage <> 'calificado' then raise exception 'Solo un lead calificado se convierte en Deal' using errcode = '22023'; end if;
  if not (private.has_permission('crm.deals.update_all') or private.has_permission('crm.deals.create')) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if nullif(trim(p_quote_sps), '') is not null and trim(p_quote_sps) !~ '^[0-9]{4}-[0-9]{2}$' then
    raise exception 'El QUOTE SPS debe tener el formato ####-##' using errcode = '22023';
  end if;
  return private.crm_convert(p_lead_id, p_business_line, p_quote_sps);
end $$;
revoke all on function public.crm_convert_lead(uuid, text, text) from public, anon;
grant execute on function public.crm_convert_lead(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Avisos en pantalla (vista crm_alerts): seguimiento vencido, 3 días hábiles y la secuencia de Enviada
-- ---------------------------------------------------------------------------
create or replace view public.crm_alerts with (security_invoker = true) as
select 'lead'::text as entity, l.id, l.code, l.name, l.owner_id, l.stage,
       case when l.next_follow_up < current_date then 'vencido' else 'hoy' end as severity,
       'Seguimiento ' || case when l.next_follow_up < current_date then 'vencido' else 'para hoy' end as title,
       l.next_follow_up as due_date
  from public.leads l
 where l.next_follow_up <= current_date and l.stage not in ('no_calificado', 'deal') and l.deal_id is null
union all
select 'deal', d.id, d.code, d.name, d.owner_id, d.stage,
       case when d.next_follow_up < current_date then 'vencido' else 'hoy' end,
       'Seguimiento ' || case when d.next_follow_up < current_date then 'vencido' else 'para hoy' end,
       d.next_follow_up
  from public.deals d
 where d.next_follow_up <= current_date and d.stage not in ('ganada', 'perdida')
union all
select 'lead', l.id, l.code, l.name, l.owner_id, l.stage, 'regla', 'Más de 2 días en «Por contactar»', l.stage_changed_at::date + 2
  from public.leads l
 where l.stage = 'por_contactar' and l.stage_changed_at < now() - interval '2 days' and l.deal_id is null
union all
select 'deal', d.id, d.code, d.name, d.owner_id, d.stage, 'regla', 'Cotización sin enviar (máx. 3 días hábiles)',
       private.add_business_days(d.stage_changed_at::date, 3)
  from public.deals d
 where d.stage = 'cotizacion_solicitada' and private.add_business_days(d.stage_changed_at::date, 3) < current_date
union all
select 'deal', d.id, d.code, d.name, d.owner_id, d.stage, 'cadencia',
       case m.day
         when 3 then '3 días: WhatsApp o llamada — confirmar que la recibió y si tiene dudas'
         when 7 then 'Semana 1: aportar algo útil — proyecto similar, ficha técnica o disponibilidad en inventario'
         when 21 then 'Semana 3: llamada directa — ¿en qué etapa va el proyecto y para cuándo necesitan el material?'
         when 42 then 'Semana 6: otro valor — material nuevo, fotos del lote o una condición especial'
         else 'Semana 12: mensaje de cierre — «Entiendo que el proyecto tomó otro camino, ¿lo damos por cerrado?»'
       end,
       d.stage_changed_at::date + m.day
  from public.deals d
  cross join lateral (
    select max(x) as day from unnest(array[3, 7, 21, 42, 84]) x where d.stage_changed_at::date + x <= current_date
  ) m
 where d.stage = 'cotizacion_enviada' and m.day is not null
   and not exists (
     select 1 from public.crm_activities a
      where a.deal_id = d.id and a.kind in ('intento', 'respuesta') and a.created_at::date >= d.stage_changed_at::date + m.day);

-- ---------------------------------------------------------------------------
-- 4) Motor de reglas: «sin respuesta en los últimos N días» y días hábiles; marca de automatización
-- ---------------------------------------------------------------------------
create or replace function private.crm_run_rules(p_source text, p_only uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
        continue when r.kind = 'lead' and rec->>'deal_id' is not null;
        v_match := false; v_anchor := null;
        if r.trigger_type = 'tiempo_en_etapa' then
          v_anchor := case when r.kind = 'deal' and t->>'desde' = 'cotizacion'
                           then coalesce((rec->>'quote_sent_at')::timestamptz, (rec->>'stage_changed_at')::timestamptz)
                           else (rec->>'stage_changed_at')::timestamptz end;
          v_match := rec->>'stage' = t->>'stage'
            and case when coalesce((t->>'habiles')::boolean, false)
                     then private.add_business_days(v_anchor::date, greatest(0, coalesce((t->>'days')::int, 0))) < current_date
                     else v_anchor <= now() - make_interval(days => greatest(0, coalesce((t->>'days')::int, 0))) end
            and (nullif(t->>'min_intentos', '') is null or (
                  select count(*) from public.crm_activities x
                   where (x.lead_id = (rec->>'id')::uuid or x.deal_id = (rec->>'id')::uuid) and x.kind = 'intento'
                     and x.created_at >= (rec->>'stage_changed_at')::timestamptz) >= (t->>'min_intentos')::int)
            and (not coalesce((t->>'sin_respuesta')::boolean, false) or not exists (
                  select 1 from public.crm_activities x
                   where (x.lead_id = (rec->>'id')::uuid or x.deal_id = (rec->>'id')::uuid) and x.kind = 'respuesta'
                     and x.created_at >= greatest((rec->>'stage_changed_at')::timestamptz,
                                                  case when nullif(t->>'sin_respuesta_dias', '') is null then '-infinity'::timestamptz
                                                       else now() - make_interval(days => (t->>'sin_respuesta_dias')::int) end)));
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

-- ---------------------------------------------------------------------------
-- 5) Reglas de la hoja (reemplazan a las de la propuesta anterior)
-- ---------------------------------------------------------------------------
-- Antes: «Cotización sin respuesta en 7 días → Sin respuesta». Ahora: Negociación sin respuesta 14 días → regresa a Enviada.
update public.crm_rules set
  name = 'Cot. En Negociación: 14 días sin respuesta → regresa a Cot. Enviada',
  trigger_config = '{"stage":"en_negociacion","days":14,"sin_respuesta":true,"sin_respuesta_dias":14}'::jsonb,
  actions = '[{"type":"mover_etapa","to_stage":"cotizacion_enviada"},{"type":"avisar","to":"vendedor","mensaje":"{nombre} ({codigo}) lleva 14 días sin respuesta: regresó a Cot. Enviada y entra a su secuencia."}]'::jsonb,
  conditions = '[]'::jsonb, is_active = true, updated_at = now()
 where id = 'da5f847b-d700-45fa-9b65-8b4475a8975f';
delete from public.crm_rule_hits where rule_id = 'da5f847b-d700-45fa-9b65-8b4475a8975f';

-- Antes: día 90 en «Sin respuesta». Ahora: secuencia de Enviada; si tras el mensaje de cierre (semana 12) no responde → Perdido.
update public.crm_rules set
  name = 'Cot. Enviada: semana 12 sin respuesta → Deals Perdidos (Sin respuesta)',
  trigger_config = '{"stage":"cotizacion_enviada","days":90,"sin_respuesta":true,"sin_respuesta_dias":6}'::jsonb,
  actions = '[{"type":"mover_etapa","to_stage":"perdida","motivo":"sin_respuesta"}]'::jsonb,
  conditions = '[]'::jsonb, is_active = true, updated_at = now()
 where id = 'ca75437c-b14d-4947-a00c-a2db9fafbe7e';
delete from public.crm_rule_hits where rule_id = 'ca75437c-b14d-4947-a00c-a2db9fafbe7e';

update public.crm_rules set
  name = 'Cot. Solicitada sin enviar en 3 días hábiles',
  trigger_config = '{"stage":"cotizacion_solicitada","days":3,"habiles":true}'::jsonb,
  actions = '[{"type":"avisar","to":"ambos","mensaje":"La cotización de {nombre} ({codigo}) lleva más de 3 días hábiles sin enviarse."}]'::jsonb,
  updated_at = now()
 where id = '69dfabc9-41cb-427b-b921-fded10fbd735';

-- Reglas propias que apuntaban a la etapa que ya no existe: se apagan para revisarlas.
update public.crm_rules set is_active = false, updated_at = now()
 where kind = 'deal' and (trigger_config::text like '%"sin_respuesta"%' and trigger_config->>'stage' = 'sin_respuesta'
        or trigger_config->>'to_stage' = 'sin_respuesta' or trigger_config->>'from_stage' = 'sin_respuesta'
        or actions::text like '%"to_stage": "sin_respuesta"%' or conditions::text like '%"value": "sin_respuesta"%');

-- ---------------------------------------------------------------------------
-- 6) Tablero de Deals: columnas en los cinco bloques de la hoja (de izquierda a derecha).
-- «QUOTE SPS» y «Contacto» ya no son columnas propias: ahora son columnas de fábrica.
-- ---------------------------------------------------------------------------
update public.deals set
  quote_sps = coalesce(quote_sps, case when custom_fields->>'c_quote_sps' ~ '^[0-9]{4}-[0-9]{2}$' then custom_fields->>'c_quote_sps' end),
  contact_name = coalesce(contact_name, nullif(custom_fields->>'c_contacto', '')),
  custom_fields = custom_fields - 'c_quote_sps' - 'c_contacto'
 where custom_fields ? 'c_quote_sps' or custom_fields ? 'c_contacto';
update public.crm_board_settings set
  layout = jsonb_build_object(
    'stages', '[]'::jsonb,
    'custom', coalesce((select jsonb_agg(c) from jsonb_array_elements(layout->'custom') c where c->>'key' not in ('c_quote_sps', 'c_contacto')), '[]'::jsonb),
    'columns', '[]'::jsonb),
  updated_at = now()
 where kind = 'deal';

-- ---------------------------------------------------------------------------
-- 7) Las acciones de una regla («mover de etapa») cuentan como automatización para el guardián de movimientos
-- ---------------------------------------------------------------------------
create or replace function private.crm_rule_apply(r public.crm_rules, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec jsonb; a jsonb; v_tbl text := case r.kind when 'lead' then 'leads' else 'deals' end;
  v_done int := 0; v_errors text[] := '{}'; v_n int; v_val text; v_msg text; v_owner_name text;
  v_prev text := coalesce(current_setting('maya.crm_auto', true), '');
begin
  perform set_config('maya.crm_auto', 'on', true);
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
  perform set_config('maya.crm_auto', v_prev, true);

  if v_done > 0 and exists (select 1 from jsonb_array_elements(r.actions) x where x->>'type' in ('mover_etapa','cambiar_campo','asignar','programar_seguimiento')) then
    insert into public.crm_activities (lead_id, deal_id, kind, content)
    values (case when r.kind = 'lead' then p_id end, case when r.kind = 'deal' then p_id end, 'sistema', 'Automatización: ' || r.name);
  end if;
  return jsonb_build_object('done', v_done, 'errors', to_jsonb(v_errors));
end $$;
