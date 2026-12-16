-- Compras: conciliación de la importación (pedimento contra factura, SIPL, packing list y facturas del agente).
--
-- La IA solo lee el pedimento completo (valor comercial, valor en aduana, contribuciones, fracción y tasa, m²).
-- Las comparaciones las hace esta función con reglas fijas y tolerancia de $1: factura declarada, valor comercial,
-- tipo de cambio contra el FIX de Banxico, valor en aduana recalculado, IGI = valor en aduana × tasa, IVA = 16 % de
-- (valor en aduana + IGI + DTA + PRV), m² contra el packing list, contenedores, y cada contribución contra lo que
-- se capturó en las facturas del agente aduanal ligadas a la SIPL. Cada diferencia se explica con una nota.

insert into public.import_document_types (code, name, required, has_prices, stage, ai_read, position) values
  ('certificado_fumigacion', 'Certificado de fumigación', false, false, 'antes', false, 45),
  ('declaracion_exportacion', 'Declaración de exportación del país de origen', false, true, 'antes', false, 47)
on conflict (code) do nothing;

create or replace function public.erp_sipl_doc_read_finish(p_doc uuid, p_ok boolean, p_result jsonb, p_error text, p_tokens_in int, p_tokens_out int, p_model text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.sipl_documents; v_s public.supplier_invoices; v_cfg public.import_document_settings;
  v_fields jsonb := '{}'; v_warn jsonb := '[]'; v_k text; v_v jsonb; v_val jsonb; v_page int; v_cost numeric;
  v_text text[] := array['invoice_number', 'bl_number', 'vessel', 'voyage', 'port_loading', 'port_discharge', 'pedimento_number', 'supplier_name', 'invoice_currency', 'shipment_terms', 'aduana', 'fraccion', 'valor_comercial_moneda'];
  v_date text[] := array['invoice_date', 'bl_date', 'eta', 'arrived_on', 'customs_cleared_on'];
  v_num text[] := array['invoice_total', 'gross_weight_kg', 'pedimento_exchange_rate', 'valor_comercial', 'valor_aduana', 'm2_declarados'];
  -- Pueden venir en cero (fracción exenta, sin incrementables).
  v_num0 text[] := array['igi', 'dta', 'prv', 'iva_importacion', 'incrementables', 'tasa_igi', 'total_contribuciones'];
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
      elsif v_k = any (v_num0) and jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric >= 0 and (v_val #>> '{}')::numeric < 1000000000 then
        v_fields := v_fields || jsonb_build_object(v_k, jsonb_build_object('value', v_val, 'page', v_page));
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

-- ------------------------------------------------------------------ notas de las diferencias y cierre
create table if not exists public.sipl_recon_notes (
  id uuid primary key default gen_random_uuid(),
  sipl_id uuid not null references public.supplier_invoices(id),
  concept text not null check (concept ~ '^[a-z0-9_]{2,40}$'),
  note text not null check (char_length(trim(note)) between 3 and 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  unique (sipl_id, concept)
);
comment on table public.sipl_recon_notes is 'Explicación de cada diferencia de la conciliación de la importación (quién y cuándo).';
alter table public.sipl_recon_notes enable row level security;
drop policy if exists sipl_recon_notes_select on public.sipl_recon_notes;
create policy sipl_recon_notes_select on public.sipl_recon_notes for select to authenticated using ((select private.erp_can_see_purchase_costs()));
grant select on public.sipl_recon_notes to authenticated;
revoke insert, update, delete on public.sipl_recon_notes from anon, authenticated;

alter table public.supplier_invoices
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciled_by uuid references auth.users(id) on delete set null;
grant select (reconciled_at, reconciled_by) on public.supplier_invoices to authenticated;

-- Tipo de cambio de referencia del pedimento: el FIX del día hábil anterior al pago (Banxico, por fecha del FIX)
-- o el publicado en el DOF hasta el día del pago (el DOF de un día trae el FIX del día hábil anterior).
create or replace function private.erp_fix_for_payment(p_paid date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select rate from public.exchange_rates where currency_code = 'USD' and base_currency_code = 'MXN' and source = 'banxico'
       and rate_date < p_paid and rate_date >= p_paid - 7 order by rate_date desc limit 1),
    (select rate from public.exchange_rates where currency_code = 'USD' and base_currency_code = 'MXN' and source = 'dof'
       and rate_date <= p_paid and rate_date >= p_paid - 7 order by rate_date desc limit 1));
$$;

-- La conciliación: un renglón por concepto. Estado: cuadra · revisar · falta · sin_dato · explicada (revisar/falta con nota).
create or replace function public.erp_sipl_reconcile(p_sipl uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.supplier_invoices; d public.sipl_documents; f jsonb;
  v_rows jsonb := '[]'; v_ped jsonb; v_m2 numeric; v_fix numeric; v_tc numeric; v_vc numeric; v_va numeric; v_inc numeric;
  v_igi numeric; v_dta numeric; v_prv numeric; v_iva numeric; v_tasa numeric;
  c_igi numeric; c_dta numeric; c_prv numeric; c_iva numeric; v_src text;
  fnum constant text := '^-?[0-9]+(\.[0-9]+)?$';
begin
  if not private.erp_can_see_purchase_costs() then raise exception 'La conciliación la ve Compras o Finanzas.' using errcode = '42501'; end if;
  select * into s from public.supplier_invoices where id = p_sipl;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  -- El pedimento leído más reciente.
  select * into d from public.sipl_documents
   where sipl_id = p_sipl and doc_type_code = 'pedimento' and removed_at is null and read_status in ('leido', 'aplicado') and extraction ? 'fields'
   order by read_at desc nulls last limit 1;
  if d.id is null then
    return jsonb_build_object('pedimento', null, 'rows', '[]'::jsonb, 'reconciled_at', s.reconciled_at, 'reconciled_by', s.reconciled_by);
  end if;
  f := d.extraction -> 'fields';
  v_tc := case when (f -> 'pedimento_exchange_rate' ->> 'value') ~ fnum then (f -> 'pedimento_exchange_rate' ->> 'value')::numeric end;
  v_vc := case when (f -> 'valor_comercial' ->> 'value') ~ fnum then (f -> 'valor_comercial' ->> 'value')::numeric end;
  v_va := case when (f -> 'valor_aduana' ->> 'value') ~ fnum then (f -> 'valor_aduana' ->> 'value')::numeric end;
  v_inc := coalesce(case when (f -> 'incrementables' ->> 'value') ~ fnum then (f -> 'incrementables' ->> 'value')::numeric end, 0);
  v_igi := case when (f -> 'igi' ->> 'value') ~ fnum then (f -> 'igi' ->> 'value')::numeric end;
  v_dta := case when (f -> 'dta' ->> 'value') ~ fnum then (f -> 'dta' ->> 'value')::numeric end;
  v_prv := case when (f -> 'prv' ->> 'value') ~ fnum then (f -> 'prv' ->> 'value')::numeric end;
  v_iva := case when (f -> 'iva_importacion' ->> 'value') ~ fnum then (f -> 'iva_importacion' ->> 'value')::numeric end;
  v_tasa := case when (f -> 'tasa_igi' ->> 'value') ~ fnum then (f -> 'tasa_igi' ->> 'value')::numeric end;
  v_ped := jsonb_build_object('doc_id', d.id, 'file_name', d.file_name, 'number', f -> 'pedimento_number' ->> 'value',
    'paid_on', f -> 'customs_cleared_on' ->> 'value', 'aduana', f -> 'aduana' ->> 'value', 'fraccion', f -> 'fraccion' ->> 'value');

  -- Mercancía
  v_rows := v_rows || private.erp_recon_row('mercancia', 'factura', 'Factura declarada', to_jsonb(f -> 'invoice_number' ->> 'value'), to_jsonb(s.invoice_number), 'SIPL',
    case when f -> 'invoice_number' ->> 'value' is null or s.invoice_number is null then null
         when upper(regexp_replace(f -> 'invoice_number' ->> 'value', '[^A-Za-z0-9,]', '', 'g')) like '%' || upper(regexp_replace(s.invoice_number, '[^A-Za-z0-9]', '', 'g')) || '%' then 0 else 1 end, 0, null);
  v_rows := v_rows || private.erp_recon_row('mercancia', 'valor_comercial', 'Valor comercial (' || coalesce(f -> 'valor_comercial_moneda' ->> 'value', s.currency_code) || ')',
    to_jsonb(v_vc), to_jsonb(nullif(s.total, 0)), 'factura en la SIPL', case when v_vc is null or nullif(s.total, 0) is null then null else v_vc - s.total end, 1, 'money');
  v_fix := private.erp_fix_for_payment(nullif(f -> 'customs_cleared_on' ->> 'value', '')::date);
  v_rows := v_rows || private.erp_recon_row('mercancia', 'tipo_cambio', 'Tipo de cambio', to_jsonb(v_tc), to_jsonb(v_fix), 'FIX de Banxico del día hábil anterior al pago',
    case when v_tc is null or v_fix is null then null else v_tc - v_fix end, 0.00005, 'fx');
  v_rows := v_rows || private.erp_recon_row('mercancia', 'valor_aduana', 'Valor en aduana (MXN)', to_jsonb(v_va),
    to_jsonb(case when v_vc is not null and v_tc is not null then round(v_vc * v_tc + v_inc) end), 'calculado: valor comercial × TC + incrementables',
    case when v_va is null or v_vc is null or v_tc is null then null else v_va - round(v_vc * v_tc + v_inc) end, 1, 'money');
  select sum(m.area_m2) into v_m2 from public.stock_unit_measures m join public.stock_units u on u.id = m.stock_unit_id
    join public.supplier_invoice_lines l on l.id = u.supplier_invoice_line_id
   where l.sipl_id = p_sipl and m.stage = case when s.status = 'recibida' then 'recibida' else 'packing_list' end;
  v_rows := v_rows || private.erp_recon_row('mercancia', 'm2', 'm² declarados', f -> 'm2_declarados' -> 'value', to_jsonb(v_m2),
    case when s.status = 'recibida' then 'placas recibidas' else 'packing list (placas)' end,
    case when f -> 'm2_declarados' ->> 'value' is null or v_m2 is null then null else (f -> 'm2_declarados' ->> 'value')::numeric - v_m2 end,
    greatest(0.1, coalesce(v_m2, 0) * 0.005), 'qty');
  v_rows := v_rows || private.erp_recon_row('mercancia', 'contenedores', 'Contenedores', to_jsonb(f -> 'container_number' ->> 'value'), to_jsonb(s.container_number), 'SIPL',
    case when f -> 'container_number' ->> 'value' is null or s.container_number is null then null
         when (select array_agg(x order by x) from unnest(regexp_split_to_array(upper(regexp_replace(f -> 'container_number' ->> 'value', '[^A-Za-z0-9,]', '', 'g')), ',')) x where x <> '')
            = (select array_agg(x order by x) from unnest(regexp_split_to_array(upper(regexp_replace(s.container_number, '[^A-Za-z0-9,]', '', 'g')), ',')) x where x <> '') then 0 else 1 end, 0, null);
  v_rows := v_rows || private.erp_recon_row('calculos', 'igi_calculo', 'IGI = valor en aduana × tasa' || coalesce(' (' || (v_tasa)::text || ' %' || coalesce(', fracción ' || (f -> 'fraccion' ->> 'value'), '') || ')', ''),
    to_jsonb(v_igi), to_jsonb(case when v_va is not null and v_tasa is not null then round(v_va * v_tasa / 100) end), 'cálculo con los datos del pedimento',
    case when v_igi is null or v_va is null or v_tasa is null then null else v_igi - round(v_va * v_tasa / 100) end, 1, 'money');
  v_rows := v_rows || private.erp_recon_row('calculos', 'iva_calculo', 'IVA = 16 % de (valor en aduana + IGI + DTA + PRV)', to_jsonb(v_iva),
    to_jsonb(case when v_va is not null then round((v_va + coalesce(v_igi, 0) + coalesce(v_dta, 0) + coalesce(v_prv, 0)) * 0.16) end), 'cálculo con los datos del pedimento',
    case when v_iva is null or v_va is null then null else v_iva - round((v_va + coalesce(v_igi, 0) + coalesce(v_dta, 0) + coalesce(v_prv, 0)) * 0.16) end, 1, 'money');

  -- Impuestos contra lo capturado en las facturas del agente ligadas a la SIPL (en pesos).
  select
    sum(l.line_total * coalesce(b.exchange_rate, 1)) filter (where l.service ~* '\yIGI\y' or coalesce(l.description, '') ~* '\yIGI\y|impuesto general'),
    sum(l.line_total * coalesce(b.exchange_rate, 1)) filter (where l.service ~* '\yDTA\y' or coalesce(l.description, '') ~* '\yDTA\y|derecho de tr'),
    sum(l.line_total * coalesce(b.exchange_rate, 1)) filter (where l.service ~* '\yPRV\y|\yPREV\y' or coalesce(l.description, '') ~* '\yPRV\y|prevalid'),
    sum(l.line_total * coalesce(b.exchange_rate, 1)) filter (where l.expense_type_code = 'iva_importacion' or coalesce(l.service, '') ~* 'IVA' and coalesce(l.description, '') ~* 'import|pedimento' or coalesce(l.description, '') ~* 'IVA (de )?import|IVA pedimento'),
    string_agg(distinct coalesce(a.trade_name, a.legal_name) || coalesce(' · ' || b.invoice_number, ''), ', ')
    into c_igi, c_dta, c_prv, c_iva, v_src
    from public.vendor_bill_lines l join public.vendor_bills b on b.id = l.bill_id left join public.accounts a on a.id = b.vendor_id
   where b.sipl_id = p_sipl and b.status <> 'cancelada';
  v_rows := v_rows || private.erp_recon_row('impuestos', 'igi', 'IGI (impuesto general de importación)', to_jsonb(v_igi), to_jsonb(c_igi), case when c_igi is null then 'no se ha capturado' else v_src end,
    case when v_igi is null then null when c_igi is null then case when v_igi = 0 then 0 else -v_igi end else c_igi - v_igi end, 1, 'money');
  v_rows := v_rows || private.erp_recon_row('impuestos', 'dta', 'DTA (derecho de trámite aduanero)', to_jsonb(v_dta), to_jsonb(c_dta), case when c_dta is null then 'no se ha capturado' else v_src end,
    case when v_dta is null then null when c_dta is null then case when v_dta = 0 then 0 else -v_dta end else c_dta - v_dta end, 1, 'money');
  v_rows := v_rows || private.erp_recon_row('impuestos', 'prv', 'PRV (prevalidación)', to_jsonb(v_prv), to_jsonb(c_prv), case when c_prv is null then 'no se ha capturado' else v_src end,
    case when v_prv is null then null when c_prv is null then case when v_prv = 0 then 0 else -v_prv end else c_prv - v_prv end, 1, 'money');
  v_rows := v_rows || private.erp_recon_row('impuestos', 'iva', 'IVA de importación', to_jsonb(v_iva), to_jsonb(c_iva), case when c_iva is null then 'no se ha capturado' else v_src end,
    case when v_iva is null then null when c_iva is null then case when v_iva = 0 then 0 else -v_iva end else c_iva - v_iva end, 1, 'money');

  -- Notas (diferencias explicadas)
  select coalesce(jsonb_agg(case when n.concept is null then r else r || jsonb_build_object('note', n.note, 'note_by', n.created_by, 'note_at', n.created_at,
           'state', case when r ->> 'state' in ('revisar', 'falta') then 'explicada' else r ->> 'state' end) end), '[]')
    into v_rows
    from jsonb_array_elements(v_rows) r left join public.sipl_recon_notes n on n.sipl_id = p_sipl and n.concept = r ->> 'key';
  return jsonb_build_object('pedimento', v_ped, 'rows', v_rows, 'reconciled_at', s.reconciled_at, 'reconciled_by', s.reconciled_by);
end $$;

-- Un renglón: estado según la diferencia y la tolerancia (null = falta un dato para comparar).
create or replace function private.erp_recon_row(p_group text, p_key text, p_label text, p_ped jsonb, p_ours jsonb, p_source text, p_diff numeric, p_tol numeric, p_kind text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('group', p_group, 'key', p_key, 'label', p_label, 'ped', p_ped, 'ours', p_ours, 'source', p_source, 'diff', p_diff, 'kind', p_kind,
    'state', case
      when p_ped is null or p_ped = 'null'::jsonb then 'sin_dato'
      when p_group = 'impuestos' and (p_ours is null or p_ours = 'null'::jsonb) and p_diff <> 0 then 'falta'
      when p_diff is null then 'sin_dato'
      when abs(p_diff) <= p_tol then 'cuadra'
      else 'revisar' end);
$$;

create or replace function public.erp_sipl_recon_note(p_sipl uuid, p_concept text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ((select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.landed_cost.manage'))
          or (select private.has_permission('finance.payables.manage'))) then
    raise exception 'Las diferencias las explica Compras o Cuentas por pagar.' using errcode = '42501';
  end if;
  if nullif(trim(p_note), '') is null then
    delete from public.sipl_recon_notes where sipl_id = p_sipl and concept = p_concept;
  else
    insert into public.sipl_recon_notes (sipl_id, concept, note) values (p_sipl, p_concept, left(trim(p_note), 500))
    on conflict (sipl_id, concept) do update set note = excluded.note, created_at = now(), created_by = auth.uid();
  end if;
  update public.supplier_invoices set reconciled_at = null, reconciled_by = null, updated_at = now() where id = p_sipl and reconciled_at is not null;
end $$;

-- Conciliada: todo cuadra o está explicado. (Se puede quitar la marca con p_on = false.)
create or replace function public.erp_sipl_recon_close(p_sipl uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not ((select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('finance.payables.manage'))) then
    raise exception 'La conciliación la cierra Compras o Cuentas por pagar.' using errcode = '42501';
  end if;
  if p_on then
    v := public.erp_sipl_reconcile(p_sipl);
    if v -> 'pedimento' is null or v -> 'pedimento' = 'null'::jsonb then raise exception 'Primero sube y lee el pedimento.' using errcode = '23514'; end if;
    if exists (select 1 from jsonb_array_elements(v -> 'rows') r where r ->> 'state' in ('revisar', 'falta')) then
      raise exception 'Hay diferencias sin explicar: agrega una nota a cada una.' using errcode = '23514';
    end if;
  end if;
  update public.supplier_invoices set reconciled_at = case when p_on then now() end, reconciled_by = case when p_on then auth.uid() end, updated_at = now()
   where id = p_sipl;
end $$;

-- Guarda FIX de Banxico por fecha (la función leer-documento los trae para pedimentos de fechas pasadas).
create or replace function public.erp_save_banxico_fix(p_rates jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare v jsonb; n int := 0;
begin
  for v in select * from jsonb_array_elements(coalesce(p_rates, '[]')) loop
    if (v ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$' and (v ->> 'rate') ~ '^[0-9]+(\.[0-9]+)?$' and (v ->> 'rate')::numeric between 5 and 100 then
      insert into public.exchange_rates (currency_code, base_currency_code, rate_date, rate, source)
      values ('USD', 'MXN', (v ->> 'date')::date, (v ->> 'rate')::numeric, 'banxico')
      on conflict (currency_code, base_currency_code, rate_date, source) do nothing;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

drop trigger if exists sipl_recon_notes_realtime on public.sipl_recon_notes;
create trigger sipl_recon_notes_realtime after insert or update or delete on public.sipl_recon_notes
  for each row execute function private.erp_broadcast_purchasing();
drop trigger if exists sipl_recon_notes_audit on public.sipl_recon_notes;
create trigger sipl_recon_notes_audit after insert or update or delete on public.sipl_recon_notes
  for each row execute function private.audit_row();

revoke all on function public.erp_sipl_reconcile(uuid), public.erp_sipl_recon_note(uuid, text, text), public.erp_sipl_recon_close(uuid, boolean) from public, anon;
grant execute on function public.erp_sipl_reconcile(uuid), public.erp_sipl_recon_note(uuid, text, text), public.erp_sipl_recon_close(uuid, boolean) to authenticated;
revoke all on function public.erp_save_banxico_fix(jsonb) from public, anon, authenticated;
grant execute on function public.erp_save_banxico_fix(jsonb) to service_role;
revoke all on function private.erp_fix_for_payment(date), private.erp_recon_row(text, text, text, jsonb, jsonb, text, numeric, numeric, text) from public, anon, authenticated;

-- Reversa (si hiciera falta): borrar erp_sipl_reconcile, erp_sipl_recon_note, erp_sipl_recon_close, erp_save_banxico_fix,
-- private.erp_fix_for_payment, private.erp_recon_row, la tabla sipl_recon_notes, las columnas reconciled_* y los dos tipos de documento;
-- volver a crear erp_sipl_doc_read_finish como en 20261218120000.
