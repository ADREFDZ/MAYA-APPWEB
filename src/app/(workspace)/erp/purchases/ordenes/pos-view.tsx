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
  viewFromParams,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../../sales/shared";
import { PO_SELECT, PO_STATUS_LABEL, PO_STATUS_TONE, TRANSIT_LABEL, ageDays, fmtDate, supplierName, type PoRow, type PurchaseCosts, type PurchaseTotals } from "../shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

const OPEN = new Set(["emitida", "parcial"]);
type View = "todas" | "abiertas" | "borrador" | "por_autorizar" | "por_cerrar" | "cerradas";

/**
 * Órdenes de compra con el molde «Lista» (ADR-108): pestañas, buscador (OC, proveedor, SO del proveedor, SIPL o
 * contenedor), filtros de proveedor y destino, 5 columnas (OC con fecha y antigüedad, proveedor con SO y condiciones,
 * embarques, total si se ven costos y estado) y 50 por página. Tiempo real fila por fila.
 */
export function PosView({ initialRows, params, showCosts, initialTotals, canCreate, loadError }: { initialRows: PoRow[]; params: { estado?: string }; showCosts: boolean; initialTotals: Record<string, number>; canCreate: boolean; loadError?: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [totals, setTotals] = useState(initialTotals);
  const [q, setQ] = useState("");
  const [supplier, setSupplier] = useState("");
  const [dest, setDest] = useState("");
  const [flash, setFlash] = useState<string | null>(null);

  // Tiempo real fila por fila: la OC que cambió (o la de la SIPL que cambió).
  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (!record?.id || (table !== "purchase_orders" && table !== "supplier_invoices")) return;
      const poId = (table === "purchase_orders" ? record.id : record.po_id) as string;
      const { data } = await realtimeClient().from("purchase_orders").select(PO_SELECT).eq("id", poId).maybeSingle();
      if (!data) return;
      const row = data as unknown as PoRow;
      if (showCosts) {
        // Los importes no viajan en el tiempo real: se piden aparte, solo si la persona puede verlos.
        const { data: c } = await realtimeClient().rpc("erp_purchase_costs", { p_po: poId });
        const total = (c as PurchaseCosts | null)?.po?.total;
        if (total !== undefined) setTotals((t) => ({ ...t, [poId]: Number(total) }));
      }
      setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
      setFlash(row.id);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("purchase_orders").select(PO_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as PoRow[]);
        if (showCosts) {
          const { data: t } = await realtimeClient().rpc("erp_purchase_totals");
          if (t) setTotals((t as PurchaseTotals).po);
        }
      },
    },
  );

  const views: ListView<View, PoRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "abiertas", label: tr("Abiertas"), params: { estado: "abiertas" }, test: (r) => OPEN.has(r.status) },
    { value: "borrador", label: tr("En borrador"), params: { estado: "borrador" }, test: (r) => r.status === "borrador" },
    { value: "por_autorizar", label: tr("Por autorizar"), params: { estado: "por_autorizar" }, test: (r) => r.status === "por_autorizar" },
    { value: "por_cerrar", label: tr("Por cerrar"), params: { estado: "por_cerrar" }, test: (r) => r.status === "recibida" },
    { value: "cerradas", label: tr("Cerradas"), params: { estado: "cerradas" }, test: (r) => r.status === "cerrada" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (supplier && supplierName(r.accounts) !== supplier) return false;
      if (dest && (r.ship_to?.code ?? "") !== dest) return false;
      if (!t) return true;
      return [r.folio, r.supplier_so, r.accounts?.legal_name, r.accounts?.trade_name, ...r.supplier_invoices.flatMap((s) => [s.folio, s.container_number])].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, inView, supplier, dest]);
  const { top, shown, footer } = usePager(visible, `${q}|${supplier}|${dest}|${view}`);

  const facet = (get: (r: PoRow) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v && v !== "—") m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || supplier || dest);
  const clearAll = () => { setQ(""); setSupplier(""); setDest(""); };

  const columns: DataColumn<PoRow>[] = [
    {
      key: "oc",
      header: tr("OC"),
      card: "title",
      className: "w-36",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden">
            {fmtDate(r.issued_at ?? r.created_at)}
            {OPEN.has(r.status) && ` · ${tr("{n} d", { n: ageDays(r.issued_at ?? r.created_at) })}`}
          </span>
        </span>
      ),
    },
    {
      key: "proveedor",
      header: tr("Proveedor"),
      card: "sub",
      className: "min-w-56",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{supplierName(r.accounts)}</span>
          <span className="block truncate text-xs text-(--ink-muted)">
            {[r.supplier_so ? tr("SO {so}", { so: r.supplier_so }) : null, r.payment_terms_text, r.requested_ship_date ? tr("embarque {date}", { date: fmtDate(r.requested_ship_date) }) : null, r.ship_to?.code].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    {
      key: "embarques",
      header: tr("Embarques"),
      card: "meta",
      className: "min-w-40",
      cell: (r) => {
        const sipls = r.supplier_invoices.filter((s) => s.status !== "cancelada");
        if (!sipls.length) return <span className="text-(--ink-muted) max-md:hidden">—</span>;
        return (
          <span className="block text-table">
            {sipls.slice(0, 2).map((s) => (
              <span key={s.id} className="block whitespace-nowrap">
                <Link href={`/erp/purchases/sipl/${s.id}`} className="font-mono text-xs hover:underline">{s.folio}</Link>
                <span className="text-xs text-(--ink-muted)"> · {s.status === "capturada" ? tl(TRANSIT_LABEL[s.transit_status]) : tr("Recibida")}</span>
              </span>
            ))}
            {sipls.length > 2 && <span className="block text-xs text-(--ink-muted)">{tr("y {n} más", { n: sipls.length - 2 })}</span>}
          </span>
        );
      },
    },
    ...(showCosts
      ? [{ key: "total", header: tr("Total"), align: "right" as const, card: "amount" as const, className: "whitespace-nowrap", cell: (r: PoRow) => (totals[r.id] !== undefined ? <>{money(totals[r.id], r.currency_code)}</> : <span className="text-(--ink-muted)">—</span>) }]
      : []),
    { key: "estado", header: tr("Estado"), card: "status", cell: (r) => <Badge tone={PO_STATUS_TONE[r.status]}>{tl(PO_STATUS_LABEL[r.status])}</Badge> },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Órdenes de compra")}
        count={counts[view]}
        lead={tr("Compras las arma y las emite; cuando llega la factura del proveedor se le captura su SIPL.")}
        actions={canCreate ? <ButtonLink href="/erp/purchases/ordenes/nueva"><Icon name="plus" className="size-4" />{tr("Nueva orden de compra")}</ButtonLink> : undefined}
      />
      {loadError && <EmptyState compact title={tr("No se pudieron cargar las órdenes de compra")} />}
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de órdenes de compra")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("OC, proveedor, SIPL o contenedor…")} aria-label={tr("Buscar órdenes de compra")} />
          </div>
          <FilterSelect label={tr("Proveedor")} value={supplier} options={facet((r) => supplierName(r.accounts))} onChange={setSupplier} />
          <FilterSelect label={tr("Destino")} value={dest} options={facet((r) => r.ship_to?.code)} onChange={setDest} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/purchases/ordenes/${r.id}`}
        rowClassName={(r) => cn(flash === r.id && "maya-row-flash", r.status === "cancelada" && "opacity-60")}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={tr("Ninguna OC coincide con la búsqueda")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay órdenes de compra")} description={canCreate ? tr("Arma la primera con «Nueva orden de compra» o desde Requisiciones.") : undefined} />
          )
        }
        footer={<PagerFooter {...footer} />}
      />
    </div>
  );
}
