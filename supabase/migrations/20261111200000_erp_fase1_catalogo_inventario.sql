-- ERP · Fase 1 (parte 1) — Catálogo de productos, inventario por placa y bitácora de movimientos.
-- Solo crea y agrega; no borra nada. Sin datos reales (ADR-027): se prueba con datos de ejemplo.
--
-- Reglas:
-- * El saldo de cada placa/lote se CALCULA desde la bitácora (inventory_movements); nunca se edita.
-- * La bitácora es solo de inserción: no se modifica ni se borra (las correcciones serán ajustes con motivo).
-- * Altas y reubicaciones pasan por funciones que validan permisos y registran el movimiento en la misma transacción.
-- * Los costos viven en una tabla aparte que solo ve quien tiene finance.costs.read.
-- * Apartados y ajustes llegan después (preguntas 5 y 11 del documento de planeación).

-- ---------------------------------------------------------------------------
-- 1) Catálogo de productos
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique check (char_length(sku) between 1 and 60),
  name text not null check (char_length(name) between 1 and 200),
  product_type text not null check (product_type in ('placa', 'tile', 'accesorio', 'tarja')),
  stock_kind text not null default 'existencia' check (stock_kind in ('existencia', 'sobre_pedido', 'insumo')),
  category text check (char_length(category) <= 80),
  material text check (char_length(material) <= 120),
  color text check (char_length(color) <= 80),
  finish text check (char_length(finish) <= 60),
  origin text check (char_length(origin) <= 80),
  thickness_mm numeric(6, 2) check (thickness_mm > 0),
  unit_code text not null references public.units_of_measure (code),
  default_length_cm numeric(8, 2) check (default_length_cm > 0),
  default_width_cm numeric(8, 2) check (default_width_cm > 0),
  weight_kg numeric(10, 3) check (weight_kg >= 0),
  preferred_supplier_id uuid references public.accounts (id),
  notes text check (char_length(notes) <= 2000),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists products_type_idx on public.products (product_type, is_active);
create index if not exists products_name_idx on public.products (name);
create index if not exists products_supplier_idx on public.products (preferred_supplier_id);
create index if not exists products_unit_idx on public.products (unit_code);

-- Precios de lista por moneda. La lista «lista» es la única por ahora; las demás se definen con Ventas (pregunta 7).
create table if not exists public.product_prices (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  price_list text not null default 'lista' check (price_list ~ '^[a-z0-9_]{2,30}$'),
  currency_code char(3) not null references public.currencies (code),
  unit_code text not null references public.units_of_measure (code),
  price numeric(18, 2) not null check (price >= 0),
  valid_from date not null default current_date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (product_id, price_list, currency_code)
);
create index if not exists product_prices_currency_idx on public.product_prices (currency_code);
create index if not exists product_prices_unit_idx on public.product_prices (unit_code);

