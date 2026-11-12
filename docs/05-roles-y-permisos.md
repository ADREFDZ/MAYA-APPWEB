# 05 — Roles y permisos

## 1. Principios

- Mínimo privilegio.
- Denegar por defecto.
- Separar ver, crear, editar, aprobar, exportar, cancelar y administrar.
- Los permisos se validan en servidor; RLS protege el acceso a datos cuando corresponda.
- Acceso a costos, márgenes, finanzas y datos personales debe ser explícito.
- El acceso de administradores también queda auditado.
- No asumir que todos los empleados pueden consultar toda la información.

## 2. Roles iniciales candidatos

| Rol | Alcance típico |
|---|---|
| Dirección | dashboards y datos globales autorizados; aprobaciones |
| Administrador de sistema | usuarios, roles, configuración técnica; no implica acceso automático a todo dato financiero |
| Gerencia comercial | pipeline, clientes, cotizaciones, desempeño del equipo |
| Vendedor | cartera asignada, actividades, oportunidades, cotizaciones y pedidos permitidos |
| Marketing | campañas, fuentes, leads y métricas autorizadas |
| Compras | proveedores, órdenes y recepciones |
| Almacén | existencias, ubicaciones, reservas, movimientos y entregas |
| Finanzas | CxC, CxP, pagos, gastos y reportes financieros |
| Contador/externo | acceso limitado a documentos/exportaciones necesarios |
| Auditor/consulta | solo lectura de conjuntos expresamente autorizados |

## 3. Matriz inicial

Leyenda: `V` ver, `C` crear, `E` editar, `A` aprobar, `X` exportar, `-` sin acceso. Debe detallarse por acción y alcance.

| Módulo | Dirección | Admin sistema | Gerencia ventas | Vendedor | Marketing | Compras | Almacén | Finanzas |
|---|---|---|---|---|---|---|---|---|
| CRM | V | Config. | V/C/E | V/C/E asignado | V/C leads | - | - | V limitado |
| Ventas | V/A | Config. | V/C/E/A según límites | V/C/E propias | V agregado | V limitado | V operativo | V |
| Catálogo | V | Config. | V | V | V | V/E datos compra | V | V costos autorizados |
| Inventario | V | Config. | V disponibilidad | V disponibilidad | V agregado | V/C recepción | V/C/E operativo | V costos autorizados |
| Compras | V/A | Config. | V limitado | - | - | V/C/E | V recepción | V costos/pagos |
| Finanzas | V | Config. | V limitado | - | - | V limitado | - | V/C/E/A |
| Marketing | V | Config. | V | V limitado | V/C/E | - | - | V gasto autorizado |
| Reportes | V | Config. | Comercial | Propios | Marketing | Compras | Inventario | Finanzas |

Esta matriz es orientativa. Debe revisarse con dirección y responsables. Los permisos de configuración no equivalen a permisos para leer/modificar todas las operaciones.

## 4. Alcances de datos

Además del rol, puede limitarse por:
- vendedor asignado;
- equipo;
- sucursal;
- almacén;
- región;
- propiedad/creador;
- clasificación de confidencialidad.

## 5. Acciones sensibles que requieren aprobación

Definir límites y aprobadores para:
- descuento por encima de umbral;
- cambio de precio/costo;
- ajuste de inventario;
- liberación de reserva;
- cancelación de pedido;
- devolución;
- aplicación/reverso de pago;
- gasto;
- orden de compra;
- exportación masiva;
- cambio de permisos.

## 6. Auditoría

Registrar como mínimo:
- actor;
- fecha/hora;
- acción;
- entidad y registro;
- resultado;
- motivo cuando aplique;
- valores anteriores/nuevos minimizados;
- origen de la acción (UI/API/integración).

No registrar contraseñas, tokens ni datos sensibles innecesarios.
