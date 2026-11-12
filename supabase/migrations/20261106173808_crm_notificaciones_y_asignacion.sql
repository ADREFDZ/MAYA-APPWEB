-- MAYA Systems · Avisos en la app y asignación de solicitudes de WhatsApp (6 nov 2026)
-- Al asignar una solicitud de prospecto se crea el lead del vendedor (Por contactar, origen MAYA ADS)
-- y se le avisa. Las solicitudes de área (Compras) solo generan el aviso.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('lead_asignado','solicitud_area','crm_alerta','sistema')),
  title text not null,
  body text not null default '',
  link text,
  read_at timestamptz,
  email_status text not null default 'pendiente' check (email_status in ('pendiente','enviado','omitido','error')),
  email_sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications(user_id, created_at desc);
create index if not exists notifications_email_idx on public.notifications(email_status) where email_status = 'pendiente';
comment on table public.notifications is 'Avisos para cada usuario (campana) y cola de correos.';

alter table public.notifications enable row level security;
revoke all on public.notifications from anon;
do $$ begin if not exists (select 1 from pg_policies where schemaname='public' and tablename='notifications') then
create policy notifications_select on public.notifications for select to authenticated using (user_id = (select auth.uid()));
end if; end $$;

-- Marcar avisos como leídos (todos o uno)
create or replace function public.mark_notifications_read(p_id uuid default null)
returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now()
   where user_id = (select auth.uid()) and read_at is null and (p_id is null or id = p_id)
$$;
revoke all on function public.mark_notifications_read(uuid) from public, anon;
grant execute on function public.mark_notifications_read(uuid) to authenticated;

-- Asignar una solicitud: crea el lead y avisa (atómico e idempotente)
create or replace function public.crm_assign_request(p_request_id uuid, p_contact_id uuid, p_notes text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_req public.whatsapp_requests%rowtype;
  v_owner uuid;
  v_label text;
  v_lead uuid;
  v_type text;
  v_name text;
begin
  if not private.has_permission('crm.whatsapp.manage') then
    raise exception 'Sin permiso para asignar solicitudes' using errcode = '42501';
  end if;

  select * into v_req from public.whatsapp_requests where id = p_request_id for update;
  if not found then raise exception 'Solicitud no encontrada' using errcode = 'P0002'; end if;
  if v_req.lead_id is not null then return v_req.lead_id; end if;   -- ya se creó el lead
  if v_req.status = 'asignado' and v_req.assigned_contact_id = p_contact_id then return null; end if;  -- ya avisado

  select rc.profile_id, coalesce(sr.name, rc.label) into v_owner, v_label
    from public.routing_contacts rc left join public.sales_regions sr on sr.id = rc.region_id
   where rc.id = p_contact_id;
  if v_owner is null then
    raise exception 'Este responsable no tiene usuario en MAYA Systems' using errcode = '22023';
  end if;

  v_name := coalesce(nullif(trim(v_req.display_name), ''), 'Prospecto WhatsApp')
            || case when coalesce(v_req.location_text, '') <> '' then ' / ' || v_req.location_text else '' end;

  if v_req.kind = 'prospecto' then
    select o.code into v_type from public.crm_options o
     where o.list = 'tipo_cliente' and lower(o.label) = lower(trim(coalesce(v_req.profile, '')));

    insert into public.leads (name, owner_id, origin, client_type, location, whatsapp_e164, comments, source_request_id)
    values (left(v_name, 200), v_owner, 'maya_ads', v_type, coalesce(v_req.location_text, ''), v_req.phone_e164,
            trim('Llegó por WhatsApp' || case when coalesce(v_req.profile, '') <> '' then ' · Perfil: ' || v_req.profile else '' end
                 || case when coalesce(trim(p_notes), '') <> '' then E'\n' || trim(p_notes) else '' end),
            v_req.id)
    returning id into v_lead;

    insert into public.notifications (user_id, kind, title, body, link)
    values (v_owner, 'lead_asignado', 'Nuevo lead asignado',
            v_name || ' · ' || coalesce(v_req.profile, 'Sin perfil') || '. Contáctalo en máximo 48 horas.',
            '/leads?lead=' || v_lead);
  else
    insert into public.notifications (user_id, kind, title, body, link)
    values (v_owner, 'solicitud_area', 'Nueva solicitud para ' || coalesce(v_label, 'tu área'),
            v_name || coalesce(' · ' || nullif(v_req.profile, ''), '') || coalesce(E'\n' || nullif(trim(p_notes), ''), ''),
            null);
  end if;

  update public.whatsapp_requests
     set status = 'asignado', assigned_contact_id = p_contact_id, assigned_by = auth.uid(),
         assigned_at = now(), notes = coalesce(trim(p_notes), ''), lead_id = v_lead
   where id = v_req.id;

  return v_lead;
end $$;
revoke all on function public.crm_assign_request(uuid, uuid, text) from public, anon;
grant execute on function public.crm_assign_request(uuid, uuid, text) to authenticated;
