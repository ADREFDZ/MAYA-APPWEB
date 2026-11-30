-- ERP · Modelo de placa como SPS (ADR-033, 12 nov 2026). Solo agrega; no borra datos.
--
-- 1) Tres estados separados en la placa:
--    · logistics_status: en_transito (nace en el packing list) | recibida. El detalle del viaje (On the water, At Port,
--      Customs Hold…) vive en la SIPL/embarque, como en SPS; no se repite en cada placa.
--    · condition_status: pendiente_inspeccion | buena | danada | baja. «Remanente» es una marca aparte (is_remnant).
--    · status (disponibilidad comercial): disponible | apartada | asignada | vendida. Solo lo cambian funciones.
-- 2) Almacén opcional únicamente mientras la placa está en tránsito. La bitácora refleja existencia física:
--    una placa en tránsito no tiene movimientos; su primer movimiento es la «recepcion».
-- 3) Tres medidas: packing list y recibida en stock_unit_measures; la actual sigue en stock_units.
-- 4) Costos por capas (FOB, fletes, aduana, ajuste tardío, saldo inicial). Solo inserción. stock_unit_costs queda
--    como resumen calculado: FOB = suma de capas «fob»; aterrizado = suma de todas las capas.
-- 5) Respaldo previo de las tablas tocadas en el esquema «respaldo» (no expuesto por la API).

-- ---------------------------------------------------------------------------
-- 0) Respaldo
-- ---------------------------------------------------------------------------
create schema if not exists respaldo;
revoke all on schema respaldo from public, anon, authenticated;
create table if not exists respaldo.stock_units_20261112 as table public.stock_units;
create table if not exists respaldo.stock_unit_costs_20261112 as table public.stock_unit_costs;
create table if not exists respaldo.inventory_movements_20261112 as table public.inventory_movements;
alter table respaldo.stock_units_20261112 enable row level security;
alter table respaldo.stock_unit_costs_20261112 enable row level security;
alter table respaldo.inventory_movements_20261112 enable row level security;
revoke all on all tables in schema respaldo from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1) Placa: estados separados, tránsito, remanente y código del proveedor
-- ---------------------------------------------------------------------------
select set_config('maya.erp_bulk', 'on', true);

alter table public.stock_units
  add column if not exists logistics_status text not null default 'recibida' check (logistics_status in ('en_transito', 'recibida')),
  add column if not exists condition_status text not null default 'buena' check (condition_status in ('pendiente_inspeccion', 'buena', 'danada', 'baja')),
  add column if not exists is_remnant boolean not null default false,
  add column if not exists parent_unit_id uuid references public.stock_units (id),
  add column if not exists supplier_barcode text check (char_length(supplier_barcode) <= 80);

update public.stock_units set condition_status = 'baja', status = 'disponible' where status = 'baja';
alter table public.stock_units drop constraint if exists stock_units_status_check;
alter table public.stock_units add constraint stock_units_status_check check (status in ('disponible', 'apartada', 'asignada', 'vendida'));

alter table public.stock_units alter column warehouse_id drop not null;
alter table public.stock_units add constraint stock_units_transit_wh_ck check (logistics_status = 'en_transito' or warehouse_id is not null);
alter table public.stock_units add constraint stock_units_transit_loc_ck check (logistics_status = 'recibida' or location_id is null);
create index if not exists stock_units_logistics_idx on public.stock_units (logistics_status);
create index if not exists stock_units_parent_idx on public.stock_units (parent_unit_id);

comment on column public.stock_units.status is 'Disponibilidad comercial: disponible, apartada, asignada, vendida. Solo la cambian funciones.';
comment on column public.stock_units.logistics_status is 'en_transito (nace en el packing list) o recibida. El detalle del viaje vive en la SIPL.';
comment on column public.stock_units.length_cm is 'Medida ACTUAL. Las del packing list y la recibida están en stock_unit_measures.';

