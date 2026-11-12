# 03 — Arquitectura técnica propuesta

## 1. Decisión arquitectónica inicial

**Monolito modular + PostgreSQL**, no microservicios.

Motivos:
- equipo de desarrollo probablemente reducido;
- dominio empresarial con muchas transacciones relacionadas;
- menor complejidad operativa;
- posibilidad de separar servicios más adelante si hay razones medibles.

## 2. Stack candidato

| Capa | Propuesta | Validación necesaria |
|---|---|---|
| Aplicación web | Next.js App Router + React + TypeScript | Confirmar experiencia y despliegue |
| Backend | servicios/casos de uso TypeScript en servidor | Definir límites de dominio |
| DB | PostgreSQL | Dimensionamiento, hosting y respaldo |
| Auth | Supabase Auth u otro proveedor | SSO, MFA, recuperación y ciclo de vida |
| Storage | almacenamiento privado compatible con S3 | políticas, tamaño, retención |
| Validación | Zod o equivalente | contratos de entrada/salida |
| UI | sistema de diseño propio + librería accesible | consistencia y mantenimiento |
| Pruebas | Vitest + Playwright | integración DB y E2E |
| Observabilidad | logs estructurados + monitoreo de errores | privacidad y retención |
| Versionado | Git privado | ramas, revisiones y releases |

Supabase es un candidato práctico para PostgreSQL, Auth y Storage, pero la decisión debe considerar costo, región, respaldo, soporte, acceso a datos y requisitos contractuales.

## 3. Capas lógicas

1. **Presentación:** páginas, formularios, tablas, filtros y dashboards.
2. **Aplicación:** casos de uso, autorización, orquestación y transacciones.
3. **Dominio:** entidades, estados, reglas, cálculos y políticas.
4. **Persistencia:** repositorios/consultas y migraciones PostgreSQL.
5. **Integraciones:** adaptadores externos para Monday, STONE PROFIT, PAC, marketing, correo y otros.
6. **Auditoría/observabilidad:** eventos de seguridad, operaciones y errores.

El frontend nunca debe ser la autoridad de importes, permisos, inventario o estados.

## 4. Dominios y límites

- Identity & Access
- CRM
- Catalog & Materials
- Sales
- Inventory
- Procurement
- Finance
- Marketing
- Reporting
- Integrations
- Documents
- Audit

Un dominio puede consultar datos de otros mediante contratos/servicios explícitos. Evitar dependencias circulares.

## 5. Estructura de carpetas sugerida

```text
maya-business/
  CLAUDE.md
  docs/
  src/
    app/
      (auth)/
      (workspace)/
        dashboard/
        crm/
        sales/
        inventory/
        purchasing/
        finance/
        marketing/
        reports/
        settings/
    modules/
      identity/
      crm/
      catalog/
      sales/
      inventory/
      procurement/
      finance/
      marketing/
      reporting/
      integrations/
      audit/
    shared/
      ui/
      validation/
      types/
      utilities/
    server/
      auth/
      database/
      jobs/
      storage/
  supabase/
    migrations/
    seed/
    tests/
  e2e/
  scripts/
```

La estructura exacta debe ajustarse al patrón real de Next.js y al tamaño de los módulos; no crear carpetas vacías por cumplir una plantilla.

## 6. Datos y transacciones

- PostgreSQL como fuente operacional nueva cuando se apruebe la migración.
- IDs internos UUID; códigos comerciales legibles separados.
- `created_at`, `updated_at`, `created_by`, `updated_by` donde aplique.
- `organization_id`/`branch_id` cuando el alcance lo requiera; no asumir multiempresa.
- Dinero con tipo decimal/numeric y moneda explícita; no usar float.
- Fechas almacenadas con política de zona horaria documentada.
- Estados mediante catálogos o enums controlados.
- Migraciones versionadas, revisadas y probadas.
- Transacciones para convertir cotización a pedido, reservar inventario, registrar recepción y aplicar pagos.
- Idempotencia para operaciones disparadas por reintentos o integraciones.

## 7. Eventos de dominio y procesos asíncronos

Considerar eventos internos como:
- LeadCreated
- OpportunityStageChanged
- QuoteSent
- QuoteAccepted
- SalesOrderCreated
- InventoryReserved
- GoodsReceived
- ShipmentDispatched
- PaymentRecorded
- CFDIIssued

No se requiere inicialmente un bus de eventos externo. Puede implementarse una tabla outbox/transaccional y workers/jobs cuando se necesiten integraciones confiables. Los eventos no sustituyen las transacciones ni los registros oficiales.

## 8. Integraciones desacopladas

Cada integración debe tener:
- adaptador;
- credenciales seguras;
- contrato de datos;
- mapeo de IDs;
- logs sin secretos ni datos excesivos;
- reintentos controlados;
- manejo de duplicados/idempotencia;
- monitoreo y reconciliación;
- modo de prueba;
- procedimiento manual alternativo.

No acoplar el dominio a la API específica de un proveedor.

## 9. Ambientes y despliegue

- Local/desarrollo: datos ficticios o anonimizados.
- Staging: configuración similar a producción, pruebas de aceptación.
- Producción: acceso restringido, monitoreo, respaldos y cambios aprobados.

Separar proyectos/credenciales de base de datos. No compartir llaves de producción con Claude ni incluirlas en archivos de contexto.

## 10. Decisiones que requieren aprobación

- proveedor/hosting de PostgreSQL;
- proveedor de autenticación;
- región de alojamiento y requisitos de datos;
- almacenamiento y política de documentos;
- servicio de correo/notificaciones;
- integraciones disponibles en Monday y STONE PROFIT;
- PAC/proveedor fiscal;
- estrategia de BI;
- objetivo de disponibilidad y recuperación.
