-- ERP · Catálogo: importación desde SPS sin duplicados y existencia calculada (ADR-031)
--
-- 1) Productos: colección (Group de SPS), alias («AKA» de SPS), proveedor como viene en SPS, de dónde salió el dato,
--    mínimo para resurtir y una llave de nombre para detectar duplicados.
-- 2) Bitácora de importaciones (product_imports).
-- 3) erp_import_products: actualiza por SKU (nunca duplica). Lo que viene de SPS reemplaza; lo deducido del nombre
--    y lo que se captura en MAYA (material, acabado, espesor, medidas, color, mínimo, notas) solo llena vacíos.
-- 4) erp_product_stock: existencia por producto calculada desde las placas y la bitácora de movimientos.
--    No hay «activo/inactivo» manual: el estado sale de la existencia (con existencia, por resurtir, sin existencia).

-- ---------------------------------------------------------------------------
-- 1) Bitácora de importaciones
-- ---------------------------------------------------------------------------
create table if not exists public.product_imports (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'sps' check (source in ('sps')),
  report text check (report in ('lista', 'completo')),
  file_name text check (char_length(file_name) <= 200),
  rows_total integer not null default 0 check (rows_total >= 0),
  inserted integer not null default 0 check (inserted >= 0),
  updated integer not null default 0 check (updated >= 0),
  unchanged integer not null default 0 check (unchanged >= 0),
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists product_imports_created_idx on public.product_imports (created_at desc);
alter table public.product_imports enable row level security;
create policy product_imports_select on public.product_imports for select to authenticated using (
  (select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage'))
);
grant select on public.product_imports to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Productos: columnas nuevas
-- ---------------------------------------------------------------------------
alter table public.products
  add column if not exists collection text check (char_length(collection) <= 80),
  add column if not exists aliases text[] not null default '{}' check (cardinality(aliases) <= 10),
  add column if not exists sps_supplier_name text check (char_length(sps_supplier_name) <= 200),
  add column if not exists source text not null default 'manual' check (source in ('manual', 'sps')),
  add column if not exists last_import_id uuid references public.product_imports (id),
  -- Si se define, el producto se debe resurtir: avisa cuando lo disponible llega a este mínimo (en su unidad).
  add column if not exists reorder_min_qty numeric(14, 4) check (reorder_min_qty > 0),
  add column if not exists name_key text generated always as (lower(regexp_replace(name, '[^[:alnum:]]', '', 'g'))) stored;

create index if not exists products_name_key_idx on public.products (name_key);
create index if not exists products_last_import_idx on public.products (last_import_id);
create index if not exists products_collection_idx on public.products (collection);

-- ---------------------------------------------------------------------------
-- 3) Tiempo real: una importación no manda cientos de avisos; manda uno solo (product_imports)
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
    when tg_table_name = 'stock_unit_costs' then 'erp:costs'
    else 'erp:inventory' end;
begin
  if tg_table_name = 'products' and current_setting('maya.erp_bulk', true) = 'on' then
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

drop trigger if exists product_imports_realtime on public.product_imports;
create trigger product_imports_realtime after update on public.product_imports
  for each row execute function private.erp_broadcast_inventory();

-- ---------------------------------------------------------------------------
-- 4) Importación por SKU
-- ---------------------------------------------------------------------------
create or replace function public.erp_import_products(p_file_name text, p_report text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_total integer;
  v_inserted integer := 0;
  v_updated integer := 0;
begin
  if not (select private.has_permission('erp.catalog.manage')) then
    raise exception 'No tienes permiso para importar el catálogo.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'El archivo no trae productos.' using errcode = '22023';
  end if;
  v_total := jsonb_array_length(p_rows);
  if v_total = 0 or v_total > 5000 then
    raise exception 'Se pueden importar de 1 a 5,000 productos a la vez.' using errcode = '22023';
  end if;
  if (select count(distinct r ->> 'sku') from jsonb_array_elements(p_rows) r) <> v_total then
    raise exception 'Hay SKU repetidos en el archivo.' using errcode = '23505';
  end if;

  perform set_config('maya.erp_bulk', 'on', true);

  insert into public.product_imports (report, file_name, rows_total, created_by)
  values (p_report, left(p_file_name, 200), v_total, (select auth.uid()))
  returning id into v_id;

  with incoming as (
    select
      trim(r.sku) as sku,
      trim(r.name) as name,
      coalesce(r.aliases, '{}') as aliases,
      r.product_type, r.stock_kind, r.unit_code,
      nullif(trim(r.category), '') as category,
      nullif(trim(r.material), '') as material,
      nullif(trim(r.collection), '') as collection,
      nullif(trim(r.finish), '') as finish,
      nullif(trim(r.origin), '') as origin,
      r.thickness_mm, r.default_length_cm, r.default_width_cm,
      nullif(trim(r.color), '') as color,
      nullif(trim(r.sps_supplier_name), '') as sps_supplier_name,
      r.reorder_min_qty,
      nullif(trim(r.notes), '') as notes
    from jsonb_to_recordset(p_rows) as r(
      sku text, name text, aliases text[], product_type text, stock_kind text, unit_code text, category text, material text,
      collection text, finish text, origin text, thickness_mm numeric, default_length_cm numeric, default_width_cm numeric,
      color text, sps_supplier_name text, reorder_min_qty numeric, notes text
    )
  ),
  written as (
    insert into public.products as p (
      sku, name, aliases, product_type, stock_kind, unit_code, category, material, collection, finish, origin, thickness_mm,
      default_length_cm, default_width_cm, color, sps_supplier_name, reorder_min_qty, notes, source, last_import_id
    )
    select sku, name, aliases, product_type, stock_kind, unit_code, category, material, collection, finish, origin, thickness_mm,
           default_length_cm, default_width_cm, color, sps_supplier_name, reorder_min_qty, notes, 'sps', v_id
    from incoming
    on conflict (sku) do update set
      name = excluded.name,
      aliases = case when cardinality(excluded.aliases) > 0 then excluded.aliases else p.aliases end,
      product_type = excluded.product_type,
      stock_kind = excluded.stock_kind,
      category = coalesce(excluded.category, p.category),
      collection = coalesce(excluded.collection, p.collection),
      origin = coalesce(excluded.origin, p.origin),
      sps_supplier_name = coalesce(excluded.sps_supplier_name, p.sps_supplier_name),
      material = coalesce(p.material, excluded.material),
      finish = coalesce(p.finish, excluded.finish),
      thickness_mm = coalesce(p.thickness_mm, excluded.thickness_mm),
      default_length_cm = coalesce(p.default_length_cm, excluded.default_length_cm),
      default_width_cm = coalesce(p.default_width_cm, excluded.default_width_cm),
      color = coalesce(p.color, excluded.color),
      reorder_min_qty = coalesce(p.reorder_min_qty, excluded.reorder_min_qty),
      notes = coalesce(p.notes, excluded.notes),
      source = 'sps',
      last_import_id = v_id
    -- Solo se toca la fila si algo cambia de verdad (así la bitácora de auditoría no se llena de nada).
    where (p.name, p.aliases, p.product_type, p.stock_kind, p.category, p.collection, p.origin, p.sps_supplier_name,
           p.material, p.finish, p.thickness_mm, p.default_length_cm, p.default_width_cm, p.color, p.reorder_min_qty, p.notes)
      is distinct from
          (excluded.name, case when cardinality(excluded.aliases) > 0 then excluded.aliases else p.aliases end,
           excluded.product_type, excluded.stock_kind, coalesce(excluded.category, p.category),
           coalesce(excluded.collection, p.collection), coalesce(excluded.origin, p.origin),
           coalesce(excluded.sps_supplier_name, p.sps_supplier_name), coalesce(p.material, excluded.material),
           coalesce(p.finish, excluded.finish), coalesce(p.thickness_mm, excluded.thickness_mm),
           coalesce(p.default_length_cm, excluded.default_length_cm), coalesce(p.default_width_cm, excluded.default_width_cm),
           coalesce(p.color, excluded.color), coalesce(p.reorder_min_qty, excluded.reorder_min_qty), coalesce(p.notes, excluded.notes))
    returning (xmax = 0) as is_new
  )
  select count(*) filter (where is_new), count(*) filter (where not is_new) into v_inserted, v_updated from written;

  update public.product_imports
  set inserted = v_inserted, updated = v_updated, unchanged = v_total - v_inserted - v_updated
  where id = v_id;

  return jsonb_build_object('import_id', v_id, 'inserted', v_inserted, 'updated', v_updated, 'unchanged', v_total - v_inserted - v_updated);
end;
$$;
revoke all on function public.erp_import_products(text, text, jsonb) from public, anon;
grant execute on function public.erp_import_products(text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Existencia por producto (desde placas y bitácora; nadie la edita)
-- ---------------------------------------------------------------------------
create or replace function public.erp_product_stock()
returns table (
  product_id uuid,
  units_available integer,
  qty_available numeric,
  units_reserved integer,
  qty_reserved numeric,
  last_movement_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with on_hand as (
    select su.product_id, su.status,
           coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0) as qty,
           (select max(m.occurred_at) from public.inventory_movements m where m.stock_unit_id = su.id) as last_at
    from public.stock_units su
    where su.status in ('disponible', 'apartada', 'asignada')
  )
  select o.product_id,
         (count(*) filter (where o.status = 'disponible' and o.qty > 0))::integer,
         coalesce(sum(o.qty) filter (where o.status = 'disponible'), 0)::numeric(14, 4),
         (count(*) filter (where o.status in ('apartada', 'asignada') and o.qty > 0))::integer,
         coalesce(sum(o.qty) filter (where o.status in ('apartada', 'asignada')), 0)::numeric(14, 4),
         max(o.last_at)
  from on_hand o
  where (select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage'))
     or (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage'))
  group by o.product_id;
$$;
revoke all on function public.erp_product_stock() from public, anon;
grant execute on function public.erp_product_stock() to authenticated;
