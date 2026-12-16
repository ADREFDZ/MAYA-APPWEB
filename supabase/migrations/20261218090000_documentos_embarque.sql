-- Compras: documentos del embarque, lectura con IA y seguimiento de fechas reales.
--
-- 1) Catálogo de documentos (Configuración → Compras): qué se pide a un embarque marítimo, si es obligatorio, si trae
--    precios (Almacén no lo ve), si se necesita antes de llegar o al recibir, y si la IA lo lee.
-- 2) Documentos de cada SIPL (bucket privado «embarques»). Nada se borra: «quitar» deja registro.
-- 3) Lectura con Claude (función `leer-documento`): propone datos; Compras elige cuáles aplica. Nada cambia solo.
--    Cada lectura guarda su costo; tope diario en dólares.
-- 4) Seguimiento: cada cambio de fecha del embarque (factura, embarque, ETA, arribo, despacho, recepción) queda en
--    sipl_date_events con su fuente (documento, a mano o sistema) y la fecha anterior.
-- 5) Aviso diario a Compras: llega en 7 días o menos y faltan documentos obligatorios «antes de llegar».

-- ---------------------------------------------------------------------------------------------- 0) datos nuevos de la SIPL
alter table public.supplier_invoices
  add column if not exists bl_number text check (char_length(bl_number) <= 60),
  add column if not exists vessel text check (char_length(vessel) <= 120),
  add column if not exists voyage text check (char_length(voyage) <= 40),
  add column if not exists port_loading text check (char_length(port_loading) <= 80),
  add column if not exists port_discharge text check (char_length(port_discharge) <= 80),
  add column if not exists arrived_on date,
  add column if not exists customs_cleared_on date,
  add column if not exists pedimento_number text check (char_length(pedimento_number) <= 40),
  add column if not exists pedimento_exchange_rate numeric check (pedimento_exchange_rate > 0 and pedimento_exchange_rate < 1000),
  add column if not exists gross_weight_kg numeric check (gross_weight_kg > 0 and gross_weight_kg < 10000000),
  add column if not exists docs_reminded_eta date;
-- La SIPL se lee por columnas (los costos no se exponen): dar lectura a las nuevas.
grant select (bl_number, vessel, voyage, port_loading, port_discharge, arrived_on, customs_cleared_on,
              pedimento_number, pedimento_exchange_rate, gross_weight_kg) on public.supplier_invoices to authenticated;
-- Varios contenedores separados por coma (antes 40 caracteres).
alter table public.supplier_invoices drop constraint if exists supplier_invoices_container_number_check;
alter table public.supplier_invoices add constraint supplier_invoices_container_number_check check (char_length(container_number) <= 200);
comment on column public.supplier_invoices.arrived_on is 'Llegada real a puerto (aviso de arribo).';
comment on column public.supplier_invoices.customs_cleared_on is 'Despacho aduanal (fecha de pago/modulación del pedimento).';
comment on column public.supplier_invoices.pedimento_exchange_rate is 'Tipo de cambio del pedimento (referencia para el costo; no cambia el tipo de cambio de la SIPL).';

