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
import { QUOTE_SELECT, QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, money, type QuoteRow } from "../shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { dateFormat } from "@/lib/i18n/format";

const shortDate = dateFormat({ day: "numeric", month: "short", timeZone: "America/Mexico_City" });
const fmt = (d: string) => shortDate.format(new Date(d.length === 10 ? `${d}T12:00:00` : d)).replace(".", "");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
/** Estados en que la cotización sigue viva para el cliente (su vencimiento importa). */
const LIVE = ["borrador", "por_aprobar", "aprobada", "enviada"];
type View = "todas" | "mias" | "por_aprobar" | "enviada" | "aceptada";

/**
 * Cotizaciones con el molde «Lista» (ADR-107): pestañas, buscador, filtros de vendedor y moneda, 5 columnas
 * (cotización, cliente con deal y vendedor, estado, vigencia y total) y 50 por página; tarjetas en celular.
 * Se crean desde el deal. Tiempo real fila por fila.
 */
export function QuotesView({ initialRows, people, userId, topic, params, loadError }: { initialRows: QuoteRow[]; people: Record<string, string>; userId: string; topic: string; params: { estado?: string; mias?: string }; loadError?: boolean }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_LABELS);
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [seller, setSeller] = useState("");
  const [currency, setCurrency] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const t = today();

  useRealtime<Record<string, unknown>>(
    [topic],
    async ({ record }) => {
      if (!record?.id) return;
      const { data } = await realtimeClient().from("quotes").select(QUOTE_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return void setRows((l) => l.filter((r) => r.id !== record.id));
      const row = data as unknown as QuoteRow;
      setRows((list) => {
        const i = list.findIndex((r) => r.id === row.id);
        if (i < 0) return [row, ...list];
        const next = [...list];
        next[i] = row;
        return next;
      });
      setFlash(row.id);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("quotes").select(QUOTE_SELECT).order("updated_at", { ascending: false }).limit(2000);
        if (data) setRows(data as unknown as QuoteRow[]);
      },
    },
  );

  const views: ListView<View, QuoteRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "mias", label: tr("Mías"), params: { mias: "1" }, test: (r) => r.owner_id === userId || r.secondary_owner_id === userId },
    { value: "por_aprobar", label: tr("Descuento por aprobar"), params: { estado: "por_aprobar" }, test: (r) => r.status === "por_aprobar" },
    { value: "enviada", label: tr("Enviadas"), params: { estado: "enviada" }, test: (r) => r.status === "enviada" },
    { value: "aceptada", label: tr("Aceptadas"), params: { estado: "aceptada" }, test: (r) => r.status === "aceptada" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const sellerName = (id: string | null) => (!id ? null : id === userId ? tr("Tú") : (people[id] ?? null));
  const customer = (r: QuoteRow) => r.accounts?.trade_name || r.accounts?.legal_name || "—";

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (seller && sellerName(r.owner_id) !== seller) return false;
      if (currency && r.currency_code !== currency) return false;
      return !q || [r.folio, r.accounts?.legal_name, r.accounts?.trade_name, r.deals?.name, r.deals?.code, r.project_name, r.customer_po].some((v) => v?.toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sellerName depende de people y userId, que no cambian
  }, [rows, query, inView, seller, currency]);
  const { top, shown, footer } = usePager(visible, `${query}|${seller}|${currency}|${view}`);

  const facet = (get: (r: QuoteRow) => string | null): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(query.trim() || seller || currency);
  const clearAll = () => { setQuery(""); setSeller(""); setCurrency(""); };

  const validity = (r: QuoteRow) => {
    if (!r.expiry_date) return null;
    if (!LIVE.includes(r.status)) return <span className="text-(--ink-muted)">{tr("Vigencia {date}", { date: fmt(r.expiry_date) })}</span>;
    if (r.expiry_date < t) return <Badge tone="warning">{tr("Venció {date}", { date: fmt(r.expiry_date) })}</Badge>;
    return <span>{tr("Vence {date}", { date: fmt(r.expiry_date) })}</span>;
  };

  const columns: DataColumn<QuoteRow>[] = [
    { key: "folio", header: tr("Cotización"), card: "title", className: "w-32", cell: (r) => <span className="font-mono text-xs font-semibold text-(--ink)">{r.folio}</span> },
    {
      key: "cliente",
      header: tr("Cliente"),
      card: "sub",
      className: "min-w-56",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{customer(r)}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{[r.deals?.name ?? r.project_name, sellerName(r.owner_id), fmt(r.updated_at)].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    },
    { key: "estado", header: tr("Estado"), card: "status", cell: (r) => <Badge tone={QUOTE_STATUS_TONE[r.status]}>{tl(QUOTE_STATUS_LABEL[r.status])}</Badge> },
    { key: "vigencia", header: tr("Vigencia"), card: "meta", className: "whitespace-nowrap text-table", cell: (r) => validity(r) ?? <span className="text-(--ink-muted) max-md:hidden">—</span> },
    {
      key: "total",
      header: tr("Total"),
      align: "right",
      card: "amount",
      cell: (r) => (
        <span className="whitespace-nowrap">
          {money(r.total, r.currency_code)}
          {r.currency_code !== "MXN" && <span className="text-(--ink-muted)"> {r.currency_code}</span>}
        </span>
      ),
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader title={tr("Cotizaciones")} count={counts[view]} lead={tr("Se crean desde el deal del CRM; aquí están todas las que puedes ver.")} />
      {loadError && <EmptyState compact title={tr("No se pudieron cargar las cotizaciones.")} />}
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de cotizaciones")} />
      {rows.length > 0 && (
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-80">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Folio, cliente, deal u OC…")} aria-label={tr("Buscar cotizaciones")} />
        </div>
        <FilterSelect label={tr("Vendedor")} value={seller} options={facet((r) => sellerName(r.owner_id))} onChange={setSeller} />
        <FilterSelect label={tr("Moneda")} value={currency} options={facet((r) => r.currency_code)} onChange={setCurrency} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/sales/cotizaciones/${r.id}`}
        rowClassName={(r) => cn(flash === r.id && "maya-row-flash", ["cancelada", "reemplazada", "rechazada"].includes(r.status) && "opacity-60")}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={tr("Ninguna cotización coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay cotizaciones.")} description={tr("Se crean desde el deal del CRM.")} />
          )
        }
        footer={<PagerFooter {...footer} />}
      />
    </div>
  );
}
