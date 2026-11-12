-- MAYA Systems · CRM: Leads y Deals según «CRM - Propuesta.xlsx» (ADR-016, 6 nov 2026)
--
-- Leads:  1 Por contactar → 2 Contactado sin respuesta → 3 Contactado con respuesta
--         → 4.1 Calificado / 4.2 No calificado → 5 Deal
-- Deals:  1 Cotización solicitada → 2 Cotización enviada → 3 Sin respuesta
--         → 4 En negociación → 5 Ganada / 6 Perdida      (valor en MXN sin IVA)
--
-- Seguimiento: próximo seguimiento automático por etapa, alertas (vista crm_alerts)
-- y automatizaciones diarias (private.crm_run_automations, programada con pg_cron).

-- ---------------------------------------------------------------------------
-- 1) Catálogos editables (origen, tipo de cliente, motivos, línea, pronóstico)
-- ---------------------------------------------------------------------------
create table if not exists public.crm_options (
  id uuid primary key default gen_random_uuid(),
  list text not null check (list in ('origen','tipo_cliente','motivo_no_calificado','linea_negocio','pronostico','motivo_perdida')),
  code text not null check (code ~ '^[a-z0-9_]{2,40}$'),
  label text not null check (char_length(label) between 1 and 60),
  position integer not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  unique (list, code)
);
create index if not exists crm_options_updated_by_idx on public.crm_options(updated_by);
comment on table public.crm_options is 'Listas del CRM editables por el administrador. code es fijo (lo usan las reglas); label se puede renombrar.';

insert into public.crm_options (list, code, label, position) values
  ('origen','maya_ads','MAYA ADS',1),('origen','jd_ar','JD + AR',2),('origen','cartera','Cartera',3),
  ('origen','prospeccion','Prospección',4),('origen','expo','EXPO',5),('origen','walk_in','Walk In',6),
  ('origen','recomendacion','Recomendación',7),
  ('tipo_cliente','arquitecto','Arquitecto',1),('tipo_cliente','interiorista','Interiorista',2),
  ('tipo_cliente','desarrollador','Desarrollador',3),('tipo_cliente','marmolero','Marmolero',4),
  ('tipo_cliente','cliente_final','Cliente final',5),('tipo_cliente','comercializadora','Comercializadora',6),
  ('tipo_cliente','otro','Otro',7),
  ('motivo_no_calificado','no_usa_productos','No usa nuestros productos',1),
  ('motivo_no_calificado','fuera_cobertura','Fuera de cobertura',2),
  ('motivo_no_calificado','proyecto_terminado','Proyecto terminado o cancelado',3),
  ('motivo_no_calificado','sin_respuesta','Sin respuesta',4),
  ('motivo_no_calificado','no_localizable','No localizable',5),
  ('motivo_no_calificado','no_contactar','Pidió no ser contactado',6),
  ('motivo_no_calificado','otro','Otro',7),
  ('linea_negocio','piedra_natural','Piedra natural',1),('linea_negocio','porcelanato','Porcelanato',2),
  ('linea_negocio','madera','Madera',3),('linea_negocio','griferia','Grifería',4),('linea_negocio','closet','Closet',5),
  ('pronostico','sin_pronostico','Sin pronóstico',1),('pronostico','probable','Probable',2),
  ('pronostico','compromiso_pago','Compromiso de pago',3),
  ('motivo_perdida','precio','Precio',1),('motivo_perdida','tiempo_entrega','Tiempo de entrega',2),
  ('motivo_perdida','otro_proveedor','Compró a otro proveedor',3),('motivo_perdida','sin_respuesta','Sin respuesta',4),
  ('motivo_perdida','proyecto_cancelado','Proyecto cancelado o pospuesto',5),('motivo_perdida','otro','Otro',6)
on conflict (list, code) do nothing;

