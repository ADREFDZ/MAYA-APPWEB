/** Reclamos al proveedor (ADR-124): tipos, etiquetas y reglas puras. */

export type ClaimStatus = "borrador" | "enviado" | "aceptado" | "por_reponer" | "repuesto" | "rechazado" | "aplicado" | "cancelado";
export type ClaimReason = "falta" | "danada_devuelve" | "danada_queda";
export type ClaimRequest = "nota_credito" | "reposicion";

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  borrador: "Borrador",
  enviado: "Enviado",
  aceptado: "Aceptado",
  por_reponer: "Por reponer",
  repuesto: "Repuesto",
  rechazado: "Rechazado",
  aplicado: "Aplicado",
  cancelado: "Cancelado",
};
export const CLAIM_STATUS_TONE: Record<ClaimStatus, "neutral" | "ok" | "warning" | "danger" | "info"> = {
  borrador: "info",
  enviado: "warning",
  aceptado: "ok",
  por_reponer: "warning",
  repuesto: "ok",
  rechazado: "danger",
  aplicado: "ok",
  cancelado: "neutral",
};
export const CLAIM_REASON_LABEL: Record<ClaimReason, string> = {
  falta: "No llegó",
  danada_devuelve: "Dañada · se devuelve",
  danada_queda: "Dañada · se queda",
};
export const CLAIM_REQUEST_LABEL: Record<ClaimRequest, string> = { nota_credito: "Nota de crédito", reposicion: "Reposición del material" };

/** Estados abiertos (falta algo del proveedor o de Compras). */
export const CLAIM_OPEN: ClaimStatus[] = ["borrador", "enviado", "por_reponer"];

/** Avance para la barra: Borrador → Enviado → Respondido → Cerrado. */
export function claimStep(s: ClaimStatus): number {
  switch (s) {
    case "borrador":
      return 0;
    case "enviado":
      return 1;
    case "por_reponer":
      return 2;
    case "aceptado":
    case "rechazado":
    case "repuesto":
    case "aplicado":
      return 3;
    default:
      return -1;
  }
}

export type ClaimLine = {
  id: string;
  stock_unit_id: string;
  reason: ClaimReason;
  qty: number;
  unit_code: string;
  unit_cost: number;
  amount: number;
  accepted: boolean | null;
  resolved_at: string | null;
  stock_units: { serial: string; block: string | null; bundle: string | null; condition_status: string; logistics_status: string } | null;
  products: { name: string; sku: string } | null;
};

export type ClaimRow = {
  id: string;
  folio: string;
  sipl_id: string;
  po_id: string | null;
  supplier_id: string;
  currency_code: string;
  request: ClaimRequest;
  status: ClaimStatus;
  subtotal: number;
  tax_total: number;
  total: number;
  accepted_amount: number | null;
  supplier_ref: string | null;
  response_note: string | null;
  replacement_sipl_id: string | null;
  notes: string | null;
  sent_at: string | null;
  responded_at: string | null;
  created_at: string;
  created_by: string | null;
  accounts: { legal_name: string; trade_name: string | null; country: string | null } | null;
  sipl: { folio: string; invoice_number: string | null } | null;
  purchase_orders: { folio: string } | null;
  replacement: { folio: string } | null;
};

export const CLAIM_SELECT =
  "id, folio, sipl_id, po_id, supplier_id, currency_code, request, status, subtotal, tax_total, total, accepted_amount, supplier_ref, response_note, replacement_sipl_id, notes, sent_at, responded_at, created_at, created_by, accounts(legal_name, trade_name, country), sipl:supplier_invoices!supplier_claims_sipl_id_fkey(folio, invoice_number), purchase_orders(folio), replacement:supplier_invoices!supplier_claims_replacement_sipl_id_fkey(folio)";
export const CLAIM_LINE_SELECT =
  "id, stock_unit_id, reason, qty, unit_code, unit_cost, amount, accepted, resolved_at, stock_units(serial, block, bundle, condition_status, logistics_status), products(name, sku)";

export type ClaimFile = { id: string; kind: "evidencia" | "respuesta"; path: string; file_name: string; mime: string; size_bytes: number; created_at: string; created_by: string | null };
export const CLAIM_FILE_SELECT = "id, kind, path, file_name, mime, size_bytes, created_at, created_by";
export type ClaimEvent = { id: string; event: string; detail: string | null; created_at: string; created_by: string | null };

export const CLAIM_EVENT_LABEL: Record<string, string> = {
  creado: "Creó el reclamo",
  enviado: "Lo marcó como enviado al proveedor",
  aceptado: "Registró: aceptado",
  aceptado_parcial: "Registró: aceptado en parte",
  por_reponer: "Registró: el proveedor repondrá el material",
  repuesto: "Registró que llegó la reposición",
  rechazado: "Registró: rechazado",
  cancelado: "Canceló el reclamo",
  archivo: "Subió un archivo",
  archivo_quitado: "Quitó un archivo",
};

/** Días desde que se envió (para «Enviado · 3 días»). */
export function daysSince(iso: string | null, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000));
}

/** Suma de lo aceptado (con IVA en la misma proporción que el reclamo). */
export function acceptedTotal(lines: Pick<ClaimLine, "id" | "amount">[], accepted: Set<string>, subtotal: number, tax: number): number {
  const sub = lines.filter((l) => accepted.has(l.id)).reduce((s, l) => s + Number(l.amount), 0);
  const rate = subtotal > 0 ? tax / subtotal : 0;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return r2(r2(sub) + r2(sub * rate)); // igual que la base: subtotal + IVA redondeado
}

/** Signo de un importe a favor de MAYA: «−» solo si hay importe (nunca «−$0.00»). */
export const creditSign = (v: number | string | null | undefined) => (Number(v ?? 0) > 0 ? "−" : "");
