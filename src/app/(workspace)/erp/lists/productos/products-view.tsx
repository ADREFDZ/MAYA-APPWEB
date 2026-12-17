"use client";

import { ORIGIN_COUNTRIES, OriginMap } from "@/components/erp/origin-map";
import Link from "next/link";
import { imageVariantPath, productImageUrl } from "@/lib/erp/product-image";
import { PHOTO_COPIES, makeCopy } from "@/lib/erp/image-optimize";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyRow,
  Card,
  Field,
  Input,
  SearchInput,
  SegmentedControl,
  Select,
  Table,
  TD,
  TH,
  THead,
  TR,
  Textarea,
  cn,
  useToast,
} from "@/components/ui";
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
const KINDS: Kind[] = ["existencia", "sobre_pedido", "insumo"];
const KIND_LABEL: Record<Kind, string> = { existencia: "Stock", sobre_pedido: "Sobre pedido", insumo: "Insumo" };
const KIND_TITLE: Record<Kind, string> = { existencia: "Productos de stock", sobre_pedido: "Sobre pedido", insumo: "Insumos" };
const kindsFrom = (k: KindFilter): Kind[] => (k === "existencia" || k === "sobre_pedido" || k === "insumo" ? [k] : [...KINDS]);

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

export type Missing = "" | "precio" | "foto" | "categoria";
type Draft = { query: string; type: TypeFilter; facets: Record<FacetKey, string>; status: "activos" | "inactivos" | "ambos"; kinds: Kind[]; missing: Missing };

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];

type ColField = "name" | "sku" | "legacy_sku" | "category" | "material" | "collection" | "origin" | "finish" | "supplier" | "price";
type ColOp = "contiene" | "igual" | "empieza" | "no_contiene";
/** Filtro por columna (la fila de filtro de la tabla en SPS). */
const COL_FIELDS: { value: ColField; label: string }[] = [
  { value: "name", label: "Nombre" },
  { value: "sku", label: "SKU" },
  { value: "legacy_sku", label: "SKU anterior" },
  { value: "category", label: "Categoría" },
  { value: "material", label: "Subcategoría" },
  { value: "collection", label: "Grupo" },
  { value: "origin", label: "Origen" },
  { value: "finish", label: "Acabado" },
  { value: "supplier", label: "Proveedor" },
  { value: "price", label: "Precio" },
];
const COL_OPS: { value: ColOp; label: string }[] = [
  { value: "contiene", label: "Contiene" },
  { value: "igual", label: "Es igual a" },
  { value: "empieza", label: "Empieza con" },
  { value: "no_contiene", label: "No contiene" },
];
const colValue = (p: ProductRow, f: ColField): string | null => (f === "supplier" ? p.sps_supplier_name : f === "price" ? null : (p[f] as string | null));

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
  "sku", "name", "product_type", "stock_kind", "unit_code", "category", "collection", "material", "color", "finish", "origin",
  "thickness_mm", "default_length_cm", "default_width_cm", "weight_kg", "reorder_min_qty", "notes",
  "legacy_sku", "sku_material", "sku_origin", "sku_supplier", "sku_finish", "sku_format",
] as const;
type FormState = Record<(typeof FORM_KEYS)[number], string> & { is_active: boolean };

