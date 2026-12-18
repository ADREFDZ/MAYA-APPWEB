-- Reclamos al proveedor (ADR-124): «Supplier Return / Credit Memo» de SPS, desde la SIPL recibida.
--
-- * Folio como SPS: <folio de la SIPL>-R<n> (1305-R1, 1305-R2…), lo pone la base.
-- * Renglones: las placas que Almacén marcó al recibir como faltantes o dañadas, con su motivo:
--     falta            no llegó (nunca entró al inventario)
--     danada_devuelve  dañada y se le regresa al proveedor
--     danada_queda     dañada, se queda en bodega como dañada; solo se pide descuento
--   Importe = m² del packing list × costo de la SIPL; IVA con la misma proporción de la SIPL. Importes en negativo
--   al mostrarse (crédito a favor de MAYA).
-- * Estados: borrador → enviado → aceptado | por_reponer → repuesto | rechazado; cancelado (solo un borrador).
--   «aplicado» queda para el bloque B (el importe baja lo que se le debe en Pagos a proveedores).
-- * Al enviarlo se crea un pendiente de seguimiento para quien lo envió a los N días (Configuración → Compras).
-- * Al registrar la respuesta (resolución), cada placa se resuelve una vez:
--     aceptada (nota de crédito) o con reposición: falta → baja del tránsito; danada_devuelve → salida del inventario y baja.
--     rechazada: falta → baja del tránsito como merma; las dañadas se quedan en bodega como dañadas.
--     danada_queda nunca mueve inventario.
--   El rechazo (total o de una parte) avisa a quien autoriza compras (erp.purchasing.approve).
-- * Evidencia y respuesta del proveedor: archivos en el bucket «embarques», ruta <sipl>/reclamos/<reclamo>/…
-- * Lo ve quien ve costos de compra (los importes son costo); lo maneja Compras (erp.purchasing.manage).

-- ------------------------------------------------------------------ configuración
alter table public.import_document_settings add column if not exists claim_reminder_days int not null default 7;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'import_document_settings_claim_days_check') then
    alter table public.import_document_settings add constraint import_document_settings_claim_days_check check (claim_reminder_days between 1 and 60);
  end if;
end $$;

create or replace function public.erp_claim_settings_save(p_days int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))) then
    raise exception 'Solo quien administra la configuración del ERP cambia esto.' using errcode = '42501';
  end if;
  if p_days is null or p_days < 1 or p_days > 60 then raise exception 'Días entre 1 y 60.' using errcode = '23514'; end if;
  update public.import_document_settings set claim_reminder_days = p_days, updated_at = now(), updated_by = auth.uid() where id;
end $$;

