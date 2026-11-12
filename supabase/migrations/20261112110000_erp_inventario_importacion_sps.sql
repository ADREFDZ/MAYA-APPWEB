-- ERP · Inventario por placa: importación desde SPS («151 · Inventory Instock Valuation», Detail) — ADR-032
--
-- La serie es la llave (nunca duplica). Placa nueva → alta + movimiento «alta». Placa existente con otra cantidad →
-- movimiento «ajuste» por la diferencia (la existencia sale de la bitácora y nunca se edita). Datos de la placa
-- (bloque, bundle, código, fecha, número del proveedor) se actualizan. SPS da el valor FOB y aterrizado del lote completo
-- en MXN; se guarda por unidad (valor ÷ cantidad, p. ej. por m²) en stock_unit_costs, que solo ve finance.costs.read.
-- Las placas que están en MAYA pero ya no vienen en el reporte no se tocan: la pantalla las avisa.

create table if not exists public.stock_imports (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'sps' check (source in ('sps')),
  file_name text check (char_length(file_name) <= 200),
  rows_total integer not null default 0 check (rows_total >= 0),
  inserted integer not null default 0 check (inserted >= 0),
  updated integer not null default 0 check (updated >= 0),
  unchanged integer not null default 0 check (unchanged >= 0),
  skipped integer not null default 0 check (skipped >= 0),
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists stock_imports_created_idx on public.stock_imports (created_at desc);
alter table public.stock_imports enable row level security;
create policy stock_imports_select on public.stock_imports for select to authenticated using (
  (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage'))
);
grant select on public.stock_imports to authenticated;

alter table public.stock_units
  add column if not exists supplier_ref text check (char_length(supplier_ref) <= 60),
  add column if not exists source text not null default 'manual' check (source in ('manual', 'sps')),
  add column if not exists last_import_id uuid references public.stock_imports (id);
create index if not exists stock_units_last_import_idx on public.stock_units (last_import_id);

-- La vista agrega el número del proveedor al final (create or replace solo permite columnas nuevas al final).
create or replace view public.v_stock_units with (security_invoker = true) as
select su.id, su.serial, su.barcode, su.product_id, su.warehouse_id, su.location_id, su.block, su.bundle, su.length_cm, su.width_cm,
       su.area_m2, su.status, su.supplier_id, su.received_on, su.notes, su.created_at, su.updated_at,
       p.sku, p.name as product_name, p.product_type, p.material, p.finish, p.thickness_mm, p.unit_code,
       w.code as warehouse_code, w.name as warehouse_name, l.code as location_code,
       (coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0))::numeric(14, 4) as qty_on_hand,
       su.supplier_ref
from public.stock_units su
join public.products p on p.id = su.product_id
join public.warehouses w on w.id = su.warehouse_id
left join public.warehouse_locations l on l.id = su.location_id;
grant select on public.v_stock_units to authenticated;

-- Tiempo real: durante una importación no se manda un aviso por fila; se manda uno al final (stock_imports).
create or replace function private.erp_broadcast_inventory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  topic text := case
    when tg_table_name in ('products', 'product_prices', 'product_imports') then 'erp:catalog'
    when tg_table_name = 'stock_unit_costs' then 'erp:costs'
    else 'erp:inventory' end;
begin
  if tg_table_name in ('products', 'stock_units', 'inventory_movements', 'stock_unit_costs')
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

drop trigger if exists stock_imports_realtime on public.stock_imports;
create trigger stock_imports_realtime after update on public.stock_imports
  for each row execute function private.erp_broadcast_inventory();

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
      insert into public.stock_unit_costs as c (stock_unit_id, currency_code, fob_cost, landed_cost)
      values (v_unit.id, 'MXN', nullif(round(greatest(r.fob_value, 0) / r.qty, 4), 0), nullif(round(greatest(r.landed_value, 0) / r.qty, 4), 0))
      on conflict (stock_unit_id) do update set
        currency_code = excluded.currency_code, fob_cost = excluded.fob_cost, landed_cost = excluded.landed_cost
      where (c.currency_code, c.fob_cost, c.landed_cost) is distinct from (excluded.currency_code, excluded.fob_cost, excluded.landed_cost);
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
revoke all on function public.erp_import_stock_units(text, jsonb) from public, anon;
grant execute on function public.erp_import_stock_units(text, jsonb) to authenticated;