-- ---------------------------------------------------------------------------
-- 2) Inventario por placa (o lote, para piezas y accesorios)
-- ---------------------------------------------------------------------------
create table if not exists public.stock_units (
  id uuid primary key default gen_random_uuid(),
  serial text not null unique check (char_length(serial) between 1 and 60),
  barcode text unique check (char_length(barcode) between 1 and 80),
  product_id uuid not null references public.products (id),
  warehouse_id uuid not null references public.warehouses (id),
  location_id uuid references public.warehouse_locations (id),
  block text check (char_length(block) <= 60),
  bundle text check (char_length(bundle) <= 60),
  length_cm numeric(8, 2) check (length_cm > 0),
  width_cm numeric(8, 2) check (width_cm > 0),
  -- m² de la medida registrada, sin redondeo comercial (la regla de redondeo se define con Ventas: pregunta 7).
  area_m2 numeric(14, 4) generated always as (round(length_cm * width_cm / 10000.0, 4)) stored,
  status text not null default 'disponible' check (status in ('disponible', 'apartada', 'asignada', 'vendida', 'baja')),
  supplier_id uuid references public.accounts (id),
  received_on date,
  notes text check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists stock_units_product_idx on public.stock_units (product_id);
create index if not exists stock_units_warehouse_idx on public.stock_units (warehouse_id, status);
create index if not exists stock_units_location_idx on public.stock_units (location_id);
create index if not exists stock_units_block_idx on public.stock_units (block);
create index if not exists stock_units_bundle_idx on public.stock_units (bundle);
create index if not exists stock_units_supplier_idx on public.stock_units (supplier_id);

-- Costos por placa: tabla aparte para que solo los vea quien tiene finance.costs.read.
create table if not exists public.stock_unit_costs (
  stock_unit_id uuid primary key references public.stock_units (id),
  currency_code char(3) not null references public.currencies (code),
  fob_cost numeric(18, 4) check (fob_cost >= 0),
  landed_cost numeric(18, 4) check (landed_cost >= 0),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists stock_unit_costs_currency_idx on public.stock_unit_costs (currency_code);

-- ---------------------------------------------------------------------------
-- 3) Bitácora de movimientos (solo inserción)
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  kind text not null check (kind in ('alta', 'recepcion', 'salida', 'devolucion', 'ajuste', 'reubicacion', 'traspaso')),
  stock_unit_id uuid not null references public.stock_units (id),
  product_id uuid not null references public.products (id),
  warehouse_id uuid not null references public.warehouses (id),
  location_id uuid references public.warehouse_locations (id),
  from_location_id uuid references public.warehouse_locations (id),
  -- Con signo: + entra, − sale, 0 solo cambia de lugar. En la unidad del producto.
  qty numeric(14, 4) not null,
  unit_code text not null references public.units_of_measure (code),
  reason_code text references public.inventory_adjust_reasons (code),
  reference text check (char_length(reference) <= 120),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists inventory_movements_unit_idx on public.inventory_movements (stock_unit_id, occurred_at desc);
create index if not exists inventory_movements_time_idx on public.inventory_movements (occurred_at desc);
create index if not exists inventory_movements_product_idx on public.inventory_movements (product_id);
create index if not exists inventory_movements_warehouse_idx on public.inventory_movements (warehouse_id);
create index if not exists inventory_movements_location_idx on public.inventory_movements (location_id);
create index if not exists inventory_movements_from_location_idx on public.inventory_movements (from_location_id);
create index if not exists inventory_movements_unit_code_idx on public.inventory_movements (unit_code);
create index if not exists inventory_movements_reason_idx on public.inventory_movements (reason_code);
create index if not exists inventory_movements_created_by_idx on public.inventory_movements (created_by);

create or replace function private.inventory_movements_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'La bitácora de inventario no se modifica ni se borra; registra un ajuste.';
end;
$$;
revoke all on function private.inventory_movements_immutable() from public, anon, authenticated;
create or replace trigger inventory_movements_immutable before update or delete on public.inventory_movements
  for each row execute function private.inventory_movements_immutable();

-- Saldo y datos para pantallas: placa + producto + ubicación + saldo calculado de la bitácora.
create or replace view public.v_stock_units with (security_invoker = true) as
select
  su.id, su.serial, su.barcode, su.product_id, su.warehouse_id, su.location_id, su.block, su.bundle,
  su.length_cm, su.width_cm, su.area_m2, su.status, su.supplier_id, su.received_on, su.notes,
  su.created_at, su.updated_at,
  p.sku, p.name as product_name, p.product_type, p.material, p.finish, p.thickness_mm, p.unit_code,
  w.code as warehouse_code, w.name as warehouse_name,
  l.code as location_code,
  coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0)::numeric(14, 4) as qty_on_hand
from public.stock_units su
join public.products p on p.id = su.product_id
join public.warehouses w on w.id = su.warehouse_id
left join public.warehouse_locations l on l.id = su.location_id;

-- ---------------------------------------------------------------------------
-- 4) Auditoría y campos de actor/fecha
-- ---------------------------------------------------------------------------
create or replace trigger products_audit_fields before insert or update on public.products for each row execute function private.set_audit_fields();
create or replace trigger product_prices_audit_fields before insert or update on public.product_prices for each row execute function private.set_audit_fields();
create or replace trigger stock_units_audit_fields before insert or update on public.stock_units for each row execute function private.set_audit_fields();
create or replace trigger stock_unit_costs_audit_fields before insert or update on public.stock_unit_costs for each row execute function private.set_audit_fields();
create or replace trigger products_audit after insert or update or delete on public.products for each row execute function private.audit_row();
create or replace trigger product_prices_audit after insert or update or delete on public.product_prices for each row execute function private.audit_row();
create or replace trigger stock_units_audit after insert or update or delete on public.stock_units for each row execute function private.audit_row();
create or replace trigger stock_unit_costs_audit after insert or update or delete on public.stock_unit_costs for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- 5) Seguridad (RLS)
-- ---------------------------------------------------------------------------
alter table public.products enable row level security;
alter table public.product_prices enable row level security;
alter table public.stock_units enable row level security;
alter table public.stock_unit_costs enable row level security;
alter table public.inventory_movements enable row level security;

