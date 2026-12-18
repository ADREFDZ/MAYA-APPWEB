-- Mis pendientes (ADR-119): tareas que una persona le asigna a otra desde un documento (OC, SIPL, pedido,
-- cliente o proveedor), como «Task» de SPS, pero ligadas a su documento y con su bandeja.
--
-- * Un pendiente tiene responsable, fecha (y hora opcional), seguidores, nota y el documento al que pertenece.
-- * Lo ven el responsable, quien lo creó, sus seguidores y quien tiene «tasks.read_all» (Dirección y Administración).
-- * Solo se crea sobre un documento que la persona puede ver; el nombre del documento lo pone la base.
-- * Se cierra con «hecho» (con comentario opcional), se pospone o se cancela; nunca se borra.
-- * Avisos (campanita y, si administración lo prende, correo): al asignar, al terminarlo (a quien lo creó) y cada
--   mañana los de hoy y los vencidos (al responsable).
-- * Tiempo real: cada cambio llega a user:<id>:tasks del responsable, de quien lo creó y de los seguidores.
-- Las actividades de la Agenda del CRM siguen en crm_tasks; la pantalla «Mis pendientes» las junta con estos.

-- ------------------------------------------------------------------ permisos
insert into public.permissions (code, description) values
  ('tasks.read_all', 'Ver los pendientes de todas las personas')
on conflict (code) do nothing;
insert into public.role_permissions (role_id, permission_code)
select r.id, 'tasks.read_all' from public.roles r where r.code in ('direccion', 'admin_sistema')
on conflict do nothing;

-- ------------------------------------------------------------------ tablas
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'tarea' check (kind in ('tarea', 'llamada', 'visita')),
  title text not null check (char_length(trim(title)) between 1 and 160),
  notes text check (char_length(notes) <= 2000),
  due_date date not null,
  due_time time,
  assignee_id uuid not null references public.profiles (id),
  doc_type text not null check (doc_type in ('oc', 'sipl', 'pedido', 'cliente', 'proveedor')),
  doc_id uuid not null,
  doc_label text not null check (char_length(doc_label) <= 200),
  status text not null default 'abierta' check (status in ('abierta', 'hecha', 'cancelada')),
  done_at timestamptz,
  done_by uuid references public.profiles (id),
  done_note text check (char_length(done_note) <= 1000),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  reminded_on date,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.tasks is 'Pendientes asignados desde un documento del ERP (Mis pendientes, ADR-119). Se cierran, no se borran.';
create index if not exists tasks_assignee_open_idx on public.tasks (assignee_id, due_date) where status = 'abierta';
create index if not exists tasks_created_by_idx on public.tasks (created_by, created_at desc);
create index if not exists tasks_doc_idx on public.tasks (doc_type, doc_id);
create index if not exists tasks_done_by_idx on public.tasks (done_by) where done_by is not null;
create index if not exists tasks_cancelled_by_idx on public.tasks (cancelled_by) where cancelled_by is not null;