-- ---------------------------------------------------------------------------
-- 2) Medidas por etapa (packing list y recibida)
-- ---------------------------------------------------------------------------
create table if not exists public.stock_unit_measures (
  id uuid primary key default gen_random_uuid(),
  stock_unit_id uuid not null references public.stock_units (id),
  stage text not null check (stage in ('packing_list', 'recibida')),
  length_cm numeric(8, 2) check (length_cm > 0),
  width_cm numeric(8, 2) check (width_cm > 0),
  thickness_mm numeric(6, 2) check (thickness_mm > 0),
  area_m2 numeric(14, 4) generated always as (round(length_cm * width_cm / 10000.0, 4)) stored,
  -- Cantidad en la unidad del producto (m² o piezas) para esa etapa.
  qty numeric(14, 4) check (qty > 0),
  measured_on date,
  source text not null default 'manual' check (source in ('manual', 'packing_list', 'recepcion', 'sps')),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (stock_unit_id, stage),
  check (qty is not null or (length_cm is not null and width_cm is not null))
);
create or replace trigger stock_unit_measures_audit_fields before insert or update on public.stock_unit_measures for each row execute function private.set_audit_fields();
create or replace trigger stock_unit_measures_audit after insert or update or delete on public.stock_unit_measures for each row execute function private.audit_row();
alter table public.stock_unit_measures enable row level security;
create policy stock_unit_measures_select on public.stock_unit_measures for select to authenticated using (
  (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage')));
grant select on public.stock_unit_measures to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Capas de costo (solo inserción) y resumen calculado
-- ---------------------------------------------------------------------------
create table if not exists public.stock_unit_cost_layers (
  id uuid primary key default gen_random_uuid(),
  stock_unit_id uuid not null references public.stock_units (id),
  concept text not null check (concept in ('fob', 'flete_maritimo', 'seguro', 'aduana', 'flete_nacional', 'maniobras', 'otro', 'ajuste_tardio', 'saldo_inicial')),
  currency_code char(3) not null references public.currencies (code),
  -- Importe por unidad del producto (p. ej. por m²). Puede ser negativo en un ajuste.
  unit_amount numeric(18, 4) not null check (unit_amount <> 0),
  source_ref text check (char_length(source_ref) <= 120),
  notes text check (char_length(notes) <= 1000),
  occurred_on date not null default current_date,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists stock_unit_cost_layers_unit_idx on public.stock_unit_cost_layers (stock_unit_id, created_at);
create index if not exists stock_unit_cost_layers_currency_idx on public.stock_unit_cost_layers (currency_code);
alter table public.stock_unit_cost_layers enable row level security;
create policy stock_unit_cost_layers_select on public.stock_unit_cost_layers for select to authenticated using (
  (select private.has_permission('finance.costs.read')));
grant select on public.stock_unit_cost_layers to authenticated;

create or replace function private.cost_layers_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Las capas de costo no se modifican ni se borran; registra un ajuste.';
end;
$$;
revoke all on function private.cost_layers_immutable() from public, anon, authenticated;
create or replace trigger stock_unit_cost_layers_immutable before update or delete on public.stock_unit_cost_layers
  for each row execute function private.cost_layers_immutable();

-- Al insertar una capa: misma moneda que las demás capas de la placa y se recalcula el resumen.
create or replace function private.cost_layers_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fob numeric;
  v_landed numeric;
begin
  if exists (select 1 from public.stock_unit_cost_layers where stock_unit_id = new.stock_unit_id and currency_code <> new.currency_code) then
    raise exception 'Los costos de una placa deben estar en una sola moneda.' using errcode = '23514';
  end if;
  select sum(unit_amount) filter (where concept = 'fob'), sum(unit_amount)
    into v_fob, v_landed
    from public.stock_unit_cost_layers where stock_unit_id = new.stock_unit_id;
  if v_landed < 0 or v_fob < 0 then
    raise exception 'El costo de la placa no puede quedar negativo.' using errcode = '23514';
  end if;
  insert into public.stock_unit_costs as c (stock_unit_id, currency_code, fob_cost, landed_cost)
  values (new.stock_unit_id, new.currency_code, nullif(v_fob, 0), nullif(v_landed, 0))
  on conflict (stock_unit_id) do update set
    currency_code = excluded.currency_code, fob_cost = excluded.fob_cost, landed_cost = excluded.landed_cost
  where (c.currency_code, c.fob_cost, c.landed_cost) is distinct from (excluded.currency_code, excluded.fob_cost, excluded.landed_cost);
  return null;
end;
$$;
revoke all on function private.cost_layers_after_insert() from public, anon, authenticated;
create or replace trigger stock_unit_cost_layers_after_insert after insert on public.stock_unit_cost_layers
  for each row execute function private.cost_layers_after_insert();

-- Capas iniciales con lo que ya había (SPS da FOB y aterrizado por unidad; la diferencia son gastos sin desglose).
insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref, notes, occurred_on, created_by)
select c.stock_unit_id, 'fob', c.currency_code, c.fob_cost, 'Importación SPS', 'Costo FOB por unidad según SPS', c.created_at::date, c.created_by
from public.stock_unit_costs c
where coalesce(c.fob_cost, 0) <> 0
  and not exists (select 1 from public.stock_unit_cost_layers l where l.stock_unit_id = c.stock_unit_id)
union all
-- (una sola instrucción: el resumen se recalcula ya con las dos capas y no cambia)
select c.stock_unit_id, 'saldo_inicial', c.currency_code, c.landed_cost - coalesce(c.fob_cost, 0), 'Importación SPS',
       'Gastos de importación acumulados en SPS (sin desglose)', c.created_at::date, c.created_by
from public.stock_unit_costs c
where c.landed_cost is not null and c.landed_cost - coalesce(c.fob_cost, 0) <> 0
  and not exists (select 1 from public.stock_unit_cost_layers l where l.stock_unit_id = c.stock_unit_id);

-- ---------------------------------------------------------------------------
-- 4) Vista de pantallas y existencia por producto
-- ---------------------------------------------------------------------------
create or replace view public.v_stock_units with (security_invoker = true) as
select su.id, su.serial, su.barcode, su.product_id, su.warehouse_id, su.location_id, su.block, su.bundle, su.length_cm, su.width_cm,
       su.area_m2, su.status, su.supplier_id, su.received_on, su.notes, su.created_at, su.updated_at,
       p.sku, p.name as product_name, p.product_type, p.material, p.finish, p.thickness_mm, p.unit_code,
       w.code as warehouse_code, w.name as warehouse_name, l.code as location_code,
       (coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0))::numeric(14, 4) as qty_on_hand,
       su.supplier_ref,
       su.logistics_status, su.condition_status, su.is_remnant, su.supplier_barcode, su.parent_unit_id,
       pl.length_cm as pl_length_cm, pl.width_cm as pl_width_cm, coalesce(pl.qty, pl.area_m2) as pl_qty,
       rc.length_cm as rec_length_cm, rc.width_cm as rec_width_cm, coalesce(rc.qty, rc.area_m2) as rec_qty
