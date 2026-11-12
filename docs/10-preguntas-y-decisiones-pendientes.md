# 10 — Preguntas y decisiones pendientes

Este documento es el registro vivo de decisiones. Última actualización: 11 nov 2026.

## Respuestas ya confirmadas (análisis de SPS, 30 oct 2026)

- A1: equipo de 2 a 10 personas, con gerenta de ventas y gerenta de operaciones.
- A2: en SPS hay centro de distribución en León (MSI) y showroom en Cancún (MSI - Sureste); todo el inventario está registrado en León.
- A7: dueño del producto MAYA; Adrian Fernandez desarrolla y aprueba fases (ADR-007).
- B: Monday se usa solo como CRM (~$100,000 al año); 418 deals por migrar. Falta fecha de renovación.
- C: SPS ya trae CRM propio; se usan cotizaciones, pedidos, facturas, órdenes de compra, gastos de importación y anticipos; no se usan apartados, surtido, traspasos ni fabricación.
- E1–E3: control por placa con número de serie, medidas, m², bloque, bundle, proveedor y costo propio; accesorios de grifería e hidroterapia por pieza.
- F2: monedas MXN y USD con tipo de cambio por documento; compras también en EUR.
- G1–G2: compras internacionales; fletes y aduana se prorratean al costo aterrizado (hoy de forma inconsistente).
- H4: SPS emite las facturas usadas como documento de salida y CFDI.
- Calidad de datos: anticipos sin aplicar muy superiores a la cartera abierta, OC abiertas que no se cerraron, 26 clientes duplicados (SPS exige un cliente por moneda), catálogo con atributos incompletos. Se depura en la Fase 0.

## Pendientes prioritarios (plan de las primeras 10 semanas)

- Fecha de renovación del contrato de Monday.
- Sistema contable y PAC actuales (contador).
- Regla de aplicación de anticipos en SPS (prueba de Coordinadora Budowa).
- Quién ve costos y márgenes y quién aprueba descuentos.
- Repositorio Git privado.
- Reglas de asignación de leads y alcance del agente (docs/12 §8).
- Números de WhatsApp Business y cuentas de Instagram a conectar.
- WhatsApp de cada vendedor y de Compras para el ruteo (pantalla Administración → Ruteo WhatsApp).
- Conectar el número real de MAYA (coexistencia) solo tras pasar `maya-erp` a Pro (ADR-009) y verificar el negocio en Meta.

## A. Dirección y operación

1. ¿Cuántos empleados utilizarán el sistema y en qué departamentos?
2. ¿Cuántas sucursales, showrooms y almacenes existen?
3. ¿Qué procesos son los más problemáticos actualmente?
4. ¿Qué reportes consulta dirección semanal y mensualmente?
5. ¿Qué procesos requieren autorización y por quién?
6. ¿Cuál es el presupuesto y plazo objetivo?
7. ¿Quién será Product Owner y quién aprobará cada módulo?

## B. Monday (CRM)

1. ¿Qué plan/versión de Monday utilizan?
2. ¿Cuántos tableros y usuarios?
3. ¿Qué tableros contienen leads, clientes, oportunidades y actividades?
4. ¿Qué automatizaciones, formularios y dashboards usan?
5. ¿Qué datos deben conservarse históricamente?
6. ¿Existe API/webhook y quién puede autorizar acceso?
7. ¿Monday seguirá durante el piloto o se desea retirarlo por etapas?

## C. STONE PROFIT SISTEM (ERP)

1. ¿Cuál es el nombre exacto del proveedor, producto, versión y módulos?
2. ¿Es local, servidor propio o nube?
3. ¿Quién da soporte?
4. ¿Tiene API documentada, webhooks o conectores?
5. ¿Permite exportar catálogo, clientes, proveedores, inventario, compras, ventas y pagos?
6. ¿Qué reportes son oficiales?
7. ¿Tiene base de datos accesible? ¿Qué permite el contrato?
8. ¿Qué sistema se considera fuente oficial para cada dato?
9. ¿Qué limitaciones actuales motivan el desarrollo?

## D. Clientes y CRM

1. ¿Cómo se clasifica un cliente: arquitecto, despacho, interiorista, constructor, particular, distribuidor u otros?
2. ¿Se registran proyectos por cliente?
3. ¿Qué campos necesita un lead?
4. ¿Cómo se asignan leads?
5. ¿Cuáles son las etapas reales del pipeline?
6. ¿Cómo se define lead calificado?
7. ¿Qué actividades y alertas son obligatorias?
8. ¿Cómo se detectan clientes duplicados?

