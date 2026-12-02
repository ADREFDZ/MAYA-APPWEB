-- CRM: etiquetas con color (como Monday), quién asignó, y agenda de seguimiento tipo Pipedrive.
-- No toca tablas del ERP.

-- 1. Color de cada opción (etiquetas de colores como en Monday)
alter table public.crm_options add column if not exists color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$');

-- Origen (las mismas de Monday). maya_ads y sitio_web conservan su código: los usan WhatsApp y el sitio web.
insert into public.crm_options (list, code, label, position, color) values
  ('origen', 'cartera', 'CARTERA', 1, '#7C7F96'),
  ('origen', 'expo', 'EXPO', 2, '#B57EDC'),
  ('origen', 'instagram', 'INSTAGRAM', 3, '#8E6E5E'),
  ('origen', 'jd_ar', 'JD+AR', 4, '#FF7B4D'),
  ('origen', 'obra', 'OBRA', 5, '#FFCB00'),
  ('origen', 'prospeccion', 'PROSPECCIÓN', 6, '#6EA2F7'),
  ('origen', 'walk_in', 'WALK IN', 7, '#2E9E6A'),
  ('origen', 'maya_ig_seguidor', 'MAYA | IG SEGUIDOR', 8, '#175A63'),
  ('origen', 'maya_linkedin', 'MAYA | LINKEDIN', 9, '#A1E3F6'),
  ('origen', 'maya_reasignado', 'MAYA | REASIGNADO', 10, '#4ECCC6'),
  ('origen', 'sitio_web', 'MAYA | SITIO WEB', 11, '#216EDF'),
  ('origen', 'maya_ads', 'MAYA | WhatsApp Business', 12, '#00C875')
on conflict (list, code) do update set label = excluded.label, position = excluded.position, color = excluded.color, is_active = true;
update public.crm_options set is_active = false where list = 'origen' and code = 'recomendacion';

-- Línea de negocio
insert into public.crm_options (list, code, label, position, color) values
  ('linea_negocio', 'griferia', 'Grifería', 1, '#579BFC'),
  ('linea_negocio', 'madera', 'Madera', 2, '#9D6B53'),
  ('linea_negocio', 'mixto', 'Mixto', 3, '#9D99B9'),
  ('linea_negocio', 'otro', 'Otro', 4, '#C4C4C4'),
  ('linea_negocio', 'closet', 'Pianca - Closets', 5, '#784BD1'),
  ('linea_negocio', 'piedra_natural', 'Piedra natural', 6, '#2E8B57'),
  ('linea_negocio', 'porcelanato', 'Porcelanato', 7, '#FDAB3D')
on conflict (list, code) do update set label = excluded.label, position = excluded.position, color = excluded.color, is_active = true;
update public.crm_options set is_active = false where list = 'linea_negocio' and code = 'sps_wpc';

-- Pronóstico (los códigos se conservan; cambia lo que se ve)
insert into public.crm_options (list, code, label, position, color) values
  ('pronostico', 'compromiso_pago', 'Commit', 1, '#00C875'),
  ('pronostico', 'probable', 'Probably', 2, '#FDAB3D'),
  ('pronostico', 'sin_pronostico', 'Sin pronóstico', 3, '#C4C4C4')
on conflict (list, code) do update set label = excluded.label, position = excluded.position, color = excluded.color, is_active = true;
update public.crm_options set is_active = false where list = 'pronostico' and code not in ('compromiso_pago', 'probable', 'sin_pronostico');

-- Negocio, tipo de proyecto y % anticipo
insert into public.crm_options (list, code, label, position, color) values
  ('negocio', 'retail', 'Retail', 1, '#FF5AC4'),
  ('negocio', 'proyectos', 'Proyectos', 2, '#216EDF'),
  ('tipo_proyecto', 'por_definir', 'Por definir', 1, '#C4C4C4'),
  ('tipo_proyecto', 'stock', 'Stock', 2, '#00C875'),
  ('tipo_proyecto', 'origen', 'Origen', 3, '#579BFC'),
  ('tipo_proyecto', 'revisar', 'Revisar', 4, '#E2445C'),
  ('anticipo', 'p100', '100%', 1, '#037F4C'),
  ('anticipo', 'p70', '70%', 2, '#00C875'),
  ('anticipo', 'p60', '60%', 3, '#9CD326'),
  ('anticipo', 'p50', '50%', 4, '#FDAB3D'),
  ('anticipo', 'revisar', 'Revisar', 5, '#E2445C')
on conflict (list, code) do update set label = excluded.label, position = excluded.position, color = excluded.color, is_active = true;

-- 2. Quién asignó el lead (junto a «Fecha de asignación», como el ícono de persona de Monday)
alter table public.leads add column if not exists assigned_by uuid references public.profiles(id) on delete set null;
create index if not exists leads_assigned_by_idx on public.leads(assigned_by);

create or replace function private.crm_monday_dates()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_table_name = 'leads' then
    if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
      new.assigned_at := now();
      new.assigned_by := coalesce(auth.uid(), new.created_by);
    end if;
  else
    if new.stage in ('ganada', 'perdida') then
      if tg_op = 'INSERT' or old.stage is distinct from new.stage then
        new.closed_at := current_date;
      end if;
    elsif tg_op = 'UPDATE' and old.stage in ('ganada', 'perdida') then
      new.closed_at := null;
    end if;
  end if;
  return new;
end $$;