from public.stock_units su
join public.products p on p.id = su.product_id
left join public.warehouses w on w.id = su.warehouse_id
left join public.warehouse_locations l on l.id = su.location_id
left join public.stock_unit_measures pl on pl.stock_unit_id = su.id and pl.stage = 'packing_list'
left join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida';
grant select on public.v_stock_units to authenticated;

drop function if exists public.erp_product_stock();
create function public.erp_product_stock()
returns table (
  product_id uuid,
  units_available integer,
  qty_available numeric,
  units_reserved integer,
  qty_reserved numeric,
  last_movement_at timestamptz,
  units_transit integer,
  qty_transit numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with units as (
    select su.product_id, su.status, su.logistics_status,
           coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0) as qty,
           (select max(m.occurred_at) from public.inventory_movements m where m.stock_unit_id = su.id) as last_at,
           coalesce((select coalesce(pl.qty, pl.area_m2) from public.stock_unit_measures pl
                      where pl.stock_unit_id = su.id and pl.stage = 'packing_list'), 0) as pl_qty
    from public.stock_units su
    where su.status in ('disponible', 'apartada', 'asignada') and su.condition_status <> 'baja'
  )
  select u.product_id,
         (count(*) filter (where u.logistics_status = 'recibida' and u.status = 'disponible' and u.qty > 0))::integer,
         coalesce(sum(u.qty) filter (where u.logistics_status = 'recibida' and u.status = 'disponible'), 0)::numeric(14, 4),
         (count(*) filter (where u.logistics_status = 'recibida' and u.status in ('apartada', 'asignada') and u.qty > 0))::integer,
         coalesce(sum(u.qty) filter (where u.logistics_status = 'recibida' and u.status in ('apartada', 'asignada')), 0)::numeric(14, 4),
         max(u.last_at),
         (count(*) filter (where u.logistics_status = 'en_transito'))::integer,
         coalesce(sum(u.pl_qty) filter (where u.logistics_status = 'en_transito'), 0)::numeric(14, 4)
  from units u
  where (select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage'))
     or (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage'))
  group by u.product_id;
$$;
revoke all on function public.erp_product_stock() from public, anon;
grant execute on function public.erp_product_stock() to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Funciones
-- ---------------------------------------------------------------------------

-- Alta manual. Con logistics_status = 'en_transito' la placa nace como en el packing list: sin almacén ni movimiento,
-- con su medida de packing list y solo costo FOB. Recibida: igual que antes, más su medida recibida.
-- p: serial, barcode?, product_id, logistics_status?, warehouse_id (si recibida), location_id?, block?, bundle?,
--    supplier_ref?, supplier_barcode?, length_cm?, width_cm?, qty? (piezas), supplier_id?, received_on?, notes?,
--    cost_currency?, fob_cost?, landed_cost?
create or replace function public.erp_register_stock_unit(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products;
  v_wh public.warehouses;
  v_transit boolean := coalesce(nullif(p ->> 'logistics_status', ''), 'recibida') = 'en_transito';
  v_loc uuid := nullif(p ->> 'location_id', '')::uuid;
  v_len numeric := nullif(p ->> 'length_cm', '')::numeric;
  v_wid numeric := nullif(p ->> 'width_cm', '')::numeric;
  v_fob numeric := nullif(p ->> 'fob_cost', '')::numeric;
  v_landed numeric := nullif(p ->> 'landed_cost', '')::numeric;
  v_cur text := coalesce(nullif(p ->> 'cost_currency', ''), 'USD');
  v_qty numeric;
  v_id uuid;
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para dar de alta inventario.' using errcode = '42501';
  end if;
  if coalesce(nullif(p ->> 'logistics_status', ''), 'recibida') not in ('en_transito', 'recibida') then
    raise exception 'Estado logístico inválido.' using errcode = '23514';
  end if;

  select * into v_product from public.products where id = (p ->> 'product_id')::uuid;
  if not found or not v_product.is_active then
    raise exception 'El producto no existe o está inactivo.' using errcode = '23503';
  end if;

  if v_transit then
    v_loc := null;
  else
    select * into v_wh from public.warehouses where id = nullif(p ->> 'warehouse_id', '')::uuid;
    if not found or not v_wh.is_active or not v_wh.holds_stock then
      raise exception 'El almacén no está activo o no guarda inventario.' using errcode = '23514';
    end if;
    if v_loc is not null and not exists (
      select 1 from public.warehouse_locations where id = v_loc and warehouse_id = v_wh.id and is_active
    ) then
      raise exception 'La ubicación no pertenece a ese almacén.' using errcode = '23514';
    end if;
  end if;

  -- Cantidad en la unidad del producto: m² salen de las medidas; piezas se capturan.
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
                                  supplier_id, received_on, notes, supplier_ref, supplier_barcode, logistics_status, condition_status)
  values (trim(p ->> 'serial'), nullif(trim(p ->> 'barcode'), ''), v_product.id, case when v_transit then null else v_wh.id end, v_loc,
          nullif(trim(p ->> 'block'), ''), nullif(trim(p ->> 'bundle'), ''), v_len, v_wid,
          nullif(p ->> 'supplier_id', '')::uuid, case when v_transit then null else nullif(p ->> 'received_on', '')::date end,
          nullif(trim(p ->> 'notes'), ''), nullif(trim(p ->> 'supplier_ref'), ''), nullif(trim(p ->> 'supplier_barcode'), ''),
          case when v_transit then 'en_transito' else 'recibida' end,
          case when v_transit then 'pendiente_inspeccion' else 'buena' end)
  returning id into v_id;

  insert into public.stock_unit_measures (stock_unit_id, stage, length_cm, width_cm, qty, measured_on, source)
  values (v_id, case when v_transit then 'packing_list' else 'recibida' end, v_len, v_wid, v_qty,
          case when v_transit then null else nullif(p ->> 'received_on', '')::date end,
          case when v_transit then 'packing_list' else 'manual' end);

  if not v_transit then
    insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
    values ('alta', v_id, v_product.id, v_wh.id, v_loc, v_qty, v_product.unit_code, 'Alta manual', nullif(trim(p ->> 'notes'), ''));
  end if;

  -- Costos: solo si vienen y quien captura puede verlos. Entran como capas.
  if coalesce(v_fob, v_landed) is not null then
    if not (select private.has_permission('finance.costs.read')) then
      raise exception 'No tienes permiso para capturar costos.' using errcode = '42501';
    end if;
    if coalesce(v_fob, 0) > 0 then
      insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref)
      values (v_id, 'fob', v_cur, v_fob, 'Alta manual');
    end if;
    if not v_transit and v_landed is not null and v_landed - coalesce(v_fob, 0) <> 0 then
      insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref, notes)
      values (v_id, 'saldo_inicial', v_cur, v_landed - coalesce(v_fob, 0), 'Alta manual', 'Gastos de importación sin desglose');
    end if;
  end if;
  return v_id;
