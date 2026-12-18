"use client";

import { knownSatKeys, taxForMaterial, type MaterialTax } from "@/lib/erp/tax";
import { ORIGIN_COUNTRIES, OriginMap } from "@/components/erp/origin-map";
import { imageVariantPath, productImageUrl } from "@/lib/erp/product-image";
import { PHOTO_COPIES, makeCopy } from "@/lib/erp/image-optimize";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  FilterSelect,
  filterPillClasses,
  Input,
  MenuItem,
  MoreMenu,
  PageHeader,
  SearchInput,
  Select,
  Textarea,
  ViewTabs,
  cn,
  useListView,
  useToast,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { setUrlParam } from "@/lib/url-params";
import {
  DEFAULT_UNIT,
  FINISHES,
  PRODUCT_TYPES,
  PRODUCT_TYPE_LABEL,
  REQUIRED_BY_TYPE,
  SKU_PARTS,
  STOCK_KINDS,
  STOCK_KIND_LABEL,
  STOCK_STATE_LABEL,
  STOCK_STATE_TONE,
  UNIT_SHORT,
  formatMoney,
  formatQty,
  skuBase,
  stockState,
  type ProductType,
  type SkuPartKey,
} from "@/lib/erp/inventory";
import { deactivatePrice, savePrice, saveProduct, setProductImage, type PriceRow, type ProductRow, type SkuCode, type StockRow } from "./actions";
import { PRICE_COLUMNS, PRODUCT_COLUMNS } from "./shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

type Option = { value: string; label: string };
export type TypeFilter = "todos" | ProductType;
export type KindFilter = "todos" | "existencia" | "sobre_pedido" | "insumo" | "archivados";

/** 50 por página, como SPS. */
const PAGE = 50;

type Kind = "existencia" | "sobre_pedido" | "insumo";
const KIND_LABEL: Record<Kind, string> = { existencia: "Stock", sobre_pedido: "Sobre pedido", insumo: "Insumo" };

type FacetKey = "category" | "material" | "collection" | "origin" | "thickness" | "finish" | "color" | "supplier";
/** Filtros del panel de arriba, en el orden de SPS (Category, Sub Category, Group, Origin, Thickness, Finish, Base Color) + proveedor. */
const FACETS: { key: FacetKey; label: string }[] = [
  { key: "category", label: "Categoría" },
  { key: "material", label: "Subcategoría" },
  { key: "collection", label: "Grupo" },
  { key: "origin", label: "Origen" },
  { key: "thickness", label: "Espesor" },
  { key: "finish", label: "Acabado" },
  { key: "color", label: "Color base" },
  { key: "supplier", label: "Proveedor preferido" },
];
const NO_FACETS: Record<FacetKey, string> = { category: "", material: "", collection: "", origin: "", thickness: "", finish: "", color: "", supplier: "" };
const facetValue = (p: ProductRow, k: FacetKey): string | null => {
  switch (k) {
    case "thickness": return thicknessText(p.thickness_mm);
    case "supplier": return p.sps_supplier_name;
    default: return p[k];
  }
};

export type Missing = "" | "precio" | "foto" | "categoria" | "sat" | "fraccion";
type Draft = { query: string; type: TypeFilter; facets: Record<FacetKey, string>; missing: Missing };
type View = "todos" | Kind | "inactivos";
/** Filtros que van en «Más filtros» (los de uso diario van en la barra). */
const MORE_FACETS: FacetKey[] = ["material", "collection", "thickness", "finish", "color"];

export { productImageUrl };

/** Foto del producto (como «Picture» en SPS); sin foto, el tono del material y el aviso para subirla. */
function ProductPhoto({ product, className, small }: { product: ProductRow; className?: string; small?: boolean }) {
  const url = productImageUrl(product.image_path);
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={product.name} loading="lazy" className={cn("object-cover", className)} />;
  }
  return (
    <span className={cn("flex items-center justify-center text-center text-xs text-(--ink-muted)", className)} style={{ background: toneOf(product) }}>
      {small ? "" : "Sin foto"}
    </span>
  );
}

/** Tono de la tarjeta mientras no haya foto del material. */
const MATERIAL_TONE: Record<string, string> = {
  Mármol: "#e4e0d8",
  Cuarcita: "#d8cdb9",
  Granito: "#5a5751",
  Travertino: "#d9cbb1",
  Ónix: "#e8d9b5",
  Porcelanato: "#d3cec6",
  Cuarzo: "#e7e5e0",
  "Piedra caliza": "#ddd3c0",
  Cantera: "#c9bba5",
  "Madera de ingeniería": "#b9a58a",
};
const toneOf = (p: ProductRow) => (p.material && MATERIAL_TONE[p.material]) || "#ebe9e4";

const FORM_KEYS = [
  "sku", "name", "product_type", "stock_kind", "unit_code", "category", "collection", "material", "color", "finish", "origin", "tariff_code", "sat_product_key",
  "thickness_mm", "default_length_cm", "default_width_cm", "weight_kg", "reorder_min_qty", "notes",
  "legacy_sku", "sku_material", "sku_origin", "sku_supplier", "sku_finish", "sku_format",
] as const;
type FormState = Record<(typeof FORM_KEYS)[number], string> & { is_active: boolean };

const emptyForm = (): FormState => ({
  sku: "", name: "", product_type: "placa", stock_kind: "existencia", unit_code: "M2", category: "", collection: "", material: "",
  color: "", finish: "", origin: "", tariff_code: "", sat_product_key: "", thickness_mm: "", default_length_cm: "", default_width_cm: "", weight_kg: "",
  reorder_min_qty: "", notes: "", is_active: true,
  legacy_sku: "", sku_material: "", sku_origin: "", sku_supplier: "", sku_finish: "", sku_format: "",
});
const toForm = (p: ProductRow): FormState => ({
  ...(Object.fromEntries(FORM_KEYS.map((k) => [k, p[k] === null || p[k] === undefined ? "" : String(p[k])])) as Record<(typeof FORM_KEYS)[number], string>),
  is_active: p.is_active,
});

