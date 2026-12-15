-- Unir duplicados (15 dic 2026). Paso 2 de «Duplicados»: lista de posibles duplicados y unión.
-- Solo gerencia, dirección y admin (crm.accounts.update_all para cuentas/contactos; crm.deals.update_all para leads).
-- Unir = el principal se queda con los datos elegidos; TODO lo que apuntaba al repetido (deals, contactos,
-- cotizaciones, pedidos, notas, actividades…) pasa al principal en una sola operación; el repetido no se borra:
-- queda archivado con nota y en la bitácora. Los folios no cambian. No se unen cuentas con RFC distinto.

-- 1) «No es duplicado»: pares que gerencia ya revisó y no se vuelven a mostrar.
create table if not exists public.crm_duplicate_ignores (
  kind text not null check (kind in ('lead', 'cuenta', 'contacto')),
  a uuid not null,
  b uuid not null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (kind, a, b),
  check (a < b)
);
alter table public.crm_duplicate_ignores enable row level security;
drop policy if exists crm_duplicate_ignores_read on public.crm_duplicate_ignores;
create policy crm_duplicate_ignores_read on public.crm_duplicate_ignores for select to authenticated
  using ((select private.has_permission('crm.accounts.update_all')) or (select private.has_permission('crm.deals.update_all')));
revoke insert, update, delete on public.crm_duplicate_ignores from anon, authenticated;

