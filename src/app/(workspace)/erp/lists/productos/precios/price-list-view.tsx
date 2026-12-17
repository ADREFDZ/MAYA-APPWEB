"use client";

import { marginOf, pct, type ProductPricing } from "@/lib/erp/pricing";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Alert,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  FilterSelect,
  MenuItem,
  MoneyInput,
  MoreMenu,
  PageHeader,
  SearchInput,
  ViewTabs,
  cn,
  useListView,
  useToast,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { STOCK_KIND_LABEL, UNIT_SHORT, formatMoney, type StockKind } from "@/lib/erp/inventory";
import { productImageUrl } from "@/lib/erp/product-image";
import { parseSpsPriceList, type SpsPriceRow } from "@/lib/erp/sps-pricelist";
import { deactivatePrice, importPriceList, savePrice, type PriceRow } from "../actions";
import { PRICE_COLUMNS } from "../shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

export type PriceProduct = {
  id: string;
  sku: string;
  name: string;
  aliases: string[] | null;
  category: string | null;
  material: string | null;
  product_type: string;
  stock_kind: string;
  collection: string | null;
  sps_supplier_name: string | null;
  unit_code: string;
  image_path: string | null;
};

/** 50 por página, como Productos y SPS. */
const PAGE = 50;
const CURRENCIES = ["MXN", "USD"] as const;
export type View = "todos" | "con" | "sin" | "bajo";
type Filters = { category: string; supplier: string; kind: string };
const NO_FILTERS: Filters = { category: "", supplier: "", kind: "" };

/**
 * Lista de precios (Price List de SPS) con el molde «Lista» (ADR-104): pestañas con/sin precio, filtros de
 * categoría, proveedor y manejo, y el precio de lista MXN/USD escrito en su lugar. En celular, tarjetas con los
 * dos precios al pie. Tiempo real fila por fila (canal del catálogo).
 */
