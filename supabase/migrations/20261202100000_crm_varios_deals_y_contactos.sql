-- CRM: un lead puede generar varios deals (un deal = un proyecto) y cada deal lleva varios contactos con su rol.
-- Antes de crear un deal se buscan proyectos parecidos; si es de otra vendedora solo se avisa (decisión de Adrian, 2 dic 2026).
-- No toca tablas del ERP.

-- 1. Rol del contacto en el proyecto (lista editable en Listas del CRM)
alter table public.crm_options drop constraint if exists crm_options_list_check;
alter table public.crm_options add constraint crm_options_list_check check (list = any (array[
  'origen', 'tipo_cliente', 'motivo_no_calificado', 'linea_negocio', 'pronostico', 'motivo_perdida',
  'negocio', 'tipo_proyecto', 'anticipo', 'rol_contacto'
]));
insert into public.crm_options (list, code, label, position) values
  ('rol_contacto', 'arquitecto', 'Arquitecto', 1),
  ('rol_contacto', 'interiorista', 'Interiorista', 2),
  ('rol_contacto', 'constructora', 'Constructora', 3),
  ('rol_contacto', 'desarrollador', 'Desarrollador', 4),
  ('rol_contacto', 'cliente_final', 'Cliente final', 5),
  ('rol_contacto', 'marmolero', 'Marmolero', 6),
  ('rol_contacto', 'otro', 'Otro', 7)
on conflict do nothing;

