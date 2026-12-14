-- MAYA Systems · Proveedores que llegan por WhatsApp → Compras (14 dic 2026, ADR-080).
-- 1) Datos de proveedor que reúne el asistente (editables en Asistente IA → Configuración).
-- 2) Compras (erp.purchasing.manage) ve las solicitudes de proveedores y su ficha, sin ver el resto de los chats.
-- 3) Estado de seguimiento de Compras: nueva, contactado, descartado.
-- 4) Archivos que mandó el proveedor: Compras los puede abrir (enlace privado), solo los de esas conversaciones.
-- 5) Al asignar a un área, el aviso lleva el teléfono y el enlace a la ficha.
-- 6) Tiempo real (§11) en el canal privado erp:supplier-requests:all.
-- No borra ni cambia mensajes ni solicitudes existentes. Reversa al final.

-- 1) ------------------------------------------------------------------------
alter table public.bot_ai_settings
  add column if not exists supplier_fields jsonb not null default '[
    {"key":"nombre","label":"Nombre","required":true},
    {"key":"empresa","label":"Empresa","required":true},
    {"key":"ofrece","label":"Qué ofrece","required":true,"hint":"Material, producto o servicio que quiere vender a MAYA"},
    {"key":"origen","label":"De dónde son","required":true,"hint":"País y ciudad"},
    {"key":"correo","label":"Correo","required":false},
    {"key":"sitio_web","label":"Sitio web o catálogo","required":false,"hint":"Se guarda como texto; no se abre"}
  ]'::jsonb;
comment on column public.bot_ai_settings.supplier_fields is 'Datos que el asistente reúne cuando la persona es proveedor (para Compras).';

-- 3) ------------------------------------------------------------------------
alter table public.whatsapp_requests
  add column if not exists area_status text not null default 'nueva',
  add column if not exists area_status_by uuid,
  add column if not exists area_status_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'whatsapp_requests_area_status_check') then
    alter table public.whatsapp_requests add constraint whatsapp_requests_area_status_check check (area_status in ('nueva', 'contactado', 'descartado'));
  end if;
end $$;

-- 2) ------------------------------------------------------------------------
create or replace function private.is_purchasing_contact(p_contact uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.routing_contacts rc where rc.id = p_contact and rc.kind = 'compras');
$$;

drop policy if exists whatsapp_requests_compras_select on public.whatsapp_requests;
create policy whatsapp_requests_compras_select on public.whatsapp_requests for select to authenticated
  using (kind = 'area'
         and (select private.has_permission('erp.purchasing.manage'))
         and private.is_purchasing_contact(coalesce(assigned_contact_id, suggested_contact_id)));

create or replace function public.erp_supplier_request_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.whatsapp_requests%rowtype;
begin
  if not private.has_permission('erp.purchasing.manage') then
    raise exception 'Sin permiso para dar seguimiento a proveedores' using errcode = '42501';
  end if;
  if p_status not in ('nueva', 'contactado', 'descartado') then
    raise exception 'Estado no válido' using errcode = '22023';
  end if;
  select * into r from public.whatsapp_requests where id = p_id for update;
  if not found or r.kind <> 'area' or not private.is_purchasing_contact(coalesce(r.assigned_contact_id, r.suggested_contact_id)) then
    raise exception 'Solicitud no encontrada' using errcode = 'P0002';
  end if;
  update public.whatsapp_requests set area_status = p_status, area_status_by = auth.uid(), area_status_at = now() where id = p_id;
end $$;
revoke all on function public.erp_supplier_request_status(uuid, text) from public, anon;
grant execute on function public.erp_supplier_request_status(uuid, text) to authenticated;