-- Datos del embarque (se agregan los nuevos; solo cambia lo que viene en p).
create or replace function public.erp_sipl_update(p_sipl uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_s public.supplier_invoices;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las SIPL las maneja Compras.' using errcode = '42501'; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status = 'cancelada' then raise exception 'La SIPL está cancelada.' using errcode = '23514'; end if;
  if p ? 'transit_status' and p ->> 'transit_status' not in ('no_enviado', 'listo', 'en_el_mar', 'en_puerto', 'retenido_aduana', 'en_tren', 'en_camino') then
    raise exception 'Estado del viaje inválido.' using errcode = '23514';
  end if;
  if coalesce(nullif(p ->> 'arrived_on', '')::date, v_s.arrived_on) > (now() at time zone 'America/Mexico_City')::date
     or coalesce(nullif(p ->> 'customs_cleared_on', '')::date, v_s.customs_cleared_on) > (now() at time zone 'America/Mexico_City')::date then
    raise exception 'La llegada y el despacho son fechas que ya pasaron.' using errcode = '23514';
  end if;
  update public.supplier_invoices set
    transit_status = case when p ? 'transit_status' then p ->> 'transit_status' else transit_status end,
    invoice_number = case when p ? 'invoice_number' then left(nullif(trim(p ->> 'invoice_number'), ''), 80) else invoice_number end,
    invoice_date = case when p ? 'invoice_date' then nullif(p ->> 'invoice_date', '')::date else invoice_date end,
    bl_date = case when p ? 'bl_date' then nullif(p ->> 'bl_date', '')::date else bl_date end,
    due_date = case when p ? 'due_date' then nullif(p ->> 'due_date', '')::date else due_date end,
    eta = case when p ? 'eta' then nullif(p ->> 'eta', '')::date else eta end,
    shipment_method = case when p ? 'shipment_method' then nullif(p ->> 'shipment_method', '') else shipment_method end,
    shipment_terms = case when p ? 'shipment_terms' then nullif(p ->> 'shipment_terms', '') else shipment_terms end,
    container_number = case when p ? 'container_number' then left(nullif(trim(p ->> 'container_number'), ''), 200) else container_number end,
    freight_forwarder = case when p ? 'freight_forwarder' then left(nullif(trim(p ->> 'freight_forwarder'), ''), 120) else freight_forwarder end,
    exchange_rate = case when p ? 'exchange_rate' and currency_code <> 'MXN' then nullif(p ->> 'exchange_rate', '')::numeric else exchange_rate end,
    notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 2000) else notes end,
    internal_notes = case when p ? 'internal_notes' then left(nullif(trim(p ->> 'internal_notes'), ''), 2000) else internal_notes end,
    bl_number = case when p ? 'bl_number' then left(nullif(trim(p ->> 'bl_number'), ''), 60) else bl_number end,
    vessel = case when p ? 'vessel' then left(nullif(trim(p ->> 'vessel'), ''), 120) else vessel end,
    voyage = case when p ? 'voyage' then left(nullif(trim(p ->> 'voyage'), ''), 40) else voyage end,
    port_loading = case when p ? 'port_loading' then left(nullif(trim(p ->> 'port_loading'), ''), 80) else port_loading end,
    port_discharge = case when p ? 'port_discharge' then left(nullif(trim(p ->> 'port_discharge'), ''), 80) else port_discharge end,
    arrived_on = case when p ? 'arrived_on' then nullif(p ->> 'arrived_on', '')::date else arrived_on end,
    customs_cleared_on = case when p ? 'customs_cleared_on' then nullif(p ->> 'customs_cleared_on', '')::date else customs_cleared_on end,
    pedimento_number = case when p ? 'pedimento_number' then left(nullif(trim(p ->> 'pedimento_number'), ''), 40) else pedimento_number end,
    pedimento_exchange_rate = case when p ? 'pedimento_exchange_rate' then nullif(p ->> 'pedimento_exchange_rate', '')::numeric else pedimento_exchange_rate end,
    gross_weight_kg = case when p ? 'gross_weight_kg' then nullif(p ->> 'gross_weight_kg', '')::numeric else gross_weight_kg end,
    updated_at = now()
  where id = p_sipl;
end $$;

-- ---------------------------------------------------------------------------------------------- 1) catálogo de documentos
create table if not exists public.import_document_types (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null check (char_length(trim(name)) between 2 and 80),
  required boolean not null default false,
  has_prices boolean not null default false,
  stage text not null default 'antes' check (stage in ('antes', 'recibir')),
  ai_read boolean not null default false,
  position int not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) default auth.uid()
);
comment on table public.import_document_types is 'Documentos que se piden a un embarque marítimo. has_prices: Almacén no lo ve. ai_read: la IA lo lee y propone datos.';
alter table public.import_document_types enable row level security;
drop policy if exists import_document_types_select on public.import_document_types;
create policy import_document_types_select on public.import_document_types for select to authenticated using (true);
grant select on public.import_document_types to authenticated;