const thicknessText = (mm: number | null) => (mm ? (Number(mm) % 10 === 0 ? `${Number(mm) / 10} cm` : `${Number(mm)} mm`) : null);

export function ProductsView({
  initialProducts,
  initialPrices,
  initialStock,
  units,
  currencies,
  canManage,
  canSeePrices,
  canSeeInventory,
  initialKind = "todos",
  initialNew = false,
  skuCodes = [],
  fractions = [],
  taxDefaults = [],
  initialType = "todos",
  initialQuery = "",
  initialMissing = "",
  initialCategory = "",
}: {
  initialProducts: ProductRow[];
  initialPrices: PriceRow[];
  initialStock: StockRow[];
  units: Option[];
  currencies: string[];
  canManage: boolean;
  canSeePrices: boolean;
  canSeeInventory: boolean;
  initialKind?: KindFilter;
  initialNew?: boolean;
  skuCodes?: SkuCode[];
  fractions?: { code: string; description: string; igi_rate: number }[];
  taxDefaults?: MaterialTax[];
  initialType?: TypeFilter;
  initialQuery?: string;
  /** «Le falta…» (precio de lista, foto o categoría): llega del Resumen de Catálogos. */
  initialMissing?: Missing;
  /** Categoría preseleccionada (llega del Resumen de Catálogos). */
  initialCategory?: string;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const tlist = useTrLoose(ERP_LISTS);
  const toast = useToast();
  const router = useRouter();
  const [products, setProducts] = useState(initialProducts);
  const [prices, setPrices] = useState(initialPrices);
  const [stockRows, setStockRows] = useState(initialStock);
  // Filtros reactivos: cada cambio filtra al momento; useDeferredValue mantiene fluida la escritura con miles de productos.
  const emptyDraft = (): Draft => ({ query: initialQuery, type: initialType, facets: { ...NO_FACETS, category: initialCategory }, missing: initialMissing });
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const applied = useDeferredValue(draft);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  /** Cambiar de página regresa al inicio de la lista. */
  const goPage = (n: number) => { setPage(n); top.current?.scrollIntoView({ block: "start", behavior: "smooth" }); };
  const [flash, setFlash] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProductRow | "new" | null>(initialNew ? "new" : null);
  const [remoteNotice, setRemoteNotice] = useState(false);
  const stockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reloadAll = async () => {
    const sb = realtimeClient();
    const [p, pr, st] = await Promise.all([
      sb.from("products").select(PRODUCT_COLUMNS).order("name").limit(5000),
      canSeePrices ? sb.from("product_prices").select(PRICE_COLUMNS).eq("is_active", true).limit(10000) : null,
      sb.rpc("erp_product_stock"),
    ]);
    if (p.data) setProducts(p.data as ProductRow[]);
    if (pr?.data) setPrices(pr.data as PriceRow[]);
    if (st.data) setStockRows(st.data as StockRow[]);
  };
  // Muchos movimientos seguidos (una recepción de 40 placas) = una sola recarga de existencias.
  const reloadStock = () => {
    if (stockTimer.current) clearTimeout(stockTimer.current);
    stockTimer.current = setTimeout(async () => {
      const { data } = await realtimeClient().rpc("erp_product_stock");
      if (data) setStockRows(data as StockRow[]);
    }, 800);
  };
  useEffect(() => () => void (stockTimer.current && clearTimeout(stockTimer.current)), []);

  // Tiempo real: se aplica solo la fila que cambió, sin recargar ni perder filtros ni página.
  useRealtime<Record<string, unknown>>(
    canSeeInventory ? ["erp:catalog", "erp:inventory"] : ["erp:catalog"],
    ({ table, op, record, old }) => {
      if (table === "products" && record) {
        const row = record as unknown as ProductRow;
        setProducts((list) => {
          const i = list.findIndex((p) => p.id === row.id);
          if (i < 0) return [...list, row].sort((a, b) => a.name.localeCompare(b.name, "es"));
          const next = [...list];
          next[i] = { ...next[i], ...row };
          return next;
        });
        setFlash(row.id);
        if (editing && editing !== "new" && editing.id === row.id && editing.updated_at !== row.updated_at) setRemoteNotice(true);
      } else if (table === "product_prices") {
        const row = (record ?? old) as unknown as PriceRow | null;
        if (!row) return;
        setPrices((list) => {
          const rest = list.filter((p) => p.id !== row.id);
          return op !== "DELETE" && row.is_active ? [...rest, row] : rest;
        });
      } else if (table === "product_imports") {
        void reloadAll();
      } else if (table === "stock_units" || table === "inventory_movements" || table === "stock_imports") {
        reloadStock();
      }
    },
    { onResync: () => void reloadAll() },
  );

  const stockOf = useMemo(() => new Map(stockRows.map((s) => [s.product_id, s])), [stockRows]);
  const priceOf = useMemo(() => {
    const map = new Map<string, PriceRow[]>();
    for (const p of prices) if (p.is_active) map.set(p.product_id, [...(map.get(p.product_id) ?? []), p]);
    return map;
  }, [prices]);

  /** Rango de precio como en SPS: el menor y el mayor de sus listas activas. */
  const priceRange = (p: ProductRow) => {
    const list = priceOf.get(p.id) ?? [];
    if (!list.length) return "";
    const cur = list[0].currency_code;
    const vals = list.filter((x) => x.currency_code === cur).map((x) => Number(x.price));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const unit = UNIT_SHORT[list[0].unit_code] ?? list[0].unit_code;
    return min === max ? `${formatMoney(min, cur)} / ${unit}` : `${formatMoney(min, cur)} – ${formatMoney(max, cur)} / ${unit}`;
  };

  // Vistas (pestañas): activos por manejo e inactivos. Dejan ?kind= en la dirección.
  const views: ListView<View, ProductRow>[] = [
    { value: "todos", label: tr("Todos"), test: (p) => p.is_active },
    { value: "existencia", label: tr("Stock"), params: { kind: "existencia" }, test: (p) => p.is_active && p.stock_kind === "existencia" },
    { value: "sobre_pedido", label: tr("Sobre pedido"), params: { kind: "sobre_pedido" }, test: (p) => p.is_active && p.stock_kind === "sobre_pedido" },
    { value: "insumo", label: tr("Muestras e insumos"), params: { kind: "insumo" }, test: (p) => p.is_active && p.stock_kind === "insumo" },
    { value: "inactivos", label: tr("Inactivos"), params: { kind: "archivados" }, test: (p) => !p.is_active },
  ];
  const { view, setView, counts, inView } = useListView(views, initialKind === "archivados" ? "inactivos" : initialKind, products);

  const visible = useMemo(() => {
    const q = applied.query.trim().toLowerCase();
    return products.filter((p) => {
      if (!inView(p)) return false;
      if (applied.type !== "todos" && p.product_type !== applied.type) return false;
      if (applied.missing === "precio" && canSeePrices && priceOf.has(p.id)) return false;
      if (applied.missing === "foto" && p.image_path) return false;
      if (applied.missing === "categoria" && p.category) return false;
      if (applied.missing === "sat" && p.sat_product_key) return false;
      if (applied.missing === "fraccion" && p.tariff_code) return false;
      for (const f of FACETS) {
        const want = applied.facets[f.key];
        if (want && facetValue(p, f.key) !== want) return false;
      }
      if (q && ![p.sku, p.legacy_sku, p.name, ...(p.aliases ?? [])].some((v) => v?.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [products, applied, inView, priceOf, canSeePrices]);

  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = visible.slice(current * PAGE, current * PAGE + PAGE);
  useEffect(() => setPage(0), [applied, view]);

  const upsertLocal = (row: ProductRow) => {
    setProducts((list) => {
      const i = list.findIndex((p) => p.id === row.id);
      if (i < 0) return [...list, row].sort((a, b) => a.name.localeCompare(b.name, "es"));
      const next = [...list];
      next[i] = row;
      return next;
    });
    setFlash(row.id);
  };

  /** Opciones de un filtro con su conteo, sobre los productos de la vista actual. */
  const facetOptions = (key: FacetKey): FacetOption[] => {
    const m = new Map<string, number>();
    for (const p of products) {
      const v = facetValue(p, key);
      if (inView(p) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const missingCount = (k: Exclude<Missing, "">) =>
    products.filter((p) => inView(p) && (k === "precio" ? !priceOf.has(p.id) : k === "foto" ? !p.image_path : k === "sat" ? !p.sat_product_key : k === "fraccion" ? !p.tariff_code : !p.category)).length;
  const missingOptions: FacetOption[] = [
    ...(canSeePrices ? [{ value: "precio", label: tr("Precio de lista"), count: missingCount("precio") }] : []),
    { value: "foto", label: tr("Foto"), count: missingCount("foto") },
    { value: "categoria", label: tr("Categoría"), count: missingCount("categoria") },
    { value: "sat", label: tr("Clave SAT"), count: missingCount("sat") },
    { value: "fraccion", label: tr("Fracción arancelaria"), count: missingCount("fraccion") },
  ];
  const setFacet = (k: FacetKey, v: string) => setDraft((d) => ({ ...d, facets: { ...d.facets, [k]: v } }));
  const clearAll = () => setDraft({ query: "", type: "todos", facets: { ...NO_FACETS }, missing: "" });
  const extra = MORE_FACETS.filter((k) => draft.facets[k]).length + (draft.type !== "todos" ? 1 : 0);
  const allFilters = extra + (["category", "origin", "supplier"] as FacetKey[]).filter((k) => draft.facets[k]).length + (draft.missing ? 1 : 0);
  const anyFilter = !!(draft.query.trim() || draft.type !== "todos" || Object.values(draft.facets).some(Boolean) || draft.missing);

  const exportCsv = () => {
    const head = ["Nombre", "AKA", "SKU", "SKU anterior", "Manejo", "Tipo/Forma", "Categoría", "Subcategoría", "Grupo", "Origen", "Espesor", "Acabado", "Color", ...(canSeePrices ? [tr("Rango de precio")] : []), "Proveedor preferido", "Estado"];
    const body = visible.map((p) => [
      p.name, (p.aliases ?? []).join(", "), p.sku, p.legacy_sku ?? "", KIND_LABEL[p.stock_kind as Kind] ?? p.stock_kind,
      tl(PRODUCT_TYPE_LABEL[p.product_type as ProductType]) ?? p.product_type, p.category ?? "", p.material ?? "", p.collection ?? "", p.origin ?? "",
      thicknessText(p.thickness_mm) ?? "", p.finish ?? "", p.color ?? "", ...(canSeePrices ? [priceRange(p)] : []), p.sps_supplier_name ?? "", p.is_active ? "Activo" : "Inactivo",
    ]);
    const csv = [head, ...body].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `productos-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const availability = (p: ProductRow) => {
    const s = stockOf.get(p.id);
    const state = stockState(p, s?.qty_available);
    if (state !== "sobre_pedido" && Number(s?.qty_available ?? 0) > 0)
      return (
        <span className="whitespace-nowrap tabular-nums">
          {formatQty(s?.qty_available, p.unit_code)}
          {p.product_type === "placa" && <span className="block text-xs text-(--ink-muted)">{s?.units_available === 1 ? tr("1 placa") : tr("{n} placas", { n: s?.units_available ?? 0 })}</span>}
        </span>
      );
    return <Badge tone={STOCK_STATE_TONE[state]}>{tl(STOCK_STATE_LABEL[state])}</Badge>;
  };

  const columns: DataColumn<ProductRow>[] = [
    {
      key: "producto",
      header: tr("Producto"),
      card: "title",
      className: "min-w-64",
      cell: (p) => (
        <span className="block min-w-0">
          <span className="block font-medium text-(--ink)">{p.name}</span>
          <span className="block text-xs text-(--ink-muted) md:mt-0.5">
            <span className="font-mono">{p.sku}</span>
            {p.aliases?.length ? ` · ${p.aliases.join(", ")}` : ""}
          </span>
        </span>
      ),
    },
    {
      key: "categoria",
      header: tr("Categoría"),
      card: "sub",
      cell: (p) =>
        p.category ? (
          <span className="md:block">
            {p.category}
            {p.material && <><span className="md:hidden"> · </span><span className="md:block md:text-xs md:text-(--ink-muted)">{p.material}</span></>}
          </span>
        ) : (
          <span className="text-(--ink-muted)">{tr("Sin categoría")}</span>
        ),
    },
    { key: "origen", header: tr("Origen"), card: "meta", cell: (p) => p.origin ?? <span className="text-(--ink-muted)">—</span> },
    ...(canSeePrices
      ? [{ key: "precio", header: tr("Precio de lista"), align: "right" as const, card: "amount" as const, className: "whitespace-nowrap", cell: (p: ProductRow) => priceRange(p) || <span className="font-normal text-(--ink-muted)">{tr("Sin precio")}</span> }]
      : []),
    ...(canSeeInventory ? [{ key: "disponible", header: tr("Disponible"), align: "right" as const, card: "status" as const, cell: availability }] : []),
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Productos")}
        count={counts[view]}
        lead={tr("Cada material con su foto, su precio de lista y lo que hay en bodega.")}
        actions={
          <>
            <MoreMenu label={tr("Más acciones de productos")}>
              {(close) => (
                <>
                  {canManage && <MenuItem onClick={() => { close(); router.push("/erp/lists/productos/importar"); }}>{tr("Importar desde SPS")}</MenuItem>}
                  <div className="sm:hidden"><MenuItem onClick={() => { close(); exportCsv(); }} disabled={!visible.length}>{tr("Exportar a Excel")}</MenuItem></div>
                  <MenuItem onClick={() => { close(); window.print(); }}>{tr("Imprimir la lista")}</MenuItem>
                </>
              )}
            </MoreMenu>
            <Button variant="secondary" className="max-sm:hidden" onClick={exportCsv} disabled={!visible.length}>{tr("Exportar a Excel")}</Button>
            {canManage && <Button onClick={() => { setRemoteNotice(false); setEditing("new"); }}>{tr("Nuevo producto")}</Button>}
          </>
        }
      />

      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de productos")} className="print:hidden" />

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="min-w-0 flex-1 sm:w-80 sm:flex-none">
          <SearchInput
            value={draft.query}
            onChange={(e) => setDraft((d) => ({ ...d, query: e.target.value }))}
            placeholder={tr("Buscar por nombre, AKA o SKU…")}
            aria-label={tr("Buscar productos")}
          />
        </div>
        <div className="hidden sm:contents">
          <FilterSelect label={tr("Categoría")} value={draft.facets.category} options={facetOptions("category")} onChange={(v) => setFacet("category", v)} />
          <FilterSelect label={tr("Origen")} value={draft.facets.origin} options={facetOptions("origin")} onChange={(v) => setFacet("origin", v)} />
          <FilterSelect label={tr("Proveedor")} value={draft.facets.supplier} options={facetOptions("supplier")} onChange={(v) => setFacet("supplier", v)} />
          <FilterSelect label={tr("Le falta")} value={draft.missing} options={missingOptions} onChange={(v) => setDraft((d) => ({ ...d, missing: v as Missing }))} />
        </div>
        <button type="button" className={cn(filterPillClasses(extra > 0), allFilters > 0 && "max-sm:border-transparent max-sm:bg-(--maya-neutral-black) max-sm:!text-white")} onClick={() => setMore(true)} aria-haspopup="dialog">
          <Icon name="filter" className="size-3.5" />
          <span className="sm:hidden">{allFilters ? tr("Filtros · {n}", { n: allFilters }) : tr("Filtros")}</span>
          <span className="max-sm:hidden">{extra ? tr("Más filtros · {n}", { n: extra }) : tr("Más filtros")}</span>
        </button>
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(p) => p.id}
        href={(p) => `/erp/lists/productos/${p.id}`}
        thumb={(p) => productImageUrl(p.image_path)}
        rowClassName={(p) => cn(flash === p.id && "maya-row-flash", !p.is_active && "opacity-60")}
        empty={
          products.length ? (
            <EmptyState variant="search" compact title={tr("Ningún producto coincide con la búsqueda")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay productos")} description={canManage ? tr("Crea el primero o impórtalos desde SPS.") : undefined} />
          )
        }
        footer={
          <span className="flex flex-wrap items-center gap-3 print:hidden">
            <span className="tabular-nums">{tr("{from} – {to} de {n}", { from: current * PAGE + 1, to: Math.min((current + 1) * PAGE, visible.length), n: visible.length })}</span>
            {pages > 1 && (
              <span className="ml-auto flex items-center gap-2">
                <Button variant="secondary" size="sm" disabled={current === 0} onClick={() => goPage(current - 1)}>{tr("Anterior")}</Button>
                <Button variant="secondary" size="sm" disabled={current >= pages - 1} onClick={() => goPage(current + 1)}>{tr("Siguiente")}</Button>
              </span>
            )}
          </span>
        }
      />

      <Drawer open={more} onClose={() => setMore(false)} label={tr("Filtros")} title={<><span className="sm:hidden">{tr("Filtros")}</span><span className="max-sm:hidden">{tr("Más filtros")}</span></>} width="max-w-md"
        footer={<div className="flex justify-between gap-2"><Button variant="ghost" onClick={clearAll}>{tr("Limpiar filtros")}</Button><Button onClick={() => setMore(false)}>{tr("Ver {n} productos", { n: visible.length })}</Button></div>}>
        <div className="space-y-4">
          {/* En celular los filtros de la barra también viven aquí */}
          <div className="space-y-4 sm:hidden">
            {(["category", "origin", "supplier"] as FacetKey[]).map((k) => (
              <Field key={k} label={tlist(FACETS.find((x) => x.key === k)!.label)} htmlFor={`m-${k}`}>
                <Select id={`m-${k}`} value={draft.facets[k]} onChange={(e) => setFacet(k, e.target.value)}>
                  <option value="">{tr("Todos")}</option>
                  {facetOptions(k).map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count})</option>)}
                </Select>
              </Field>
            ))}
            <Field label={tr("Le falta")} htmlFor="m-missing">
              <Select id="m-missing" value={draft.missing} onChange={(e) => setDraft((d) => ({ ...d, missing: e.target.value as Missing }))}>
                <option value="">{tr("Nada en particular")}</option>
                {missingOptions.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count})</option>)}
              </Select>
            </Field>
          </div>
          <Field label={tr("Tipo / Forma")} htmlFor="f-type">
            <Select id="f-type" value={draft.type} onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value as TypeFilter }))}>
              <option value="todos">{tr("Todos")}</option>
              {PRODUCT_TYPES.map((t) => <option key={t} value={t}>{tl(PRODUCT_TYPE_LABEL[t])}</option>)}
            </Select>
          </Field>
          {MORE_FACETS.map((k) => {
            const f = FACETS.find((x) => x.key === k)!;
            return (
              <Field key={k} label={tlist(f.label)} htmlFor={`f-${k}`}>
                <Select id={`f-${k}`} value={draft.facets[k]} onChange={(e) => setFacet(k, e.target.value)}>
                  <option value="">{tr("Todos")}</option>
                  {facetOptions(k).map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count})</option>)}
                </Select>
              </Field>
            );
          })}
        </div>
      </Drawer>
      {editing && (
        <ProductDialog
          key={editing === "new" ? "new" : editing.id}
          product={editing === "new" ? null : editing}
          stock={editing === "new" ? undefined : stockOf.get(editing.id)}
          prices={editing === "new" ? [] : priceOf.get(editing.id) ?? []}
          units={units}
          currencies={currencies}
          canManage={canManage}
          canSeePrices={canSeePrices}
          skuCodes={skuCodes}
          fractions={fractions}
          taxDefaults={taxDefaults}
          remoteNotice={remoteNotice}
          onClose={() => { setEditing(null); setUrlParam("nuevo", null); }}
          onSaved={(row, isNew) => {
            upsertLocal(row);
            toast.ok(isNew ? "Producto creado" : "Producto guardado");
            setRemoteNotice(false);
            setEditing(null);
            if (isNew) router.push(`/erp/lists/productos/${row.id}`);
          }}
          onPrice={(row, removed) => setPrices((list) => (removed ? list.filter((p) => p.id !== row.id) : [...list.filter((p) => p.id !== row.id), row]))}
        />
      )}
    </div>
  );
}

export function ProductDialog({
  product,
  stock,
  prices,
  units,
  currencies,
  canManage,
  canSeePrices,
  skuCodes,
  remoteNotice,
  fractions = [],
  taxDefaults = [],
  seed,
  intro,
  createLabel,
  onClose,
  onSaved,
  onPrice,
}: {
  product: ProductRow | null;
  stock: StockRow | undefined;
  prices: PriceRow[];
  units: Option[];
  currencies: string[];
  canManage: boolean;
  canSeePrices: boolean;
  skuCodes: SkuCode[];
  remoteNotice: boolean;
  /** Fracciones arancelarias activas (ADR-116); la del producto aunque esté inactiva. */
  fractions?: { code: string; description: string; igi_rate: number }[];
  /** Clave SAT y fracción que se proponen por material (ADR-117). */
  taxDefaults?: MaterialTax[];
  /** Solo para un producto nuevo: valores con que empieza el formulario (p. ej. el proveedor del SKU desde una OC). */
  seed?: Partial<Record<SkuPartKey, string>>;
  /** Aviso arriba del formulario (p. ej. «se agrega a la OC al crearlo»). */
  intro?: React.ReactNode;
  /** Texto del botón al crear (por omisión «Crear producto»). */
  createLabel?: string;
  onClose: () => void;
  onSaved: (row: ProductRow, isNew: boolean) => void;
  onPrice: (row: PriceRow, removed?: boolean) => void;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const [form, setForm] = useState<FormState>(() => (product ? toForm(product) : { ...emptyForm(), ...seed }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const readOnly = !canManage;
  const required = new Set<string>(REQUIRED_BY_TYPE[form.product_type as ProductType] ?? []);
  const set = (k: keyof FormState, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const unitShort = UNIT_SHORT[form.unit_code] ?? form.unit_code.toLowerCase();
  const proposed = taxForMaterial(taxDefaults, form.material);
  const satHint = form.sat_product_key && form.sat_product_key === proposed?.sat_product_key
    ? tr("La del material ({m}): {d}. Va en cada factura.", { m: proposed.material, d: proposed.sat_description ?? form.sat_product_key })
    : tr("8 dígitos del catálogo del SAT. Va en cada factura; en SPS es «Series Name».");
  const state = product ? stockState(product, stock?.qty_available) : null;

  const submit = () =>
    start(async () => {
      const r = await saveProduct(product?.id ?? null, { ...form, is_active: form.is_active });
      if (!r.ok) {
        setErrors(r.fields ?? {});
        focusFirstError(Object.keys(r.fields ?? {}));
        toast.error(r.error);
        return;
      }
      setErrors({});
      onSaved(r.data!, !product);
    });

  const text = (k: (typeof FORM_KEYS)[number], label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={required.has(k) ? `${label} *` : label} htmlFor={`p-${k}`} error={errors[k]} hint={hint}>
      <Input id={`p-${k}`} value={form[k]} onChange={(e) => set(k, e.target.value)} disabled={readOnly} aria-invalid={!!errors[k]} {...props} />
    </Field>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      dismissible={false}
      title={product ? product.name : "Nuevo producto"}
      description={product ? `SKU ${product.sku}` : tr("Los campos con * son obligatorios para este tipo de producto.")}
      footer={
        canManage ? (
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
            <Button onClick={submit} disabled={pending}>{pending ? "Guardando…" : product ? tr("Guardar cambios") : (createLabel ?? "Crear producto")}</Button>
          </div>
        ) : (
          <Button variant="secondary" onClick={onClose}>{tr("Cerrar")}</Button>
        )
      }
    >
      <div className="space-y-5">
        {!product && intro}
        {remoteNotice && <Alert tone="warning">{tr("Otra persona acaba de actualizar este producto. Cierra y vuelve a abrirlo para ver la versión más reciente antes de guardar.")}</Alert>}

        {product && state && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-(--surface-subtle) px-4 py-3 text-sm">
            <Badge tone={STOCK_STATE_TONE[state]}>{tl(STOCK_STATE_LABEL[state])}</Badge>
            <span>{tr("Disponible:")} <strong className="font-medium">{formatQty(stock?.qty_available, product.unit_code)}</strong>{stock?.units_available ? tr(" en {units_available} {lotes}", { units_available: stock.units_available, lotes: product.product_type === "placa" ? "placas" : "lotes" }) : ""}</span>
            {Number(stock?.qty_reserved ?? 0) > 0 && <span>Apartado o en pedido: {formatQty(stock?.qty_reserved, product.unit_code)}</span>}
            {Number(stock?.qty_transit ?? 0) > 0 && <span>En tránsito: {formatQty(stock?.qty_transit, product.unit_code)}</span>}
          </div>
        )}
        {product?.source === "sps" && (
          <p className="text-xs text-(--ink-muted)">
            Viene del catálogo de SPS{product.sps_supplier_name ? tr(" · proveedor en SPS: {sps_supplier_name}", { sps_supplier_name: product.sps_supplier_name }) : ""}
            {product.aliases?.length ? tr(" · también se llama: {aliases}", { aliases: product.aliases.join(", ") }) : ""}. Al volver a importar se actualiza por SKU; lo que corrijas aquí de material, acabado, espesor o medidas se respeta.
          </p>
        )}

        {product && <PhotoEditor product={product} canManage={canManage} onSaved={(path) => onSaved({ ...product, image_path: path }, false)} />}
        {!product && <SkuGenerator form={form} codes={skuCodes} errors={errors} disabled={readOnly} onChange={(k, v, name) => setForm((f) => {
          // Lo que se llenó con la opción anterior del SKU sigue a la nueva; lo que se escribió a mano se respeta.
          const kind = SKU_PARTS.find((x) => x.key === k)?.kind;
          const prev = skuCodes.find((c) => c.kind === kind && c.code === f[k])?.name ?? null;
          const field = k === "sku_material" ? "material" : k === "sku_origin" ? "origin" : k === "sku_finish" ? "finish" : null;
          const base = field && prev && f[field] === prev ? { ...f, [field]: "" } : f;
          const prevTax = k === "sku_material" ? taxForMaterial(taxDefaults, prev) : null;
          const cleared = prevTax ? { ...base, sat_product_key: base.sat_product_key === prevTax.sat_product_key ? "" : base.sat_product_key, tariff_code: base.tariff_code === prevTax.tariff_code ? "" : base.tariff_code } : base;
          return fillTax(fillFromSku({ ...cleared, [k]: v }, k, name), taxDefaults);
        })} />}

        <div className="grid gap-4 sm:grid-cols-2">
          {product ? (
            <Field label={tr("SKU")} htmlFor="p-sku" hint={product.sku_generated ? tr("Generado por MAYA Systems. No se cambia.") : tr("SKU de SPS. No se cambia.")}>
              <Input id="p-sku" value={product.sku} readOnly disabled className="font-mono" />
            </Field>
          ) : null}
          {text("name", "Nombre *")}
          {product && text("legacy_sku", "SKU anterior", { placeholder: tr("SKU de SPS o del archivo V2") }, tr("Se puede buscar por este SKU."))}
          <Field label={tr("Tipo *")} htmlFor="p-type" error={errors.product_type}>
            <Select
              id="p-type"
              value={form.product_type}
              disabled={readOnly}
              onChange={(e) => {
                const t = e.target.value as ProductType;
                setForm((f) => ({ ...f, product_type: t, unit_code: product ? f.unit_code : DEFAULT_UNIT[t] }));
              }}
            >
              {PRODUCT_TYPES.map((t) => <option key={t} value={t}>{tl(PRODUCT_TYPE_LABEL[t])}</option>)}
            </Select>
          </Field>
          <Field label={tr("Unidad *")} htmlFor="p-unit" error={errors.unit_code} hint={tr("Unidad en la que se controla el inventario.")}>
            <Select id="p-unit" value={form.unit_code} disabled={readOnly} onChange={(e) => set("unit_code", e.target.value)}>
              {units.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
            </Select>
          </Field>
          <Field label={tr("Cómo se maneja")} htmlFor="p-kind" hint={tr("«Stock» = MAYA lo mantiene en bodega (Stock en SPS). «Sobre pedido» = se pide cuando se vende (Non Stock).")}>
            <Select id="p-kind" value={form.stock_kind} disabled={readOnly} onChange={(e) => set("stock_kind", e.target.value)}>
              {STOCK_KINDS.map((k) => <option key={k} value={k}>{tl(STOCK_KIND_LABEL[k])}</option>)}
            </Select>
          </Field>
          {text(
            "reorder_min_qty",
            tr("Mínimo para resurtir ({unitShort})", { unitShort: unitShort }),
            { inputMode: "decimal", placeholder: tr("Vacío = no se resurte") },
            tr("Si lo llenas, avisa «Por resurtir» cuando lo disponible llegue a este mínimo. Déjalo vacío en materiales que ya no se piden."),
          )}
          {text("material", "Material", { placeholder: tr("Ej. Mármol, Cuarcita, Granito") })}
          {text("collection", tr("Colección"), { placeholder: "Ej. ALEXIA, URBAN CHIC" })}
          <Field label={required.has("finish") ? "Acabado *" : "Acabado"} htmlFor="p-finish" error={errors.finish}>
            <Input id="p-finish" list="maya-finishes" value={form.finish} disabled={readOnly} onChange={(e) => set("finish", e.target.value)} aria-invalid={!!errors.finish} />
            <datalist id="maya-finishes">{FINISHES.map((f) => <option key={f} value={f} />)}</datalist>
          </Field>
          {text("origin", "Origen", { placeholder: tr("País"), list: "maya-countries" })}
          <datalist id="maya-countries">{ORIGIN_COUNTRIES.map((c) => <option key={c.label} value={c.label} />)}</datalist>
          {text("thickness_mm", "Espesor (mm)", { inputMode: "decimal" })}
          {text("color", "Color")}
          {text("category", "Categoría")}
          {text("weight_kg", "Peso (kg)", { inputMode: "decimal" })}
          {text("default_length_cm", tr("Largo típico (cm)"), { inputMode: "decimal" })}
          {text("default_width_cm", tr("Ancho típico (cm)"), { inputMode: "decimal" })}
        </div>
        <OriginMap origin={form.origin} />
        <div>
          <p className="mb-3 text-sm font-medium text-(--ink)">{tr("Datos fiscales")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={product ? tr("Clave SAT") : tr("Clave SAT *")}
              htmlFor="p-sat"
              error={errors.sat_product_key}
              hint={satHint}
            >
              <Input id="p-sat" inputMode="numeric" maxLength={8} list="maya-sat-keys" placeholder="11111605" value={form.sat_product_key} disabled={readOnly} onChange={(e) => set("sat_product_key", e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.sat_product_key} className="tabular-nums" />
              <datalist id="maya-sat-keys">{knownSatKeys(taxDefaults).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</datalist>
            </Field>
            <Field label={tr("Fracción arancelaria")} htmlFor="p-tariff" error={errors.tariff_code} hint={tr("Con su tasa se reparte el IGI de cada embarque. Se dan de alta en Configuración → Compras.")}>
              <Select id="p-tariff" value={form.tariff_code} disabled={readOnly} onChange={(e) => set("tariff_code", e.target.value)}>
                <option value="">{tr("Sin fracción")}</option>
                {fractions.map((x) => <option key={x.code} value={x.code}>{`${x.code} · ${x.description} · ${Math.round(Number(x.igi_rate) * 1000) / 10}%`}</option>)}
              </Select>
            </Field>
          </div>
        </div>
        <Field label={tr("Notas")} htmlFor="p-notes" error={errors.notes}>
          <Textarea id="p-notes" value={form.notes} disabled={readOnly} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        {product && canManage && (
          <Checkbox
            label={tr("Archivar: lo quita del catálogo sin borrarlo (para productos dados de alta por error, no para los que no tienen existencia)")}
            checked={!form.is_active}
            onChange={(e) => set("is_active", !e.target.checked)}
          />
        )}

        {product && canSeePrices && (
          <PricesEditor product={product} prices={prices} units={units} currencies={currencies} canManage={canManage} onPrice={onPrice} />
        )}
        {!product && canSeePrices && <p className="text-xs text-(--ink-muted)">{tr("El precio de lista se agrega después de crear el producto.")}</p>}
      </div>
    </Dialog>
  );
}

function PricesEditor({
  product,
  prices,
  units,
  currencies,
  canManage,
  onPrice,
}: {
  product: ProductRow;
  prices: PriceRow[];
  units: Option[];
  currencies: string[];
  canManage: boolean;
  onPrice: (row: PriceRow, removed?: boolean) => void;
}) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const [currency, setCurrency] = useState(currencies.includes("USD") ? "USD" : currencies[0] ?? "MXN");
  const [unit, setUnit] = useState(product.unit_code);
  const [price, setPrice] = useState("");
  const [pending, start] = useTransition();

  const add = () =>
    start(async () => {
      const r = await savePrice(product.id, { currency_code: currency, unit_code: unit, price });
      if (!r.ok) return void toast.error(r.error);
      onPrice(r.data!);
      setPrice("");
      toast.ok("Precio guardado");
    });

  return (
    <div className="space-y-3 rounded-2xl border border-(--border-card) p-4">
      <div>
        <h3 className="text-sm font-medium text-(--ink)">{tr("Precio de lista")}</h3>
        <p className="text-xs text-(--ink-muted)">{tr("Uno por moneda. Las demás listas (por ejemplo para arquitectos) se agregan cuando Ventas las defina.")}</p>
      </div>
      {prices.length ? (
        <ul className="divide-y divide-(--border-card)">
          {prices.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-2 text-sm">
              <span className="tabular-nums">
                {formatMoney(p.price, p.currency_code)} <span className="text-xs text-(--ink-muted)">por {UNIT_SHORT[p.unit_code] ?? p.unit_code}</span>
              </span>
              {canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    start(async () => {
                      const r = await deactivatePrice(p.id);
                      if (!r.ok) return void toast.error(r.error);
                      onPrice(p, true);
                    })
                  }
                >
                  {tr("Quitar")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-(--ink-muted)">{tr("Sin precio de lista.")}</p>
      )}
      {canManage && (
        <div className="grid gap-2 sm:grid-cols-[110px_130px_1fr_auto] sm:items-end">
          <Field label={tr("Moneda")} htmlFor="pr-cur">
            <Select id="pr-cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label={tr("Por")} htmlFor="pr-unit">
            <Select id="pr-unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {units.map((u) => <option key={u.value} value={u.value}>{UNIT_SHORT[u.value] ?? u.value}</option>)}
            </Select>
          </Field>
          <Field label={tr("Precio")} htmlFor="pr-price">
            <Input id="pr-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" />
          </Field>
          <Button variant="secondary" onClick={add} disabled={pending || !price}>{tr("Guardar precio")}</Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Generador de SKU (ADR-037): se eligen las 5 partes de las listas; el consecutivo lo pone la base de datos.
// ---------------------------------------------------------------------------
function SkuGenerator({
  form,
  codes,
  errors,
  disabled,
  onChange,
}: {
  form: FormState;
  codes: SkuCode[];
  errors: Record<string, string>;
  disabled: boolean;
  onChange: (key: SkuPartKey, code: string, name: string) => void;
}) {
  const tr = useTr(ERP_LISTS);
  const base = skuBase(form);
  return (
    <section className="space-y-3 rounded-2xl border border-(--border-card) p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-(--ink)">{tr("SKU")}</h3>
        <p className="font-mono text-sm tabular-nums text-(--ink)">
          {SKU_PARTS.map((p) => (form[p.key] ? form[p.key] : "·".repeat(p.digits))).join(" ")} <span className="text-(--ink-muted)">···</span>
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {SKU_PARTS.map((p) => (
          <Field key={p.key} label={`${p.label} *`} htmlFor={`p-${p.key}`} error={errors[p.key]}>
            <Select
              id={`p-${p.key}`}
              value={form[p.key]}
              disabled={disabled}
              onChange={(e) => onChange(p.key, e.target.value, codes.find((c) => c.kind === p.kind && c.code === e.target.value)?.name ?? "")}
            >
              <option value="">{tr("Elige…")}</option>
              {codes.filter((c) => c.kind === p.kind).map((c) => (
                <option key={c.code} value={c.code}>{c.code} · {c.name}</option>
              ))}
            </Select>
          </Field>
        ))}
      </div>
      <p className="text-xs text-(--ink-muted)">
        {base ? tr("Código base {base}. ", { base: base }) : ""}El consecutivo (últimos 3 dígitos) se asigna al guardar y el SKU ya no cambia.
      </p>
    </section>
  );
}

/** Al elegir material, origen o acabado en el generador, llena esos datos del producto si están vacíos. */
/** Clave SAT y fracción propuestas por el material (ADR-117); nunca reemplaza lo ya escrito. */
function fillTax(f: FormState, defaults: MaterialTax[]): FormState {
  const d = taxForMaterial(defaults, f.material);
  if (!d) return f;
  return { ...f, sat_product_key: f.sat_product_key || d.sat_product_key || "", tariff_code: f.tariff_code || d.tariff_code || "" };
}

/** Lleva al primer campo con error (en el orden en que se ven), para que no quede escondido abajo del formulario. */
function focusFirstError(keys: string[]) {
  requestAnimationFrame(() => {
    const els = keys.map((k) => document.getElementById(`p-${k}`)).filter((el): el is HTMLElement => !!el);
    els.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const first = els[0];
    if (!first) return;
    first.scrollIntoView({ block: "center", behavior: "smooth" });
    first.focus({ preventScroll: true });
  });
}

function fillFromSku(f: FormState, key: SkuPartKey, name: string): FormState {
  if (!name) return f;
  if (key === "sku_material" && !f.material) return { ...f, material: name };
  if (key === "sku_origin" && !f.origin && name !== "Otro") return { ...f, origin: name };
  if (key === "sku_finish" && !f.finish && name !== "NA") return { ...f, finish: name };
  return f;
}

/**
 * Foto del producto (ADR-076): la original se sube intacta y, junto, una copia para ver en grande y una
 * miniatura hechas en el navegador. Si algo falla, se borra lo que alcanzó a subir.
 */
function PhotoEditor({ product, canManage, onSaved }: { product: ProductRow; canManage: boolean; onSaved: (path: string) => void }) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 15 * 1024 * 1024) return void toast.error(tr("Usa una foto JPG, PNG o WebP de máximo 15 MB."));
    setBusy(true);
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${product.id}/${Date.now()}.${ext}`;
    const bucket = realtimeClient().storage.from("product-images");
    const uploaded: string[] = [];
    const fail = async (msg: string) => {
      if (uploaded.length) await bucket.remove(uploaded);
      setBusy(false);
      toast.error(msg);
    };
    let copies;
    try {
      copies = { lg: await makeCopy(file, PHOTO_COPIES.lg.max, PHOTO_COPIES.lg.quality), sm: await makeCopy(file, PHOTO_COPIES.sm.max, PHOTO_COPIES.sm.quality) };
    } catch {
      return void fail(tr("No se pudo leer la foto. Prueba con otra."));
    }
    const parts: [string, Blob, string][] = [
      [path, file, file.type],
      [imageVariantPath(path, "lg"), copies.lg.blob, copies.lg.type],
      [imageVariantPath(path, "sm"), copies.sm.blob, copies.sm.type],
    ];
    for (const [to, blob, contentType] of parts) {
      const { error } = await bucket.upload(to, blob, { contentType, upsert: false, cacheControl: "31536000" });
      if (error) return void fail(tr("No se pudo subir la foto."));
      uploaded.push(to);
    }
    const r = await setProductImage(product.id, path);
    if (!r.ok) return void fail(r.error);
    setBusy(false);
    toast.ok("Foto guardada");
    onSaved(path);
  };
  return (
    <div className="flex items-center gap-4">
      <ProductPhoto product={product} className="size-28 shrink-0 rounded-2xl" />
      {canManage && (
        <label className={cn("inline-flex h-9 cursor-pointer items-center rounded-full border border-(--border-card) px-4 text-xs font-medium text-(--ink) hover:bg-(--surface-subtle)", busy && "pointer-events-none opacity-50")}>
          {busy ? "Subiendo…" : product.image_path ? "Cambiar foto" : "Subir foto"}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void upload(e.target.files?.[0])} />
        </label>
      )}
    </div>
  );
}
