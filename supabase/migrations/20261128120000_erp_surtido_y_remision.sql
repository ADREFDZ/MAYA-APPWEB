-- ERP · Hoja de surtido y remisión: salida física separada de la factura (ADR-045, 28 nov 2026).
-- Se corre a mano en el SQL Editor, después de 20261127120000. Solo agrega; no borra datos.
--
-- Por qué: en SPS MAYA nunca ha usado remisiones (Delivery Slips: 0). La placa solo sale del inventario al facturar,
-- y así quedaron 86 placas entregadas sin CFDI que el sistema seguía mostrando en existencia (documento de Marco,
-- limitante 2). Aquí la salida física es su propio documento, antes e independiente de la factura.
--
-- Decisiones de Adrian (28 nov):
--   · Dos pasos como SPS: Ventas pide surtir (hoja de surtido) → Almacén prepara («surtida») → Almacén confirma la
--     salida (remisión «entregada»: fecha, quién recibe, vehículo, chofer). La salida la confirma Almacén
--     (`erp.deliveries.manage`).
--   · Con saldo por cobrar el material puede salir, pero solo con autorización de Gerencia o Cobranza; queda
--     registrada (quién, cuándo, nota) y se muestra el aviso.
-- Una placa entregada queda en estado «entregada» (salió, falta facturar) y sin existencia: el movimiento «salida» la
-- descuenta. «vendida» queda para cuando exista la factura.

-- ---------------------------------------------------------------------------
-- 1) Estados nuevos
-- ---------------------------------------------------------------------------
alter table public.stock_units drop constraint if exists stock_units_status_check;
alter table public.stock_units add constraint stock_units_status_check
  check (status in ('disponible', 'apartada', 'asignada', 'entregada', 'vendida'));
comment on column public.stock_units.status is 'Disponibilidad: disponible, apartada, asignada (a un pedido), entregada (salió con remisión, falta facturar), vendida (facturada). Solo la cambian funciones.';

alter table public.sales_order_allocations drop constraint if exists sales_order_allocations_status_check;
alter table public.sales_order_allocations add constraint sales_order_allocations_status_check
  check (status in ('activa', 'liberada', 'entregada'));

update public.document_series set name = 'Hoja de surtido / remisión', updated_at = now() where doc_type = 'salida';

-- ---------------------------------------------------------------------------
-- 2) Hoja de surtido / remisión
-- ---------------------------------------------------------------------------
create table if not exists public.sales_deliveries (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  order_id uuid not null references public.sales_orders (id),
  warehouse_id uuid references public.warehouses (id),
  status text not null default 'por_surtir' check (status in ('por_surtir', 'surtida', 'entregada', 'cancelada')),
  fulfillment_type text not null check (fulfillment_type in ('entrega', 'recoge', 'dropship')),
  requested_date date,
  ship_to text check (char_length(ship_to) <= 500),
  notes text check (char_length(notes) <= 1000),
  -- Autorización para salir con saldo por cobrar (Gerencia o Cobranza).
  balance_at_release numeric(18, 2),
  authorized_by uuid references public.profiles (id),
  authorized_at timestamptz,
  authorization_note text check (char_length(authorization_note) <= 500),
  prepared_at timestamptz,
  prepared_by uuid references public.profiles (id),
  delivered_on date,
  delivered_at timestamptz,
  delivered_by uuid references public.profiles (id),
  received_by_name text check (char_length(received_by_name) <= 200),
  vehicle text check (char_length(vehicle) <= 120),
  driver text check (char_length(driver) <= 120),
  delivery_notes text check (char_length(delivery_notes) <= 1000),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  cancel_reason text check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id),
  updated_at timestamptz not null default now()
);
create index if not exists sales_deliveries_order_idx on public.sales_deliveries (order_id);
create index if not exists sales_deliveries_status_idx on public.sales_deliveries (status, updated_at desc);
create index if not exists sales_deliveries_warehouse_idx on public.sales_deliveries (warehouse_id);
create index if not exists sales_deliveries_authorized_by_idx on public.sales_deliveries (authorized_by);
create index if not exists sales_deliveries_prepared_by_idx on public.sales_deliveries (prepared_by);
create index if not exists sales_deliveries_delivered_by_idx on public.sales_deliveries (delivered_by);
create index if not exists sales_deliveries_cancelled_by_idx on public.sales_deliveries (cancelled_by);
create index if not exists sales_deliveries_created_by_idx on public.sales_deliveries (created_by);