insert into public.import_document_types (code, name, required, has_prices, stage, ai_read, position) values
  ('bl', 'BL (conocimiento de embarque)', true, false, 'antes', true, 10),
  ('factura_comercial', 'Factura comercial', true, true, 'antes', true, 20),
  ('packing_list', 'Packing list', true, false, 'antes', false, 30),
  ('certificado_origen', 'Certificado de origen', true, false, 'antes', false, 40),
  ('seguro', 'Constancia de seguro', false, false, 'antes', false, 50),
  ('aviso_arribo', 'Aviso de arribo', false, false, 'antes', true, 60),
  ('pedimento', 'Pedimento', true, true, 'recibir', true, 70),
  ('cuenta_gastos', 'Cuenta de gastos del agente', false, true, 'recibir', false, 80),
  ('fotos_carga', 'Fotos de la carga', false, false, 'antes', false, 90)
on conflict (code) do nothing;

-- Ajustes de la lectura con IA (una sola fila).
create table if not exists public.import_document_settings (
  id boolean primary key default true check (id),
  ai_enabled boolean not null default true,
  daily_budget_usd numeric not null default 5 check (daily_budget_usd >= 0 and daily_budget_usd <= 500),
  model text not null default 'claude-sonnet-4-5' check (char_length(model) between 3 and 80),
  price_in_per_mtok numeric not null default 3 check (price_in_per_mtok >= 0),
  price_out_per_mtok numeric not null default 15 check (price_out_per_mtok >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) default auth.uid()
);
insert into public.import_document_settings (id) values (true) on conflict (id) do nothing;
alter table public.import_document_settings enable row level security;
drop policy if exists import_document_settings_select on public.import_document_settings;
create policy import_document_settings_select on public.import_document_settings for select to authenticated using ((select private.can_read_purchasing()));
grant select on public.import_document_settings to authenticated;

create or replace function private.erp_can_config_purchasing()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))
      or (select private.has_permission('erp.purchasing.manage'));
$$;