const emptyForm = (): FormState => ({
  sku: "", name: "", product_type: "placa", stock_kind: "existencia", unit_code: "M2", category: "", collection: "", material: "",
  color: "", finish: "", origin: "", thickness_mm: "", default_length_cm: "", default_width_cm: "", weight_kg: "",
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
  initialType?: TypeFilter;
  initialQuery?: string;
  /** «Le falta…» (precio de lista, foto o categoría): llega del Resumen de Catálogos. */
  initialMissing?: Missing;
  /** Categoría preseleccionada (llega del Resumen de Catálogos). */
  initialCategory?: string;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [products, setProducts] = useState(initialProducts);
  const [prices, setPrices] = useState(initialPrices);
  const [stockRows, setStockRows] = useState(initialStock);
  // Panel de filtros (como el de arriba en SPS), pero reactivo: cada cambio filtra al momento.
  // useDeferredValue mantiene la escritura fluida aunque el catálogo tenga miles de productos.
  const emptyDraft = (): Draft => ({ query: initialQuery, type: initialType, facets: { ...NO_FACETS, category: initialCategory }, status: initialKind === "archivados" ? "inactivos" : "activos", kinds: kindsFrom(initialKind), missing: initialMissing });
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const applied = useDeferredValue(draft);
  const [letter, setLetter] = useState<string>("");
  const [colFilter, setColFilter] = useState<{ field: ColField; op: ColOp; value: string }>({ field: "name", op: "contiene", value: "" });
  const colApplied = useDeferredValue(colFilter);
  const [page, setPage] = useState(0);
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

  const visible = useMemo(() => {
    const q = applied.query.trim().toLowerCase();
    const cv = colApplied.value.trim().toLowerCase();
    return products.filter((p) => {
      if (applied.status === "activos" && !p.is_active) return false;
      if (applied.status === "inactivos" && p.is_active) return false;
      if (!applied.kinds.includes(p.stock_kind as Kind)) return false;
      if (applied.type !== "todos" && p.product_type !== applied.type) return false;
      if (applied.missing === "precio" && canSeePrices && priceOf.has(p.id)) return false;
      if (applied.missing === "foto" && p.image_path) return false;
      if (applied.missing === "categoria" && p.category) return false;
      for (const f of FACETS) {
        const want = applied.facets[f.key];
        if (want && facetValue(p, f.key) !== want) return false;
      }
      if (letter && !(letter === "#" ? /^[^a-záéíóúñ]/i.test(p.name) : p.name.toLowerCase().startsWith(letter.toLowerCase()))) return false;
      if (q && ![p.sku, p.legacy_sku, p.name, ...(p.aliases ?? [])].some((v) => v?.toLowerCase().includes(q))) return false;
      if (cv) {
        const raw = String((colApplied.field === "price" ? priceRange(p) : colValue(p, colApplied.field)) ?? "").toLowerCase();
        if (colApplied.op === "contiene" && !raw.includes(cv)) return false;
        if (colApplied.op === "igual" && raw !== cv) return false;
        if (colApplied.op === "empieza" && !raw.startsWith(cv)) return false;
        if (colApplied.op === "no_contiene" && raw.includes(cv)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, applied, letter, colApplied, priceOf]);

  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = visible.slice(current * PAGE, current * PAGE + PAGE);
  useEffect(() => setPage(0), [applied, letter, colApplied]);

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

  const facetOptions = (key: FacetKey) => {
    const m = new Map<string, number>();
    for (const p of products) {
      const v = facetValue(p, key);
      if (p.is_active && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true }));
  };
  const setFacet = (k: FacetKey, v: string) => setDraft((d) => ({ ...d, facets: { ...d.facets, [k]: v } }));
  const toggleKind = (k: Kind) =>
    setDraft((d) => ({ ...d, kinds: d.kinds.includes(k) ? d.kinds.filter((x) => x !== k) : [...d.kinds, k] }));
  const listAll = () => {
    const all: Draft = { query: "", type: "todos", facets: { ...NO_FACETS }, status: "activos", kinds: [...KINDS], missing: "" };
    setDraft(all);
    setLetter("");
    setColFilter((c) => ({ ...c, value: "" }));
  };
  const anyFilter = !!(draft.query.trim() || draft.type !== "todos" || Object.values(draft.facets).some(Boolean) || draft.status !== "activos" || draft.kinds.length !== KINDS.length || draft.missing || letter || colFilter.value.trim());
  const tabTitle = applied.status === "inactivos" ? "Inactivos" : applied.kinds.length === 1 ? KIND_TITLE[applied.kinds[0]] : "Todos";

  const exportCsv = () => {
    const head = ["Nombre", "AKA", "SKU", "SKU anterior", "Manejo", "Tipo/Forma", "Categoría", "Subcategoría", "Grupo", "Origen", "Espesor", "Acabado", "Color", ...(canSeePrices ? [tr("Rango de precio")] : []), "Proveedor preferido", "Estado"];
    const body = visible.map((p) => [
      p.name, (p.aliases ?? []).join(", "), p.sku, p.legacy_sku ?? "", KIND_LABEL[p.stock_kind as Kind] ?? p.stock_kind,
      tl(PRODUCT_TYPE_LABEL[p.product_type as ProductType]) ?? p.product_type, p.category ?? "", p.material ?? "", p.collection ?? "", p.origin ?? "",
      thicknessText(p.thickness_mm) ?? "", p.finish ?? "", p.color ?? "", ...(canSeePrices ? [priceRange(p)] : []), p.sps_supplier_name ?? "", p.is_active ? "Activo" : "Inactivo",
    ]);
    const csv = [head, ...body].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `productos-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const colSpan = 12 + (canSeeInventory ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* Panel de búsqueda (arriba, como en SPS) */}
      <Card className="space-y-4 p-5 print:hidden">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <Field label={tr("Nombre, AKA, SKU o SKU anterior")} htmlFor="f-q" className="sm:col-span-2">
            <SearchInput
              id="f-q"
              value={draft.query}
              onChange={(e) => setDraft((d) => ({ ...d, query: e.target.value }))}
              placeholder={tr("Buscar…")}
              aria-label={tr("Buscar productos")}
            />
          </Field>
          <Field label={tr("Tipo / Forma")} htmlFor="f-type">
            <Select id="f-type" value={draft.type} onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value as TypeFilter }))}>
              <option value="todos">{tr("Todos")}</option>
              {PRODUCT_TYPES.map((t) => <option key={t} value={t}>{tl(PRODUCT_TYPE_LABEL[t])}</option>)}
            </Select>
          </Field>
          <Field label={tr("Le falta")} htmlFor="f-missing">
            <Select id="f-missing" value={draft.missing} onChange={(e) => setDraft((d) => ({ ...d, missing: e.target.value as Missing }))}>
              <option value="">{tr("Nada en particular")}</option>
              {canSeePrices && <option value="precio">{tr("Precio de lista")}</option>}
              <option value="foto">{tr("Foto")}</option>
              <option value="categoria">{tr("Categoría")}</option>
            </Select>
          </Field>
          {FACETS.map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`f-${f.key}`}>
              <Select id={`f-${f.key}`} value={draft.facets[f.key]} onChange={(e) => setFacet(f.key, e.target.value)}>
                <option value="">{tr("Todos")}</option>
                {facetOptions(f.key).map(([v, n]) => <option key={v} value={v}>{v} ({n})</option>)}
              </Select>
            </Field>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <SegmentedControl
              label={tr("Estado")}
              size="sm"
              value={draft.status}
              onChange={(v) => setDraft((d) => ({ ...d, status: v }))}
              options={[{ value: "activos", label: "Activos" }, { value: "inactivos", label: "Inactivos" }, { value: "ambos", label: "Ambos" }]}
            />
            <div className="flex flex-wrap items-center gap-4" role="group" aria-label={tr("Manejo")}>
              {KINDS.map((k) => <Checkbox key={k} label={KIND_LABEL[k]} checked={draft.kinds.includes(k)} onChange={() => toggleKind(k)} />)}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {anyFilter && <Button variant="ghost" size="sm" onClick={listAll}>{tr("Limpiar filtros")}</Button>}
          </div>
        </div>
        {/* Letras A–Z */}
        <nav className="flex flex-wrap gap-1" aria-label={tr("Filtrar por letra")}>
          {["", ...LETTERS].map((l) => (
            <button
              key={l || "all"}
              type="button"
              onClick={() => setLetter(l)}
              aria-pressed={letter === l}
              className={cn(
                "min-w-7 rounded-md px-1.5 py-0.5 text-xs font-medium transition-colors",
                letter === l ? "bg-(--maya-neutral-black) text-white" : "text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)",
              )}
            >
              {l || "Todas"}
            </button>
          ))}
        </nav>
      </Card>

      {/* Barra de resultados: conteo, páginas, filtro por columna, exportar e imprimir */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-(--ink)">
          <span className="font-medium">{tabTitle}:</span>{" "}
          <span className="tabular-nums text-(--ink-muted)">
            {visible.length ? `${current * PAGE + 1} – ${Math.min((current + 1) * PAGE, visible.length)} (${visible.length})` : "0"}
          </span>
        </p>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Select aria-label={tr("Columna")} className="w-40" value={colFilter.field} onChange={(e) => setColFilter((c) => ({ ...c, field: e.target.value as ColField }))}>
            {COL_FIELDS.filter((c) => canSeePrices || c.value !== "price").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
          <Select aria-label={tr("Condición")} className="w-36" value={colFilter.op} onChange={(e) => setColFilter((c) => ({ ...c, op: e.target.value as ColOp }))}>
            {COL_OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Input
            aria-label={tr("Valor")}
            className="w-40"
            value={colFilter.value}
            onChange={(e) => setColFilter((c) => ({ ...c, value: e.target.value }))}
          />
          <Button variant="ghost" size="sm" onClick={exportCsv} disabled={!visible.length}>{tr("Excel")}</Button>
          <Button variant="ghost" size="sm" onClick={() => window.print()}>{tr("Imprimir")}</Button>
          {canManage && <Button size="sm" onClick={() => { setRemoteNotice(false); setEditing("new"); }}>{tr("+ Nuevo producto")}</Button>}
        </div>
      </div>

      <Table>
        <THead>
          <tr>
            <TH className="w-14">{tr("Foto")}</TH>
            <TH>{tr("Nombre")}</TH>
            <TH>{tr("SKU")}</TH>
            <TH>{tr("Manejo")}</TH>
            <TH>{tr("Tipo / Forma")}</TH>
            <TH>{tr("Categoría")}</TH>
            <TH>{tr("Subcategoría")}</TH>
            <TH>{tr("Grupo")}</TH>
            <TH>{tr("Origen")}</TH>
            {canSeePrices ? <TH className="text-right">{tr("Rango de precio")}</TH> : <TH>{tr("Espesor")}</TH>}
            {canSeeInventory && <TH className="text-right">{tr("Disponible")}</TH>}
            <TH>{tr("Proveedor preferido")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {rows.map((p) => {
            const s = stockOf.get(p.id);
            const state = stockState(p, s?.qty_available);
            return (
              <TR
                key={p.id}
                className={cn("cursor-pointer", flash === p.id && "maya-row-flash", !p.is_active && "opacity-60")}
                onAnimationEnd={() => flash === p.id && setFlash(null)}
                onClick={() => router.push(`/erp/lists/productos/${p.id}`)}
              >
                <TD><ProductPhoto product={p} className="size-11 rounded-lg" small /></TD>
                <TD>
                  <Link href={`/erp/lists/productos/${p.id}`} className="font-medium text-(--ink) hover:underline" onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                  {p.aliases?.length ? <span className="block text-xs text-(--ink-muted)">AKA: {p.aliases.join(", ")}</span> : null}
                </TD>
                <TD className="font-mono text-xs text-(--ink-muted)">
                  {p.sku}
                  {p.product_type === "placa" && <span className="ml-1.5 rounded bg-(--surface-subtle) px-1 font-sans text-xs text-(--ink-muted)" title={tr("Se controla por placa con número de serie")}>S</span>}
                </TD>
                <TD className="text-sm">{KIND_LABEL[p.stock_kind as Kind] ?? p.stock_kind}</TD>
                <TD className="text-sm">{tl(PRODUCT_TYPE_LABEL[p.product_type as ProductType]) ?? p.product_type}</TD>
                <TD className="text-sm">{p.category ?? ""}</TD>
                <TD className="text-sm">{p.material ?? ""}</TD>
                <TD className="text-sm">{p.collection ?? ""}</TD>
                <TD className="text-sm">{p.origin ?? ""}</TD>
                {canSeePrices ? (
                  <TD className="whitespace-nowrap text-right text-sm tabular-nums">{priceRange(p) || <span className="text-(--ink-muted)">—</span>}</TD>
                ) : (
                  <TD className="text-sm">{thicknessText(p.thickness_mm) ?? ""}</TD>
                )}
                {canSeeInventory && (
                  <TD className="whitespace-nowrap text-right text-sm tabular-nums">
                    {state === "sobre_pedido" ? (
                      <span className="text-xs text-(--ink-muted)">{tr("Sobre pedido")}</span>
                    ) : Number(s?.qty_available ?? 0) > 0 ? (
                      <>
                        {formatQty(s?.qty_available, p.unit_code)}
                        {p.product_type === "placa" && <span className="block text-xs text-(--ink-muted)">{s?.units_available} {s?.units_available === 1 ? "placa" : "placas"}</span>}
                      </>
                    ) : (
                      <Badge tone={STOCK_STATE_TONE[state]}>{tl(STOCK_STATE_LABEL[state])}</Badge>
                    )}
                  </TD>
                )}
                <TD className="text-sm">{p.sps_supplier_name ?? ""}</TD>
                <TD>{p.is_active ? <Badge tone="ok">{tr("Activo")}</Badge> : <Badge tone="neutral">{tr("Inactivo")}</Badge>}</TD>
              </TR>
            );
          })}
          {!rows.length && (
            <EmptyRow colSpan={colSpan}>
              {products.length ? tr("Ningún producto coincide con la búsqueda.") : canManage ? tr("Aún no hay productos. Crea el primero o impórtalos desde SPS.") : tr("Aún no hay productos en el catálogo.")}
            </EmptyRow>
          )}
        </tbody>
      </Table>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-1 text-sm text-(--ink-muted) print:hidden">
          <Button variant="secondary" size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>{tr("Anterior")}</Button>
          <label className="flex items-center gap-2">
            {tr("Página")}
            <Select aria-label={tr("Página")} className="w-20" value={current} onChange={(e) => setPage(Number(e.target.value))}>
              {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
            </Select>
            de {pages}
          </label>
          <Button variant="secondary" size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>{tr("Siguiente")}</Button>
        </div>
      )}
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
  onClose: () => void;
  onSaved: (row: ProductRow, isNew: boolean) => void;
  onPrice: (row: PriceRow, removed?: boolean) => void;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const [form, setForm] = useState<FormState>(() => (product ? toForm(product) : emptyForm()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const readOnly = !canManage;
  const required = new Set<string>(REQUIRED_BY_TYPE[form.product_type as ProductType] ?? []);
  const set = (k: keyof FormState, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const unitShort = UNIT_SHORT[form.unit_code] ?? form.unit_code.toLowerCase();
  const state = product ? stockState(product, stock?.qty_available) : null;

  const submit = () =>
    start(async () => {
      const r = await saveProduct(product?.id ?? null, { ...form, is_active: form.is_active });
      if (!r.ok) {
        setErrors(r.fields ?? {});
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
            <Button onClick={submit} disabled={pending}>{pending ? "Guardando…" : product ? tr("Guardar cambios") : "Crear producto"}</Button>
          </div>
        ) : (
          <Button variant="secondary" onClick={onClose}>{tr("Cerrar")}</Button>
        )
      }
    >
      <div className="space-y-5">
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
        {!product && <SkuGenerator form={form} codes={skuCodes} errors={errors} disabled={readOnly} onChange={(k, v, name) => setForm((f) => fillFromSku({ ...f, [k]: v }, k, name))} />}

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
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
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