-- ------------------------------------------------------------------ tablas
create table if not exists public.supplier_claims (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  sipl_id uuid not null references public.supplier_invoices (id),
  po_id uuid references public.purchase_orders (id),
  supplier_id uuid not null references public.accounts (id),
  currency_code character(3) not null,
  request text not null default 'nota_credito' check (request in ('nota_credito', 'reposicion')),
  status text not null default 'borrador'
    check (status in ('borrador', 'enviado', 'aceptado', 'por_reponer', 'repuesto', 'rechazado', 'aplicado', 'cancelado')),
  subtotal numeric(14, 2) not null default 0,
  tax_total numeric(14, 2) not null default 0,
  total numeric(14, 2) not null default 0,
  accepted_amount numeric(14, 2),
  supplier_ref text check (char_length(supplier_ref) <= 80),
  response_note text check (char_length(response_note) <= 1000),
  replacement_sipl_id uuid references public.supplier_invoices (id),
  notes text check (char_length(notes) <= 2000),
  sent_at timestamptz,
  sent_by uuid references public.profiles (id),
  responded_at timestamptz,
  responded_by uuid references public.profiles (id),
  follow_task_id uuid references public.tasks (id),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.supplier_claims is 'Reclamos al proveedor por placas faltantes o dañadas (Supplier Return/Credit Memo de SPS, ADR-124). No se borran.';
create index if not exists supplier_claims_sipl_idx on public.supplier_claims (sipl_id);
create index if not exists supplier_claims_po_idx on public.supplier_claims (po_id) where po_id is not null;
create index if not exists supplier_claims_supplier_idx on public.supplier_claims (supplier_id);
create index if not exists supplier_claims_status_idx on public.supplier_claims (status);
create index if not exists supplier_claims_replacement_idx on public.supplier_claims (replacement_sipl_id) where replacement_sipl_id is not null;
create index if not exists supplier_claims_task_idx on public.supplier_claims (follow_task_id) where follow_task_id is not null;
create index if not exists supplier_claims_created_by_idx on public.supplier_claims (created_by);
create index if not exists supplier_claims_sent_by_idx on public.supplier_claims (sent_by) where sent_by is not null;
create index if not exists supplier_claims_responded_by_idx on public.supplier_claims (responded_by) where responded_by is not null;
create index if not exists supplier_claims_cancelled_by_idx on public.supplier_claims (cancelled_by) where cancelled_by is not null;

create table if not exists public.supplier_claim_lines (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.supplier_claims (id) on delete cascade,
  stock_unit_id uuid not null references public.stock_units (id),
  sipl_line_id uuid not null references public.supplier_invoice_lines (id),
  product_id uuid references public.products (id),
  reason text not null check (reason in ('falta', 'danada_devuelve', 'danada_queda')),
  qty numeric(14, 4) not null check (qty > 0),
  unit_code text not null,
  unit_cost numeric(18, 4) not null check (unit_cost >= 0),
  amount numeric(14, 2) not null check (amount >= 0),
  accepted boolean,
  resolved_at timestamptz,
  movement_id uuid references public.inventory_movements (id),
  unique (claim_id, stock_unit_id)
);
create index if not exists supplier_claim_lines_unit_idx on public.supplier_claim_lines (stock_unit_id);
create index if not exists supplier_claim_lines_sipl_line_idx on public.supplier_claim_lines (sipl_line_id);
create index if not exists supplier_claim_lines_product_idx on public.supplier_claim_lines (product_id) where product_id is not null;
create index if not exists supplier_claim_lines_movement_idx on public.supplier_claim_lines (movement_id) where movement_id is not null;

create table if not exists public.supplier_claim_files (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.supplier_claims (id) on delete cascade,
  kind text not null default 'evidencia' check (kind in ('evidencia', 'respuesta')),
  path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime text not null,
  size_bytes bigint not null check (size_bytes > 0),
  removed_at timestamptz,
  removed_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) default auth.uid()
);
create index if not exists supplier_claim_files_claim_idx on public.supplier_claim_files (claim_id);
create index if not exists supplier_claim_files_created_by_idx on public.supplier_claim_files (created_by);
create index if not exists supplier_claim_files_removed_by_idx on public.supplier_claim_files (removed_by) where removed_by is not null;

-- Actividad del reclamo (quién hizo qué y cuándo).
create table if not exists public.supplier_claim_events (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.supplier_claims (id) on delete cascade,
  event text not null check (char_length(event) between 1 and 60),
  detail text check (char_length(detail) <= 1000),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) default auth.uid()
);
create index if not exists supplier_claim_events_claim_idx on public.supplier_claim_events (claim_id, created_at);
create index if not exists supplier_claim_events_created_by_idx on public.supplier_claim_events (created_by);

-- ------------------------------------------------------------------ permisos y tiempo real
alter table public.supplier_claims enable row level security;
alter table public.supplier_claim_lines enable row level security;
alter table public.supplier_claim_files enable row level security;
alter table public.supplier_claim_events enable row level security;
drop policy if exists supplier_claims_select on public.supplier_claims;
create policy supplier_claims_select on public.supplier_claims for select to authenticated using ((select private.can_read_purchase_costs()));
drop policy if exists supplier_claim_lines_select on public.supplier_claim_lines;
create policy supplier_claim_lines_select on public.supplier_claim_lines for select to authenticated using ((select private.can_read_purchase_costs()));
drop policy if exists supplier_claim_files_select on public.supplier_claim_files;
create policy supplier_claim_files_select on public.supplier_claim_files for select to authenticated using ((select private.can_read_purchase_costs()));
drop policy if exists supplier_claim_events_select on public.supplier_claim_events;
create policy supplier_claim_events_select on public.supplier_claim_events for select to authenticated using ((select private.can_read_purchase_costs()));
revoke insert, update, delete on public.supplier_claims, public.supplier_claim_lines, public.supplier_claim_files, public.supplier_claim_events from anon, authenticated;
grant select on public.supplier_claims, public.supplier_claim_lines, public.supplier_claim_files, public.supplier_claim_events to authenticated;

