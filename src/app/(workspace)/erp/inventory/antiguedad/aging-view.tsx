"use client";

import { useMemo, useState } from "react";
import { Button, DataTable, EmptyState, FilterSelect, PageHeader, PagerFooter, SearchInput, SegmentBar, Select, StatFilter, usePager, type DataColumn, type FacetOption, type StatTone } from "@/components/ui";
import { PRODUCT_TYPE_LABEL, formatMoney, formatQty, type ProductType } from "@/lib/erp/inventory";
import { productImageUrl } from "@/lib/erp/product-image";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";

export type AgingUnit = { id: string; product_id: string; product_name: string; sku: string; unit_code: string; product_type: string; received_on: string | null; created_at: string; qty_on_hand: number; status: string; warehouse_code: string | null };
export type AgingProduct = { id: string; origin: string | null; image_path: string | null };

/** Rangos de días, como el reporte de SPS. */
const BUCKETS = [
  { key: "b0", label: "0–90 días", max: 90 },
  { key: "b1", label: "91–180", max: 180 },
  { key: "b2", label: "181–365", max: 365 },
  { key: "b3", label: "1–2 años", max: 730 },
  { key: "b4", label: "Más de 2 años", max: Infinity },
] as const;
type BucketKey = (typeof BUCKETS)[number]["key"];
/** Color por antigüedad: lo reciente en verde, lo viejo en amarillo (para la barra y las tarjetas). */
const BUCKET_TONE: Record<BucketKey, StatTone> = { b0: "ok", b1: "info", b2: "neutral", b3: "warning", b4: "warning" };
const DAY = 86_400_000;

type Row = { product_id: string; name: string; sku: string; unit: string; type: string; slabs: number; qty: number; value: number; currency: string | null; oldest: number; byBucket: Record<BucketKey, number>; avgDays: number };

/**
 * Antigüedad del inventario (Inventory Aging de SPS) con el molde «Lista» (ADR-110): los 5 rangos arriba también
 * filtran; buscador, filtros de tipo y origen y orden; una barra de colores por material con su antigüedad; 50 por
 * página. Abrir un material lleva a sus placas en Búsqueda de inventario.
 */
