"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  ButtonLink,
  DataTable,
  EmptyState,
  FilterSelect,
  PageHeader,
  PagerFooter,
  SearchInput,
  ViewTabs,
  cn,
  useListView,
  usePager,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { money } from "../../sales/shared";
import { fmtDate, supplierName, today, type BillRow } from "../shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type View = "todas" | "con_sipl" | "sin_sipl" | "canceladas";

/**
 * Facturas de fletes y gastos (Freight Bills de SPS) con el molde «Lista» (ADR-108): pestañas (ligadas a SIPL, sin
 * SIPL, canceladas), buscador, filtros de proveedor y moneda, 5 columnas (factura, proveedor con fechas, a qué se
 * liga, importe con su equivalente en pesos y avisos) y 50 por página con el total en pesos al pie. La página se
 * pone al día sola (LiveRefresh del canal de Compras).
 */
export function BillsView({ rows, canCreate }: { rows: BillRow[]; canCreate: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const [q, setQ] = useState("");
  const [supplier, setSupplier] = useState("");
  const [currency, setCurrency] = useState("");
  const t = today();

  const views: ListView<View, BillRow>[] = [
    { value: "todas", label: tr("Todas"), test: (r) => r.status !== "cancelada" },
    { value: "con_sipl", label: tr("Ligadas a SIPL"), test: (r) => r.status !== "cancelada" && !!r.sipl_id },
    { value: "sin_sipl", label: tr("Sin SIPL"), test: (r) => r.status !== "cancelada" && !r.sipl_id },
    { value: "canceladas", label: tr("Canceladas"), test: (r) => r.status === "cancelada" },
  ];
  const { view, setView, counts, inView } = useListView(views, "todas", rows);

  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (supplier && supplierName(r.accounts) !== supplier) return false;
      if (currency && r.currency_code !== currency) return false;
      if (!s) return true;
      return [r.folio, r.invoice_number, supplierName(r.accounts), r.supplier_invoices?.folio, r.supplier_invoices?.container_number, supplierName(r.supplier_invoices?.accounts), r.sales_orders?.folio].some((v) => v?.toLowerCase().includes(s));
    });
  }, [rows, q, inView, supplier, currency]);
  const { top, shown, footer } = usePager(visible, `${q}|${supplier}|${currency}|${view}`);
  const totalMxn = visible.reduce((x, r) => x + Number(r.total) * Number(r.exchange_rate), 0);

  const facet = (get: (r: BillRow) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v && v !== "—") m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || supplier || currency);
  const clearAll = () => { setQ(""); setSupplier(""); setCurrency(""); };

  const columns: DataColumn<BillRow>[] = [
    {
      key: "factura",
      header: tr("Factura"),
      card: "title",
      className: "w-36",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.invoice_number || "—"}</span>
          <span className="block font-mono text-xs text-(--ink-muted) max-md:hidden">{r.folio}</span>
        </span>
      ),
    },
    {
      key: "proveedor",
      header: tr("Proveedor"),
      card: "sub",
      className: "min-w-52",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{supplierName(r.accounts)}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{[fmtDate(r.invoice_date), r.due_date ? tr("vence {date}", { date: fmtDate(r.due_date) }) : null].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    },
    {
      key: "liga",
      header: tr("Se carga a"),
      card: "meta",
      className: "min-w-44",
      cell: (r) =>
        r.sipl_id && r.supplier_invoices ? (
          <span className="block text-table">
            <Link href={`/erp/purchases/sipl/${r.sipl_id}`} className="font-mono text-xs hover:underline">{tr("SIPL {folio}", { folio: r.supplier_invoices.folio })}</Link>
            <span className="block text-xs text-(--ink-muted)">{[r.supplier_invoices.container_number, supplierName(r.supplier_invoices.accounts)].filter(Boolean).join(" · ")}</span>
          </span>
        ) : r.sales_order_id && r.sales_orders ? (
          <Link href={`/erp/sales/pedidos/${r.sales_order_id}`} className="font-mono text-xs hover:underline">{tr("Pedido {folio}", { folio: r.sales_orders.folio })}</Link>
        ) : (
          <span className="text-(--ink-muted) max-md:hidden">{tr("Gasto general")}</span>
        ),
    },
    {
      key: "importe",
      header: tr("Importe"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap",
      cell: (r) => (
        <span className="block">
          {money(r.total, r.currency_code)}
          {r.currency_code !== "MXN" && <span className="text-(--ink-muted)"> {r.currency_code}</span>}
          {r.currency_code !== "MXN" && <span className="block text-xs font-normal text-(--ink-muted) max-md:hidden">{money(Number(r.total) * Number(r.exchange_rate), "MXN")}</span>}
        </span>
      ),
    },
    {
      key: "avisos",
      header: tr("Avisos"),
      card: "status",
      cell: (r) =>
        r.status === "cancelada" ? (
          <Badge tone="danger">{tr("Cancelada")}</Badge>
        ) : r.hold_payment ? (
          <Badge tone="warning">{tr("Pago retenido")}</Badge>
        ) : r.due_date && r.due_date < t ? (
          <Badge tone="neutral">{tr("Venció {date}", { date: fmtDate(r.due_date) })}</Badge>
        ) : (
          <span className="text-(--ink-muted) max-md:hidden">—</span>
        ),
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Facturas de fletes")}
        count={counts[view]}
        lead={tr("Fletes, aduana, maniobras, seguros y demás gastos. Ligadas a una SIPL se reparten en el costo aterrizado de sus placas.")}
        actions={canCreate ? <ButtonLink href="/erp/purchases/gastos/nueva"><Icon name="plus" className="size-4" />{tr("Nueva factura")}</ButtonLink> : undefined}
      />
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de facturas")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Factura, proveedor, SIPL, contenedor o pedido…")} aria-label={tr("Buscar facturas")} />
          </div>
          <FilterSelect label={tr("Proveedor")} value={supplier} options={facet((r) => supplierName(r.accounts))} onChange={setSupplier} />
          <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency_code)} onChange={setCurrency} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/purchases/gastos/${r.id}`}
        rowClassName={(r) => cn(r.status === "cancelada" && "opacity-60")}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={tr("Ninguna factura coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay facturas de fletes.")} description={canCreate ? tr("Captúralas desde aquí o desde la SIPL del contenedor.") : undefined} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {visible.length > 0 && <span className="tabular-nums">{tr("Total en pesos")} <span className="font-medium text-(--ink)">{money(totalMxn, "MXN")}</span></span>}
          </PagerFooter>
        }
      />
    </div>
  );
}