-- ---------------------------------------------------------------------------
-- 2) Leads y Deals
-- ---------------------------------------------------------------------------
create sequence if not exists public.lead_code_seq;
create sequence if not exists public.deal_code_seq;

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('LEAD-' || lpad(nextval('public.lead_code_seq')::text, 6, '0')),
  name text not null check (char_length(trim(name)) between 2 and 200),       -- EMPRESA / NOMBRE (CONTACTO) / PROYECTO
  stage text not null default 'por_contactar'
    check (stage in ('por_contactar','contactado_sin_respuesta','contactado_con_respuesta','calificado','no_calificado','deal')),
  stage_changed_at timestamptz not null default now(),
  next_follow_up date,
  owner_id uuid references public.profiles(id) on delete set null,
  origin text not null,
  client_type text,
  location text not null default '',
  whatsapp_e164 text check (whatsapp_e164 is null or whatsapp_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email text,
  instagram text,
  quote_sps text,
  disqualify_reason text,
  comments text not null default '',
  deal_id uuid,
  source_request_id uuid references public.whatsapp_requests(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint leads_disqualify_ck check (stage <> 'no_calificado' or disqualify_reason is not null)
);
create index if not exists leads_stage_idx on public.leads(stage);
create index if not exists leads_owner_idx on public.leads(owner_id);
create index if not exists leads_follow_up_idx on public.leads(next_follow_up);
create index if not exists leads_deal_idx on public.leads(deal_id);
create index if not exists leads_request_idx on public.leads(source_request_id);
create index if not exists leads_created_by_idx on public.leads(created_by);
create index if not exists leads_updated_by_idx on public.leads(updated_by);
comment on table public.leads is 'Leads del CRM (propuesta 6 nov 2026). Etapa 5 = convertido en Deal.';

create table if not exists public.deals (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('DEAL-' || lpad(nextval('public.deal_code_seq')::text, 6, '0')),
  lead_id uuid unique references public.leads(id) on delete set null,
  name text not null check (char_length(trim(name)) between 2 and 200),
  stage text not null default 'cotizacion_solicitada'
    check (stage in ('cotizacion_solicitada','cotizacion_enviada','sin_respuesta','en_negociacion','ganada','perdida')),
  stage_changed_at timestamptz not null default now(),
  next_follow_up date,
  owner_id uuid references public.profiles(id) on delete set null,
  business_line text,
  value_mxn numeric(14,2) check (value_mxn is null or value_mxn >= 0),          -- MXN sin IVA
  expected_close date,
  forecast text,
  samples boolean not null default false,
  quote_sps text,
  amount_paid numeric(14,2) check (amount_paid is null or amount_paid >= 0),
  so_sps text,
  loss_reason text,
  quote_sent_at timestamptz,
  comments text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint deals_loss_ck check (stage <> 'perdida' or loss_reason is not null)
);
create index if not exists deals_stage_idx on public.deals(stage);
create index if not exists deals_owner_idx on public.deals(owner_id);
create index if not exists deals_follow_up_idx on public.deals(next_follow_up);
create index if not exists deals_created_by_idx on public.deals(created_by);
create index if not exists deals_updated_by_idx on public.deals(updated_by);
comment on table public.deals is 'Deals del CRM: cotizaciones y negociaciones. value_mxn sin IVA.';

do $$ begin
  alter table public.leads add constraint leads_deal_fk foreign key (deal_id) references public.deals(id) on delete set null;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.whatsapp_requests add constraint whatsapp_requests_lead_fk foreign key (lead_id) references public.leads(id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists whatsapp_requests_lead_idx on public.whatsapp_requests(lead_id);

-- Bitácora: intentos de contacto, respuestas, notas y cambios automáticos
create table if not exists public.crm_activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id) on delete cascade,
  deal_id uuid references public.deals(id) on delete cascade,
  kind text not null check (kind in ('intento','respuesta','nota','etapa','sistema')),
  channel text check (channel is null or channel in ('whatsapp','llamada','correo','visita','otro')),
  content text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint crm_activities_target_ck check ((lead_id is not null) <> (deal_id is not null))
);
create index if not exists crm_activities_lead_idx on public.crm_activities(lead_id, created_at desc);
create index if not exists crm_activities_deal_idx on public.crm_activities(deal_id, created_at desc);
create index if not exists crm_activities_created_by_idx on public.crm_activities(created_by);

-- ---------------------------------------------------------------------------
-- 3) Reglas de seguimiento (propuesta, hoja L ESTATUS / D ESTATUS)
-- ---------------------------------------------------------------------------
-- Suma días hábiles (lunes a viernes) a una fecha
create or replace function private.add_business_days(p_from date, p_days integer)
returns date language plpgsql immutable set search_path = '' as $$
declare d date := p_from; n integer := 0;
begin
  while n < p_days loop
    d := d + 1;
    if extract(isodow from d) < 6 then n := n + 1; end if;
  end loop;
  return d;
end $$;