-- p: {types: [{code?, name, required, has_prices, stage, ai_read, is_active}], settings?: {ai_enabled, daily_budget_usd}}
create or replace function public.erp_document_types_save(p jsonb)
returns void language plpgsql security definer set search_path to '' as $$
declare v jsonb; v_code text; v_pos int := 0;
begin
  if not private.erp_can_config_purchasing() then
    raise exception 'Los documentos de embarque los cambia Configuración o Compras.' using errcode = '42501';
  end if;
  if jsonb_typeof(p -> 'types') <> 'array' or jsonb_array_length(p -> 'types') > 40 then raise exception 'Lista inválida.' using errcode = '23514'; end if;
  for v in select * from jsonb_array_elements(p -> 'types') loop
    v_pos := v_pos + 10;
    if char_length(trim(coalesce(v ->> 'name', ''))) < 2 then raise exception 'Cada documento necesita nombre.' using errcode = '23514'; end if;
    if coalesce(v ->> 'stage', 'antes') not in ('antes', 'recibir') then raise exception 'Momento inválido.' using errcode = '23514'; end if;
    v_code := nullif(v ->> 'code', '');
    if v_code is null then
      v_code := left(regexp_replace(lower(translate(trim(v ->> 'name'), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z0-9]+', '_', 'g'), 40);
      v_code := regexp_replace(regexp_replace(v_code, '^_+|_+$', '', 'g'), '^([^a-z])', 'd_\1');
      while exists (select 1 from public.import_document_types where code = v_code) loop v_code := left(v_code, 36) || '_' || (floor(random() * 900) + 100)::int; end loop;
    end if;
    insert into public.import_document_types (code, name, required, has_prices, stage, ai_read, position, is_active, updated_at, updated_by)
    values (v_code, trim(v ->> 'name'), coalesce((v ->> 'required')::boolean, false), coalesce((v ->> 'has_prices')::boolean, false),
            coalesce(v ->> 'stage', 'antes'), coalesce((v ->> 'ai_read')::boolean, false), v_pos, coalesce((v ->> 'is_active')::boolean, true), now(), auth.uid())
    on conflict (code) do update set name = excluded.name, required = excluded.required, has_prices = excluded.has_prices, stage = excluded.stage,
      ai_read = excluded.ai_read, position = excluded.position, is_active = excluded.is_active, updated_at = now(), updated_by = auth.uid();
  end loop;
  if jsonb_typeof(p -> 'settings') = 'object' then
    update public.import_document_settings set
      ai_enabled = coalesce((p -> 'settings' ->> 'ai_enabled')::boolean, ai_enabled),
      daily_budget_usd = coalesce((p -> 'settings' ->> 'daily_budget_usd')::numeric, daily_budget_usd),
      updated_at = now(), updated_by = auth.uid()
    where id; -- una sola fila; Supabase no deja UPDATE sin WHERE
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------- 2) documentos de la SIPL
-- Quién ve costos de compra (igual que PURCHASE_COST_PERMS en la app).
create or replace function private.erp_can_see_purchase_costs()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.purchasing.approve'))
      or (select private.has_permission('erp.landed_cost.manage')) or (select private.has_permission('finance.costs.read'));
$$;
create or replace function private.erp_can_manage_sipl_docs()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.landed_cost.manage'));
$$;

create table if not exists public.sipl_documents (
  id uuid primary key default gen_random_uuid(),
  sipl_id uuid not null references public.supplier_invoices(id),
  doc_type_code text references public.import_document_types(code),
  path text not null unique check (char_length(path) <= 300),
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size_bytes bigint not null check (size_bytes > 0),
  notes text check (char_length(notes) <= 300),
  -- Lectura con IA: no_aplica · pendiente · leyendo · leido · error · aplicado · descartado
  read_status text not null default 'no_aplica' check (read_status in ('no_aplica', 'pendiente', 'leyendo', 'leido', 'error', 'aplicado', 'descartado')),
  read_error text check (char_length(read_error) <= 300),
  read_started_at timestamptz,
  read_at timestamptz,
  read_model text,
  read_cost_usd numeric not null default 0 check (read_cost_usd >= 0),
  extraction jsonb,
  applied jsonb,
  applied_at timestamptz,
  applied_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  removed_at timestamptz,
  removed_by uuid references auth.users(id) on delete set null,
  removed_reason text check (char_length(removed_reason) <= 200)
);
create index if not exists sipl_documents_sipl_idx on public.sipl_documents (sipl_id, created_at);
create index if not exists sipl_documents_read_day_idx on public.sipl_documents (read_at) where read_cost_usd > 0;
comment on table public.sipl_documents is 'Documentos del embarque (BL, factura, pedimento…). El archivo vive en el bucket privado «embarques». Quitar no borra: deja removed_at.';

alter table public.sipl_documents enable row level security;
drop policy if exists sipl_documents_select on public.sipl_documents;
create policy sipl_documents_select on public.sipl_documents for select to authenticated using (
  (select private.can_read_purchasing())
  and (doc_type_code is null and (select private.erp_can_see_purchase_costs())
       or exists (select 1 from public.import_document_types t where t.code = doc_type_code and (not t.has_prices or (select private.erp_can_see_purchase_costs())))));
grant select on public.sipl_documents to authenticated;
revoke insert, update, delete on public.sipl_documents from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('embarques', 'embarques', false, 26214400, array[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv',
  'application/zip', 'application/x-zip-compressed'])
on conflict (id) do nothing;

-- Ruta: <sipl>/<archivo>. Se lee solo si el documento está registrado y la persona puede verlo (misma regla que la tabla).
drop policy if exists embarques_select on storage.objects;
create policy embarques_select on storage.objects for select to authenticated using (
  bucket_id = 'embarques' and exists (select 1 from public.sipl_documents d where d.path = name));
drop policy if exists embarques_insert on storage.objects;
create policy embarques_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'embarques'
  and ((select private.erp_can_manage_sipl_docs()) or (select private.has_permission('erp.inventory.manage')))
  and exists (select 1 from public.supplier_invoices s where s.id::text = (storage.foldername(name))[1] and s.status <> 'cancelada'));
-- Solo archivos que no quedaron registrados (subida que no terminó).
drop policy if exists embarques_delete on storage.objects;
create policy embarques_delete on storage.objects for delete to authenticated using (
  bucket_id = 'embarques'
  and ((select private.erp_can_manage_sipl_docs()) or (select private.has_permission('erp.inventory.manage')))
  and not exists (select 1 from public.sipl_documents d where d.path = name));

-- Registrar un archivo ya subido.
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
  if v_t.ai_read and (p_mime = 'application/pdf' or p_mime in ('image/jpeg', 'image/png', 'image/webp')) and p_size <= 10485760 then
    v_read := 'pendiente';
  end if;
  insert into public.sipl_documents (sipl_id, doc_type_code, path, file_name, mime, size_bytes, notes, read_status)
  values (p_sipl, v_t.code, p_path, left(trim(p_name), 200), left(p_mime, 120), p_size, left(nullif(trim(p_notes), ''), 300), v_read)
  returning id into v_id;
  return v_id;
end $$;

-- Cambiar tipo o nota.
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
        case when v_t.ai_read and (mime = 'application/pdf' or mime in ('image/jpeg', 'image/png', 'image/webp')) and size_bytes <= 10485760 then 'pendiente' else 'no_aplica' end
      else read_status end
  where id = p_doc;
end $$;

-- Quitar (queda registrado; el archivo se conserva).
create or replace function public.erp_sipl_doc_remove(p_doc uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.sipl_documents;
begin
  select * into d from public.sipl_documents where id = p_doc and removed_at is null for update;
  if not found then raise exception 'El documento no existe.' using errcode = '23503'; end if;
  if not (private.erp_can_manage_sipl_docs() or (d.created_by = auth.uid() and (select private.has_permission('erp.inventory.manage')))) then
    raise exception 'Este documento lo quita Compras.' using errcode = '42501';
  end if;
  update public.sipl_documents set removed_at = now(), removed_by = auth.uid(), removed_reason = left(nullif(trim(p_reason), ''), 200),
    read_status = case when read_status in ('pendiente', 'leido') then 'descartado' else read_status end
  where id = p_doc;
end $$;

-- ---------------------------------------------------------------------------------------------- 3) lectura con IA
-- Paso 1 (como la persona, desde la función `leer-documento`): revisa permiso y tope, y entrega lo que hay que leer.
create or replace function public.erp_sipl_doc_read_start(p_doc uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.sipl_documents; v_t public.import_document_types; v_s public.supplier_invoices; v_cfg public.import_document_settings; v_spent numeric;
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'La lectura la pide Compras.' using errcode = '42501'; end if;
  select * into d from public.sipl_documents where id = p_doc and removed_at is null for update;
  if not found then raise exception 'El documento no existe.' using errcode = '23503'; end if;
  select * into v_t from public.import_document_types where code = d.doc_type_code;
  if v_t.code is null or not v_t.ai_read then raise exception 'Este tipo de documento no se lee.' using errcode = '23514'; end if;
  if not (d.mime = 'application/pdf' or d.mime in ('image/jpeg', 'image/png', 'image/webp')) or d.size_bytes > 10485760 then
    raise exception 'Solo se leen PDF o fotos de hasta 10 MB.' using errcode = '23514';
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
                               'currency', v_s.currency_code, 'invoice_number', v_s.invoice_number, 'containers', v_s.container_number));
