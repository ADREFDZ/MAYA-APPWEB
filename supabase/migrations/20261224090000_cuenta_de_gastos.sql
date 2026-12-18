-- Compras: registrar la cuenta de gastos del agente aduanal desde su ZIP (ADR-118).
--
-- El navegador abre el ZIP, lee los XML (CFDI) y el texto de cada PDF y decide qué es cada archivo: el pedimento
-- pagado, la cuenta de gastos, el comprobante del anticipo, el PDF de cada CFDI, una factura sin XML, otro documento
-- del embarque, un borrador o un documento de otro cliente (estos dos no se guardan). Los que sirven se guardan como
-- documentos de la SIPL; la IA lee el pedimento (con sus partidas), la cuenta de gastos, el comprobante y las facturas
-- sin XML. El servidor vuelve a leer los XML guardados y arma lo que se registra; Compras revisa y confirma.
--
-- Al confirmar (erp_cg_register, todo o nada):
-- * Una factura de gasto por CFDI (con su UUID: no se registra dos veces). El IVA va aparte. Las de terceros que pagó
--   el agente llevan «pagada por» el agente.
-- * Los impuestos del pedimento como gasto del agente: DTA y PRV (DTA y prevalidación), IGI (por fracción), otras
--   contribuciones al costo y el IVA de importación fuera del costo.
-- * La fracción y la tasa de IGI de cada renglón de la SIPL, tomadas de las partidas del pedimento.
-- * El anticipo al agente (o el que ya estaba registrado) se aplica a sus facturas y a las que pagó por cuenta de MAYA;
--   lo que sobra queda como anticipo ligado a la SIPL (saldo a favor).
-- * La póliza de la aplicación salda la cuenta del proveedor de la factura contra el anticipo del agente.

-- ------------------------------------------------------------------ archivos y tipos de documento
update storage.buckets
   set allowed_mime_types = (select array_agg(distinct m) from unnest(coalesce(allowed_mime_types, '{}') || array['application/xml', 'text/xml']) m)
 where id = 'embarques';

insert into public.import_document_types (code, name, required, has_prices, stage, ai_read, position, scope) values
  ('comprobante_pago', 'Comprobante de pago al agente', false, true, 'recibir', true, 82, 'sipl'),
  ('factura_gasto', 'Factura de gasto (CFDI)', false, true, 'recibir', true, 84, 'sipl')
on conflict (code) do nothing;
update public.import_document_types set ai_read = true, updated_at = now() where code = 'cuenta_gastos' and not ai_read;

