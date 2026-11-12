# 07 — Roadmap y entregables

## Roadmap aprobado (3 nov 2026)

Desarrollo en paralelo a la depuración de SPS, CRM primero. Fechas objetivo; cada fase cierra con punto de control aprobado por Adrian Fernandez.

| Fase | Fechas objetivo | Entregable | Criterio para avanzar |
|---|---|---|---|
| 0 · Depuración SPS | 2–20 nov 2026 | Anticipos, cartera, OC y catálogo depurados | Regla de anticipos confirmada; conciliación con acción por cliente |
| 1 · Fundación | 9–27 nov 2026 | Repo, Supabase dev, Next.js, auth, roles, auditoría, UI con design system | Cada rol solo ve lo autorizado |
| 2 · CRM núcleo | 30 nov 2026 – 15 ene 2027 | Cuentas, contactos, especificadores, proyectos, leads, oportunidades, actividades, importación Monday | Ventas opera una semana sin Monday |
| 3 · Bandeja | 18 ene – 12 feb 2027 | WhatsApp (coexistencia) + Instagram, asignación por reglas | Mensaje real llega, se asigna y se responde |
| Salida de Monday | objetivo 26 feb 2027 | — | Sujeto a fecha de renovación |
| 4 · Agente | 15 feb – 12 mar 2027 | Agente IA de respuesta, calificación y asignación | Dos semanas de piloto con revisión diaria |
| 5 · Inventario y cotizaciones | 15 mar – 23 abr 2027 | Catálogo, inventario por placa, cotizaciones con apartado y PDF | Inventario igual a SPS |
| 6 · Pedidos y cobranza | 26 abr – 28 may 2027 | Pedidos, anticipos, salidas, CxC/CxP | Cartera igual a contabilidad |
| 7 · Compras e importación | 31 may – 2 jul 2027 | OC, lista de empaque, recepción, costo aterrizado, bitácora marítima | Embarque real con costo correcto |
| 8 · Tableros y arranque | 5–30 jul 2027 | Tableros, migración final, capacitación, paralelo | Dos semanas sin diferencias |

Después: CFDI por API con PAC y decisión sobre retiro de SPS.

**Migración:** toda carga (Monday, SPS) usa scripts idempotentes, guarda `external_refs` (sistema e ID de origen) y produce reporte de conteos, importes y rechazos que se concilia contra el sistema anterior antes de aprobarse.

## Referencia: fases genéricas originales

## Fase 0 — Descubrimiento y validación

**Objetivo:** convertir hipótesis en requisitos confirmados.

Actividades:
- entrevistas por departamento;
- diagramas AS-IS y TO-BE;
- inventario de sistemas Monday/STONE PROFIT/contabilidad;
- catálogo de datos y reportes;
- reglas de inventario, precios, descuentos, pagos y comisiones;
- definición del MVP.

Entregables:
- mapa de procesos;
- matriz de sistemas fuente;
- backlog priorizado;
- glosario;
- decisiones y riesgos.

Criterio de salida: dirección y responsables validan el alcance.

## Fase 1 — Fundación técnica

- repositorio y convenciones;
- ambientes;
- autenticación;
- usuarios, roles y permisos;
- navegación y sistema visual;
- auditoría;
- migraciones y pruebas base;
- almacenamiento privado.

Criterio de salida: acceso seguro, permisos probados y pipeline de despliegue.

## Fase 2 — CRM MVP

- empresas/clientes y contactos;
- leads;
- fuentes;
- pipeline;
- actividades;
- asignación;
- recordatorios;
- búsqueda y ficha 360° básica.

Criterio de salida: equipo piloto puede registrar, asignar y dar seguimiento a prospectos sin pérdida de historial.

## Fase 3 — Catálogo, cotización y ventas

- catálogo y variantes;
- reglas de precios;
- cotizaciones y versiones;
- aprobaciones de descuento;
- aceptación;
- pedidos;
- documentos imprimibles.

Criterio de salida: un flujo cotización→pedido probado con casos reales anonimizados y autorización comercial.

## Fase 4 — Inventario, compras y entregas

- almacenes y ubicaciones;
- modelo de lote/pieza;
- recepción;
- movimientos;
- reservas;
- transferencias;
- pedidos y entregas;
- devoluciones/ajustes.

Criterio de salida: conciliación física y lógica aprobada por almacén y operaciones.

## Fase 5 — Finanzas y fiscal

- CxC y CxP;
- pagos y aplicaciones;
- gastos;
- vencimientos;
- conciliación;
- integración con PAC/contabilidad;
- CFDI y documentos asociados.

Criterio de salida: validación del contador y pruebas fiscales en ambiente autorizado.

## Fase 6 — Marketing, dirección y optimización

- integración de campañas;
- atribución;
- dashboards por área;
- indicadores y diccionario KPI;
- automatizaciones;
- optimización de rendimiento.

Criterio de salida: indicadores reconciliados con sus fuentes y aceptados por dirección.

## Fase 7 — Migración y puesta en producción por oleadas

- limpieza y carga;
- pruebas de aceptación;
- capacitación;
- piloto;
- operación paralela;
- corte por proceso;
- monitoreo y soporte;
- decisión de retiro de sistemas anteriores.

## Priorización sugerida del MVP

**MVP 1:** plataforma base + CRM + actividades + pipeline.  
**MVP 2:** catálogo + cotizaciones + pedidos.  
**MVP 3:** inventario + compras + entregas.  
**MVP 4:** CxC/pagos + integración fiscal/contable.  
**MVP 5:** marketing + dirección + automatizaciones avanzadas.

No prometer fechas hasta conocer número de usuarios, complejidad de datos, capacidades de sistemas actuales y disponibilidad del equipo.

## Definition of Done

Una funcionalidad se considera terminada solo cuando:
- requisito y criterios de aceptación documentados;
- UI revisada;
- validación de servidor;
- autorización probada;
- errores y casos límite manejados;
- pruebas automatizadas relevantes;
- migración documentada;
- auditoría cuando corresponda;
- documentación actualizada;
- aceptación del responsable de área.