end $$;

-- Paso 2 (solo la función, con service_role): guarda lo leído. Solo pasan las llaves conocidas, con su tipo.
-- p_result: {fields: {llave: {value, page}}, warnings: [texto]}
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

-- Paso 3 (Compras): aplicar las llaves elegidas. Los valores salen de lo guardado, no del navegador.
create or replace function public.erp_sipl_doc_apply(p_doc uuid, p_keys text[])
returns int language plpgsql security definer set search_path = '' as $$
declare
  d public.sipl_documents; v_p jsonb := '{}'; v_k text; v_n int := 0;
  v_apply text[] := array['invoice_number', 'invoice_date', 'bl_number', 'bl_date', 'vessel', 'voyage', 'port_loading', 'port_discharge',
                          'container_number', 'gross_weight_kg', 'shipment_terms', 'eta', 'arrived_on', 'pedimento_number',
                          'customs_cleared_on', 'pedimento_exchange_rate', 'transit_status'];
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Los datos los aplica Compras.' using errcode = '42501'; end if;
  select * into d from public.sipl_documents where id = p_doc and removed_at is null for update;
  if not found then raise exception 'El documento no existe.' using errcode = '23503'; end if;
  if d.read_status <> 'leido' then raise exception 'No hay datos leídos por aplicar.' using errcode = '23514'; end if;
  foreach v_k in array coalesce(p_keys, '{}') loop
    if v_k = any (v_apply) and d.extraction -> 'fields' ? v_k then
      v_p := v_p || jsonb_build_object(v_k, d.extraction -> 'fields' -> v_k -> 'value');
      v_n := v_n + 1;
    end if;
  end loop;
  if v_n > 0 then
    -- Las fechas cambiadas quedan en el seguimiento con este documento como fuente.
    perform set_config('maya.date_source', 'documento', true);
    perform set_config('maya.date_doc', p_doc::text, true);
    if not (select private.has_permission('erp.purchasing.manage')) then
      raise exception 'Los datos de la SIPL los cambia Compras.' using errcode = '42501';
    end if;
    perform public.erp_sipl_update(d.sipl_id, v_p);
    perform set_config('maya.date_source', '', true);
    perform set_config('maya.date_doc', '', true);
  end if;
  update public.sipl_documents set read_status = 'aplicado', applied = v_p, applied_at = now(), applied_by = auth.uid() where id = p_doc;
  return v_n;
