# 08 — Seguridad, pruebas y operación

## 1. Seguridad

- MFA para roles privilegiados, si el proveedor lo soporta.
- Contraseñas/sesiones gestionadas por proveedor especializado.
- Mínimo privilegio.
- Autorización en backend y RLS cuando aplique.
- Secretos en gestor de secretos/variables seguras.
- TLS en tránsito y cifrado en reposo según proveedor.
- Storage privado y URLs firmadas con expiración.
- Validación de archivos, tamaño y tipo.
- Protección contra CSRF/XSS/SQL injection y abuso de endpoints.
- Rate limiting para operaciones sensibles.
- Registro y alerta de accesos/acciones anómalas.
- Revisión de dependencias y vulnerabilidades.
- Política de retención y eliminación conforme a obligaciones aplicables.
- Aviso de privacidad y controles de datos personales revisados legalmente.

## 2. Auditoría

Auditar:
- cambios de clientes/contactos sensibles;
- cambios de precio y costo;
- descuentos y aprobaciones;
- creación/confirmación/cancelación de cotización y pedido;
- movimientos y ajustes de inventario;
- órdenes de compra y recepciones;
- pagos y aplicaciones;
- documentos fiscales;
- cambios de roles/permisos;
- exportaciones masivas.

## 3. Pruebas

### Unitarias
Cálculos de importes, descuentos, impuestos, unidades, estados, permisos y reglas de atribución.

### Integración
Servicios con PostgreSQL, transacciones, RLS, almacenamiento y adaptadores.

### E2E
- crear lead y asignarlo;
- convertir lead en oportunidad;
- crear y enviar cotización;
- aceptar cotización y crear pedido una sola vez;
- reservar material;
- recibir compra y actualizar existencia;
- registrar pago parcial y aplicar a saldo;
- impedir acceso no autorizado;
- emitir/consultar CFDI en sandbox, si el proveedor lo ofrece.

### No funcionales
Rendimiento, concurrencia, recuperación, accesibilidad y seguridad.

## 4. Casos críticos

- dos vendedores editan simultáneamente la misma oportunidad;
- dos pedidos intentan reservar la misma pieza;
- reintento de conversión de cotización;
- pago duplicado recibido por webhook;
- recepción parcial;
- devolución de material;
- cambio de precio después de cotizar;
- usuario revocado con sesión activa;
- integración externa fuera de servicio;
- fallo a mitad de una transacción.

## 5. Respaldo y recuperación

Definir:
- frecuencia de backups;
- retención;
- ubicación/región;
- respaldo de base de datos y archivos;
- RPO (pérdida máxima de datos aceptable);
- RTO (tiempo objetivo de recuperación);
- responsables;
- pruebas periódicas de restauración.

No declarar que hay recuperación adecuada hasta probarla.

## 6. Observabilidad

- logs estructurados;
- monitoreo de errores;
- métricas de latencia y disponibilidad;
- trazas/correlation IDs para operaciones entre módulos;
- alertas de fallos de integración;
- panel de jobs fallidos;
- logs sin contraseñas, tokens ni datos personales innecesarios.

## 7. Producción

- staging previo;
- revisión de cambios;
- migraciones con plan de reversa;
- aprobación humana;
- ventana de despliegue;
- smoke tests;
- monitoreo posterior;
- registro de versión y responsable.

## 8. Cumplimiento y asesoría

Revisar con asesoría legal/fiscal mexicana:
- tratamiento de datos personales;
- aviso de privacidad;
- contratos con proveedores y encargados;
- conservación de documentación;
- CFDI y obligaciones contables;
- permisos de acceso y auditoría;
- transferencias internacionales de datos, si aplican.
