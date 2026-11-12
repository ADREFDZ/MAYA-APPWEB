-- Tiempo real (Supabase Realtime, «Broadcast desde la base de datos»). Aplicada en maya-erp como «tiempo_real_crm».
-- Cada cambio se envía SOLO a los canales privados que corresponden; quién puede escuchar cada canal
-- lo deciden las políticas de realtime.messages (mismos permisos que las tablas).
--   crm:lead:all / crm:deal:all                 → quien ve todo el equipo (crm.deals.read)
--   crm:lead:owner:<uid> / crm:deal:owner:<uid> → el vendedor dueño (crm.deals.read_own)
--   crm:activity:lead:<id> / :deal:<id>         → quien puede ver ese registro
--   user:<uid>:notifications                    → la persona que recibe el aviso

create or replace function private.crm_broadcast_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text := case tg_table_name when 'leads' then 'lead' else 'deal' end;
  new_owner uuid;
  old_owner uuid;
begin
  if tg_op <> 'DELETE' then new_owner := new.owner_id; end if;
  if tg_op <> 'INSERT' then old_owner := old.owner_id; end if;
  begin
    perform realtime.broadcast_changes('crm:' || k || ':all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    if new_owner is not null then
      perform realtime.broadcast_changes('crm:' || k || ':owner:' || new_owner, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
    if old_owner is not null and old_owner is distinct from new_owner then
      perform realtime.broadcast_changes('crm:' || k || ':owner:' || old_owner, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
  exception when others then
    -- El tiempo real nunca debe impedir guardar.
    null;
  end;
  return null;
end;
$$;

create or replace function private.crm_broadcast_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if new.lead_id is not null then
      perform realtime.broadcast_changes('crm:activity:lead:' || new.lead_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, null);
    end if;
    if new.deal_id is not null then
      perform realtime.broadcast_changes('crm:activity:deal:' || new.deal_id, tg_op, tg_op, tg_table_name, tg_table_schema, new, null);
    end if;
  exception when others then
    null;
  end;
  return null;
end;
$$;

create or replace function private.notifications_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.broadcast_changes('user:' || new.user_id || ':notifications', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then
    null;
  end;
  return null;
end;
$$;

create or replace trigger leads_realtime after insert or update or delete on public.leads
  for each row execute function private.crm_broadcast_row();
create or replace trigger deals_realtime after insert or update or delete on public.deals
  for each row execute function private.crm_broadcast_row();
create or replace trigger crm_activities_realtime after insert on public.crm_activities
  for each row execute function private.crm_broadcast_activity();
create or replace trigger notifications_realtime after insert or update on public.notifications
  for each row execute function private.notifications_broadcast();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_read') then
    create policy maya_realtime_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (
        (select realtime.topic()) = 'user:' || (select auth.uid()) || ':notifications'
        or ((select realtime.topic()) in ('crm:lead:all', 'crm:deal:all') and (select private.has_permission('crm.deals.read')))
        or ((select realtime.topic()) in ('crm:lead:owner:' || (select auth.uid()), 'crm:deal:owner:' || (select auth.uid()))
            and (select private.has_permission('crm.deals.read_own')))
        or ((select realtime.topic()) like 'crm:activity:lead:%'
            and exists (select 1 from public.leads l where l.id::text = split_part((select realtime.topic()), ':', 4)))
        or ((select realtime.topic()) like 'crm:activity:deal:%'
            and exists (select 1 from public.deals d where d.id::text = split_part((select realtime.topic()), ':', 4)))
      )
    );
  end if;
end $$;
