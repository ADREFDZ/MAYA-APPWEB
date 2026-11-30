-- ERP · Fase 3 (parte 1): proveedores, órdenes de compra y Supplier Invoice / Packing List (SIPL) con placas en
-- tránsito y recepción (ADR-046, 29 nov 2026). Se corre a mano después de 20261128140000. Solo agrega; no borra datos.
--
-- Revisado en SPS en solo lectura: Purchase Orders (lista y vPO 1598), Supplier Invoices (lista y SIPL 1447B).
--   · OC: número consecutivo (1598), proveedor, condiciones en texto («70% Advance - 30% Upon Shipping Notice»),
--     ubicación de compra y destino, moneda y tipo de cambio, referencia del cliente (pedido de venta), líneas con
--     cantidad, recibido, saldo y costo; estado Pendiente → % surtido → Cerrada.
--   · SIPL: folio = número de OC y, si hay más de una, una letra (1526, 1526B). Fechas de embarque (B/L), factura,
--     vencimiento y ETA; método (marítimo…), Incoterm (FOB), contenedor, estado del viaje (Not Received, Ready to
--     ship, On the water, At Port, Customs Hold, On the Rail, On the Road). Renglones con cantidad facturada,
--     del packing list y recibida; cada placa con serie SIPL-n, código de barras MSI#####, bloque, bundle, número
--     del proveedor y medidas del packing list. Cargos extra (muestras, racks).
--   · Pasos de SPS: 1 captura del packing list → 2 pre-recepción (etiquetas) → 3 recibir inventario → 4 pagos.
-- Decisión de Adrian (29 nov): Compras arma y aprueba sus propias OC (sin aprobación de Dirección).
-- El costo aterrizado (reparto de fletes y aduana) y los pagos a proveedores van en la parte 2: aquí cada placa nace
-- con su costo FOB (capa «fob», por unidad del producto) en la moneda de la SIPL al recibirse; antes de recibir el costo
-- vive en el renglón de la SIPL (las capas de costo no se borran, y una placa capturada por error sí se puede quitar).

-- ---------------------------------------------------------------------------
-- 1) Proveedores: la misma cuenta (un tercero con roles), con datos de proveedor
-- ---------------------------------------------------------------------------
alter table public.accounts
  add column if not exists supplier_kind text check (supplier_kind in ('mercancia', 'servicios')),
  add column if not exists supplier_terms_text text check (char_length(supplier_terms_text) <= 200),
  add column if not exists lead_time_days int check (lead_time_days between 0 and 730),
  add column if not exists supplier_country text check (char_length(supplier_country) <= 80);
comment on column public.accounts.supplier_kind is 'mercancia = Inventory Supplier de SPS (sus compras entran al inventario); servicios = Vendor (fletes, aduana, gastos).';

-- ---------------------------------------------------------------------------
-- 2) Órdenes de compra
-- ---------------------------------------------------------------------------
-- OC numérica como SPS. Mientras son pruebas arranca en 9001 (igual que pedidos); en el corte se pone el número real de SPS.
update public.document_series set name = 'Orden de compra (numérica, como SPS)', next_number = greatest(next_number, 9001), updated_at = now()
 where doc_type = 'orden_compra';