end $$;

create or replace function public.erp_sipl_doc_dismiss(p_doc uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Los datos los revisa Compras.' using errcode = '42501'; end if;
  update public.sipl_documents set read_status = 'descartado' where id = p_doc and read_status in ('leido', 'error', 'pendiente');
  if not found then raise exception 'No hay nada que descartar.' using errcode = '23514'; end if;
end $$;

-- ---------------------------------------------------------------------------------------------- 4) seguimiento de fechas
create table if not exists public.sipl_date_events (
  id uuid primary key default gen_random_uuid(),
  sipl_id uuid not null references public.supplier_invoices(id),
  kind text not null check (kind in ('factura', 'embarque', 'eta', 'arribo', 'despacho', 'recibido')),
  new_date date,
  old_date date,
  source text not null check (source in ('documento', 'manual', 'sistema', 'inicial')),
  document_id uuid references public.sipl_documents(id),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null
);
create index if not exists sipl_date_events_sipl_idx on public.sipl_date_events (sipl_id, created_at);
comment on table public.sipl_date_events is 'Historial de fechas del embarque: cada cambio con la fecha anterior y de dónde salió. Solo lo escribe el disparador.';
alter table public.sipl_date_events enable row level security;
drop policy if exists sipl_date_events_select on public.sipl_date_events;
create policy sipl_date_events_select on public.sipl_date_events for select to authenticated using ((select private.can_read_purchasing()));
grant select on public.sipl_date_events to authenticated;
revoke insert, update, delete on public.sipl_date_events from anon, authenticated;

