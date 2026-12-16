-- Compras: leer el packing list con IA (BL y factura ya se leían, 20261218090000).
--
-- El packing list del proveedor (Excel, CSV, PDF o foto), tal como llega: Claude propone cada placa (bloque, bundle,
-- medidas en cm y mm, m² del documento, número del proveedor) y a qué renglón de la SIPL va. Compras revisa y corrige
-- en una tabla y crea las placas con la misma función de captura (erp_sipl_add_slabs: serie SIPL-n y código MSI).

-- Se puede leer: PDF o foto de hasta 10 MB; el packing list también en Excel o CSV de hasta 5 MB.
create or replace function private.erp_doc_readable(p_type text, p_mime text, p_size bigint)
returns boolean language sql immutable set search_path = '' as $$
  select (p_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') and p_size <= 10485760)
      or (p_type = 'packing_list' and p_mime in ('application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv')
          and p_size <= 5242880);
$$;

update public.import_document_types set ai_read = true, updated_at = now() where code = 'packing_list';
-- Packing lists ya subidos que ahora se pueden leer.
update public.sipl_documents set read_status = 'pendiente'
 where doc_type_code = 'packing_list' and read_status = 'no_aplica' and removed_at is null and private.erp_doc_readable(doc_type_code, mime, size_bytes);

create or replace function public.erp_sipl_doc_add(p_sipl uuid, p_type text, p_path text, p_name text, p_mime text, p_size bigint, p_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_s public.supplier_invoices; v_t public.import_document_types; v_id uuid; v_read text := 'no_aplica';
begin
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status = 'cancelada' then raise exception 'La SIPL está cancelada.' using errcode = '23514'; end if;
  if nullif(p_type, '') is not null then
    select * into v_t from public.import_document_types where code = p_type and is_active;
    if not found then raise exception 'Tipo de documento inválido.' using errcode = '23514'; end if;
  end if;
  if not private.erp_can_manage_sipl_docs() then
    -- Almacén: solo documentos sin precios (fotos, BL, packing list…).
    if not (select private.has_permission('erp.inventory.manage')) or v_t.code is null or v_t.has_prices then
      raise exception 'Este documento lo sube Compras.' using errcode = '42501';
    end if;
  end if;
  if p_path not like p_sipl::text || '/%' or p_path ~ '\.\.' then raise exception 'Archivo inválido.' using errcode = '23514'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'embarques' and name = p_path) then
    raise exception 'El archivo no se subió completo. Intenta de nuevo.' using errcode = '23514';
  end if;
  if (select count(*) from public.sipl_documents where sipl_id = p_sipl and removed_at is null) >= 80 then
    raise exception 'Ya hay 80 archivos en esta SIPL.' using errcode = '23514';
  end if;
  if v_t.ai_read and private.erp_doc_readable(v_t.code, p_mime, p_size) then
    v_read := 'pendiente';
  end if;
  insert into public.sipl_documents (sipl_id, doc_type_code, path, file_name, mime, size_bytes, notes, read_status)
  values (p_sipl, v_t.code, p_path, left(trim(p_name), 200), left(p_mime, 120), p_size, left(nullif(trim(p_notes), ''), 300), v_read)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.erp_sipl_doc_update(p_doc uuid, p_type text, p_notes text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.sipl_documents; v_t public.import_document_types;
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Los documentos los maneja Compras.' using errcode = '42501'; end if;
  select * into d from public.sipl_documents where id = p_doc and removed_at is null for update;
  if not found then raise exception 'El documento no existe.' using errcode = '23503'; end if;
  if nullif(p_type, '') is not null then
    select * into v_t from public.import_document_types where code = p_type and is_active;
    if not found then raise exception 'Tipo de documento inválido.' using errcode = '23514'; end if;
  end if;
  update public.sipl_documents set doc_type_code = v_t.code, notes = left(nullif(trim(p_notes), ''), 300),
    read_status = case
      when read_status in ('no_aplica', 'pendiente') then
        case when v_t.ai_read and private.erp_doc_readable(v_t.code, mime, size_bytes) then 'pendiente' else 'no_aplica' end
      else read_status end
  where id = p_doc;
end $$;

create or replace function public.erp_sipl_doc_read_start(p_doc uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.sipl_documents; v_t public.import_document_types; v_s public.supplier_invoices; v_cfg public.import_document_settings; v_spent numeric;
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'La lectura la pide Compras.' using errcode = '42501'; end if;
  select * into d from public.sipl_documents where id = p_doc and removed_at is null for update;
  if not found then raise exception 'El documento no existe.' using errcode = '23503'; end if;
  select * into v_t from public.import_document_types where code = d.doc_type_code;
  if v_t.code is null or not v_t.ai_read then raise exception 'Este tipo de documento no se lee.' using errcode = '23514'; end if;
  if not private.erp_doc_readable(v_t.code, d.mime, d.size_bytes) then
    raise exception 'Solo se leen PDF o fotos de hasta 10 MB (el packing list también en Excel de hasta 5 MB).' using errcode = '23514';
  end if;
  if d.read_status = 'leyendo' and d.read_started_at > now() - interval '3 minutes' then
    raise exception 'Ya se está leyendo.' using errcode = '23514';
  end if;
  select * into v_cfg from public.import_document_settings;
  if not v_cfg.ai_enabled then raise exception 'La lectura con IA está apagada en Configuración → Compras.' using errcode = '23514'; end if;
  select coalesce(sum(read_cost_usd), 0) into v_spent from public.sipl_documents
   where (read_at at time zone 'America/Mexico_City')::date = (now() at time zone 'America/Mexico_City')::date;
  if v_spent >= v_cfg.daily_budget_usd then
    raise exception 'Se llegó al tope diario de lectura (US$%). Captura a mano o súbelo en Configuración → Compras.', v_cfg.daily_budget_usd using errcode = '23514';
  end if;
  select * into v_s from public.supplier_invoices where id = d.sipl_id;
  update public.sipl_documents set read_status = 'leyendo', read_started_at = now(), read_error = null where id = p_doc;
  return jsonb_build_object(
    'path', d.path, 'mime', d.mime, 'doc_type', v_t.code, 'doc_type_name', v_t.name, 'model', v_cfg.model,
    'sipl', jsonb_build_object('folio', v_s.folio, 'supplier', (select coalesce(a.trade_name, a.legal_name) from public.accounts a where a.id = v_s.supplier_id),
                               'currency', v_s.currency_code, 'invoice_number', v_s.invoice_number, 'containers', v_s.container_number),
    -- Para el packing list: los renglones de la SIPL a los que se reparten las placas.
    'lines', case when v_t.code = 'packing_list' then (
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'description', coalesce(l.description, p.name), 'sku', p.sku,
                                                   'unit', coalesce(l.unit_code, p.unit_code), 'billed_qty', l.billed_qty) order by l.position), '[]')
        from public.supplier_invoice_lines l left join public.products p on p.id = l.product_id
       where l.sipl_id = v_s.id and l.product_id is not null) end);