insert into public.document_series (doc_type, name, prefix, next_number, padding)
values ('codigo_barras', 'Código de barras de placa (MSI + número, como SPS)', 'MSI', 900001, 1)
on conflict (doc_type) do nothing;

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  supplier_id uuid not null references public.accounts (id),
  status text not null default 'borrador' check (status in ('borrador', 'emitida', 'parcial', 'recibida', 'cerrada', 'cancelada')),
  currency_code char(3) not null references public.currencies (code),
  exchange_rate numeric(18, 6) check (exchange_rate > 0),
  tax_code text not null default 'IVA16' references public.tax_rates (code),
  payment_terms_text text check (char_length(payment_terms_text) <= 200),
  purchase_warehouse_id uuid references public.warehouses (id),
  ship_to_warehouse_id uuid references public.warehouses (id),
  sales_order_id uuid references public.sales_orders (id),
  supplier_so text check (char_length(supplier_so) <= 80),
  requested_ship_date date,
  notes text check (char_length(notes) <= 2000),
  internal_notes text check (char_length(internal_notes) <= 2000),
  subtotal numeric(18, 2) not null default 0,
  tax_total numeric(18, 2) not null default 0,
  total numeric(18, 2) not null default 0,
  issued_at timestamptz,
  issued_by uuid references public.profiles (id),
  closed_at timestamptz,
  closed_by uuid references public.profiles (id),
  close_reason text check (char_length(close_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists purchase_orders_supplier_idx on public.purchase_orders (supplier_id);
create index if not exists purchase_orders_status_idx on public.purchase_orders (status, updated_at desc);
create index if not exists purchase_orders_sales_order_idx on public.purchase_orders (sales_order_id);
create index if not exists purchase_orders_currency_idx on public.purchase_orders (currency_code);
create index if not exists purchase_orders_tax_idx on public.purchase_orders (tax_code);
create index if not exists purchase_orders_pwh_idx on public.purchase_orders (purchase_warehouse_id);
create index if not exists purchase_orders_swh_idx on public.purchase_orders (ship_to_warehouse_id);
create index if not exists purchase_orders_issued_by_idx on public.purchase_orders (issued_by);
create index if not exists purchase_orders_closed_by_idx on public.purchase_orders (closed_by);
create index if not exists purchase_orders_created_by_idx on public.purchase_orders (created_by);

create table if not exists public.purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders (id),
  position int not null default 0,
  line_kind text not null default 'producto' check (line_kind in ('producto', 'cargo')),
  product_id uuid references public.products (id),
  description text not null check (char_length(trim(description)) between 1 and 300),
  unit_code text not null references public.units_of_measure (code),
  qty numeric(14, 4) not null check (qty > 0),
  unit_cost numeric(18, 4) not null check (unit_cost >= 0),
  line_total numeric(18, 2) not null default 0,
  sales_order_line_id uuid references public.sales_order_lines (id),
  eta date,
  notes text check (char_length(notes) <= 500)
);
create index if not exists purchase_order_lines_po_idx on public.purchase_order_lines (po_id, position);
create index if not exists purchase_order_lines_product_idx on public.purchase_order_lines (product_id);
create index if not exists purchase_order_lines_unit_idx on public.purchase_order_lines (unit_code);
create index if not exists purchase_order_lines_sol_idx on public.purchase_order_lines (sales_order_line_id);

-- ---------------------------------------------------------------------------
-- 3) Supplier Invoice / Packing List (SIPL)
-- ---------------------------------------------------------------------------
create table if not exists public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  po_id uuid not null references public.purchase_orders (id),
  supplier_id uuid not null references public.accounts (id),
  status text not null default 'capturada' check (status in ('capturada', 'recibida', 'cancelada')),
  transit_status text not null default 'no_enviado' check (transit_status in ('no_enviado', 'listo', 'en_el_mar', 'en_puerto', 'retenido_aduana', 'en_tren', 'en_camino')),
  invoice_number text check (char_length(invoice_number) <= 80),
  invoice_date date,
  bl_date date,
  due_date date,
  eta date,
  payment_terms_text text check (char_length(payment_terms_text) <= 200),
  shipment_method text check (shipment_method in ('maritimo', 'terrestre', 'aereo', 'ferroviario')),
  shipment_terms text check (shipment_terms in ('FOB', 'CIF', 'CFR', 'EXW', 'FCA', 'DAP', 'DDP', 'otro')),
  container_number text check (char_length(container_number) <= 40),
  freight_forwarder text check (char_length(freight_forwarder) <= 120),
  currency_code char(3) not null references public.currencies (code),
  exchange_rate numeric(18, 6) check (exchange_rate > 0),
  warehouse_id uuid references public.warehouses (id),
  subtotal numeric(18, 2) not null default 0,
  total numeric(18, 2) not null default 0,
  notes text check (char_length(notes) <= 2000),
  internal_notes text check (char_length(internal_notes) <= 2000),
  received_on date,
  received_at timestamptz,
  received_by uuid references public.profiles (id),
  cancelled_at timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id),
  updated_at timestamptz not null default now()
);
create index if not exists supplier_invoices_po_idx on public.supplier_invoices (po_id);
create index if not exists supplier_invoices_supplier_idx on public.supplier_invoices (supplier_id);
create index if not exists supplier_invoices_status_idx on public.supplier_invoices (status, transit_status);
create index if not exists supplier_invoices_currency_idx on public.supplier_invoices (currency_code);
create index if not exists supplier_invoices_wh_idx on public.supplier_invoices (warehouse_id);
create index if not exists supplier_invoices_received_by_idx on public.supplier_invoices (received_by);
create index if not exists supplier_invoices_created_by_idx on public.supplier_invoices (created_by);

create table if not exists public.supplier_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  sipl_id uuid not null references public.supplier_invoices (id),
  po_line_id uuid references public.purchase_order_lines (id),
  position int not null default 0,
  line_kind text not null default 'producto' check (line_kind in ('producto', 'cargo')),
  product_id uuid references public.products (id),
  description text not null check (char_length(trim(description)) between 1 and 300),
  unit_code text not null references public.units_of_measure (code),
  billed_qty numeric(14, 4) not null check (billed_qty >= 0),
  unit_cost numeric(18, 4) not null check (unit_cost >= 0),
  line_total numeric(18, 2) not null default 0
);
create index if not exists supplier_invoice_lines_sipl_idx on public.supplier_invoice_lines (sipl_id, position);
create index if not exists supplier_invoice_lines_po_line_idx on public.supplier_invoice_lines (po_line_id);
create index if not exists supplier_invoice_lines_product_idx on public.supplier_invoice_lines (product_id);
create index if not exists supplier_invoice_lines_unit_idx on public.supplier_invoice_lines (unit_code);

