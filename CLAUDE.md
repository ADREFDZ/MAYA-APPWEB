# CLAUDE.md — MAYA STONE IMPORTS CRM + ERP

## 0. Un solo código y base compartida (2 dic 2026, decisión de Adrian — ADR-056)

- **Un solo código:** CRM y ERP viven en esta carpeta (MAYA CRM-ERP). La carpeta MAYA CRM (rama `crm-solo`) queda solo como respaldo: no se trabaja ahí.
- **Interruptor del ERP:** `NEXT_PUBLIC_ERP_ENABLED` (`src/config/features.ts`). Sin definir = ERP encendido; `false` = la app funciona solo como CRM (sin espacio ni rutas `/erp`, sin Catálogos generales; el deal muestra solo la empresa/cuenta). Toda pantalla o enlace nuevo del ERP debe respetarlo (el menú ya lo hace con `spaceAccess`; las rutas `/erp` con su `layout.tsx`).
- **El CRM está en uso y la base es una sola** (Supabase `maya-erp`). Para que el trabajo del ERP nunca afecte al CRM:
  1. Objetos del CRM — tablas `leads`, `deals`, `deal_contacts`, `crm_*`, `accounts`, `contacts`, `account_*`, `notifications`, `profiles`, `roles`, `user_roles`, `role_permissions`, `permissions`, `whatsapp_*`, `routing_contacts`, `crm_sales_team`; funciones y disparadores `crm_*`, `private.crm_*`, `private.can_*`, `private.has_permission`, `private.audit_row`, `whatsapp_*`, `notifications_*`; políticas de `realtime.messages` con canales `crm:*`, `user:*`, `whatsapp:*`, `bot:*` — solo se cambian en una migración **del CRM** (nombre `*_crm_*`), nunca dentro de una migración del ERP.
  2. Las migraciones del ERP solo **agregan** (tablas, columnas, funciones y políticas nuevas, prefijo `erp_` o propias del ERP). Prohibido en ellas: `alter`/`drop` de columnas del CRM, `create or replace` de funciones o disparadores del CRM, cambiar sus políticas RLS, `update`/`delete` de datos del CRM.
  3. Antes de entregar cualquier SQL, revisar que una migración del ERP no toque objetos de la lista 1. Si los toca, detenerse y avisar a Adrian antes de que lo corra.
  4. Datos de prueba del ERP siempre con «PRUEBA» y sin borrar ni editar leads, deals, cuentas o contactos existentes.

## 1. Misión del proyecto

Construir progresivamente una plataforma empresarial para MAYA STONE IMPORTS que conecte CRM, ventas, inventario, compras, finanzas, marketing y dirección. Debe resolver procesos reales de una comercializadora de piedra natural y materiales de alta especificación, con trazabilidad y controles adecuados.

La empresa utiliza actualmente:
- **Monday** como CRM.
- **STONE PROFIT SISTEM** como ERP.

No asumir que estos sistemas tienen API, webhooks, exportaciones completas ni acceso directo a la base de datos. Primero investigar y documentar las capacidades reales con autorización de MAYA.

## 2. Fuente de verdad y estado del proyecto

- Los documentos de `docs/` son la especificación inicial.
- Las decisiones confirmadas deben registrarse en `docs/10-preguntas-y-decisiones-pendientes.md` y, si afectan arquitectura, en un ADR (Architecture Decision Record).
- No convertir una hipótesis en requisito confirmado.
- No inventar reglas comerciales, fiscales, de inventario o comisiones.
- Si falta información crítica, presentar opciones, impactos y preguntas antes de implementar.

## 3. Stack aprobado (ADR-006, 3 nov 2026)

- Frontend: Next.js App Router, React y TypeScript.
- Backend: capa de aplicación y servicios de dominio en TypeScript, ejecutados en servidor.
- Base de datos: PostgreSQL.
- Auth: Supabase Auth.
- Base de datos: proyecto Supabase `maya-erp`, separado del proyecto del sitio web (`maya-db`); nunca compartir base ni llaves entre ambos. Plan gratuito solo en desarrollo con datos ficticios.
- Archivos: almacenamiento privado compatible con S3/Supabase Storage.
- Validación: esquemas compartidos (por ejemplo Zod).
- Pruebas: Vitest y Playwright; pruebas de integración de base de datos.
- Repositorio: Git privado.
- Despliegue: ambientes separados de desarrollo, staging y producción.

