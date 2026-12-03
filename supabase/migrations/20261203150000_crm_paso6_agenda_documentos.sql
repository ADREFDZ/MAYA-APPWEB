-- =============================================================================
-- Paso 6 (ADR-063): agenda en todo. Una actividad del deal puede quedar ligada a un
-- documento del ERP (cotización, pedido o remisión) para agendarla desde ahí y verla
-- con su etiqueta en la Agenda. La actividad sigue siendo del deal (mismos permisos,
-- mismo próximo seguimiento). Aquí solo lo del CRM: columnas y nota al marcar hecha.
-- Solo agrega: no cambia ninguna actividad existente.
-- =============================================================================

alter table public.crm_tasks
  add column if not exists ref_type text,
  add column if not exists ref_id uuid,
  add column if not exists ref_label text,
  add column if not exists auto_key text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crm_tasks_ref_type_check') then
    alter table public.crm_tasks add constraint crm_tasks_ref_type_check
      check (ref_type is null or ref_type in ('cotizacion', 'pedido', 'remision'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_tasks_ref_pair_check') then
    alter table public.crm_tasks add constraint crm_tasks_ref_pair_check
      check ((ref_type is null) = (ref_id is null));
  end if;
end $$;

-- Una sola actividad automática abierta por motivo (p. ej. «anticipo:<pedido>», «vence:<cotización>»).
create unique index if not exists crm_tasks_auto_key_open_uq on public.crm_tasks (auto_key)
  where auto_key is not null and done_at is null;
create index if not exists crm_tasks_ref_idx on public.crm_tasks (ref_id) where ref_id is not null;

comment on column public.crm_tasks.ref_type is 'Documento del ERP ligado: cotizacion, pedido o remision.';
comment on column public.crm_tasks.ref_id is 'Id del documento ligado (validado contra el deal por el ERP).';
comment on column public.crm_tasks.ref_label is 'Etiqueta del documento para mostrar («Pedido 9006», «Cotización 9011-1»).';
comment on column public.crm_tasks.auto_key is 'Actividades que crea el sistema: motivo único; se borran solas cuando ya no aplican.';

-- Al marcar hecha, la nota del historial dice de qué documento era.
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
    values (new.lead_id, new.deal_id, 'sistema',
            v_label || ' hecha: ' || new.title
            || case when new.ref_label is not null and position(new.ref_label in new.title) = 0 then ' · ' || new.ref_label else '' end
            || coalesce(E'\n' || nullif(new.notes, ''), ''), auth.uid());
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