-- 3. Agenda: actividades agendadas (llamada, WhatsApp, reunión, visita, correo, tarea)
create table if not exists public.crm_tasks (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id) on delete cascade,
  deal_id uuid references public.deals(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete set null,
  kind text not null default 'llamada' check (kind in ('llamada', 'whatsapp', 'reunion', 'visita', 'correo', 'tarea')),
  title text not null check (char_length(trim(title)) between 1 and 160),
  due_date date not null,
  due_time time,
  notes text check (char_length(notes) <= 2000),
  done_at timestamptz,
  done_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  check ((lead_id is not null) <> (deal_id is not null))
);
create index if not exists crm_tasks_open_idx on public.crm_tasks(due_date) where done_at is null;
create index if not exists crm_tasks_lead_idx on public.crm_tasks(lead_id);
create index if not exists crm_tasks_deal_idx on public.crm_tasks(deal_id);
create index if not exists crm_tasks_owner_idx on public.crm_tasks(owner_id);
create index if not exists crm_tasks_done_by_idx on public.crm_tasks(done_by);
create index if not exists crm_tasks_created_by_idx on public.crm_tasks(created_by);
comment on table public.crm_tasks is 'Agenda del CRM: próximos pasos con fecha y hora por lead o deal. La fecha más próxima abierta se copia a next_follow_up.';

-- Mismos permisos que el lead o deal al que pertenece.
create or replace function private.crm_can_edit_record(p_lead uuid, p_deal uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select case
    when p_deal is not null then private.can_update_deal(p_deal)
    else exists (
      select 1 from public.leads l where l.id = p_lead and (
        (select private.has_permission('crm.deals.update_all'))
        or (l.owner_id = (select auth.uid()) and (select private.has_permission('crm.deals.update_own')))
      )
    )
  end
$$;

alter table public.crm_tasks enable row level security;
drop policy if exists crm_tasks_select on public.crm_tasks;
create policy crm_tasks_select on public.crm_tasks for select to authenticated using (
  (lead_id is not null and exists (select 1 from public.leads l where l.id = lead_id))
  or (deal_id is not null and exists (select 1 from public.deals d where d.id = deal_id))
);
drop policy if exists crm_tasks_insert on public.crm_tasks;
create policy crm_tasks_insert on public.crm_tasks for insert to authenticated with check (private.crm_can_edit_record(lead_id, deal_id));
drop policy if exists crm_tasks_update on public.crm_tasks;
create policy crm_tasks_update on public.crm_tasks for update to authenticated
  using (private.crm_can_edit_record(lead_id, deal_id)) with check (private.crm_can_edit_record(lead_id, deal_id));
drop policy if exists crm_tasks_delete on public.crm_tasks;
create policy crm_tasks_delete on public.crm_tasks for delete to authenticated using (private.crm_can_edit_record(lead_id, deal_id));
grant select, insert, update, delete on public.crm_tasks to authenticated;

-- Al cambiar la agenda: fecha más próxima abierta → next_follow_up del registro; al terminar, queda en la bitácora.
create or replace function private.crm_tasks_after()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  r public.crm_tasks%rowtype;
  v_next date;
  v_label text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  select min(due_date) into v_next from public.crm_tasks
   where done_at is null and lead_id is not distinct from r.lead_id and deal_id is not distinct from r.deal_id;
  if v_next is not null then
    if r.lead_id is not null then
      update public.leads set next_follow_up = v_next where id = r.lead_id and next_follow_up is distinct from v_next;
    else
      update public.deals set next_follow_up = v_next where id = r.deal_id and next_follow_up is distinct from v_next and stage not in ('ganada', 'perdida');
    end if;
  end if;

  if tg_op = 'UPDATE' and old.done_at is null and new.done_at is not null then
    v_label := case new.kind when 'llamada' then 'Llamada' when 'whatsapp' then 'WhatsApp' when 'reunion' then 'Reunión'
                             when 'visita' then 'Visita' when 'correo' then 'Correo' else 'Tarea' end;
    insert into public.crm_activities (lead_id, deal_id, kind, content, created_by)
    values (new.lead_id, new.deal_id, 'sistema', v_label || ' hecha: ' || new.title || coalesce(E'\n' || nullif(new.notes, ''), ''), auth.uid());
  end if;

  begin
    perform realtime.broadcast_changes('crm:tasks:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    if r.owner_id is not null then
      perform realtime.broadcast_changes('crm:tasks:owner:' || r.owner_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists crm_tasks_after on public.crm_tasks;
create trigger crm_tasks_after after insert or update or delete on public.crm_tasks
  for each row execute function private.crm_tasks_after();

create or replace function private.crm_tasks_before()
returns trigger language plpgsql set search_path to '' as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    if new.owner_id is null then
      new.owner_id := coalesce(
        (select owner_id from public.leads where id = new.lead_id),
        (select owner_id from public.deals where id = new.deal_id),
        auth.uid());
    end if;
  end if;
  if new.done_at is not null and (tg_op = 'INSERT' or old.done_at is null) then
    new.done_by := coalesce(auth.uid(), new.done_by);
  elsif new.done_at is null then
    new.done_by := null;
  end if;
  return new;
end $$;
drop trigger if exists crm_tasks_before on public.crm_tasks;
create trigger crm_tasks_before before insert or update on public.crm_tasks
  for each row execute function private.crm_tasks_before();

drop trigger if exists crm_tasks_audit on public.crm_tasks;
create trigger crm_tasks_audit after insert or update or delete on public.crm_tasks
  for each row execute function private.audit_row();

-- Tiempo real de la agenda: mismos permisos que leads y deals.
drop policy if exists maya_realtime_crm_tasks_read on realtime.messages;
create policy maya_realtime_crm_tasks_read on realtime.messages for select to authenticated using (
  extension = 'broadcast' and (
    ((select realtime.topic()) = 'crm:tasks:all' and (select private.has_permission('crm.deals.read')))
    or ((select realtime.topic()) = 'crm:tasks:owner:' || (select auth.uid())::text and (select private.has_permission('crm.deals.read_own')))
  )
);
