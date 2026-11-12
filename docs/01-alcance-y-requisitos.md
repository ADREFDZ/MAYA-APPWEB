# 01 — Alcance y requisitos

## 1. Clasificación

- **P0:** indispensable para operar el MVP con seguridad.
- **P1:** importante para la primera versión integrada.
- **P2:** evolución posterior.
- Las prioridades son propuestas y deben validarse con responsables de área.

## 2. Plataforma base

| ID | Requisito | Prioridad |
|---|---|---|
| BASE-01 | Inicio/cierre de sesión y recuperación segura | P0 |
| BASE-02 | Usuarios, roles y permisos por acción/módulo | P0 |
| BASE-03 | Registro de auditoría para acciones críticas | P0 |
| BASE-04 | Configuración de empresa, sucursales y almacenes | P0 |
| BASE-05 | Notificaciones internas y tareas | P1 |
| BASE-06 | Adjuntar documentos con acceso privado | P1 |
| BASE-07 | Búsqueda global con permisos | P1 |
| BASE-08 | Importación/exportación controlada | P1 |

## 3. CRM

| ID | Requisito | Prioridad |
|---|---|---|
| CRM-01 | Empresas/clientes y contactos relacionados | P0 |
| CRM-02 | Prospectos/leads y fuente de adquisición | P0 |
| CRM-03 | Asignación de responsable comercial | P0 |
| CRM-04 | Pipeline configurable con etapas y probabilidad | P0 |
| CRM-05 | Actividades: llamada, correo, reunión, visita, tarea y nota | P0 |
| CRM-06 | Próxima acción, fecha de seguimiento y alertas | P0 |
| CRM-07 | Historial 360° de cliente | P1 |
| CRM-08 | Detección de duplicados y fusión controlada | P1 |
| CRM-09 | Segmentación por tipo de cliente, zona y perfil | P1 |
| CRM-10 | Registro de proyectos, despachos y especificadores | P1 |

## 4. Marketing y atribución

| ID | Requisito | Prioridad |
|---|---|---|
| MKT-01 | Catálogo de fuentes y canales | P0 |
| MKT-02 | Campañas y parámetros de origen (UTM cuando existan) | P1 |
| MKT-03 | Registrar fuente original y fuente más reciente | P1 |
| MKT-04 | Relacionar lead → oportunidad → cotización → venta | P1 |
| MKT-05 | Importar datos de plataformas mediante integración autorizada | P2 |
| MKT-06 | Reportar leads, oportunidades, ventas y costo atribuible | P1 |

No atribuir automáticamente una venta a una campaña solo por coincidencia temporal. Definir modelo de atribución (first-touch, last-touch, multi-touch o manual) y conservar datos originales.

## 5. Catálogo y materiales

| ID | Requisito | Prioridad |
|---|---|---|
| CAT-01 | Productos/materiales, categorías y marcas/colecciones | P0 |
| CAT-02 | SKU/código interno y estado activo/inactivo | P0 |
| CAT-03 | Variantes: acabado, espesor, formato y unidad | P0 |
| CAT-04 | Fichas técnicas e imágenes/documentos | P1 |
| CAT-05 | Proveedor/origen y atributos de trazabilidad | P1 |
| CAT-06 | Precios por lista/cliente/condición, sujeto a reglas | P1 |
| CAT-07 | Historial de cambios de precio | P1 |

## 6. Ventas

| ID | Requisito | Prioridad |
|---|---|---|
| VEN-01 | Crear cotización asociada a cliente y vendedor | P0 |
| VEN-02 | Añadir partidas, unidades, cantidades, precio y descuento | P0 |
| VEN-03 | Calcular subtotal, impuestos y total con reglas configuradas | P0 |
| VEN-04 | Estados y vigencia de cotización | P0 |
| VEN-05 | PDF/representación imprimible de cotización | P1 |
| VEN-06 | Historial de versiones y cambios | P1 |
| VEN-07 | Aceptación y conversión controlada a pedido | P0 |
| VEN-08 | Pedidos con estados y responsable | P0 |
| VEN-09 | Comisiones por vendedor | P2 |
| VEN-10 | Devoluciones, cancelaciones y notas de crédito | P1 |

Las reglas de comisiones no están definidas. No calcular comisiones hasta conocer base, momento de devengo, descuentos, cobro, cancelaciones y excepciones.