-- La placa sabe de qué renglón de SIPL nació (origen «sipl»).
alter table public.stock_units add column if not exists supplier_invoice_line_id uuid references public.supplier_invoice_lines (id);
alter table public.stock_units drop constraint if exists stock_units_source_check;
alter table public.stock_units add constraint stock_units_source_check check (source = any (array['manual', 'sps', 'sipl']));
create index if not exists stock_units_sipl_line_idx on public.stock_units (supplier_invoice_line_id);

create or replace trigger purchase_orders_audit after insert or update or delete on public.purchase_orders for each row execute function private.audit_row();
create or replace trigger purchase_order_lines_audit after insert or update or delete on public.purchase_order_lines for each row execute function private.audit_row();
create or replace trigger supplier_invoices_audit after insert or update or delete on public.supplier_invoices for each row execute function private.audit_row();
create or replace trigger supplier_invoice_lines_audit after insert or update or delete on public.supplier_invoice_lines for each row execute function private.audit_row();

-- Lectura: Compras (erp.purchasing.*), Almacén que recibe (erp.inventory.manage) y quien ve costos aterrizados.
create or replace function private.can_read_purchasing()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.purchasing.read')) or (select private.has_permission('erp.purchasing.manage'))
      or (select private.has_permission('erp.purchasing.approve')) or (select private.has_permission('erp.inventory.manage'))
      or (select private.has_permission('erp.landed_cost.manage'));
$$;
revoke all on function private.can_read_purchasing() from public, anon;
grant execute on function private.can_read_purchasing() to authenticated;

alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;
alter table public.supplier_invoices enable row level security;
alter table public.supplier_invoice_lines enable row level security;
create policy purchase_orders_select on public.purchase_orders for select to authenticated using ((select private.can_read_purchasing()));
create policy purchase_order_lines_select on public.purchase_order_lines for select to authenticated using ((select private.can_read_purchasing()));
create policy supplier_invoices_select on public.supplier_invoices for select to authenticated using ((select private.can_read_purchasing()));
create policy supplier_invoice_lines_select on public.supplier_invoice_lines for select to authenticated using ((select private.can_read_purchasing()));
grant select on public.purchase_orders, public.purchase_order_lines, public.supplier_invoices, public.supplier_invoice_lines to authenticated;

-- Compras ve a sus proveedores (las cuentas marcadas como proveedor) aunque no vea clientes.
drop policy if exists accounts_select on public.accounts;
create policy accounts_select on public.accounts for select to authenticated using (
  (select private.has_permission('crm.accounts.read_all'))
  or ((owner_id = (select auth.uid()) or secondary_owner_id = (select auth.uid())) and (select private.has_permission('crm.accounts.read_own')))
  or ((select private.has_permission('erp.deliveries.manage')) and exists (select 1 from public.sales_orders o where o.account_id = accounts.id))
  or (is_supplier and (select private.can_read_purchasing()))
);

