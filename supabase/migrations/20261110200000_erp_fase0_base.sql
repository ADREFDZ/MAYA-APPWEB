-- ERP · Fase 0 — Base: rol Operaciones, permisos por área, catálogos, folios, avance del ERP.
-- Solo crea y agrega; no borra nada.

-- ---------------------------------------------------------------------------
-- 1) Permisos del ERP (por área y por acción)
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description) values
  ('erp.config.manage',      'ERP: administrar catálogos (almacenes, ubicaciones, folios, condiciones, impuestos, motivos)'),
  ('erp.catalog.read',       'Catálogo: ver productos y precios de lista'),
  ('erp.catalog.manage',     'Catálogo: crear y editar productos, atributos, fotos y precios'),
  ('erp.inventory.adjust',   'Inventario: registrar ajustes y conteos (sujetos a aprobación)'),
  ('erp.inventory.approve',  'Inventario: aprobar ajustes y mermas'),
  ('erp.holds.manage',       'Inventario: apartar y liberar placas para clientes'),
  ('erp.orders.read',        'Ventas: ver cotizaciones, pedidos y salidas'),
  ('erp.discounts.approve',  'Ventas: aprobar descuentos fuera de rango'),
  ('erp.deliveries.manage',  'Ventas: registrar salidas, entregas y devoluciones'),
  ('erp.purchasing.read',    'Compras: ver órdenes de compra y embarques'),
  ('erp.purchasing.manage',  'Compras: crear y editar órdenes de compra, embarques y recepciones esperadas'),
  ('erp.purchasing.approve', 'Compras: aprobar órdenes de compra por monto'),
  ('erp.landed_cost.manage', 'Compras: registrar gastos de importación y repartir el costo aterrizado'),
  ('finance.read',           'Finanzas: ver facturas, cobros, pagos y cartera'),
  ('finance.invoicing.manage','Finanzas: emitir, timbrar y cancelar facturas y notas de crédito'),
  ('finance.receivables.manage','Finanzas: registrar y aplicar cobros y anticipos'),
  ('finance.payables.manage','Finanzas: registrar y aplicar pagos a proveedores'),
  ('finance.reports.read',   'Finanzas: ver reportes de margen, flujo y contabilidad')
on conflict (code) do update set description = excluded.description;

-- Descripción de los permisos que ya existían y que el ERP usa
update public.permissions set description = 'Inventario: ver existencias y placas' where code = 'erp.inventory.read' and coalesce(description, '') = '';
update public.permissions set description = 'Inventario: recepciones, salidas, ubicaciones y movimientos' where code = 'erp.inventory.manage' and coalesce(description, '') = '';
update public.permissions set description = 'Ventas: crear y editar cotizaciones y pedidos' where code = 'erp.orders.manage' and coalesce(description, '') = '';

-- ---------------------------------------------------------------------------
-- 2) Rol Operaciones y permisos por rol
-- ---------------------------------------------------------------------------
insert into public.roles (code, name, description)
values ('operaciones', 'Operaciones', 'Gerencia de operaciones: inventario, compras, importación y entregas')
on conflict (code) do nothing;

update public.roles set description = 'Órdenes de compra, proveedores, embarques y costo aterrizado' where code = 'compras' and coalesce(description, '') = '';
update public.roles set description = 'Recepción, ubicación, salidas y conteos de placas' where code = 'almacen' and coalesce(description, '') = '';
update public.roles set description = 'Facturación, cobranza, pagos, crédito y tipo de cambio' where code = 'finanzas' and coalesce(description, '') = '';