-- Renglones: una placa (piedra) o una cantidad de una línea sin placas (accesorio, servicio, otro).
create table if not exists public.sales_delivery_lines (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.sales_deliveries (id),
  order_line_id uuid not null references public.sales_order_lines (id),
  stock_unit_id uuid references public.stock_units (id),
  allocation_id uuid references public.sales_order_allocations (id),
  qty numeric(14, 4) not null check (qty > 0),
  unit_code text not null references public.units_of_measure (code)
);
create index if not exists sales_delivery_lines_delivery_idx on public.sales_delivery_lines (delivery_id);
create index if not exists sales_delivery_lines_order_line_idx on public.sales_delivery_lines (order_line_id);
create index if not exists sales_delivery_lines_unit_idx on public.sales_delivery_lines (stock_unit_id);
create index if not exists sales_delivery_lines_allocation_idx on public.sales_delivery_lines (allocation_id);
create index if not exists sales_delivery_lines_unit_code_idx on public.sales_delivery_lines (unit_code);

create or replace trigger sales_deliveries_audit after insert or update or delete on public.sales_deliveries for each row execute function private.audit_row();
create or replace trigger sales_delivery_lines_audit after insert or update or delete on public.sales_delivery_lines for each row execute function private.audit_row();

-- Leen quienes leen el pedido y Almacén (erp.deliveries.manage).
create or replace function private.can_read_delivery_order(p_order uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_read_order(p_order) or (select private.has_permission('erp.deliveries.manage'));
$$;
revoke all on function private.can_read_delivery_order(uuid) from public, anon;
grant execute on function private.can_read_delivery_order(uuid) to authenticated;

alter table public.sales_deliveries enable row level security;
alter table public.sales_delivery_lines enable row level security;
create policy sales_deliveries_select on public.sales_deliveries for select to authenticated using (private.can_read_delivery_order(order_id));
create policy sales_delivery_lines_select on public.sales_delivery_lines for select to authenticated using (
  exists (select 1 from public.sales_deliveries d where d.id = delivery_id)
);
grant select on public.sales_deliveries, public.sales_delivery_lines to authenticated;

-- Almacén también ve el pedido que está surtiendo (para la hoja de surtido y la remisión).
create or replace function private.can_read_order(p_order uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sales_orders o where o.id = p_order and (
      (select private.has_permission('erp.orders.read'))
      or (select private.has_permission('finance.receivables.manage'))
      or (select private.has_permission('erp.deliveries.manage'))
      or ((o.owner_id = (select auth.uid()) or o.secondary_owner_id = (select auth.uid())) and (select private.has_permission('erp.orders.manage')))
      or (o.deal_id is not null and (
            (select private.has_permission('crm.deals.read'))
            or (exists (select 1 from public.deals d where d.id = o.deal_id and d.owner_id = (select auth.uid()))
                and (select private.has_permission('crm.deals.read_own')))))
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- 3) Funciones
-- ---------------------------------------------------------------------------

-- Pedir surtir (hoja de surtido). Ventas (dueño del pedido) o Almacén.
-- p: stock_unit_ids uuid[] (placas asignadas al pedido), lines [{order_line_id, qty}] (líneas sin placas),
--    requested_date?, notes?
create or replace function public.erp_delivery_create(p_order uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_id uuid;
  v_unit uuid;
  v_a public.sales_order_allocations;
  v_qty numeric;
  v_unit_code text;
  v_l record;
  v_line public.sales_order_lines;
  v_pending numeric;
  v_count int := 0;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not (private.can_edit_order(p_order) or (select private.has_permission('erp.deliveries.manage'))) then
    raise exception 'No puedes pedir surtir este pedido.' using errcode = '42501';
  end if;
  if v_o.status not in ('por_confirmar', 'confirmado') then
    raise exception 'El pedido está %: no se puede surtir.', v_o.status using errcode = '23514';
  end if;

  insert into public.sales_deliveries (folio, order_id, warehouse_id, fulfillment_type, requested_date, ship_to, notes)
  values (private.next_folio('salida'), p_order, v_o.warehouse_id, v_o.fulfillment_type,
          coalesce(nullif(p ->> 'requested_date', '')::date, v_o.requested_date),
          case when v_o.fulfillment_type = 'recoge' then null else v_o.ship_to end,
          left(nullif(trim(p ->> 'notes'), ''), 1000))
  returning id into v_id;

  for v_unit in select (jsonb_array_elements_text(coalesce(p -> 'stock_unit_ids', '[]'::jsonb)))::uuid loop
    select * into v_a from public.sales_order_allocations where stock_unit_id = v_unit and order_id = p_order and status = 'activa' for update;
    if not found then raise exception 'Una de las placas no está asignada a este pedido.' using errcode = '23514'; end if;
    if exists (select 1 from public.sales_delivery_lines dl join public.sales_deliveries d on d.id = dl.delivery_id
                where dl.stock_unit_id = v_unit and d.status in ('por_surtir', 'surtida')) then
      raise exception 'Una de las placas ya está en otra hoja de surtido abierta.' using errcode = '23514';
    end if;
    select coalesce(sum(qty), 0) into v_qty from public.inventory_movements where stock_unit_id = v_unit;
    select unit_code into v_unit_code from public.sales_order_lines where id = v_a.order_line_id;
    if v_qty <= 0 then raise exception 'Una de las placas no tiene existencia.' using errcode = '23514'; end if;
    insert into public.sales_delivery_lines (delivery_id, order_line_id, stock_unit_id, allocation_id, qty, unit_code)
    values (v_id, v_a.order_line_id, v_unit, v_a.id, v_qty, v_unit_code);
    v_count := v_count + 1;
  end loop;

  for v_l in select (e ->> 'order_line_id')::uuid as line_id, (e ->> 'qty')::numeric as qty
               from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) e loop
    select * into v_line from public.sales_order_lines where id = v_l.line_id and order_id = p_order;
    if not found then raise exception 'Una de las líneas no es de este pedido.' using errcode = '23514'; end if;
    if v_line.line_kind = 'piedra' then raise exception 'La piedra se surte por placa.' using errcode = '23514'; end if;
    if v_l.qty is null or v_l.qty <= 0 then raise exception 'Indica la cantidad a surtir.' using errcode = '23514'; end if;
    select v_line.qty - coalesce(sum(dl.qty), 0) into v_pending
      from public.sales_delivery_lines dl join public.sales_deliveries d on d.id = dl.delivery_id
     where dl.order_line_id = v_line.id and d.status <> 'cancelada';
    if v_l.qty > v_pending then
      raise exception 'De «%» quedan % por surtir.', v_line.description, round(v_pending, 2) using errcode = '23514';
    end if;
    insert into public.sales_delivery_lines (delivery_id, order_line_id, qty, unit_code)
    values (v_id, v_line.id, v_l.qty, v_line.unit_code);
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then raise exception 'Elige al menos una placa o una línea para surtir.' using errcode = '23514'; end if;
  update public.sales_orders set updated_at = now() where id = p_order;
  return v_id;
end $$;

-- Almacén marca que ya preparó el material.
create or replace function public.erp_delivery_prepare(p_delivery uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.sales_deliveries;
begin
  if not (select private.has_permission('erp.deliveries.manage')) then
    raise exception 'El surtido lo marca Almacén.' using errcode = '42501';
  end if;
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if v_d.status <> 'por_surtir' then raise exception 'La hoja está %.', v_d.status using errcode = '23514'; end if;
  update public.sales_deliveries set status = 'surtida', prepared_at = now(), prepared_by = auth.uid(), updated_at = now() where id = p_delivery;
  update public.sales_orders set updated_at = now() where id = v_d.order_id;
end $$;

-- Autorizar salida con saldo por cobrar: Gerencia (erp.discounts.approve: Gerencia de ventas y Dirección) o
-- Cobranza / Crédito.
create or replace function public.erp_delivery_authorize(p_delivery uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_d public.sales_deliveries;
  v_balance numeric;
begin
  if not ((select private.has_permission('erp.discounts.approve')) or (select private.has_permission('finance.receivables.manage'))
          or (select private.has_permission('finance.credit.manage'))) then
    raise exception 'La salida con saldo la autoriza Gerencia o Cobranza.' using errcode = '42501';
  end if;
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if v_d.status not in ('por_surtir', 'surtida') then raise exception 'La hoja está %.', v_d.status using errcode = '23514'; end if;
  if nullif(trim(p_note), '') is null then raise exception 'Escribe por qué se autoriza la salida con saldo.' using errcode = '23514'; end if;
  select total - paid_total into v_balance from public.sales_orders where id = v_d.order_id;
  update public.sales_deliveries set authorized_by = auth.uid(), authorized_at = now(), balance_at_release = v_balance,
         authorization_note = left(trim(p_note), 500), updated_at = now()
   where id = p_delivery;
  update public.sales_orders set updated_at = now() where id = v_d.order_id;
end $$;

-- Confirmar la salida (remisión). Almacén. Descuenta el inventario de cada placa (movimiento «salida»).
-- p: delivered_on?, received_by_name, vehicle?, driver?, delivery_notes?
create or replace function public.erp_delivery_confirm(p_delivery uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_d public.sales_deliveries;
  v_o public.sales_orders;
  v_l record;
  v_unit public.stock_units;
  v_qty numeric;
  v_date date := coalesce(nullif(p ->> 'delivered_on', '')::date, current_date);
begin
  if not (select private.has_permission('erp.deliveries.manage')) then
    raise exception 'La salida la confirma Almacén.' using errcode = '42501';
  end if;
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if v_d.status not in ('por_surtir', 'surtida') then raise exception 'La hoja está %.', v_d.status using errcode = '23514'; end if;
  select * into v_o from public.sales_orders where id = v_d.order_id for update;
  if v_o.status not in ('por_confirmar', 'confirmado') then raise exception 'El pedido está %.', v_o.status using errcode = '23514'; end if;
  if v_o.total - v_o.paid_total > 0.005 and v_d.authorized_at is null then
    raise exception 'El pedido tiene saldo por cobrar (%): la salida necesita autorización de Gerencia o Cobranza.', round(v_o.total - v_o.paid_total, 2) using errcode = '23514';
  end if;
  if v_date > current_date then raise exception 'La fecha de salida no puede ser futura.' using errcode = '23514'; end if;
  if nullif(trim(p ->> 'received_by_name'), '') is null then
    raise exception 'Escribe quién recibe el material.' using errcode = '23514';
  end if;

  for v_l in select * from public.sales_delivery_lines where delivery_id = p_delivery and stock_unit_id is not null loop
    select * into v_unit from public.stock_units where id = v_l.stock_unit_id for update;
    if v_unit.status <> 'asignada' then raise exception 'La placa % ya no está asignada al pedido.', v_unit.serial using errcode = '23514'; end if;
    select coalesce(sum(qty), 0) into v_qty from public.inventory_movements where stock_unit_id = v_unit.id;
    if v_qty > 0 then
      insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
      values ('salida', v_unit.id, v_unit.product_id, v_unit.warehouse_id, v_unit.location_id, -v_qty, v_l.unit_code,
              left(v_d.folio || ' · pedido ' || v_o.folio, 120), left(nullif(trim(p ->> 'received_by_name'), ''), 1000));
    end if;
    update public.sales_delivery_lines set qty = greatest(v_qty, 0.0001) where id = v_l.id;
    update public.stock_units set status = 'entregada' where id = v_unit.id;
    update public.sales_order_allocations set status = 'entregada' where id = v_l.allocation_id;
  end loop;

  update public.sales_deliveries set status = 'entregada', delivered_on = v_date, delivered_at = now(), delivered_by = auth.uid(),
         received_by_name = left(trim(p ->> 'received_by_name'), 200), vehicle = left(nullif(trim(p ->> 'vehicle'), ''), 120),
         driver = left(nullif(trim(p ->> 'driver'), ''), 120), delivery_notes = left(nullif(trim(p ->> 'delivery_notes'), ''), 1000),
         prepared_at = coalesce(prepared_at, now()), prepared_by = coalesce(prepared_by, auth.uid()), updated_at = now()
   where id = p_delivery;
  update public.sales_orders set updated_at = now() where id = v_o.id;
end $$;

-- Cancelar una hoja de surtido (solo antes de que salga). Las placas siguen asignadas al pedido.
create or replace function public.erp_delivery_cancel(p_delivery uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.sales_deliveries;
begin
  select * into v_d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La hoja de surtido no existe.' using errcode = '23503'; end if;
  if not (private.can_edit_order(v_d.order_id) or (select private.has_permission('erp.deliveries.manage'))) then
    raise exception 'No puedes cancelar esta hoja de surtido.' using errcode = '42501';
  end if;
  if v_d.status not in ('por_surtir', 'surtida') then
    raise exception 'Ya salió el material: para regresarlo se hará una devolución.' using errcode = '23514';
  end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se cancela.' using errcode = '23514'; end if;
  update public.sales_deliveries set status = 'cancelada', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = left(trim(p_reason), 500), updated_at = now()
   where id = p_delivery;
  update public.sales_orders set updated_at = now() where id = v_d.order_id;
end $$;

-- Cerrar el pedido (Close this Sale Order de SPS). No debe tener hojas de surtido abiertas; las placas que sigan
-- asignadas sin salir se liberan.
create or replace function public.erp_order_close(p_order uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_o public.sales_orders;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not private.can_edit_order(p_order) then raise exception 'No puedes cerrar este pedido.' using errcode = '42501'; end if;
  if v_o.status not in ('por_confirmar', 'confirmado') then raise exception 'El pedido ya está %.', v_o.status using errcode = '23514'; end if;
  if exists (select 1 from public.sales_deliveries where order_id = p_order and status in ('por_surtir', 'surtida')) then
    raise exception 'Hay hojas de surtido abiertas: confírmalas o cancélalas antes de cerrar.' using errcode = '23514';
  end if;
  update public.stock_units su set status = 'disponible'
    from public.sales_order_allocations a
   where a.order_id = p_order and a.status = 'activa' and su.id = a.stock_unit_id and su.status = 'asignada';
  update public.sales_order_allocations set status = 'liberada', released_at = now(), released_by = auth.uid(),
         release_reason = left('Pedido cerrado' || coalesce(': ' || nullif(trim(p_reason), ''), ''), 500)
   where order_id = p_order and status = 'activa';
  update public.sales_orders set status = 'cerrado', updated_at = now(), updated_by = auth.uid() where id = p_order;
  if nullif(trim(p_reason), '') is not null then
    insert into public.sales_order_notes (order_id, body) values (p_order, left('Pedido cerrado: ' || trim(p_reason), 1000));
  end if;
end $$;

-- Cancelar pedido: además de anticipos vigentes, no debe tener material entregado ni hojas abiertas.
create or replace function public.erp_order_cancel(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_o public.sales_orders;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not private.can_edit_order(p_order) then raise exception 'No puedes cancelar este pedido.' using errcode = '42501'; end if;
  if v_o.status in ('cerrado', 'cancelado') then raise exception 'El pedido ya está %.', v_o.status using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se cancela.' using errcode = '23514'; end if;
  if exists (select 1 from public.sales_order_payments where order_id = p_order and status = 'registrado') then
    raise exception 'El pedido tiene anticipos vigentes: Cobranza debe anularlos o aplicarlos antes de cancelar.' using errcode = '23514';
  end if;
  if exists (select 1 from public.sales_deliveries where order_id = p_order and status = 'entregada') then
    raise exception 'Ya salió material de este pedido: ciérralo en lugar de cancelarlo.' using errcode = '23514';
  end if;
  update public.sales_deliveries set status = 'cancelada', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = 'Pedido cancelado', updated_at = now()
   where order_id = p_order and status in ('por_surtir', 'surtida');
  update public.stock_units su set status = 'disponible'
    from public.sales_order_allocations a
   where a.order_id = p_order and a.status = 'activa' and su.id = a.stock_unit_id and su.status = 'asignada';
  update public.sales_order_allocations set status = 'liberada', released_at = now(), released_by = auth.uid(),
         release_reason = left('Pedido cancelado: ' || trim(p_reason), 500)
   where order_id = p_order and status = 'activa';
  update public.sales_orders set status = 'cancelado', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = left(trim(p_reason), 500), updated_at = now(), updated_by = auth.uid()
   where id = p_order;
end $$;

-- Una placa que está en una hoja de surtido abierta no se libera del pedido.
create or replace function public.erp_order_deallocate(p_allocations uuid[], p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_a public.sales_order_allocations;
  v_orders uuid[] := '{}';
begin
  if coalesce(array_length(p_allocations, 1), 0) = 0 then raise exception 'Elige al menos una placa.' using errcode = '23514'; end if;
  for v_a in select * from public.sales_order_allocations where id = any(p_allocations) for update loop
    if not private.can_edit_order(v_a.order_id) then raise exception 'No puedes editar este pedido.' using errcode = '42501'; end if;
    if v_a.status <> 'activa' then raise exception 'Una de las placas ya estaba liberada o entregada.' using errcode = '23514'; end if;
    if exists (select 1 from public.sales_delivery_lines dl join public.sales_deliveries d on d.id = dl.delivery_id
                where dl.allocation_id = v_a.id and d.status in ('por_surtir', 'surtida')) then
      raise exception 'Una de las placas está en una hoja de surtido abierta: cancélala primero.' using errcode = '23514';
    end if;
    update public.sales_order_allocations set status = 'liberada', released_at = now(), released_by = auth.uid(),
           release_reason = left(nullif(trim(p_reason), ''), 500)
     where id = v_a.id;
    update public.stock_units set status = 'disponible' where id = v_a.stock_unit_id and status = 'asignada';
    v_orders := v_orders || v_a.order_id;
  end loop;
  update public.sales_orders set updated_at = now(), updated_by = auth.uid() where id = any(v_orders);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.erp_delivery_create(uuid, jsonb)', 'public.erp_delivery_prepare(uuid)', 'public.erp_delivery_authorize(uuid, text)',
    'public.erp_delivery_confirm(uuid, jsonb)', 'public.erp_delivery_cancel(uuid, text)', 'public.erp_order_close(uuid, text)',
    'public.erp_order_cancel(uuid, text)', 'public.erp_order_deallocate(uuid[], text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4) Tiempo real: canal de Almacén «erp:deliveries:all» (erp.deliveries.manage y quien ve todos los pedidos).
--    Cada cambio también toca el pedido (updated_at), que ya avisa en «erp:orders:*».
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_deliveries()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('erp:deliveries:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_deliveries() from public, anon, authenticated;
drop trigger if exists sales_deliveries_realtime on public.sales_deliveries;
create trigger sales_deliveries_realtime after insert or update on public.sales_deliveries for each row execute function private.erp_broadcast_deliveries();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_deliveries_read') then
    create policy maya_realtime_erp_deliveries_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (select realtime.topic()) = 'erp:deliveries:all'
      and ((select private.has_permission('erp.deliveries.manage')) or (select private.has_permission('erp.orders.read')))
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5) Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_modules set status = 'pruebas', updated_at = now() where code = 'salidas' and status in ('pendiente', 'construccion');
