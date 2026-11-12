-- Equipo de ventas editable desde Administración (quién aparece como vendedor en filtros y asignación)
create table if not exists public.crm_sales_team (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  region text check (region is null or region in ('centro','norte','occidente','bajio','sureste')),
  position int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.crm_sales_team enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'crm_sales_team' and policyname = 'crm_sales_team_select') then
    create policy crm_sales_team_select on public.crm_sales_team for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where tablename = 'crm_sales_team' and policyname = 'crm_sales_team_manage') then
    create policy crm_sales_team_manage on public.crm_sales_team for all to authenticated
      using ((select private.has_permission('crm.config.manage')))
      with check ((select private.has_permission('crm.config.manage')));
  end if;
end $$;

grant select, insert, update, delete on public.crm_sales_team to authenticated;

-- Arranque: vendedores reales (rol Vendedor con correo de la empresa). Las cuentas de prueba quedan fuera.
insert into public.crm_sales_team (user_id, position)
select p.id, row_number() over (order by p.full_name)
  from public.profiles p
 where p.is_active
   and p.email ilike '%@gpomaya.com'
   and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p.id and r.code = 'vendedor')
on conflict (user_id) do nothing;

update public.crm_sales_team t set region = 'norte'
  from public.profiles p where p.id = t.user_id and p.full_name = 'Denisse Villegas' and t.region is null;

-- Vendedores = miembros activos del equipo de ventas
create or replace function public.crm_people()
 returns table(id uuid, name text, is_seller boolean)
 language sql stable security definer
 set search_path to ''
as $function$
  select p.id, coalesce(nullif(p.full_name, ''), p.email),
         exists (select 1 from public.crm_sales_team t where t.user_id = p.id and t.is_active)
    from public.profiles p
   where p.is_active and (select auth.uid()) is not null
   order by 2
$function$;

-- Vistas guardadas de cada persona (filtros propios; no afectan a nadie más)
create table if not exists public.crm_user_views (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('lead','deal')),
  name text not null check (char_length(name) between 1 and 60),
  config jsonb not null default '{}'::jsonb,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_user_views_user_kind on public.crm_user_views (user_id, kind, position);
alter table public.crm_user_views enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'crm_user_views' and policyname = 'crm_user_views_own') then
    create policy crm_user_views_own on public.crm_user_views for all to authenticated
      using (user_id = (select auth.uid()))
      with check (user_id = (select auth.uid()));
  end if;
end $$;

grant select, insert, update, delete on public.crm_user_views to authenticated;