-- 4) ------------------------------------------------------------------------
create or replace function public.erp_supplier_request_files(p_id uuid)
returns table (id uuid, media_path text, media_filename text, media_mime text, media_size bigint, msg_type text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.id, m.media_path, m.media_filename, m.media_mime, m.media_size, m.msg_type, m.created_at
    from public.whatsapp_requests r
    join public.messages m on m.conversation_id = r.conversation_id
   where r.id = p_id
     and private.has_permission('erp.purchasing.manage')
     and r.kind = 'area'
     and private.is_purchasing_contact(coalesce(r.assigned_contact_id, r.suggested_contact_id))
     and m.direction = 'in'
     and m.media_path is not null
   order by m.created_at;
$$;
revoke all on function public.erp_supplier_request_files(uuid) from public, anon;
grant execute on function public.erp_supplier_request_files(uuid) to authenticated;

create or replace function private.purchasing_media_ok(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.messages m
      join public.whatsapp_requests r on r.conversation_id = m.conversation_id
     where m.media_path = p_name and m.direction = 'in' and r.kind = 'area'
       and private.is_purchasing_contact(coalesce(r.assigned_contact_id, r.suggested_contact_id)));
$$;

drop policy if exists whatsapp_media_read_compras on storage.objects;
create policy whatsapp_media_read_compras on storage.objects for select to authenticated
  using (bucket_id = 'whatsapp-media'
         and (select private.has_permission('erp.purchasing.manage'))
         and private.purchasing_media_ok(name));

-- 5) ------------------------------------------------------------------------
create or replace function public.crm_assign_request(p_request_id uuid, p_contact_id uuid, p_notes text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_req public.whatsapp_requests%rowtype;
  v_owner uuid;
  v_label text;
  v_kind text;
  v_lead uuid;
  v_type text;
  v_name text;
  v_ad jsonb;
begin
  if not private.has_permission('crm.whatsapp.manage') then
    raise exception 'Sin permiso para asignar solicitudes' using errcode = '42501';
  end if;

  select * into v_req from public.whatsapp_requests where id = p_request_id for update;
  if not found then raise exception 'Solicitud no encontrada' using errcode = 'P0002'; end if;
  if v_req.lead_id is not null then return v_req.lead_id; end if;
  if v_req.status = 'asignado' and v_req.assigned_contact_id = p_contact_id then return null; end if;

  select rc.profile_id, coalesce(sr.name, rc.label), rc.kind into v_owner, v_label, v_kind
    from public.routing_contacts rc left join public.sales_regions sr on sr.id = rc.region_id
   where rc.id = p_contact_id;
  if v_owner is null then
    raise exception 'Este responsable no tiene usuario en MAYA Systems' using errcode = '22023';
  end if;

  v_name := coalesce(nullif(trim(v_req.display_name), ''), 'Prospecto WhatsApp')
            || case when coalesce(v_req.location_text, '') <> '' then ' / ' || v_req.location_text else '' end;
  select c.ad_referral into v_ad from public.conversations c where c.id = v_req.conversation_id;

  if v_req.kind = 'prospecto' then
    select o.code into v_type from public.crm_options o
     where o.list = 'tipo_cliente' and lower(o.label) = lower(trim(coalesce(v_req.profile, '')));

    insert into public.leads (name, owner_id, origin, client_type, location, whatsapp_e164, comments, source_request_id, custom_fields)
    values (left(v_name, 200), v_owner, 'maya_ads', v_type, coalesce(v_req.location_text, ''), v_req.phone_e164,
            trim('Llegó por WhatsApp' || case when coalesce(v_req.profile, '') <> '' then ' · Perfil: ' || v_req.profile else '' end
                 || case when v_ad is not null then E'\nAnuncio: ' || coalesce(nullif(v_ad ->> 'headline', ''), v_ad ->> 'source_id', 'Click-to-WhatsApp') else '' end
                 || case when coalesce(v_req.summary, '') <> '' then E'\nResumen del asistente: ' || v_req.summary else '' end
                 || case when coalesce(trim(p_notes), '') <> '' then E'\n' || trim(p_notes) else '' end),
            v_req.id,
            case when v_ad is not null then jsonb_build_object('anuncio', v_ad - 'ctwa_clid') else '{}'::jsonb end)
    returning id into v_lead;

    insert into public.notifications (user_id, kind, title, body, link)
    values (v_owner, 'lead_asignado', 'Nuevo lead asignado',
            v_name || ' · ' || coalesce(v_req.profile, 'Sin perfil') || '. Contáctalo en máximo 48 horas.',
            '/leads?lead=' || v_lead);
  else
    -- Áreas (Compras y otras): el aviso lleva el teléfono; Compras además abre la ficha del proveedor.
    insert into public.notifications (user_id, kind, title, body, link)
    values (v_owner, 'solicitud_area', 'Nueva solicitud para ' || coalesce(v_label, 'tu área'),
            v_name || coalesce(' · ' || nullif(v_req.profile, ''), '')
              || coalesce(E'\nTel. ' || nullif(v_req.phone_e164, ''), '')
              || coalesce(E'\n' || nullif(v_req.summary, ''), '')
              || coalesce(E'\n' || nullif(trim(p_notes), ''), ''),
            case when v_kind = 'compras' then '/erp/purchases/solicitudes-proveedores?solicitud=' || v_req.id end);
  end if;

  update public.whatsapp_requests
     set status = 'asignado', assigned_contact_id = p_contact_id, assigned_by = auth.uid(),
         assigned_at = now(), notes = coalesce(trim(p_notes), ''), lead_id = v_lead
   where id = v_req.id;

  return v_lead;
end $$;

-- 6) ------------------------------------------------------------------------
create or replace function private.erp_supplier_requests_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if (tg_op <> 'DELETE' and new.kind = 'area' and private.is_purchasing_contact(coalesce(new.assigned_contact_id, new.suggested_contact_id)))
       or (tg_op <> 'INSERT' and old.kind = 'area' and private.is_purchasing_contact(coalesce(old.assigned_contact_id, old.suggested_contact_id))) then
      perform realtime.broadcast_changes('erp:supplier-requests:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists whatsapp_requests_supplier_broadcast on public.whatsapp_requests;
create trigger whatsapp_requests_supplier_broadcast after insert or update or delete on public.whatsapp_requests
  for each row execute function private.erp_supplier_requests_broadcast();

drop policy if exists maya_realtime_erp_supplier_requests_read on realtime.messages;
create policy maya_realtime_erp_supplier_requests_read on realtime.messages for select to authenticated
  using (extension = 'broadcast'
         and (select realtime.topic()) = 'erp:supplier-requests:all'
         and (select private.has_permission('erp.purchasing.manage')));

-- Comprobación (debe dar 6 renglones con «ok»):
select 'supplier_fields' as que, case when exists (select 1 from information_schema.columns where table_name = 'bot_ai_settings' and column_name = 'supplier_fields') then 'ok' end as estado
union all select 'area_status', case when exists (select 1 from information_schema.columns where table_name = 'whatsapp_requests' and column_name = 'area_status') then 'ok' end
union all select 'policy_compras', case when exists (select 1 from pg_policies where policyname = 'whatsapp_requests_compras_select') then 'ok' end
union all select 'media_compras', case when exists (select 1 from pg_policies where policyname = 'whatsapp_media_read_compras') then 'ok' end
union all select 'rpc_status', case when exists (select 1 from pg_proc where proname = 'erp_supplier_request_status') then 'ok' end
union all select 'realtime', case when exists (select 1 from pg_policies where policyname = 'maya_realtime_erp_supplier_requests_read') then 'ok' end;

-- Reversa:
-- drop policy if exists maya_realtime_erp_supplier_requests_read on realtime.messages;
-- drop trigger if exists whatsapp_requests_supplier_broadcast on public.whatsapp_requests;
-- drop function if exists private.erp_supplier_requests_broadcast();
-- drop policy if exists whatsapp_media_read_compras on storage.objects;
-- drop function if exists private.purchasing_media_ok(text);
-- drop function if exists public.erp_supplier_request_files(uuid);
-- drop function if exists public.erp_supplier_request_status(uuid, text);
-- drop policy if exists whatsapp_requests_compras_select on public.whatsapp_requests;
-- drop function if exists private.is_purchasing_contact(uuid);
-- alter table public.whatsapp_requests drop column if exists area_status_at, drop column if exists area_status_by, drop column if exists area_status;
-- alter table public.bot_ai_settings drop column if exists supplier_fields;
-- (crm_assign_request: volver a la versión de 20261211120000 si se necesita)