end $$;

-- Lo leído del packing list. p_result: {slabs: [{line_id?, material?, block?, bundle?, length_cm?, width_cm?, thickness_mm?, qty?, m2_doc?, supplier_ref?, page?}], warnings: [texto]}
-- Solo pasan renglones de esta SIPL y números con sentido; lo demás se descarta o se deja sin medida para que Compras lo vea.
create or replace function private.erp_sipl_doc_finish_packing(d public.sipl_documents, v_s public.supplier_invoices, p_result jsonb, p_cost numeric, p_model text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_slabs jsonb := '[]'; v_e jsonb; v_row jsonb; v_warn jsonb; v_line uuid; v_n int := 0;
  num constant text := '^-?[0-9]+(\.[0-9]+)?$';
begin
  for v_e in select * from jsonb_array_elements(case when jsonb_typeof(p_result -> 'slabs') = 'array' then p_result -> 'slabs' else '[]' end) loop
    exit when v_n >= 2000;
    if jsonb_typeof(v_e) <> 'object' then continue; end if;
    v_line := case when (v_e ->> 'line_id') ~ '^[0-9a-f-]{36}$' then (v_e ->> 'line_id')::uuid end;
    if v_line is not null and not exists (select 1 from public.supplier_invoice_lines where id = v_line and sipl_id = v_s.id and product_id is not null) then
      v_line := null;
    end if;
    v_row := jsonb_strip_nulls(jsonb_build_object(
      'line_id', v_line,
      'material', left(nullif(trim(v_e ->> 'material'), ''), 120),
      'block', left(nullif(trim(v_e ->> 'block'), ''), 60),
      'bundle', left(nullif(trim(v_e ->> 'bundle'), ''), 60),
      'supplier_ref', left(nullif(trim(v_e ->> 'supplier_ref'), ''), 60),
      'length_cm', case when (v_e ->> 'length_cm') ~ num and (v_e ->> 'length_cm')::numeric between 1 and 2000 then round((v_e ->> 'length_cm')::numeric, 1) end,
      'width_cm', case when (v_e ->> 'width_cm') ~ num and (v_e ->> 'width_cm')::numeric between 1 and 2000 then round((v_e ->> 'width_cm')::numeric, 1) end,
      'thickness_mm', case when (v_e ->> 'thickness_mm') ~ num and (v_e ->> 'thickness_mm')::numeric between 1 and 500 then round((v_e ->> 'thickness_mm')::numeric, 1) end,
      'qty', case when (v_e ->> 'qty') ~ num and (v_e ->> 'qty')::numeric > 0 and (v_e ->> 'qty')::numeric < 1000000 then (v_e ->> 'qty')::numeric end,
      'm2_doc', case when (v_e ->> 'm2_doc') ~ num and (v_e ->> 'm2_doc')::numeric > 0 and (v_e ->> 'm2_doc')::numeric < 100 then round((v_e ->> 'm2_doc')::numeric, 4) end,
      'page', case when (v_e ->> 'page') ~ '^[0-9]{1,3}$' then (v_e ->> 'page')::int end));
    -- Un renglón sin medidas ni cantidad no es una placa (encabezados, totales).
    if not (v_row ? 'length_cm' or v_row ? 'width_cm' or v_row ? 'qty' or v_row ? 'm2_doc') then continue; end if;
    v_slabs := v_slabs || jsonb_build_array(v_row);
    v_n := v_n + 1;
  end loop;
  select coalesce(jsonb_agg(left(w, 240)), '[]') into v_warn
    from (select w from jsonb_array_elements_text(case when jsonb_typeof(p_result -> 'warnings') = 'array' then p_result -> 'warnings' else '[]' end) w limit 6) x;
  if v_n = 0 then
    update public.sipl_documents set read_status = 'error', read_error = 'No se encontraron placas en el documento.', read_at = now(),
      read_cost_usd = read_cost_usd + p_cost, read_model = left(p_model, 80) where id = d.id;
    return;
  end if;
  update public.sipl_documents set read_status = 'leido', read_at = now(), read_cost_usd = read_cost_usd + p_cost, read_model = left(p_model, 80),
    extraction = jsonb_build_object('kind', 'packing', 'slabs', v_slabs, 'warnings', v_warn), read_error = null
  where id = d.id;
end $$;

create or replace function public.erp_sipl_doc_read_finish(p_doc uuid, p_ok boolean, p_result jsonb, p_error text, p_tokens_in int, p_tokens_out int, p_model text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.sipl_documents; v_s public.supplier_invoices; v_cfg public.import_document_settings;
  v_fields jsonb := '{}'; v_warn jsonb := '[]'; v_k text; v_v jsonb; v_val jsonb; v_page int; v_cost numeric;
  v_text text[] := array['invoice_number', 'bl_number', 'vessel', 'voyage', 'port_loading', 'port_discharge', 'pedimento_number', 'supplier_name', 'invoice_currency', 'shipment_terms'];
  v_date text[] := array['invoice_date', 'bl_date', 'eta', 'arrived_on', 'customs_cleared_on'];
  v_num text[] := array['invoice_total', 'gross_weight_kg', 'pedimento_exchange_rate'];
begin
  select * into d from public.sipl_documents where id = p_doc for update;
  if not found then return; end if;
  select * into v_cfg from public.import_document_settings;
  v_cost := round((coalesce(p_tokens_in, 0) * v_cfg.price_in_per_mtok + coalesce(p_tokens_out, 0) * v_cfg.price_out_per_mtok) / 1000000.0, 4);
  if not p_ok then
    update public.sipl_documents set read_status = 'error', read_error = left(coalesce(p_error, 'No se pudo leer.'), 300), read_at = now(),
      read_cost_usd = read_cost_usd + v_cost, read_model = left(p_model, 80) where id = p_doc;
    return;
  end if;
  select * into v_s from public.supplier_invoices where id = d.sipl_id;
  if d.doc_type_code = 'packing_list' then
    perform private.erp_sipl_doc_finish_packing(d, v_s, p_result, v_cost, p_model);
    return;
  end if;
  for v_k, v_v in select * from jsonb_each(coalesce(p_result -> 'fields', '{}')) loop
    v_val := v_v -> 'value';
    v_page := case when (v_v ->> 'page') ~ '^\d{1,3}$' then (v_v ->> 'page')::int end;
    if v_val is null or v_val = 'null'::jsonb then continue; end if;
    begin
      if v_k = any (v_text) and jsonb_typeof(v_val) = 'string' and char_length(trim(v_val #>> '{}')) between 1 and 120 then
        v_fields := v_fields || jsonb_build_object(v_k, jsonb_build_object('value', trim(v_val #>> '{}'), 'page', v_page));
      elsif v_k = any (v_date) and jsonb_typeof(v_val) = 'string' and (v_val #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$' then
        perform (v_val #>> '{}')::date;
        if (v_val #>> '{}')::date between date '2015-01-01' and date '2040-12-31' then
          v_fields := v_fields || jsonb_build_object(v_k, jsonb_build_object('value', v_val #>> '{}', 'page', v_page));
        end if;
      elsif v_k = any (v_num) and jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric > 0 then
        v_fields := v_fields || jsonb_build_object(v_k, jsonb_build_object('value', v_val, 'page', v_page));
      elsif v_k = 'containers' and jsonb_typeof(v_val) = 'array' and jsonb_array_length(v_val) between 1 and 12 then
        v_fields := v_fields || jsonb_build_object('container_number', jsonb_build_object('value',
          (select string_agg(upper(regexp_replace(c, '[^A-Za-z0-9]', '', 'g')), ', ') from jsonb_array_elements_text(v_val) c where c ~ '[A-Za-z]{4}'), 'page', v_page));
      end if;
    exception when others then null; -- una fecha imposible no tumba la lectura
    end;
  end loop;
  -- Incoterm solo de la lista conocida.
  if v_fields ? 'shipment_terms' and upper(v_fields -> 'shipment_terms' ->> 'value') not in ('FOB', 'CIF', 'CFR', 'EXW', 'FCA', 'DAP', 'DDP') then
    v_fields := v_fields - 'shipment_terms';
  elsif v_fields ? 'shipment_terms' then
    v_fields := jsonb_set(v_fields, '{shipment_terms,value}', to_jsonb(upper(v_fields -> 'shipment_terms' ->> 'value')));
  end if;
  if v_fields -> 'container_number' ->> 'value' is null then v_fields := v_fields - 'container_number'; end if;
  -- Estado del viaje sugerido con lo que dice el documento (también se aprueba).
  if v_fields ? 'customs_cleared_on' and v_s.transit_status in ('no_enviado', 'listo', 'en_el_mar', 'en_puerto', 'retenido_aduana') then
    v_fields := v_fields || jsonb_build_object('transit_status', jsonb_build_object('value', 'en_camino', 'page', null));
  elsif v_fields ? 'arrived_on' and v_s.transit_status in ('no_enviado', 'listo', 'en_el_mar') then
    v_fields := v_fields || jsonb_build_object('transit_status', jsonb_build_object('value', 'en_puerto', 'page', null));
  elsif v_fields ? 'bl_date' and (v_fields -> 'bl_date' ->> 'value')::date <= (now() at time zone 'America/Mexico_City')::date
        and v_s.transit_status in ('no_enviado', 'listo') then
    v_fields := v_fields || jsonb_build_object('transit_status', jsonb_build_object('value', 'en_el_mar', 'page', null));
  end if;
  -- Avisos del modelo (máximo 6) y revisiones propias.
  select coalesce(jsonb_agg(left(w, 240)), '[]') into v_warn
    from (select w from jsonb_array_elements_text(case when jsonb_typeof(p_result -> 'warnings') = 'array' then p_result -> 'warnings' else '[]' end) w limit 6) x;
  if v_fields ? 'invoice_total' and v_s.total > 0 and abs((v_fields -> 'invoice_total' ->> 'value')::numeric - v_s.total) > greatest(1, v_s.total * 0.005) then
    v_warn := v_warn || to_jsonb(format('El total del documento (%s) no coincide con el de la SIPL (%s).',
      to_char((v_fields -> 'invoice_total' ->> 'value')::numeric, 'FM999,999,990.00'), to_char(v_s.total, 'FM999,999,990.00')));
  end if;
  if v_fields ? 'invoice_currency' and upper(v_fields -> 'invoice_currency' ->> 'value') <> v_s.currency_code then
    v_warn := v_warn || to_jsonb(format('El documento está en %s y la SIPL en %s.', upper(v_fields -> 'invoice_currency' ->> 'value'), v_s.currency_code));
  end if;
  update public.sipl_documents set read_status = 'leido', read_at = now(), read_cost_usd = read_cost_usd + v_cost, read_model = left(p_model, 80),
    extraction = jsonb_build_object('fields', v_fields, 'warnings', v_warn), read_error = null
  where id = p_doc;
end $$;

-- Crear las placas revisadas. p_lines: [{line_id, slabs: [{block, bundle, supplier_ref, length_cm, width_cm, thickness_mm, qty}]}]
-- Las placas vienen de la revisión (Compras pudo corregirlas); la captura las valida igual que a mano.
create or replace function public.erp_sipl_doc_apply_packing(p_doc uuid, p_lines jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare d public.sipl_documents; v jsonb; v_total int := 0; v_n int;
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Las placas del packing list las crea Compras.' using errcode = '42501'; end if;
  select * into d from public.sipl_documents where id = p_doc and removed_at is null for update;
  if not found then raise exception 'El documento no existe.' using errcode = '23503'; end if;
  if d.doc_type_code <> 'packing_list' or d.read_status <> 'leido' then raise exception 'No hay placas leídas por crear.' using errcode = '23514'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'No hay placas por crear.' using errcode = '23514'; end if;
  for v in select * from jsonb_array_elements(p_lines) loop
    if not exists (select 1 from public.supplier_invoice_lines where id = (v ->> 'line_id')::uuid and sipl_id = d.sipl_id) then
      raise exception 'Un renglón no es de esta SIPL.' using errcode = '23514';
    end if;
    if jsonb_array_length(coalesce(v -> 'slabs', '[]')) > 0 then
      v_n := public.erp_sipl_add_slabs((v ->> 'line_id')::uuid, v -> 'slabs');
      v_total := v_total + v_n;
    end if;
  end loop;
  if v_total = 0 then raise exception 'No hay placas por crear.' using errcode = '23514'; end if;
  update public.sipl_documents set read_status = 'aplicado', applied = jsonb_build_object('slabs', v_total), applied_at = now(), applied_by = auth.uid()
   where id = p_doc;
  return v_total;
end $$;

revoke all on function public.erp_sipl_doc_apply_packing(uuid, jsonb) from public, anon;
grant execute on function public.erp_sipl_doc_apply_packing(uuid, jsonb) to authenticated;
revoke all on function private.erp_sipl_doc_finish_packing(public.sipl_documents, public.supplier_invoices, jsonb, numeric, text) from public, anon, authenticated;
grant execute on function private.erp_doc_readable(text, text, bigint) to authenticated;

-- Reversa (si hiciera falta): volver a crear erp_sipl_doc_add, _update, _read_start y _read_finish como en 20261218090000;
-- borrar erp_sipl_doc_apply_packing, private.erp_sipl_doc_finish_packing y private.erp_doc_readable; packing_list.ai_read = false.
