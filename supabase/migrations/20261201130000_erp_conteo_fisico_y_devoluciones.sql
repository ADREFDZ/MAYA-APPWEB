-- =============================================================================
-- Conteo físico con código de barras, devoluciones físicas y avance del ERP (ADR-049)
--  1) Conteo físico mensual: se toma la foto de lo esperado, se escanea cada placa
--     (lector USB = teclado + Enter) y al cerrar se proponen ajustes por lo no encontrado.
--  2) Devolución física de placas entregadas: regresa a inventario con motivo y condición.
--     El tratamiento financiero (reembolso o nota de crédito) queda pendiente de definir.
--  3) Avance del ERP.
-- Idempotente: se puede volver a correr.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) Conteo físico
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_counts (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  warehouse_id uuid not null references public.warehouses (id),
  product_id uuid references public.products (id),
  status text not null default 'abierto' check (status in ('abierto', 'cerrado', 'cancelado')),
  notes text check (char_length(notes) <= 1000),
  expected_units int not null default 0,
  started_at timestamptz not null default now(),
  started_by uuid default auth.uid() references public.profiles (id),
  closed_at timestamptz,
  closed_by uuid references public.profiles (id),
  close_notes text check (char_length(close_notes) <= 1000),
  updated_at timestamptz not null default now()
);
create index if not exists inventory_counts_status_idx on public.inventory_counts (status, started_at desc);
create index if not exists inventory_counts_warehouse_idx on public.inventory_counts (warehouse_id);
create index if not exists inventory_counts_product_idx on public.inventory_counts (product_id);
create index if not exists inventory_counts_started_by_idx on public.inventory_counts (started_by);
create index if not exists inventory_counts_closed_by_idx on public.inventory_counts (closed_by);
-- Solo un conteo abierto por bodega y alcance.
create unique index if not exists inventory_counts_one_open on public.inventory_counts (warehouse_id, coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'abierto';

-- Foto de lo que el sistema dice que hay al abrir el conteo.
create table if not exists public.inventory_count_expected (
  count_id uuid not null references public.inventory_counts (id) on delete cascade,
  stock_unit_id uuid not null references public.stock_units (id),
  qty numeric(14, 4) not null,
  location_id uuid references public.warehouse_locations (id),
  primary key (count_id, stock_unit_id)
);
create index if not exists inventory_count_expected_unit_idx on public.inventory_count_expected (stock_unit_id);
create index if not exists inventory_count_expected_location_idx on public.inventory_count_expected (location_id);

create table if not exists public.inventory_count_scans (
  id uuid primary key default gen_random_uuid(),
  count_id uuid not null references public.inventory_counts (id) on delete cascade,
  code text not null check (char_length(code) between 1 and 80),
  stock_unit_id uuid references public.stock_units (id),
  result text not null check (result in ('encontrada', 'no_esperada', 'desconocida')),
  location_id uuid references public.warehouse_locations (id),
  scanned_at timestamptz not null default now(),
  scanned_by uuid default auth.uid() references public.profiles (id)
);
create unique index if not exists inventory_count_scans_unit_once on public.inventory_count_scans (count_id, stock_unit_id) where stock_unit_id is not null;
create unique index if not exists inventory_count_scans_code_once on public.inventory_count_scans (count_id, code) where stock_unit_id is null;
create index if not exists inventory_count_scans_count_idx on public.inventory_count_scans (count_id, scanned_at desc);
create index if not exists inventory_count_scans_unit_idx on public.inventory_count_scans (stock_unit_id);
create index if not exists inventory_count_scans_location_idx on public.inventory_count_scans (location_id);
create index if not exists inventory_count_scans_by_idx on public.inventory_count_scans (scanned_by);

alter table public.inventory_counts enable row level security;
alter table public.inventory_count_expected enable row level security;
alter table public.inventory_count_scans enable row level security;
drop policy if exists inventory_counts_select on public.inventory_counts;
create policy inventory_counts_select on public.inventory_counts for select to authenticated using (
  (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage'))
  or (select private.has_permission('erp.inventory.adjust')) or (select private.has_permission('erp.inventory.approve'))
);
drop policy if exists inventory_count_expected_select on public.inventory_count_expected;
create policy inventory_count_expected_select on public.inventory_count_expected for select to authenticated using (
  exists (select 1 from public.inventory_counts c where c.id = count_id)
);
drop policy if exists inventory_count_scans_select on public.inventory_count_scans;
create policy inventory_count_scans_select on public.inventory_count_scans for select to authenticated using (
  exists (select 1 from public.inventory_counts c where c.id = count_id)
);
grant select on public.inventory_counts, public.inventory_count_expected, public.inventory_count_scans to authenticated;

create or replace trigger inventory_counts_audit after insert or update or delete on public.inventory_counts for each row execute function private.audit_row();

-- Abrir conteo: bodega y, si se quiere, un solo producto.
create or replace function public.erp_count_start(p_warehouse uuid, p_product uuid default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_n int;
begin
  if not ((select private.has_permission('erp.inventory.manage')) or (select private.has_permission('erp.inventory.adjust'))) then
    raise exception 'Abrir un conteo es de Almacén.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.warehouses where id = p_warehouse and is_active) then
    raise exception 'Elige una bodega activa.' using errcode = '23514';
  end if;
  if exists (select 1 from public.inventory_counts where status = 'abierto' and warehouse_id = p_warehouse
             and coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_product, '00000000-0000-0000-0000-000000000000'::uuid)) then
    raise exception 'Ya hay un conteo abierto para esa bodega: ciérralo o cancélalo primero.' using errcode = '23505';
  end if;
  insert into public.inventory_counts (folio, warehouse_id, product_id, notes)
  values (private.next_folio('conteo'), p_warehouse, p_product, left(nullif(trim(p_notes), ''), 1000))
  returning id into v_id;

  insert into public.inventory_count_expected (count_id, stock_unit_id, qty, location_id)
  select v_id, su.id, q.qty, su.location_id
    from public.stock_units su
    cross join lateral (select coalesce(sum(m.qty), 0) as qty from public.inventory_movements m where m.stock_unit_id = su.id) q
   where su.warehouse_id = p_warehouse
     and su.logistics_status = 'recibida'
     and su.status in ('disponible', 'apartada', 'asignada')
     and su.condition_status <> 'baja'
     and q.qty > 0
     and (p_product is null or su.product_id = p_product);
  get diagnostics v_n = row_count;
  update public.inventory_counts set expected_units = v_n where id = v_id;
  return v_id;
end $$;

-- Escanear: acepta código de barras MAYA, código del proveedor o serie. Devuelve qué fue.
create or replace function public.erp_count_scan(p_count uuid, p_code text, p_location uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.inventory_counts;
  v_code text := upper(left(trim(coalesce(p_code, '')), 80));
  v_unit public.stock_units;
  v_result text;
  v_product text;
begin
  if not ((select private.has_permission('erp.inventory.manage')) or (select private.has_permission('erp.inventory.adjust'))) then
    raise exception 'Escanear es de Almacén.' using errcode = '42501';
  end if;
  if v_code = '' then raise exception 'Escanea un código.' using errcode = '23514'; end if;
  select * into v_c from public.inventory_counts where id = p_count;
  if not found then raise exception 'El conteo no existe.' using errcode = '23503'; end if;
  if v_c.status <> 'abierto' then raise exception 'El conteo está %.', v_c.status using errcode = '23514'; end if;
  if p_location is not null and not exists (select 1 from public.warehouse_locations where id = p_location and warehouse_id = v_c.warehouse_id) then
    raise exception 'La ubicación no es de esta bodega.' using errcode = '23514';
  end if;

  select * into v_unit from public.stock_units
   where upper(barcode) = v_code or upper(serial) = v_code or upper(supplier_barcode) = v_code
   order by (upper(barcode) = v_code) desc, (upper(serial) = v_code) desc
   limit 1;

  if v_unit.id is null then
    if exists (select 1 from public.inventory_count_scans where count_id = p_count and stock_unit_id is null and code = v_code) then
      return jsonb_build_object('result', 'repetida', 'code', v_code);
    end if;
    insert into public.inventory_count_scans (count_id, code, result, location_id) values (p_count, v_code, 'desconocida', p_location);
    update public.inventory_counts set updated_at = now() where id = p_count;
    return jsonb_build_object('result', 'desconocida', 'code', v_code);
  end if;

  select name into v_product from public.products where id = v_unit.product_id;
  if exists (select 1 from public.inventory_count_scans where count_id = p_count and stock_unit_id = v_unit.id) then
    return jsonb_build_object('result', 'repetida', 'code', v_code, 'serial', v_unit.serial, 'product', v_product);
  end if;
  v_result := case when exists (select 1 from public.inventory_count_expected where count_id = p_count and stock_unit_id = v_unit.id)
                   then 'encontrada' else 'no_esperada' end;
  insert into public.inventory_count_scans (count_id, code, stock_unit_id, result, location_id) values (p_count, v_code, v_unit.id, v_result, p_location);
  update public.inventory_counts set updated_at = now() where id = p_count;
  return jsonb_build_object('result', v_result, 'code', v_code, 'serial', v_unit.serial, 'product', v_product, 'status', v_unit.status);
end $$;

-- Quitar un escaneo hecho por error (solo con el conteo abierto).
create or replace function public.erp_count_unscan(p_scan uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_count uuid;
begin
  if not ((select private.has_permission('erp.inventory.manage')) or (select private.has_permission('erp.inventory.adjust'))) then
    raise exception 'Escanear es de Almacén.' using errcode = '42501';
  end if;
  select s.count_id into v_count from public.inventory_count_scans s join public.inventory_counts c on c.id = s.count_id
   where s.id = p_scan and c.status = 'abierto';
  if v_count is null then raise exception 'Ese escaneo ya no se puede quitar.' using errcode = '23514'; end if;
  delete from public.inventory_count_scans where id = p_scan;
  update public.inventory_counts set updated_at = now() where id = v_count;
end $$;

-- Cerrar: las placas esperadas que no se escanearon se proponen como ajuste «No se encontró el material»
-- (pendiente de aprobar; si quien cierra puede aprobar, se aplica). Las apartadas o asignadas no se ajustan: se reportan.
create or replace function public.erp_count_close(p_count uuid, p_propose_adjustments boolean default true, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.inventory_counts;
  v_e record;
  v_proposed int := 0;
  v_skipped int := 0;
begin
  if not ((select private.has_permission('erp.inventory.adjust')) or (select private.has_permission('erp.inventory.approve'))) then
    raise exception 'Cerrar el conteo es de quien propone o aprueba ajustes.' using errcode = '42501';
  end if;
  select * into v_c from public.inventory_counts where id = p_count for update;
  if not found then raise exception 'El conteo no existe.' using errcode = '23503'; end if;
  if v_c.status <> 'abierto' then raise exception 'El conteo está %.', v_c.status using errcode = '23514'; end if;

  if p_propose_adjustments then
    for v_e in
      select e.stock_unit_id, su.status, q.qty
        from public.inventory_count_expected e
        join public.stock_units su on su.id = e.stock_unit_id
        cross join lateral (select coalesce(sum(m.qty), 0) as qty from public.inventory_movements m where m.stock_unit_id = su.id) q
       where e.count_id = p_count
         and not exists (select 1 from public.inventory_count_scans s where s.count_id = p_count and s.stock_unit_id = e.stock_unit_id)
    loop
      if v_e.status <> 'disponible' or v_e.qty <= 0
         or exists (select 1 from public.inventory_adjustments a where a.stock_unit_id = v_e.stock_unit_id and a.status = 'pendiente') then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      perform public.erp_request_adjustment(v_e.stock_unit_id, jsonb_build_object(
        'reason_code', 'no_encontrada', 'qty_delta', -v_e.qty, 'notes', 'Conteo físico ' || v_c.folio));
      v_proposed := v_proposed + 1;
    end loop;
  end if;

  update public.inventory_counts set status = 'cerrado', closed_at = now(), closed_by = auth.uid(),
         close_notes = left(nullif(trim(p_notes), ''), 1000), updated_at = now()
   where id = p_count;
  return jsonb_build_object('proposed', v_proposed, 'skipped', v_skipped);
end $$;

create or replace function public.erp_count_cancel(p_count uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ((select private.has_permission('erp.inventory.manage')) or (select private.has_permission('erp.inventory.adjust'))) then
    raise exception 'Cancelar el conteo es de Almacén.' using errcode = '42501';
  end if;
  update public.inventory_counts set status = 'cancelado', closed_at = now(), closed_by = auth.uid(), updated_at = now()
   where id = p_count and status = 'abierto';
  if not found then raise exception 'El conteo ya no está abierto.' using errcode = '23514'; end if;
end $$;

revoke all on function public.erp_count_start(uuid, uuid, text) from public, anon;
revoke all on function public.erp_count_scan(uuid, text, uuid) from public, anon;
revoke all on function public.erp_count_unscan(uuid) from public, anon;
revoke all on function public.erp_count_close(uuid, boolean, text) from public, anon;
revoke all on function public.erp_count_cancel(uuid) from public, anon;
grant execute on function public.erp_count_start(uuid, uuid, text) to authenticated;
grant execute on function public.erp_count_scan(uuid, text, uuid) to authenticated;
grant execute on function public.erp_count_unscan(uuid) to authenticated;
grant execute on function public.erp_count_close(uuid, boolean, text) to authenticated;
grant execute on function public.erp_count_cancel(uuid) to authenticated;

-- Tiempo real: mismo canal y permisos que el inventario (erp:inventory).
create or replace trigger inventory_counts_realtime after insert or update on public.inventory_counts
  for each row execute function private.erp_broadcast_inventory();
create or replace trigger inventory_count_scans_realtime after insert or delete on public.inventory_count_scans
  for each row execute function private.erp_broadcast_inventory();

-- ---------------------------------------------------------------------------
-- 2) Devoluciones físicas
-- ---------------------------------------------------------------------------
create table if not exists public.sales_returns (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  order_id uuid not null references public.sales_orders (id),
  delivery_id uuid not null references public.sales_deliveries (id),
  warehouse_id uuid references public.warehouses (id),
  reason text not null check (reason in ('cliente_no_acepto', 'danada_en_entrega', 'error_de_surtido', 'sobrante', 'otro')),
  notes text check (char_length(notes) <= 1000),
  returned_on date not null default current_date,
  received_by_name text check (char_length(received_by_name) <= 200),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id)
);
create index if not exists sales_returns_order_idx on public.sales_returns (order_id);
create index if not exists sales_returns_delivery_idx on public.sales_returns (delivery_id);
create index if not exists sales_returns_warehouse_idx on public.sales_returns (warehouse_id);
create index if not exists sales_returns_created_by_idx on public.sales_returns (created_by);

create table if not exists public.sales_return_lines (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references public.sales_returns (id),
  delivery_line_id uuid not null references public.sales_delivery_lines (id),
  stock_unit_id uuid references public.stock_units (id),
  qty numeric(14, 4) not null check (qty > 0),
  unit_code text not null references public.units_of_measure (code),
  condition_status text not null check (condition_status in ('buena', 'danada', 'pendiente_inspeccion')),
  movement_id uuid references public.inventory_movements (id)
);
create unique index if not exists sales_return_lines_delivery_line_once on public.sales_return_lines (delivery_line_id);
create index if not exists sales_return_lines_return_idx on public.sales_return_lines (return_id);
create index if not exists sales_return_lines_unit_idx on public.sales_return_lines (stock_unit_id);
create index if not exists sales_return_lines_unit_code_idx on public.sales_return_lines (unit_code);
create index if not exists sales_return_lines_movement_idx on public.sales_return_lines (movement_id);

alter table public.sales_returns enable row level security;
alter table public.sales_return_lines enable row level security;
drop policy if exists sales_returns_select on public.sales_returns;
create policy sales_returns_select on public.sales_returns for select to authenticated using (private.can_read_delivery_order(order_id));
drop policy if exists sales_return_lines_select on public.sales_return_lines;
create policy sales_return_lines_select on public.sales_return_lines for select to authenticated using (
  exists (select 1 from public.sales_returns r where r.id = return_id)
);
grant select on public.sales_returns, public.sales_return_lines to authenticated;
create or replace trigger sales_returns_audit after insert or update or delete on public.sales_returns for each row execute function private.audit_row();
create or replace trigger sales_return_lines_audit after insert or update or delete on public.sales_return_lines for each row execute function private.audit_row();

-- Registrar la devolución. p: reason, notes?, returned_on?, received_by_name?, lines [{delivery_line_id, condition_status}]
create or replace function public.erp_return_create(p_delivery uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_d public.sales_deliveries;
  v_o public.sales_orders;
  v_id uuid;
  v_item jsonb;
  v_dl public.sales_delivery_lines;
  v_unit public.stock_units;
  v_cond text;
  v_mov uuid;
  v_date date := coalesce(nullif(p ->> 'returned_on', '')::date, current_date);
  v_n int := 0;
begin
  if not (select private.has_permission('erp.deliveries.manage')) then
    raise exception 'La devolución la registra Almacén.' using errcode = '42501';
  end if;
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La remisión no existe.' using errcode = '23503'; end if;
  if v_d.status <> 'entregada' then raise exception 'Solo se devuelve material de una remisión entregada.' using errcode = '23514'; end if;
  select * into v_o from public.sales_orders where id = v_d.order_id;
  if v_date > current_date then raise exception 'La fecha no puede ser futura.' using errcode = '23514'; end if;
  if coalesce(p ->> 'reason', '') not in ('cliente_no_acepto', 'danada_en_entrega', 'error_de_surtido', 'sobrante', 'otro') then
    raise exception 'Elige el motivo de la devolución.' using errcode = '23514';
  end if;
  if p ->> 'reason' = 'otro' and nullif(trim(p ->> 'notes'), '') is null then
    raise exception 'Con motivo «Otro», escribe una nota.' using errcode = '23514';
  end if;
  if jsonb_typeof(p -> 'lines') <> 'array' or jsonb_array_length(p -> 'lines') = 0 then
    raise exception 'Elige qué se devuelve.' using errcode = '23514';
  end if;

  insert into public.sales_returns (folio, order_id, delivery_id, warehouse_id, reason, notes, returned_on, received_by_name)
  values (private.next_folio('devolucion'), v_o.id, v_d.id, v_d.warehouse_id, p ->> 'reason', left(nullif(trim(p ->> 'notes'), ''), 1000),
          v_date, left(nullif(trim(p ->> 'received_by_name'), ''), 200))
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(p -> 'lines') loop
    select * into v_dl from public.sales_delivery_lines where id = (v_item ->> 'delivery_line_id')::uuid and delivery_id = p_delivery;
    if not found then raise exception 'Un renglón no es de esta remisión.' using errcode = '23514'; end if;
    if exists (select 1 from public.sales_return_lines where delivery_line_id = v_dl.id) then
      raise exception 'Un renglón ya se había devuelto.' using errcode = '23505';
    end if;
    v_cond := coalesce(nullif(v_item ->> 'condition_status', ''), 'pendiente_inspeccion');
    if v_cond not in ('buena', 'danada', 'pendiente_inspeccion') then raise exception 'Condición no válida.' using errcode = '23514'; end if;
    v_mov := null;
    if v_dl.stock_unit_id is not null then
      select * into v_unit from public.stock_units where id = v_dl.stock_unit_id for update;
      if v_unit.status <> 'entregada' then raise exception 'La placa % no está como entregada.', v_unit.serial using errcode = '23514'; end if;
      insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
      values ('devolucion', v_unit.id, v_unit.product_id, coalesce(v_d.warehouse_id, v_unit.warehouse_id), null, v_dl.qty, v_dl.unit_code,
              left((select folio from public.sales_returns where id = v_id) || ' · remisión ' || v_d.folio, 120), left(nullif(trim(p ->> 'notes'), ''), 1000))
      returning id into v_mov;
      update public.stock_units set status = 'disponible', condition_status = v_cond, location_id = null,
             warehouse_id = coalesce(v_d.warehouse_id, warehouse_id)
       where id = v_unit.id;
    end if;
    insert into public.sales_return_lines (return_id, delivery_line_id, stock_unit_id, qty, unit_code, condition_status, movement_id)
    values (v_id, v_dl.id, v_dl.stock_unit_id, v_dl.qty, v_dl.unit_code, v_cond, v_mov);
    v_n := v_n + 1;
  end loop;

  update public.sales_deliveries set updated_at = now() where id = v_d.id;
  update public.sales_orders set updated_at = now() where id = v_o.id;
  return v_id;
end $$;
revoke all on function public.erp_return_create(uuid, jsonb) from public, anon;
grant execute on function public.erp_return_create(uuid, jsonb) to authenticated;

create or replace trigger sales_returns_realtime after insert on public.sales_returns
  for each row execute function private.erp_broadcast_deliveries();

-- ---------------------------------------------------------------------------
-- 3) Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_module_items set done = true, updated_at = now()
 where (module_code = 'ajustes' and label = 'Conteo con código de barras')
    or (module_code = 'placas' and label in ('Estados', 'Antigüedad'))
    or (module_code = 'apartados' and label = 'Apartar desde cotización o pedido (Fase 2)')
    or (module_code = 'cotizaciones' and label = 'PDF MAYA')
    or (module_code = 'salidas' and label in ('Salida', 'Entregas parciales'))
    or (module_code = 'devoluciones' and label = 'Regreso a inventario con motivo')
    or (module_code = 'existencias' and label in ('Tiempo real', 'Consulta con foto desde el CRM'))
    or (module_code = 'productos' and label = 'Plantilla de importación conectada');
update public.erp_module_items set label = 'Firma de chofer y de quien recibe (impresa, con fecha)', done = true, updated_at = now()
 where module_code = 'salidas' and label = 'Firma y fotos';
update public.erp_module_items set label = 'Apartar desde cotización o pedido', updated_at = now()
 where module_code = 'apartados' and label = 'Apartar desde cotización o pedido (Fase 2)';
update public.erp_modules set status = 'pruebas', updated_at = now()
 where code in ('productos', 'placas', 'bitacora', 'existencias', 'cotizaciones', 'devoluciones') and status in ('pendiente', 'construccion');
