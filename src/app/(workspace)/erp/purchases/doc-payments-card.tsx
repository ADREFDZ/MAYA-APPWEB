"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ButtonLink, Button, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { money } from "../sales/shared";
import { fmtDate } from "./shared";
import { applyAdvance } from "../accounting/pagos-proveedores/actions";
import { ApplyDialog } from "../accounting/pagos-proveedores/[id]/payment-view";
import { advanceLink, type Advance, type DocPayments } from "../accounting/pagos-proveedores/shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

/** Tarjeta «Pagos» de una SIPL o factura de gasto: pagado, saldo, pagos aplicados y anticipos del proveedor por aplicar. */
export function DocPaymentsCard({ docType, docId, data, canManage }: { docType: "sipl" | "gasto"; docId: string; data: DocPayments; canManage: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [applying, setApplying] = useState<Advance | null>(null);
  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    ({ table }) => { if (table === "supplier_payment_applications" || table === "supplier_payments") router.refresh(); },
    { onResync: () => router.refresh() },
  );
  const paidOff = data.balance <= 0;
  return (
    <section className="space-y-3 rounded-(--radius-card) border border-(--border-card) bg-white px-5 pb-5 pt-4 text-sm shadow-(--shadow-card)">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-(--ink)">{tr("Pagos")}</h2>
          <p className="mt-1 text-(--ink-muted)">
            {tr("Total")} <span className="font-medium tabular-nums text-(--ink)">{money(data.total, data.currency)}</span>
            {" · "}{tr("Pagado")} <span className="font-medium tabular-nums text-(--ink)">{money(data.paid, data.currency)}</span>
            {" · "}{tr("Saldo")} <span className={`font-semibold tabular-nums ${paidOff ? "text-ok" : "text-(--ink)"}`}>{money(data.balance, data.currency)}</span>
          </p>
        </div>
        {canManage && !paidOff && (
          <ButtonLink size="sm" href={`/erp/accounting/pagos-proveedores/nuevo?proveedor=${data.supplier_id}&doc=${docType}:${docId}`}>{tr("Registrar pago")}</ButtonLink>
        )}
      </div>
      {data.applications.length > 0 && (
        <ul className="divide-y divide-(--border-card) rounded-xl border border-(--border-card)">
          {data.applications.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <span><Link href={`/erp/accounting/pagos-proveedores/${a.payment_id}`} className="font-mono font-semibold hover:underline">{a.folio}</Link> · {fmtDate(a.applied_on)} · {a.with_payment ? tr("pago") : tr("anticipo aplicado")}{a.reference ? ` · ${a.reference}` : ""}</span>
              <span className="tabular-nums">{money(a.amount, data.currency)}</span>
            </li>
          ))}
        </ul>
      )}
      {!paidOff && data.advances.length > 0 && (
        <div className="space-y-1.5 rounded-xl bg-warning/10 p-3 text-xs">
          <p className="font-medium text-(--ink)">{tr("El proveedor tiene anticipos por aplicar")}</p>
          {data.advances.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-3">
              <span><Link href={`/erp/accounting/pagos-proveedores/${a.id}`} className="font-mono font-semibold hover:underline">{a.folio}</Link> · {fmtDate(a.paid_on)}{advanceLink(a) ? ` · ${advanceLink(a)}` : ""} · <span className="tabular-nums">{money(a.unapplied, data.currency)}</span></span>
              {canManage && <Button size="sm" variant="secondary" onClick={() => setApplying(a)}>{tr("Aplicar aquí")}</Button>}
            </div>
          ))}
        </div>
      )}
      {applying && (
        <ApplyDialog
          payment={{ supplier_id: data.supplier_id, currency_code: data.currency, folio: applying.folio }}
          unapplied={applying.unapplied}
          onlyDoc={{ doc_type: docType, id: docId }}
          pending={pending}
          onClose={() => setApplying(null)}
          onSave={(d, amt, on) => start(async () => {
            const r = await applyAdvance(applying.id, d.doc_type, d.id, amt, on);
            if (!r.ok) return void toast.error(r.error);
            toast.ok(tr("Anticipo aplicado"));
            setApplying(null);
            router.refresh();
          })}
        />
      )}
    </section>
  );
}