-- Próximo seguimiento sugerido al entrar a cada etapa
create or replace function private.crm_default_follow_up(p_kind text, p_stage text, p_from date)
returns date language sql immutable set search_path = '' as $$
  select case p_kind || ':' || p_stage
    when 'lead:por_contactar'              then p_from + 2      -- máx. 2 días sin primer mensaje
    when 'lead:contactado_sin_respuesta'   then p_from + 4      -- 3 intentos en 2 semanas
    when 'lead:contactado_con_respuesta'   then p_from + 7      -- cada semana por 3 semanas
    when 'lead:calificado'                 then p_from + 30     -- cada mes hasta cotización
    when 'deal:cotizacion_solicitada'      then private.add_business_days(p_from, 2)   -- enviar en ≤2 días hábiles
    when 'deal:cotizacion_enviada'         then p_from + 7      -- 7 días sin respuesta → Sin respuesta
    when 'deal:sin_respuesta'              then p_from + 7      -- cadencia día 7/14/30/60/90
    when 'deal:en_negociacion'             then private.add_business_days(p_from, 3)   -- cada 2–3 días hábiles
    else null
  end
$$;

create or replace function private.crm_before_write()
returns trigger language plpgsql set search_path = '' as $$
declare v_kind text := case tg_table_name when 'leads' then 'lead' else 'deal' end;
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
      new.stage_changed_at := now();
      -- Al cambiar de etapa se recalcula el seguimiento (si no lo cambiaron a mano en la misma edición)
      if new.next_follow_up is not distinct from old.next_follow_up then
        new.next_follow_up := private.crm_default_follow_up(v_kind, new.stage, current_date);
      end if;
    end if;
  end if;
  if tg_table_name = 'deals' then
    if new.stage = 'cotizacion_enviada' and new.quote_sent_at is null then
      new.quote_sent_at := now();
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;

-- Registra los cambios de etapa en la bitácora
create or replace function private.crm_after_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.stage is distinct from old.stage then
    if tg_table_name = 'leads' then
      insert into public.crm_activities (lead_id, kind, content, created_by)
      values (new.id, 'etapa', old.stage || ' → ' || new.stage, auth.uid());
    else
      insert into public.crm_activities (deal_id, kind, content, created_by)
      values (new.id, 'etapa', old.stage || ' → ' || new.stage, auth.uid());
    end if;
  end if;
  return null;
end $$;

-- Un intento de contacto mueve el próximo seguimiento según la etapa
create or replace function private.crm_after_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'intento' and new.lead_id is not null then
    update public.leads set next_follow_up = private.crm_default_follow_up('lead', stage, current_date)
     where id = new.lead_id and stage in ('por_contactar','contactado_sin_respuesta','contactado_con_respuesta','calificado');
  elsif new.kind = 'intento' and new.deal_id is not null then
    update public.deals set next_follow_up = private.crm_default_follow_up('deal', stage, current_date)
     where id = new.deal_id and stage in ('cotizacion_solicitada','cotizacion_enviada','sin_respuesta','en_negociacion');
  end if;
  return null;
end $$;

create or replace trigger leads_before before insert or update on public.leads for each row execute function private.crm_before_write();
create or replace trigger leads_after after update on public.leads for each row execute function private.crm_after_write();
create or replace trigger leads_audit after insert or update or delete on public.leads for each row execute function private.audit_row();
create or replace trigger deals_before before insert or update on public.deals for each row execute function private.crm_before_write();
create or replace trigger deals_after after update on public.deals for each row execute function private.crm_after_write();
create or replace trigger deals_audit after insert or update or delete on public.deals for each row execute function private.audit_row();
create or replace trigger crm_activities_after after insert on public.crm_activities for each row execute function private.crm_after_activity();

-- ---------------------------------------------------------------------------
-- 4) Convertir lead en Deal (explícito, idempotente y auditable)
-- ---------------------------------------------------------------------------
-- Bitácora de sistema (las personas solo registran intento/respuesta/nota)
create or replace function private.crm_log(p_lead uuid, p_deal uuid, p_content text)
returns void language sql security definer set search_path = '' as $$
  insert into public.crm_activities (lead_id, deal_id, kind, content, created_by)
  values (p_lead, p_deal, 'sistema', p_content, auth.uid())
$$;
revoke all on function private.crm_log(uuid, uuid, text) from public;
grant execute on function private.crm_log(uuid, uuid, text) to authenticated;  -- esquema private no se expone por la API

