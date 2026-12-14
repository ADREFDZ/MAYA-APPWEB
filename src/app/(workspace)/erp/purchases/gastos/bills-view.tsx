"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useMemo, useState } from "react";
import { Badge, EmptyRow, SearchInput, SegmentedControl, Table, TD, TH, THead, TR } from "@/components/ui";
import { money } from "../../sales/shared";
import { fmtDate, supplierName, type BillRow } from "../shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Filter = "todas" | "con_sipl" | "sin_sipl" | "canceladas";
const PAGE = 50;

/** Lista «Freight Bills» de SPS, con sus mismas columnas. */
export function BillsView({ rows }: { rows: BillRow[] }) {
  const tr = useTr(ERP_PURCHASES);
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("todas");
  const [page, setPage] = useState(0);
  const q = useDeferredValue(query.trim().toLowerCase());

  const visible = useMemo(
    () =>
      rows.filter((r) => {
        if (filter === "canceladas" ? r.status !== "cancelada" : r.status === "cancelada") return false;
        if (filter === "con_sipl" && !r.sipl_id) return false;
        if (filter === "sin_sipl" && r.sipl_id) return false;
        if (!q) return true;
        return [r.folio, r.invoice_number, supplierName(r.accounts), r.supplier_invoices?.folio, r.supplier_invoices?.container_number, supplierName(r.supplier_invoices?.accounts), r.sales_orders?.folio]
          .some((v) => v?.toLowerCase().includes(q));
      }),
    [rows, filter, q],
  );
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const list = visible.slice(current * PAGE, current * PAGE + PAGE);
  const totalHc = visible.reduce((t, r) => t + Number(r.total) * Number(r.exchange_rate), 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchInput value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} placeholder={tr("Factura, proveedor, SIPL, contenedor o pedido…")} aria-label={tr("Buscar facturas")} className="max-w-md" />
        <SegmentedControl
          label={tr("Filtro")}
          size="sm"
          value={filter}
          onChange={(v) => { setFilter(v); setPage(0); }}
          options={[
            { value: "todas", label: "Todas" },
            { value: "con_sipl", label: "Ligadas a SIPL" },
            { value: "sin_sipl", label: "Sin SIPL" },
            { value: "canceladas", label: "Canceladas" },
          ]}
        />
      </div>
      <p className="text-sm text-(--ink)">
        <span className="font-medium">{tr("Facturas:")}</span>{" "}
        <span className="tabular-nums text-(--ink-muted)">{visible.length ? `${current * PAGE + 1} – ${Math.min((current + 1) * PAGE, visible.length)} (${visible.length})` : "0"}</span>
      </p>
      <Table>
        <THead>
          <tr>
            <TH>{tr("Factura")}</TH><TH>{tr("Transacción")}</TH><TH>{tr("Fecha")}</TH><TH>{tr("Vence")}</TH><TH>{tr("Proveedor")}</TH>
            <TH className="text-right">{tr("Importe MXN")}</TH><TH className="text-right">{tr("Importe")}</TH>
            <TH>{tr("Proveedor de la SIPL")}</TH><TH>{tr("SIPL")}</TH><TH>{tr("Fecha SIPL")}</TH><TH>{tr("Embarque")}</TH><TH>{tr("Contenedor")}</TH><TH>{tr("Pedido")}</TH>
          </tr>
        </THead>
        <tbody>
          {list.map((r) => (
            <TR key={r.id} className="cursor-pointer" onClick={() => router.push(`/erp/purchases/gastos/${r.id}`)}>
              <TD className="font-mono text-xs">
                <Link href={`/erp/purchases/gastos/${r.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{r.invoice_number || "—"}</Link>
                {r.status === "cancelada" && <Badge tone="danger" className="ml-1.5">{tr("Cancelada")}</Badge>}
                {r.hold_payment && <Badge tone="warning" className="ml-1.5">{tr("Pago retenido")}</Badge>}
              </TD>
              <TD className="font-mono text-xs text-(--ink-muted)">{r.folio}</TD>
              <TD className="text-sm">{fmtDate(r.invoice_date)}</TD>
              <TD className="text-sm">{fmtDate(r.due_date)}</TD>
              <TD className="text-sm font-medium">{supplierName(r.accounts)}</TD>
              <TD className="whitespace-nowrap text-right tabular-nums">{money(Number(r.total) * Number(r.exchange_rate), "MXN")}</TD>
              <TD className="whitespace-nowrap text-right tabular-nums">{money(r.total, r.currency_code)}</TD>
              <TD className="text-sm">{r.supplier_invoices ? supplierName(r.supplier_invoices.accounts) : ""}</TD>
              <TD className="font-mono text-xs">{r.sipl_id && r.supplier_invoices ? <Link href={`/erp/purchases/sipl/${r.sipl_id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{r.supplier_invoices.folio}</Link> : ""}</TD>
              <TD className="text-sm">{r.supplier_invoices?.invoice_date ? fmtDate(r.supplier_invoices.invoice_date) : ""}</TD>
              <TD className="text-sm">{r.supplier_invoices?.bl_date ? fmtDate(r.supplier_invoices.bl_date) : ""}</TD>
              <TD className="font-mono text-xs">{r.supplier_invoices?.container_number ?? ""}</TD>
              <TD className="font-mono text-xs">{r.sales_order_id && r.sales_orders ? <Link href={`/erp/sales/pedidos/${r.sales_order_id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{r.sales_orders.folio}</Link> : ""}</TD>
            </TR>
          ))}
          {!list.length && <EmptyRow colSpan={13}>{rows.length ? "Ninguna factura coincide." : tr("Aún no hay facturas de fletes. Captúralas desde aquí o desde la SIPL del contenedor.")}</EmptyRow>}
        </tbody>
      </Table>
      {visible.length > 0 && <p className="text-right text-sm text-(--ink-muted)">{tr("Total (MXN):")} <span className="font-semibold tabular-nums text-(--ink)">{money(totalHc, "MXN")}</span></p>}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm text-(--ink-muted)">
          <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="rounded-full px-3 py-1 hover:bg-(--surface-subtle) disabled:opacity-40">{tr("Anterior")}</button>
          Página {current + 1} de {pages}
          <button type="button" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className="rounded-full px-3 py-1 hover:bg-(--surface-subtle) disabled:opacity-40">{tr("Siguiente")}</button>
        </div>
      )}
    </div>
  );
}