create table if not exists public.task_followers (
  task_id uuid not null references public.tasks (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (task_id, user_id)
);
create index if not exists task_followers_user_idx on public.task_followers (user_id);

-- Quién ve un pendiente.
create or replace function private.can_read_task(p_task uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tasks t
     where t.id = p_task
       and (t.assignee_id = (select auth.uid()) or t.created_by = (select auth.uid())
            or exists (select 1 from public.task_followers f where f.task_id = t.id and f.user_id = (select auth.uid()))
            or (select private.has_permission('tasks.read_all'))));
$$;
revoke all on function private.can_read_task(uuid) from public, anon;
grant execute on function private.can_read_task(uuid) to authenticated;

alter table public.tasks enable row level security;
alter table public.task_followers enable row level security;
drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select to authenticated using (
  assignee_id = (select auth.uid()) or created_by = (select auth.uid())
  or exists (select 1 from public.task_followers f where f.task_id = tasks.id and f.user_id = (select auth.uid()))
  or (select private.has_permission('tasks.read_all'))
);
drop policy if exists task_followers_select on public.task_followers;
create policy task_followers_select on public.task_followers for select to authenticated using ((select private.can_read_task(task_id)));
revoke insert, update, delete on public.tasks, public.task_followers from anon, authenticated;
grant select on public.tasks, public.task_followers to authenticated;

drop trigger if exists tasks_audit on public.tasks;
create trigger tasks_audit after insert or update or delete on public.tasks for each row execute function private.audit_row();
drop trigger if exists task_followers_audit on public.task_followers;
create trigger task_followers_audit after insert or update or delete on public.task_followers for each row execute function private.audit_row();

-- ------------------------------------------------------------------ tiempo real (§11)
-- Cada cambio llega a quien lo tiene asignado, a quien lo creó y a sus seguidores (canal privado por persona).
create or replace function private.tasks_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
declare u uuid; v_prev uuid;
begin
  begin
    if tg_op = 'UPDATE' then v_prev := old.assignee_id; end if; -- quien lo tenía antes también se entera
    for u in
      select x from unnest(array[new.assignee_id, new.created_by, v_prev]) x where x is not null
      union
      select f.user_id from public.task_followers f where f.task_id = new.id
    loop
      perform realtime.broadcast_changes('user:' || u || ':tasks', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end loop;
  exception when others then null; -- el tiempo real nunca bloquea un guardado
  end;
  return null;
end $$;
drop trigger if exists tasks_realtime on public.tasks;
create trigger tasks_realtime after insert or update on public.tasks for each row execute function private.tasks_broadcast();

-- Seguidores: avisa a la persona agregada o quitada (los demás ya reciben el cambio del pendiente).
create or replace function private.task_followers_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('user:' || coalesce(new.user_id, old.user_id) || ':tasks', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists task_followers_realtime on public.task_followers;
create trigger task_followers_realtime after insert or delete on public.task_followers for each row execute function private.task_followers_broadcast();
drop policy if exists maya_realtime_tasks_read on realtime.messages;
create policy maya_realtime_tasks_read on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'user:' || (select auth.uid()) || ':tasks');

-- ------------------------------------------------------------------ avisos
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind = any (array['lead_asignado', 'solicitud_area', 'crm_alerta', 'sistema', 'whatsapp_persona', 'pendiente']));
insert into public.notification_settings (event, email_enabled, sound) values ('pendiente', false, 'importante')
on conflict (event) do nothing;

-- Ruta del documento (la misma que usa la app) con el pendiente abierto.
create or replace function private.task_link(p_type text, p_doc uuid, p_task uuid)
returns text language sql immutable set search_path = '' as $$
  select case p_type
           when 'oc' then '/erp/purchases/ordenes/'
           when 'sipl' then '/erp/purchases/sipl/'
           when 'pedido' then '/erp/sales/pedidos/'
           when 'cliente' then '/erp/lists/clientes/'
           when 'proveedor' then '/erp/purchases/proveedores/'
         end || p_doc || '?pendiente=' || p_task;
$$;

create or replace function private.task_notify(t public.tasks, p_user uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = auth.uid() or not exists (select 1 from public.profiles where id = p_user and is_active) then return; end if;
  insert into public.notifications (user_id, kind, title, body, link, actor_id, entity, entity_id)
  values (p_user, 'pendiente', left(p_title, 200), left(p_body, 500), private.task_link(t.doc_type, t.doc_id, t.id), auth.uid(), 'task', t.id);
exception when others then null; -- un aviso nunca bloquea la operación
end $$;
revoke all on function private.task_notify(public.tasks, uuid, text, text) from public, anon, authenticated;

create or replace function private.task_when(t public.tasks)
returns text language sql stable set search_path = '' as $$
  select to_char(t.due_date, 'DD/MM/YYYY') || coalesce(' ' || to_char(t.due_time, 'HH24:MI'), '');
$$;

-- ------------------------------------------------------------------ documento: ¿lo puede ver? y su nombre
create or replace function private.task_doc_label(p_type text, p_doc uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  if p_type = 'oc' then
    if not (select private.can_read_purchasing()) then return null; end if;
    select 'OC ' || o.folio || coalesce(' · ' || coalesce(a.trade_name, a.legal_name), '') into v
      from public.purchase_orders o left join public.accounts a on a.id = o.supplier_id where o.id = p_doc;
  elsif p_type = 'sipl' then
    if not (select private.can_read_purchasing()) then return null; end if;
    select 'SIPL ' || s.folio || coalesce(' · ' || coalesce(a.trade_name, a.legal_name), '') into v
      from public.supplier_invoices s left join public.accounts a on a.id = s.supplier_id where s.id = p_doc;
  elsif p_type = 'pedido' then
    if not private.can_read_order(p_doc) then return null; end if;
    select 'Pedido ' || o.folio || coalesce(' · ' || coalesce(a.trade_name, a.legal_name), '') into v
      from public.sales_orders o left join public.accounts a on a.id = o.account_id where o.id = p_doc;
  elsif p_type in ('cliente', 'proveedor') then
    select (case when p_type = 'cliente' then 'Cliente ' else 'Proveedor ' end) || coalesce(a.trade_name, a.legal_name) into v
      from public.accounts a
     where a.id = p_doc
       and (case when p_type = 'proveedor' then a.is_supplier and (select private.can_read_purchasing())
            else (select private.has_permission('crm.accounts.read_all'))
                 or ((a.owner_id = (select auth.uid()) or a.secondary_owner_id = (select auth.uid()) or a.created_by = (select auth.uid()))
                     and (select private.has_permission('crm.accounts.read_own')))
                 or ((select private.has_permission('erp.deliveries.manage')) and exists (select 1 from public.sales_orders o where o.account_id = a.id))
            end);
  end if;
  return left(v, 200);
end $$;
revoke all on function private.task_doc_label(text, uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ RPC
-- p: {kind, title, notes, due_date, due_time, assignee_id, doc_type, doc_id, followers: [uuid]}
create or replace function public.tasks_create(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_label text; v_id uuid; t public.tasks; f uuid; v_n int := 0;
  v_assignee uuid := nullif(p ->> 'assignee_id', '')::uuid;
  v_due date := nullif(p ->> 'due_date', '')::date;
begin
  if auth.uid() is null then raise exception 'Inicia sesión.' using errcode = '42501'; end if;
  v_label := private.task_doc_label(p ->> 'doc_type', nullif(p ->> 'doc_id', '')::uuid);
  if v_label is null then raise exception 'No puedes agregar pendientes a este documento.' using errcode = '42501'; end if;
  if v_assignee is null or not exists (select 1 from public.profiles where id = v_assignee and is_active) then
    raise exception 'Elige a quién se le asigna.' using errcode = '23514';
  end if;
  if char_length(trim(coalesce(p ->> 'title', ''))) = 0 then raise exception 'Escribe qué hay que hacer.' using errcode = '23514'; end if;
  if v_due is null then raise exception 'Elige la fecha.' using errcode = '23514'; end if;
  if v_due < (now() at time zone 'America/Mexico_City')::date then raise exception 'La fecha no puede ser pasada.' using errcode = '23514'; end if;
  insert into public.tasks (kind, title, notes, due_date, due_time, assignee_id, doc_type, doc_id, doc_label)
  values (coalesce(nullif(p ->> 'kind', ''), 'tarea'), left(trim(p ->> 'title'), 160), left(nullif(trim(p ->> 'notes'), ''), 2000), v_due,
          nullif(p ->> 'due_time', '')::time, v_assignee, p ->> 'doc_type', (p ->> 'doc_id')::uuid, v_label)
  returning * into t;
  for f in select distinct (x #>> '{}')::uuid from jsonb_array_elements(coalesce(p -> 'followers', '[]')) x
            where (x #>> '{}') ~ '^[0-9a-f-]{36}$'
  loop
    continue when f = t.assignee_id or not exists (select 1 from public.profiles where id = f and is_active);
    v_n := v_n + 1;
    if v_n > 10 then raise exception 'Máximo 10 seguidores.' using errcode = '23514'; end if;
    insert into public.task_followers (task_id, user_id) values (t.id, f) on conflict do nothing;
    perform private.task_notify(t, f, 'Pendiente para ' || coalesce((select full_name from public.profiles where id = t.assignee_id), 'otra persona') || ': ' || t.title,
                                t.doc_label || ' · ' || private.task_when(t));
  end loop;
  perform private.task_notify(t, t.assignee_id, 'Te asignaron: ' || t.title, t.doc_label || ' · ' || private.task_when(t) || coalesce(' · ' || t.notes, ''));
  return t.id;
end $$;

-- Quién puede cerrar, posponer o editar: el responsable, quien lo creó o quien ve todos.
create or replace function private.task_for_change(p_id uuid)
returns public.tasks language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = p_id for update;
  if not found then raise exception 'El pendiente no existe.' using errcode = '23503'; end if;
  if not (t.assignee_id = auth.uid() or t.created_by = auth.uid() or (select private.has_permission('tasks.read_all'))) then
    raise exception 'Solo el responsable o quien lo asignó puede cambiarlo.' using errcode = '42501';
  end if;
  return t;
end $$;
revoke all on function private.task_for_change(uuid) from public, anon, authenticated;

create or replace function public.tasks_complete(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  t := private.task_for_change(p_id);
  if t.status <> 'abierta' then raise exception 'El pendiente ya está cerrado.' using errcode = '23514'; end if;
  update public.tasks set status = 'hecha', done_at = now(), done_by = auth.uid(), done_note = left(nullif(trim(p_note), ''), 1000), updated_at = now()
   where id = p_id returning * into t;
  perform private.task_notify(t, t.created_by, 'Hecho: ' || t.title,
    t.doc_label || coalesce(' · ' || (select full_name from public.profiles where id = auth.uid()), '') || coalesce(' · «' || t.done_note || '»', ''));
end $$;

create or replace function public.tasks_reopen(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  t := private.task_for_change(p_id);
  if t.status <> 'hecha' then raise exception 'Solo se reabre un pendiente hecho.' using errcode = '23514'; end if;
  update public.tasks set status = 'abierta', done_at = null, done_by = null, done_note = null, reminded_on = null, updated_at = now() where id = p_id;
end $$;

create or replace function public.tasks_postpone(p_id uuid, p_date date, p_time time)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  t := private.task_for_change(p_id);
  if t.status <> 'abierta' then raise exception 'El pendiente ya está cerrado.' using errcode = '23514'; end if;
  if p_date is null or p_date < (now() at time zone 'America/Mexico_City')::date then raise exception 'Elige una fecha de hoy en adelante.' using errcode = '23514'; end if;
  update public.tasks set due_date = p_date, due_time = p_time, reminded_on = null, updated_at = now() where id = p_id returning * into t;
  if t.created_by is distinct from auth.uid() then
    perform private.task_notify(t, t.created_by, 'Pospuesto al ' || private.task_when(t) || ': ' || t.title, t.doc_label);
  end if;
  if t.assignee_id is distinct from auth.uid() then
    perform private.task_notify(t, t.assignee_id, 'Cambió la fecha: ' || t.title, t.doc_label || ' · ' || private.task_when(t));
  end if;
end $$;

create or replace function public.tasks_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  t := private.task_for_change(p_id);
  if t.status <> 'abierta' then raise exception 'El pendiente ya está cerrado.' using errcode = '23514'; end if;
  if not (t.created_by = auth.uid() or (select private.has_permission('tasks.read_all'))) then
    raise exception 'Solo quien lo asignó puede cancelarlo.' using errcode = '42501';
  end if;
  update public.tasks set status = 'cancelada', cancelled_at = now(), cancelled_by = auth.uid(),
         done_note = left(nullif(trim(p_reason), ''), 1000), updated_at = now() where id = p_id returning * into t;
  perform private.task_notify(t, t.assignee_id, 'Ya no hace falta: ' || t.title, t.doc_label || coalesce(' · «' || t.done_note || '»', ''));
end $$;

revoke all on function public.tasks_create(jsonb), public.tasks_complete(uuid, text), public.tasks_reopen(uuid),
  public.tasks_postpone(uuid, date, time), public.tasks_cancel(uuid, text) from public, anon;
grant execute on function public.tasks_create(jsonb), public.tasks_complete(uuid, text), public.tasks_reopen(uuid),
  public.tasks_postpone(uuid, date, time), public.tasks_cancel(uuid, text) to authenticated;

-- ------------------------------------------------------------------ recordatorio diario
-- Cada mañana: al responsable, sus pendientes de hoy y los vencidos (uno por pendiente y por día).
create or replace function private.tasks_remind()
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks; v_today date := (now() at time zone 'America/Mexico_City')::date;
begin
  for t in
    select * from public.tasks
     where status = 'abierta' and due_date <= v_today and (reminded_on is null or reminded_on < v_today)
       and exists (select 1 from public.profiles p where p.id = assignee_id and p.is_active)
  loop
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
    values (t.assignee_id, 'pendiente',
            left(case when t.due_date < v_today then 'Vencido: ' else 'Hoy: ' end || t.title, 200),
            left(t.doc_label || ' · ' || private.task_when(t), 500), private.task_link(t.doc_type, t.doc_id, t.id), 'task', t.id);
    update public.tasks set reminded_on = v_today where id = t.id;
  end loop;
end $$;
revoke all on function private.tasks_remind() from public, anon, authenticated;

select cron.unschedule('pendientes-recordatorio') where exists (select 1 from cron.job where jobname = 'pendientes-recordatorio');
select cron.schedule('pendientes-recordatorio', '5 14 * * *', 'select private.tasks_remind()'); -- 8:05 a.m. en León

-- Reversa (si hiciera falta): select cron.unschedule('pendientes-recordatorio'); drop table public.task_followers, public.tasks;
-- drop de las funciones tasks_* y private.task_*; quitar 'pendiente' de notifications_kind_check y de notification_settings.
