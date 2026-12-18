/**
 * Cuentas por cobrar (ADR-130): reglas puras de antigüedad y resumen por cliente.
 *
 * Una partida abierta es una factura de entrega con saldo (total − anticipo aplicado − cobros ligados a ella)
 * o un anticipo con saldo sin aplicar (dinero del cliente que aún no cubre ninguna factura). La antigüedad se
 * mide por días vencidos: la factura vence en su fecha de CFDI + los días de crédito del cliente (contado = 0).
 * Cada moneda se suma aparte; nunca se mezclan pesos y dólares.
 */

export type OpenItemKind = "factura" | "anticipo";

export type OpenItem = {
  kind: OpenItemKind;
  /** id de la factura o del pedido (anticipo). */
  id: string;
  account_id: string;
  account_name: string;
  account_code: string | null;
  seller_name: string | null;
  terms: string | null;
  credit_days: number;
  credit_limit: number | null;
  credit_currency: string | null;
  credit_blocked: boolean;
  order_id: string;
  order_folio: string;
  job_name: string | null;
  /** Folio de la remisión (factura) o null (anticipo). */
  delivery_folio: string | null;
  cfdi_uuid: string | null;
  /** Fecha del CFDI (factura) o del último anticipo (anticipo). */
  date: string;
  currency: string;
  /** Factura: total; anticipo: cobrado en el pedido. */
  total: number;
  /** Factura: anticipo aplicado + cobros; anticipo: lo ya aplicado a facturas. */
  paid: number;
  /** Lo que falta (factura) o lo que queda por aplicar (anticipo); siempre positivo. */
  balance: number;
};

export type Bucket = "por_vencer" | "d1_30" | "d31_60" | "d61_90" | "d90";
export const BUCKETS: Bucket[] = ["por_vencer", "d1_30", "d31_60", "d61_90", "d90"];
export const BUCKET_LABEL: Record<Bucket, string> = {
  por_vencer: "Por vencer",
  d1_30: "1–30 días",
  d31_60: "31–60 días",
  d61_90: "61–90 días",
  d90: "Más de 90",
};

const DAY = 864e5;
const toUtc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

export function addDays(iso: string, days: number): string {
  return new Date(toUtc(iso) + days * DAY).toISOString().slice(0, 10);
}

/** Vencimiento de una factura: fecha del CFDI + días de crédito (contado o sin dato = el mismo día). */
export const dueDate = (item: Pick<OpenItem, "date" | "credit_days">) => addDays(item.date, Math.max(0, Math.trunc(item.credit_days || 0)));

/** Días vencidos al corte (0 si aún no vence). */
export function daysPastDue(item: Pick<OpenItem, "date" | "credit_days">, asOf: string): number {
  return Math.max(0, Math.round((toUtc(asOf) - toUtc(dueDate(item))) / DAY));
}