create or replace function public.crm_convert_lead(p_lead_id uuid, p_business_line text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_lead public.leads%rowtype; v_deal uuid;
begin
  select * into v_lead from public.leads where id = p_lead_id for update;
  if not found then raise exception 'Lead no encontrado o sin permiso' using errcode = '42501'; end if;
  if v_lead.deal_id is not null then return v_lead.deal_id; end if;           -- ya convertido
  if v_lead.stage = 'no_calificado' then raise exception 'Un lead no calificado no se convierte' using errcode = '22023'; end if;

  insert into public.deals (lead_id, name, owner_id, business_line, quote_sps, comments)
  values (v_lead.id, v_lead.name, v_lead.owner_id, nullif(p_business_line, ''), v_lead.quote_sps, '')
  returning id into v_deal;

  update public.leads set stage = 'deal', deal_id = v_deal, next_follow_up = null where id = v_lead.id;
  perform private.crm_log(v_lead.id, null, 'Convertido en Deal');
  perform private.crm_log(null, v_deal, 'Creado desde el lead ' || v_lead.code);
  return v_deal;
end $$;
grant execute on function public.crm_convert_lead(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Automatizaciones diarias
-- ---------------------------------------------------------------------------
create or replace function private.crm_run_automations()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n1 int; n2 int; n3 int; n4 int;
begin
  -- a) Deal: cotización enviada sin respuesta 7 días → Sin respuesta
  with moved as (
    update public.deals d set stage = 'sin_respuesta'
     where d.stage = 'cotizacion_enviada' and coalesce(d.quote_sent_at, d.stage_changed_at) <= now() - interval '7 days'
       and not exists (select 1 from public.crm_activities a where a.deal_id = d.id and a.kind = 'respuesta' and a.created_at > d.stage_changed_at)
    returning d.id)
  insert into public.crm_activities (deal_id, kind, content) select id, 'sistema', 'Automático: 7 días sin respuesta a la cotización' from moved;
  get diagnostics n1 = row_count;

  -- b) Lead: 3 intentos en 2 semanas sin respuesta → No calificado (Sin respuesta)
  with moved as (
    update public.leads l set stage = 'no_calificado', disqualify_reason = 'sin_respuesta'
     where l.stage = 'contactado_sin_respuesta' and l.stage_changed_at <= now() - interval '14 days'
       and (select count(*) from public.crm_activities a where a.lead_id = l.id and a.kind = 'intento' and a.created_at >= l.stage_changed_at) >= 3
       and not exists (select 1 from public.crm_activities a where a.lead_id = l.id and a.kind = 'respuesta' and a.created_at >= l.stage_changed_at)
    returning l.id)
  insert into public.crm_activities (lead_id, kind, content) select id, 'sistema', 'Automático: 3 intentos en 2 semanas sin respuesta' from moved;
  get diagnostics n2 = row_count;

  -- c) Lead: 3 semanas en «Contactado con respuesta» sin respuesta clara → No calificado (Sin respuesta)
  with moved as (
    update public.leads l set stage = 'no_calificado', disqualify_reason = 'sin_respuesta'
     where l.stage = 'contactado_con_respuesta' and l.stage_changed_at <= now() - interval '21 days'
       and (select count(*) from public.crm_activities a where a.lead_id = l.id and a.kind = 'intento' and a.created_at >= l.stage_changed_at) >= 3
       and not exists (select 1 from public.crm_activities a where a.lead_id = l.id and a.kind = 'respuesta' and a.created_at >= l.stage_changed_at)
    returning l.id)
  insert into public.crm_activities (lead_id, kind, content) select id, 'sistema', 'Automático: 3 semanas sin respuesta clara' from moved;
  get diagnostics n3 = row_count;

  -- d) Deal: día 90 desde la cotización sin respuesta → Perdida (Sin respuesta)
  with moved as (
    update public.deals d set stage = 'perdida', loss_reason = 'sin_respuesta'
     where d.stage = 'sin_respuesta' and coalesce(d.quote_sent_at, d.stage_changed_at) <= now() - interval '90 days'
       and not exists (select 1 from public.crm_activities a where a.deal_id = d.id and a.kind = 'respuesta' and a.created_at >= d.stage_changed_at)
    returning d.id)
  insert into public.crm_activities (deal_id, kind, content) select id, 'sistema', 'Automático: 90 días sin respuesta' from moved;
  get diagnostics n4 = row_count;

  return jsonb_build_object('deals_sin_respuesta', n1, 'leads_3_intentos', n2, 'leads_3_semanas', n3, 'deals_perdidos_90', n4, 'ejecutado', now());
end $$;
revoke all on function private.crm_run_automations() from public;