end;
$$;

-- Recibir una placa en tránsito: entra al almacén, guarda la medida recibida y crea el movimiento «recepcion».
-- p: warehouse_id, location_id?, length_cm?, width_cm?, qty? (piezas), received_on?, condition?, reference?, notes?
-- Sin medidas capturadas se toma la del packing list.
create or replace function public.erp_receive_stock_unit(p_id uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_units;
  v_product public.products;
  v_wh public.warehouses;
  v_pl public.stock_unit_measures;
  v_loc uuid := nullif(p ->> 'location_id', '')::uuid;
  v_len numeric := nullif(p ->> 'length_cm', '')::numeric;
  v_wid numeric := nullif(p ->> 'width_cm', '')::numeric;
  v_cond text := coalesce(nullif(p ->> 'condition', ''), 'pendiente_inspeccion');
  v_date date := coalesce(nullif(p ->> 'received_on', '')::date, current_date);
  v_qty numeric;
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para recibir inventario.' using errcode = '42501';
  end if;
  if v_cond not in ('pendiente_inspeccion', 'buena', 'danada') then
    raise exception 'Condición inválida.' using errcode = '23514';
  end if;
  select * into v_unit from public.stock_units where id = p_id for update;
  if not found then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;
  if v_unit.logistics_status <> 'en_transito' then
    raise exception 'La placa ya fue recibida.' using errcode = '23514';
  end if;
  select * into v_product from public.products where id = v_unit.product_id;
  select * into v_wh from public.warehouses where id = nullif(p ->> 'warehouse_id', '')::uuid;
  if not found or not v_wh.is_active or not v_wh.holds_stock then
    raise exception 'El almacén no está activo o no guarda inventario.' using errcode = '23514';
  end if;
  if v_loc is not null and not exists (
    select 1 from public.warehouse_locations where id = v_loc and warehouse_id = v_wh.id and is_active
  ) then
    raise exception 'La ubicación no pertenece a ese almacén.' using errcode = '23514';
  end if;

  select * into v_pl from public.stock_unit_measures where stock_unit_id = p_id and stage = 'packing_list';
  if v_product.unit_code = 'M2' then
    if (v_len is null) <> (v_wid is null) then
      raise exception 'Captura largo y ancho, o deja ambos vacíos para usar la medida del packing list.' using errcode = '23514';
    end if;
    v_len := coalesce(v_len, v_pl.length_cm);
    v_wid := coalesce(v_wid, v_pl.width_cm);
    if v_len is null or v_wid is null then
      raise exception 'Captura largo y ancho recibidos.' using errcode = '23514';
    end if;
    v_qty := round(v_len * v_wid / 10000.0, 4);
  else
    v_qty := coalesce(nullif(p ->> 'qty', '')::numeric, v_pl.qty);
    if v_qty is null or v_qty <= 0 then
      raise exception 'Captura la cantidad recibida en %.', v_product.unit_code using errcode = '23514';
    end if;
  end if;

  update public.stock_units set
    logistics_status = 'recibida', warehouse_id = v_wh.id, location_id = v_loc, received_on = v_date,
    length_cm = v_len, width_cm = v_wid, condition_status = v_cond
  where id = p_id;

  insert into public.stock_unit_measures (stock_unit_id, stage, length_cm, width_cm, qty, measured_on, source, notes)
  values (p_id, 'recibida', v_len, v_wid, v_qty, v_date, 'recepcion', nullif(trim(p ->> 'notes'), ''))
  on conflict (stock_unit_id, stage) do update set
    length_cm = excluded.length_cm, width_cm = excluded.width_cm, qty = excluded.qty,
    measured_on = excluded.measured_on, source = excluded.source, notes = excluded.notes;

  insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reference, notes)
  values ('recepcion', p_id, v_unit.product_id, v_wh.id, v_loc, v_qty, v_product.unit_code,
          coalesce(nullif(trim(p ->> 'reference'), ''), 'Recepción'), nullif(trim(p ->> 'notes'), ''));
