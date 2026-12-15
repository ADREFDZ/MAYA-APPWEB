-- Metas mensuales por vendedor (15 dic 2026).
-- Gerencia (crm.config.manage) captura la meta de cada vendedor por mes; el avance lo calcula el sistema:
--   Vendido: pedidos confirmados del mes sin IVA en MXN (se calcula en la app con la misma regla del Tablero).
--   Cotizaciones enviadas: cotizaciones (cada versión) con fecha de envío en el mes, del vendedor dueño.
--   Leads atendidos: leads que salieron de «Por contactar» en el mes (bitácora de etapa), del dueño del lead.

create table if not exists public.crm_sales_goals (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  sold_mxn numeric(14, 2) check (sold_mxn is null or sold_mxn >= 0),
  quotes_sent integer check (quotes_sent is null or quotes_sent >= 0),
  leads_attended integer check (leads_attended is null or leads_attended >= 0),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, month)
);
comment on table public.crm_sales_goals is 'Metas mensuales por vendedor. Solo se escribe con crm_goal_save / crm_goal_copy.';

alter table public.crm_sales_goals enable row level security;
drop policy if exists crm_sales_goals_read on public.crm_sales_goals;
create policy crm_sales_goals_read on public.crm_sales_goals for select to authenticated
  using ((select private.has_permission('crm.config.manage')) or owner_id = (select auth.uid()));
revoke insert, update, delete on public.crm_sales_goals from anon, authenticated;

do $$ begin
  drop trigger if exists crm_sales_goals_audit on public.crm_sales_goals;
  create trigger crm_sales_goals_audit after insert or update or delete on public.crm_sales_goals
    for each row execute function private.audit_row();
end $$;

-- Tiempo real (§11)
create or replace function private.crm_goals_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('crm:goals:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists crm_sales_goals_realtime on public.crm_sales_goals;
create trigger crm_sales_goals_realtime after insert or update or delete on public.crm_sales_goals
  for each row execute function private.crm_goals_broadcast();
drop policy if exists maya_realtime_crm_goals_read on realtime.messages;
create policy maya_realtime_crm_goals_read on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'crm:goals:all' and (select private.has_permission('crm.config.manage')));

-- Guardar una meta (null = sin meta en ese dato; sin ningún dato se quita el renglón).
create or replace function public.crm_goal_save(p_owner uuid, p_month date, p_sold numeric, p_quotes integer, p_leads integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission('crm.config.manage') then raise exception 'Solo gerencia captura metas' using errcode = '42501'; end if;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Mes no válido' using errcode = '22023'; end if;
  if coalesce(p_sold, 0) < 0 or coalesce(p_quotes, 0) < 0 or coalesce(p_leads, 0) < 0
     or coalesce(p_sold, 0) > 999999999999 or coalesce(p_quotes, 0) > 100000 or coalesce(p_leads, 0) > 100000 then
    raise exception 'Valor no válido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_owner) then raise exception 'Vendedor no encontrado' using errcode = 'P0002'; end if;
  if p_sold is null and p_quotes is null and p_leads is null then
    delete from public.crm_sales_goals where owner_id = p_owner and month = p_month;
    return;
  end if;
  insert into public.crm_sales_goals (owner_id, month, sold_mxn, quotes_sent, leads_attended, updated_by, updated_at)
  values (p_owner, p_month, p_sold, p_quotes, p_leads, auth.uid(), now())
  on conflict (owner_id, month) do update
    set sold_mxn = excluded.sold_mxn, quotes_sent = excluded.quotes_sent, leads_attended = excluded.leads_attended,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;
revoke all on function public.crm_goal_save(uuid, date, numeric, integer, integer) from public, anon;
grant execute on function public.crm_goal_save(uuid, date, numeric, integer, integer) to authenticated;

-- Copiar las metas de un mes a otro (solo a quien aún no tiene meta en el mes destino).
create or replace function public.crm_goal_copy(p_from date, p_to date)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if not private.has_permission('crm.config.manage') then raise exception 'Solo gerencia captura metas' using errcode = '42501'; end if;
  if extract(day from p_from) <> 1 or extract(day from p_to) <> 1 or p_from = p_to then raise exception 'Mes no válido' using errcode = '22023'; end if;
  insert into public.crm_sales_goals (owner_id, month, sold_mxn, quotes_sent, leads_attended, updated_by, updated_at)
  select g.owner_id, p_to, g.sold_mxn, g.quotes_sent, g.leads_attended, auth.uid(), now()
    from public.crm_sales_goals g where g.month = p_from
  on conflict (owner_id, month) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.crm_goal_copy(date, date) from public, anon;
grant execute on function public.crm_goal_copy(date, date) to authenticated;

-- Avance en cotizaciones y leads atendidos (fechas en hora de México). Cada quien ve lo suyo; gerencia, a todos.
create or replace function public.crm_goal_counts(p_from date, p_to date)
returns table (owner_id uuid, quotes_sent integer, leads_attended integer)
language sql stable security definer set search_path = '' as $$
  with q as (
    select qu.owner_id, count(*)::int n
      from public.quotes qu
     where qu.sent_at is not null
       and (qu.sent_at at time zone 'America/Mexico_City')::date between p_from and p_to
     group by 1
  ), l as (
    select le.owner_id, count(distinct a.lead_id)::int n
      from public.crm_activities a
      join public.leads le on le.id = a.lead_id
     where a.kind = 'etapa' and a.content like 'por_contactar →%'
       and (a.created_at at time zone 'America/Mexico_City')::date between p_from and p_to
     group by 1
  )
  select coalesce(q.owner_id, l.owner_id), coalesce(q.n, 0), coalesce(l.n, 0)
    from q full join l on l.owner_id = q.owner_id
   where coalesce(q.owner_id, l.owner_id) is not null
     and (private.has_permission('crm.config.manage') or coalesce(q.owner_id, l.owner_id) = auth.uid())
     and p_to - p_from <= 400;
$$;
revoke all on function public.crm_goal_counts(date, date) from public, anon;
grant execute on function public.crm_goal_counts(date, date) to authenticated;

-- Comprobación (debe dar 3 renglones con «ok»):
select 'tabla' as que, case when to_regclass('public.crm_sales_goals') is not null then 'ok' end as estado
union all select 'guardar', case when exists (select 1 from pg_proc where proname = 'crm_goal_save') then 'ok' end
union all select 'avance', case when exists (select 1 from pg_proc where proname = 'crm_goal_counts') then 'ok' end;

-- Reversa:
-- drop policy if exists maya_realtime_crm_goals_read on realtime.messages;
-- drop function if exists public.crm_goal_counts(date, date); drop function if exists public.crm_goal_copy(date, date);
-- drop function if exists public.crm_goal_save(uuid, date, numeric, integer, integer);
-- drop table if exists public.crm_sales_goals; drop function if exists private.crm_goals_broadcast();
