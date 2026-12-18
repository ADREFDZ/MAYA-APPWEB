"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, ButtonLink, DocColumn, DocColumns, DocField, Input, PageHeader, SegmentedControl, Totals, cn } from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { BUCKETS, BUCKET_LABEL, buildStatement, termsText, type AccountMove, type CustomerAging } from "@/lib/erp/receivables";
import { money } from "../../../../sales/shared";
import { fmtDate } from "../../../../purchases/shared";

const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";

export type StatementCustomer = {
  id: string;
  name: string;
  code: string | null;
  rfc: string | null;
  seller: string | null;
  terms: string | null;
  credit_days: number;
  credit_limit: number | null;
  credit_currency: string | null;
  credit_blocked: boolean;
  email: string | null;
};


/**
 * Estado de cuenta del cliente (ADR-130): saldo anterior, facturas (cargos) y anticipos o cobros (abonos) del
 * periodo con el saldo acumulado, y la antigüedad de lo que debe hoy. Una moneda a la vez. Se imprime para
 * mandárselo al cliente.
 */
export function StatementView({ customer: c, moves, aging, from, to, today, canCollect }: { customer: StatementCustomer; moves: AccountMove[]; aging: CustomerAging[]; from: string; to: string; today: string; canCollect?: boolean }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const router = useRouter();
  const statements = buildStatement(moves, from, to);
  const [cur, setCur] = useState(statements[0]?.currency ?? "MXN");
  const st = statements.find((s) => s.currency === cur) ?? statements[0];
  const ag = aging.find((a) => a.currency === cur);

  const setRange = (k: "desde" | "hasta", v: string) => {
    if (!v) return;
    const p = new URLSearchParams({ desde: from, hasta: to, [k]: v });
    router.replace(`?${p.toString()}`);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        back={{ href: "/erp/accounting/cuentas-por-cobrar", label: tr("Volver") }}
        title={tr("Estado de cuenta")}
        lead={<span>{c.name}{c.code ? ` · ${c.code}` : ""}</span>}
        actions={
          <>
            <Button variant="secondary" onClick={() => window.open(`/imprimir/estado-cuenta/${c.id}?desde=${from}&hasta=${to}&moneda=${cur}`, "_blank", "noopener")}>
              {tr("Imprimir / PDF")}
            </Button>
            {canCollect && <ButtonLink href={`/erp/accounting/cobros/nuevo?cliente=${c.id}`}>{tr("Registrar cobro")}</ButtonLink>}
          </>
        }
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-(--ink-muted)">
            <span className="mb-1 block">{tr("Desde")}</span>
            <Input type="date" value={from} max={to} onChange={(e) => setRange("desde", e.target.value)} className="w-40" />
          </label>
          <label className="text-xs text-(--ink-muted)">
            <span className="mb-1 block">{tr("Hasta")}</span>
            <Input type="date" value={to} min={from} max={today} onChange={(e) => setRange("hasta", e.target.value)} className="w-40" />
          </label>
        </div>
        {statements.length > 1 && (
          <SegmentedControl label={tr("Moneda")} size="sm" value={cur} onChange={setCur} options={statements.map((s) => ({ value: s.currency, label: s.currency }))} />
        )}
      </div>

      <DocColumns>
        <DocColumn>
          <section className={cn(CARD, "overflow-hidden")}>
            <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-5">
              <h2 className="text-base font-medium text-(--ink)">{tr("Movimientos")} <span className="ml-1 text-table font-normal text-(--ink-muted)">{fmtDate(from)} – {fmtDate(to)}</span></h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-table">
                <thead className="border-y border-(--border-card) bg-(--surface-subtle) text-xs text-(--ink-muted)">
                  <tr>
                    <th className="px-5 py-2 text-left font-medium">{tr("Fecha")}</th>
                    <th className="px-3 py-2 text-left font-medium">{tr("Documento")}</th>
                    <th className="px-3 py-2 text-right font-medium">{tr("Cargo")}</th>
                    <th className="px-3 py-2 text-right font-medium">{tr("Abono")}</th>
                    <th className="px-5 py-2 text-right font-medium">{tr("Saldo")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--border-card)">
                  <tr className="bg-(--surface-canvas)/60">
                    <td className="whitespace-nowrap px-5 py-2.5 text-(--ink-muted)">{fmtDate(from)}</td>
                    <td className="px-3 py-2.5 text-(--ink-muted)" colSpan={3}>{tr("Saldo anterior")}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums">{money(st?.opening ?? 0, cur)}</td>
                  </tr>
                  {(st?.moves ?? []).map((m) => (
                    <tr key={`${m.kind}:${m.id}`}>
                      <td className="whitespace-nowrap px-5 py-2.5">{fmtDate(m.date)}</td>
                      <td className="px-3 py-2.5">
                        <span className="block text-(--ink)">{m.doc}</span>
                        <span className="mt-0.5 block text-xs text-(--ink-muted)">
                          {m.order_id && <Link href={`/erp/sales/pedidos/${m.order_id}`} className="font-mono hover:underline">{tr("Pedido {f}", { f: m.order_folio ?? "" })}</Link>}
                          {m.reference && ` · ${m.reference}`}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{m.charge ? money(m.charge, cur) : ""}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ok">{m.credit ? money(m.credit, cur) : ""}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums">{money(m.running, cur)}</td>
                    </tr>
                  ))}
                  {!st?.moves.length && (
                    <tr><td colSpan={5} className="px-5 py-6 text-center text-(--ink-muted)">{tr("Sin movimientos en el periodo.")}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="px-5 py-3 text-xs text-(--ink-muted)">{tr("Cargos: facturas de las entregas. Abonos: anticipos y cobros recibidos. Un saldo negativo es dinero del cliente a su favor.")}</p>
          </section>
        </DocColumn>

        <DocColumn sticky>
          <aside className={cn(CARD, "p-5")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")} {cur}</h2>
            <Totals
              rows={[
                { key: "ini", label: tr("Saldo anterior"), value: money(st?.opening ?? 0, cur) },
                { key: "car", label: tr("Cargos"), value: money(st?.charges ?? 0, cur) },
                { key: "abo", label: tr("Abonos"), value: `−${money(st?.credits ?? 0, cur)}` },
                { key: "fin", label: (st?.closing ?? 0) < 0 ? tr("A favor del cliente al {d}", { d: fmtDate(to) }) : tr("Saldo al {d}", { d: fmtDate(to) }), value: money(Math.abs(st?.closing ?? 0), cur), kind: "total" },
              ]}
            />
            {ag && ag.balance > 0 && (
              <div className="mt-5 space-y-1.5">
                <p className="text-xs font-medium text-(--ink-muted)">{tr("Antigüedad de lo que debe hoy")}</p>
                {BUCKETS.filter((b) => ag.buckets[b] > 0).map((b) => (
                  <div key={b} className="flex items-center justify-between text-sm">
                    <span className={cn(b === "d90" && "text-danger")}>{tl(BUCKET_LABEL[b])}</span>
                    <span className="tabular-nums">{money(ag.buckets[b], cur)}</span>
                  </div>
                ))}
              </div>
            )}
          </aside>
          <aside className={cn(CARD, "p-5")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Cliente")}</h2>
            <div className="grid gap-3">
              <DocField label={tr("RFC")}>{c.rfc ?? "—"}</DocField>
              <DocField label={tr("Vendedor")}>{c.seller ?? "—"}</DocField>
              <DocField label={tr("Condiciones")}>{termsText(c.terms, c.credit_days, tr("Contado"), (n) => tr("{n} días", { n }))}</DocField>
              <DocField label={tr("Límite de crédito")}>
                {c.credit_limit ? money(c.credit_limit, c.credit_currency ?? "MXN") : "—"}
                {c.credit_blocked && <Badge tone="danger" className="ml-2">{tr("Crédito retenido")}</Badge>}
              </DocField>
            </div>
          </aside>
        </DocColumn>
      </DocColumns>
    </div>
  );
}