No introducir microservicios en la primera versión. Preferir un **monolito modular** con límites claros entre dominios.

## 3.1 Decisiones vigentes

- Producto de MAYA STONE IMPORTS. Adrian Fernandez desarrolla, aprueba cada fase y asigna el plan semanal.
- Orden de construcción: Fundación → CRM núcleo → bandeja WhatsApp/Instagram → agente de leads → inventario y cotizaciones → pedidos y cobranza → compras e importación → tableros (ver `docs/07`).
- Contexto confirmado (análisis de SPS, 30 oct 2026): inventario por placa (serie, bloque, bundle, medidas, m², costo aterrizado); accesorios por pieza; monedas MXN/USD (compras también EUR); León es el showroom y la bodega (única ubicación activa; Cancún aparece en SPS pero está por confirmar); MAYA solo vende material (no corta ni instala).
- Registro de decisiones: `docs/10`; especificación del CRM omnicanal: `docs/12`.

## 4. Principios obligatorios

1. **No programar antes de planear:** inspeccionar los documentos y proponer un plan concreto.
2. **Cambios pequeños:** implementar una historia o flujo acotado por vez.
3. **No reescribir sin autorización:** preservar decisiones aprobadas y no cambiar stack, arquitectura, diseño o alcance por iniciativa propia.
4. **Seguridad por diseño:** autorización en servidor; RLS cuando aplique; secretos fuera del cliente.
5. **Integridad transaccional:** operaciones críticas deben ser atómicas y auditables.
6. **Trazabilidad:** registrar actor, fecha, acción y cambios relevantes.
7. **Datos históricos:** documentos comerciales confirmados deben conservar snapshots de precios, descripciones, impuestos y condiciones vigentes al momento de confirmación.
8. **No borrar movimientos:** inventario, pagos y documentos confirmados se corrigen mediante reversas/ajustes controlados, no eliminando historial.
9. **No confiar en el frontend:** validar permisos, importes, estados y reglas en el backend.
10. **Pruebas antes de cerrar:** cada entrega debe incluir pruebas y resultados.
11. **No usar datos reales en desarrollo** salvo autorización, minimización y anonimización.
12. **No modificar producción** ni ejecutar migraciones destructivas sin aprobación explícita.

## 5. Flujo de trabajo por tarea

Antes de editar:
- Leer los documentos relevantes.
- Inspeccionar el repositorio y el estado actual.
- Resumir objetivo, alcance y archivos/módulos afectados.
- Identificar dependencias, riesgos y decisiones pendientes.
- Proponer un plan de implementación y pruebas.

Durante:
- Trabajar en una rama dedicada.
- No mezclar funcionalidades no relacionadas.
- Crear migraciones versionadas y reversibles cuando sea viable.
- Mantener tipos y validaciones.
- Evitar lógica de negocio duplicada.

Al terminar:
- Ejecutar lint, typecheck, pruebas unitarias, integración y E2E pertinentes.
- Revisar `git diff`.
- Reportar archivos modificados, migraciones, pruebas ejecutadas, resultados, limitaciones y pasos manuales.
- Actualizar documentación si cambió una decisión o contrato.

## 6. Reglas de dominio críticas

- Una cotización no es un pedido.
- Aceptar una cotización debe generar un pedido mediante una operación explícita, idempotente y auditable.
- Confirmar un pedido no debe descontar inventario de forma implícita si no se ha definido la política de reserva/salida.
- Reserva, salida física y entrega son eventos distintos.
- No asumir que todas las losas se controlan por m² ni que todas las ventas se realizan por pieza. Las unidades y conversiones deben configurarse y validarse.
- No asumir que los materiales naturales tienen dimensiones, tono o veta homogéneos.
- Costos, márgenes, descuentos, comisiones, impuestos y redondeos deben seguir reglas aprobadas por MAYA.
- Los pagos pueden ser parciales y deben asignarse a documentos/saldos según reglas aprobadas.
- Los CFDI deben emitirse mediante integración con un PAC/proveedor autorizado o sistema fiscal existente, salvo decisión formal distinta.
- La contabilidad oficial y los libros fiscales no deben considerarse sustituidos hasta validación del contador y dirección.

## 7. Arquitectura de módulos

