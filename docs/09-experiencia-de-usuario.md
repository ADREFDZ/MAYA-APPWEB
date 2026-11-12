# 09 — Experiencia de usuario

## 1. Principios

- Interfaz profesional, sobria y consistente con MAYA.
- Priorizar lectura, densidad de información y velocidad operativa.
- Evitar dashboards saturados y decoración sin función.
- Mantener jerarquía visual clara y estados reconocibles.
- Formularios con validación inmediata y mensajes accionables.
- Tablas con filtros, búsqueda, ordenamiento y vistas guardadas cuando aporten valor.
- Responsive; escritorio como entorno principal de operación y móvil para consulta/acciones rápidas.
- Accesibilidad: contraste, navegación por teclado, etiquetas y foco visible.

## 2. Navegación propuesta

- Inicio / Dashboard
- CRM
  - Leads
  - Clientes y contactos
  - Oportunidades
  - Actividades
- Ventas
  - Cotizaciones
  - Pedidos
  - Comisiones (cuando se definan)
- Catálogo
  - Materiales
  - Variantes
  - Listas de precios
- Inventario
  - Existencias
  - Lotes/piezas
  - Movimientos
  - Reservas
  - Almacenes
- Compras
  - Proveedores
  - Órdenes
  - Recepciones
- Finanzas
  - Cuentas por cobrar
  - Pagos
  - Cuentas por pagar
  - Gastos
- Marketing
  - Campañas
  - Fuentes
  - Atribución
- Reportes
- Administración
  - Usuarios y permisos
  - Configuración
  - Auditoría
  - Integraciones

Mostrar únicamente módulos y acciones autorizados.

## 3. Vistas prioritarias

### Dashboard por rol
Cada rol ve indicadores pertinentes, periodo, filtros y fecha de actualización.

### Ficha 360° de cliente
Datos, contactos, proyectos, oportunidades, actividades, cotizaciones, pedidos, saldos y documentos permitidos.

### Pipeline
Vista Kanban y tabla; filtros por vendedor, etapa, periodo, fuente y valor; mostrar próxima acción y días sin actividad.

### Detalle de cotización
Cliente, proyecto, partidas, unidades, precio, descuentos, impuestos, vigencia, versiones, aprobaciones e historial.

### Detalle de pedido
Estado, partidas, reserva, disponibilidad, preparación, entregas, documentos y saldo.

### Inventario
Filtros por material, variante, almacén, ubicación, lote/pieza, estado y disponibilidad. Para piedra natural, usar fotografías y dimensiones cuando existan.

## 4. Sistema visual

Definir tokens para:
- tipografía;
- escala de espaciado;
- colores semánticos;
- bordes y elevación;
- tablas y formularios;
- estados;
- componentes;
- breakpoints.

La identidad visual final debe aprobarse con MAYA. No imponer una estética distinta de la marca.

## 5. Reglas de interacción

- Confirmar acciones irreversibles o de alto impacto.
- Mostrar resumen antes de confirmar pedido, ajuste, pago o cancelación.
- No usar color como único indicador de estado.
- Guardar borradores cuando sea apropiado.
- Informar errores con contexto y solución.
- Evitar perder información por navegación accidental.
- Mostrar quién es responsable y cuál es la siguiente acción.
- Diferenciar claramente datos calculados, importados y capturados manualmente.