## E. Materiales e inventario

1. ¿Se vende por losa, pieza, m², paquete, caja o combinación?
2. ¿Cada losa tiene identificador único?
3. ¿Se registran dimensiones y área real?
4. ¿Cómo se gestionan lotes, tonos, vetas y diferencias naturales?
5. ¿Se venden cortes? ¿Cómo se administra remanente?
6. ¿Cuántos almacenes y ubicaciones?
7. ¿Cómo se realizan reservas y por cuánto tiempo?
8. ¿Cómo se manejan daños, mermas, devoluciones y material en tránsito?
9. ¿Cómo se calcula costo de inventario?
10. ¿Se requiere trazabilidad hasta proveedor, compra y lote?

## F. Ventas y comisiones

1. ¿Qué formatos de cotización utilizan?
2. ¿Qué listas de precios y monedas existen?
3. ¿Qué descuentos puede autorizar cada rol?
4. ¿Qué impuestos y reglas de redondeo aplican?
5. ¿Qué evento convierte cotización en pedido?
6. ¿Se requieren anticipos para confirmar?
7. ¿Cómo se calculan comisiones: venta, margen, cobro u otro?
8. ¿Qué pasa con comisiones en cancelaciones/devoluciones?

## G. Compras

1. ¿Hay compras nacionales e internacionales?
2. ¿Se manejan costos de flete, seguro, importación y tipo de cambio?
3. ¿Las recepciones son parciales?
4. ¿Cómo se inspecciona y registra material recibido?
5. ¿Qué aprobaciones requieren las órdenes de compra?

## H. Finanzas, contabilidad y fiscal

1. ¿Qué sistema contable se utiliza?
2. ¿Quién es el contador responsable?
3. ¿Qué PAC/proveedor emite CFDI?
4. ¿El ERP actual emite CFDI o solo administra documentos?
5. ¿Cómo se manejan anticipos, pagos parciales y complementos?
6. ¿Qué monedas, bancos y métodos de pago existen?
7. ¿Cómo se concilian depósitos?
8. ¿Qué reportes necesita el contador?
9. ¿Se requiere contabilidad completa o basta con integrar el sistema contable existente?

## I. Tecnología y seguridad

1. ¿Dominio y correo corporativo existentes?
2. ¿Hay proveedor de hosting preferido?
3. ¿Qué requisitos de acceso remoto existen?
4. ¿Se requiere MFA?
5. ¿Qué datos son confidenciales por departamento?
6. ¿Qué disponibilidad se necesita?
7. ¿Cuánto tiempo de pérdida de datos sería tolerable (RPO)?
8. ¿Cuánto tiempo de recuperación sería tolerable (RTO)?
9. ¿Quién administrará el sistema después del lanzamiento?

## J. Registro de decisiones

