# 06 — Integraciones y migración

## 1. Situación actual confirmada

- Monday: CRM actual.
- STONE PROFIT SISTEM: ERP actual.

No se conocen aún:
- versión/edición;
- módulos utilizados;
- API o documentación técnica;
- webhooks;
- exportaciones disponibles;
- propiedad y acceso a la base de datos;
- restricciones contractuales;
- integraciones existentes;
- calidad y volumen de datos.

No asumir capacidades hasta inspeccionarlas con autorización.

## 2. Estrategia: coexistencia antes que reemplazo

No sustituir Monday ni STONE PROFIT al iniciar el desarrollo.

Fases:
1. Inventariar procesos y datos.
2. Identificar sistema fuente por entidad.
3. Exportar muestras controladas.
4. Diseñar mapeo y reglas de calidad.
5. Importar a entorno de pruebas.
6. Conciliar conteos, importes, relaciones y casos especiales.
7. Ejecutar operación paralela o piloto limitado.
8. Obtener aprobación de responsables.
9. Migrar por módulo/proceso.
10. Mantener plan de reversa y consulta histórica.

## 3. Matriz de fuente de verdad temporal

| Dato/proceso | Sistema actual probable | Decisión pendiente |
|---|---|---|
| Leads, actividades y pipeline | Monday | ¿Qué tableros y automatizaciones son oficiales? |
| Clientes/contactos | Monday y/o STONE PROFIT | Resolver duplicados y maestro oficial |
| Catálogo/precios | STONE PROFIT | Identificar maestro y política de actualización |
| Inventario | STONE PROFIT | Validar unidad, lotes, piezas y movimientos |
| Compras/proveedores | STONE PROFIT | Validar alcance actual |
| Pedidos/ventas | STONE PROFIT | Mapear documentos y estados |
| CxC/CxP/pagos | STONE PROFIT y/o contabilidad | Identificar sistema contable oficial |
| CFDI | PAC/sistema fiscal actual | Identificar proveedor y acceso |
| Campañas | Meta/LinkedIn/hojas u otros | Identificar fuentes y permisos |

Esta tabla debe reemplazarse por un mapa aprobado, no asumirse como definitivo.

## 4. Integración con Monday

Investigar:
- plan y cuenta;
- tableros, columnas, grupos y relaciones;
- automatizaciones y fórmulas;
- usuarios y permisos;
- archivos y comentarios;
- API disponible y límites;
- webhooks;
- exportaciones CSV/Excel;
- IDs y vínculos entre registros.

Diseñar un adaptador Monday que traduzca el modelo externo al modelo interno. Mantener tabla de mapeo `external_id ↔ internal_id`.

No crear sincronización bidireccional hasta definir:
- propiedad de cada campo;
- resolución de conflictos;
- prevención de loops;
- reintentos;
- logs y reconciliación.

## 5. Integración con STONE PROFIT SISTEM

Solicitar al proveedor/administrador:
- nombre legal y versión exacta del producto;
- documentación de API;
- endpoints y autenticación, si existe;
- soporte de webhooks;
- esquema de exportación;
- acceso de solo lectura a datos, si está permitido;
- módulos licenciados;
- procedimientos de respaldo;
- límites y costos de integración;
- contrato y restricciones.

No conectarse directamente a la base de datos ni automatizar interfaces por scraping sin autorización expresa del proveedor y de MAYA.

Si no existe API:
- evaluar exportaciones programadas;
- definir importación validada por lotes;
- crear conciliación;
- mantener carga manual asistida temporal;
- evitar automatización frágil de pantalla como primera opción.

## 6. CFDI y contabilidad mexicana

- Identificar PAC y sistema contable actuales.
- Validar con contador requisitos, flujo de emisión/cancelación y complemento de pago.
- Integrar mediante API oficial/documentada cuando exista.
- Conservar UUID fiscal, XML, PDF y acuses con acceso restringido.
- Mantener el sistema actual como autoridad fiscal hasta aceptación y aprobación del contador.
- No considerar un CFDI emitido hasta recibir confirmación válida del proveedor fiscal.
- Diseñar reintentos idempotentes y consulta de estado para evitar duplicar emisión.

## 7. Marketing

Posibles fuentes:
- formularios web;
- Meta Lead Ads/Meta Ads;
- LinkedIn;
- correo;
- WhatsApp;
- llamadas y visitas;
- referencias.

Investigar APIs, permisos, políticas y costos. Capturar UTM y click IDs solo cuando estén disponibles y sea lícito. Definir consentimiento y aviso de privacidad con asesoría correspondiente.

## 7.1 WhatsApp Business e Instagram (bandeja omnicanal)

Detalle en `docs/12-crm-omnicanal-y-agente.md`. Resumen:
- WhatsApp Cloud API con coexistencia (mismo número en la app y la API) vía Embedded Signup v4; webhooks a un endpoint del servidor; mensajes guardados antes de procesarse e idempotentes por ID externo.
- Instagram Messaging API (Instagram Login) con `instagram_business_basic` e `instagram_business_manage_messages`.
- Respetar ventana de 24 h; fuera de ella, plantillas (WhatsApp) o etiqueta de agente humano (Instagram, 7 días).
- Costos de Meta por mensaje; 1,000 mensajes de servicio gratis al mes por número desde el 1 oct 2026.
- Credenciales y tokens solo en variables seguras del servidor.

## 8. Plan de migración de datos

Por cada entidad:
1. inventariar campos;
2. perfilar nulos, duplicados y formatos;
3. normalizar catálogos;
4. crear tabla de mapeo;
5. importar muestra;
6. validar conteos y relaciones;
7. conciliar importes y existencias;
8. corregir errores;
9. aprobación del dueño del dato;
10. migración final y congelamiento controlado.

Guardar reportes de importación, errores y registros rechazados. Nunca sobrescribir datos de producción silenciosamente.

## 9. Plan de reversa

Para cada cambio:
- sistema anterior sigue disponible;
- exportación/backup previo;
- ventana de cambio;
- criterios para abortar;
- quién autoriza;
- cómo registrar operaciones durante la reversa;
- cómo reconciliar datos creados durante el piloto.

## 10. Criterios para retirar sistemas anteriores

Solo considerar retiro cuando:
- cobertura funcional aprobada;
- datos conciliados;
- usuarios capacitados;
- operación estable durante periodo acordado;
- reportes comparados;
- respaldos y recuperación probados;
- exportación histórica disponible;
- proveedor/contrato y obligaciones de conservación revisados;
- dirección, finanzas y responsables operativos firmen aceptación.