create or replace function private.dup_can(p_kind text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when p_kind = 'lead' then private.has_permission('crm.deals.update_all')
              else private.has_permission('crm.accounts.update_all') end
$$;

create or replace function private.name_key(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(lower(regexp_replace(coalesce(p, ''), '[^[:alnum:]]', '', 'g')), '')
$$;

-- 2) Grupos de posibles duplicados (mismo WhatsApp/teléfono, correo, RFC o nombre).
create or replace function public.crm_duplicate_groups(p_kind text)
returns table (match_by text, match_value text, ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_kind not in ('lead', 'cuenta', 'contacto') then raise exception 'Tipo no válido' using errcode = '22023'; end if;
  if not private.dup_can(p_kind) then raise exception 'Solo gerencia puede unir duplicados' using errcode = '42501'; end if;

  return query
  with keys as (
    select 'whatsapp'::text m, private.phone_key(l.whatsapp_e164) v, l.id from public.leads l
     where p_kind = 'lead' and not (coalesce(l.custom_fields, '{}'::jsonb) ? 'merged_into')
    union all select 'correo', private.email_key(l.email), l.id from public.leads l
     where p_kind = 'lead' and not (coalesce(l.custom_fields, '{}'::jsonb) ? 'merged_into')
    union all select 'nombre', private.name_key(l.name), l.id from public.leads l
     where p_kind = 'lead' and not (coalesce(l.custom_fields, '{}'::jsonb) ? 'merged_into')
    union all select 'rfc', upper(a.rfc), a.id from public.accounts a
     where p_kind = 'cuenta' and a.is_active and not a.is_generic and upper(coalesce(a.rfc, '')) not in ('', 'XAXX010101000', 'XEXX010101000')
    union all select 'correo', private.email_key(a.email), a.id from public.accounts a where p_kind = 'cuenta' and a.is_active and not a.is_generic
    union all select 'teléfono', private.phone_key(a.phone_e164), a.id from public.accounts a where p_kind = 'cuenta' and a.is_active and not a.is_generic
    union all select 'teléfono', private.phone_key(a.mobile), a.id from public.accounts a where p_kind = 'cuenta' and a.is_active and not a.is_generic
    union all select 'nombre', private.name_key(a.legal_name), a.id from public.accounts a where p_kind = 'cuenta' and a.is_active and not a.is_generic
    union all select 'correo', private.email_key(c.email), c.id from public.contacts c where p_kind = 'contacto' and c.is_active
    union all select 'whatsapp', private.phone_key(coalesce(c.whatsapp_e164, c.phone_e164)), c.id from public.contacts c where p_kind = 'contacto' and c.is_active
    union all select 'nombre', coalesce(c.account_id::text, '') || ':' || private.name_key(c.first_name || coalesce(c.last_name, '')), c.id
      from public.contacts c where p_kind = 'contacto' and c.is_active and private.name_key(c.first_name || coalesce(c.last_name, '')) is not null
  ),
  groups as (
    select k.m, k.v, array_agg(distinct k.id) as ids
      from keys k
     where k.v is not null and (k.m <> 'teléfono' and k.m <> 'whatsapp' or length(k.v) = 10)
     group by k.m, k.v
    having count(distinct k.id) > 1
  )
  select g.m, case when g.m = 'nombre' and p_kind = 'contacto' then split_part(g.v, ':', 2) else g.v end, g.ids
    from groups g
   where exists (
     select 1 from unnest(g.ids) x, unnest(g.ids) y
      where x < y and not exists (select 1 from public.crm_duplicate_ignores i where i.kind = p_kind and i.a = x and i.b = y))
   order by array_length(g.ids, 1) desc, g.m
   limit 300;
end $$;
revoke all on function public.crm_duplicate_groups(text) from public, anon;
grant execute on function public.crm_duplicate_groups(text) to authenticated;

-- 3) «No son duplicado»
create or replace function public.crm_duplicate_ignore(p_kind text, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('lead', 'cuenta', 'contacto') or coalesce(array_length(p_ids, 1), 0) < 2 or array_length(p_ids, 1) > 20 then
    raise exception 'Datos no válidos' using errcode = '22023';
  end if;
  if not private.dup_can(p_kind) then raise exception 'Solo gerencia puede revisar duplicados' using errcode = '42501'; end if;
  insert into public.crm_duplicate_ignores (kind, a, b)
  select p_kind, x, y from unnest(p_ids) x, unnest(p_ids) y where x < y
  on conflict do nothing;
end $$;
revoke all on function public.crm_duplicate_ignore(text, uuid[]) from public, anon;
grant execute on function public.crm_duplicate_ignore(text, uuid[]) to authenticated;

-- 4) Unir: p_dup pasa a p_keep. p_values = datos elegidos para el principal (solo campos permitidos).
create or replace function public.crm_merge_records(p_kind text, p_keep uuid, p_dup uuid, p_values jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_table text := case p_kind when 'lead' then 'leads' when 'cuenta' then 'accounts' when 'contacto' then 'contacts' end;
  v_allowed text[] := case p_kind
    when 'lead' then array['name', 'whatsapp_e164', 'email', 'company', 'contact_name', 'location', 'project', 'client_type', 'origin', 'owner_id', 'instagram', 'quote_sps']
    when 'cuenta' then array['legal_name', 'trade_name', 'rfc', 'email', 'phone_e164', 'mobile', 'website', 'owner_id', 'account_type_id', 'tax_regime', 'cfdi_use', 'fiscal_postal_code', 'preferred_currency']
    when 'contacto' then array['first_name', 'last_name', 'job_title', 'email', 'phone_e164', 'whatsapp_e164', 'instagram_handle', 'account_id', 'owner_id']
  end;
  v_keep jsonb;
  v_dup jsonb;
  v_vals jsonb := '{}'::jsonb;
  v_set text;
  fk record;
  v_ctid tid;
  v_moved int := 0;
  v_left int := 0;
  v_n int;
  v_detail jsonb := '{}'::jsonb;
  v_label text;
begin
  if v_table is null then raise exception 'Tipo no válido' using errcode = '22023'; end if;
  if not private.dup_can(p_kind) then raise exception 'Solo gerencia puede unir duplicados' using errcode = '42501'; end if;
  if p_keep is null or p_dup is null or p_keep = p_dup then raise exception 'Elige dos registros distintos' using errcode = '22023'; end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then raise exception 'Datos no válidos' using errcode = '22023'; end if;

  execute format('select to_jsonb(t) from public.%I t where id = $1 for update', v_table) into v_keep using p_keep;
  execute format('select to_jsonb(t) from public.%I t where id = $1 for update', v_table) into v_dup using p_dup;
  if v_keep is null or v_dup is null then raise exception 'No encontré uno de los registros' using errcode = 'P0002'; end if;

  if p_kind = 'cuenta' then
    if coalesce(v_keep ->> 'rfc', '') <> '' and coalesce(v_dup ->> 'rfc', '') <> '' and upper(v_keep ->> 'rfc') <> upper(v_dup ->> 'rfc') then
      raise exception 'No se unen cuentas con RFC distinto' using errcode = '22023';
    end if;
    if (v_keep ->> 'is_generic')::boolean or (v_dup ->> 'is_generic')::boolean then
      raise exception 'Las cuentas genéricas (público en general) no se unen' using errcode = '22023';
    end if;
  end if;

  -- Solo campos permitidos y con el tipo correcto (los convierte la propia tabla).
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_vals
    from jsonb_each(p_values) where key = any (v_allowed) and jsonb_typeof(value) in ('string', 'null') and char_length(coalesce(value #>> '{}', '')) <= 300;

  -- RFC único: si el principal se queda con el RFC del repetido, primero se le quita al repetido.
  if p_kind = 'cuenta' and coalesce(v_dup ->> 'rfc', '') <> '' and (v_vals ? 'rfc' or coalesce(v_keep ->> 'rfc', '') = '') then
    update public.accounts set rfc = null where id = p_dup;
    if not v_vals ? 'rfc' then v_vals := v_vals || jsonb_build_object('rfc', v_dup ->> 'rfc'); end if;
  end if;

  if v_vals <> '{}'::jsonb then
    select string_agg(format('%I = r.%I', k, k), ', ') into v_set from jsonb_object_keys(v_vals) k;
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = $2', v_table, v_set, v_table)
      using v_vals, p_keep;
  end if;

  -- Todo lo que apunta al repetido pasa al principal (se buscan las llaves foráneas en la base).
  for fk in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and array_length(c.conkey, 1) = 1
       and c.confrelid = ('public.' || v_table)::regclass
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', fk.tbl, fk.col, fk.col) using p_keep, p_dup;
      get diagnostics v_n = row_count;
      v_moved := v_moved + v_n;
      if v_n > 0 then v_detail := v_detail || jsonb_build_object(fk.tbl::text || '.' || fk.col, v_n); end if;
    exception when others then
      -- Algún renglón no se puede mover (p. ej. ya existe el mismo en el principal): se mueven uno por uno.
      for v_ctid in execute format('select ctid from %s where %I = $1', fk.tbl, fk.col) using p_dup loop
        begin
          execute format('update %s set %I = $1 where ctid = $2', fk.tbl, fk.col) using p_keep, v_ctid;
          v_moved := v_moved + 1;
        exception when others then
          v_left := v_left + 1;
        end;
      end loop;
    end;
  end loop;

  -- Referencias sin llave foránea.
  if p_kind = 'lead' then
    update public.whatsapp_requests set lead_id = p_keep where lead_id = p_dup;
    get diagnostics v_n = row_count; v_moved := v_moved + v_n;
  end if;
  if p_kind = 'cuenta' then
    update public.accounts set parent_account_id = null where id = p_keep and parent_account_id = p_keep;
  end if;

  -- Archivar el repetido con nota.
  if p_kind = 'lead' then
    v_label := coalesce(v_keep ->> 'code', v_keep ->> 'name');
    update public.leads
       set comments = trim(coalesce(comments, '') || E'\n[Unido a ' || v_label || ' el ' || to_char(now() at time zone 'America/Mexico_City', 'DD/MM/YYYY') || ']'),
           custom_fields = coalesce(custom_fields, '{}'::jsonb) || jsonb_build_object('merged_into', p_keep)
     where id = p_dup;
    -- Sale del tablero como «No calificado · duplicado». Si su etapa no lo permite (p. ej. ya es deal), se queda con la nota.
    begin
      update public.leads set stage = 'no_calificado', disqualify_reason = 'duplicado' where id = p_dup;
    exception when others then null;
    end;
  elsif p_kind = 'cuenta' then
    v_label := coalesce(v_keep ->> 'code', v_keep ->> 'legal_name');
    update public.accounts
       set is_active = false,
           notes = trim(coalesce(notes, '') || E'\n[Unida a ' || v_label || ' el ' || to_char(now() at time zone 'America/Mexico_City', 'DD/MM/YYYY') || ']')
     where id = p_dup;
  else
    v_label := trim((v_keep ->> 'first_name') || ' ' || coalesce(v_keep ->> 'last_name', ''));
    update public.contacts
       set is_active = false, is_primary = false,
           notes = trim(coalesce(notes, '') || E'\n[Unido a ' || v_label || ' el ' || to_char(now() at time zone 'America/Mexico_City', 'DD/MM/YYYY') || ']')
     where id = p_dup;
  end if;

  insert into public.audit_log (actor_id, table_name, record_id, action, old_data, new_data)
  values (auth.uid(), v_table, p_keep::text, 'UPDATE', jsonb_build_object('merged_from', p_dup, 'before', v_keep),
          jsonb_build_object('merged_from', p_dup, 'values', v_vals, 'moved', v_detail, 'not_moved', v_left));

  return jsonb_build_object('moved', v_moved, 'not_moved', v_left, 'detail', v_detail);
end $$;
revoke all on function public.crm_merge_records(text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.crm_merge_records(text, uuid, uuid, jsonb) to authenticated;

-- Comprobación (debe dar 3 renglones con «ok»):
select 'grupos' as que, case when exists (select 1 from pg_proc where proname = 'crm_duplicate_groups') then 'ok' end as estado
union all select 'unir', case when exists (select 1 from pg_proc where proname = 'crm_merge_records') then 'ok' end
union all select 'ignorar', case when to_regclass('public.crm_duplicate_ignores') is not null then 'ok' end;

-- Reversa:
-- drop function if exists public.crm_merge_records(text, uuid, uuid, jsonb);
-- drop function if exists public.crm_duplicate_ignore(text, uuid[]);
-- drop function if exists public.crm_duplicate_groups(text);
-- drop function if exists private.name_key(text); drop function if exists private.dup_can(text);
-- drop table if exists public.crm_duplicate_ignores;
