# 11 — Glosario y reglas de datos

## Glosario

- **Lead:** prospecto que aún requiere calificación.
- **Cliente/cuenta:** entidad comercial con la que MAYA mantiene o puede mantener una relación.
- **Contacto:** persona asociada a una cuenta.
- **Oportunidad:** posibilidad concreta de negocio con importe/etapa estimados.
- **Cotización:** oferta comercial con partidas, condiciones y vigencia; no es pedido.
- **Pedido:** compromiso comercial aceptado y registrado.
- **Reserva:** asignación temporal de inventario a una operación; no es salida física.
- **Movimiento de inventario:** evento que modifica o traslada existencia.
- **Lote:** conjunto de unidades recibidas bajo una referencia común.
- **Pieza/losa:** unidad física identificable, si el modelo operativo lo requiere.
- **Recepción:** confirmación física de mercancía recibida.
- **CxC:** cuenta por cobrar.
- **CxP:** cuenta por pagar.
- **CFDI:** Comprobante Fiscal Digital por Internet.
- **PAC:** Proveedor Autorizado de Certificación.
- **RLS:** Row Level Security.
- **RPO:** objetivo de punto de recuperación, pérdida de datos tolerable.
- **RTO:** objetivo de tiempo de recuperación.

## Reglas de datos propuestas

1. Un registro maestro debe tener ID interno inmutable.
2. Los códigos comerciales no deben reutilizarse.
3. Los importes se guardan como decimal exacto y con moneda.
4. La unidad de medida debe ser explícita.
5. No sumar cantidades de unidades incompatibles.
6. No calcular área a partir de dimensiones sin definir unidad, precisión y redondeo.
7. Los estados válidos deben estar documentados.
8. Los documentos confirmados conservan snapshots históricos.
9. Las operaciones de inventario y pagos tienen referencia documental y actor.
10. Las correcciones de movimientos se realizan mediante reversa/ajuste.
11. Los datos importados conservan referencia al sistema y registro de origen.
12. La importación debe ser repetible sin duplicar registros (idempotencia).
13. Los datos personales se minimizan y se restringe su acceso.
14. Los datos de prueba deben ser ficticios o anonimizados.
15. Cada KPI debe tener fórmula, filtros, periodo, fuente y propietario.

## Ejemplos de estados candidatos

No son definitivos; validar con MAYA.

**Lead:** nuevo, asignado, contactado, calificado, convertido, descalificado.

**Oportunidad:** nueva, descubrimiento, especificación, cotización, negociación, ganada, perdida, pausada.

**Cotización:** borrador, en revisión, aprobada, enviada, aceptada, rechazada, vencida, cancelada.

**Pedido:** pendiente de confirmación, confirmado, en abastecimiento, parcialmente disponible, listo, en preparación, parcialmente entregado, entregado, cancelado.

**Inventario:** disponible, reservado, en tránsito, dañado, bloqueado, vendido/salido.

**Compra:** borrador, en aprobación, enviada, confirmada, recepción parcial, recibida, cerrada, cancelada.
