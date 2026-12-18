"use client";

import { Badge, Notice, Totals, type TotalRow } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { usedPct, type CreditState, type CreditStatus } from "@/lib/erp/credit";

const fmt = (n: number, cur: string) => n.toLocaleString("es-MX", { style: "currency", currency: cur, currencyDisplay: "narrowSymbol" });

/** Etiqueta del estado de crédito (ficha, cartera). */
export function CreditBadge({ c }: { c: CreditStatus }) {
  const tr = useTr(ERP_ACCOUNTING);
  const map: Record<CreditState, { tone: "danger" | "warning" | "ok" | "neutral"; text: string }> = {
    retenido: { tone: "danger", text: tr("Retenido") },
    vencido: { tone: "danger", text: c.max_late ? tr("Vencido {n} días", { n: c.max_late }) : tr("Vencido") },
    excedido: { tone: "warning", text: tr("Pasa su límite") },
    ok: { tone: "ok", text: tr("Al corriente") },
    contado: { tone: "neutral", text: tr("Contado") },
  };
  const m = map[c.status];
  return <Badge tone={m.tone}>{m.text}</Badge>;
}

/**
 * Aviso del candado en cotización y pedido (ADR-132): no bloquea vender ni cobrar anticipos, solo dice que la
 * salida de material se detendrá. Nada si el cliente está al corriente.
 */
export function CreditNotice({ c }: { c: CreditStatus | null }) {
  const tr = useTr(ERP_ACCOUNTING);
  if (!c) return null;
  if (c.status === "retenido")
    return (
      <Notice tone="danger" title={tr("Crédito retenido por Finanzas")}>
        {tr("Se puede cotizar y recibir anticipos; la salida de material necesita pago o autorización de Finanzas.")}
      </Notice>
    );
  if (c.status === "vencido")
    return (
      <Notice tone="warning" title={tr("Cliente con saldo vencido: {amount}", { amount: fmt(c.overdue, c.currency) })}>
        {c.max_late ? `${tr("{n} días de atraso.", { n: c.max_late })} ` : ""}
        {tr("Se puede cotizar y recibir anticipos; la salida de material se detiene hasta cobrar o autorizar.")}
      </Notice>
    );
  if (c.status === "excedido")
    return (
      <Notice tone="warning" title={tr("Cliente arriba de su límite de crédito")}>
        {tr("Usado {used} de {limit}. Las entregas con saldo necesitan cobro o autorización.", { used: fmt(c.used, c.currency), limit: fmt(c.limit, c.currency) })}
      </Notice>
    );
  return null;
}

/** Tarjeta «Crédito» de la ficha del cliente: límite, usado, vencido, disponible y su estado. */
export function CreditSummary({ c, collectionNotes }: { c: CreditStatus; collectionNotes?: string | null }) {
  const tr = useTr(ERP_ACCOUNTING);
  const cur = c.currency;
  const rows: TotalRow[] = c.has_credit
    ? [
        { key: "l", label: tr("Límite"), value: fmt(c.limit, cur), kind: "total" },
        { key: "u", label: tr("Usado (facturas por cobrar)"), value: fmt(c.used, cur) },
        ...(c.overdue > 0 ? [{ key: "v", label: tr("Vencido a más de {n} días de gracia", { n: c.hold_days }), value: fmt(c.overdue, cur) }] : []),
        { key: "d", label: tr("Disponible"), value: fmt(c.available ?? 0, cur), kind: c.status === "ok" ? "ok" : "default" },
        ...(c.open_orders > 0 ? [{ key: "p", label: tr("Pedidos confirmados sin facturar (informativo)"), value: fmt(c.open_orders, cur), kind: "muted" as const }] : []),
      ]
    : [
        { key: "l", label: tr("Límite"), value: tr("Sin crédito (contado)"), kind: "total" },
        { key: "u", label: tr("Facturas por cobrar"), value: fmt(c.used, cur) },
        ...(c.overdue > 0 ? [{ key: "v", label: tr("Vencido a más de {n} días de gracia", { n: c.hold_days }), value: fmt(c.overdue, cur) }] : []),
      ];
  const pct = usedPct(c);
  const terms = [c.days ? tr("{n} días de crédito", { n: c.days }) : null, tr("{n} días de gracia", { n: c.hold_days }), c.exempt ? tr("exento del candado") : null].filter(Boolean).join(" · ");
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-(--ink-muted)">{terms}</p>
        <CreditBadge c={c} />
      </div>
      <Totals rows={rows} meter={c.has_credit ? { pct, label: tr("Usado"), tone: c.status === "ok" ? (pct >= 80 ? "warning" : "ink") : "danger" } : undefined} />
      {c.lock_note && <p className="text-xs text-danger">{c.lock_note}</p>}
      {collectionNotes && <p className="text-xs text-(--ink-muted)"><span className="font-medium text-(--ink)">{tr("Cobranza:")}</span> {collectionNotes}</p>}
    </div>
  );
}