Dominios iniciales:
- Identidad, organización y permisos.
- CRM.
- Catálogo y materiales.
- Ventas y cotizaciones.
- Inventario y almacenes.
- Compras y proveedores.
- Finanzas y cobranza.
- Marketing y atribución.
- Reportes y dirección.
- Integraciones.
- Auditoría y documentos.

Cada dominio debe exponer servicios/casos de uso claros. Evitar que un módulo escriba directamente tablas internas de otro módulo sin pasar por un servicio o contrato definido.

## 8. Prohibiciones

- No crear datos ficticios que parezcan reales.
- No inventar endpoints de Monday o STONE PROFIT.
- No copiar ni importar bases de datos propietarias sin autorización.
- No guardar contraseñas, tokens ni llaves en el repositorio.
- No habilitar acceso público a documentos comerciales.
- No exponer `service_role` keys ni secretos en código cliente.
- No borrar ni sobrescribir registros financieros o de inventario confirmados.
- No hacer despliegues o cambios de DNS/infraestructura sin aprobación.
- No añadir paquetes o servicios de pago sin explicar costo, propósito y alternativa.

## 9. Primer encargo al agente

En la primera sesión:
1. Lee `README.md` y todos los documentos de `docs/`.
2. No escribas código ni inicialices servicios.
3. Devuelve:
   - resumen ejecutivo del proyecto;
   - requisitos confirmados vs. supuestos;
   - contradicciones o vacíos;
   - riesgos técnicos y operativos;
   - decisiones que bloquean el diseño;
   - propuesta de MVP;
   - arquitectura refinada;
   - plan de entrevistas/levantamiento con cada área;
   - lista priorizada de preguntas para dirección, ventas, almacén, compras, finanzas y contador.
4. Espera aprobación antes de pasar a implementación.

## 10. Sistema de diseño (obligatorio en toda pantalla)

- Estilo vigente: "dashboard suave" (definido por Adrian, 3 nov 2026). Leer `docs/14-sistema-de-diseno.md` antes de crear o modificar UI.
- Tokens en `src/styles/tokens/`; radios, sombras y pesos en `src/app/globals.css`. Nunca hex en componentes.
- Usar solo componentes de `src/components/ui` y utilidades de MAYA (`bg-canvas`, `bg-surface`, `text-ink`, `text-ink-muted`, `border-card-border`, `rounded-card`, `shadow-card`…).
- Ninguna cifra de ejemplo en pantallas reales: todo número sale de la base de datos o se muestra "—" / "Próximamente".
- Nuevo componente → `src/components/ui/` + export en `index.ts` + ejemplo en `/estilos`. Nuevo módulo → `src/config/navigation.ts`.
- Rutas por espacio (ADR-040): CRM en `/crm/…`, ERP en `/erp/<menú SPS>/…` (registrar su enlace, una sola vez, en `src/config/erp-menu.ts`; sus vistas —abiertos, míos…— van como `ViewTabs` dentro de la pantalla, ADR-089), configuración general en `/admin/…`. Una pantalla usada en dos espacios se re-exporta en ambos y se registra en `src/lib/space-routes.ts`; nunca enlazar del ERP a `/admin` o `/crm` salvo atajos marcados al CRM. Al mover una ruta, agregar su redirección en `next.config.ts`.
- Moldes de pantalla (ADR-084 en adelante). Toda pantalla nueva sigue uno; no se inventan encabezados, tablas ni filtros a mano:
  - **Lista** (ADR-104 a 113): `PageHeader` (título, `count`, `lead` de una línea, acciones; el botón principal a la derecha) → `ViewTabs` + `useListView` (pestañas con conteo y `params` en la dirección) → buscador `SearchInput` + filtros `FilterSelect` en píldora con conteo (en celular, botón «Filtros» que abre un `Drawer`) → `DataTable` (roles de tarjeta `title/sub/meta/amount/status/foot` para celular, `href` u `onRowClick`, `select` para casillas, `MoreMenu quiet` para acciones por renglón) → `usePager` + `PagerFooter` (50 por página, totales al pie). Vacío con `EmptyState` (sin datos / búsqueda sin resultados con «Limpiar filtros»).
  - **Documento** (fichas y editores, ADR-094 en adelante): `PageHeader` con `back`, `status` junto al folio, `MoreMenu` para lo ocasional y un solo botón negro con el próximo paso; `DocColumns`/`DocColumn`, `Notice`/`NoticeStack` (un aviso a la vez), `Totals`, `Timeline`, `SaveBar` para cambios sin guardar.
  - **Formulario corto**: `Dialog` (o `Drawer` si es largo), botones «Cancelar» y el verbo de la acción; nunca editar dentro del renglón de una tabla.
