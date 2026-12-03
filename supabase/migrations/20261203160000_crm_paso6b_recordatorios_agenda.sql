-- =============================================================================
-- Paso 6b (ADR-064): recordatorio en la campana 15 minutos antes de una actividad con hora.
-- pg_cron revisa cada 5 minutos; cada actividad avisa una sola vez a su responsable
-- (si se reprograma o se reabre, vuelve a avisar). Solo campana: sin correo (decisión de Adrian).
-- Solo agrega: no cambia ninguna actividad existente.
-- =============================================================================

alter table public.crm_tasks add column if not exists reminded_at timestamptz;
comment on column public.crm_tasks.reminded_at is 'Cuándo se envió el recordatorio de 15 minutos (null = pendiente).';

create index if not exists crm_tasks_reminder_idx on public.crm_tasks (due_date)
  where done_at is null and due_time is not null and reminded_at is null;

create or replace function private.crm_tasks_before()
returns trigger language plpgsql set search_path to '' as $$
begin
  new.updated_at := now();
  -- Reprogramar (o reabrir) vuelve a activar el recordatorio de 15 minutos.
  if tg_op = 'UPDATE' and (new.due_date is distinct from old.due_date or new.due_time is distinct from old.due_time
                           or (old.done_at is not null and new.done_at is null)) then
    new.reminded_at := null;
  end if;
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

create or replace function private.crm_task_reminders()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in
    select t.id, t.title, t.kind, t.due_time, t.owner_id, t.lead_id, t.deal_id, t.ref_label,
           coalesce(d.name, l.name) as record_name
      from public.crm_tasks t
      left join public.deals d on d.id = t.deal_id
      left join public.leads l on l.id = t.lead_id
     where t.done_at is null and t.reminded_at is null and t.due_time is not null and t.owner_id is not null
       and t.due_date between (now() at time zone 'America/Mexico_City')::date - 1 and (now() at time zone 'America/Mexico_City')::date + 1
       and ((t.due_date + t.due_time) at time zone 'America/Mexico_City') between now() and now() + interval '15 minutes'
     for update of t skip locked
  loop
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, email_status)
    values (r.owner_id, 'crm_alerta',
            left('A las ' || to_char(r.due_time, 'HH24:MI') || ': ' || r.title, 200),
            left(concat_ws(' · ', r.record_name, r.ref_label), 500),
            case when r.deal_id is not null then '/crm/deals?deal=' || r.deal_id else '/crm/leads?lead=' || r.lead_id end,
            case when r.deal_id is not null then 'deal' else 'lead' end,
            coalesce(r.deal_id, r.lead_id), 'omitido');
    update public.crm_tasks set reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function private.crm_task_reminders() from public, anon, authenticated;

select cron.unschedule('crm-recordatorios-agenda') where exists (select 1 from cron.job where jobname = 'crm-recordatorios-agenda');
select cron.schedule('crm-recordatorios-agenda', '*/5 * * * *', $$select private.crm_task_reminders()$$);
