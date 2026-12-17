/**
 * Avance de un pedido de venta (fase 2 del rediseño, lista de Pedidos). Sale de la vista
 * `sales_order_progress` (hoja de selección, facturas y remisiones) y del estado del pedido.
 */
export type OrderProgress = {
  order_id: string;
  selection_signed: boolean;
  selection_sent: boolean;
  invoiced: boolean;
  delivered_count: number;
  open_deliveries: number;
  ready_to_ship: boolean;
};

export const ORDER_STEPS = ["Por confirmar", "Confirmado", "Selección", "Facturado", "Entregado", "Cerrado"] as const;
export type OrderStep = (typeof ORDER_STEPS)[number];

export const NO_PROGRESS: Omit<OrderProgress, "order_id"> = { selection_signed: false, selection_sent: false, invoiced: false, delivered_count: 0, open_deliveries: 0, ready_to_ship: false };

/** Paso actual (0–5); `null` si está cancelado (no lleva franja). */
export function orderStep(status: string, p: Omit<OrderProgress, "order_id">): number | null {
  if (status === "cancelado") return null;
  if (status === "cerrado") return 5;
  if (status === "por_confirmar") return 0;
  if (p.delivered_count > 0 && p.open_deliveries === 0) return 4;
  if (p.invoiced) return 3;
  if (p.selection_signed) return 2;
  return 1;
}

export type NextStep =
  | "Cobrar anticipo"
  | "Enviar hoja de selección"
  | "Recordar firma de la selección"
  | "Preparar hoja de surtido"
  | "Facturar la entrega"
  | "Surtir la remisión"
  | "Cobrar saldo antes de cargar"
  | "Entregar"
  | "Cobrar saldo"
  | "Cerrar pedido";

/** Lo que sigue para mover el pedido; `null` si ya no hay nada que hacer (cerrado o cancelado). */
export function nextStep(status: string, p: Omit<OrderProgress, "order_id">, balance: number): NextStep | null {
  const step = orderStep(status, p);
  const owes = balance > 0.004;
  switch (step) {
    case 0:
      return "Cobrar anticipo";
    case 1:
      return p.selection_sent ? "Recordar firma de la selección" : "Enviar hoja de selección";
    case 2:
      // Selección firmada: se surte la entrega y se factura cuando ya está surtida (la factura va por entrega).
      if (p.ready_to_ship) return "Facturar la entrega";
      return p.open_deliveries > 0 ? "Surtir la remisión" : "Preparar hoja de surtido";
    case 3:
      if (p.ready_to_ship) return owes ? "Cobrar saldo antes de cargar" : "Entregar";
      return p.open_deliveries > 0 ? "Surtir la remisión" : owes ? "Cobrar saldo antes de cargar" : "Entregar";
    case 4:
      return owes ? "Cobrar saldo" : "Cerrar pedido";
    default:
      return null;
  }
}

/**
 * El mismo avance que la vista `sales_order_progress`, calculado con lo que ya tiene la pantalla del pedido
 * (hojas de selección, remisiones y si hay factura vigente).
 */
export function progressFrom(sheets: { status: string }[], deliveries: { status: string }[], invoiced: boolean): Omit<OrderProgress, "order_id"> {
  return {
    selection_signed: sheets.some((s) => s.status === "firmada"),
    selection_sent: sheets.some((s) => s.status === "enviada"),
    invoiced,
    delivered_count: deliveries.filter((d) => d.status === "entregada").length,
    open_deliveries: deliveries.filter((d) => d.status === "por_surtir" || d.status === "surtida").length,
    ready_to_ship: deliveries.some((d) => d.status === "surtida"),
  };
}

/** Pasos de una cotización (rediseño fase 2): borrador → lista → enviada → aceptada. */
export const QUOTE_STEPS = ["Borrador", "Lista para enviar", "Enviada", "Aceptada"] as const;

/** Paso actual de la cotización; 4 = aceptada (franja completa); `null` si ya no sigue (rechazada, cancelada, reemplazada). */
export function quoteStep(status: string): number | null {
  switch (status) {
    case "borrador":
    case "por_aprobar":
      return 0;
    case "aprobada":
      return 1;
    case "enviada":
      return 2;
    case "aceptada":
      return 4;
    default:
      return null;
  }
}
