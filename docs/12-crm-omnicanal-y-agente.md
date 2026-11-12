# 12 — CRM omnicanal y agente de leads

**Estado:** especificación inicial aprobada en dirección (3 nov 2026). El modelo de datos detallado se entrega en la semana 1 del plan.

## 1. Objetivo

Que todo cliente o prospecto que escriba por WhatsApp Business, Instagram o el sitio web quede registrado en MAYA Systems, sea atendido de inmediato y quede asignado a un vendedor con historial completo. Reemplaza el uso de Monday como CRM.

## 2. Alcance por fase

| Fase | Entregable |
|---|---|
| 2 · CRM núcleo | Cuentas (empresa/persona), contactos, despachos/arquitectos que refieren, proyectos, leads, oportunidades (kanban + tabla, vistas guardadas), actividades, próxima acción, recordatorios, importación de Monday |
| 3 · Bandeja | WhatsApp (coexistencia) e Instagram DM en una bandeja; conversación ligada a contacto/lead; asignación por reglas; plantillas; ventana de 24 h visible |
| 4 · Agente | Agente IA que responde, califica, resume y propone/ejecuta la asignación; paso a humano; métricas |

Las cotizaciones con placas reales se construyen en la Fase 5 (requieren catálogo e inventario).

## 3. Entidades candidatas (validar en semana 1)

- `accounts` (empresa o persona; tipo de cliente obligatorio), `contacts`, `account_contacts`.
- `referrers` o relación `account_relationships` (despacho/arquitecto/interiorista que refiere o especifica).
- `projects` (hotel, desarrollo, residencia) ligados a cuenta y a especificador.
- `leads` (fuente original, fuente más reciente, canal, estado, responsable, motivo de descalificación).
- `opportunities`, `pipelines`, `pipeline_stages` (etapas configurables; el brief menciona 6 etapas por confirmar con Ventas).
- `activities` (llamada, mensaje, visita al showroom, reunión, tarea, nota) con `due_at` y `completed_at`.
- `channels` (número de WhatsApp, cuenta de Instagram, formulario web) y `channel_identities` (wa_id, IGSID ↔ contacto).
- `conversations` (canal, contacto, estado, asignado a, `window_expires_at`).
- `messages` (dirección entrante/saliente, autor: cliente/agente IA/usuario, tipo, contenido, `external_id` único para idempotencia, estado de entrega).
- `message_templates` (plantillas aprobadas por Meta).
- `assignment_rules` y `assignment_log` (regla aplicada, motivo, actor).
- `agent_runs` (entrada, salida, decisión, costo/tokens, revisión humana).
- `external_refs` (sistema origen, id origen ↔ id interno) para importaciones de Monday/SPS.

## 4. Reglas de dominio

1. Un mensaje entrante nunca se pierde: el webhook guarda el mensaje crudo antes de procesarlo; el procesamiento es idempotente por `external_id`.
2. Cada conversación tiene exactamente un responsable (vendedor o "agente IA"); todo cambio queda en `assignment_log`.
3. El agente IA no promete precios, existencias, tiempos de entrega ni descuentos; para eso transfiere a un vendedor.
4. El cliente puede pedir hablar con una persona en cualquier momento; la transferencia es inmediata.
5. Fuera de la ventana de 24 h solo se envían plantillas aprobadas (WhatsApp) o se usa la etiqueta de agente humano de 7 días (Instagram).
6. Se conserva la fuente original del lead aunque después entre por otro canal.
7. Detección de duplicados por teléfono normalizado (E.164), correo e IDs de canal; la fusión requiere confirmación humana.
8. Los vendedores solo ven sus conversaciones y cartera, salvo permisos de gerencia.

## 5. Restricciones de Meta (verificadas 3 nov 2026)

- **WhatsApp coexistencia:** el número sigue funcionando en la app WhatsApp Business y en la Cloud API; sincroniza chats de los últimos 6 meses. En ese número se desactivan listas de difusión; grupos, catálogo, respuestas rápidas y etiquetas de la app no pasan por la API. Alta mediante Embedded Signup (v4; v2 y v3 se retiran el 15 oct 2026).
- **Precio WhatsApp:** cobro por mensaje entregado. Desde el 1 oct 2026 cada número tiene 1,000 mensajes de servicio gratis al mes; después se cobran. Plantillas de marketing, utilidad y autenticación siempre se cobran. Mensajes dentro de la ventana de un anuncio Click-to-WhatsApp no se cobran. Requiere método de pago en la cuenta de Meta.
- **Instagram:** cuenta profesional; permisos `instagram_business_basic` e `instagram_business_manage_messages`; Standard Access basta para cuentas propias; texto ≤ 1000 bytes; sin grupos; ventana de 24 h (hasta 7 días tras anuncio Click-to-Direct) y etiqueta de agente humano de 7 días.

## 6. Agente de leads

- Modelo: API de Claude, invocada desde el servidor (nunca desde el cliente).
- Contexto: instrucciones de MAYA (tono de marca, materiales, showroom, horarios, preguntas de calificación), sin datos de costos.
- Salidas estructuradas: respuesta sugerida/enviada, datos extraídos (nombre, ciudad, tipo de cliente, proyecto, materiales de interés, horizonte), calificación, vendedor propuesto, motivo.
- Modo inicial: piloto con revisión diaria; activar respuesta automática solo después de aprobar la fase.
- Todo se registra en `agent_runs`.

## 7. Métricas del CRM

Tiempo de primera respuesta (agente y humano), leads por canal/fuente/vendedor, conversión por etapa, oportunidades sin próxima acción, días sin actividad, valor ponderado del pipeline, conversaciones fuera de ventana.

## 8. Preguntas abiertas

1. Etapas reales del pipeline y definición de lead calificado.
2. Reglas de asignación: tipo de cliente, zona (León/Bajío, Sureste/Cancún, otras), turno, carga, rotación.
3. Números de WhatsApp Business y cuentas de Instagram a conectar; quién es administrador en Meta Business.
4. Qué puede contestar el agente sin vendedor y en qué horario opera.
5. Tableros, columnas y automatizaciones de Monday que se deben conservar.