create or replace function private.erp_sipl_date_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_src text := coalesce(nullif(current_setting('maya.date_source', true), ''), 'manual');
  v_doc uuid := nullif(current_setting('maya.date_doc', true), '')::uuid;
  r record;
begin
  for r in
    select * from (values
      ('factura', case when tg_op = 'UPDATE' then old.invoice_date end, new.invoice_date),
      ('embarque', case when tg_op = 'UPDATE' then old.bl_date end, new.bl_date),
      ('eta', case when tg_op = 'UPDATE' then old.eta end, new.eta),
      ('arribo', case when tg_op = 'UPDATE' then old.arrived_on end, new.arrived_on),
      ('despacho', case when tg_op = 'UPDATE' then old.customs_cleared_on end, new.customs_cleared_on),
      ('recibido', case when tg_op = 'UPDATE' then old.received_on end, new.received_on)) x(kind, o, n)
    where o is distinct from n
  loop
    insert into public.sipl_date_events (sipl_id, kind, new_date, old_date, source, document_id)
    values (new.id, r.kind, r.n, r.o, case when r.kind = 'recibido' and v_src = 'manual' then 'sistema' else v_src end, v_doc);
  end loop;
  return null;
end $$;
drop trigger if exists supplier_invoices_date_log on public.supplier_invoices;
create trigger supplier_invoices_date_log after insert or update of invoice_date, bl_date, eta, arrived_on, customs_cleared_on, received_on
  on public.supplier_invoices for each row execute function private.erp_sipl_date_log();

-- Lo que ya existe entra como punto de partida.
insert into public.sipl_date_events (sipl_id, kind, new_date, source, created_at, created_by)
select s.id, x.kind, x.d, 'inicial', s.created_at, s.created_by
  from public.supplier_invoices s
  cross join lateral (values ('factura', s.invoice_date), ('embarque', s.bl_date), ('eta', s.eta), ('recibido', s.received_on)) x(kind, d)
 where x.d is not null and not exists (select 1 from public.sipl_date_events e where e.sipl_id = s.id);

-- ---------------------------------------------------------------------------------------------- 5) resumen y aviso
-- Por SIPL: obligatorios cumplidos y faltantes «antes de llegar» (sin revelar nombres de archivos a quien no los ve).
create or replace function public.erp_sipl_docs_summary(p_ids uuid[])
returns table (sipl_id uuid, required_total int, required_done int, missing_before int, files int, to_review int)
language sql stable security definer set search_path = '' as $$
  select s.id,
         count(t.code)::int,
         count(t.code) filter (where exists (select 1 from public.sipl_documents d where d.sipl_id = s.id and d.doc_type_code = t.code and d.removed_at is null))::int,
         count(t.code) filter (where t.stage = 'antes' and not exists (select 1 from public.sipl_documents d where d.sipl_id = s.id and d.doc_type_code = t.code and d.removed_at is null))::int,
         (select count(*) from public.sipl_documents d where d.sipl_id = s.id and d.removed_at is null)::int,
         (select count(*) from public.sipl_documents d where d.sipl_id = s.id and d.removed_at is null and d.read_status = 'leido')::int
    from public.supplier_invoices s
    left join public.import_document_types t on t.is_active and t.required and s.shipment_method = 'maritimo'
   where s.id = any (p_ids) and (select private.can_read_purchasing())
   group by s.id;
$$;

create or replace function private.erp_sipl_docs_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select s.id, s.folio, s.eta,
           (select string_agg(t.name, ', ' order by t.position) from public.import_document_types t
             where t.is_active and t.required and t.stage = 'antes'
               and not exists (select 1 from public.sipl_documents d where d.sipl_id = s.id and d.doc_type_code = t.code and d.removed_at is null)) as missing
      from public.supplier_invoices s
     where s.status = 'capturada' and s.shipment_method = 'maritimo' and s.eta is not null
       and s.eta between (now() at time zone 'America/Mexico_City')::date and (now() at time zone 'America/Mexico_City')::date + 7
       and s.docs_reminded_eta is distinct from s.eta
     for update of s skip locked
  loop
    if r.missing is not null then
      insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
      select u, 'sistema', 'Faltan documentos del embarque', 'SIPL ' || r.folio || ' llega el ' || to_char(r.eta, 'DD/MM') || ' · falta: ' || r.missing,
             '/erp/purchases/sipl/' || r.id, 'supplier_invoice', r.id
        from private.users_with_permission('erp.purchasing.manage') u;
    end if;
    update public.supplier_invoices set docs_reminded_eta = r.eta where id = r.id;
  end loop;