export function bucketOf(item: Pick<OpenItem, "date" | "credit_days">, asOf: string): Bucket {
  const d = daysPastDue(item, asOf);
  if (d <= 0) return "por_vencer";
  if (d <= 30) return "d1_30";
  if (d <= 60) return "d31_60";
  if (d <= 90) return "d61_90";
  return "d90";
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export type CustomerAging = {
  /** account_id|moneda */
  key: string;
  account_id: string;
  account_name: string;
  account_code: string | null;
  seller_name: string | null;
  terms: string | null;
  currency: string;
  buckets: Record<Bucket, number>;
  /** Facturado por cobrar. */
  balance: number;
  /** Lo vencido (todo menos «por vencer»). */
  overdue: number;
  /** Anticipos sin aplicar. */
  deposits: number;
  /** Por cobrar − anticipos (lo que de verdad falta si se aplicaran). */
  net: number;
  invoices: number;
  oldestDays: number;
  credit_limit: number | null;
  /** % del límite usado (solo si el límite es de la misma moneda). */
  limitUsed: number | null;
  credit_blocked: boolean;
};

const emptyBuckets = (): Record<Bucket, number> => ({ por_vencer: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0 });

/** Resumen por cliente y moneda, ordenado por lo vencido más viejo y luego por saldo. */
export function agingByCustomer(items: OpenItem[], asOf: string): CustomerAging[] {
  const map = new Map<string, CustomerAging>();
  for (const it of items) {
    if (!(it.balance > 0.004)) continue;
    const key = `${it.account_id}|${it.currency}`;
    let row = map.get(key);
    if (!row) {
      row = {
        key,
        account_id: it.account_id,
        account_name: it.account_name,
        account_code: it.account_code,
        seller_name: it.seller_name,
        terms: it.terms,
        currency: it.currency,
        buckets: emptyBuckets(),
        balance: 0,
        overdue: 0,
        deposits: 0,
        net: 0,
        invoices: 0,
        oldestDays: 0,
        credit_limit: it.credit_limit,
        limitUsed: null,
        credit_blocked: it.credit_blocked,
      };
      map.set(key, row);
    }
    if (it.kind === "anticipo") {
      row.deposits = round2(row.deposits + it.balance);
      continue;
    }
    const b = bucketOf(it, asOf);
    row.buckets[b] = round2(row.buckets[b] + it.balance);
    row.balance = round2(row.balance + it.balance);
    if (b !== "por_vencer") row.overdue = round2(row.overdue + it.balance);
    row.invoices += 1;
    row.oldestDays = Math.max(row.oldestDays, daysPastDue(it, asOf));
  }
  const out = [...map.values()].map((r) => {
    const sameCurrency = (items.find((i) => i.account_id === r.account_id)?.credit_currency ?? r.currency) === r.currency;
    return {
      ...r,
      net: round2(r.balance - r.deposits),
      limitUsed: r.credit_limit && r.credit_limit > 0 && sameCurrency ? r.balance / r.credit_limit : null,
    };
  });
  return out.sort((a, b) => b.oldestDays - a.oldestDays || b.balance - a.balance || a.account_name.localeCompare(b.account_name, "es"));
}

/** Totales por moneda (para las cifras de arriba y el pie). */
export function totalsByCurrency(rows: CustomerAging[]) {
  const m = new Map<string, { balance: number; overdue: number; d90: number; deposits: number }>();
  for (const r of rows) {
    const t = m.get(r.currency) ?? { balance: 0, overdue: 0, d90: 0, deposits: 0 };
    t.balance = round2(t.balance + r.balance);
    t.overdue = round2(t.overdue + r.overdue);
    t.d90 = round2(t.d90 + r.buckets.d90);
    t.deposits = round2(t.deposits + r.deposits);
    m.set(r.currency, t);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

// ---------------------------------------------------------------------------
// Estado de cuenta del cliente
// ---------------------------------------------------------------------------

/** Un movimiento del cliente: la factura es cargo; el anticipo, el cobro recibido o el ajuste por redondeo es abono. */
export type AccountMove = {
  id: string;
  date: string;
  kind: "factura" | "cobro" | "anticipo" | "ajuste" | "cancelacion";
  /** Texto del documento: «Factura · remisión 9015-1», «Anticipo ANT-0042». */
  doc: string;
  order_id: string | null;
  order_folio: string | null;
  reference: string | null;
  currency: string;
  charge: number;
  credit: number;
};

export type AccountStatement = {
  currency: string;
  opening: number;
  charges: number;
  credits: number;
  closing: number;
  /** Movimientos del periodo con su saldo acumulado. */
  moves: (AccountMove & { running: number })[];
};

/**
 * Estado de cuenta por moneda entre dos fechas (incluidas): saldo anterior = todo lo de antes de «desde»;
 * después cada movimiento en orden de fecha, primero los cargos del día y luego los abonos.
 */
export function buildStatement(moves: AccountMove[], from: string, to: string): AccountStatement[] {
  const byCur = new Map<string, AccountMove[]>();
  for (const m of moves) if (m.date <= to) (byCur.get(m.currency) ?? byCur.set(m.currency, []).get(m.currency)!).push(m);
  const out: AccountStatement[] = [];
  for (const [currency, list] of [...byCur.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || b.charge - a.charge || a.doc.localeCompare(b.doc));
    let opening = 0;
    let running = 0;
    let charges = 0;
    let credits = 0;
    const rows: AccountStatement["moves"] = [];
    for (const m of sorted) {
      if (m.date < from) {
        opening = round2(opening + m.charge - m.credit);
        running = opening;
        continue;
      }
      running = round2(running + m.charge - m.credit);
      charges = round2(charges + m.charge);
      credits = round2(credits + m.credit);
      rows.push({ ...m, running });
    }
    out.push({ currency, opening, charges, credits, closing: round2(opening + charges - credits), moves: rows });
  }
  return out;
}

/** «Crédito 30 días» tal cual; si el nombre no dice los días, se agregan («Neto · 30 días»). Sin condiciones = contado. */
export function termsText(terms: string | null, days: number, cash: string, daysText: (n: number) => string): string {
  if (!terms) return days ? daysText(days) : cash;
  return days && !terms.includes(String(days)) ? `${terms} · ${daysText(days)}` : terms;
}