- «← Volver» (ADR-112): toda pantalla a la que no se llega desde el menú (detalle, edición, alta, subpantalla) lleva `PageHeader back={{ href: <lista>, label }}` (o `BackLink` si no usa PageHeader).
- Textos siempre por `tr()` de su diccionario (`src/lib/i18n/phrases/…`), con su traducción al inglés.
- Antes de crear una pieza nueva, buscar en `src/components/ui` (y en `/estilos`) si ya existe; si se repite en dos pantallas, se vuelve componente.
- Despliegue: `docs/15-despliegue.md`.

## 11. Tiempo real y velocidad (obligatorio en toda pantalla con datos compartidos) — ADR-026

Varias personas usan la app al mismo tiempo: lo que cambia una debe verse en las demás **sin recargar** y **sin afectar** a nadie.

1. **Fila por fila, nunca recargar todo.** Toda lista o tablero con datos compartidos se suscribe a sus canales con `useRealtime` (`src/lib/realtime.ts`) y aplica solo la fila que llegó (insertar, actualizar o quitar), conservando filtros, scroll, el detalle abierto y lo que se está escribiendo. Las pantallas de resumen (Inicio, Seguimiento, reportes) usan `<LiveRefresh topics=[...] />`, que agrupa ráfagas y vuelve a pedir solo los datos de la página.
2. **Broadcast desde la base de datos, canales privados.** Cada tabla nueva con datos compartidos lleva un disparador `private.*_broadcast*` que llama `realtime.broadcast_changes` a canales con nombre por alcance (`<módulo>:<entidad>:all`, `<módulo>:<entidad>:owner:<uid>`, `<módulo>:activity:<entidad>:<id>`, `user:<uid>:...`). Se agrega la regla correspondiente a la política `realtime.messages` con los MISMOS permisos que la tabla: nadie recibe datos que no podría leer. No usar «Postgres Changes» (no escala) ni canales públicos con datos.
3. **El tiempo real nunca bloquea un guardado:** el envío va dentro de `begin … exception when others then null; end`.
4. **Cambios al instante para quien edita:** actualización optimista, se revierte con aviso si falla; guardar solo el campo que cambió. No llamar `revalidatePath` en acciones de edición de tableros (redibuja todo en el servidor).
5. **Ecos y conflictos:** ignorar el eco de mis propios cambios mientras hay un guardado en curso; si otra persona cambia el registro que tengo abierto, mostrar un aviso discreto y la versión más reciente. Marcar brevemente la fila cambiada (`maya-row-flash`).
6. **Reconexión:** al reconectar, volver a la pestaña tras más de 1 minuto o recuperar internet, ponerse al día con una sola recarga de datos (`onResync`). Los sondeos periódicos quedan solo como respaldo (≥ 5 min).
7. **Velocidad:** sesión con `getClaims`; consultas en paralelo y en una sola ronda; esqueleto `loading.tsx` en cada ruta; cuando una lista pase de ~2,000 registros, cargar por partes y dibujar solo lo visible.
8. **No** mostrar «quién está viendo» (presencia): decisión del product owner.

## 12. ERP por fases (ADR-027)

- Avance y alcance de cada fase: Administración → **Avance del ERP** (`erp_modules` / `erp_module_items`). Al terminar trabajo de un módulo, marca sus tareas y deja el módulo en «En pruebas»; «Listo» lo decide el product owner.
- **No importar datos reales de SPS antes de la Fase 6.** Construir con la estructura de las plantillas (`src/lib/erp/import/templates.ts`) y datos de ejemplo inventados. Si un módulo necesita un campo nuevo de SPS, agrégalo a su plantilla y a su prueba.
- Permisos por acción (`erp.*`, `finance.*`); el acceso al menú sale de `spaceAccess` (por permiso, no por nombre de rol). Toda tabla nueva: RLS con esos permisos + tiempo real (§11).
- Folios con `private.next_folio('<tipo>')`; nunca calcular consecutivos en la app.
- Inventario: el saldo se calcula desde la bitácora de movimientos; nunca se edita un saldo. Por ahora la única ubicación activa es León (showroom con inventario); Cancún está inactivo hasta confirmar.

