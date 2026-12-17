"use client";

import { useMemo, useState } from "react";
import {
  Badge,
  Button,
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
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { money } from "../../sales/shared";
import { SIPL_SELECT, SIPL_STATUS_LABEL, SIPL_STATUS_TONE, TRANSIT_LABEL, fmtDate, supplierName, today, type DocsSummary, type PurchaseCosts, type PurchaseTotals, type SiplRow } from "../shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type View = "todas" | "transito" | "recibidas";

/**
 * Facturas y packing lists (SIPL) con el molde «Lista» (ADR-108): pestañas, buscador, filtros de proveedor, viaje
 * y documentos pendientes, 5–6 columnas (SIPL con OC, proveedor con factura, contenedor con ETA, documentos, importe
 * si se ven costos y estado con el viaje) y 50 por página. Almacén recibe desde aquí. Tiempo real fila por fila.
 */
export function SiplListView({ initialRows, params, showCosts, initialTotals, initialDocs, loadError }: {
  initialRows: SiplRow[]; params: { estado?: string }; showCosts: boolean; initialTotals: Record<string, number>; initialDocs: Record<string, DocsSummary>; loadError?: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [totals, setTotals] = useState(initialTotals);
  const [q, setQ] = useState("");
  const [supplier, setSupplier] = useState("");
  const [trip, setTrip] = useState("");
  const [missing, setMissing] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [docs, setDocs] = useState(initialDocs);
  const refreshDocs = async (ids: string[]) => {
    const { data } = await realtimeClient().rpc("erp_sipl_docs_summary", { p_ids: ids });
    if (data) setDocs((d) => ({ ...d, ...Object.fromEntries((data as DocsSummary[]).map((x) => [x.sipl_id, x])) }));
  };

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      // Un documento subido, leído o quitado cambia el conteo de esa SIPL (solo esa fila).
      if (table === "sipl_documents" && typeof record?.sipl_id === "string") {
        await refreshDocs([record.sipl_id]);
        return setFlash(new Set([record.sipl_id as string]));
      }
      if (table !== "supplier_invoices" || !record?.id) return;
      void refreshDocs([record.id as string]);
      const { data } = await realtimeClient().from("supplier_invoices").select(SIPL_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as SiplRow;
      if (showCosts) {
        const { data: c } = await realtimeClient().rpc("erp_purchase_costs", { p_po: row.po_id });
        const total = (c as PurchaseCosts | null)?.sipls?.[row.id]?.total;
        if (total !== undefined) setTotals((t) => ({ ...t, [row.id]: Number(total) }));
      }
      setRows((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
      setFlash(new Set([row.id]));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("supplier_invoices").select(SIPL_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) {
          setRows(data as unknown as SiplRow[]);
          const ids = (data as { id: string }[]).map((r) => r.id);
          if (ids.length) await refreshDocs(ids);
        }
        if (showCosts) {
          const { data: t } = await realtimeClient().rpc("erp_purchase_totals");
          if (t) setTotals((t as PurchaseTotals).sipl);
        }
      },
    },
  );

  const views: ListView<View, SiplRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "transito", label: tr("Sin recibir"), params: { estado: "transito" }, test: (r) => r.status === "capturada" },
    { value: "recibidas", label: tr("Recibidas"), params: { estado: "recibidas" }, test: (r) => r.status === "recibida" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const tripText = (r: SiplRow) => (r.status === "capturada" ? tl(TRANSIT_LABEL[r.transit_status]) : null);
  const lacksDocs = (r: SiplRow) => r.status === "capturada" && (docs[r.id]?.missing_before ?? 0) > 0;
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (supplier && supplierName(r.accounts) !== supplier) return false;
      if (trip && tripText(r) !== trip) return false;
      if (missing && !lacksDocs(r)) return false;
      if (!t) return true;
      return [r.folio, r.purchase_orders?.folio, r.invoice_number, r.container_number, r.purchase_orders?.supplier_so, r.accounts?.legal_name, r.accounts?.trade_name, r.freight_forwarder].some((v) => v?.toLowerCase().includes(t));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tripText y lacksDocs dependen de docs y del idioma
  }, [rows, q, inView, supplier, trip, missing, docs]);
  const { top, shown, footer } = usePager(visible, `${q}|${supplier}|${trip}|${missing}|${view}`);

  const facet = (get: (r: SiplRow) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v && v !== "—") m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const missingOptions: FacetOption[] = [{ value: "si", label: tr("Faltan antes de llegar"), count: rows.filter((r) => inView(r) && lacksDocs(r)).length }];
  const anyFilter = !!(q.trim() || supplier || trip || missing);
  const clearAll = () => { setQ(""); setSupplier(""); setTrip(""); setMissing(""); };

  const columns: DataColumn<SiplRow>[] = [
    {
      key: "sipl",
      header: tr("SIPL"),
      card: "title",
      className: "w-32",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>
          {r.purchase_orders?.folio && <span className="block text-xs text-(--ink-muted) max-md:hidden">{tr("OC {folio}", { folio: r.purchase_orders.folio })}</span>}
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
          <span className="block truncate text-xs text-(--ink-muted)">{[r.invoice_number ? tr("Factura {n}", { n: r.invoice_number }) : null, r.invoice_date ? fmtDate(r.invoice_date) : null].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    },
    {
      key: "contenedor",
      header: tr("Contenedor"),
      card: "meta",
      className: "min-w-40",
      cell: (r) => (
        <span className="block text-table">
          {r.container_number ?? <span className="text-(--ink-muted)">{tr("Sin contenedor")}</span>}
          <span className="block text-xs text-(--ink-muted)">
            {[r.status === "recibida" && r.received_on ? tr("recibida {date}", { date: fmtDate(r.received_on) }) : r.eta ? tr("llega {date}", { date: fmtDate(r.eta) }) : null, r.freight_forwarder].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    { key: "docs", header: tr("Documentos"), card: "meta", className: "whitespace-nowrap", cell: (r) => <DocsChip s={docs[r.id]} row={r} /> },
    ...(showCosts
      ? [{ key: "importe", header: tr("Importe"), align: "right" as const, card: "amount" as const, className: "whitespace-nowrap", cell: (r: SiplRow) => (totals[r.id] !== undefined ? <>{money(totals[r.id], r.currency_code)}{r.currency_code !== "MXN" && <span className="text-(--ink-muted)"> {r.currency_code}</span>}</> : <span className="text-(--ink-muted)">—</span>) }]
      : []),
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) => (r.status === "capturada" ? <Badge tone="info">{tripText(r)}</Badge> : <Badge tone={SIPL_STATUS_TONE[r.status]}>{tl(SIPL_STATUS_LABEL[r.status])}</Badge>),
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader title={tr("Facturas y packing lists")} count={counts[view]} lead={tr("La factura del proveedor con su packing list. Se crean desde la orden de compra; Almacén recibe desde aquí.")} />
      {loadError && <EmptyState compact title={tr("No se pudieron cargar las SIPL.")} />}
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de facturas y packing lists")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("SIPL, OC, factura, contenedor o proveedor…")} aria-label={tr("Buscar SIPL")} />
          </div>
          <FilterSelect label={tr("Proveedor")} value={supplier} options={facet((r) => supplierName(r.accounts))} onChange={setSupplier} />
          <FilterSelect label={tr("Viaje")} value={trip} options={facet(tripText)} onChange={setTrip} />
          <FilterSelect label={tr("Documentos")} value={missing} options={missingOptions} onChange={setMissing} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/purchases/sipl/${r.id}`}
        rowClassName={(r) => cn(flash.has(r.id) && "maya-row-flash", r.status === "cancelada" && "opacity-60")}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={tr("Ninguna SIPL coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay SIPL.")} description={tr("Se crean desde la orden de compra.")} />
          )
        }
        footer={<PagerFooter {...footer} />}
      />
    </div>
  );
}

/** «4 de 6» documentos obligatorios. Ámbar: faltan de los de antes de llegar y llega en 7 días o menos. */
function DocsChip({ s, row }: { s: DocsSummary | undefined; row: SiplRow }) {
  const tr = useTr(ERP_PURCHASES);
  if (!s) return null;
  const review = s.to_review > 0 ? <Badge tone="info" className="ml-1">{tr("{n} por revisar", { n: s.to_review })}</Badge> : null;
  if (!s.required_total) return s.files ? <><span className="text-xs text-(--ink-muted)">{s.files === 1 ? tr("1 archivo") : tr("{n} archivos", { n: s.files })}</span>{review}</> : null;
  const days = row.eta ? Math.round((new Date(`${row.eta}T12:00:00`).getTime() - new Date(`${today()}T12:00:00`).getTime()) / 86_400_000) : null;
  const tone = s.required_done === s.required_total ? "ok" : row.status === "capturada" && s.missing_before > 0 && days !== null && days <= 7 ? "warning" : "neutral";
  return <><Badge tone={tone}>{tr("{a} de {b}", { a: s.required_done, b: s.required_total })}</Badge>{review}</>;
}