end $$;
select cron.unschedule('erp-documentos-embarque') where exists (select 1 from cron.job where jobname = 'erp-documentos-embarque');
select cron.schedule('erp-documentos-embarque', '45 15 * * *', 'select private.erp_sipl_docs_reminders()'); -- 9:45 a.m. en León

-- ---------------------------------------------------------------------------------------------- tiempo real y auditoría
drop trigger if exists sipl_documents_realtime on public.sipl_documents;
create trigger sipl_documents_realtime after insert or update on public.sipl_documents
  for each row execute function private.erp_broadcast_purchasing();
drop trigger if exists sipl_date_events_realtime on public.sipl_date_events;
create trigger sipl_date_events_realtime after insert on public.sipl_date_events
  for each row execute function private.erp_broadcast_purchasing();
drop trigger if exists sipl_documents_audit on public.sipl_documents;
create trigger sipl_documents_audit after insert or update or delete on public.sipl_documents
  for each row execute function private.audit_row();
drop trigger if exists import_document_types_audit on public.import_document_types;
create trigger import_document_types_audit after insert or update or delete on public.import_document_types
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------------------------- permisos de funciones
revoke all on function public.erp_document_types_save(jsonb), public.erp_sipl_doc_add(uuid, text, text, text, text, bigint, text),
  public.erp_sipl_doc_update(uuid, text, text), public.erp_sipl_doc_remove(uuid, text), public.erp_sipl_doc_read_start(uuid),
  public.erp_sipl_doc_apply(uuid, text[]), public.erp_sipl_doc_dismiss(uuid), public.erp_sipl_docs_summary(uuid[]) from public, anon;
grant execute on function public.erp_document_types_save(jsonb), public.erp_sipl_doc_add(uuid, text, text, text, text, bigint, text),
  public.erp_sipl_doc_update(uuid, text, text), public.erp_sipl_doc_remove(uuid, text), public.erp_sipl_doc_read_start(uuid),
  public.erp_sipl_doc_apply(uuid, text[]), public.erp_sipl_doc_dismiss(uuid), public.erp_sipl_docs_summary(uuid[]) to authenticated;
revoke all on function public.erp_sipl_doc_read_finish(uuid, boolean, jsonb, text, int, int, text) from public, anon, authenticated;
grant execute on function public.erp_sipl_doc_read_finish(uuid, boolean, jsonb, text, int, int, text) to service_role;
revoke all on function private.erp_sipl_date_log(), private.erp_sipl_docs_reminders() from public, anon, authenticated;
grant execute on function private.erp_can_see_purchase_costs(), private.erp_can_manage_sipl_docs(), private.erp_can_config_purchasing() to authenticated;

-- Avance del ERP: Embarques → Documentos.
update public.erp_module_items set done = true, updated_at = now() where module_code = 'embarques' and label = 'Documentos';

-- Reversa (si hiciera falta): select cron.unschedule('erp-documentos-embarque'); borrar disparadores supplier_invoices_date_log,
-- sipl_documents_*, sipl_date_events_realtime; funciones erp_sipl_doc_*, erp_sipl_docs_summary, erp_document_types_save,
-- private.erp_sipl_date_log, private.erp_sipl_docs_reminders, private.erp_can_*; tablas sipl_date_events, sipl_documents,
-- import_document_settings, import_document_types; políticas embarques_* y el bucket «embarques»; columnas nuevas de supplier_invoices.