-- 2. Contactos de cada deal
create table if not exists public.deal_contacts (
  deal_id uuid not null references public.deals(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete restrict,
  role text not null default 'otro' check (role ~ '^[a-z0-9_]{2,40}$'),
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  primary key (deal_id, contact_id)
);
create index if not exists deal_contacts_contact_idx on public.deal_contacts(contact_id);
create index if not exists deal_contacts_created_by_idx on public.deal_contacts(created_by);
create unique index if not exists deal_contacts_one_primary on public.deal_contacts(deal_id) where is_primary;
comment on table public.deal_contacts is 'Personas que participan en un deal (proyecto) y su rol: arquitecto, constructora, cliente final…';

alter table public.deal_contacts enable row level security;
drop policy if exists deal_contacts_select on public.deal_contacts;
create policy deal_contacts_select on public.deal_contacts for select to authenticated
  using (exists (select 1 from public.deals d where d.id = deal_id));
drop policy if exists deal_contacts_insert on public.deal_contacts;
create policy deal_contacts_insert on public.deal_contacts for insert to authenticated
  with check (private.can_update_deal(deal_id));
drop policy if exists deal_contacts_update on public.deal_contacts;
create policy deal_contacts_update on public.deal_contacts for update to authenticated
  using (private.can_update_deal(deal_id)) with check (private.can_update_deal(deal_id));
drop policy if exists deal_contacts_delete on public.deal_contacts;
create policy deal_contacts_delete on public.deal_contacts for delete to authenticated
  using (private.can_update_deal(deal_id));
grant select, insert, update, delete on public.deal_contacts to authenticated;

-- Tiempo real: mismo canal que la actividad del deal (ya protegido por la política de realtime.messages).
create or replace function private.crm_deal_contacts_broadcast()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_deal uuid := coalesce(new.deal_id, old.deal_id);
begin
  begin
    perform realtime.broadcast_changes('crm:activity:deal:' || v_deal, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists deal_contacts_realtime on public.deal_contacts;
create trigger deal_contacts_realtime after insert or update or delete on public.deal_contacts
  for each row execute function private.crm_deal_contacts_broadcast();

drop trigger if exists deal_contacts_audit on public.deal_contacts;
create trigger deal_contacts_audit after insert or update or delete on public.deal_contacts
  for each row execute function private.audit_row();

-- El contacto principal de siempre (deals.contact_id) pasa a la lista.
insert into public.deal_contacts (deal_id, contact_id, role, is_primary, created_by)
select d.id, d.contact_id, 'otro', true, null from public.deals d where d.contact_id is not null
on conflict do nothing;

-- 3. Crear un deal desde un lead (se pueden crear varios). El primero queda como «deal_id» del lead.
create or replace function public.crm_create_deal_from_lead(
  p_lead uuid,
  p_name text,
  p_business_line text default null,
  p_location text default null,
  p_account uuid default null,
  p_contact uuid default null,
  p_role text default 'otro'
) returns uuid
language plpgsql security definer set search_path to '' as $$
declare v_lead public.leads%rowtype; v_deal uuid;
begin
  if not (private.has_permission('crm.deals.create') or private.has_permission('crm.deals.update_all')) then
    raise exception 'Sin permiso para crear deals.' using errcode = '42501';
  end if;
  -- Quien crea el deal debe poder editar el lead (mismas reglas que la política leads_update).
  select * into v_lead from public.leads where id = p_lead for update;
  if not found or not (
    private.has_permission('crm.deals.update_all')
    or (v_lead.owner_id = auth.uid() and private.has_permission('crm.deals.update_own'))
  ) then
    raise exception 'Lead no encontrado o sin permiso.' using errcode = '42501';
  end if;
  if v_lead.stage not in ('calificado', 'deal') then
    raise exception 'Solo un lead calificado genera deals.' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'Escribe el nombre del proyecto.' using errcode = '22023';
  end if;
  if p_account is not null and not private.can_read_account(p_account) then
    raise exception 'No tienes acceso a esa cuenta.' using errcode = '42501';
  end if;
  if p_contact is not null and not exists (
    select 1 from public.contacts c where c.id = p_contact and (
      private.has_permission('crm.accounts.read_all') or c.owner_id = auth.uid()
      or (c.account_id is not null and private.can_read_account(c.account_id))
    )
  ) then
    raise exception 'No tienes acceso a ese contacto.' using errcode = '42501';
  end if;

  insert into public.deals (lead_id, name, owner_id, business_line, location, account_id, contact_id, comments)
  values (v_lead.id, trim(p_name), coalesce(v_lead.owner_id, auth.uid()), nullif(p_business_line, ''),
          nullif(trim(coalesce(p_location, v_lead.location, '')), ''), p_account, p_contact, '')
  returning id into v_deal;

  if p_contact is not null then
    insert into public.deal_contacts (deal_id, contact_id, role, is_primary)
    values (v_deal, p_contact, coalesce(nullif(p_role, ''), 'otro'), true);
  end if;

  update public.leads set deal_id = coalesce(deal_id, v_deal), next_follow_up = null where id = v_lead.id;
  insert into public.crm_activities (lead_id, kind, content, created_by) values (v_lead.id, 'sistema', 'Nuevo deal: ' || trim(p_name), auth.uid());
  insert into public.crm_activities (deal_id, kind, content, created_by) values (v_deal, 'sistema', 'Creado desde el lead ' || v_lead.name, auth.uid());
  return v_deal;
end $$;
revoke all on function public.crm_create_deal_from_lead(uuid, text, text, text, uuid, uuid, text) from public, anon;
grant execute on function public.crm_create_deal_from_lead(uuid, text, text, text, uuid, uuid, text) to authenticated;

-- 4. ¿Ya existe? Busca proyectos, leads y contactos parecidos en TODO el CRM (también de otras vendedoras),
--    pero solo devuelve lo mínimo para avisar: nombre, ciudad, etapa y quién lo atiende.
create or replace function public.crm_find_similar(
  p_text text default null,
  p_location text default null,
  p_phone text default null,
  p_email text default null,
  p_exclude uuid default null
) returns table (kind text, id uuid, name text, location text, stage text, owner_id uuid, owner_name text, reason text, score real, can_open boolean)
language sql stable security definer set search_path to '' as $$
  with q as (
    select nullif(lower(trim(p_text)), '') t, nullif(lower(trim(p_location)), '') loc,
           nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '') ph,
           nullif(lower(trim(p_email)), '') em
  ),
  hits as (
    select 'deal'::text kind, d.id, d.name, d.location, d.stage, d.owner_id,
           case when q.loc is not null and lower(coalesce(d.location, '')) like '%' || q.loc || '%' then 'Mismo nombre y ciudad' else 'Nombre parecido' end reason,
           extensions.similarity(lower(d.name), q.t) + case when q.loc is not null and lower(coalesce(d.location, '')) like '%' || q.loc || '%' then 0.2 else 0 end score
    from public.deals d, q
    where q.t is not null and d.id is distinct from p_exclude and d.stage not in ('perdida')
      and (lower(d.name) operator(extensions.%) q.t or lower(d.name) like '%' || q.t || '%')
    union all
    select 'lead', l.id, l.name, l.location, l.stage, l.owner_id,
           case when q.ph is not null and right(regexp_replace(coalesce(l.whatsapp_e164, ''), '[^0-9]', '', 'g'), 10) = right(q.ph, 10) then 'Mismo teléfono'
                when q.em is not null and lower(l.email) = q.em then 'Mismo correo'
                else 'Nombre parecido' end,
           case when (q.ph is not null and right(regexp_replace(coalesce(l.whatsapp_e164, ''), '[^0-9]', '', 'g'), 10) = right(q.ph, 10))
                  or (q.em is not null and lower(l.email) = q.em) then 1 else extensions.similarity(lower(l.name), coalesce(q.t, '')) end
    from public.leads l, q
    where l.id is distinct from p_exclude and (
      (q.ph is not null and length(q.ph) >= 10 and right(regexp_replace(coalesce(l.whatsapp_e164, ''), '[^0-9]', '', 'g'), 10) = right(q.ph, 10))
      or (q.em is not null and lower(l.email) = q.em)
      or (q.t is not null and lower(l.name) operator(extensions.%) q.t)
    )
    union all
    select 'contact', c.id, trim(c.first_name || ' ' || c.last_name), null, null, c.owner_id,
           case when q.em is not null and lower(c.email) = q.em then 'Mismo correo' else 'Mismo teléfono' end, 1
    from public.contacts c, q
    where c.is_active and (
      (q.ph is not null and length(q.ph) >= 10 and (right(regexp_replace(coalesce(c.phone_e164, ''), '[^0-9]', '', 'g'), 10) = right(q.ph, 10)
                                                 or right(regexp_replace(coalesce(c.whatsapp_e164, ''), '[^0-9]', '', 'g'), 10) = right(q.ph, 10)))
      or (q.em is not null and lower(c.email) = q.em)
    )
  )
  select h.kind, h.id, h.name, h.location, h.stage, h.owner_id, p.full_name, h.reason, h.score::real,
         case h.kind
           when 'deal' then exists (select 1 from public.deals x where x.id = h.id and (private.has_permission('crm.deals.read') or x.owner_id = auth.uid()))
           when 'lead' then exists (select 1 from public.leads x where x.id = h.id and (private.has_permission('crm.deals.read') or x.owner_id = auth.uid()))
           else true
         end
  from hits h left join public.profiles p on p.id = h.owner_id
  where auth.uid() is not null and (private.has_permission('crm.deals.read') or private.has_permission('crm.deals.read_own'))
  order by h.score desc
  limit 8;
$$;
revoke all on function public.crm_find_similar(text, text, text, text, uuid) from public, anon;
grant execute on function public.crm_find_similar(text, text, text, text, uuid) to authenticated;
