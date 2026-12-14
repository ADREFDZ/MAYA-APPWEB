-- Solicitudes de WhatsApp: no perder datos (14 dic 2026)
-- 1) Al asignar a un vendedor, el lead recibe todo lo que juntó el asistente
--    (correo, empresa, contacto, necesidad, material) y la copia completa en custom_fields.whatsapp.
-- 2) Compras (erp.purchasing.manage) puede corregir y borrar solicitudes de proveedores.

-- 1) ------------------------------------------------------------------------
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
  v_data jsonb;
  v_extra text;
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

  v_data := case when jsonb_typeof(v_req.details -> 'data') = 'object' then v_req.details -> 'data' else '{}'::jsonb end;
  v_name := coalesce(nullif(trim(v_req.display_name), ''), 'Prospecto WhatsApp')
            || case when coalesce(v_req.location_text, '') <> '' then ' / ' || v_req.location_text else '' end;
  select c.ad_referral into v_ad from public.conversations c where c.id = v_req.conversation_id;

  -- Datos que no tienen columna propia: van en el texto para que el vendedor los vea.
  select string_agg(initcap(replace(e.key, '_', ' ')) || ': ' || e.value, E'\n' order by e.key) into v_extra
    from jsonb_each_text(v_data) e
   where e.key not in ('nombre', 'perfil', 'ubicacion', 'correo', 'empresa') and coalesce(trim(e.value), '') <> '';

  if v_req.kind = 'prospecto' then
    select o.code into v_type from public.crm_options o
     where o.list = 'tipo_cliente' and lower(o.label) = lower(trim(coalesce(v_req.profile, '')));

    insert into public.leads (name, owner_id, origin, client_type, location, whatsapp_e164, email, company, contact_name,
                              comments, source_request_id, custom_fields)
    values (left(v_name, 200), v_owner, 'maya_ads', v_type, coalesce(v_req.location_text, ''), v_req.phone_e164,
            nullif(left(trim(coalesce(v_data ->> 'correo', '')), 200), ''),
            nullif(left(trim(coalesce(v_data ->> 'empresa', '')), 200), ''),
            nullif(left(trim(coalesce(v_data ->> 'nombre', '')), 200), ''),
            trim('Llegó por WhatsApp' || case when coalesce(v_req.profile, '') <> '' then ' · Perfil: ' || v_req.profile else '' end
                 || case when v_ad is not null then E'\nAnuncio: ' || coalesce(nullif(v_ad ->> 'headline', ''), v_ad ->> 'source_id', 'Click-to-WhatsApp') else '' end
                 || case when coalesce(v_extra, '') <> '' then E'\n' || v_extra else '' end
                 || case when coalesce(v_req.summary, '') <> '' then E'\nResumen del asistente: ' || v_req.summary else '' end
                 || case when coalesce(trim(p_notes), '') <> '' then E'\n' || trim(p_notes) else '' end),
            v_req.id,
            jsonb_strip_nulls(jsonb_build_object(
              'anuncio', case when v_ad is not null then v_ad - 'ctwa_clid' end,
              'whatsapp', case when v_data <> '{}'::jsonb then v_data end)))
    returning id into v_lead;

    insert into public.notifications (user_id, kind, title, body, link)
    values (v_owner, 'lead_asignado', 'Nuevo lead asignado',
            v_name || ' · ' || coalesce(v_req.profile, 'Sin perfil') || '. Contáctalo en máximo 48 horas.',
            '/leads?lead=' || v_lead);
  else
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

-- 2) ------------------------------------------------------------------------
-- Corregir una solicitud de proveedor: nombre, de dónde es, resumen y datos (texto corto, máx. 20 datos).
create or replace function public.erp_supplier_request_update(p_id uuid, p_display_name text, p_location text, p_summary text, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.whatsapp_requests%rowtype;
  v_clean jsonb := '{}'::jsonb;
  e record;
begin
  if not private.has_permission('erp.purchasing.manage') then
    raise exception 'Sin permiso para editar proveedores' using errcode = '42501';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Datos no válidos' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_data)) > 20 then
    raise exception 'Demasiados datos' using errcode = '22023';
  end if;
  for e in select key, value from jsonb_each(p_data) loop
    if e.key !~ '^[a-z][a-z0-9_]{0,39}$' or jsonb_typeof(e.value) <> 'string' or char_length(e.value #>> '{}') > 300 then
      raise exception 'Dato no válido: %', left(e.key, 40) using errcode = '22023';
    end if;
    if trim(e.value #>> '{}') <> '' then
      v_clean := v_clean || jsonb_build_object(e.key, trim(e.value #>> '{}'));
    end if;
  end loop;
  if char_length(coalesce(p_display_name, '')) > 200 or char_length(coalesce(p_location, '')) > 200
     or char_length(coalesce(p_summary, '')) > 2000 then
    raise exception 'Texto demasiado largo' using errcode = '22023';
  end if;

  select * into r from public.whatsapp_requests where id = p_id for update;
  if not found or r.kind <> 'area' or not private.is_purchasing_contact(coalesce(r.assigned_contact_id, r.suggested_contact_id)) then
    raise exception 'Solicitud no encontrada' using errcode = 'P0002';
  end if;

  update public.whatsapp_requests
     set display_name = nullif(trim(coalesce(p_display_name, '')), ''),
         location_text = nullif(trim(coalesce(p_location, '')), ''),
         summary = nullif(trim(coalesce(p_summary, '')), ''),
         details = jsonb_set(coalesce(r.details, '{}'::jsonb), '{data}', v_clean)
   where id = p_id;
end $$;
revoke all on function public.erp_supplier_request_update(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.erp_supplier_request_update(uuid, text, text, text, jsonb) to authenticated;

-- Borrar definitivamente (queda registro en la bitácora de auditoría; el chat y sus archivos no se tocan).
create or replace function public.erp_supplier_request_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.whatsapp_requests%rowtype;
begin
  if not private.has_permission('erp.purchasing.manage') then
    raise exception 'Sin permiso para borrar proveedores' using errcode = '42501';
  end if;
  select * into r from public.whatsapp_requests where id = p_id for update;
  if not found or r.kind <> 'area' or not private.is_purchasing_contact(coalesce(r.assigned_contact_id, r.suggested_contact_id)) then
    raise exception 'Solicitud no encontrada' using errcode = 'P0002';
  end if;
  delete from public.whatsapp_requests where id = p_id;
end $$;
revoke all on function public.erp_supplier_request_delete(uuid) from public, anon;
grant execute on function public.erp_supplier_request_delete(uuid) to authenticated;

-- Comprobación (debe dar 2 renglones con «ok»):
select 'rpc_update' as que, case when exists (select 1 from pg_proc where proname = 'erp_supplier_request_update') then 'ok' end as estado
union all select 'rpc_delete', case when exists (select 1 from pg_proc where proname = 'erp_supplier_request_delete') then 'ok' end;

-- Reversa:
-- drop function if exists public.erp_supplier_request_delete(uuid);
-- drop function if exists public.erp_supplier_request_update(uuid, text, text, text, jsonb);
-- (crm_assign_request: volver a la versión de 20261214160000)