drop trigger if exists supplier_claims_audit on public.supplier_claims;
create trigger supplier_claims_audit after insert or update or delete on public.supplier_claims for each row execute function private.audit_row();
drop trigger if exists supplier_claim_lines_audit on public.supplier_claim_lines;
create trigger supplier_claim_lines_audit after insert or update or delete on public.supplier_claim_lines for each row execute function private.audit_row();
drop trigger if exists supplier_claim_files_audit on public.supplier_claim_files;
create trigger supplier_claim_files_audit after insert or update or delete on public.supplier_claim_files for each row execute function private.audit_row();
-- Canal de Compras (sus pantallas ya lo escuchan); solo viaja el id.
drop trigger if exists supplier_claims_realtime on public.supplier_claims;
create trigger supplier_claims_realtime after insert or update on public.supplier_claims for each row execute function private.erp_broadcast_purchasing();

-- Archivos del reclamo en «embarques»: <sipl>/reclamos/<reclamo>/<archivo>. La inserción ya la cubre la carpeta de la SIPL.
drop policy if exists embarques_select on storage.objects;
create policy embarques_select on storage.objects for select to authenticated using (
  bucket_id = 'embarques' and (exists (select 1 from public.sipl_documents d where d.path = name)
                               or exists (select 1 from public.po_documents d where d.path = name)
                               or ((select private.can_read_purchase_costs()) and exists (select 1 from public.supplier_claim_files f where f.path = name))));
drop policy if exists embarques_delete on storage.objects;
create policy embarques_delete on storage.objects for delete to authenticated using (
  bucket_id = 'embarques'
  and ((select private.erp_can_manage_sipl_docs()) or (select private.has_permission('erp.inventory.manage')))
  and not exists (select 1 from public.sipl_documents d where d.path = name)
  and not exists (select 1 from public.po_documents d where d.path = name)
  and not exists (select 1 from public.supplier_claim_files f where f.path = name));

-- ------------------------------------------------------------------ ayudantes
create or replace function private.claim_can_manage()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.purchasing.manage'));
$$;
revoke all on function private.claim_can_manage() from public, anon, authenticated;

create or replace function private.claim_log(p_claim uuid, p_event text, p_detail text)
returns void language sql security definer set search_path = '' as $$
  insert into public.supplier_claim_events (claim_id, event, detail) values (p_claim, p_event, left(p_detail, 1000));
$$;
revoke all on function private.claim_log(uuid, text, text) from public, anon, authenticated;