export function PriceListView({ products, initialPrices, canManage, loadError, initialView = "todos", pricing = null }: {
  products: PriceProduct[]; initialPrices: PriceRow[]; canManage: boolean; loadError?: boolean; initialView?: View;
  /** Costo final, mínimo y sugerido por producto (ADR-116); solo llega a quien ve costos. */
  pricing?: Record<string, ProductPricing> | null;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const [prices, setPrices] = useState(initialPrices);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(0);
  const [importing, setImporting] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  /** «productId:moneda» recién guardado: muestra la palomita un momento. */
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (savedTimer.current && clearTimeout(savedTimer.current)), []);

  const upsert = (row: PriceRow) => setPrices((l) => (row.is_active ? [...l.filter((x) => x.id !== row.id), row] : l.filter((x) => x.id !== row.id)));

  useRealtime<Record<string, unknown>>(
    ["erp:catalog"],
    async ({ table, record, old }) => {
      const id = (record?.id ?? old?.id) as string | undefined;
      if (table !== "product_prices" || !id) return;
      const { data } = await realtimeClient().from("product_prices").select(PRICE_COLUMNS).eq("id", id).maybeSingle();
      if (!data) return void setPrices((l) => l.filter((x) => x.id !== id));
      const row = data as PriceRow;
      // Eco de mi propio guardado: ya está aplicado.
      if (busy === `${row.product_id}:${row.currency_code}`) return;
      upsert(row);
      setFlash(row.product_id);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("product_prices").select(PRICE_COLUMNS).eq("price_list", "lista").eq("is_active", true).limit(20000);
        if (data) setPrices(data as PriceRow[]);
      },
    },
  );

  const priceOf = useMemo(() => {
    const m = new Map<string, Partial<Record<string, PriceRow>>>();
    for (const p of prices) if (p.is_active && p.price_list === "lista") m.set(p.product_id, { ...(m.get(p.product_id) ?? {}), [p.currency_code]: p });
    return m;
  }, [prices]);

  /** Precio de lista en pesos por debajo del mínimo (solo con costos). */
  const isBelow = (p: PriceProduct) => {
    const pr = pricing?.[p.id];
    const mxn = priceOf.get(p.id)?.MXN;
    return !!pr && !!mxn && mxn.unit_code === p.unit_code && Number(mxn.price) < pr.min_price;
  };
  const views: ListView<View, PriceProduct>[] = [
    { value: "todos", label: tr("Todos") },
    { value: "con", label: tr("Con precio"), params: { precio: "con" }, test: (p) => priceOf.has(p.id) },
    { value: "sin", label: tr("Sin precio"), params: { precio: "sin" }, test: (p) => !priceOf.has(p.id) },
    ...(pricing ? [{ value: "bajo" as const, label: tr("Debajo del mínimo"), params: { precio: "bajo" }, test: isBelow }] : []),
  ];
  const { view, setView, counts } = useListView(views, initialView, products);
  // La pestaña depende de los precios, que cambian al escribir: se evalúa con los de este momento.
  const inView = (p: PriceProduct) => view === "todos" || (view === "bajo" ? isBelow(p) : (view === "con") === priceOf.has(p.id));

  const facet = (p: PriceProduct, k: keyof Filters) => (k === "category" ? p.category : k === "supplier" ? p.sps_supplier_name : p.stock_kind);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (!inView(p)) return false;
      for (const k of Object.keys(filters) as (keyof Filters)[]) if (filters[k] && facet(p, k) !== filters[k]) return false;
      return !q || [p.sku, p.name, p.category, p.material, p.collection, p.sps_supplier_name, ...(p.aliases ?? [])].some((v) => v?.toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inView cambia con view y priceOf
  }, [products, view, priceOf, filters, query]);
  useEffect(() => setPage(0), [query, filters, view]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = visible.slice(current * PAGE, current * PAGE + PAGE);
  const goPage = (n: number) => { setPage(n); top.current?.scrollIntoView({ block: "start", behavior: "smooth" }); };

  const options = (k: keyof Filters): FacetOption[] => {
    const m = new Map<string, number>();
    for (const p of products) {
      const v = facet(p, k);
      if (inView(p) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true }))
      .map(([v, n]) => ({ value: v, label: k === "kind" ? tl(STOCK_KIND_LABEL[v as StockKind] ?? v) : v, count: n }));
  };
  const anyFilter = !!(query.trim() || Object.values(filters).some(Boolean));
  const clearAll = () => { setQuery(""); setFilters(NO_FILTERS); };

  /** Guardar (o quitar, si se borró) el precio de una moneda. Optimista: se ve al instante y se revierte si falla. */
  const commit = async (p: PriceProduct, currency: string, n: number | null) => {
    const row = priceOf.get(p.id)?.[currency];
    if (n !== null && n <= 0) return void toast.error(tr("El precio debe ser mayor a 0."));
    if (n === null && !row) return;
    const key = `${p.id}:${currency}`;
    const before = prices;
    setBusy(key);
    if (n === null) setPrices((l) => l.filter((x) => x.id !== row!.id));
    else upsert({ id: row?.id ?? `tmp-${key}`, product_id: p.id, price_list: "lista", currency_code: currency, unit_code: p.unit_code, price: n, is_active: true });
    const r = n === null ? await deactivatePrice(row!.id) : await savePrice(p.id, { currency_code: currency, unit_code: p.unit_code, price: n });
    setBusy(null);
    if (!r.ok) {
      setPrices(before);
      return void toast.error(r.error);
    }
    if (n !== null && "data" in r && r.data) setPrices((l) => [...l.filter((x) => x.id !== r.data!.id && x.id !== `tmp-${key}`), r.data!]);
    setSaved(key);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSaved(null), 1800);
  };

  const priceField = (p: PriceProduct, currency: string) => {
    const row = priceOf.get(p.id)?.[currency];
    const unit = UNIT_SHORT[p.unit_code] ?? p.unit_code;
    if (!canManage)
      return row ? (
        <span className="whitespace-nowrap font-medium tabular-nums">{formatMoney(row.price, currency)} <span className="text-xs font-normal text-(--ink-muted)">/ {unit}</span></span>
      ) : (
        <span className="text-(--ink-muted)">{tr("Sin precio")}</span>
      );
    return (
      <MoneyInput
        value={row ? Number(row.price) : null}
        currency={currency}
        unit={unit}
        placeholder={tr("Sin precio")}
        label={tr("Precio {currency} de {name}", { currency, name: p.name })}
        saved={saved === `${p.id}:${currency}`}
        disabled={busy === `${p.id}:${currency}`}
        onCommit={(n) => void commit(p, currency, n)}
      />
    );
  };

  /** Margen del precio en pesos contra el costo final, con el mínimo y el sugerido debajo (solo con costos). */
  const marginCell = (p: PriceProduct) => {
    const pr = pricing?.[p.id];
    if (!pr) return <span className="text-xs text-(--ink-muted)">{tr("Sin costo")}</span>;
    const mxn = priceOf.get(p.id)?.MXN;
    const mg = mxn && mxn.unit_code === p.unit_code ? marginOf(Number(mxn.price), pr.cost) : null;
    const below = isBelow(p);
    return (
      <span className="block text-right">
        <span className={cn("tabular-nums", below ? "text-warning" : "text-(--ink)")}>{mg == null ? "—" : pct(mg)}</span>
        <span className="block text-xs text-(--ink-muted)">{below ? tr("mínimo {p}", { p: formatMoney(pr.min_price, "MXN") }) : tr("sugerido {p}", { p: formatMoney(pr.suggested_price, "MXN") })}</span>
      </span>
    );
  };

  const kindText = (p: PriceProduct) => tl(STOCK_KIND_LABEL[p.stock_kind as StockKind] ?? p.stock_kind);
  const columns: DataColumn<PriceProduct>[] = [
    {
      key: "producto",
      header: tr("Producto"),
      card: "title",
      className: "min-w-72",
      cell: (p) => (
        <span className="block min-w-0">
          <span className="block font-medium text-(--ink)">{p.name}</span>
          <span className="block text-xs text-(--ink-muted) max-md:hidden md:mt-0.5">
            <span className="font-mono">{p.sku}</span>
            {[p.category, p.material].filter(Boolean).map((v) => ` · ${v}`).join("")}
          </span>
        </span>
      ),
    },
    // En la tarjeta: SKU · manejo, y el proveedor debajo.
    { key: "m-sku", header: "", className: "hidden", card: "sub", cell: (p) => <><span className="font-mono">{p.sku}</span> · {kindText(p)}</> },
    { key: "manejo", header: tr("Se maneja"), className: "whitespace-nowrap text-(--ink-muted)", cell: kindText },
    {
      key: "proveedor",
      header: tr("Proveedor"),
      card: "sub",
      cell: (p) => p.sps_supplier_name ?? <span className="text-(--ink-muted)"><span className="max-md:hidden">—</span><span className="md:hidden">{tr("Sin proveedor")}</span></span>,
    },
    ...CURRENCIES.map((c) => ({ key: c, header: tr(c === "MXN" ? "Precio MXN" : "Precio USD"), align: "right" as const, className: "w-44 min-w-40", cell: (p: PriceProduct) => priceField(p, c) })),
    ...(pricing ? [{ key: "margen", header: tr("Margen"), align: "right" as const, className: "w-36 whitespace-nowrap", cell: (p: PriceProduct) => marginCell(p) }] : []),
    { key: "m-precios", header: "", className: "hidden", card: "foot", cell: (p) => <span className="grid grid-cols-2 gap-1.5">{CURRENCIES.map((c) => <span key={c}>{priceField(p, c)}</span>)}</span> },
  ];

  const exportCsv = () => {
    const head = [tr("Producto"), "SKU", tr("Categoría"), tr("Material"), tr("Se maneja"), tr("Proveedor"), tr("Unidad"), tr("Precio MXN"), tr("Precio USD")];
    const body = visible.map((p) => {
      const pr = priceOf.get(p.id);
      return [p.name, p.sku, p.category ?? "", p.material ?? "", kindText(p), p.sps_supplier_name ?? "", UNIT_SHORT[p.unit_code] ?? p.unit_code, pr?.MXN ? Number(pr.MXN.price).toFixed(2) : "", pr?.USD ? Number(pr.USD.price).toFixed(2) : ""];
    });
    const csv = [head, ...body].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `lista-de-precios-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Lista de precios")}
        count={counts[view]}
        lead={canManage ? tr("Precio de lista sin IVA. Se escribe directo en la tabla y se guarda al salir del campo.") : tr("Precio de lista sin IVA. La cotización lo toma en la moneda que se cotiza.")}
        actions={
          <>
            <MoreMenu label={tr("Más acciones de la lista de precios")}>
              {(close) => (
                <>
                  {canManage && <MenuItem onClick={() => { close(); setImporting(true); }}>{tr("Importar lista de SPS")}</MenuItem>}
                  <div className="sm:hidden"><MenuItem onClick={() => { close(); exportCsv(); }} disabled={!visible.length}>{tr("Exportar a Excel")}</MenuItem></div>
                  <MenuItem onClick={() => { close(); window.print(); }}>{tr("Imprimir la lista")}</MenuItem>
                </>
              )}
            </MoreMenu>
            <Button variant="secondary" className="max-sm:hidden" onClick={exportCsv} disabled={!visible.length}>{tr("Exportar a Excel")}</Button>
          </>
        }
      />
      {loadError && <Alert tone="danger">{tr("No se pudo cargar la lista de precios. Si acabas de actualizar el sistema, revisa que se hayan corrido las migraciones.")}</Alert>}

      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de la lista de precios")} className="print:hidden" />

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="w-full sm:w-80">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar producto o SKU…")} aria-label={tr("Buscar en la lista de precios")} />
        </div>
        <FilterSelect label={tr("Categoría")} value={filters.category} options={options("category")} onChange={(v) => setFilters((f) => ({ ...f, category: v }))} />
        <FilterSelect label={tr("Proveedor")} value={filters.supplier} options={options("supplier")} onChange={(v) => setFilters((f) => ({ ...f, supplier: v }))} />
        <FilterSelect label={tr("Se maneja")} value={filters.kind} options={options("kind")} onChange={(v) => setFilters((f) => ({ ...f, kind: v }))} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(p) => p.id}
        thumb={(p) => productImageUrl(p.image_path)}
        rowClassName={(p) => cn(flash === p.id && "maya-row-flash")}
        empty={
          view === "bajo" && !anyFilter ? (
            <EmptyState compact title={tr("Ningún precio de lista está debajo del mínimo")} description={tr("Se compara el precio en pesos contra el costo final de cada material.")} />
          ) : products.length ? (
            <EmptyState variant="search" compact title={tr("Ningún producto coincide con la búsqueda")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay productos")} description={tr("Crea los productos en Catálogos › Productos y aquí les pones su precio.")} />
          )
        }
        footer={
          <span className="flex flex-wrap items-center gap-3 print:hidden">
            <span className="tabular-nums">
              {tr("{from} – {to} de {n}", { from: current * PAGE + 1, to: Math.min((current + 1) * PAGE, visible.length), n: visible.length })}
              {canManage && <span className="max-sm:hidden"> · {tr("los cambios se guardan solos")}</span>}
            </span>
            {pages > 1 && (
              <span className="ml-auto flex items-center gap-2">
                <Button variant="secondary" size="sm" disabled={current === 0} onClick={() => goPage(current - 1)}>{tr("Anterior")}</Button>
                <Button variant="secondary" size="sm" disabled={current >= pages - 1} onClick={() => goPage(current + 1)}>{tr("Siguiente")}</Button>
              </span>
            )}
          </span>
        }
      />
      {importing && <ImportDialog products={products} priceOf={priceOf} onClose={() => setImporting(false)} onDone={() => { setImporting(false); window.location.reload(); }} />}
    </div>
  );
}

/** Importar el Excel «Price List» de SPS: vista previa y luego guardar (precio Retail en MXN por SKU). */
function ImportDialog({ products, priceOf, onClose, onDone }: { products: PriceProduct[]; priceOf: Map<string, Partial<Record<string, PriceRow>>>; onClose: () => void; onDone: () => void }) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const [rows, setRows] = useState<SpsPriceRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const bySku = useMemo(() => new Map(products.map((p) => [p.sku, p])), [products]);

  const read = async (file?: File) => {
    if (!file) return;
    const r = parseSpsPriceList(await file.text());
    setError(r.error ?? null);
    setRows(r.error ? null : r.rows);
    setTotal(r.total);
  };
  const summary = useMemo(() => {
    if (!rows) return null;
    let nuevos = 0, cambian = 0, iguales = 0, faltan = 0;
    for (const r of rows) {
      const p = bySku.get(r.sku);
      if (!p) { faltan++; continue; }
      const cur = priceOf.get(p.id)?.MXN;
      if (!cur) nuevos++;
      else if (Number(cur.price) !== r.price) cambian++;
      else iguales++;
    }
    return { nuevos, cambian, iguales, faltan };
  }, [rows, bySku, priceOf]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Importar lista de precios de SPS")}
      description={tr("En SPS: Lists → Items → Price List → exportar a Excel. Se toma el precio Retail (MXN) por SKU.")}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button
            disabled={!rows?.length || pending}
            onClick={() =>
              start(async () => {
                const r = await importPriceList(rows!.map((x) => ({ sku: x.sku, price: x.price })));
                if (!r.ok) return void toast.error(r.error);
                toast.ok(`${r.data!.saved} precios guardados${r.data!.missing.length ? ` · ${r.data!.missing.length} SKU no están en el catálogo` : ""}`);
                onDone();
              })
            }
          >
            {pending ? "Guardando…" : tr("Guardar precios")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <input type="file" accept=".xls,.html,.htm" onChange={(e) => void read(e.target.files?.[0])} className="text-sm" />
        {error && <Alert tone="danger">{error}</Alert>}
        {summary && (
          <ul className="space-y-1 text-sm">
            <li>{total} productos en el archivo; {rows!.length} con precio mayor a 0.</li>
            <li>{tr("Nuevos:")} <strong>{summary.nuevos}</strong> {tr("· Cambian:")} <strong>{summary.cambian}</strong> · Sin cambio: {summary.iguales}</li>
            {summary.faltan > 0 && <li className="text-warning">{summary.faltan} SKU no están en el catálogo y no se importan.</li>}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
