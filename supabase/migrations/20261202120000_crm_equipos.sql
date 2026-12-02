-- CRM: equipos (Vendedores y los que se creen) para filtros y automatizaciones.
-- «Vendedores» es el equipo del sistema: sus miembros se reflejan en crm_sales_team (lo que usan
-- los filtros, «Persona» y la asignación), así que nada de lo existente cambia. No toca tablas del ERP.

create table if not exists public.crm_teams (
  id uuid primary key default gen_random_uuid(),
  code text unique check (code is null or code ~ '^[a-z0-9_]{2,40}$'),
  name text not null unique check (char_length(trim(name)) between 2 and 60),
  description text check (char_length(description) <= 300),
  color text not null default '#7E7C77' check (color ~ '^#[0-9a-fA-F]{6}$'),
  leader_id uuid references public.profiles(id) on delete set null,
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists crm_teams_leader_idx on public.crm_teams(leader_id);
create index if not exists crm_teams_created_by_idx on public.crm_teams(created_by);
create index if not exists crm_teams_updated_by_idx on public.crm_teams(updated_by);

create table if not exists public.crm_team_members (
  team_id uuid not null references public.crm_teams(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_assigned_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  primary key (team_id, user_id)
);
create index if not exists crm_team_members_user_idx on public.crm_team_members(user_id);
create index if not exists crm_team_members_created_by_idx on public.crm_team_members(created_by);

comment on table public.crm_teams is 'Equipos del CRM. «vendedores» (is_system) se refleja en crm_sales_team.';

alter table public.crm_teams enable row level security;
alter table public.crm_team_members enable row level security;

drop policy if exists crm_teams_select on public.crm_teams;
create policy crm_teams_select on public.crm_teams for select to authenticated using (true);
drop policy if exists crm_teams_write on public.crm_teams;
create policy crm_teams_write on public.crm_teams for all to authenticated
  using ((select private.has_permission('crm.config.manage')))
  with check ((select private.has_permission('crm.config.manage')));

drop policy if exists crm_team_members_select on public.crm_team_members;
create policy crm_team_members_select on public.crm_team_members for select to authenticated using (true);
drop policy if exists crm_team_members_write on public.crm_team_members;
create policy crm_team_members_write on public.crm_team_members for all to authenticated
  using ((select private.has_permission('crm.config.manage')))
  with check ((select private.has_permission('crm.config.manage')));

grant select, insert, update, delete on public.crm_teams, public.crm_team_members to authenticated;

-- El equipo del sistema no se borra ni cambia de código.
create or replace function private.crm_teams_guard()
returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'DELETE' then
    if old.is_system then raise exception 'El equipo «%» es del sistema y no se puede borrar.', old.name using errcode = '42501'; end if;
    return old;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if tg_op = 'UPDATE' and old.is_system then
    new.code := old.code;
    new.is_system := true;
    new.is_active := true;
  end if;
  return new;
end $$;
drop trigger if exists crm_teams_guard on public.crm_teams;
create trigger crm_teams_guard before insert or update or delete on public.crm_teams
  for each row execute function private.crm_teams_guard();

-- Vendedores ↔ crm_sales_team
create or replace function private.crm_team_members_sync()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_code text;
begin
  select code into v_code from public.crm_teams where id = coalesce(new.team_id, old.team_id);
  if v_code = 'vendedores' then
    if tg_op = 'INSERT' then
      insert into public.crm_sales_team (user_id, is_active, updated_by) values (new.user_id, true, auth.uid())
      on conflict (user_id) do update set is_active = true, updated_by = auth.uid(), updated_at = now();
    elsif tg_op = 'DELETE' then
      update public.crm_sales_team set is_active = false, updated_by = auth.uid(), updated_at = now() where user_id = old.user_id;
    end if;
  end if;
  begin
    perform realtime.broadcast_changes('crm:teams:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists crm_team_members_sync on public.crm_team_members;
create trigger crm_team_members_sync after insert or delete on public.crm_team_members
  for each row execute function private.crm_team_members_sync();

create or replace function private.crm_teams_broadcast()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  begin
    perform realtime.broadcast_changes('crm:teams:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists crm_teams_realtime on public.crm_teams;
create trigger crm_teams_realtime after insert or update or delete on public.crm_teams
  for each row execute function private.crm_teams_broadcast();

drop trigger if exists crm_teams_audit on public.crm_teams;
create trigger crm_teams_audit after insert or update or delete on public.crm_teams for each row execute function private.audit_row();
drop trigger if exists crm_team_members_audit on public.crm_team_members;
create trigger crm_team_members_audit after insert or update or delete on public.crm_team_members for each row execute function private.audit_row();

drop policy if exists maya_realtime_crm_teams_read on realtime.messages;
create policy maya_realtime_crm_teams_read on realtime.messages for select to authenticated using (
  extension = 'broadcast' and (select realtime.topic()) = 'crm:teams:all'
  and ((select private.has_permission('crm.config.manage')) or (select private.has_permission('admin.users.read')))
);

-- Equipo del sistema con los vendedores de hoy.
insert into public.crm_teams (code, name, description, color, is_system)
values ('vendedores', 'Vendedores', 'Aparecen en «Persona», en los filtros y al asignar leads.', '#2F6FB2', true)
on conflict (code) do nothing;
insert into public.crm_team_members (team_id, user_id, created_by)
select t.id, s.user_id, null from public.crm_teams t join public.crm_sales_team s on s.is_active
where t.code = 'vendedores'
on conflict do nothing;

-- Automatizaciones con equipos: «avisar a un equipo» y «asignar en rueda dentro de un equipo».
create or replace function private.crm_team_next_member(p_team uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_user uuid;
begin
  select m.user_id into v_user
    from public.crm_team_members m join public.profiles p on p.id = m.user_id
   where m.team_id = p_team and p.is_active
   order by m.last_assigned_at nulls first, m.created_at, m.user_id
   limit 1
   for update of m skip locked;
  if v_user is not null then
    update public.crm_team_members set last_assigned_at = now() where team_id = p_team and user_id = v_user;
  end if;
  return v_user;
end $$;

CREATE OR REPLACE FUNCTION private.crm_rule_apply(r crm_rules, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rec jsonb; a jsonb; v_tbl text := case r.kind when 'lead' then 'leads' else 'deals' end;
  v_done int := 0; v_errors text[] := '{}'; v_n int; v_val text; v_msg text; v_owner_name text; v_user uuid;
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
               case r.kind when 'lead' then '/crm/leads?lead=' else '/crm/deals?deal=' end || p_id, auth.uid(), r.kind, p_id
          from (
            select (rec->>'owner_id')::uuid as u where coalesce(a->>'to', 'vendedor') in ('vendedor','ambos')
            union
            select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id join public.profiles p on p.id = ur.user_id
             where ro.code = 'gerencia_ventas' and p.is_active and coalesce(a->>'to', 'vendedor') in ('gerencia','ambos')
            union
            select (a->>'user_id')::uuid where a->>'to' = 'usuario' and a->>'user_id' ~ '^[0-9a-f-]{36}$'
            union
            select m.user_id from public.crm_team_members m join public.profiles p on p.id = m.user_id
             where a->>'to' = 'equipo' and a->>'team_id' ~ '^[0-9a-f-]{36}$' and m.team_id = (a->>'team_id')::uuid and p.is_active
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

      when 'asignar_rueda' then
        if a->>'team_id' ~ '^[0-9a-f-]{36}$' then
          v_user := private.crm_team_next_member((a->>'team_id')::uuid);
          if v_user is not null and (rec->>'owner_id') is distinct from v_user::text then
            execute format('update public.%I set owner_id = $1 where id = $2', v_tbl) using v_user, p_id;
            get diagnostics v_n = row_count;
          end if;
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

  if v_done > 0 and exists (select 1 from jsonb_array_elements(r.actions) x where x->>'type' in ('mover_etapa','cambiar_campo','asignar','asignar_rueda','programar_seguimiento')) then
    insert into public.crm_activities (lead_id, deal_id, kind, content)
    values (case when r.kind = 'lead' then p_id end, case when r.kind = 'deal' then p_id end, 'sistema', 'Automatización: ' || r.name);
  end if;
  return jsonb_build_object('done', v_done, 'errors', to_jsonb(v_errors));
end $function$;