| ID | Decisión | Estado | Responsable | Fecha | Impacto |
|---|---|---|---|---|---|
| ADR-001 | Monolito modular como arquitectura inicial | Aprobada | Adrian Fernandez | 2026-11-03 | Arquitectura |
| ADR-002 | PostgreSQL (Supabase) como base relacional, en un proyecto separado del sitio web | Aprobada | Adrian Fernandez | 2026-11-03 | Datos |
| ADR-003 | Monday y STONE PROFIT continúan durante transición; Monday sale primero (objetivo feb 2027, sujeto a renovación) | Aprobada | Adrian Fernandez | 2026-11-03 | Migración |
| ADR-004 | Integrar PAC/sistema contable en lugar de construir motor fiscal; CFDI sigue en SPS mientras tanto | Recomendación | Finanzas/contador | Pendiente | Fiscal |
| ADR-005 | Inventario por placa (serie, bloque, bundle, medidas, m², proveedor, costo aterrizado); accesorios por pieza | Confirmado por análisis de SPS; validar detalle con almacén | Operaciones | 2026-10-30 | Crítico |
| ADR-006 | Opción B: aplicación propia Next.js + TypeScript + Supabase; se descarta construir el ERP en páginas de Claude (Opción A) | Aprobada | Adrian Fernandez | 2026-11-03 | Plataforma |
| ADR-007 | Producto de MAYA; Adrian Fernandez desarrolla, aprueba cada fase y asigna el plan semanal | Aprobada | MAYA | 2026-11-03 | Gobierno |
| ADR-008 | Desarrollo en paralelo a la depuración de SPS; primer módulo: CRM con bandeja WhatsApp/Instagram y agente de leads (ver docs/12) | Aprobada | Adrian Fernandez | 2026-11-03 | Roadmap |
| ADR-009 | Supabase plan gratuito solo para desarrollo con datos ficticios; plan Pro antes de datos reales, WhatsApp real o usuarios del equipo | Aprobada | Adrian Fernandez | 2026-11-03 | Infraestructura |
| ADR-010 | Bot de ruteo de WhatsApp como Edge Function de Supabase (`whatsapp-webhook`, Deno/TypeScript), no en Next.js: funciona sin publicar la app. Lógica pura en `flow.ts` con pruebas | Aprobada | Adrian Fernandez | 2026-11-05 | Integraciones |
| ADR-011 | Ruteo v1 sin usuarios de vendedores: el bot comparte la tarjeta de contacto del responsable (`routing_contacts`: un vendedor por región, Compras, atención general); `profile_id` se liga cuando existan usuarios | Aprobada | Adrian Fernandez | 2026-11-05 | CRM |
| ADR-012 | Bandeja omnicanal según docs/12: `channels`, `channel_identities`, `conversations`, `messages` (idempotente por `external_id`), `assignment_log`. Sustituye a `whatsapp_sessions`/`whatsapp_messages` (vacías, por retirar) | Aprobada | Adrian Fernandez | 2026-11-05 | Datos |
| ADR-013 | Permisos del CRM por código (`crm.deals.*`, `crm.leads.read`, `crm.config.manage`); se eliminan roles duplicados en inglés y las validaciones por nombre de rol en pantallas | Aprobada | Adrian Fernandez | 2026-11-05 | Seguridad |
| ADR-014 | Textos, botones y horario del bot editables en la app (`bot_messages`, `bot_settings`; Administración → Mensajes del bot). Sin «Atención general»: «Otro tema», pedir una persona o región no identificada se atienden en el mismo chat (conversación en estado `human`). Número real después de la personalización (requiere Pro y verificación del negocio) | Aprobada | Adrian Fernandez | 2026-11-05 | CRM |
| ADR-015 | Menú del bot configurable (`bot_menu_options`): cada opción tiene texto, respuesta y acción (vendedor por región, compartir responsable, solo mensaje, atender en el chat); hasta 3 opciones = botones, 4 a 10 = lista. Responsables adicionales (`routing_contacts.kind = persona`). Un solo apartado Administración → WhatsApp (Flujo, Responsables, Mensajes y horario). El bot no crea contactos ni leads: el vendedor decide | Aprobada | Adrian Fernandez | 2026-11-05 | CRM |
| ADR-016 | Flujo de CRM según «CRM - Propuesta.xlsx» (6 nov 2026). Leads: 1 Por contactar, 2 Contactado sin respuesta, 3 Contactado con respuesta, 4.1 Calificado, 4.2 No calificado, 5 Deal. Deals: solo 6 etapas (Cotización solicitada, Cotización enviada, Sin respuesta, En negociación, Ganada, Perdida); valor en MXN **sin IVA**. Origen: MAYA ADS (incluye WhatsApp e Instagram orgánicos), JD + AR, Cartera, Prospección, EXPO, Walk In, Recomendación. Tipo de cliente: «Interiorista» en lugar de «Diseñador». Reglas de seguimiento: alertas y automatizaciones | Aprobada | Adrian Fernandez | 2026-11-06 | CRM |
| ADR-017 | El bot de WhatsApp no comparte números: pregunta perfil profesional y ciudad, responde que ventas le contactará en máximo 48 h y registra una solicitud (`whatsapp_requests`) con el vendedor sugerido por región; proveedores quedan para Compras. Solo el administrador (permiso `crm.whatsapp.manage`) ve WhatsApp y asigna; al asignar se creará el lead del vendedor y se le avisará en MAYA Systems y por correo (Fase 4). Usuarios de vendedores se crean en la Fase 1 | Aprobada | Adrian Fernandez | 2026-11-06 | CRM |
| ADR-018 | Ajuste a ADR-009: los usuarios de los vendedores se crean en el plan gratuito de `maya-erp` durante el desarrollo; el cambio a Supabase Pro se hace al publicar la app en un host (antes del número real de WhatsApp y del uso diario) | Aprobada | Adrian Fernandez | 2026-11-06 | Infraestructura |
| ADR-019 | CRM implementado según la propuesta: tablas `leads`, `deals`, `crm_activities`, `crm_options` (listas editables en Administración → Listas del CRM) y `notifications`. Tableros agrupados por etapa con columnas por grupo, detalle con historial y registro de intentos/respuestas, «Convertir en Deal» (`crm_convert_lead`) y página Seguimiento (vista `crm_alerts`). Próximo seguimiento automático por etapa; automatizaciones diarias 1:15 a. m. con pg_cron (`private.crm_run_automations`): cotización enviada 7 días → Sin respuesta; 3 intentos en 2 semanas → No calificado; 3 semanas sin respuesta clara → No calificado; día 90 sin respuesta → Perdida. Campos obligatorios por etapa: Calificado (tipo de cliente, ubicación), No calificado (motivo), Cotización enviada (valor y cotización SPS), En negociación (valor), Ganada (valor y SO SPS), Perdida (motivo). Al asignar una solicitud de WhatsApp (`crm_assign_request`) se crea el lead y se avisa al vendedor en la app; el correo queda en cola (`email_status = pendiente`) hasta configurar Gmail. Las tablas `opportunities`, `pipelines`, `pipeline_stages` y `stage_columns` quedan sin uso | Aprobada | Adrian Fernandez | 2026-11-06 | CRM |
| ADR-020 | (1) Selector de perfiles de prueba corregido: solo en desarrollo con `DEV_PROFILE_SWITCHER=1`, solo cuentas `@test.local`, contraseña en `.env.local` (`DEV_DEMO_PASSWORD`), validación en el servidor (administrador o cuenta de prueba); la cuenta real del administrador ya no está en el código. (2) Tableros personalizables por `crm.config.manage` (administración y gerencia): orden, nombre y color de grupos; orden, nombre, visibilidad y grupos de cada columna; columnas propias (`crm_board_settings`, `custom_fields`). Las etapas no se crean ni se borran porque las usan las automatizaciones. (3) Se eliminó del código el modelo viejo (`opportunities`/`pipelines`/`stage_columns`); sus tablas siguen en la base sin uso hasta limpiarlas | Aprobada | Adrian Fernandez | 2026-11-06 | CRM |
| ADR-021 | Automatizaciones editables tipo Monday (`crm_automations`, historial en `crm_automation_runs`): disparadores «tiempo en etapa», «cambio de etapa» y «registro creado»; acciones avisar, mover de etapa (solo por tiempo) y programar seguimiento. Las 4 reglas de la propuesta quedan como «Regla de la propuesta» (se editan o desactivan, no se borran). Corren diario 1:15 a. m. y con «Ejecutar ahora». Leads y deals se pueden arrastrar entre grupos y borrar (gerencia/dirección cualquiera; vendedor los suyos). El filtro y la asignación muestran solo vendedores | Aprobada | Adrian Fernandez | 2026-11-06 | CRM |
| ADR-022 | (1) «Convertir en Deal» solo desde «Calificado»; el lead se queda en ese grupo con la marca «Deal» como historial (el grupo «5 Deal» ya no se muestra) y no recibe alertas ni reglas programadas. (2) Motor de reglas tipo Monday `crm_rules`: disparadores registro creado, cambio de etapa (de/a), cambio de columna, vendedor asignado, actividad registrada, tiempo en etapa, llega una fecha (con días antes/después) y periódico (día/semana/mes); condiciones «y solo si» (es, no es, vacío, contiene, mayor, menor); hasta 10 acciones: avisar (vendedor, gerencia o persona), mover de etapa, cambiar columna (incluye «hoy» y «vacío»), asignar vendedor, programar seguimiento, nota y convertir en Deal. Plantillas, duplicar, historial con errores. `crm_automations` queda sin uso. (3) Centro de avisos tipo Monday (pestañas, por fecha, leído/no leído, archivar). (4) Avisos breves abajo a la derecha (toasts). (5) Columnas propias nuevas: lista de opciones (una o varias), calificación, teléfono, correo, enlace y archivo (bucket privado `crm-archivos`, 10 MB) | Aprobada | Adrian Fernandez | 2026-11-06 | CRM |
| ADR-023 | Librería propia de componentes interactivos inspirada en el comportamiento de uiarc.dev, sin instalar nada de terceros: `src/lib/motion.ts` (resortes con CSS `linear()`, presencia/salida, FLIP, altura automática, foco atrapado, pila de Esc) y en `src/components/ui`: Dialog, Drawer (arrastrar para cerrar), Popover/ContextMenu/MenuItem (resaltado que se desliza), SegmentedControl, Switch, SearchField, HoldButton (mantener para confirmar borrados), Tooltip, AnimatedNumber/MetricCard, Avatar/AvatarGroup, Skeleton/EmptyState, Combobox/MultiSelect y Toast en pila (abanico al pasar el mouse, deslizar para descartar, pausa, `promise`/`update`). Ya se usan en tableros, detalle, avisos y automatizaciones; vitrina en /estilos (solo desarrollo). Respetan «reducir movimiento» | Aprobada | Adrian Fernandez | 2026-11-09 | Interfaz |
| ADR-024 | (1) La contraseña temporal ya no bloquea la app: al entrar se ofrece cambiarla con «Más tarde» y queda una franja recordatoria hasta cambiarla. (2) Distribución tipo Monday con colores MAYA: barra superior (avisos, administración, menú de perfil con cerrar sesión), riel de espacios (Inicio, CRM, ERP), menú del espacio plegable y área de trabajo; en celular, barra inferior. Cada quien ve solo los espacios de su rol (`spaceAccess`). (3) Administración sale del menú lateral y pasa a un panel en /admin con tarjetas por permiso. (4) Leads y Deals: cabecera con vistas (Tabla principal, Kanban), barra Agregar (con grupo), Buscar, Persona, Filtrar, Ocultar y «…»; grupos plegados por defecto con resumen (vendedores, seguimiento y valor) que se abren con animación. (5) Inicio por rol con cifras animadas y «Para hoy». (6) Transición de entrada en cada página | Aprobada | Adrian Fernandez | 2026-11-09 | Interfaz |
| ADR-025 | (1) Vendedores = Administración → Equipo de ventas (`crm_sales_team`, con región); los filtros, «Persona» y la asignación solo muestran a ese equipo; arranca con los 5 vendedores reales (las cuentas de prueba quedan fuera). (2) Filtros tipo Monday: rápidos (por columna con conteos; «o» dentro de una columna, «y» entre columnas) y avanzados (columna · condición · valor); con filtros, los grupos vacíos se ocultan. Son de cada persona: se recuerdan en su navegador y se pueden guardar como vistas propias (`crm_user_views`, RLS solo dueño) que aparecen como pestañas. (3) Velocidad: sesión con `getClaims` en middleware y servidor; perfil, roles y permisos en una sola consulta; las ediciones del tablero ya no vuelven a dibujar todo el tablero en el servidor; esqueleto de carga en todas las páginas; desarrollo con Turbopack. (4) Inicio por rol: Vendedor, Gerencia, Dirección, Marketing; Compras, Almacén y Finanzas muestran lo que tendrán con el ERP | Aprobada | Adrian Fernandez | 2026-11-09 | CRM |
| ADR-026 | Tiempo real como regla para toda la app: Supabase Realtime con «Broadcast desde la base de datos» a canales privados (disparadores `private.crm_broadcast_row`, `crm_broadcast_activity`, `notifications_broadcast`; política `maya_realtime_read` en `realtime.messages` con los mismos permisos que las tablas). Tableros de Leads y Deals se actualizan fila por fila sin recargar (marca breve en la fila cambiada, aviso si cambian el registro abierto); historial del detalle y avisos de la campana llegan al instante; Inicio y Seguimiento se ponen al día solos. Reconexión automática con puesta al día. Sin «quién está viendo». Detalle en CLAUDE.md §11 | Aprobada | Adrian Fernandez | 2026-11-10 | Arquitectura |
| ADR-027 | ERP · Fase 0 (base). Plan en 7 fases (0 Base, 1 Catálogo e inventario, 2 Ventas, 3 Compras e importación, 4 Facturación/cobros/pagos, 5 Reportes y contabilidad, 6 Pruebas y corte con SPS). No se importa ningún dato real hasta la Fase 6: se construye con la estructura de los Excel de SPS y datos de ejemplo. Por ahora solo León (showroom con su inventario); las demás ubicaciones (incl. Cancún, inactivo) se confirman después (`warehouses.kind/holds_stock/is_active`). Rol nuevo Operaciones y permisos ERP por área y acción (`erp.*`, `finance.*`) para Dirección, Operaciones, Compras, Almacén, Finanzas, Contador, Gerencia, Vendedor y Marketing; usuarios se asignan después. Catálogos: ubicaciones, condiciones de pago, impuestos, folios (`private.next_folio`) y motivos de ajuste. Avance del ERP (`erp_modules`, `erp_module_items`, `erp_quality_checks`, en tiempo real) y plantillas de importación probadas (`src/lib/erp/import`). Pantallas: Administración → Avance del ERP, Catálogos del ERP, Roles y permisos; espacio ERP con resumen por fase | Aprobada | Adrian Fernandez | 2026-11-10 | ERP |
| ADR-028 | WhatsApp · Asistente de IA (paso 1: base y pruebas). Claude conversa en lugar del menú para reunir los datos de ventas (nombre, perfil, ubicación y proyecto obligatorios; editables) y decide con herramientas: `actualizar_datos`, `registrar_prospecto` (llega a Solicitudes con sugerencia de vendedor; el administrador valida como hoy), `registrar_proveedor` (Compras) y `pedir_ayuda` (avisa al administrador para contestar desde la app). Nunca da precios, existencias, fechas ni teléfonos de vendedores; solo temas de MAYA (política de Meta 2026: asistente de atención del negocio, no de uso general). Reglas fijas de seguridad en código; personalidad, objetivo, reglas de paso a persona, prohibiciones, cierre y base de conocimiento se editan en Administración → WhatsApp → Asistente IA, con pruebas de comportamiento y simulador. Tablas `bot_ai_settings`, `bot_knowledge`, `bot_examples`, `bot_ai_runs` (consumo); Edge Function `whatsapp-agent` (verify_jwt) con la llave en el secreto `ANTHROPIC_API_KEY`. Empieza apagado: el bot de menú sigue igual hasta conectar el asistente al webhook (paso 2) y la bandeja de conversaciones (paso 3) | Aprobada | Adrian Fernandez | 2026-11-10 | CRM |
| ADR-029 | ERP · Fase 1 (parte 1): catálogo, inventario por placa y bitácora. Tablas `products` (tipo placa/tile/accesorio/tarja, existencia/sobre pedido/insumo, atributos, unidad), `product_prices` (precio de lista por moneda; lista «lista» única hasta definir las demás), `stock_units` (placa o lote: serie, código, bloque, bundle, medidas, m² calculado sin redondeo comercial, ubicación, estado, proveedor), `stock_unit_costs` (FOB y aterrizado aparte; solo `finance.costs.read`) e `inventory_movements` (solo inserción, con disparador que impide editar o borrar). La existencia se calcula de la bitácora (vista `v_stock_units`). Altas, reubicaciones y datos de placa solo por funciones (`erp_register_stock_unit`, `erp_relocate_stock_unit`, `erp_update_stock_unit_info`) que validan permisos y registran el movimiento en la misma transacción. Datos obligatorios de placa (material, acabado, origen, espesor) en `src/lib/erp/inventory.ts`, pendientes de confirmar. Tiempo real en canales `erp:catalog`, `erp:inventory`, `erp:costs`. Pantallas /catalogo, /inventario y /inventario/bitacora. Apartados y ajustes esperan las preguntas 5 y 11 | Aprobada | Adrian Fernandez | 2026-11-11 | ERP |
| ADR-030 | Deals según «Columnas del tablero / Los seis estatus / Seguimiento por estatus» (11 nov 2026). Estatus: 1 Cot. Solicitada, 2 Cot. Enviada, 3 Cot. En Negociación, 4 Cot. En Pausa, 5 Deals Ganados, 6 Deals Perdidos («Sin respuesta» deja de ser etapa). Solo los movimientos de «Puede pasar a…» (guardián en base `private.crm_deal_move_ok`; gerencia/dirección corrigen cualquiera; las automatizaciones marcan `maya.crm_auto`). Columnas en cinco bloques: Vendedor, Próximo seguimiento, QUOTE SPS, Contacto, Línea de negocio, Valor MXN s/IVA, Valor USD s/IVA, Fecha estimada de cierre, Muestras, Pronóstico, SO SPS, Motivo de pérdida, Comentarios, Comentarios AA (solo gerencia escribe), Fecha de ingreso y Última actualización. QUOTE SPS con el folio real de SPS (oportunidad-versión, p. ej. 1822-1) y SO SPS con el número de pedido (p. ej. 1383), corregido tras el análisis de SPS; Enviada exige QUOTE y valor (MXN o USD); Ganados exige SO SPS; Perdidos exige motivo (Otro → comentario); deals activos siempre con próximo seguimiento. Seguimiento automático: Solicitada 3 días hábiles; Enviada 3 días y semanas 1, 3, 6 y 12, sin respuesta al día 90 → Perdido «Sin respuesta»; Negociación 48 h, semanal, 14 días sin respuesta → regresa a Enviada; Pausa cada mes. Una respuesta ya no mueve el deal sola. «Compromiso de pago» con fecha y evidencia queda pendiente | Aprobada | Adrian Fernandez | 2026-11-11 | CRM |
| ADR-031 | Catálogo desde SPS y estado por existencia (12 nov 2026). (1) Excepción a ADR-027 aprobada por Adrian: se carga ya el **catálogo de productos** de SPS (solo datos maestros; nada de costos, inventario, clientes ni documentos, que siguen esperando la Fase 6). (2) Importador en Catálogo → Importar desde SPS: acepta el .xls (HTML) de «All Products» y el reporte completo «Export Products»; vista previa (nuevos, se actualizan, sin cambios, posibles repetidos por nombre, filas con error) y `erp_import_products`, que actualiza por SKU (nunca duplica); lo que viene de SPS reemplaza y lo deducido del nombre o capturado en MAYA (material, acabado, espesor, medidas, color, mínimo, notas) solo llena vacíos; bitácora `product_imports`; un solo aviso de tiempo real por importación. (3) Kind de SPS: Stock = «En existencia», Non Stock = «Sobre pedido», Supplies = «Insumo». Group = Colección; «AKA» = alias. (4) Sin activo/inactivo manual: el estado sale de la existencia (`erp_product_stock`): Con existencia, Por resurtir, Sin existencia, Sobre pedido. Solo los productos con «mínimo para resurtir» (`reorder_min_qty`) avisan; los demás sin existencia quedan como historial sin ruido. «Archivar» queda solo para altas por error. (5) Catálogo con la interfaz de la maqueta: tarjetas y tabla, filtros por tipo y por existencia | Aprobada | Adrian Fernandez | 2026-11-12 | ERP |
| ADR-032 | Inventario por placa desde SPS (12 nov 2026). Excepción a ADR-027 aprobada por Adrian: se carga el inventario real de León con el reporte «151 · Inventory Instock Valuation (as of)», modo Detail (.xlsx, una fila por serie). Importador en Inventario → Importar desde SPS (lector .xlsx propio `src/lib/erp/xlsx-lite.ts`, sin dependencias) con vista previa: nuevas, se actualizan, sin cambios, no se importan (cantidad 0 o negativa, SKU fuera del catálogo, unidad distinta) y «solo en MAYA» (con existencia en MAYA pero ya no en el reporte; solo aviso). `erp_import_stock_units` actualiza por serie: placa nueva = alta + movimiento «alta»; cantidad distinta = movimiento «ajuste» por la diferencia (la existencia nunca se edita). Se guardan bloque, bundle, núm. del proveedor (`supplier_ref`), código y fecha de recepción. Los valores FOB y aterrizado del lote (MXN) se guardan por unidad (valor ÷ cantidad) en `stock_unit_costs`, solo visibles con `finance.costs.read`. Todo entra al almacén LEON. El reporte no trae medidas (largo × ancho): la cantidad en m² es la de SPS. Bitácora `stock_imports`; un solo aviso de tiempo real por importación. Catálogo: filtros separados «Se maneja» (Kind de SPS: Stock, Sobre pedido, Insumo) y «En bodega hoy» (con existencia, por resurtir, sin existencia) | Aprobada | Adrian Fernandez | 2026-11-12 | ERP |

Documento rector de decisiones: "MAYA Systems — Dirección del proyecto CRM + ERP" (https://claude.ai/artifact/YcDbsfqKSbghzKrgW9zM3w).

## K. Bloqueos antes de iniciar desarrollo funcional

No iniciar desarrollo de inventario definitivo sin responder E1-E10.
No implementar comisiones sin responder F7-F8.
No emitir CFDI sin validar H2-H9 y el proveedor fiscal.
No planear sincronización con Monday/STONE PROFIT sin conocer capacidades y autoridad de datos.
No migrar ni reemplazar sistemas sin aprobación formal.