-- ---------------------------------------------------------------------------
-- 4) Funciones de OC
-- ---------------------------------------------------------------------------
create or replace function private.erp_po_recalc(p_po uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_rate numeric;
begin
  update public.purchase_order_lines set line_total = round(qty * unit_cost, 2) where po_id = p_po;
  select t.rate into v_rate from public.purchase_orders o join public.tax_rates t on t.code = o.tax_code where o.id = p_po;
  update public.purchase_orders o set
    subtotal = s.sub, tax_total = round(s.sub * coalesce(v_rate, 0), 2), total = s.sub + round(s.sub * coalesce(v_rate, 0), 2),
    updated_at = now(), updated_by = auth.uid()
  from (select coalesce(sum(line_total), 0) sub from public.purchase_order_lines where po_id = p_po) s
  where o.id = p_po;
end $$;
revoke all on function private.erp_po_recalc(uuid) from public, anon, authenticated;

-- Crear o guardar una OC en borrador. p: supplier_id, currency_code, exchange_rate?, tax_code?, payment_terms_text?,
-- purchase_warehouse_id?, ship_to_warehouse_id?, sales_order_id?, supplier_so?, requested_ship_date?, notes?,
-- internal_notes?, lines [{line_kind?, product_id?, description, unit_code, qty, unit_cost, sales_order_line_id?, eta?, notes?}]
create or replace function public.erp_po_save(p_po uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_po;
  v_status text;
  v_supplier uuid := nullif(p ->> 'supplier_id', '')::uuid;
  v_l jsonb;
  v_pos int := 0;
  v_wh uuid;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then
    raise exception 'Las órdenes de compra las maneja Compras.' using errcode = '42501';
  end if;
  if v_supplier is null or not exists (select 1 from public.accounts where id = v_supplier and is_supplier and is_active) then
    raise exception 'Elige un proveedor activo.' using errcode = '23514';
  end if;
  if coalesce(p ->> 'currency_code', '') not in (select code from public.currencies where is_active) then
    raise exception 'Moneda inválida.' using errcode = '23514';
  end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) = 0 then
    raise exception 'Agrega al menos un renglón.' using errcode = '23514';
  end if;
  select id into v_wh from public.warehouses where is_active and holds_stock order by code limit 1;

  if v_id is null then
    insert into public.purchase_orders (folio, supplier_id, currency_code, created_by, updated_by)
    values (private.next_number('orden_compra')::text, v_supplier, p ->> 'currency_code', auth.uid(), auth.uid())
    returning id into v_id;
  else
    select status into v_status from public.purchase_orders where id = v_id for update;
    if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
    if v_status <> 'borrador' then raise exception 'La OC ya se emitió: no se editan sus renglones.' using errcode = '23514'; end if;
  end if;

  update public.purchase_orders set
    supplier_id = v_supplier,
    currency_code = p ->> 'currency_code',
    exchange_rate = case when p ->> 'currency_code' = 'MXN' then null else nullif(p ->> 'exchange_rate', '')::numeric end,
    tax_code = coalesce(nullif(p ->> 'tax_code', ''), 'IVA16'),
    payment_terms_text = left(nullif(trim(p ->> 'payment_terms_text'), ''), 200),
    purchase_warehouse_id = coalesce(nullif(p ->> 'purchase_warehouse_id', '')::uuid, v_wh),
    ship_to_warehouse_id = coalesce(nullif(p ->> 'ship_to_warehouse_id', '')::uuid, v_wh),
    sales_order_id = nullif(p ->> 'sales_order_id', '')::uuid,
    supplier_so = left(nullif(trim(p ->> 'supplier_so'), ''), 80),
    requested_ship_date = nullif(p ->> 'requested_ship_date', '')::date,
    notes = left(nullif(trim(p ->> 'notes'), ''), 2000),
    internal_notes = left(nullif(trim(p ->> 'internal_notes'), ''), 2000)
  where id = v_id;

  delete from public.purchase_order_lines where po_id = v_id; -- solo en borrador: aún no hay nada ligado
  for v_l in select * from jsonb_array_elements(p -> 'lines') loop
    v_pos := v_pos + 10;
    if coalesce((v_l ->> 'qty')::numeric, 0) <= 0 then raise exception 'Cada renglón necesita cantidad mayor a 0.' using errcode = '23514'; end if;
    if coalesce((v_l ->> 'unit_cost')::numeric, -1) < 0 then raise exception 'El costo no puede ser negativo.' using errcode = '23514'; end if;
    insert into public.purchase_order_lines (po_id, position, line_kind, product_id, description, unit_code, qty, unit_cost, sales_order_line_id, eta, notes)
    values (v_id, v_pos, coalesce(nullif(v_l ->> 'line_kind', ''), case when nullif(v_l ->> 'product_id', '') is null then 'cargo' else 'producto' end),
            nullif(v_l ->> 'product_id', '')::uuid, left(trim(v_l ->> 'description'), 300), v_l ->> 'unit_code',
            (v_l ->> 'qty')::numeric, (v_l ->> 'unit_cost')::numeric, nullif(v_l ->> 'sales_order_line_id', '')::uuid,
            nullif(v_l ->> 'eta', '')::date, left(nullif(trim(v_l ->> 'notes'), ''), 500));
  end loop;
  perform private.erp_po_recalc(v_id);
  return v_id;
end $$;

-- Emitir (Compras la aprueba al emitirla, decisión de Adrian).
create or replace function public.erp_po_issue(p_po uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las órdenes de compra las maneja Compras.' using errcode = '42501'; end if;
  select status into v_status from public.purchase_orders where id = p_po for update;
  if v_status is distinct from 'borrador' then raise exception 'Solo se emite una OC en borrador.' using errcode = '23514'; end if;
  update public.purchase_orders set status = 'emitida', issued_at = now(), issued_by = auth.uid(), updated_at = now() where id = p_po;
end $$;

-- Cerrar (Close P.O.) o cancelar. Cancelar solo sin SIPL vigente.
create or replace function public.erp_po_close(p_po uuid, p_cancel boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las órdenes de compra las maneja Compras.' using errcode = '42501'; end if;
  select status into v_status from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
  if v_status in ('cerrada', 'cancelada') then raise exception 'La OC ya está %.', v_status using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  if p_cancel then
    if exists (select 1 from public.supplier_invoices where po_id = p_po and status <> 'cancelada') then
      raise exception 'La OC ya tiene SIPL: ciérrala en lugar de cancelarla.' using errcode = '23514';
    end if;
  elsif exists (select 1 from public.supplier_invoices where po_id = p_po and status = 'capturada') then
    raise exception 'Hay una SIPL sin recibir: recíbela o cancélala antes de cerrar la OC.' using errcode = '23514';
  end if;
  update public.purchase_orders set status = case when p_cancel then 'cancelada' else 'cerrada' end, closed_at = now(), closed_by = auth.uid(),
         close_reason = left(trim(p_reason), 500), updated_at = now()
   where id = p_po;
end $$;

-- ---------------------------------------------------------------------------
-- 5) Funciones de SIPL
-- ---------------------------------------------------------------------------
create or replace function private.erp_sipl_recalc(p_sipl uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.supplier_invoice_lines set line_total = round(billed_qty * unit_cost, 2) where sipl_id = p_sipl;
  update public.supplier_invoices s set subtotal = x.sub, total = x.sub, updated_at = now()
    from (select coalesce(sum(line_total), 0) sub from public.supplier_invoice_lines where sipl_id = p_sipl) x
   where s.id = p_sipl;
end $$;
revoke all on function private.erp_sipl_recalc(uuid) from public, anon, authenticated;

-- Crear la SIPL desde una OC emitida. Folio: la primera = número de OC; las siguientes, con letra (B, C…).
-- p: invoice_number?, invoice_date?, bl_date?, due_date?, eta?, shipment_method?, shipment_terms?, container_number?,
--    freight_forwarder?, transit_status?, exchange_rate?, notes?,
--    lines [{po_line_id?, description?, unit_code?, billed_qty, unit_cost}] (sin po_line_id = cargo extra)
create or replace function public.erp_sipl_create(p_po uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_po public.purchase_orders;
  v_n int;
  v_folio text;
  v_id uuid;
  v_l jsonb;
  v_pl public.purchase_order_lines;
  v_pos int := 0;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las SIPL las captura Compras.' using errcode = '42501'; end if;
  select * into v_po from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
  if v_po.status not in ('emitida', 'parcial') then raise exception 'Primero emite la OC (está «%»).', v_po.status using errcode = '23514'; end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) = 0 then raise exception 'Agrega al menos un renglón.' using errcode = '23514'; end if;
  select count(*) into v_n from public.supplier_invoices where po_id = p_po;
  v_folio := v_po.folio || case when v_n = 0 then '' else chr(65 + v_n) end; -- 1526, 1526B, 1526C…
  if coalesce(p ->> 'transit_status', 'no_enviado') not in ('no_enviado', 'listo', 'en_el_mar', 'en_puerto', 'retenido_aduana', 'en_tren', 'en_camino') then
    raise exception 'Estado del viaje inválido.' using errcode = '23514';
  end if;

  insert into public.supplier_invoices (folio, po_id, supplier_id, transit_status, invoice_number, invoice_date, bl_date, due_date, eta,
                                        payment_terms_text, shipment_method, shipment_terms, container_number, freight_forwarder,
                                        currency_code, exchange_rate, warehouse_id, notes)
  values (v_folio, p_po, v_po.supplier_id, coalesce(nullif(p ->> 'transit_status', ''), 'no_enviado'),
          left(nullif(trim(p ->> 'invoice_number'), ''), 80), nullif(p ->> 'invoice_date', '')::date, nullif(p ->> 'bl_date', '')::date,
          nullif(p ->> 'due_date', '')::date, nullif(p ->> 'eta', '')::date, v_po.payment_terms_text,
          nullif(p ->> 'shipment_method', ''), nullif(p ->> 'shipment_terms', ''), left(nullif(trim(p ->> 'container_number'), ''), 40),
          left(nullif(trim(p ->> 'freight_forwarder'), ''), 120), v_po.currency_code,
          case when v_po.currency_code = 'MXN' then null else coalesce(nullif(p ->> 'exchange_rate', '')::numeric, v_po.exchange_rate) end,
          v_po.ship_to_warehouse_id, left(nullif(trim(p ->> 'notes'), ''), 2000))
  returning id into v_id;

  for v_l in select * from jsonb_array_elements(p -> 'lines') loop
    v_pos := v_pos + 10;
    if nullif(v_l ->> 'po_line_id', '') is not null then
      select * into v_pl from public.purchase_order_lines where id = (v_l ->> 'po_line_id')::uuid and po_id = p_po;
      if not found then raise exception 'Un renglón no es de esta OC.' using errcode = '23514'; end if;
      insert into public.supplier_invoice_lines (sipl_id, po_line_id, position, line_kind, product_id, description, unit_code, billed_qty, unit_cost)
      values (v_id, v_pl.id, v_pos, v_pl.line_kind, v_pl.product_id, v_pl.description, v_pl.unit_code,
              coalesce((v_l ->> 'billed_qty')::numeric, 0), coalesce(nullif(v_l ->> 'unit_cost', '')::numeric, v_pl.unit_cost));
    else
      if nullif(trim(v_l ->> 'description'), '') is null then raise exception 'Describe el cargo extra.' using errcode = '23514'; end if;
      insert into public.supplier_invoice_lines (sipl_id, position, line_kind, description, unit_code, billed_qty, unit_cost)
      values (v_id, v_pos, 'cargo', left(trim(v_l ->> 'description'), 300), coalesce(nullif(v_l ->> 'unit_code', ''), 'PZA'),
              coalesce((v_l ->> 'billed_qty')::numeric, 1), coalesce((v_l ->> 'unit_cost')::numeric, 0));
    end if;
  end loop;
  perform private.erp_sipl_recalc(v_id);
  update public.purchase_orders set updated_at = now() where id = p_po;
  return v_id;
end $$;

-- Datos del embarque (se pueden cambiar mientras no se recibe): estado del viaje, ETA, contenedor, fechas…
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
  update public.supplier_invoices set
    transit_status = case when p ? 'transit_status' then p ->> 'transit_status' else transit_status end,
    invoice_number = case when p ? 'invoice_number' then left(nullif(trim(p ->> 'invoice_number'), ''), 80) else invoice_number end,
    invoice_date = case when p ? 'invoice_date' then nullif(p ->> 'invoice_date', '')::date else invoice_date end,
    bl_date = case when p ? 'bl_date' then nullif(p ->> 'bl_date', '')::date else bl_date end,
    due_date = case when p ? 'due_date' then nullif(p ->> 'due_date', '')::date else due_date end,
    eta = case when p ? 'eta' then nullif(p ->> 'eta', '')::date else eta end,
    shipment_method = case when p ? 'shipment_method' then nullif(p ->> 'shipment_method', '') else shipment_method end,
    shipment_terms = case when p ? 'shipment_terms' then nullif(p ->> 'shipment_terms', '') else shipment_terms end,
    container_number = case when p ? 'container_number' then left(nullif(trim(p ->> 'container_number'), ''), 40) else container_number end,
    freight_forwarder = case when p ? 'freight_forwarder' then left(nullif(trim(p ->> 'freight_forwarder'), ''), 120) else freight_forwarder end,
    exchange_rate = case when p ? 'exchange_rate' and currency_code <> 'MXN' then nullif(p ->> 'exchange_rate', '')::numeric else exchange_rate end,
    notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 2000) else notes end,
    internal_notes = case when p ? 'internal_notes' then left(nullif(trim(p ->> 'internal_notes'), ''), 2000) else internal_notes end,
    updated_at = now()
  where id = p_sipl;
end $$;

-- Capturar el packing list: placas en tránsito de un renglón. Serie = folio SIPL-n; código MSI + consecutivo.
-- p_slabs: [{block?, bundle?, supplier_ref?, supplier_barcode?, length_cm?, width_cm?, thickness_mm?, qty?}]
create or replace function public.erp_sipl_add_slabs(p_line uuid, p_slabs jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_line public.supplier_invoice_lines;
  v_s public.supplier_invoices;
  v_unit_code text;
  v_n int;
  v_e jsonb;
  v_id uuid;
  v_len numeric; v_wid numeric; v_qty numeric;
  v_count int := 0;
begin
  if not ((select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.inventory.manage'))) then
    raise exception 'El packing list lo captura Compras o Almacén.' using errcode = '42501';
  end if;
  select * into v_line from public.supplier_invoice_lines where id = p_line;
  if not found then raise exception 'El renglón no existe.' using errcode = '23503'; end if;
  if v_line.product_id is null then raise exception 'Los cargos extra no llevan placas.' using errcode = '23514'; end if;
  select * into v_s from public.supplier_invoices where id = v_line.sipl_id for update;
  if v_s.status <> 'capturada' then raise exception 'La SIPL ya está %.', v_s.status using errcode = '23514'; end if;
  if jsonb_array_length(coalesce(p_slabs, '[]'::jsonb)) = 0 then raise exception 'Agrega al menos una placa.' using errcode = '23514'; end if;
  select unit_code into v_unit_code from public.products where id = v_line.product_id;
  -- Siguiente consecutivo de la SIPL (1447B-1, 1447B-2…).
  select coalesce(max(nullif(substring(su.serial from '-([0-9]+)$'), '')::int), 0) into v_n
    from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id
   where l.sipl_id = v_s.id;

  for v_e in select * from jsonb_array_elements(p_slabs) loop
    v_len := nullif(v_e ->> 'length_cm', '')::numeric;
    v_wid := nullif(v_e ->> 'width_cm', '')::numeric;
    v_qty := nullif(v_e ->> 'qty', '')::numeric;
    if v_unit_code = 'M2' then
      if v_len is null or v_wid is null or v_len <= 0 or v_wid <= 0 then raise exception 'Cada placa necesita largo y ancho.' using errcode = '23514'; end if;
      v_qty := round(v_len * v_wid / 10000.0, 4);
    elsif v_qty is null or v_qty <= 0 then
      raise exception 'Cada lote necesita cantidad.' using errcode = '23514';
    end if;
    v_n := v_n + 1;
    insert into public.stock_units (serial, barcode, product_id, warehouse_id, length_cm, width_cm, block, bundle, supplier_id, supplier_ref, supplier_barcode,
                                    logistics_status, condition_status, status, supplier_invoice_line_id, source, created_by, updated_by)
    values (v_s.folio || '-' || v_n, 'MSI' || private.next_number('codigo_barras'), v_line.product_id, null, v_len, v_wid,
            left(nullif(trim(v_e ->> 'block'), ''), 60), left(nullif(trim(v_e ->> 'bundle'), ''), 60), v_s.supplier_id,
            left(nullif(trim(v_e ->> 'supplier_ref'), ''), 60), left(nullif(trim(v_e ->> 'supplier_barcode'), ''), 80),
            'en_transito', 'pendiente_inspeccion', 'disponible', v_line.id, 'sipl', auth.uid(), auth.uid())
    returning id into v_id;
    insert into public.stock_unit_measures (stock_unit_id, stage, length_cm, width_cm, thickness_mm, qty, measured_on, source)
    values (v_id, 'packing_list', v_len, v_wid, nullif(v_e ->> 'thickness_mm', '')::numeric, v_qty, coalesce(v_s.bl_date, current_date), 'packing_list');
    v_count := v_count + 1;
  end loop;
  update public.supplier_invoices set updated_at = now() where id = v_s.id;
  return v_count;
end $$;

-- Quitar una placa capturada por error (solo en tránsito, sin apartado, asignación ni movimientos).
create or replace function public.erp_sipl_remove_slab(p_unit uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_u public.stock_units; v_sipl uuid;
begin
  if not ((select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.inventory.manage'))) then
    raise exception 'El packing list lo corrige Compras o Almacén.' using errcode = '42501';
  end if;
  select * into v_u from public.stock_units where id = p_unit for update;
  if not found or v_u.supplier_invoice_line_id is null then raise exception 'La placa no es de un packing list.' using errcode = '23514'; end if;
  if v_u.logistics_status <> 'en_transito' or v_u.status <> 'disponible'
     or exists (select 1 from public.inventory_movements where stock_unit_id = p_unit)
     or exists (select 1 from public.stock_holds where stock_unit_id = p_unit)
     or exists (select 1 from public.sales_order_allocations where stock_unit_id = p_unit)
     or exists (select 1 from public.stock_unit_cost_layers where stock_unit_id = p_unit) then
    raise exception 'La placa ya tiene historia (recepción, apartado o pedido): no se quita.' using errcode = '23514';
  end if;
  select sipl_id into v_sipl from public.supplier_invoice_lines where id = v_u.supplier_invoice_line_id;
  delete from public.stock_unit_measures where stock_unit_id = p_unit;
  delete from public.stock_units where id = p_unit;
  update public.supplier_invoices set updated_at = now() where id = v_sipl;
end $$;

-- Recibir el inventario de la SIPL (Receive Inventory). Almacén. Cada placa en tránsito entra con su medida
-- recibida (si no se captura, la del packing list) y su movimiento «recepcion».
-- p: warehouse_id?, location_id?, received_on?, condition?, slabs? [{id, length_cm?, width_cm?, qty?, condition?, location_id?}]
create or replace function public.erp_sipl_receive(p_sipl uuid, p jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_s public.supplier_invoices;
  v_u record;
  v_over jsonb;
  v_wh uuid;
  v_count int := 0;
  v_po uuid;
  v_pending boolean;
begin
  if not (select private.has_permission('erp.inventory.manage')) then raise exception 'La recepción la registra Almacén.' using errcode = '42501'; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status <> 'capturada' then raise exception 'La SIPL ya está %.', v_s.status using errcode = '23514'; end if;
  v_wh := coalesce(nullif(p ->> 'warehouse_id', '')::uuid, v_s.warehouse_id);
  if v_wh is null then raise exception 'Elige el almacén que recibe.' using errcode = '23514'; end if;

  for v_u in select su.id, l.unit_cost from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id
              where l.sipl_id = p_sipl and su.logistics_status = 'en_transito' order by su.serial loop
    select e into v_over from jsonb_array_elements(coalesce(p -> 'slabs', '[]'::jsonb)) e where e ->> 'id' = v_u.id::text limit 1;
    perform public.erp_receive_stock_unit(v_u.id, jsonb_build_object(
      'warehouse_id', v_wh,
      'location_id', coalesce(v_over ->> 'location_id', p ->> 'location_id'),
      'received_on', coalesce(nullif(p ->> 'received_on', ''), current_date::text),
      'length_cm', v_over ->> 'length_cm', 'width_cm', v_over ->> 'width_cm', 'qty', v_over ->> 'qty',
      'condition', coalesce(v_over ->> 'condition', p ->> 'condition', 'buena'),
      'reference', 'SIPL ' || v_s.folio));
    if v_u.unit_cost > 0 then -- costo FOB por unidad del producto (m² o pieza), en la moneda de la SIPL
      insert into public.stock_unit_cost_layers (stock_unit_id, concept, currency_code, unit_amount, source_ref, occurred_on)
      values (v_u.id, 'fob', v_s.currency_code, v_u.unit_cost, 'SIPL ' || v_s.folio, coalesce(v_s.invoice_date, current_date));
    end if;
    v_count := v_count + 1;
  end loop;

  update public.supplier_invoices set status = 'recibida', received_on = coalesce(nullif(p ->> 'received_on', '')::date, current_date),
         received_at = now(), received_by = auth.uid(), warehouse_id = v_wh, updated_at = now()
   where id = p_sipl;

  -- Avance de la OC: recibida si cada renglón de producto ya llegó completo; si no, parcial.
  v_po := v_s.po_id;
  select exists (
    select 1 from public.purchase_order_lines pl
     where pl.po_id = v_po and pl.line_kind = 'producto'
       and pl.qty > coalesce((
         select sum(coalesce(m.qty, sl.billed_qty))
           from public.supplier_invoice_lines sl
           join public.supplier_invoices si on si.id = sl.sipl_id and si.status = 'recibida'
           left join lateral (
             select sum(coalesce(rc.qty, rc.area_m2)) qty from public.stock_units su
               join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
              where su.supplier_invoice_line_id = sl.id) m on true
          where sl.po_line_id = pl.id), 0) * 1.0001
  ) into v_pending;
  update public.purchase_orders set status = case when v_pending then 'parcial' else 'recibida' end, updated_at = now()
   where id = v_po and status in ('emitida', 'parcial');
  return v_count;
end $$;

-- Cancelar una SIPL sin recibir: se quitan sus placas en tránsito (no tienen historia).
create or replace function public.erp_sipl_cancel(p_sipl uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_s public.supplier_invoices; v_u uuid;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las SIPL las maneja Compras.' using errcode = '42501'; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status <> 'capturada' then raise exception 'La SIPL ya está %.', v_s.status using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  for v_u in select su.id from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id where l.sipl_id = p_sipl loop
    perform public.erp_sipl_remove_slab(v_u);
  end loop;
  update public.supplier_invoices set status = 'cancelada', cancelled_at = now(), cancel_reason = left(trim(p_reason), 500), updated_at = now() where id = p_sipl;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.erp_po_save(uuid, jsonb)', 'public.erp_po_issue(uuid)', 'public.erp_po_close(uuid, boolean, text)',
    'public.erp_sipl_create(uuid, jsonb)', 'public.erp_sipl_update(uuid, jsonb)', 'public.erp_sipl_add_slabs(uuid, jsonb)',
    'public.erp_sipl_remove_slab(uuid)', 'public.erp_sipl_receive(uuid, jsonb)', 'public.erp_sipl_cancel(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6) Tiempo real: «erp:purchasing:all» con los mismos permisos que las tablas.
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_purchasing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('erp:purchasing:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_purchasing() from public, anon, authenticated;
drop trigger if exists purchase_orders_realtime on public.purchase_orders;
create trigger purchase_orders_realtime after insert or update on public.purchase_orders for each row execute function private.erp_broadcast_purchasing();
drop trigger if exists supplier_invoices_realtime on public.supplier_invoices;
create trigger supplier_invoices_realtime after insert or update on public.supplier_invoices for each row execute function private.erp_broadcast_purchasing();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_purchasing_read') then
    create policy maya_realtime_erp_purchasing_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (select realtime.topic()) = 'erp:purchasing:all' and (select private.can_read_purchasing())
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7) Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_modules set status = 'pruebas', updated_at = now() where code in ('ordenes_compra', 'proveedores', 'recepcion') and status = 'pendiente';
update public.erp_modules set status = 'construccion', updated_at = now() where code in ('embarques', 'costo_aterrizado') and status = 'pendiente';
update public.erp_module_items set done = true, updated_at = now()
 where (module_code = 'ordenes_compra' and label in ('Desde pedido o para existencias', 'Moneda y condiciones'))
    or (module_code = 'embarques' and label in ('Contenedor y naviera', 'Fechas estimadas'))
    or (module_code = 'recepcion' and label in ('Lista de empaque por placa', 'Confirmación y ubicación'))
    or (module_code = 'proveedores' and label in ('Material y gastos', 'Condiciones de pago'));
update public.erp_module_items set label = 'Aprobación: Compras emite y aprueba (decisión 29 nov)', done = true, updated_at = now()
 where module_code = 'ordenes_compra' and label = 'Aprobación por monto';