-- Medida de la placa para el reclamo: la del packing list (o la recibida si no hay).
create or replace function private.claim_unit_qty(p_unit uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(m.qty, round(m.length_cm * m.width_cm / 10000, 4))
    from public.stock_unit_measures m where m.stock_unit_id = p_unit
   order by case m.stage when 'packing_list' then 0 else 1 end limit 1;
$$;
revoke all on function private.claim_unit_qty(uuid) from public, anon, authenticated;

-- Pone los renglones (reemplaza los del borrador) y recalcula los totales.
create or replace function private.claim_set_lines(p_claim uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims; s public.supplier_invoices; l jsonb; v_unit uuid; v_reason text; v_line public.supplier_invoice_lines;
        v_qty numeric; v_sub numeric; v_rate numeric; n int := 0;
begin
  select * into c from public.supplier_claims where id = p_claim;
  select * into s from public.supplier_invoices where id = c.sipl_id;
  delete from public.supplier_claim_lines where claim_id = p_claim;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
    v_unit := nullif(l ->> 'stock_unit_id', '')::uuid;
    v_reason := l ->> 'reason';
    if v_reason not in ('falta', 'danada_devuelve', 'danada_queda') then raise exception 'Motivo inválido.' using errcode = '23514'; end if;
    select il.* into v_line from public.stock_units su join public.supplier_invoice_lines il on il.id = su.supplier_invoice_line_id
     where su.id = v_unit and il.sipl_id = c.sipl_id;
    if not found then raise exception 'Una de las placas no es de esta SIPL.' using errcode = '23514'; end if;
    if not exists (select 1 from public.sipl_receipt_checks k where k.stock_unit_id = v_unit and k.result in ('falta', 'danada')) then
      raise exception 'Solo se reclaman placas que Almacén marcó faltantes o dañadas al recibir.' using errcode = '23514';
    end if;
    if (v_reason = 'falta') <> exists (select 1 from public.sipl_receipt_checks k where k.stock_unit_id = v_unit and k.result = 'falta') then
      raise exception 'El motivo no coincide con lo que marcó Almacén (faltante o dañada).' using errcode = '23514';
    end if;
    if exists (select 1 from public.supplier_claim_lines x join public.supplier_claims y on y.id = x.claim_id
                where x.stock_unit_id = v_unit and y.id <> p_claim and y.status <> 'cancelado') then
      raise exception 'Una de las placas ya está en otro reclamo.' using errcode = '23514';
    end if;
    v_qty := private.claim_unit_qty(v_unit);
    if coalesce(v_qty, 0) <= 0 then raise exception 'Una de las placas no tiene medida.' using errcode = '23514'; end if;
    insert into public.supplier_claim_lines (claim_id, stock_unit_id, sipl_line_id, product_id, reason, qty, unit_code, unit_cost, amount)
    values (p_claim, v_unit, v_line.id, v_line.product_id, v_reason, v_qty, v_line.unit_code, v_line.unit_cost, round(v_qty * v_line.unit_cost, 2));
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Agrega al menos una placa.' using errcode = '23514'; end if;
  select coalesce(sum(amount), 0) into v_sub from public.supplier_claim_lines where claim_id = p_claim;
  v_rate := case when coalesce(s.subtotal, 0) > 0 then greatest(s.total - s.subtotal, 0) / s.subtotal else 0 end;
  update public.supplier_claims set subtotal = v_sub, tax_total = round(v_sub * v_rate, 2), total = v_sub + round(v_sub * v_rate, 2), updated_at = now()
   where id = p_claim;
end $$;
revoke all on function private.claim_set_lines(uuid, jsonb) from public, anon, authenticated;

-- Resuelve una placa (una sola vez): mueve inventario según motivo y si se aceptó.
create or replace function private.claim_resolve_line(p_line uuid, p_accepted boolean, p_folio text)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.supplier_claim_lines; u public.stock_units; v_qty numeric; v_mov uuid;
begin
  select * into l from public.supplier_claim_lines where id = p_line for update;
  if l.resolved_at is not null then return; end if;
  select * into u from public.stock_units where id = l.stock_unit_id for update;
  if l.reason = 'falta' and u.logistics_status = 'en_transito' and u.condition_status <> 'baja' then
    -- Nunca entró: se da de baja del tránsito (sin movimiento: no hubo existencia).
    update public.stock_units set condition_status = 'baja',
           notes = left(concat_ws(E'\n', nullif(notes, ''), 'Reclamo ' || p_folio || ': no llegó' || case when p_accepted then '' else ' (rechazado: merma)' end), 2000)
     where id = u.id;
  elsif l.reason = 'danada_devuelve' and p_accepted and u.logistics_status = 'recibida' and u.condition_status <> 'baja' then
    if u.status <> 'disponible' then raise exception 'La placa % está apartada o asignada: libérala antes de devolverla.', u.serial using errcode = '23514'; end if;
    select coalesce(sum(qty), 0) into v_qty from public.inventory_movements where stock_unit_id = u.id;
    if v_qty > 0 then
      insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
      values ('salida', u.id, u.product_id, u.warehouse_id, u.location_id, -v_qty, l.unit_code, 'Reclamo ' || p_folio, 'Devuelta al proveedor (dañada).')
      returning id into v_mov;
    end if;
    update public.stock_units set condition_status = 'baja',
           notes = left(concat_ws(E'\n', nullif(notes, ''), 'Reclamo ' || p_folio || ': devuelta al proveedor'), 2000)
     where id = u.id;
  end if;
  update public.supplier_claim_lines set accepted = p_accepted, resolved_at = now(), movement_id = v_mov where id = p_line;
end $$;
revoke all on function private.claim_resolve_line(uuid, boolean, text) from public, anon, authenticated;

create or replace function private.claim_for_change(p_id uuid)
returns public.supplier_claims language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims;
begin
  if not (select private.claim_can_manage()) then raise exception 'Los reclamos los maneja Compras.' using errcode = '42501'; end if;
  select * into c from public.supplier_claims where id = p_id for update;
  if not found then raise exception 'El reclamo no existe.' using errcode = '23503'; end if;
  return c;
end $$;
revoke all on function private.claim_for_change(uuid) from public, anon, authenticated;

-- Cierra el pendiente de seguimiento (si lo hay).
create or replace function private.claim_close_task(c public.supplier_claims, p_note text)
returns void language sql security definer set search_path = '' as $$
  update public.tasks set status = 'hecha', done_at = now(), done_by = auth.uid(), done_note = left(p_note, 1000), updated_at = now()
   where id = c.follow_task_id and status = 'abierta';
$$;
revoke all on function private.claim_close_task(public.supplier_claims, text) from public, anon, authenticated;

-- ------------------------------------------------------------------ acciones
-- p: { request, notes, lines: [{ stock_unit_id, reason }] }
create or replace function public.erp_claim_create(p_sipl uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.supplier_invoices; v_id uuid; v_n int;
begin
  if not (select private.claim_can_manage()) then raise exception 'Los reclamos los maneja Compras.' using errcode = '42501'; end if;
  select * into s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if s.status <> 'recibida' then raise exception 'Se reclama después de recibir la SIPL.' using errcode = '23514'; end if;
  select count(*) + 1 into v_n from public.supplier_claims where sipl_id = p_sipl;
  insert into public.supplier_claims (folio, sipl_id, po_id, supplier_id, currency_code, request, notes)
  values (s.folio || '-R' || v_n, p_sipl, s.po_id, s.supplier_id, s.currency_code,
          case when p ->> 'request' = 'reposicion' then 'reposicion' else 'nota_credito' end, left(nullif(trim(p ->> 'notes'), ''), 2000))
  returning id into v_id;
  perform private.claim_set_lines(v_id, p -> 'lines');
  perform private.claim_log(v_id, 'creado', (select count(*) || case when count(*) = 1 then ' placa' else ' placas' end from public.supplier_claim_lines where claim_id = v_id));
  return v_id;
end $$;

create or replace function public.erp_claim_update(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims;
begin
  c := private.claim_for_change(p_id);
  if c.status = 'cancelado' then raise exception 'El reclamo está cancelado.' using errcode = '23514'; end if;
  -- Notas siempre; qué se pide y las placas solo en borrador.
  update public.supplier_claims set notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 2000) else notes end, updated_at = now() where id = p_id;
  if c.status = 'borrador' then
    if p ? 'request' then
      update public.supplier_claims set request = case when p ->> 'request' = 'reposicion' then 'reposicion' else 'nota_credito' end where id = p_id;
    end if;
    if p ? 'lines' then perform private.claim_set_lines(p_id, p -> 'lines'); end if;
  elsif p ? 'lines' or p ? 'request' then
    raise exception 'Ya se envió: las placas y lo que se pide ya no cambian.' using errcode = '23514';
  end if;
end $$;

-- Ya se le mandó al proveedor (impreso o PDF por correo/WhatsApp): empieza el seguimiento.
create or replace function public.erp_claim_mark_sent(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims; v_days int; t public.tasks; v_label text;
begin
  c := private.claim_for_change(p_id);
  if c.status <> 'borrador' then raise exception 'El reclamo ya se envió.' using errcode = '23514'; end if;
  select coalesce(claim_reminder_days, 7) into v_days from public.import_document_settings where id;
  v_label := coalesce(private.task_doc_label('sipl', c.sipl_id), 'SIPL');
  insert into public.tasks (kind, title, notes, due_date, assignee_id, doc_type, doc_id, doc_label)
  values ('tarea', left('Seguimiento al reclamo ' || c.folio || ': ¿ya respondió el proveedor?', 160),
          'Si ya respondió, regístralo en el reclamo.', (now() at time zone 'America/Mexico_City')::date + coalesce(v_days, 7),
          auth.uid(), 'sipl', c.sipl_id, v_label)
  returning * into t;
  update public.supplier_claims set status = 'enviado', sent_at = now(), sent_by = auth.uid(), follow_task_id = t.id, updated_at = now() where id = p_id;
  perform private.claim_log(p_id, 'enviado', null);
end $$;

-- Respuesta del proveedor.
-- p: { outcome: aceptado|reposicion|rechazado, supplier_ref, accepted_lines: [uuid], note }
create or replace function public.erp_claim_respond(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims; v_out text := p ->> 'outcome'; v_acc uuid[]; l public.supplier_claim_lines; v_amount numeric; v_rej int; u uuid;
begin
  c := private.claim_for_change(p_id);
  if c.status <> 'enviado' then raise exception 'Solo se registra la respuesta de un reclamo enviado.' using errcode = '23514'; end if;
  if v_out not in ('aceptado', 'reposicion', 'rechazado') then raise exception 'Elige qué respondió el proveedor.' using errcode = '23514'; end if;
  if v_out = 'rechazado' and nullif(trim(p ->> 'note'), '') is null then raise exception 'Escribe el motivo del rechazo.' using errcode = '23514'; end if;

  if v_out = 'aceptado' then
    v_acc := coalesce((select array_agg((x #>> '{}')::uuid) from jsonb_array_elements(coalesce(p -> 'accepted_lines', '[]')) x), '{}');
    if cardinality(v_acc) = 0 then raise exception 'Marca las placas que aceptó.' using errcode = '23514'; end if;
    if exists (select 1 from unnest(v_acc) a where not exists (select 1 from public.supplier_claim_lines where id = a and claim_id = p_id)) then
      raise exception 'Una de las placas no es de este reclamo.' using errcode = '23514';
    end if;
  end if;

  for l in select * from public.supplier_claim_lines where claim_id = p_id loop
    perform private.claim_resolve_line(l.id, case v_out when 'rechazado' then false when 'reposicion' then true else l.id = any(v_acc) end, c.folio);
  end loop;

  select coalesce(sum(amount), 0) into v_amount from public.supplier_claim_lines where claim_id = p_id and accepted;
  select count(*) into v_rej from public.supplier_claim_lines where claim_id = p_id and not accepted;
  update public.supplier_claims set
    status = case v_out when 'aceptado' then 'aceptado' when 'reposicion' then 'por_reponer' else 'rechazado' end,
    accepted_amount = case when v_out = 'aceptado' then v_amount + round(v_amount * case when subtotal > 0 then tax_total / subtotal else 0 end, 2) end,
    supplier_ref = left(nullif(trim(p ->> 'supplier_ref'), ''), 80),
    response_note = left(nullif(trim(p ->> 'note'), ''), 1000),
    responded_at = now(), responded_by = auth.uid(), updated_at = now()
   where id = p_id returning * into c;
  perform private.claim_close_task(c, 'Respondió: ' || v_out);
  perform private.claim_log(p_id, case v_out when 'aceptado' then case when v_rej > 0 then 'aceptado_parcial' else 'aceptado' end
                                             when 'reposicion' then 'por_reponer' else 'rechazado' end,
                            concat_ws(' · ', c.supplier_ref, c.response_note));

  -- Lo rechazado lo absorbe MAYA: avisa a quien autoriza compras.
  if v_rej > 0 then
    for u in select private.users_with_permission('erp.purchasing.approve') loop
      insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, actor_id, email_status)
      values (u, 'sistema', left('Reclamo ' || c.folio || ' rechazado' || case when v_out = 'aceptado' then ' en parte' else '' end, 200),
              left(v_rej || case when v_rej = 1 then ' placa la absorbe MAYA. ' else ' placas las absorbe MAYA. ' end || coalesce(c.response_note, ''), 500),
              '/erp/purchases/reclamos/' || p_id, 'supplier_claim', p_id, auth.uid(), 'omitido');
    end loop;
  end if;
end $$;

-- Llegó la reposición (en otra SIPL).
create or replace function public.erp_claim_mark_replaced(p_id uuid, p_sipl uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims; s public.supplier_invoices;
begin
  c := private.claim_for_change(p_id);
  if c.status <> 'por_reponer' then raise exception 'El reclamo no está esperando reposición.' using errcode = '23514'; end if;
  select * into s from public.supplier_invoices where id = p_sipl;
  if not found or s.status = 'cancelada' then raise exception 'Elige la SIPL donde llegó la reposición.' using errcode = '23514'; end if;
  if s.supplier_id <> c.supplier_id or s.id = c.sipl_id then raise exception 'La reposición debe venir en otra SIPL del mismo proveedor.' using errcode = '23514'; end if;
  update public.supplier_claims set status = 'repuesto', replacement_sipl_id = p_sipl, updated_at = now() where id = p_id;
  perform private.claim_log(p_id, 'repuesto', 'SIPL ' || s.folio);
end $$;

create or replace function public.erp_claim_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims;
begin
  c := private.claim_for_change(p_id);
  if c.status <> 'borrador' then raise exception 'Solo se cancela un reclamo que no se ha enviado.' using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  update public.supplier_claims set status = 'cancelado', cancelled_at = now(), cancelled_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.claim_log(p_id, 'cancelado', trim(p_reason));
end $$;

-- Archivos (ya subidos al bucket).
create or replace function public.erp_claim_file_add(p_id uuid, p_kind text, p_path text, p_name text, p_mime text, p_size bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.supplier_claims; v_id uuid;
begin
  c := private.claim_for_change(p_id);
  if c.status = 'cancelado' then raise exception 'El reclamo está cancelado.' using errcode = '23514'; end if;
  if p_kind not in ('evidencia', 'respuesta') then raise exception 'Tipo de archivo inválido.' using errcode = '23514'; end if;
  if p_path not like c.sipl_id::text || '/reclamos/' || p_id::text || '/%' or p_path ~ '\.\.' then raise exception 'Archivo inválido.' using errcode = '23514'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'embarques' and name = p_path) then
    raise exception 'El archivo no se subió completo. Intenta de nuevo.' using errcode = '23514';
  end if;
  insert into public.supplier_claim_files (claim_id, kind, path, file_name, mime, size_bytes)
  values (p_id, p_kind, p_path, left(p_name, 200), p_mime, p_size) returning id into v_id;
  perform private.claim_log(p_id, 'archivo', left(p_name, 200));
  return v_id;
end $$;

create or replace function public.erp_claim_file_remove(p_file uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.supplier_claim_files;
begin
  if not (select private.claim_can_manage()) then raise exception 'Los reclamos los maneja Compras.' using errcode = '42501'; end if;
  select * into f from public.supplier_claim_files where id = p_file and removed_at is null for update;
  if not found then raise exception 'El archivo no existe.' using errcode = '23503'; end if;
  update public.supplier_claim_files set removed_at = now(), removed_by = auth.uid() where id = p_file;
  perform private.claim_log(f.claim_id, 'archivo_quitado', f.file_name);
end $$;

-- Placas que se pueden reclamar de una SIPL (para el diálogo «Crear reclamo»), sin importes para quien no ve costos.
create or replace function public.erp_claim_candidates(p_sipl uuid)
returns table (stock_unit_id uuid, serial text, product_name text, sku text, result text, qty numeric, unit_code text, notes text, in_claim text)
language sql stable security definer set search_path = '' as $$
  select su.id, su.serial, p.name, p.sku, k.result, private.claim_unit_qty(su.id), il.unit_code, k.notes,
         (select y.folio from public.supplier_claim_lines x join public.supplier_claims y on y.id = x.claim_id
           where x.stock_unit_id = su.id and y.status <> 'cancelado' limit 1)
    from public.sipl_receipt_checks k
    join public.stock_units su on su.id = k.stock_unit_id
    join public.supplier_invoice_lines il on il.id = su.supplier_invoice_line_id
    left join public.products p on p.id = su.product_id
   where k.sipl_id = p_sipl and k.result in ('falta', 'danada') and (select private.can_read_purchasing())
   order by k.result desc, su.serial;
$$;

revoke all on function public.erp_claim_settings_save(int), public.erp_claim_create(uuid, jsonb), public.erp_claim_update(uuid, jsonb),
  public.erp_claim_mark_sent(uuid), public.erp_claim_respond(uuid, jsonb), public.erp_claim_mark_replaced(uuid, uuid),
  public.erp_claim_cancel(uuid, text), public.erp_claim_file_add(uuid, text, text, text, text, bigint), public.erp_claim_file_remove(uuid),
  public.erp_claim_candidates(uuid) from public, anon;
grant execute on function public.erp_claim_settings_save(int), public.erp_claim_create(uuid, jsonb), public.erp_claim_update(uuid, jsonb),
  public.erp_claim_mark_sent(uuid), public.erp_claim_respond(uuid, jsonb), public.erp_claim_mark_replaced(uuid, uuid),
  public.erp_claim_cancel(uuid, text), public.erp_claim_file_add(uuid, text, text, text, text, bigint), public.erp_claim_file_remove(uuid),
  public.erp_claim_candidates(uuid) to authenticated;

-- Reversa: drop de las funciones erp_claim_* y private.claim_*; drop table supplier_claim_events, supplier_claim_files,
-- supplier_claim_lines, supplier_claims; regresar embarques_select / embarques_delete a 20261221090000; quitar claim_reminder_days.
