# 13 — Plan de construcción y modelo de datos v1

**Estado:** aprobado para iniciar (3 nov 2026). Responsable: Adrian Fernandez.
**Principio rector:** MAYA Systems es un ERP con CRM integrado. El CRM es el primer módulo con pantallas, pero se construye sobre el núcleo de datos del ERP (un solo cliente, un solo catálogo, monedas, almacenes, permisos y auditoría). Nada del CRM se modela "a la Monday" de forma aislada.

## 1. Paso a paso

Cada paso termina con: migración versionada en `supabase/migrations/`, pruebas, revisión de advisors de Supabase y aprobación de Adrian.

| Paso | Qué se construye | Estado |
|---|---|---|
| 1 | Plan y modelo de datos v1 (este documento) | Hecho |
| 2 | Migración 0001 · Fundación: perfiles, roles, permisos, auditoría, sucursales, almacenes, monedas, tipos de cambio, unidades | Aplicada en maya-erp (3 nov) |
| 3 | Migración 0002 · Terceros: cuentas (cliente/proveedor/especificador) con RFC y crédito, contactos, direcciones, relaciones, referencias externas; 0003 · crédito por Finanzas | Aplicadas en maya-erp (3 nov); RLS probada por rol |
| 3b | Migración 0004 · Índices y políticas por acción (avisos de rendimiento) | Pendiente: requiere confirmación en Supabase |
| 4 | App: Next.js 15 + Supabase SSR, inicio de sesión, layout con navegación por módulos | Hecho; compila, lint y 9 pruebas OK |
| 5 | Pantalla de Cuentas: lista, búsqueda, alta, ficha con contactos | Hecho; falta probar con tu usuario |
| 6 | Primer administrador (Adrian: admin_sistema + direccion), pantalla Usuarios y permisos, candado de último administrador (0005) | Hecho (3 nov) |
| 6b | Sistema de diseño: Graphik, tokens del sitio web, componentes `src/components/ui`, guía `/estilos` (docs/14) | Hecho (3 nov) |
| 7 | Migración 0005 · Catálogo: productos (placa/accesorio), atributos obligatorios, listas de precio | Pendiente |
| 8 | Migración 0006 · CRM: fuentes, leads, oportunidades, etapas, actividades | Pendiente |
| 9 | Pantallas del CRM: leads, pipeline kanban/tabla, actividades | Pendiente |
| 10 | Migración 0007 · Inventario por placa: bloques, bundles, placas, movimientos, apartados | Pendiente |
| 11 | Migración 0008 · Ventas: cotizaciones y versiones, pedidos, salidas | Pendiente |
| 12 | Migración 0009 · Finanzas: CxC, anticipos, pagos y aplicaciones, CxP | Pendiente |
| 13 | Migración 0010 · Compras e importación: OC, lista de empaque, recepción, costos de importación | Pendiente |
| 14 | Bandeja WhatsApp/Instagram y agente (docs/12) | Pendiente |
| 15 | Scripts de migración Monday/SPS con conciliación | Pendiente |

El orden 7–13 puede ajustarse; el modelo completo se diseña desde ahora para que ninguna tabla del CRM deba rehacerse cuando lleguen inventario, ventas y finanzas.

## 2. Convenciones técnicas

- Esquema `public` solo con tablas de negocio, todas con RLS activado. Funciones auxiliares en el esquema `private` (no expuesto por la API).
- PK `uuid` (`gen_random_uuid()`); códigos legibles aparte (`code`), únicos e irrepetibles.
- `created_at`, `created_by`, `updated_at`, `updated_by` por trigger; el cliente nunca los envía.
- Dinero `numeric(18,2)`, tipos de cambio `numeric(18,6)`, cantidades físicas `numeric(14,4)`; siempre con moneda o unidad explícita.
- Sin `DELETE` para documentos y movimientos: se cancelan o se revierten. Maestros se inactivan (`is_active`).
- Auditoría genérica por trigger en tablas sensibles (`audit_log`), con valores anteriores y nuevos.
- Permisos por código (`crm.accounts.read_all`, …) asignados a roles; RLS usa `private.has_permission()`.
- Importaciones guardan `external_refs` (sistema origen + ID origen) y son idempotentes.