-- ---------------------------------------------------------------------------
-- 6) Alertas (vista con los permisos de quien consulta)
-- ---------------------------------------------------------------------------
create or replace view public.crm_alerts with (security_invoker = true) as
  -- Seguimiento vencido o de hoy
  select 'lead'::text as entity, l.id, l.code, l.name, l.owner_id, l.stage,
         case when l.next_follow_up < current_date then 'vencido' else 'hoy' end as severity,
         'Seguimiento ' || case when l.next_follow_up < current_date then 'vencido' else 'para hoy' end as title,
         l.next_follow_up as due_date
    from public.leads l
   where l.next_follow_up <= current_date and l.stage not in ('no_calificado','deal')
  union all
  select 'deal', d.id, d.code, d.name, d.owner_id, d.stage,
         case when d.next_follow_up < current_date then 'vencido' else 'hoy' end,
         'Seguimiento ' || case when d.next_follow_up < current_date then 'vencido' else 'para hoy' end,
         d.next_follow_up
    from public.deals d
   where d.next_follow_up <= current_date and d.stage not in ('ganada','perdida')
  union all
  -- Por contactar más de 2 días
  select 'lead', l.id, l.code, l.name, l.owner_id, l.stage, 'regla',
         'Más de 2 días en «Por contactar»', (l.stage_changed_at::date + 2)
    from public.leads l
   where l.stage = 'por_contactar' and l.stage_changed_at < now() - interval '2 days'
  union all
  -- Cotización solicitada sin enviar en 2 días hábiles
  select 'deal', d.id, d.code, d.name, d.owner_id, d.stage, 'regla',
         'Cotización sin enviar (máx. 2 días hábiles)', private.add_business_days(d.stage_changed_at::date, 2)
    from public.deals d
   where d.stage = 'cotizacion_solicitada' and private.add_business_days(d.stage_changed_at::date, 2) < current_date
  union all
  -- Cadencia de «Sin respuesta»: día 7, 14, 30, 60 y 90 desde la cotización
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
comment on view public.crm_alerts is 'Alertas de seguimiento del CRM según la propuesta; respeta los permisos de quien consulta.';

-- ---------------------------------------------------------------------------
-- 7) Permisos (RLS): vendedor ve y edita lo suyo; gerencia/dirección todo
-- ---------------------------------------------------------------------------
alter table public.crm_options enable row level security;
alter table public.leads enable row level security;
alter table public.deals enable row level security;
alter table public.crm_activities enable row level security;
revoke all on public.leads, public.deals, public.crm_activities, public.crm_options from anon;

do $$ begin if not exists (select 1 from pg_policies where schemaname='public' and tablename='crm_options') then
create policy crm_options_select on public.crm_options for select to authenticated using (true);
create policy crm_options_write on public.crm_options for insert to authenticated with check ((select private.has_permission('crm.config.manage')));
create policy crm_options_update on public.crm_options for update to authenticated
  using ((select private.has_permission('crm.config.manage'))) with check ((select private.has_permission('crm.config.manage')));
end if; end $$;

do $$
declare t text;
begin
  foreach t in array array['leads','deals'] loop
    continue when exists (select 1 from pg_policies where schemaname = 'public' and tablename = t);
    execute format($p$create policy %I on public.%I for select to authenticated using (
      (select private.has_permission('crm.deals.read'))
      or (owner_id = (select auth.uid()) and (select private.has_permission('crm.deals.read_own'))))$p$, t||'_select', t);
    execute format($p$create policy %I on public.%I for insert to authenticated with check (
      (select private.has_permission('crm.deals.update_all'))
      or ((select private.has_permission('crm.deals.create')) and (owner_id = (select auth.uid()) or (select private.has_permission('crm.deals.read')))))$p$, t||'_insert', t);
    execute format($p$create policy %I on public.%I for update to authenticated
      using ((select private.has_permission('crm.deals.update_all')) or (owner_id = (select auth.uid()) and (select private.has_permission('crm.deals.update_own'))))
      with check ((select private.has_permission('crm.deals.update_all')) or (owner_id = (select auth.uid()) and (select private.has_permission('crm.deals.update_own'))))$p$, t||'_update', t);
    execute format($p$create policy %I on public.%I for delete to authenticated using ((select private.has_permission('crm.deals.delete')))$p$, t||'_delete', t);
  end loop;
end $$;

do $$ begin if not exists (select 1 from pg_policies where schemaname='public' and tablename='crm_activities') then
create policy crm_activities_select on public.crm_activities for select to authenticated using (
  (lead_id is not null and exists (select 1 from public.leads l where l.id = crm_activities.lead_id))
  or (deal_id is not null and exists (select 1 from public.deals d where d.id = crm_activities.deal_id)));
create policy crm_activities_insert on public.crm_activities for insert to authenticated with check (
  created_by = (select auth.uid()) and kind in ('intento','respuesta','nota')
  and ((lead_id is not null and exists (select 1 from public.leads l where l.id = crm_activities.lead_id))
    or (deal_id is not null and exists (select 1 from public.deals d where d.id = crm_activities.deal_id))));
end if; end $$;