## 7. Inventario y almacenes

| ID | Requisito | Prioridad |
|---|---|---|
| INV-01 | Almacenes y ubicaciones | P0 |
| INV-02 | Recepción de compra y alta de existencias | P0 |
| INV-03 | Movimientos con tipo, cantidad, unidad, origen y destino | P0 |
| INV-04 | Consulta de existencia física, disponible y reservada | P0 |
| INV-05 | Reserva vinculada a pedido/cliente | P0 |
| INV-06 | Conteo y ajuste con autorización | P1 |
| INV-07 | Lote y/o pieza individual, según levantamiento | P0 |
| INV-08 | Fotografías y atributos de cada pieza cuando aplique | P1 |
| INV-09 | Transferencias entre almacenes | P1 |
| INV-10 | Devolución, daño, merma y material en tránsito | P1 |
| INV-11 | Historial y trazabilidad de movimientos | P0 |

El diseño final depende de cómo STONE PROFIT y el almacén representan actualmente el inventario.

## 8. Compras y proveedores

| ID | Requisito | Prioridad |
|---|---|---|
| COM-01 | Ficha de proveedor y contactos | P0 |
| COM-02 | Solicitud/orden de compra | P0 |
| COM-03 | Partidas, cantidades, costos y moneda | P0 |
| COM-04 | Recepción parcial o total | P0 |
| COM-05 | Conciliar orden vs. recepción vs. factura | P1 |
| COM-06 | Historial de precios y compras | P1 |
| COM-07 | Seguimiento de compras internacionales y logística | P2 |

## 9. Finanzas y administración

| ID | Requisito | Prioridad |
|---|---|---|
| FIN-01 | Cuentas por cobrar por documento | P0 |
| FIN-02 | Registrar pagos parciales y totales | P0 |
| FIN-03 | Aplicar pagos a uno o varios documentos, según política | P0 |
| FIN-04 | Cuentas por pagar y vencimientos | P1 |
| FIN-05 | Registro de gastos y categorías | P1 |
| FIN-06 | Saldos vencidos y antigüedad de cartera | P0 |
| FIN-07 | Reporte de flujo de efectivo operativo | P1 |
| FIN-08 | Rentabilidad por operación/producto/cliente | P1 |
| FIN-09 | Conciliación con bancos/sistema contable | P2 |

El sistema administrativo no sustituye automáticamente la contabilidad oficial.

## 10. CFDI, fiscal y contabilidad

Requisitos a validar con el contador:
- integración con PAC o proveedor fiscal autorizado;
- emisión y consulta de CFDI aplicables;
- complementos de pago cuando correspondan;
- cancelación y sustitución;
- almacenamiento de XML/PDF y acuses;
- relación entre CFDI, pedido, pago y cuenta por cobrar;
- conciliación de información con contabilidad;
- manejo de IVA, retenciones, monedas y tipos de cambio, cuando aplique;
- reportes y exportaciones requeridos por el contador.

**Decisión recomendada:** integrar un proveedor especializado y/o el sistema contable actual. No construir un motor fiscal propio en el MVP.

## 11. Dirección y analítica

| Vista | Indicadores candidatos |
|---|---|
| Dirección | ventas netas, margen bruto, pedidos, cartera, pipeline ponderado |
| Ventas | oportunidades por etapa, conversión, cotizaciones abiertas, ventas por vendedor |
| Marketing | inversión, leads, CPL, oportunidades, ventas atribuidas |
| Inventario | existencias, reservado, disponible, antigüedad, rotación |
| Compras | órdenes abiertas, recepciones pendientes, variación de costo |
| Finanzas | CxC vencida, CxP, pagos recibidos, gastos y flujo |

Cada KPI requiere definición, fórmula, filtros, fuente y frecuencia de actualización. No mostrar margen si los costos no están completos o conciliados.

## 12. Requisitos no funcionales

- Seguridad por rol y mínimo privilegio.
- Registro de auditoría.
- Rendimiento adecuado con crecimiento de datos.
- Responsive para escritorio, tablet y móvil.
- Accesibilidad y consistencia de interfaz.
- Disponibilidad y recuperación acordes al impacto del negocio.
- Exportación de datos y portabilidad.
- Observabilidad de errores y operaciones.
- Mantenibilidad y pruebas automatizadas.
- Protección de datos personales conforme a obligaciones aplicables en México.