end;
$$;

-- Condición física. La baja no se marca aquí: será un ajuste de inventario con motivo y aprobación.
create or replace function public.erp_set_stock_unit_condition(p_id uuid, p_condition text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para editar inventario.' using errcode = '42501';
  end if;
  if p_condition = 'baja' then
    raise exception 'La baja se registra con un ajuste de inventario (con motivo y aprobación).' using errcode = '23514';
  end if;
  if p_condition not in ('pendiente_inspeccion', 'buena', 'danada') then
    raise exception 'Condición inválida.' using errcode = '23514';
  end if;
  update public.stock_units set condition_status = p_condition where id = p_id and condition_status <> 'baja';
  if not found then
    raise exception 'La placa no existe o está dada de baja.' using errcode = '23503';
  end if;
end;
$$;

-- Medidas por etapa. «actual» actualiza la placa; «packing_list» y «recibida» se guardan aparte.
-- No cambia la existencia: una diferencia de m² se corrige con un ajuste de inventario.
-- p: length_cm?, width_cm?, thickness_mm?, qty?, measured_on?, notes?
create or replace function public.erp_set_stock_unit_measure(p_id uuid, p_stage text, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_len numeric := nullif(p ->> 'length_cm', '')::numeric;
  v_wid numeric := nullif(p ->> 'width_cm', '')::numeric;
  v_qty numeric := nullif(p ->> 'qty', '')::numeric;
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para editar inventario.' using errcode = '42501';
  end if;
  if p_stage not in ('packing_list', 'recibida', 'actual') then
    raise exception 'Etapa de medida inválida.' using errcode = '23514';
  end if;
  if (v_len is null) <> (v_wid is null) or coalesce(v_len, 1) <= 0 or coalesce(v_wid, 1) <= 0 then
    raise exception 'Captura largo y ancho mayores a 0.' using errcode = '23514';
  end if;
  if not exists (select 1 from public.stock_units where id = p_id) then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;

  if p_stage = 'actual' then
    if v_len is null then
      raise exception 'Captura largo y ancho.' using errcode = '23514';
    end if;
    update public.stock_units set length_cm = v_len, width_cm = v_wid where id = p_id;
    return;
  end if;

  if v_len is not null then
    v_qty := coalesce(v_qty, round(v_len * v_wid / 10000.0, 4));
  end if;
  if v_qty is null or v_qty <= 0 then
    raise exception 'Captura las medidas o la cantidad.' using errcode = '23514';
  end if;
  insert into public.stock_unit_measures (stock_unit_id, stage, length_cm, width_cm, thickness_mm, qty, measured_on, source, notes)
  values (p_id, p_stage, v_len, v_wid, nullif(p ->> 'thickness_mm', '')::numeric, v_qty,
          nullif(p ->> 'measured_on', '')::date, 'manual', nullif(trim(p ->> 'notes'), ''))
  on conflict (stock_unit_id, stage) do update set
    length_cm = excluded.length_cm, width_cm = excluded.width_cm, thickness_mm = excluded.thickness_mm, qty = excluded.qty,
    measured_on = excluded.measured_on, source = excluded.source, notes = excluded.notes;
  -- Para que la pantalla de la placa se entere.
  update public.stock_units set updated_at = now() where id = p_id;
end;
$$;

-- Reubicar: solo placas recibidas.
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
  if v_unit.logistics_status <> 'recibida' then
    raise exception 'La placa está en tránsito: primero recíbela.' using errcode = '23514';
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

-- Datos generales que no cambian el saldo (se agregan número y código del proveedor, y la marca de remanente).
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
    supplier_ref = case when p ? 'supplier_ref' then nullif(trim(p ->> 'supplier_ref'), '') else supplier_ref end,
    supplier_barcode = case when p ? 'supplier_barcode' then nullif(trim(p ->> 'supplier_barcode'), '') else supplier_barcode end,
    is_remnant = case when p ? 'is_remnant' then coalesce(nullif(p ->> 'is_remnant', '')::boolean, false) else is_remnant end,
    supplier_id = case when p ? 'supplier_id' then nullif(p ->> 'supplier_id', '')::uuid else supplier_id end,
    received_on = case when p ? 'received_on' then nullif(p ->> 'received_on', '')::date else received_on end,
    notes = case when p ? 'notes' then nullif(trim(p ->> 'notes'), '') else notes end
  where id = p_id;
  if not found then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;
end;
$$;

-- Importación de SPS: igual que antes, pero los costos entran como capas (la diferencia contra lo ya guardado
-- queda como una capa nueva; nada se sobrescribe).
create or replace function public.erp_import_stock_units(p_file_name text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_wh uuid;
  v_total integer;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_skipped integer := 0;
  v_costs boolean := (select private.has_permission('finance.costs.read'));
  r record;
  v_product public.products;
  v_unit public.stock_units;
  v_current numeric;
  v_barcode text;
  v_changed boolean;
  v_cost public.stock_unit_costs;
  v_has_cost boolean;
  v_fob numeric;
  v_landed numeric;
  d_fob numeric;
  d_rest numeric;
begin
  if not (select private.has_permission('erp.inventory.manage')) then
    raise exception 'No tienes permiso para importar inventario.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'El archivo no trae placas.' using errcode = '22023';
  end if;
  v_total := jsonb_array_length(p_rows);
  if v_total = 0 or v_total > 10000 then
    raise exception 'Se pueden importar de 1 a 10,000 placas a la vez.' using errcode = '22023';
  end if;
  if (select count(distinct x ->> 'serial') from jsonb_array_elements(p_rows) x) <> v_total then
    raise exception 'Hay series repetidas en el archivo.' using errcode = '23505';
  end if;

  -- Por ahora todo el inventario de SPS es del showroom de León (ADR-027).
  select id into v_wh from public.warehouses where code = 'LEON' and is_active and holds_stock;
  if v_wh is null then
    raise exception 'No hay un almacén activo de León para recibir el inventario.' using errcode = '23514';
  end if;

  perform set_config('maya.erp_bulk', 'on', true);
  insert into public.stock_imports (file_name, rows_total, created_by)
  values (left(p_file_name, 200), v_total, (select auth.uid()))
  returning id into v_id;

  for r in
    select * from jsonb_to_recordset(p_rows) as x(
      serial text, sku text, block text, bundle text, supplier_ref text, barcode text, received_on date,
      qty numeric, unit_code text, fob_value numeric, landed_value numeric
    )
  loop
    select * into v_product from public.products where sku = trim(r.sku);
    if not found or v_product.unit_code <> r.unit_code or r.qty is null or r.qty <= 0 then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    -- Un código de barras que ya usa otra placa no se repite (se deja vacío en esta).
    v_barcode := nullif(trim(r.barcode), '');
    if v_barcode is not null and exists (select 1 from public.stock_units where barcode = v_barcode and serial <> trim(r.serial)) then
      v_barcode := null;
    end if;

    select * into v_unit from public.stock_units where serial = trim(r.serial);
    if not found then
      insert into public.stock_units (serial, barcode, product_id, warehouse_id, block, bundle, supplier_ref, received_on, status, source, last_import_id)
      values (trim(r.serial), v_barcode, v_product.id, v_wh, nullif(trim(r.block), ''), nullif(trim(r.bundle), ''),
              nullif(trim(r.supplier_ref), ''), r.received_on, 'disponible', 'sps', v_id)
      returning * into v_unit;
      insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, qty, unit_code, reference, notes)
      values ('alta', v_unit.id, v_product.id, v_wh, round(r.qty, 4), v_product.unit_code, 'Importación SPS', 'Existencia según SPS');
      v_inserted := v_inserted + 1;
      v_changed := true;
    elsif v_unit.logistics_status <> 'recibida' then
      -- SPS la reporta en existencia pero aquí sigue en tránsito: se recibe con su pantalla, no por importación.
      v_skipped := v_skipped + 1;
      continue;
    else
      v_changed := false;
      if (v_unit.block, v_unit.bundle, v_unit.supplier_ref, v_unit.received_on, v_unit.barcode) is distinct from
         (coalesce(nullif(trim(r.block), ''), v_unit.block), coalesce(nullif(trim(r.bundle), ''), v_unit.bundle),
          coalesce(nullif(trim(r.supplier_ref), ''), v_unit.supplier_ref), coalesce(r.received_on, v_unit.received_on),
          coalesce(v_barcode, v_unit.barcode)) then
        update public.stock_units set
          block = coalesce(nullif(trim(r.block), ''), block),
          bundle = coalesce(nullif(trim(r.bundle), ''), bundle),
          supplier_ref = coalesce(nullif(trim(r.supplier_ref), ''), supplier_ref),
          received_on = coalesce(r.received_on, received_on),
          barcode = coalesce(v_barcode, barcode),
          last_import_id = v_id
        where id = v_unit.id;
        v_changed := true;
      end if;
      select coalesce(sum(qty), 0) into v_current from public.inventory_movements where stock_unit_id = v_unit.id;
      if abs(v_current - round(r.qty, 4)) > 0.00005 then
        insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, qty, unit_code, reference, notes)
        values ('ajuste', v_unit.id, v_unit.product_id, v_unit.warehouse_id, round(r.qty, 4) - v_current, v_product.unit_code,
                'Importación SPS', 'Ajuste para igualar la existencia de SPS');
        v_changed := true;
      end if;
      if v_changed then v_updated := v_updated + 1; end if;
    end if;

    if v_costs and coalesce(r.fob_value, r.landed_value) is not null then
      v_fob := nullif(round(greatest(r.fob_value, 0) / r.qty, 4), 0);
      v_landed := coalesce(nullif(round(greatest(r.landed_value, 0) / r.qty, 4), 0), v_fob);
      select * into v_cost from public.stock_unit_costs where stock_unit_id = v_unit.id;
      v_has_cost := found;
      -- Si la placa ya tiene costos en otra moneda no se mezclan.
      if v_landed is not null and (not v_has_cost or v_cost.currency_code = 'MXN') then
        d_fob := coalesce(v_fob, 0) - coalesce(v_cost.fob_cost, 0);
        d_rest := (v_landed - coalesce(v_fob, 0)) - (coalesce(v_cost.landed_cost, 0) - coalesce(v_cost.fob_cost, 0));
        if d_fob <> 0 then
          insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref, notes)
          values (v_unit.id, 'fob', 'MXN', d_fob, 'Importación SPS',
                  case when v_has_cost then 'Ajuste para igualar el costo FOB de SPS' else 'Costo FOB por unidad según SPS' end);
        end if;
        if d_rest <> 0 then
          insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref, notes)
          values (v_unit.id, case when v_has_cost then 'ajuste_tardio' else 'saldo_inicial' end, 'MXN', d_rest, 'Importación SPS',
                  case when v_has_cost then 'Ajuste para igualar el costo aterrizado de SPS' else 'Gastos de importación acumulados en SPS (sin desglose)' end);
        end if;
      end if;
    end if;
  end loop;

  update public.stock_imports
  set inserted = v_inserted, updated = v_updated, skipped = v_skipped,
      unchanged = v_total - v_inserted - v_updated - v_skipped
  where id = v_id;

  return jsonb_build_object('import_id', v_id, 'inserted', v_inserted, 'updated', v_updated, 'skipped', v_skipped,
                            'unchanged', v_total - v_inserted - v_updated - v_skipped);