export function AgingView({ units, products, costs }: { units: AgingUnit[]; products: AgingProduct[]; costs: Record<string, { landed: number; currency: string }> | null }) {
  const tr = useTr(ERP_INVENTORY);
  const tl = useTrLoose(ERP_LABELS);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [origin, setOrigin] = useState("");
  const info = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const [bucket, setBucket] = useState<BucketKey | null>(null);
  const [sort, setSort] = useState<"oldest" | "qty" | "value" | "name">("oldest");
  const [today] = useState(() => Date.now());

  const { rows, totals } = useMemo(() => {
    const map = new Map<string, Row & { daySum: number }>();
    const totals = { qty: Object.fromEntries(BUCKETS.map((b) => [b.key, 0])) as Record<BucketKey, number>, value: 0, slabs: 0 };
    for (const u of units) {
      const since = new Date(u.received_on ? `${u.received_on}T12:00:00` : u.created_at).getTime();
      const days = Math.max(0, Math.floor((today - since) / DAY));
      const bucket = BUCKETS.find((b) => days <= b.max)!.key;
      const qty = Number(u.qty_on_hand);
      const c = costs?.[u.id];
      const r = map.get(u.product_id) ?? { product_id: u.product_id, name: u.product_name, sku: u.sku, unit: u.unit_code, type: u.product_type, slabs: 0, qty: 0, value: 0, currency: null, oldest: 0, avgDays: 0, daySum: 0, byBucket: Object.fromEntries(BUCKETS.map((b) => [b.key, 0])) as Record<BucketKey, number> };
      r.slabs += 1;
      r.qty += qty;
      r.byBucket[bucket] += qty;
      r.oldest = Math.max(r.oldest, days);
      r.daySum += days * qty;
      if (c) {
        r.value += c.landed * qty;
        r.currency = c.currency;
        totals.value += c.landed * qty;
      }
      totals.qty[bucket] += qty;
      totals.slabs += 1;
      map.set(u.product_id, r);
    }
    const rows = [...map.values()].map((r) => ({ ...r, avgDays: r.qty ? Math.round(r.daySum / r.qty) : 0 }));
    return { rows, totals };
  }, [units, costs, today]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => (!bucket || r.byBucket[bucket] > 0) && (!type || r.type === type) && (!origin || info.get(r.product_id)?.origin === origin) && (!q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q)))
      .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name, "es") : sort === "qty" ? b.qty - a.qty : sort === "value" ? b.value - a.value : b.avgDays - a.avgDays));
  }, [rows, query, sort, bucket, type, origin, info]);
  const { top, shown, footer } = usePager(visible, `${query}|${sort}|${bucket}|${type}|${origin}`);
  const totalQty = BUCKETS.reduce((a, b) => a + totals.qty[b.key], 0);
  const currency = rows.find((r) => r.currency)?.currency ?? "MXN";
  const facet = (get: (r: Row) => string | null | undefined, label: (v: string) => string = (v) => v): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) { const v = get(r); if (v) m.set(v, (m.get(v) ?? 0) + 1); }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: label(v), count: n }));
  };
  const anyFilter = !!(query.trim() || type || origin || bucket);
  const clearAll = () => { setQuery(""); setType(""); setOrigin(""); setBucket(null); };

  const columns: DataColumn<Row>[] = [
    {
      key: "material",
      header: tr("Material"),
      card: "title",
      className: "min-w-56",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-(--ink)">{r.name}</span>
          <span className="block truncate font-mono text-xs text-(--ink-muted)">{r.sku}</span>
        </span>
      ),
    },
    { key: "placas", header: tr("Placas"), align: "right", card: "meta", className: "w-20", cell: (r) => <span className="tabular-nums">{r.slabs}</span> },
    {
      key: "edad",
      header: tr("Antigüedad"),
      card: "sub",
      className: "w-56",
      cell: (r) => <SegmentBar className="w-48" label={tr("Antigüedad de {name}", { name: r.name })} segments={BUCKETS.map((b) => ({ value: r.byBucket[b.key], tone: BUCKET_TONE[b.key], label: `${tl(b.label)}: ${formatQty(r.byBucket[b.key], r.unit)}` }))} />,
    },
    { key: "total", header: tr("Total"), align: "right", card: "amount", className: "whitespace-nowrap", cell: (r) => formatQty(r.qty, r.unit) },
    {
      key: "dias",
      header: tr("Días promedio"),
      align: "right",
      card: "status",
      className: "whitespace-nowrap",
      cell: (r) => (
        <span className="block">
          <span className={r.avgDays > 365 ? "tabular-nums text-warning" : "tabular-nums"}>{tr("{n} días", { n: r.avgDays })}</span>
          {r.oldest > r.avgDays && <span className={r.oldest > 365 ? "block text-xs text-warning" : "block text-xs text-(--ink-muted)"}>{tr("la más antigua {n} días", { n: r.oldest })}</span>}
        </span>
      ),
    },
    ...(costs ? [{ key: "valor", header: tr("Costo aterrizado"), align: "right" as const, className: "whitespace-nowrap max-md:hidden", cell: (r: Row) => (r.currency ? formatMoney(r.value, r.currency) : <span className="text-(--ink-muted)">—</span>) }] : []),
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader title={tr("Antigüedad de inventario")} count={visible.length} lead={tr("Cuánto tiempo lleva cada material en bodega, desde que se recibió. Toca un rango para ver solo esos materiales.")} />
      {/* Los rangos también filtran: tocar «1–2 años» deja solo los materiales con placas de esa edad. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {BUCKETS.map((b) => (
          <StatFilter
            key={b.key}
            tone={BUCKET_TONE[b.key]}
            label={tl(b.label)}
            value={formatQty(totals.qty[b.key], "M2")}
            hint={tr("{totalQty}% del inventario", { totalQty: totalQty ? Math.round((totals.qty[b.key] / totalQty) * 100) : 0 })}
            active={bucket === b.key}
            onClick={() => setBucket((cur) => (cur === b.key ? null : b.key))}
          />
        ))}
      </div>
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Material o SKU…")} aria-label={tr("Buscar")} />
          </div>
          <FilterSelect label={tr("Tipo")} value={type} options={facet((r) => r.type, (v) => tl(PRODUCT_TYPE_LABEL[v as ProductType]) ?? v)} onChange={setType} />
          <FilterSelect label={tr("Origen")} value={origin} options={facet((r) => info.get(r.product_id)?.origin)} onChange={setOrigin} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
          <Select aria-label={tr("Ordenar")} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-9 w-auto rounded-full text-xs sm:ml-auto">
            <option value="oldest">{tr("Ordenar: más días en bodega")}</option>
            <option value="qty">{tr("Ordenar: más cantidad")}</option>
            {costs && <option value="value">{tr("Ordenar: más valor")}</option>}
            <option value="name">{tr("Ordenar: nombre")}</option>
          </Select>
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.product_id}
        href={(r) => `/erp/inventory/busqueda?q=${encodeURIComponent(r.sku)}`}
        thumb={(r) => productImageUrl(info.get(r.product_id)?.image_path)}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={bucket && !query.trim() && !type && !origin ? tr("Ningún material tiene placas en ese rango.") : tr("Ningún material coincide.")} action={<Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>} />
          ) : (
            <EmptyState title={tr("No hay inventario en bodega.")} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {costs && totals.value > 0 && <span className="tabular-nums">{tr("Valor total a costo aterrizado:")} <span className="font-medium text-(--ink)">{formatMoney(totals.value, currency)}</span></span>}
          </PagerFooter>
        }
      />
    </div>
  );
}