-- ------------------------------------------------------------------ factura de gasto: UUID y quién la pagó
alter table public.vendor_bills add column if not exists cfdi_uuid text
  check (cfdi_uuid ~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$');
alter table public.vendor_bills add column if not exists paid_by_id uuid references public.accounts (id);
comment on column public.vendor_bills.cfdi_uuid is 'Folio fiscal del CFDI: la misma factura no se registra dos veces.';
comment on column public.vendor_bills.paid_by_id is 'Agente aduanal que la pagó por cuenta de MAYA (cuenta de gastos): se salda con su anticipo.';
create unique index if not exists vendor_bills_cfdi_uuid_uq on public.vendor_bills (cfdi_uuid) where cfdi_uuid is not null and status <> 'cancelada';
create index if not exists vendor_bills_paid_by_idx on public.vendor_bills (paid_by_id) where paid_by_id is not null;

-- ------------------------------------------------------------------ pagos: facturas pagadas por el agente
create or replace function private.erp_payment_add_application(p_payment uuid, p_type text, p_doc uuid, p_amount numeric, p_date date, p_with boolean)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_p public.supplier_payments; d record; v_id uuid; v_amount numeric := round(coalesce(p_amount, 0), 2);
begin
  select * into v_p from public.supplier_payments where id = p_payment for update;
  if not found or v_p.status <> 'registrado' then raise exception 'El pago no existe o está cancelado.' using errcode = '23514'; end if;
  if p_type not in ('sipl', 'gasto') then raise exception 'Documento inválido.' using errcode = '23514'; end if;
  if p_type = 'sipl' then perform 1 from public.supplier_invoices where id = p_doc for update;
  else perform 1 from public.vendor_bills where id = p_doc for update; end if;
  select * into d from private.erp_payable_doc(p_type, p_doc);
  if d.supplier_id is null then raise exception 'La factura no existe.' using errcode = '23503'; end if;
  if not d.is_open then raise exception 'La factura % está cancelada.', d.folio using errcode = '23514'; end if;
  if d.held then raise exception 'La factura % tiene el pago retenido.', d.folio using errcode = '23514'; end if;
  -- La factura de otro proveedor que pagó el agente por cuenta de MAYA (cuenta de gastos, ADR-118) se paga con el anticipo del agente.
  if d.supplier_id <> v_p.supplier_id
     and not (p_type = 'gasto' and exists (select 1 from public.vendor_bills where id = p_doc and paid_by_id = v_p.supplier_id)) then
    raise exception 'La factura % es de otro proveedor.', d.folio using errcode = '23514';
  end if;
  if d.currency_code <> v_p.currency_code then raise exception 'La factura % está en %; el pago en %.', d.folio, d.currency_code, v_p.currency_code using errcode = '23514'; end if;
  if v_amount <= 0 then raise exception 'El importe a aplicar debe ser mayor a 0.' using errcode = '23514'; end if;
  if v_amount > round(d.total - d.paid, 2) then raise exception 'A la factura % solo le faltan % %.', d.folio, round(d.total - d.paid, 2), d.currency_code using errcode = '23514'; end if;
  if v_amount > round(private.erp_payment_unapplied(p_payment), 2) then raise exception 'El pago % no tiene tanto por aplicar.', v_p.folio using errcode = '23514'; end if;
  insert into public.supplier_payment_applications (payment_id, doc_type, sipl_id, bill_id, amount, applied_on, with_payment)
  values (p_payment, p_type, case when p_type = 'sipl' then p_doc end, case when p_type = 'gasto' then p_doc end, v_amount,
          greatest(coalesce(p_date, current_date), v_p.paid_on), p_with)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.erp_supplier_payables(p_supplier uuid, p_currency text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not (select private.can_read_supplier_payments()) then return null; end if;
  return jsonb_build_object(
    'docs', coalesce((select jsonb_agg(x order by x ->> 'date', x ->> 'folio') from (
      select jsonb_build_object('doc_type', 'sipl', 'id', s.id, 'folio', 'SIPL ' || s.folio, 'number', s.invoice_number, 'date', d.doc_date, 'due', s.due_date,
                                'currency', d.currency_code, 'total', d.total, 'paid', d.paid, 'balance', round(d.total - d.paid, 2), 'held', false) x
        from public.supplier_invoices s cross join lateral private.erp_payable_doc('sipl', s.id) d
       where s.supplier_id = p_supplier and s.status <> 'cancelada' and (p_currency is null or s.currency_code = p_currency) and round(d.total - d.paid, 2) > 0
      union all
      select jsonb_build_object('doc_type', 'gasto', 'id', b.id, 'folio', 'Gasto ' || b.folio, 'number', b.invoice_number, 'date', d.doc_date, 'due', b.due_date,
                                'currency', d.currency_code, 'total', d.total, 'paid', d.paid, 'balance', round(d.total - d.paid, 2), 'held', b.hold_payment,
                                'paid_by_agent', b.paid_by_id = p_supplier and b.vendor_id <> p_supplier) x
        from public.vendor_bills b cross join lateral private.erp_payable_doc('gasto', b.id) d
       where (b.vendor_id = p_supplier or b.paid_by_id = p_supplier) and b.status = 'abierta' and (p_currency is null or b.currency_code = p_currency) and round(d.total - d.paid, 2) > 0) q), '[]'::jsonb),
    'advances', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'folio', p.folio, 'paid_on', p.paid_on, 'currency', p.currency_code,
                                                              'amount', p.amount, 'unapplied', private.erp_payment_unapplied(p.id), 'fx', p.exchange_rate,
                                                              'po_folio', o.folio, 'sipl_folio', s.folio) order by p.paid_on)
                            from public.supplier_payments p left join public.purchase_orders o on o.id = p.po_id left join public.supplier_invoices s on s.id = p.sipl_id
                           where p.supplier_id = p_supplier and p.status = 'registrado' and (p_currency is null or p.currency_code = p_currency)
                             and private.erp_payment_unapplied(p.id) > 0), '[]'::jsonb));