with grants(role_code, permission_code) as (
  values
  -- Dirección: ve todo y aprueba
  ('direccion','erp.config.manage'),('direccion','erp.catalog.read'),('direccion','erp.inventory.read'),('direccion','erp.inventory.approve'),
  ('direccion','erp.orders.read'),('direccion','erp.discounts.approve'),('direccion','erp.purchasing.read'),('direccion','erp.purchasing.approve'),
  ('direccion','finance.read'),('direccion','finance.reports.read'),
  -- Administrador de sistema: catálogos
  ('admin_sistema','erp.config.manage'),
  -- Operaciones
  ('operaciones','erp.config.manage'),('operaciones','erp.catalog.read'),('operaciones','erp.catalog.manage'),
  ('operaciones','erp.inventory.read'),('operaciones','erp.inventory.manage'),('operaciones','erp.inventory.adjust'),('operaciones','erp.inventory.approve'),
  ('operaciones','erp.holds.manage'),('operaciones','erp.orders.read'),('operaciones','erp.deliveries.manage'),
  ('operaciones','erp.purchasing.read'),('operaciones','erp.purchasing.manage'),('operaciones','erp.purchasing.approve'),('operaciones','erp.landed_cost.manage'),
  ('operaciones','finance.costs.read'),('operaciones','crm.accounts.read_all'),
  -- Compras
  ('compras','erp.catalog.read'),('compras','erp.catalog.manage'),('compras','erp.inventory.read'),('compras','erp.orders.read'),
  ('compras','erp.purchasing.read'),('compras','erp.purchasing.manage'),('compras','erp.landed_cost.manage'),('compras','finance.costs.read'),
  -- Almacén
  ('almacen','erp.catalog.read'),('almacen','erp.inventory.adjust'),('almacen','erp.orders.read'),('almacen','erp.deliveries.manage'),('almacen','erp.purchasing.read'),
  -- Finanzas
  ('finanzas','erp.catalog.read'),('finanzas','erp.orders.read'),('finanzas','erp.purchasing.read'),('finanzas','erp.purchasing.approve'),
  ('finanzas','finance.read'),('finanzas','finance.invoicing.manage'),('finanzas','finance.receivables.manage'),('finanzas','finance.payables.manage'),('finanzas','finance.reports.read'),
  -- Contador: solo lectura de finanzas
  ('contador','finance.read'),('contador','finance.reports.read'),('contador','erp.orders.read'),('contador','erp.purchasing.read'),
  -- Gerencia de ventas
  ('gerencia_ventas','erp.catalog.read'),('gerencia_ventas','erp.holds.manage'),('gerencia_ventas','erp.orders.read'),('gerencia_ventas','erp.discounts.approve'),
  -- Vendedor: consultar catálogo y existencias, apartar, cotizar y vender
  ('vendedor','erp.catalog.read'),('vendedor','erp.inventory.read'),('vendedor','erp.holds.manage'),('vendedor','erp.orders.manage'),
  -- Marketing: ver catálogo y existencias
  ('marketing','erp.catalog.read'),('marketing','erp.inventory.read')
)
insert into public.role_permissions (role_id, permission_code)
select r.id, g.permission_code from grants g join public.roles r on r.code = g.role_code
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 3) Almacenes: León es el centro de distribución; Cancún solo showroom (sin inventario por ahora)
-- ---------------------------------------------------------------------------
alter table public.warehouses add column if not exists kind text not null default 'cedis' check (kind in ('cedis', 'showroom', 'transito'));
alter table public.warehouses add column if not exists holds_stock boolean not null default true;
alter table public.warehouses add column if not exists notes text;
update public.warehouses set kind = 'showroom', holds_stock = false where code = 'CANCUN';

-- Ubicaciones dentro del almacén (racks, zonas, patio)
create table if not exists public.warehouse_locations (
  id uuid primary key default gen_random_uuid(),
  warehouse_id uuid not null references public.warehouses(id),
  code text not null check (char_length(code) between 1 and 30),
  name text,
  kind text not null default 'rack' check (kind in ('rack', 'zona', 'patio', 'exhibicion', 'cuarentena')),
  position int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  unique (warehouse_id, code)
);

