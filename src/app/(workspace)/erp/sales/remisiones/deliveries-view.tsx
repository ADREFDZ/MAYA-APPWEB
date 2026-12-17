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
import { money } from "../shared";
import { DELIVERY_SELECT, DELIVERY_STATUS_LABEL, DELIVERY_STATUS_TONE, type DeliveryRow } from "../deliveries-shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";

const shortDate = dateFormat({ day: "numeric", month: "short", timeZone: "America/Mexico_City" });
const fmt = (d: string) => shortDate.format(new Date(d.length === 10 ? `${d}T12:00:00` : d)).replace(".", "");
const TYPE: Record<DeliveryRow["fulfillment_type"], string> = { entrega: "Entrega", recoge: "Recoge", dropship: "Dropship" };
type View = "todas" | "por_surtir" | "surtida" | "entregada";

/**
 * Remisiones (hojas de surtido) con el molde «Lista» (ADR-107): pestañas por estado, buscador, filtros de tipo y
 * ubicación, 5 columnas (hoja, cliente con pedido y obra, fechas, saldo del pedido y estado) y 50 por página;
 * tarjetas en celular. Almacén trabaja desde aquí. Tiempo real fila por fila.
 */
export function DeliveriesView({ initialRows, people, params, topic, loadError }: { initialRows: DeliveryRow[]; people: Record<string, string>; params: { estado?: string }; topic: string; loadError?: boolean }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [place, setPlace] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());

  // Tiempo real fila por fila: la hoja que cambió (o las del pedido que cambió, para vendedores).
  useRealtime<Record<string, unknown>>(
    [topic],
    async ({ record }) => {
      if (!record?.id) return;
      const isDelivery = typeof record.folio === "string" && String(record.folio).startsWith("SAL");
      const query = realtimeClient().from("sales_deliveries").select(DELIVERY_SELECT);
      const { data } = isDelivery ? await query.eq("id", record.id as string) : await query.eq("order_id", record.id as string);
      if (!data?.length) return;
      const fresh = data as unknown as DeliveryRow[];
      setRows((list) => {
        const next = [...list];
        for (const row of fresh) {
          const i = next.findIndex((r) => r.id === row.id);
          if (i < 0) next.unshift(row);
          else next[i] = row;
        }
        return next;
      });
      setFlash(new Set(fresh.map((r) => r.id)));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("sales_deliveries").select(DELIVERY_SELECT).order("created_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as DeliveryRow[]);
      },
    },
  );

  const views: ListView<View, DeliveryRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "por_surtir", label: tr("Por surtir"), params: { estado: "por_surtir" }, test: (r) => r.status === "por_surtir" },
    { value: "surtida", label: tr("Listas para salir"), params: { estado: "surtida" }, test: (r) => r.status === "surtida" },
    { value: "entregada", label: tr("Entregadas"), params: { estado: "entregada" }, test: (r) => r.status === "entregada" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const typeText = (r: DeliveryRow) => tl(TYPE[r.fulfillment_type]) ?? TYPE[r.fulfillment_type];
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (type && typeText(r) !== type) return false;
      if (place && (r.warehouses?.code ?? "") !== place) return false;
      if (!t) return true;
      const o = r.sales_orders;
      return [r.folio, o?.folio, o?.project_name, o?.customer_po, o?.accounts?.legal_name, o?.accounts?.trade_name, r.received_by_name].some((v) => v?.toLowerCase().includes(t));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- typeText solo traduce
  }, [rows, q, inView, type, place]);
  const { top, shown, footer } = usePager(visible, `${q}|${type}|${place}|${view}`);

  const facet = (get: (r: DeliveryRow) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || type || place);
  const clearAll = () => { setQ(""); setType(""); setPlace(""); };

  const columns: DataColumn<DeliveryRow>[] = [
    {
      key: "hoja",
      header: tr("Hoja"),
      card: "title",
      className: "w-36",
      cell: (r) => (
        <span className="block">
          <span className="block font-mono text-xs font-semibold text-(--ink)">{r.folio}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden">{[typeText(r), r.warehouses?.code].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    },
    {
      key: "cliente",
      header: tr("Cliente"),
      card: "sub",
      className: "min-w-56",
      cell: (r) => {
        const o = r.sales_orders;
        return (
          <span className="block min-w-0">
            <span className="block truncate font-medium">{o?.accounts ? o.accounts.trade_name || o.accounts.legal_name : "—"}</span>
            <span className="block truncate text-xs text-(--ink-muted)">
              {[o ? tr("Pedido {folio}", { folio: o.folio }) : null, o?.project_name, o?.customer_po ? tr("OC {po}", { po: o.customer_po }) : null, o ? people[o.owner_id] : null].filter(Boolean).join(" · ")}
            </span>
          </span>
        );
      },
    },
    {
      key: "fechas",
      header: tr("Fechas"),
      card: "meta",
      className: "whitespace-nowrap",
      cell: (r) => (
        <span className="block text-table">
          {r.delivered_on ? tr("Salió {date}", { date: fmt(r.delivered_on) }) : r.requested_date ? tr("Para el {date}", { date: fmt(r.requested_date) }) : tr("Pedida {date}", { date: fmt(r.created_at) })}
          <span className="block text-xs text-(--ink-muted) max-md:hidden">{tr("Pedida {date}", { date: fmt(r.created_at) })}</span>
        </span>
      ),
    },
    {
      key: "saldo",
      header: tr("Saldo del pedido"),
      align: "right",
      card: "amount",
      cell: (r) => {
        const o = r.sales_orders;
        if (!o) return <span className="text-(--ink-muted)">—</span>;
        const bal = Number(o.total) - Number(o.paid_total);
        return (
          <span className="block whitespace-nowrap">
            <span className={bal > 0.004 ? "" : "font-normal text-(--ink-muted)"}>{money(bal, o.currency_code)}</span>
            {r.authorized_at && <span className="block text-xs font-normal text-(--ink-muted)">{tr("Salida autorizada")}</span>}
          </span>
        );
      },
    },
    { key: "estado", header: tr("Estado"), card: "status", cell: (r) => <Badge tone={DELIVERY_STATUS_TONE[r.status]}>{tl(DELIVERY_STATUS_LABEL[r.status])}</Badge> },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader title={tr("Remisiones")} count={counts[view]} lead={tr("Hojas de surtido y remisiones: Almacén surte y entrega desde aquí. Se piden desde el pedido.")} />
      {loadError && <EmptyState compact title={tr("No se pudieron cargar las remisiones.")} />}
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de remisiones")} />
      {rows.length > 0 && (
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-80">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Folio, pedido, cliente, obra u OC…")} aria-label={tr("Buscar remisiones")} />
        </div>
        <FilterSelect label={tr("Tipo")} value={type} options={facet(typeText)} onChange={setType} />
        <FilterSelect label={tr("Ubicación")} value={place} options={facet((r) => r.warehouses?.code)} onChange={setPlace} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/sales/remisiones/${r.id}`}
        rowClassName={(r) => cn(flash.has(r.id) && "maya-row-flash", r.status === "cancelada" && "opacity-60")}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={tr("Ninguna hoja coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay hojas de surtido.")} description={tr("Se piden desde el pedido.")} />
          )
        }
        footer={<PagerFooter {...footer} />}
      />
    </div>
  );
}