end $$;

create or replace function private.acc_sync_supplier_application(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare a public.supplier_payment_applications; p public.supplier_payments; b public.bank_accounts; d record;
        v_sup text; v_doc_sup text; v_iva numeric; v_on boolean; v_payable text;
begin
  select * into a from public.supplier_payment_applications where id = p_id;
  if not found then return; end if;
  select * into p from public.supplier_payments where id = a.payment_id;
  select * into b from public.bank_accounts where id = p.bank_account_id;
  select * into d from private.erp_payable_doc(a.doc_type, coalesce(a.sipl_id, a.bill_id));
  select x.legal_name into v_sup from public.accounts x where x.id = p.supplier_id;
  -- Factura pagada por el agente (ADR-118): se salda la cuenta del proveedor de la factura contra el anticipo del agente.
  select x.legal_name into v_doc_sup from public.accounts x where x.id = d.supplier_id;
  v_on := a.status = 'vigente' and p.status = 'registrado';
  v_iva := case when coalesce(d.total, 0) > 0 then round(a.amount * coalesce(d.iva, 0) / d.total, 2) else 0 end;
  -- La cuenta del proveedor es la misma que abonó su factura: SIPL (C2) → extranjeros; gasto (C4) → nacionales.
  v_payable := case when a.doc_type = 'sipl' then '2102-000-000' else '2101-000-000' end;
  perform private.acc_sync(case when a.with_payment then 'C7' else 'C3' end, a.applied_on, 'pago_proveedor_aplicacion', a.id,
    left(case when a.with_payment then 'Pago ' else 'Aplicación de anticipo ' end || p.folio || ' a ' || case when a.doc_type = 'sipl' then 'SIPL ' else 'gasto ' end || coalesce(d.folio, '') || coalesce(' · ' || v_sup, ''), 200),
    case when v_on then jsonb_build_object('total', round(a.amount, 2), 'iva', v_iva) end,
    jsonb_build_object('proveedor', jsonb_build_object('id', coalesce(d.supplier_id, p.supplier_id), 'label', coalesce(v_doc_sup, v_sup), 'account', v_payable),
                       'anticipo', jsonb_build_object('id', p.supplier_id, 'label', v_sup),
                       'banco', jsonb_build_object('id', b.id, 'label', b.bank_name, 'account', b.ledger_account)),
    p.currency_code, p.exchange_rate, null, coalesce(d.fx, 1), null, null,
    coalesce(a.reverted_at, p.cancelled_at)::date,
    case when a.with_payment and nullif(b.ledger_account, '') is null then 'Cuenta bancaria sin cuenta contable' end);
end $$;

create or replace function public.erp_sipl_doc_read_finish(p_doc uuid, p_ok boolean, p_result jsonb, p_error text, p_tokens_in int, p_tokens_out int, p_model text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d public.sipl_documents; v_s public.supplier_invoices; v_cfg public.import_document_settings;
  v_fields jsonb := '{}'; v_warn jsonb := '[]'; v_k text; v_v jsonb; v_val jsonb; v_page int; v_cost numeric;
  v_text text[] := array['invoice_number', 'bl_number', 'vessel', 'voyage', 'port_loading', 'port_discharge', 'pedimento_number', 'supplier_name', 'invoice_currency', 'shipment_terms', 'aduana', 'fraccion', 'valor_comercial_moneda',
                          'referencia_agente', 'emisor_rfc', 'payment_currency', 'beneficiary', 'payment_reference', 'origin_account', 'cfdi_uuid', 'concepto'];
  v_date text[] := array['invoice_date', 'bl_date', 'eta', 'arrived_on', 'customs_cleared_on', 'payment_date'];
  v_num text[] := array['invoice_total', 'gross_weight_kg', 'pedimento_exchange_rate', 'valor_comercial', 'valor_aduana', 'm2_declarados', 'payment_amount'];
  -- Pueden venir en cero (fracción exenta, sin incrementables).
  v_num0 text[] := array['igi', 'dta', 'prv', 'iva_importacion', 'incrementables', 'tasa_igi', 'total_contribuciones',
                          'iva_prv', 'phxcc_total', 'honorarios_total', 'anticipos_total', 'subtotal', 'iva_trasladado', 'iva_retenido'];
  -- Documentos del agente o del banco (ADR-118): no se comparan contra la factura del proveedor ni mueven el estado del viaje.
  v_agent_doc boolean;
  v_parts jsonb; v_p jsonb;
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
  v_agent_doc := d.doc_type_code in ('cuenta_gastos', 'comprobante_pago', 'factura_gasto');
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
      elsif v_k = 'partidas' and jsonb_typeof(v_val) = 'array' and jsonb_array_length(v_val) between 1 and 99 then
        -- Partidas del pedimento: fracción de 8 dígitos, tasa 0 a 100, importes no negativos.
        v_parts := '[]';
        for v_p in select * from jsonb_array_elements(v_val) loop
          continue when jsonb_typeof(v_p) <> 'object' or regexp_replace(coalesce(v_p ->> 'fraccion', ''), '\D', '', 'g') !~ '^[0-9]{8}$';
          v_parts := v_parts || jsonb_build_object(
            'secuencia', case when (v_p ->> 'secuencia') ~ '^\d{1,3}$' then (v_p ->> 'secuencia')::int end,
            'fraccion', regexp_replace(v_p ->> 'fraccion', '\D', '', 'g'),
            'descripcion', left(trim(coalesce(v_p ->> 'descripcion', '')), 200),
            'tasa_igi', case when jsonb_typeof(v_p -> 'tasa_igi') = 'number' and (v_p ->> 'tasa_igi')::numeric between 0 and 100 then (v_p ->> 'tasa_igi')::numeric end,
            'igi', case when jsonb_typeof(v_p -> 'igi') = 'number' and (v_p ->> 'igi')::numeric >= 0 then (v_p ->> 'igi')::numeric else 0 end,
            'valor_aduana', case when jsonb_typeof(v_p -> 'valor_aduana') = 'number' and (v_p ->> 'valor_aduana')::numeric > 0 then (v_p ->> 'valor_aduana')::numeric end);
        end loop;
        if jsonb_array_length(v_parts) > 0 then
          v_fields := v_fields || jsonb_build_object('partidas', jsonb_build_object('value', v_parts, 'page', v_page));
        end if;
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
  if v_agent_doc then
    null;
  elsif v_fields ? 'customs_cleared_on' and v_s.transit_status in ('no_enviado', 'listo', 'en_el_mar', 'en_puerto', 'retenido_aduana') then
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
  if not v_agent_doc and v_fields ? 'invoice_total' and v_s.total > 0 and abs((v_fields -> 'invoice_total' ->> 'value')::numeric - v_s.total) > greatest(1, v_s.total * 0.005) then
    v_warn := v_warn || to_jsonb(format('El total del documento (%s) no coincide con el de la SIPL (%s).',
      to_char((v_fields -> 'invoice_total' ->> 'value')::numeric, 'FM999,999,990.00'), to_char(v_s.total, 'FM999,999,990.00')));
  end if;
  if not v_agent_doc and v_fields ? 'invoice_currency' and upper(v_fields -> 'invoice_currency' ->> 'value') <> v_s.currency_code then
    v_warn := v_warn || to_jsonb(format('El documento está en %s y la SIPL en %s.', upper(v_fields -> 'invoice_currency' ->> 'value'), v_s.currency_code));
  end if;
  update public.sipl_documents set read_status = 'leido', read_at = now(), read_cost_usd = read_cost_usd + v_cost, read_model = left(p_model, 80),
    extraction = jsonb_build_object('fields', v_fields, 'warnings', v_warn), read_error = null
  where id = p_doc;
end $$;
-- ------------------------------------------------------------------ registrar la cuenta de gastos
-- Proveedor por RFC; si no existe, se da de alta (servicios, pesos) con el nombre del CFDI.
create or replace function private.erp_cg_supplier(p_rfc text, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_rfc text := upper(trim(coalesce(p_rfc, ''))); v_id uuid; v_active boolean;
begin
  if v_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' then
    raise exception 'El RFC «%» no es válido.', left(v_rfc, 20) using errcode = '23514';
  end if;
  select id, is_active into v_id, v_active from public.accounts
   where upper(rfc) = v_rfc and is_supplier order by is_active desc, created_at limit 1;
  if v_id is not null then
    if not v_active then raise exception 'El proveedor con RFC % está inactivo. Actívalo en Proveedores.', v_rfc using errcode = '23514'; end if;
    return v_id;
  end if;
  if exists (select 1 from public.accounts where upper(rfc) = v_rfc) then
    raise exception 'El RFC % ya es de una cuenta que no es proveedor. Márcala como proveedor en el CRM.', v_rfc using errcode = '23514';
  end if;
  return public.erp_supplier_save(null, jsonb_build_object(
    'legal_name', left(coalesce(nullif(trim(p_name), ''), v_rfc), 200), 'rfc', v_rfc, 'supplier_kind', 'servicios',
    'preferred_currency', 'MXN', 'country', 'MX', 'notes', 'Alta desde la cuenta de gastos del agente.'));
end $$;
revoke all on function private.erp_cg_supplier(text, text) from public, anon, authenticated;

-- p: {agent: {rfc, name}, bills: [...], pedimento: {...} | null, tariffs: [...], payment: {...} | null, docs: [uuid]}
-- Los importes los arma el servidor a partir de los XML guardados y de lo leído; aquí se vuelven a validar.
create or replace function public.erp_cg_register(p_sipl uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_s public.supplier_invoices; v_agent uuid; b jsonb; l jsonb; t jsonb; v_vendor uuid; v_bill uuid; v_lines jsonb; v_tax text;
  v_sub numeric; v_iva numeric; v_total numeric; v_sum numeric; v_rate numeric; v_uuid text; v_row public.vendor_bills;
  v_apps jsonb := '[]'; v_folios text[] := '{}'; v_ped public.vendor_bills; v_ped_id uuid; ped jsonb; v_parts numeric;
  pay jsonb; v_pay uuid; v_left numeric; v_amt numeric; a jsonb; v_due numeric; v_pay_folio text; v_tariffs int := 0;
  v_cur text; v_fx numeric; v_type text;
begin
  if not ((select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.landed_cost.manage'))
          or (select private.has_permission('finance.payables.manage'))) then
    raise exception 'La cuenta de gastos la registra Compras o Cuentas por pagar.' using errcode = '42501';
  end if;
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status = 'cancelada' then raise exception 'La SIPL está cancelada.' using errcode = '23514'; end if;
  if jsonb_typeof(p -> 'bills') is distinct from 'array' then raise exception 'Datos inválidos.' using errcode = '22023'; end if;
  if jsonb_array_length(p -> 'bills') = 0 and p -> 'pedimento' is null then
    raise exception 'No hay nada que registrar.' using errcode = '23514';
  end if;
  if jsonb_array_length(p -> 'bills') > 60 then raise exception 'Demasiadas facturas en una cuenta de gastos.' using errcode = '23514'; end if;

  v_agent := private.erp_cg_supplier(p -> 'agent' ->> 'rfc', p -> 'agent' ->> 'name');

  -- 1) Facturas (CFDI)
  for b in select * from jsonb_array_elements(p -> 'bills') loop
    v_uuid := nullif(upper(trim(b ->> 'uuid')), '');
    if v_uuid is not null and exists (select 1 from public.vendor_bills where cfdi_uuid = v_uuid and status <> 'cancelada') then
      raise exception 'La factura % ya está registrada.', coalesce(b ->> 'number', v_uuid) using errcode = '23514';
    end if;
    v_sub := round((b ->> 'subtotal')::numeric, 2);
    v_iva := round(coalesce((b ->> 'iva')::numeric, 0), 2);
    v_total := round((b ->> 'total')::numeric, 2);
    v_cur := coalesce(nullif(upper(b ->> 'currency'), ''), 'MXN');
    v_fx := case when v_cur = 'MXN' then 1 else nullif((b ->> 'fx')::numeric, 0) end;
    if v_sub is null or v_total is null or v_sub < 0 or v_iva < 0 or abs(v_sub + v_iva - v_total) > 0.05 then
      raise exception 'La factura % no cuadra: subtotal % + IVA % ≠ total %.', b ->> 'number', v_sub, v_iva, v_total using errcode = '23514';
    end if;
    if v_fx is null then raise exception 'La factura % está en % y no trae tipo de cambio.', b ->> 'number', v_cur using errcode = '23514'; end if;
    if jsonb_typeof(b -> 'lines') is distinct from 'array' or jsonb_array_length(b -> 'lines') = 0 then
      raise exception 'La factura % no tiene conceptos.', b ->> 'number' using errcode = '23514';
    end if;
    select coalesce(sum(round((x ->> 'amount')::numeric, 2)), 0) into v_sum from jsonb_array_elements(b -> 'lines') x;
    if abs(v_sum - v_sub) > 0.05 then
      raise exception 'Los conceptos de la factura % no suman su subtotal.', b ->> 'number' using errcode = '23514';
    end if;
    v_type := b ->> 'expense_type';
    if not exists (select 1 from public.import_expense_types where code = v_type and is_active) then
      raise exception 'Elige el tipo de gasto de la factura %.', b ->> 'number' using errcode = '23514';
    end if;
    v_vendor := private.erp_cg_supplier(b ->> 'vendor_rfc', b ->> 'vendor_name');
    v_tax := null;
    if v_iva > 0 then
      v_rate := coalesce(nullif(b ->> 'iva_rate', '')::numeric, round(v_iva / nullif((select sum((x ->> 'amount')::numeric) from jsonb_array_elements(b -> 'lines') x where (x ->> 'taxable')::boolean), 0), 2));
      select code into v_tax from public.tax_rates where rate = v_rate and code like 'IVA%' order by code limit 1;
      if v_tax is null then raise exception 'La factura % trae una tasa de IVA que no está en el catálogo.', b ->> 'number' using errcode = '23514'; end if;
    end if;
    select jsonb_agg(jsonb_build_object('description', left(coalesce(nullif(trim(x ->> 'description'), ''), 'Servicio'), 500), 'qty', 1,
                                        'unit_price', round((x ->> 'amount')::numeric, 2), 'taxable', coalesce((x ->> 'taxable')::boolean, true) and v_iva > 0,
                                        'expense_type_code', v_type))
      into v_lines from jsonb_array_elements(b -> 'lines') x;
    v_bill := public.erp_bill_save(null, jsonb_build_object(
      'bill_kind', 'gasto', 'vendor_id', v_vendor, 'invoice_number', left(b ->> 'number', 60), 'invoice_date', b ->> 'date',
      'payment_terms_code', 'contado', 'tax_code', v_tax, 'currency_code', v_cur, 'exchange_rate', v_fx, 'sipl_id', p_sipl,
      'lines', v_lines, 'internal_notes', left('Cuenta de gastos del embarque ' || v_s.folio || coalesce(' · UUID ' || v_uuid, ' · sin XML'), 2000)));
    select * into v_row from public.vendor_bills where id = v_bill;
    -- Centavos de redondeo: manda el CFDI.
    if abs(v_row.tax_total - v_iva) > 0.10 then
      raise exception 'El IVA de la factura % (%) no coincide con el calculado (%). Regístrala a mano.', b ->> 'number', v_iva, v_row.tax_total using errcode = '23514';
    end if;
    update public.vendor_bills
       set tax_total = v_iva, total = v_total, cfdi_uuid = v_uuid,
           paid_by_id = case when coalesce((b ->> 'paid_by_agent')::boolean, false) and v_vendor <> v_agent then v_agent end
     where id = v_bill;
    v_folios := v_folios || v_row.folio;
    if v_vendor = v_agent or coalesce((b ->> 'paid_by_agent')::boolean, false) then
      v_apps := v_apps || jsonb_build_object('id', v_bill, 'amount', v_total, 'date', b ->> 'date', 'cur', v_cur);
    end if;
  end loop;

  -- 2) Impuestos del pedimento (gasto del agente, que los pagó por cuenta de MAYA)
  ped := p -> 'pedimento';
  if ped is not null and jsonb_typeof(ped) = 'object' then
    if nullif(trim(ped ->> 'number'), '') is null or nullif(ped ->> 'date', '') is null then
      raise exception 'Falta el número o la fecha de pago del pedimento.' using errcode = '23514';
    end if;
    if exists (select 1 from public.vendor_bills where sipl_id = p_sipl and status <> 'cancelada' and invoice_number = left('Pedimento ' || trim(ped ->> 'number'), 60)) then
      raise exception 'Los impuestos del pedimento % ya están registrados.', ped ->> 'number' using errcode = '23514';
    end if;
    v_parts := round(coalesce((ped ->> 'dta')::numeric, 0) + coalesce((ped ->> 'prv')::numeric, 0) + coalesce((ped ->> 'igi')::numeric, 0)
                     + coalesce((ped ->> 'other')::numeric, 0) + coalesce((ped ->> 'iva')::numeric, 0), 2);
    if v_parts <= 0 or abs(v_parts - round((ped ->> 'total')::numeric, 2)) > 1 then
      raise exception 'Las contribuciones del pedimento no suman su total (%).', ped ->> 'total' using errcode = '23514';
    end if;
    select jsonb_agg(x) into v_lines from (
      select jsonb_build_object('description', d, 'qty', 1, 'unit_price', round(v, 2), 'taxable', false, 'expense_type_code', c) x
        from (values (1, 'DTA', (ped ->> 'dta')::numeric, 'impuestos_importacion'),
                     (2, 'Prevalidación (PRV)', (ped ->> 'prv')::numeric, 'impuestos_importacion'),
                     (3, 'IGI', (ped ->> 'igi')::numeric, 'igi'),
                     (4, 'Otras contribuciones', (ped ->> 'other')::numeric, 'impuestos_importacion'),
                     (5, 'IVA de importación', (ped ->> 'iva')::numeric, 'iva_importacion')) q(o, d, v, c)
       where coalesce(v, 0) > 0 order by o) z;
    v_ped_id := public.erp_bill_save(null, jsonb_build_object(
      'bill_kind', 'gasto', 'vendor_id', v_agent, 'invoice_number', left('Pedimento ' || trim(ped ->> 'number'), 60), 'invoice_date', ped ->> 'date',
      'payment_terms_code', 'contado', 'tax_code', null, 'currency_code', 'MXN', 'exchange_rate', 1, 'sipl_id', p_sipl, 'lines', v_lines,
      'internal_notes', 'Contribuciones del pedimento pagadas por el agente (cuenta de gastos).'));
    select * into v_ped from public.vendor_bills where id = v_ped_id;
    v_folios := v_folios || v_ped.folio;
    v_apps := v_apps || jsonb_build_object('id', v_ped_id, 'amount', v_ped.total, 'date', ped ->> 'date', 'cur', 'MXN');
  end if;

  -- 3) Fracción y tasa de IGI por renglón (partidas del pedimento)
  for t in select * from jsonb_array_elements(coalesce(p -> 'tariffs', '[]')) loop
    continue when nullif(t ->> 'line_id', '') is null or nullif(t ->> 'code', '') is null;
    if not exists (select 1 from public.supplier_invoice_lines where id = (t ->> 'line_id')::uuid and sipl_id = p_sipl) then
      raise exception 'Un renglón no es de esta SIPL.' using errcode = '23514';
    end if;
    v_rate := round(coalesce((t ->> 'rate')::numeric, 0) / 100, 4);
    if v_rate < 0 or v_rate > 1 then raise exception 'La tasa de IGI va de 0 a 100 por ciento.' using errcode = '23514'; end if;
    if not exists (select 1 from public.tariff_fractions where code = t ->> 'code') then
      insert into public.tariff_fractions (code, description, igi_rate, position, updated_by)
      values (t ->> 'code', left(coalesce(nullif(trim(t ->> 'description'), ''), 'Fracción del pedimento ' || (t ->> 'code')), 160), v_rate, 100, auth.uid());
    end if;
    perform public.erp_sipl_line_tariff((t ->> 'line_id')::uuid, t ->> 'code', v_rate);
    v_tariffs := v_tariffs + 1;
  end loop;

  -- 4) Anticipo al agente: se registra (o se usa el que ya estaba) y se aplica a sus facturas y a las que pagó.
  pay := p -> 'payment';
  if pay is not null and jsonb_typeof(pay) = 'object' then
    if nullif(pay ->> 'existing_id', '') is not null then
      select id, folio into v_pay, v_pay_folio from public.supplier_payments
       where id = (pay ->> 'existing_id')::uuid and supplier_id = v_agent and status = 'registrado' and currency_code = 'MXN';
      if v_pay is null then raise exception 'El anticipo elegido no es del agente o está cancelado.' using errcode = '23514'; end if;
    else
      v_pay := public.erp_supplier_payment_create(jsonb_build_object(
        'supplier_id', v_agent, 'paid_on', pay ->> 'date', 'bank_account_id', pay ->> 'bank_account_id', 'method', 'transferencia',
        'reference', pay ->> 'reference', 'amount', pay ->> 'amount', 'sipl_id', p_sipl,
        'notes', 'Anticipo al agente aduanal para el embarque ' || v_s.folio || ' (cuenta de gastos).', 'applications', '[]'::jsonb));
      select folio into v_pay_folio from public.supplier_payments where id = v_pay;
      if (select currency_code from public.supplier_payments where id = v_pay) <> 'MXN' then
        raise exception 'El anticipo al agente debe salir de una cuenta en pesos.' using errcode = '23514';
      end if;
    end if;
    for a in select * from jsonb_array_elements(v_apps) loop
      continue when a ->> 'cur' <> 'MXN';
      v_left := round(private.erp_payment_unapplied(v_pay), 2);
      exit when v_left <= 0;
      select round(d.total - d.paid, 2) into v_due from private.erp_payable_doc('gasto', (a ->> 'id')::uuid) d;
      v_amt := least(v_left, v_due);
      if v_amt > 0 then
        perform public.erp_supplier_payment_apply(v_pay, 'gasto', (a ->> 'id')::uuid, v_amt,
          least(greatest((a ->> 'date')::date, (select paid_on from public.supplier_payments where id = v_pay)), current_date));
      end if;
    end loop;
  end if;

  -- 5) Documentos usados: quedan como aplicados (el pedimento se revisa aparte en Documentos para la SIPL).
  update public.sipl_documents
     set read_status = 'aplicado', applied = jsonb_build_object('cuenta_gastos', true, 'bills', v_folios), applied_at = now(), applied_by = auth.uid()
   where sipl_id = p_sipl and removed_at is null and read_status = 'leido'
     and doc_type_code in ('cuenta_gastos', 'comprobante_pago', 'factura_gasto')
     and id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(p -> 'docs', '[]')) x where (x #>> '{}') ~ '^[0-9a-f-]{36}$');

  return jsonb_build_object('bills', to_jsonb(v_folios), 'payment', v_pay_folio, 'tariffs', v_tariffs,
                            'balance', case when v_pay is not null then round(private.erp_payment_unapplied(v_pay), 2) end);
end $$;
revoke all on function public.erp_cg_register(uuid, jsonb) from public, anon;
grant execute on function public.erp_cg_register(uuid, jsonb) to authenticated;

-- El PDF de un CFDI que ya vino en XML no se lee con IA (el XML manda).
create or replace function public.erp_sipl_doc_skip_read(p_doc uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Los documentos los maneja Compras.' using errcode = '42501'; end if;
  update public.sipl_documents set read_status = 'no_aplica'
   where id = p_doc and removed_at is null and read_status = 'pendiente' and doc_type_code = 'factura_gasto';
end $$;
revoke all on function public.erp_sipl_doc_skip_read(uuid) from public, anon;
grant execute on function public.erp_sipl_doc_skip_read(uuid) to authenticated;