end;
$$;

revoke all on function public.erp_register_stock_unit(jsonb) from public, anon;
revoke all on function public.erp_receive_stock_unit(uuid, jsonb) from public, anon;
revoke all on function public.erp_set_stock_unit_condition(uuid, text) from public, anon;
revoke all on function public.erp_set_stock_unit_measure(uuid, text, jsonb) from public, anon;
revoke all on function public.erp_relocate_stock_unit(uuid, uuid, text) from public, anon;
revoke all on function public.erp_update_stock_unit_info(uuid, jsonb) from public, anon;
revoke all on function public.erp_import_stock_units(text, jsonb) from public, anon;
grant execute on function public.erp_register_stock_unit(jsonb) to authenticated;
grant execute on function public.erp_receive_stock_unit(uuid, jsonb) to authenticated;
grant execute on function public.erp_set_stock_unit_condition(uuid, text) to authenticated;
grant execute on function public.erp_set_stock_unit_measure(uuid, text, jsonb) to authenticated;
grant execute on function public.erp_relocate_stock_unit(uuid, uuid, text) to authenticated;
grant execute on function public.erp_update_stock_unit_info(uuid, jsonb) to authenticated;
grant execute on function public.erp_import_stock_units(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Tiempo real: las capas de costo nunca salen por el canal de inventario
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_inventory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  topic text := case
    when tg_table_name in ('products', 'product_prices', 'product_imports') then 'erp:catalog'
    when tg_table_name in ('stock_unit_costs', 'stock_unit_cost_layers') then 'erp:costs'
    else 'erp:inventory' end;
begin
  if tg_table_name in ('products', 'stock_units', 'inventory_movements', 'stock_unit_costs', 'stock_unit_measures', 'stock_unit_cost_layers')
     and current_setting('maya.erp_bulk', true) = 'on' then
    return null;
  end if;
  begin
    perform realtime.broadcast_changes(topic, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then
    null;
  end;
  return null;
end;
$$;
revoke all on function private.erp_broadcast_inventory() from public, anon, authenticated;
create or replace trigger stock_unit_measures_realtime after insert or update or delete on public.stock_unit_measures
  for each row execute function private.erp_broadcast_inventory();
