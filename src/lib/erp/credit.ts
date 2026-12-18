/**
 * Límite de crédito y candado (ADR-132). El estado lo calcula la base (erp_customer_credit_status) y la salida de
 * material lo vuelve a revisar; aquí solo se interpreta para los avisos.
 */
export type CreditState = "retenido" | "vencido" | "excedido" | "ok" | "contado";
export type CreditStatus = {
  account_id: string;
  status: CreditState;
  has_credit: boolean;
  limit: number;
  currency: string;
  days: number;
  hold_days: number;
  blocked: boolean;
  exempt: boolean;
  lock_note: string | null;
  /** Saldo de sus facturas vigentes, en la moneda del crédito. */
  used: number;
  /** Lo vencido más allá de los días de gracia. */
  overdue: number;
  /** Días de atraso de la factura más vencida (null si nada vence). */
  max_late: number | null;
  /** Pedidos confirmados sin facturar (solo informativo). */
  open_orders: number;
  /** Límite − usado (null si no tiene crédito). */
  available: number | null;
};

export function normalizeCredit(c: unknown): CreditStatus | null {
  if (!c || typeof c !== "object") return null;
  const x = c as Record<string, unknown>;
  const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
  return {
    account_id: String(x.account_id),
    status: x.status as CreditState,
    has_credit: !!x.has_credit,
    limit: n(x.limit),
    currency: String(x.currency ?? "MXN"),
    days: n(x.days),
    hold_days: n(x.hold_days),
    blocked: !!x.blocked,
    exempt: !!x.exempt,
    lock_note: (x.lock_note as string | null) ?? null,
    used: n(x.used),
    overdue: n(x.overdue),
    max_late: x.max_late === null || x.max_late === undefined ? null : Number(x.max_late),
    open_orders: n(x.open_orders),
    available: x.available === null || x.available === undefined ? null : Number(x.available),
  };
}

/** Candado: retenido, vencido o pasado de su límite. */
export const isLocked = (c: CreditStatus | null) => !!c && (c.status === "retenido" || c.status === "vencido" || c.status === "excedido");

/**
 * ¿La entrega puede salir sin autorización? Igual que la base: con saldo vencido nunca; con saldo en la factura
 * solo si el cliente tiene crédito y está al corriente y dentro de su límite.
 */
export function releaseCheck(c: CreditStatus | null, invoiceBalance: number): "ok" | "a_credito" | "vencido" | "retenido" | "excedido" | "contado" {
  if (c?.status === "vencido") return "vencido";
  if (invoiceBalance <= 0.005) return "ok";
  if (!c) return "contado";
  if (c.status === "retenido") return "retenido";
  if (c.status === "excedido") return "excedido";
  if (c.status === "ok") return "a_credito";
  return "contado";
}

/** Porcentaje usado del límite (0–100+). */
export const usedPct = (c: CreditStatus) => (c.limit > 0 ? (c.used / c.limit) * 100 : 0);
