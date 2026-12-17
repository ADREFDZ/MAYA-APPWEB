-- Compras: documentos de la OC y cierre con revisión (ADR-115).
--
-- 1) Los tipos de documento tienen alcance: «oc» (lo de la compra, antes de que exista la factura del proveedor) o «sipl»
--    (el embarque). Nuevos de la OC: cotización del proveedor, OC firmada, cotizaciones de flete, análisis de rentabilidad.
--    Nuevos del embarque: factura de la naviera, ficha de despacho, factura de arrastre. Todos opcionales hasta que COMEX
--    confirme cuáles se piden siempre (se cambian en Configuración → Compras).
-- 2) Documentos de la OC (po_documents) en el mismo bucket privado «embarques», ruta oc/<oc>/<archivo>. Quitar no borra.
-- 3) La OC ya no se cierra sola al recibir todo (la cuenta de gastos del agente llega después): queda «Recibida» hasta que
--    Compras la cierra con la revisión. Las requisiciones de una OC recibida ya cuentan como cubiertas.
-- 4) erp_po_close_review: lo que conviene revisar antes de cerrar. Cerrar pide motivo solo si hay pendientes y guarda la
--    revisión del momento.
-- 5) Aviso diario a Compras: OC recibida hace N días sin cerrar (N en Configuración → Compras; 15 por omisión).

-- ---------------------------------------------------------------------------------------------- 1) tipos con alcance
alter table public.import_document_types add column if not exists scope text not null default 'sipl';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'import_document_types_scope_check') then
    alter table public.import_document_types add constraint import_document_types_scope_check check (scope in ('sipl', 'oc'));
  end if;
end $$;
comment on column public.import_document_types.scope is 'sipl: documento del embarque · oc: documento de la compra (antes de la factura del proveedor).';

insert into public.import_document_types (code, name, required, has_prices, stage, ai_read, position, scope) values
  ('factura_naviera', 'Factura de la naviera', false, true, 'recibir', false, 82, 'sipl'),
  ('despacho', 'Ficha de despacho', false, false, 'recibir', false, 84, 'sipl'),
  ('arrastre', 'Factura de arrastre', false, true, 'recibir', false, 86, 'sipl'),
  ('cotizacion_proveedor', 'Cotización del proveedor', false, true, 'antes', false, 210, 'oc'),
  ('oc_firmada', 'OC firmada', false, true, 'antes', false, 220, 'oc'),
  ('cotizacion_flete', 'Cotizaciones de flete', false, true, 'antes', false, 230, 'oc'),
  ('analisis_rentabilidad', 'Análisis de rentabilidad', false, true, 'antes', false, 240, 'oc')
on conflict (code) do nothing;

-- Aviso de OC sin cerrar: días después de recibir.
alter table public.import_document_settings add column if not exists po_close_reminder_days int not null default 15;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'import_document_settings_po_close_days_check') then
    alter table public.import_document_settings add constraint import_document_settings_po_close_days_check check (po_close_reminder_days between 1 and 120);
  end if;
end $$;

