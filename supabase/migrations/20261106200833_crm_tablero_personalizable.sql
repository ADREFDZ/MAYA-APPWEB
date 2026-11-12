-- MAYA Systems · Tableros de Leads y Deals personalizables (6 nov 2026)
-- Administración y gerencia (crm.config.manage) pueden: reordenar grupos, cambiarles nombre y color,
-- reordenar, renombrar, ocultar y mostrar columnas, y crear columnas propias.
-- Las etapas (códigos) siguen fijas porque las usan las automatizaciones.

alter table public.leads add column if not exists custom_fields jsonb not null default '{}'::jsonb;
alter table public.deals add column if not exists custom_fields jsonb not null default '{}'::jsonb;

create table if not exists public.crm_board_settings (
  kind text primary key check (kind in ('lead','deal')),
  layout jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create index if not exists crm_board_settings_updated_by_idx on public.crm_board_settings(updated_by);
comment on table public.crm_board_settings is 'Orden, nombres y colores de grupos y columnas de los tableros del CRM; columnas propias.';

insert into public.crm_board_settings (kind) values ('lead'), ('deal') on conflict (kind) do nothing;

alter table public.crm_board_settings enable row level security;
revoke all on public.crm_board_settings from anon;
do $$ begin if not exists (select 1 from pg_policies where schemaname='public' and tablename='crm_board_settings') then
create policy crm_board_settings_select on public.crm_board_settings for select to authenticated using (true);
create policy crm_board_settings_update on public.crm_board_settings for update to authenticated
  using ((select private.has_permission('crm.config.manage'))) with check ((select private.has_permission('crm.config.manage')));
end if; end $$;

-- Guarda el valor de una columna propia sin pisar las demás (respeta RLS de quien edita)
create or replace function public.crm_set_custom_field(p_kind text, p_id uuid, p_key text, p_value jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v jsonb;
begin
  if p_key !~ '^c_[a-z0-9_]{1,40}$' then raise exception 'Columna inválida' using errcode = '22023'; end if;
  if p_kind = 'lead' then
    update public.leads set custom_fields = case when p_value is null or p_value = 'null'::jsonb
        then custom_fields - p_key else jsonb_set(custom_fields, array[p_key], p_value) end
     where id = p_id returning custom_fields into v;
  elsif p_kind = 'deal' then
    update public.deals set custom_fields = case when p_value is null or p_value = 'null'::jsonb
        then custom_fields - p_key else jsonb_set(custom_fields, array[p_key], p_value) end
     where id = p_id returning custom_fields into v;
  else
    raise exception 'Tipo inválido' using errcode = '22023';
  end if;
  if v is null then raise exception 'Sin permiso' using errcode = '42501'; end if;
  return v;
end $$;
revoke all on function public.crm_set_custom_field(text, uuid, text, jsonb) from public, anon;
grant execute on function public.crm_set_custom_field(text, uuid, text, jsonb) to authenticated;