-- Catálogo: lo ve quien ve catálogo o inventario; lo edita erp.catalog.manage. No se borra: se desactiva.
create policy products_select on public.products for select to authenticated using (
  (select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage'))
  or (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage')));
create policy products_insert on public.products for insert to authenticated with check ((select private.has_permission('erp.catalog.manage')));
create policy products_update on public.products for update to authenticated
  using ((select private.has_permission('erp.catalog.manage'))) with check ((select private.has_permission('erp.catalog.manage')));

create policy product_prices_select on public.product_prices for select to authenticated using (
  (select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage')));
create policy product_prices_insert on public.product_prices for insert to authenticated with check ((select private.has_permission('erp.catalog.manage')));
create policy product_prices_update on public.product_prices for update to authenticated
  using ((select private.has_permission('erp.catalog.manage'))) with check ((select private.has_permission('erp.catalog.manage')));

-- Placas y bitácora: se leen con erp.inventory.read/manage; se escriben SOLO por las funciones de abajo.
create policy stock_units_select on public.stock_units for select to authenticated using (
  (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage')));
create policy inventory_movements_select on public.inventory_movements for select to authenticated using (
  (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage')));
create policy stock_unit_costs_select on public.stock_unit_costs for select to authenticated using (
  (select private.has_permission('finance.costs.read')));

grant select, insert, update on public.products, public.product_prices to authenticated;
grant select on public.stock_units, public.stock_unit_costs, public.inventory_movements, public.v_stock_units to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Funciones: alta de placa/lote, reubicación y datos generales
-- ---------------------------------------------------------------------------

-- Alta manual (pruebas y carga controlada). En la Fase 3 las placas nacerán en la recepción del embarque.
-- p: serial, barcode?, product_id, warehouse_id, location_id?, block?, bundle?, length_cm?, width_cm?, qty? (piezas),
--    supplier_id?, received_on?, notes?, cost_currency?, fob_cost?, landed_cost?
create or replace function public.erp_register_stock_unit(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products;
  v_wh public.warehouses;
  v_loc uuid := nullif(p ->> 'location_id', '')::uuid;
  v_len numeric := nullif(p ->> 'length_cm', '')::numeric;
  v_wid numeric := nullif(p ->> 'width_cm', '')::numeric;
  v_qty numeric;
  v_id uuid;
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para dar de alta inventario.' using errcode = '42501';
  end if;

  select * into v_product from public.products where id = (p ->> 'product_id')::uuid;
  if not found or not v_product.is_active then
    raise exception 'El producto no existe o está inactivo.' using errcode = '23503';
  end if;
  select * into v_wh from public.warehouses where id = (p ->> 'warehouse_id')::uuid;
  if not found or not v_wh.is_active or not v_wh.holds_stock then
    raise exception 'El almacén no está activo o no guarda inventario.' using errcode = '23514';
  end if;
  if v_loc is not null and not exists (
    select 1 from public.warehouse_locations where id = v_loc and warehouse_id = v_wh.id and is_active
  ) then
    raise exception 'La ubicación no pertenece a ese almacén.' using errcode = '23514';
  end if;

  -- Cantidad inicial en la unidad del producto: m² salen de las medidas; piezas se capturan.
  if v_product.unit_code = 'M2' then
    if v_len is null or v_wid is null then
      raise exception 'Captura largo y ancho: los m² salen de las medidas.' using errcode = '23514';
    end if;
    v_qty := round(v_len * v_wid / 10000.0, 4);
  else
    v_qty := nullif(p ->> 'qty', '')::numeric;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Captura la cantidad en %.', v_product.unit_code using errcode = '23514';
    end if;
  end if;

  insert into public.stock_units (serial, barcode, product_id, warehouse_id, location_id, block, bundle, length_cm, width_cm,
                                  supplier_id, received_on, notes)
  values (trim(p ->> 'serial'), nullif(trim(p ->> 'barcode'), ''), v_product.id, v_wh.id, v_loc,
          nullif(trim(p ->> 'block'), ''), nullif(trim(p ->> 'bundle'), ''), v_len, v_wid,
          nullif(p ->> 'supplier_id', '')::uuid, nullif(p ->> 'received_on', '')::date, nullif(trim(p ->> 'notes'), ''))
  returning id into v_id;

  insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
  values ('alta', v_id, v_product.id, v_wh.id, v_loc, v_qty, v_product.unit_code, 'Alta manual', nullif(trim(p ->> 'notes'), ''));

  -- Costos: solo si vienen y quien captura puede verlos.
  if coalesce(nullif(p ->> 'fob_cost', ''), nullif(p ->> 'landed_cost', '')) is not null then
    if not (select private.has_permission('finance.costs.read')) then
      raise exception 'No tienes permiso para capturar costos.' using errcode = '42501';
    end if;
    insert into public.stock_unit_costs (stock_unit_id, currency_code, fob_cost, landed_cost)
    values (v_id, coalesce(nullif(p ->> 'cost_currency', ''), 'USD'),
            nullif(p ->> 'fob_cost', '')::numeric, nullif(p ->> 'landed_cost', '')::numeric);
  end if;
  return v_id;
end;
$$;

-- Cambiar de ubicación dentro del mismo almacén (queda en la bitácora con cantidad 0).
create or replace function public.erp_relocate_stock_unit(p_id uuid, p_location_id uuid, p_notes text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_units;
  v_unit_code text;
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para mover inventario.' using errcode = '42501';
  end if;
  select * into v_unit from public.stock_units where id = p_id for update;
  if not found then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;
  if p_location_id is not distinct from v_unit.location_id then
    return;
  end if;
  if p_location_id is not null and not exists (
    select 1 from public.warehouse_locations where id = p_location_id and warehouse_id = v_unit.warehouse_id and is_active
  ) then
    raise exception 'La ubicación no pertenece al almacén de la placa.' using errcode = '23514';
  end if;
  select unit_code into v_unit_code from public.products where id = v_unit.product_id;

  update public.stock_units set location_id = p_location_id where id = p_id;
  insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, from_location_id, qty, unit_code, notes)
  values ('reubicacion', p_id, v_unit.product_id, v_unit.warehouse_id, p_location_id, v_unit.location_id, 0, v_unit_code,
          nullif(trim(p_notes), ''));
end;
$$;

-- Datos generales que no cambian el saldo (bloque, bundle, código, proveedor, fecha, notas).
create or replace function public.erp_update_stock_unit_info(p_id uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para editar inventario.' using errcode = '42501';
  end if;
  update public.stock_units set
    barcode = case when p ? 'barcode' then nullif(trim(p ->> 'barcode'), '') else barcode end,
    block = case when p ? 'block' then nullif(trim(p ->> 'block'), '') else block end,
    bundle = case when p ? 'bundle' then nullif(trim(p ->> 'bundle'), '') else bundle end,
    supplier_id = case when p ? 'supplier_id' then nullif(p ->> 'supplier_id', '')::uuid else supplier_id end,
    received_on = case when p ? 'received_on' then nullif(p ->> 'received_on', '')::date else received_on end,
    notes = case when p ? 'notes' then nullif(trim(p ->> 'notes'), '') else notes end
  where id = p_id;
  if not found then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;
end;
$$;

revoke all on function public.erp_register_stock_unit(jsonb) from public, anon;
revoke all on function public.erp_relocate_stock_unit(uuid, uuid, text) from public, anon;
revoke all on function public.erp_update_stock_unit_info(uuid, jsonb) from public, anon;
grant execute on function public.erp_register_stock_unit(jsonb) to authenticated;
grant execute on function public.erp_relocate_stock_unit(uuid, uuid, text) to authenticated;
grant execute on function public.erp_update_stock_unit_info(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 7) Tiempo real (regla del proyecto): canales privados con los mismos permisos que las tablas
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_inventory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  topic text := case
    when tg_table_name in ('products', 'product_prices') then 'erp:catalog'
    when tg_table_name = 'stock_unit_costs' then 'erp:costs'
    else 'erp:inventory' end;
begin
  begin
    perform realtime.broadcast_changes(topic, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then
    null;
  end;
  return null;
end;
$$;
revoke all on function private.erp_broadcast_inventory() from public, anon, authenticated;

create or replace trigger products_realtime after insert or update or delete on public.products for each row execute function private.erp_broadcast_inventory();
create or replace trigger product_prices_realtime after insert or update or delete on public.product_prices for each row execute function private.erp_broadcast_inventory();
create or replace trigger stock_units_realtime after insert or update or delete on public.stock_units for each row execute function private.erp_broadcast_inventory();
create or replace trigger stock_unit_costs_realtime after insert or update or delete on public.stock_unit_costs for each row execute function private.erp_broadcast_inventory();
create or replace trigger inventory_movements_realtime after insert on public.inventory_movements for each row execute function private.erp_broadcast_inventory();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_inventory_read') then
    create policy maya_realtime_erp_inventory_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (
        ((select realtime.topic()) = 'erp:catalog' and ((select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage'))))
        or ((select realtime.topic()) = 'erp:inventory' and ((select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage'))))
        or ((select realtime.topic()) = 'erp:costs' and (select private.has_permission('finance.costs.read')))
      )
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 8) Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_modules set status = 'construccion', updated_at = now()
 where code in ('productos', 'placas', 'bitacora') and status = 'pendiente';
update public.erp_module_items set done = true, updated_at = now()
 where (module_code = 'productos' and label in ('Tipos y reglas por tipo', 'Precios de lista por moneda'))
    or (module_code = 'placas' and label in ('Alta de placas', 'Ubicación', 'Costo de compra y aterrizado'))
    or (module_code = 'bitacora' and label in ('Tabla de movimientos', 'Saldo calculado', 'Historial por placa'));