-- Guardar la lista (las dos secciones). El alcance de un tipo que ya existe no cambia.
create or replace function public.erp_document_types_save(p jsonb)
returns void language plpgsql security definer set search_path to '' as $$
declare v jsonb; v_code text; v_pos int := 0; v_scope text;
begin
  if not private.erp_can_config_purchasing() then
    raise exception 'Los documentos de compras los cambia Configuración o Compras.' using errcode = '42501';
  end if;
  if jsonb_typeof(p -> 'types') <> 'array' or jsonb_array_length(p -> 'types') > 60 then raise exception 'Lista inválida.' using errcode = '23514'; end if;
  for v in select * from jsonb_array_elements(p -> 'types') loop
    v_pos := v_pos + 10;
    if char_length(trim(coalesce(v ->> 'name', ''))) < 2 then raise exception 'Cada documento necesita nombre.' using errcode = '23514'; end if;
    if coalesce(v ->> 'stage', 'antes') not in ('antes', 'recibir') then raise exception 'Momento inválido.' using errcode = '23514'; end if;
    v_scope := coalesce(v ->> 'scope', 'sipl');
    if v_scope not in ('sipl', 'oc') then raise exception 'Sección inválida.' using errcode = '23514'; end if;
    v_code := nullif(v ->> 'code', '');
    if v_code is null then
      v_code := left(regexp_replace(lower(translate(trim(v ->> 'name'), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z0-9]+', '_', 'g'), 40);
      v_code := regexp_replace(regexp_replace(v_code, '^_+|_+$', '', 'g'), '^([^a-z])', 'd_\1');
      while exists (select 1 from public.import_document_types where code = v_code) loop v_code := left(v_code, 36) || '_' || (floor(random() * 900) + 100)::int; end loop;
    end if;
    insert into public.import_document_types as t (code, name, required, has_prices, stage, ai_read, position, is_active, scope, updated_at, updated_by)
    values (v_code, trim(v ->> 'name'), coalesce((v ->> 'required')::boolean, false), coalesce((v ->> 'has_prices')::boolean, false),
            coalesce(v ->> 'stage', 'antes'), case when v_scope = 'oc' then false else coalesce((v ->> 'ai_read')::boolean, false) end,
            v_pos, coalesce((v ->> 'is_active')::boolean, true), v_scope, now(), auth.uid())
    on conflict (code) do update set name = excluded.name, required = excluded.required, has_prices = excluded.has_prices, stage = excluded.stage,
      ai_read = case when t.scope = 'oc' then false else excluded.ai_read end,
      position = excluded.position, is_active = excluded.is_active, updated_at = now(), updated_by = auth.uid();
  end loop;
  if jsonb_typeof(p -> 'settings') = 'object' then
    update public.import_document_settings set
      ai_enabled = coalesce((p -> 'settings' ->> 'ai_enabled')::boolean, ai_enabled),
      daily_budget_usd = coalesce((p -> 'settings' ->> 'daily_budget_usd')::numeric, daily_budget_usd),
      po_close_reminder_days = coalesce((p -> 'settings' ->> 'po_close_reminder_days')::int, po_close_reminder_days),
      updated_at = now(), updated_by = auth.uid()
    where id; -- una sola fila; Supabase no deja UPDATE sin WHERE
  end if;
end $$;

-- Los documentos de la SIPL solo usan tipos del embarque.
create or replace function public.erp_sipl_doc_add(p_sipl uuid, p_type text, p_path text, p_name text, p_mime text, p_size bigint, p_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_s public.supplier_invoices; v_t public.import_document_types; v_id uuid; v_read text := 'no_aplica';
begin
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status = 'cancelada' then raise exception 'La SIPL está cancelada.' using errcode = '23514'; end if;
  if nullif(p_type, '') is not null then
    select * into v_t from public.import_document_types where code = p_type and is_active and scope = 'sipl';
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
    select * into v_t from public.import_document_types where code = p_type and is_active and scope = 'sipl';
    if not found then raise exception 'Tipo de documento inválido.' using errcode = '23514'; end if;
  end if;
  update public.sipl_documents set doc_type_code = v_t.code, notes = left(nullif(trim(p_notes), ''), 300),
    read_status = case
      when read_status in ('no_aplica', 'pendiente') then
        case when v_t.ai_read and private.erp_doc_readable(v_t.code, mime, size_bytes) then 'pendiente' else 'no_aplica' end
      else read_status end
  where id = p_doc;
end $$;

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
    left join public.import_document_types t on t.is_active and t.required and t.scope = 'sipl' and s.shipment_method = 'maritimo'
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
             where t.is_active and t.required and t.stage = 'antes' and t.scope = 'sipl'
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

-- ---------------------------------------------------------------------------------------------- 2) documentos de la OC
create table if not exists public.po_documents (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id),
  doc_type_code text references public.import_document_types(code),
  path text not null unique check (char_length(path) <= 300),
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime text not null check (char_length(mime) <= 120),
  size_bytes bigint not null check (size_bytes > 0),
  notes text check (char_length(notes) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  removed_at timestamptz,
  removed_by uuid references auth.users(id) on delete set null,
  removed_reason text check (char_length(removed_reason) <= 200)
);
create index if not exists po_documents_po_idx on public.po_documents (po_id, created_at);
comment on table public.po_documents is 'Documentos de la compra (cotizaciones, OC firmada, fletes…). Archivo en el bucket privado «embarques», ruta oc/<oc>/. Quitar no borra.';

alter table public.po_documents enable row level security;
drop policy if exists po_documents_select on public.po_documents;
create policy po_documents_select on public.po_documents for select to authenticated using (
  (select private.can_read_purchasing())
  and (doc_type_code is null and (select private.erp_can_see_purchase_costs())
       or exists (select 1 from public.import_document_types t where t.code = doc_type_code and (not t.has_prices or (select private.erp_can_see_purchase_costs())))));
grant select on public.po_documents to authenticated;
revoke insert, update, delete on public.po_documents from anon, authenticated;

drop trigger if exists po_documents_audit on public.po_documents;
create trigger po_documents_audit after insert or update or delete on public.po_documents for each row execute function private.audit_row();
drop trigger if exists po_documents_realtime on public.po_documents;
create trigger po_documents_realtime after insert or update on public.po_documents for each row execute function private.erp_broadcast_purchasing();

-- Bucket: los de la OC van en oc/<oc>/<archivo>; solo Compras los sube.
drop policy if exists embarques_select on storage.objects;
create policy embarques_select on storage.objects for select to authenticated using (
  bucket_id = 'embarques' and (exists (select 1 from public.sipl_documents d where d.path = name)
                               or exists (select 1 from public.po_documents d where d.path = name)));
drop policy if exists embarques_insert on storage.objects;
create policy embarques_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'embarques'
  and (
    (((select private.erp_can_manage_sipl_docs()) or (select private.has_permission('erp.inventory.manage')))
      and exists (select 1 from public.supplier_invoices s where s.id::text = (storage.foldername(name))[1] and s.status <> 'cancelada'))
    or ((select private.erp_can_manage_sipl_docs()) and (storage.foldername(name))[1] = 'oc'
      and exists (select 1 from public.purchase_orders o where o.id::text = (storage.foldername(name))[2] and o.status <> 'cancelada'))));
drop policy if exists embarques_delete on storage.objects;
create policy embarques_delete on storage.objects for delete to authenticated using (
  bucket_id = 'embarques'
  and ((select private.erp_can_manage_sipl_docs()) or (select private.has_permission('erp.inventory.manage')))
  and not exists (select 1 from public.sipl_documents d where d.path = name)
  and not exists (select 1 from public.po_documents d where d.path = name));

create or replace function public.erp_po_doc_add(p_po uuid, p_type text, p_path text, p_name text, p_mime text, p_size bigint, p_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_status text; v_t public.import_document_types; v_id uuid;
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Los documentos de la OC los sube Compras.' using errcode = '42501'; end if;
  select status into v_status from public.purchase_orders where id = p_po;
  if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
  if v_status = 'cancelada' then raise exception 'La OC está cancelada.' using errcode = '23514'; end if;
  if nullif(p_type, '') is not null then
    select * into v_t from public.import_document_types where code = p_type and is_active and scope = 'oc';
    if not found then raise exception 'Tipo de documento inválido.' using errcode = '23514'; end if;
  end if;
  if p_path not like 'oc/' || p_po::text || '/%' or p_path ~ '\.\.' then raise exception 'Archivo inválido.' using errcode = '23514'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'embarques' and name = p_path) then
    raise exception 'El archivo no se subió completo. Intenta de nuevo.' using errcode = '23514';
  end if;
  if (select count(*) from public.po_documents where po_id = p_po and removed_at is null) >= 60 then
    raise exception 'Ya hay 60 archivos en esta OC.' using errcode = '23514';
  end if;
  insert into public.po_documents (po_id, doc_type_code, path, file_name, mime, size_bytes, notes)
  values (p_po, v_t.code, p_path, left(trim(p_name), 200), left(p_mime, 120), p_size, left(nullif(trim(p_notes), ''), 300))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.erp_po_doc_update(p_doc uuid, p_type text, p_notes text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_t public.import_document_types;
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Los documentos los maneja Compras.' using errcode = '42501'; end if;
  if not exists (select 1 from public.po_documents where id = p_doc and removed_at is null) then
    raise exception 'El documento no existe.' using errcode = '23503';
  end if;
  if nullif(p_type, '') is not null then
    select * into v_t from public.import_document_types where code = p_type and is_active and scope = 'oc';
    if not found then raise exception 'Tipo de documento inválido.' using errcode = '23514'; end if;
  end if;
  update public.po_documents set doc_type_code = v_t.code, notes = left(nullif(trim(p_notes), ''), 300) where id = p_doc;
end $$;

create or replace function public.erp_po_doc_remove(p_doc uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.erp_can_manage_sipl_docs() then raise exception 'Los documentos los quita Compras.' using errcode = '42501'; end if;
  update public.po_documents set removed_at = now(), removed_by = auth.uid(), removed_reason = left(nullif(trim(p_reason), ''), 200)
   where id = p_doc and removed_at is null;
  if not found then raise exception 'El documento no existe.' using errcode = '23503'; end if;
end $$;

-- ---------------------------------------------------------------------------------------------- 3) sin cierre automático
drop trigger if exists purchase_orders_autoclose on public.purchase_orders;
drop function if exists private.erp_po_autoclose();

-- Requisiciones: una OC recibida ya cubrió lo que llegó (antes solo contaba al cerrarse sola).
create or replace function private.erp_req_recalc(p_req uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare v_r public.purchase_requisitions; v_cov numeric; v_open boolean; v_status text;
begin
  select * into v_r from public.purchase_requisitions where id = p_req for update;
  if not found or v_r.cancelled_at is not null then return v_r.status; end if;  -- cancelada o cerrada a mano
  select coalesce(sum(case when o.status in ('borrador', 'por_autorizar', 'emitida', 'parcial') then l.qty
                           when o.status in ('recibida', 'cerrada') then least(l.qty, private.erp_po_line_received(l.id))
                           else 0 end), 0),
         coalesce(bool_or(o.status in ('borrador', 'por_autorizar', 'emitida', 'parcial')), false)
    into v_cov, v_open
    from public.purchase_order_lines l join public.purchase_orders o on o.id = l.po_id
   where l.requisition_id = p_req;
  v_status := case when v_cov >= v_r.qty * 0.9999 then case when v_open then 'en_oc' else 'cerrada' end else 'por_comprar' end;
  if v_cov is distinct from v_r.qty_covered or v_status <> v_r.status then
    update public.purchase_requisitions set qty_covered = v_cov, status = v_status, updated_at = now() where id = p_req;
  end if;
  return v_status;
end $$;

-- ---------------------------------------------------------------------------------------------- 4) revisión y cierre
alter table public.purchase_orders
  add column if not exists close_review jsonb,
  add column if not exists close_reminded_at timestamptz;
comment on column public.purchase_orders.close_review is 'Revisión al cerrar (erp_po_close_review del momento). Trae importes: no se da con SELECT.';

-- Cada punto: {key, level: ok|warning|block|info, title, detail}. Importes solo para quien ve costos de compra.
create or replace function public.erp_po_close_review(p_po uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_po public.purchase_orders;
  v_costs boolean := private.erp_can_see_purchase_costs();
  c jsonb := '[]'::jsonb;
  v_txt text; v_n int; v_amt numeric; v_cur text; v_any_rec boolean;
begin
  if not (select private.can_read_purchasing()) then raise exception 'No tienes acceso a Compras.' using errcode = '42501'; end if;
  select * into v_po from public.purchase_orders where id = p_po;
  if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;

  -- SIPL sin recibir: no se puede cerrar.
  select string_agg('SIPL ' || folio, ', ' order by folio) into v_txt from public.supplier_invoices where po_id = p_po and status = 'capturada';
  v_any_rec := exists (select 1 from public.supplier_invoices where po_id = p_po and status = 'recibida');
  if v_txt is not null then
    c := c || jsonb_build_object('key', 'sipl', 'level', 'block', 'title', 'Hay facturas del proveedor sin recibir',
                                 'detail', v_txt || ': recíbela o cancélala antes de cerrar la OC.');
  elsif v_any_rec then
    select string_agg('SIPL ' || folio || coalesce(' el ' || to_char(received_on, 'DD/MM/YYYY'), ''), ', ' order by folio) into v_txt
      from public.supplier_invoices where po_id = p_po and status = 'recibida';
    c := c || jsonb_build_object('key', 'sipl', 'level', 'ok', 'title', 'Todo lo facturado está recibido', 'detail', v_txt);
  else
    c := c || jsonb_build_object('key', 'sipl', 'level', 'warning', 'title', 'No se ha recibido nada',
                                 'detail', 'Al cerrarla, lo pedido vuelve a sus requisiciones como «por comprar».');
  end if;

  -- Material que faltó.
  select string_agg(x.description || ': faltan ' || trim(to_char(x.qty - x.rec, 'FM999G999G990D00')) || case when x.unit_code = 'M2' then ' m²' else ' ' || lower(x.unit_code) end, '; ' order by x.position),
         count(*)
    into v_txt, v_n
    from (select l.position, l.description, l.qty, l.unit_code, private.erp_po_line_received(l.id) as rec
            from public.purchase_order_lines l where l.po_id = p_po and l.line_kind = 'producto') x
   where x.qty - x.rec > 0.0001;
  if v_n > 0 then
    c := c || jsonb_build_object('key', 'faltante', 'level', 'warning',
                                 'title', case when v_n = 1 then 'Faltó material en 1 renglón' else 'Faltó material en ' || v_n || ' renglones' end, 'detail', v_txt);
  elsif v_any_rec then
    c := c || jsonb_build_object('key', 'faltante', 'level', 'ok', 'title', 'Llegó todo lo pedido', 'detail', null);
  end if;

  -- Importación: pedimento, cuenta de gastos y conciliación de cada embarque marítimo recibido.
  if exists (select 1 from public.supplier_invoices where po_id = p_po and status = 'recibida' and shipment_method = 'maritimo') then
    select string_agg('SIPL ' || s.folio, ', ' order by s.folio) into v_txt from public.supplier_invoices s
     where s.po_id = p_po and s.status = 'recibida' and s.shipment_method = 'maritimo'
       and not exists (select 1 from public.sipl_documents d where d.sipl_id = s.id and d.doc_type_code = 'pedimento' and d.removed_at is null);
    c := c || case when v_txt is null then jsonb_build_object('key', 'pedimento', 'level', 'ok', 'title', 'Pedimento subido', 'detail', null)
                   else jsonb_build_object('key', 'pedimento', 'level', 'warning', 'title', 'Falta el pedimento', 'detail', v_txt) end;

    select string_agg('SIPL ' || s.folio, ', ' order by s.folio) into v_txt from public.supplier_invoices s
     where s.po_id = p_po and s.status = 'recibida' and s.shipment_method = 'maritimo'
       and not exists (select 1 from public.sipl_documents d where d.sipl_id = s.id and d.doc_type_code = 'cuenta_gastos' and d.removed_at is null);
    c := c || case when v_txt is null then jsonb_build_object('key', 'cuenta_gastos', 'level', 'ok', 'title', 'Cuenta de gastos del agente subida', 'detail', null)
                   else jsonb_build_object('key', 'cuenta_gastos', 'level', 'warning', 'title', 'Falta la cuenta de gastos del agente',
                                           'detail', v_txt || ' · suele llegar después de recibir; sus gastos entran al costo de las placas.') end;

    select string_agg('SIPL ' || s.folio, ', ' order by s.folio) into v_txt from public.supplier_invoices s
     where s.po_id = p_po and s.status = 'recibida' and s.shipment_method = 'maritimo' and s.reconciled_at is null;
    c := c || case when v_txt is null then jsonb_build_object('key', 'conciliacion', 'level', 'ok', 'title', 'Importación conciliada', 'detail', null)
                   else jsonb_build_object('key', 'conciliacion', 'level', 'warning', 'title', 'Conciliación de la importación sin cerrar', 'detail', v_txt) end;
  end if;

  -- Documentos de la OC que Configuración marca como obligatorios.
  select string_agg(t.name, ', ' order by t.position) into v_txt from public.import_document_types t
   where t.scope = 'oc' and t.is_active and t.required
     and not exists (select 1 from public.po_documents d where d.po_id = p_po and d.doc_type_code = t.code and d.removed_at is null);
  if v_txt is not null then
    c := c || jsonb_build_object('key', 'docs_oc', 'level', 'warning', 'title', 'Faltan documentos de la OC', 'detail', v_txt);
  end if;

  -- Gastos registrados (informativo).
  select count(*), coalesce(sum(round((b.subtotal - b.non_cost) * b.exchange_rate, 2)), 0) into v_n, v_amt
    from public.vendor_bills b join public.supplier_invoices s on s.id = b.sipl_id
   where s.po_id = p_po and b.status = 'abierta';
  if v_n > 0 then
    c := c || jsonb_build_object('key', 'gastos', 'level', 'ok',
                                 'title', case when v_n = 1 then '1 factura de gastos registrada' else v_n || ' facturas de gastos registradas' end,
                                 'detail', case when v_costs then '$' || trim(to_char(v_amt, 'FM999G999G990D00')) || ' MXN sin IVA repartidos al costo' end);
  end if;

  -- Saldo al proveedor (informativo; cerrar no lo cambia).
  if v_costs then
    select coalesce(sum(greatest(p.total - p.paid, 0)), 0), max(p.currency_code) into v_amt, v_cur
      from public.supplier_invoices s cross join lateral private.erp_payable_doc('sipl', s.id) p
     where s.po_id = p_po and s.status <> 'cancelada';
    if v_amt > 0.009 then
      c := c || jsonb_build_object('key', 'saldo', 'level', 'info',
                                   'title', 'Saldo al proveedor: ' || coalesce(v_cur, '') || ' ' || trim(to_char(v_amt, 'FM999G999G990D00')),
                                   'detail', 'Cerrar la OC no cambia lo que se le debe; se sigue pagando desde Pagos a proveedores.');
    end if;
  end if;

  return jsonb_build_object(
    'checks', c,
    'pending', (select count(*) from jsonb_array_elements(c) x where x ->> 'level' = 'warning'),
    'blocking', (select count(*) from jsonb_array_elements(c) x where x ->> 'level' = 'block'));
end $$;

-- Cerrar: motivo obligatorio solo con pendientes (y siempre para cancelar). Guarda la revisión del momento.
create or replace function public.erp_po_close(p_po uuid, p_cancel boolean, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_status text; v_review jsonb;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las órdenes de compra las maneja Compras.' using errcode = '42501'; end if;
  select status into v_status from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
  if v_status in ('cerrada', 'cancelada') then raise exception 'La OC ya está %.', v_status using errcode = '23514'; end if;
  if p_cancel then
    if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
    if exists (select 1 from public.supplier_invoices where po_id = p_po and status <> 'cancelada') then
      raise exception 'La OC ya tiene SIPL: ciérrala en lugar de cancelarla.' using errcode = '23514';
    end if;
  else
    v_review := public.erp_po_close_review(p_po);
    if (v_review ->> 'blocking')::int > 0 then
      raise exception 'Hay una SIPL sin recibir: recíbela o cancélala antes de cerrar la OC.' using errcode = '23514';
    end if;
    if (v_review ->> 'pending')::int > 0 and nullif(trim(p_reason), '') is null then
      raise exception 'Hay pendientes: escribe el motivo para cerrar así.' using errcode = '23514';
    end if;
  end if;
  update public.purchase_orders set status = case when p_cancel then 'cancelada' else 'cerrada' end, closed_at = now(), closed_by = auth.uid(),
         close_reason = left(coalesce(nullif(trim(p_reason), ''), 'Revisión completa.'), 500), close_review = v_review, updated_at = now()
   where id = p_po;
end $$;

-- ---------------------------------------------------------------------------------------------- 5) aviso de OC sin cerrar
create or replace function private.erp_po_close_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_days int;
begin
  select po_close_reminder_days into v_days from public.import_document_settings;
  v_days := coalesce(v_days, 15);
  for r in
    select o.id, o.folio, (now() at time zone 'America/Mexico_City')::date - max(s.received_on) as days
      from public.purchase_orders o join public.supplier_invoices s on s.po_id = o.id and s.status = 'recibida'
     where o.status = 'recibida' and (o.close_reminded_at is null or o.close_reminded_at < now() - interval '7 days')
     group by o.id, o.folio
    having (now() at time zone 'America/Mexico_City')::date - max(s.received_on) >= v_days
  loop
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
    select u, 'sistema', 'OC recibida sin cerrar', 'OC ' || r.folio || ' · recibida hace ' || r.days || ' días. Revisa sus gastos y ciérrala.',
           '/erp/purchases/ordenes/' || r.id, 'purchase_order', r.id
      from private.users_with_permission('erp.purchasing.manage') u;
    update public.purchase_orders set close_reminded_at = now() where id = r.id;
  end loop;
end $$;

select cron.unschedule('erp-oc-sin-cerrar') where exists (select 1 from cron.job where jobname = 'erp-oc-sin-cerrar');
select cron.schedule('erp-oc-sin-cerrar', '50 15 * * *', 'select private.erp_po_close_reminders()'); -- 9:50 a.m. en León

-- Reversa (si hiciera falta): select cron.unschedule('erp-oc-sin-cerrar'); borrar private.erp_po_close_reminders,
-- public.erp_po_close_review, public.erp_po_doc_*; restaurar erp_po_close, erp_req_recalc y el disparador purchase_orders_autoclose
-- (migración 20261217220000); restaurar erp_sipl_doc_add/update, erp_sipl_docs_summary, erp_sipl_docs_reminders, erp_document_types_save
-- y las políticas embarques_* (migración 20261218090000); tabla po_documents; columnas scope, po_close_reminder_days, close_review,
-- close_reminded_at; tipos nuevos de import_document_types.
