# 02 — Procesos de negocio

Los siguientes flujos son hipótesis de diseño. Deben mapearse contra la operación real de MAYA antes de implementarlos.

## 1. Lead a cliente (Lead-to-Customer)

1. Se recibe un prospecto desde formulario, llamada, WhatsApp, LinkedIn, Meta, visita, recomendación u otra fuente.
2. Se registra fecha, fuente, campaña si existe, datos de contacto, interés y consentimiento/aviso aplicable.
3. Se detectan posibles duplicados.
4. Se asigna responsable según reglas aprobadas.
5. El vendedor registra primer contacto y siguiente actividad.
6. Se califica el prospecto.
7. Si existe oportunidad real, se convierte o vincula a una oportunidad sin perder el historial del lead.
8. Si no es viable, se registra motivo de pérdida/descalificación.

**Controles:** evitar duplicados, no perder fuente original, registrar responsable y siguiente acción.

## 2. Oportunidad a cotización

1. Crear oportunidad vinculada a empresa/contacto.
2. Registrar proyecto, ubicación, tipo de espacio, necesidades, materiales y horizonte de compra, solo si esos datos forman parte del proceso real.
3. Añadir productos/variantes y condiciones.
4. Consultar precio autorizado y disponibilidad informativa.
5. Crear cotización en borrador.
6. Validar descuentos, moneda, impuestos y vigencia.
7. Enviar cotización y registrar versión/fecha.
8. Dar seguimiento y registrar resultado.

**Controles:** snapshots de partidas y precios; autorización para descuentos; no confundir cotización con inventario reservado.

## 3. Cotización aceptada a pedido

1. Confirmar aceptación según evidencia aprobada (firma, correo, anticipo u otro criterio).
2. Validar cliente, partidas, condiciones, vigencia y autorizaciones.
3. Verificar disponibilidad o definir compra/abastecimiento.
4. Convertir a pedido mediante operación idempotente.
5. Conservar vínculo a cotización y su versión aceptada.
6. Determinar política de reserva de material.
7. Notificar a operaciones y finanzas.

**Controles:** una cotización no debe generar pedidos duplicados; cambios posteriores deben generar revisión/orden de cambio según política.

## 4. Compra a recepción

1. Crear solicitud/orden de compra.
2. Validar proveedor, costo, moneda, condiciones y autorizaciones.
3. Enviar orden al proveedor.
4. Registrar confirmación, fecha estimada y logística.
5. Recibir parcial o totalmente.
6. Inspeccionar cantidad, condición y atributos del material.
7. Asignar lote/pieza/ubicación según modelo aprobado.
8. Conciliar orden, recepción y factura del proveedor.
9. Actualizar inventario y costo conforme a política.

**Controles:** recepción no debe exceder orden sin excepción autorizada; registrar daños, faltantes y diferencias.

## 5. Inventario y trazabilidad

Definir por separado:
- existencia física;
- existencia disponible;
- existencia reservada;
- existencia comprometida;
- material en tránsito;
- material dañado/no vendible.

Los movimientos deben tener tipo, fecha, usuario, referencia documental, origen/destino, unidad, cantidad y motivo.

Para piedra natural, validar si la unidad trazable es lote, paquete, losa o combinación. Si se venden cortes, definir cómo se descuenta el remanente y cómo se conserva la trazabilidad del origen.

## 6. Pedido a entrega

1. Revisar estado del pedido y condiciones de pago.
2. Confirmar reserva/abastecimiento.
3. Preparar material.
4. Verificar material, dimensiones, cantidad y estado.
5. Registrar salida física.
6. Registrar entrega, evidencia y recepción del cliente.
7. Emitir documentos comerciales/fiscales conforme a política.
8. Actualizar saldo y estado del pedido.

**Controles:** reserva no equivale a salida; salida no equivale a entrega; registrar entregas parciales.

## 7. Cobranza y aplicación de pagos

1. Crear saldo por cobrar asociado al documento correspondiente.
2. Registrar pago con fecha, importe, moneda, método, referencia y evidencia.
3. Aplicar el pago a uno o varios saldos conforme a reglas aprobadas.
4. Permitir pagos parciales y anticipos.
5. Conciliar depósitos y complementos fiscales cuando corresponda.
6. Registrar diferencias, devoluciones o contracargos mediante ajustes auditables.

**Controles:** no modificar saldos manualmente sin transacción; separar fecha de pago, fecha de registro y fecha de aplicación.

## 8. Marketing a venta atribuida

1. Registrar fuente original y datos de campaña disponibles.
2. Conservar UTM/click IDs cuando sean obtenidos lícitamente.
3. Vincular interacciones con lead y oportunidad.
4. Definir modelo de atribución.
5. Relacionar ventas con oportunidades y fuente.
6. Calcular indicadores solo con datos completos y reglas documentadas.

**Controles:** distinguir fuente declarada por cliente, fuente técnica capturada y atribución calculada.

## 9. Cancelaciones, devoluciones y correcciones

No borrar registros confirmados. Definir procedimientos separados para:
- cancelar cotización;
- cancelar pedido;
- liberar reserva;
- devolver material;
- revertir salida;
- emitir nota de crédito;
- devolver/aplicar pago;
- ajustar inventario;
- corregir factura/CFDI.

Cada caso requiere autorización, motivo, referencias y efectos financieros/fiscales.

## 10. Taller de levantamiento

Para cada flujo, documentar:
- responsable;
- evento que inicia;
- datos obligatorios;
- sistemas actuales utilizados;
- aprobaciones;
- excepciones;
- documentos generados;
- estados;
- tiempos esperados;
- errores frecuentes;
- indicadores;
- sistema que hoy contiene la fuente oficial.