-- Condiciones de pago
create table if not exists public.payment_terms (
  code text primary key check (code ~ '^[a-z0-9_]{2,30}$'),
  name text not null,
  days int not null default 0 check (days between 0 and 365),
  advance_pct numeric(5,2) not null default 0 check (advance_pct between 0 and 100),
  applies_to text not null default 'ambos' check (applies_to in ('clientes', 'proveedores', 'ambos')),
  position int not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.payment_terms (code, name, days, advance_pct, applies_to, position) values
  ('contado', 'Contado', 0, 0, 'ambos', 1),
  ('anticipo_100', 'Anticipo 100%', 0, 100, 'clientes', 2),
  ('anticipo_50', 'Anticipo 50% y resto contra entrega', 0, 50, 'clientes', 3),
  ('neto_15', 'Crédito 15 días', 15, 0, 'ambos', 4),
  ('neto_30', 'Crédito 30 días', 30, 0, 'ambos', 5),
  ('neto_60', 'Crédito 60 días', 60, 0, 'proveedores', 6)
on conflict (code) do nothing;

-- Impuestos
create table if not exists public.tax_rates (
  code text primary key check (code ~ '^[A-Z0-9_]{2,20}$'),
  name text not null,
  rate numeric(6,4) not null check (rate between 0 and 1),
  is_default boolean not null default false,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.tax_rates (code, name, rate, is_default) values
  ('IVA16', 'IVA 16%', 0.16, true),
  ('IVA8', 'IVA 8% (región fronteriza)', 0.08, false),
  ('IVA0', 'IVA 0%', 0, false),
  ('EXENTO', 'Exento', 0, false)
on conflict (code) do nothing;

-- Folios de documentos
create table if not exists public.document_series (
  doc_type text primary key check (doc_type ~ '^[a-z_]{3,30}$'),
  name text not null,
  prefix text not null check (char_length(prefix) between 1 and 10),
  next_number bigint not null default 1 check (next_number > 0),
  padding smallint not null default 6 check (padding between 1 and 10),
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.document_series (doc_type, name, prefix) values
  ('cotizacion', 'Cotización', 'COT'),
  ('pedido', 'Pedido de venta', 'PED'),
  ('anticipo', 'Recibo de anticipo', 'ANT'),
  ('salida', 'Salida / entrega', 'SAL'),
  ('devolucion', 'Devolución de cliente', 'DEV'),
  ('orden_compra', 'Orden de compra', 'OC'),
  ('embarque', 'Embarque', 'EMB'),
  ('recepcion', 'Recepción', 'REC'),
  ('ajuste', 'Ajuste de inventario', 'AJU'),
  ('conteo', 'Conteo físico', 'CNT'),
  ('cobro', 'Cobro', 'COB'),
  ('pago', 'Pago a proveedor', 'PAG')
on conflict (doc_type) do nothing;

-- Siguiente folio sin huecos ni duplicados (bloquea la fila mientras asigna)
create or replace function private.next_folio(p_doc_type text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.document_series;
begin
  update public.document_series
     set next_number = next_number + 1, updated_at = now()
   where doc_type = p_doc_type and is_active
  returning * into s;
  if not found then
    raise exception 'No hay serie activa para %', p_doc_type;
  end if;
  return s.prefix || '-' || lpad((s.next_number - 1)::text, s.padding, '0');
end;
$$;
revoke all on function private.next_folio(text) from public;

-- Motivos de ajuste de inventario
create table if not exists public.inventory_adjust_reasons (
  code text primary key check (code ~ '^[a-z0-9_]{2,30}$'),
  name text not null,
  direction text not null check (direction in ('entrada', 'salida', 'ambos')),
  requires_approval boolean not null default true,
  position int not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.inventory_adjust_reasons (code, name, direction, requires_approval, position) values
  ('conteo', 'Diferencia en conteo físico', 'ambos', true, 1),
  ('rotura', 'Rotura o daño', 'salida', true, 2),
  ('merma', 'Merma / retazo inservible', 'salida', true, 3),
  ('muestra', 'Muestra para cliente o exhibición', 'salida', false, 4),
  ('reclasificacion', 'Reclasificación de producto', 'ambos', true, 5),
  ('carga_inicial', 'Carga inicial (migración)', 'entrada', true, 6)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 4) Avance del ERP: fases, módulos, tareas e indicadores de calidad de datos
-- ---------------------------------------------------------------------------
create table if not exists public.erp_modules (
  code text primary key,
  phase smallint not null check (phase between 0 and 6),
  name text not null,
  description text,
  status text not null default 'pendiente' check (status in ('pendiente', 'construccion', 'pruebas', 'listo')),
  position int not null default 0,
  notes text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create table if not exists public.erp_module_items (
  id uuid primary key default gen_random_uuid(),
  module_code text not null references public.erp_modules(code) on delete cascade,
  label text not null,
  done boolean not null default false,
  position int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index if not exists erp_module_items_module on public.erp_module_items (module_code, position);

create table if not exists public.erp_quality_checks (
  code text primary key,
  label text not null,
  description text,
  area text not null,
  target text not null,
  is_enabled boolean not null default false,
  last_value numeric,
  last_total numeric,
  last_run_at timestamptz,
  position int not null default 0
);

insert into public.erp_modules (code, phase, name, description, position) values
  ('avance', 0, 'Avance del ERP', 'Esta página: fases, módulos, tareas e indicadores', 1),
  ('catalogos', 0, 'Catálogos base', 'Monedas, tipo de cambio, unidades, almacenes, ubicaciones, condiciones de pago e impuestos', 2),
  ('folios', 0, 'Folios de documentos', 'Series y consecutivos de cada documento', 3),
  ('roles', 0, 'Roles y permisos', 'Operaciones, Compras, Almacén y Finanzas con permisos por área y acción', 4),
  ('motivos', 0, 'Motivos de ajuste', 'Catálogo de motivos para ajustes y mermas', 5),
  ('plantillas', 0, 'Plantillas de importación', 'Mapeo y validaciones de los Excel de SPS (sin importar datos)', 6),
  ('navegacion', 0, 'Espacio ERP', 'Menú del ERP e Inicio de Operaciones, Compras, Almacén y Finanzas', 7),
  ('productos', 1, 'Catálogo de productos', 'Placa, tile, accesorio y tarja con reglas por tipo, fotos y precios', 1),
  ('placas', 1, 'Inventario por placa', 'Serie, bloque, bundle, medidas, foto, ubicación, costo y estado', 2),
  ('bitacora', 1, 'Bitácora de movimientos', 'Entradas, salidas y ajustes; el saldo se calcula, nunca se edita', 3),
  ('apartados', 1, 'Apartados', 'Apartar placas con vencimiento y aviso', 4),
  ('ajustes', 1, 'Ajustes y conteos', 'Ajustes con motivo y aprobación; conteo con código de barras', 5),
  ('existencias', 1, 'Existencias para vendedores', 'Consulta con foto desde el CRM', 6),
  ('cotizaciones', 2, 'Cotizaciones', 'Desde el deal, con versiones, placas reales o sobre pedido, PDF', 1),
  ('pedidos', 2, 'Pedidos de venta', 'Al aceptar la cotización; aparta y marca lo que hay que comprar', 2),
  ('anticipos', 2, 'Anticipos', 'Registro contra el pedido, listos para aplicarse', 3),
  ('asignacion', 2, 'Asignación de placas', 'Placas ligadas a su pedido', 4),
  ('salidas', 2, 'Salidas y entregas', 'Entregas parciales, firma y fotos', 5),
  ('devoluciones', 2, 'Devoluciones', 'Regreso a inventario con motivo', 6),
  ('ordenes_compra', 3, 'Órdenes de compra', 'Contra pedido o para existencias; cierre automático', 1),
  ('embarques', 3, 'Embarques', 'Contenedor, fechas, documentos y estatus', 2),
  ('recepcion', 3, 'Recepción', 'Lista de empaque por placa; las placas nacen al recibir', 3),
  ('costo_aterrizado', 3, 'Costo aterrizado', 'Gastos de importación repartidos con regla fija', 4),
  ('proveedores', 3, 'Proveedores', 'De material y de gastos, con condiciones', 5),
  ('facturacion', 4, 'Facturación', 'Timbrado, anticipos y complementos de pago', 1),
  ('cobros', 4, 'Cobros', 'Aplicación automática, residuos y tipo de cambio', 2),
  ('cartera', 4, 'Cartera y crédito', 'Antigüedad, estados de cuenta, límite y bloqueo', 3),
  ('pagos', 4, 'Pagos a proveedores', 'Programación y aplicación', 4),
  ('bancos', 4, 'Bancos', 'Depósitos y retiros para conciliar', 5),
  ('reportes', 5, 'Reportes', 'Margen real, inventario envejecido, flujo, compras en tránsito', 1),
  ('comisiones', 5, 'Comisiones', 'Reglas por vendedor', 2),
  ('inicio_erp', 5, 'Inicio por rol', 'Operaciones, Almacén, Compras, Finanzas y Dirección', 3),
  ('contabilidad', 5, 'Contabilidad', 'Pólizas automáticas y exportación', 4),
  ('importacion', 6, 'Importación de prueba', 'Carga de los Excel de SPS en un ambiente aparte', 1),
  ('calidad', 6, 'Indicadores de calidad', 'Se encienden con la primera importación', 2),
  ('depuracion', 6, 'Rondas de depuración', 'Corregir en SPS y volver a importar', 3),
  ('corte', 6, 'Corte con SPS', 'Saldos iniciales, uso en paralelo, capacitación y apagado de SPS', 4)
on conflict (code) do nothing;


-- Tareas de cada módulo (solo la primera vez)
do $$ begin
  if not exists (select 1 from public.erp_module_items) then
    insert into public.erp_module_items (module_code, label, position) values
      ('avance', 'Fases y módulos con estado', 1),
      ('avance', 'Tareas por módulo', 2),
      ('avance', 'Indicadores de calidad de datos (se encienden en Fase 6)', 3),
      ('avance', 'Plantillas de importación visibles', 4),
      ('catalogos', 'Almacenes (León CEDIS, Cancún showroom)', 1),
      ('catalogos', 'Ubicaciones en bodega', 2),
      ('catalogos', 'Monedas y tipo de cambio', 3),
      ('catalogos', 'Unidades de medida', 4),
      ('catalogos', 'Condiciones de pago', 5),
      ('catalogos', 'Impuestos', 6),
      ('folios', 'Series por documento', 1),
      ('folios', 'Consecutivo sin huecos ni duplicados', 2),
      ('roles', 'Rol Operaciones', 1),
      ('roles', 'Permisos por área y acción', 2),
      ('roles', 'Matriz de roles visible en Administración', 3),
      ('motivos', 'Motivos con dirección y aprobación', 1),
      ('plantillas', 'Productos', 1),
      ('plantillas', 'Inventario por placa', 2),
      ('plantillas', 'Clientes', 3),
      ('plantillas', 'Órdenes de compra abiertas', 4),
      ('plantillas', 'Anticipos (recibos)', 5),
      ('plantillas', 'Cuentas por cobrar', 6),
      ('plantillas', 'Cuentas por pagar', 7),
      ('plantillas', 'Pruebas con datos de ejemplo', 8),
      ('navegacion', 'Espacio ERP en el menú', 1),
      ('navegacion', 'Inicio de Operaciones, Compras, Almacén y Finanzas', 2),
      ('productos', 'Tipos y reglas por tipo', 1),
      ('productos', 'Atributos y fotos', 2),
      ('productos', 'Precios de lista por moneda', 3),
      ('productos', 'Plantilla de importación conectada', 4),
      ('placas', 'Alta de placas', 1),
      ('placas', 'Estados', 2),
      ('placas', 'Ubicación', 3),
      ('placas', 'Costo de compra y aterrizado', 4),
      ('placas', 'Antigüedad', 5),
      ('bitacora', 'Tabla de movimientos', 1),
      ('bitacora', 'Saldo calculado', 2),
      ('bitacora', 'Historial por placa', 3),
      ('apartados', 'Apartar desde cotización o pedido', 1),
      ('apartados', 'Vencimiento automático', 2),
      ('apartados', 'Aviso antes de vencer', 3),
      ('ajustes', 'Ajuste con motivo', 1),
      ('ajustes', 'Aprobación', 2),
      ('ajustes', 'Conteo con código de barras', 3),
      ('existencias', 'Consulta con foto desde el CRM', 1),
      ('existencias', 'Tiempo real', 2),
      ('cotizaciones', 'Desde el deal', 1),
      ('cotizaciones', 'Versiones', 2),
      ('cotizaciones', 'Líneas de placa, sobre pedido y accesorio', 3),
      ('cotizaciones', 'Descuentos con aprobación', 4),
      ('cotizaciones', 'PDF MAYA', 5),
      ('pedidos', 'Al aceptar la cotización', 1),
      ('pedidos', 'Aparta placas', 2),
      ('pedidos', 'Marca lo que hay que comprar', 3),
      ('pedidos', 'Mueve el deal a Ganada', 4),
      ('anticipos', 'Registro contra pedido', 1),
      ('anticipos', 'Saldo pendiente', 2),
      ('asignacion', 'Asignar placas al pedido', 1),
      ('salidas', 'Salida', 1),
      ('salidas', 'Entregas parciales', 2),
      ('salidas', 'Firma y fotos', 3),
      ('devoluciones', 'Regreso a inventario con motivo', 1),
      ('ordenes_compra', 'Desde pedido o para existencias', 1),
      ('ordenes_compra', 'Moneda y condiciones', 2),
      ('ordenes_compra', 'Aprobación por monto', 3),
      ('ordenes_compra', 'Cierre automático', 4),
      ('embarques', 'Contenedor y naviera', 1),
      ('embarques', 'Fechas estimadas', 2),
      ('embarques', 'Documentos', 3),
      ('recepcion', 'Lista de empaque por placa', 1),
      ('recepcion', 'Confirmación y ubicación', 2),
      ('recepcion', 'Faltantes y daños', 3),
      ('costo_aterrizado', 'Gastos por embarque', 1),
      ('costo_aterrizado', 'Regla de reparto', 2),
      ('costo_aterrizado', 'Recalcular con gastos tardíos', 3),
      ('proveedores', 'Material y gastos', 1),
      ('proveedores', 'Condiciones de pago', 2),
      ('facturacion', 'Proveedor de timbrado', 1),
      ('facturacion', 'Contado y a pagos', 2),
      ('facturacion', 'Flujo de anticipos', 3),
      ('facturacion', 'Notas de crédito', 4),
      ('facturacion', 'Cancelaciones', 5),
      ('cobros', 'Aplicación automática', 1),
      ('cobros', 'Residuos', 2),
      ('cobros', 'Ganancia o pérdida cambiaria', 3),
      ('cartera', 'Antigüedad', 1),
      ('cartera', 'Estado de cuenta', 2),
      ('cartera', 'Límite y bloqueo', 3),
      ('pagos', 'Programación', 1),
      ('pagos', 'Aplicación', 2),
      ('pagos', 'Otra moneda', 3),
      ('bancos', 'Depósitos y retiros', 1),
      ('reportes', 'Margen real', 1),
      ('reportes', 'Inventario envejecido', 2),
      ('reportes', 'Flujo de efectivo', 3),
      ('reportes', 'Compras en tránsito', 4),
      ('comisiones', 'Reglas por vendedor', 1),
      ('inicio_erp', 'Operaciones', 1),
      ('inicio_erp', 'Almacén', 2),
      ('inicio_erp', 'Compras', 3),
      ('inicio_erp', 'Finanzas', 4),
      ('inicio_erp', 'Dirección', 5),
      ('contabilidad', 'Pólizas automáticas', 1),
      ('contabilidad', 'Exportación al sistema contable', 2),
      ('importacion', 'Ambiente aparte', 1),
      ('importacion', 'Carga con plantillas', 2),
      ('calidad', 'Encender indicadores', 1),
      ('calidad', 'Responsable por indicador', 2),
      ('depuracion', 'Corregir en SPS', 1),
      ('depuracion', 'Volver a importar', 2),
      ('corte', 'Saldos iniciales', 1),
      ('corte', 'Uso en paralelo', 2),
      ('corte', 'Capacitación por rol', 3),
      ('corte', 'Apagar SPS', 4);
  end if;
end $$;

insert into public.erp_quality_checks (code, label, description, area, target, position) values
  ('placas_completas', 'Placas con atributos completos', 'Espesor, acabado, origen y precio de lista', 'Compras / Operaciones', '100%', 1),
  ('placas_ubicacion', 'Placas con ubicación en bodega', 'Rack o zona asignada', 'Almacén', '100%', 2),
  ('placas_cliente', 'Placas de clientes ligadas a un pedido', 'Placas con cliente sin pedido formal', 'Ventas / Operaciones', '100%', 3),
  ('clientes_duplicados', 'Clientes duplicados', 'Mismo cliente registrado por moneda o con otro nombre', 'Ventas / Finanzas', '0', 4),
  ('clientes_completos', 'Clientes con RFC, tipo y vendedor', 'Datos mínimos para facturar y para el CRM', 'Ventas', '100%', 5),
  ('oc_resueltas', 'Órdenes de compra resueltas sin cerrar', 'Recibidas por completo o canceladas pero abiertas en SPS', 'Compras', '0', 6),
  ('anticipos_conciliados', 'Anticipos conciliados', 'Anticipos aplicados o justificados contra facturas', 'Finanzas / Contabilidad', '100%', 7),
  ('residuos', 'Facturas con residuos de centavos', 'Saldos menores a $1 por tipo de cambio', 'Finanzas', '0', 8),
  ('saldos_migracion', 'Saldos iniciales de SPS validados', 'Facturas 1001, 1004 y 1009 y cuentas de diferencias', 'Contabilidad', 'Validado', 9),
  ('cxp_antiguas', 'Cuentas por pagar de más de 90 días revisadas', 'Pagos no aplicados en SPS', 'Finanzas', '100%', 10)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 5) Seguridad (RLS)
-- ---------------------------------------------------------------------------
alter table public.warehouse_locations enable row level security;
alter table public.payment_terms enable row level security;
alter table public.tax_rates enable row level security;
alter table public.document_series enable row level security;
alter table public.inventory_adjust_reasons enable row level security;
alter table public.erp_modules enable row level security;
alter table public.erp_module_items enable row level security;
alter table public.erp_quality_checks enable row level security;

do $$
declare t text;
begin
  -- Catálogos: todos los usuarios con sesión los leen; los administra erp.config.manage o admin.config.manage
  foreach t in array array['warehouse_locations','payment_terms','tax_rates','document_series','inventory_adjust_reasons'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_select') then
      execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_select', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_write') then
      execute format($p$create policy %I on public.%I for all to authenticated
        using ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')))
        with check ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')))$p$, t || '_write', t);
    end if;
  end loop;
  -- Avance del ERP: lo ve Administración, Dirección y Operaciones; lo edita quien administra el ERP
  foreach t in array array['erp_modules','erp_module_items','erp_quality_checks'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_select') then
      execute format($p$create policy %I on public.%I for select to authenticated
        using ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')) or (select private.has_permission('admin.users.read')))$p$, t || '_select', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_write') then
      execute format($p$create policy %I on public.%I for all to authenticated
        using ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')))
        with check ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')))$p$, t || '_write', t);
    end if;
  end loop;
end $$;

grant select, insert, update, delete on public.warehouse_locations, public.payment_terms, public.tax_rates, public.document_series,
  public.inventory_adjust_reasons, public.erp_modules, public.erp_module_items, public.erp_quality_checks to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Tiempo real (regla del proyecto): catálogos y avance se actualizan solos en pantalla
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_config()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  topic text := case when tg_table_name like 'erp\_%' then 'erp:progress' else 'erp:config' end;
begin
  begin
    perform realtime.broadcast_changes(topic, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then
    null;
  end;
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['warehouses','warehouse_locations','payment_terms','tax_rates','document_series','inventory_adjust_reasons',
                           'currencies','exchange_rates','units_of_measure','erp_modules','erp_module_items','erp_quality_checks'] loop
    execute format('create or replace trigger %I after insert or update or delete on public.%I for each row execute function private.erp_broadcast_config()', t || '_realtime', t);
  end loop;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_read') then
    create policy maya_realtime_erp_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (
        (select realtime.topic()) = 'erp:config'
        or ((select realtime.topic()) = 'erp:progress' and ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')) or (select private.has_permission('admin.users.read'))))
      )
    );
  end if;
end $$;