## 3. Modelo v1 por dominio

### 3.1 Fundación (0001)
`profiles` (1:1 con `auth.users`), `roles`, `permissions`, `role_permissions`, `user_roles`, `branches`, `warehouses`, `currencies`, `exchange_rates`, `units_of_measure`, `audit_log`.

Semillas: sucursales MSI (León) y MSI-SURESTE (Cancún); almacenes por sucursal; monedas MXN, USD, EUR; unidades M2, PZA, ML, KG, JGO; roles candidatos de docs/05.

### 3.2 Terceros (0002)
- `accounts`: un solo registro por cliente/proveedor con varias monedas. `kind` (empresa/persona), banderas `is_customer`, `is_supplier`, `is_specifier`; `account_type_id` (arquitecto, despacho, interiorista, constructor, desarrollador, hotel, particular, distribuidor); RFC validado por formato; régimen fiscal, uso CFDI y CP fiscal; `owner_id` (vendedor); crédito (`credit_limit`, `credit_currency`, `credit_days`, `credit_blocked`) que solo modifica quien tenga `finance.credit.manage`.
- `contacts` (pueden existir sin cuenta, para leads), teléfono en E.164, WhatsApp, Instagram.
- `addresses` (fiscal, entrega, obra), `account_relationships` (despacho refiere/especifica para cliente), `external_refs`.

### 3.3 Catálogo (0005, pendiente)
`product_categories`, `products` (`product_kind`: placa | accesorio), `materials` (nombre comercial, origen, tipo de piedra), atributos de placa obligatorios para alta: espesor, acabado, origen, precio de lista; `price_lists`, `price_list_items` con moneda e historial.

### 3.4 CRM (0006, pendiente)
`lead_sources`, `campaigns`, `leads`, `pipelines`, `pipeline_stages`, `opportunities` (ligadas a cuenta, contacto, proyecto, especificador), `projects`, `activities`. Las cotizaciones son del dominio Ventas, ligadas a la oportunidad.

### 3.5 Inventario por placa (0007, pendiente)
`blocks`, `bundles`, `stock_units` (placa: serie, medidas, m² calculado con regla de redondeo, foto, almacén, ubicación, estado, costo aterrizado), `inventory_movements` (solo inserción), `reservations` (apartado desde cotización con vencimiento).

### 3.6 Ventas (0008), Finanzas (0009), Compras (0010)
Según docs/04: `quotes`/`quote_versions`/`quote_items` con snapshots; `sales_orders`; `shipments` (documento de salida, "venta sin factura" como estado formal); `ar_documents`, `customer_advances`, `payments`, `payment_allocations`, `ap_documents`; `purchase_orders`, `packing_lists`, `goods_receipts`, `landed_cost_charges` y su prorrateo.

## 4. Primer administrador

Crear el usuario en la app (o en Supabase → Authentication), luego asignar rol con SQL desde el panel de Supabase:

```sql
insert into public.user_roles (user_id, role_id)
select p.id, r.id from public.profiles p, public.roles r
where p.email = '<correo>' and r.code in ('admin_sistema','direccion');
```

Después desactivar el registro público en Supabase → Authentication → Sign In / Providers (los usuarios los da de alta el administrador).

## 5. Correr la app en tu computadora (Windows)

1. Instala Node.js 22 LTS (nodejs.org).
2. En PowerShell: `cd "C:\MAYA Development\MAYA CRM-ERP"` y luego `npm install`.
3. `npm run dev` y abre http://localhost:3000.
4. Comandos de calidad: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

`.env.local` ya trae la URL y la llave publicable de maya-erp (no son secretas; RLS protege los datos). Nunca pongas ahí la llave `service_role`.

Usuario de prueba con rol vendedor (solo datos ficticios): `qa.vendedor@prueba.local`.

## 6. Riesgos conocidos

- Plan gratuito sin respaldos: solo datos ficticios; esquema 100% en migraciones.
- Fuente Graphik: licencia confirmada por MAYA (3 nov); guardar el comprobante en `docs/licencias/`.
- Sin repositorio remoto todavía: el código vive en la carpeta local; crear GitHub privado en cuanto sea posible.
