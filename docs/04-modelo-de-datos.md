# 04 — Modelo conceptual de datos

Este documento define entidades candidatas, no un esquema SQL definitivo. Primero deben validarse los procesos y el modelo de inventario de MAYA.

## 1. Convenciones

- UUID como PK interna.
- Códigos comerciales legibles separados de la PK.
- Fechas UTC en persistencia y presentación en zona `America/Mexico_City`, salvo política distinta.
- Importes `NUMERIC/DECIMAL`, nunca `FLOAT`.
- Moneda ISO 4217 explícita.
- Unidades de medida normalizadas y conversiones controladas.
- Soft delete solo para registros maestros donde sea seguro; no usarlo para ocultar movimientos financieros/inventario.
- Auditoría para operaciones sensibles.

## 2. Organización e identidad

- `organizations`: datos de la entidad operativa.
- `branches`: sucursales.
- `users`: perfil interno vinculado a proveedor de autenticación.
- `roles`, `permissions`, `user_roles`, `role_permissions`.
- `teams`: equipos/departamentos, si se requieren.
- `audit_logs`: actor, acción, entidad, ID, timestamp, resultado y metadatos minimizados.

MAYA es una sola empresa en el alcance confirmado. Diseñar extensibilidad sin implementar multi-tenancy complejo salvo que se confirme necesidad.

## 3. CRM

- `accounts` o `companies`: empresa/cliente.
- `contacts`: personas vinculadas a empresa.
- `leads`: prospectos antes o durante calificación.
- `opportunities`: oportunidades comerciales.
- `pipelines`, `pipeline_stages`: etapas configurables.
- `activities`: llamadas, reuniones, correos, visitas, tareas.
- `notes`: notas con permisos.
- `projects`: proyecto del cliente, si el proceso lo necesita.
- `lead_sources`, `campaigns`, `lead_attributions`.

Relaciones:
- empresa 1:N contactos;
- empresa/contacto 1:N oportunidades;
- lead puede convertirse o vincularse a empresa/contacto/oportunidad conservando trazabilidad;
- oportunidad 1:N actividades;
- oportunidad 1:N cotizaciones.

Definir deduplicación con reglas y revisión humana; no fusionar automáticamente entidades con coincidencia parcial.

## 4. Catálogo y materiales

- `products`: material/producto comercial.
- `product_variants`: atributos vendibles (acabado, espesor, formato, etc.).
- `categories`, `brands_or_collections`.
- `units_of_measure`, `unit_conversions`.
- `price_lists`, `price_list_items`.
- `product_media`, `technical_documents`.
- `suppliers` y relación producto-proveedor.

Para piedra natural, evaluar entidades adicionales:
- `lots`: lote de recepción/origen.
- `slabs` o `stock_units`: pieza física identificable.
- `slab_measurements`: dimensiones y área.
- `material_attributes`: tono, veta, acabado, espesor, calidad.
- `stock_unit_media`: fotografías vinculadas a pieza/lote.

No crear simultáneamente `slabs`, `blocks`, `bundles` y `lots` sin conocer la operación. Definir el nivel de trazabilidad requerido.

## 5. Inventario

- `warehouses`
- `warehouse_locations`
- `inventory_items` o `stock_units`
- `inventory_balances` (si se materializa; derivación y conciliación documentadas)
- `inventory_movements`
- `inventory_reservations`
- `inventory_counts`
- `inventory_adjustments`
- `transfers`

Cada movimiento debe tener:
- tipo y estado;
- producto/unidad/lote;
- cantidad y unidad;
- almacén/ubicación origen y destino;
- referencia a compra, pedido, devolución o ajuste;
- actor, fecha y motivo;
- costo/valor cuando corresponda.

Definir si los saldos se calculan desde movimientos o se mantienen como balance transaccional. En ambos casos debe existir conciliación y bloqueo contra concurrencia.

## 6. Ventas

- `quotes`
- `quote_versions`
- `quote_items`
- `sales_orders`
- `sales_order_items`
- `sales_order_status_history`
- `shipments`
- `shipment_items`
- `returns`
- `return_items`
- `discount_approvals`

Las partidas confirmadas conservan snapshots de código, descripción, unidad, cantidad, precio, descuento, impuesto y moneda.

## 7. Compras

- `purchase_orders`
- `purchase_order_items`
- `goods_receipts`
- `goods_receipt_items`
- `supplier_invoices` o referencia fiscal
- `landed_costs` (costos de importación/flete/seguro, si aplica)
- `supplier_price_history`

Recepción parcial debe estar soportada si la operación lo requiere.

## 8. Finanzas

- `ar_documents` (documentos por cobrar)
- `ap_documents` (documentos por pagar)
- `payments`
- `payment_allocations`
- `expenses`
- `expense_categories`
- `bank_transactions` (solo si se integra conciliación)
- `currencies`, `exchange_rates` (si se opera en varias monedas)

Separar pago recibido de su aplicación a documentos. Un pago puede aplicarse parcialmente y a varios documentos si la política lo permite.

No diseñar un libro mayor contable hasta conocer el sistema contable oficial y los requerimientos del contador.

## 9. Fiscal/documentos

- `fiscal_documents`: UUID fiscal, tipo, estado, proveedor, referencia interna.
- `fiscal_document_files`: XML, PDF y acuses con almacenamiento privado.
- `fiscal_events`: emisión, cancelación, sustitución y respuesta del PAC.
- `document_links`: relación con pedido, pago, cliente y saldo.

No almacenar secretos fiscales en tablas accesibles al frontend. El alcance exacto depende del PAC y de validación fiscal.

## 10. Marketing y analítica

- `marketing_platforms`
- `campaigns`
- `campaign_costs`
- `lead_touchpoints`
- `lead_attributions`
- `conversion_events`

Distinguir:
- fuente original;
- fuente más reciente;
- fuente declarada;
- atribución calculada;
- campaña/click ID/UTM cuando exista.

## 11. Relaciones de alto nivel

```text
SOURCE/CAMPAIGN -> LEAD -> OPPORTUNITY -> QUOTE -> SALES ORDER
                                           |             |
                                           |             +-> RESERVATION / SHIPMENT
                                           |                          |
                                           |                          v
                                           |                       INVENTORY
                                           |
                                           +-> ACTIVITIES

SUPPLIER -> PURCHASE ORDER -> GOODS RECEIPT -> LOT / STOCK UNIT -> INVENTORY

SALES ORDER -> AR DOCUMENT -> PAYMENT -> PAYMENT ALLOCATION
PURCHASE -> AP DOCUMENT -> OUTGOING PAYMENT

SALES ORDER / PAYMENT -> FISCAL DOCUMENT (según reglas fiscales)
```

## 12. Preguntas antes de crear migraciones

- ¿Cliente se representa como empresa, persona o ambos?
- ¿Un lead puede existir sin empresa?
- ¿Qué identificador comercial utiliza cada sistema?
- ¿Qué unidad se cotiza y vende?
- ¿Cada losa tiene ID individual?
- ¿Cómo se representan paquetes y lotes?
- ¿Cómo se calcula el costo real?
- ¿Cómo se aplican anticipos y pagos parciales?
- ¿Qué documentos generan CxC/CxP?
- ¿Qué sistema es fuente oficial de cada entidad durante transición?
