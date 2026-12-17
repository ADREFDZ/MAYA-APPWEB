"use client";

/**
 * Inventario por material (ADR-067, molde «Lista» ADR-110). Conserva la lógica de «Current Inventory Search» de SPS
 * (materiales que se abren en placas por bloque, bundle o núm. del proveedor; estados de la placa; remanentes),
 * con: pestañas por estado (las pone la página), un solo buscador (material, serie, bloque o lectura del escáner),
 * filtros en píldora, 50 materiales por página, placas como renglones que dicen quién las tiene y hasta cuándo, y
 * selección de varias placas para apartarlas o agregarlas a una cotización.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Badge,
  Button,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  FilterSelect,
  Input,
  PagerFooter,
  SearchInput,
  Select,
  SelectionBar,
  Textarea,
  Thumb,
  cn,
  filterPillClasses,
  usePager,
  useToast,
  type FacetOption,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient } from "@/lib/realtime";
import {
  CONDITION_LABEL,
  CONDITION_TONE,
  PRODUCT_TYPE_LABEL,
  STOCK_KIND_LABEL,
  formatDims,
  formatQty,
  type ProductType,
  type StockKind,
} from "@/lib/erp/inventory";
import { exactSlab, holdEndsSoon, isCurrent, pickable, productMatches, slabMatches, slabQty, slabState, type SlabState } from "@/lib/erp/inventory-search";
import { productImageUrl } from "@/lib/erp/product-image";
import { holdStockUnit } from "./actions";
import type { ProductInfo, StockRow } from "./shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";

type GroupBy = "block" | "bundle" | "supplier_ref";
type Remnants = "todas" | "solo" | "excluir";

const GROUP_LABEL: Record<GroupBy, string> = { block: "Bloque", bundle: "Bundle", supplier_ref: "Núm. proveedor" };
const EMPTY = { type: "", kind: "", origin: "", category: "", thickness: "", finish: "", color: "", minLength: "", minWidth: "", minQty: "" };
type Filters = typeof EMPTY;

const lengthOf = (r: StockRow) => Number(r.length_cm ?? r.pl_length_cm ?? 0);
const widthOf = (r: StockRow) => Number(r.width_cm ?? r.pl_width_cm ?? 0);
const todayMx = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const shortDate = dateFormat({ day: "numeric", month: "short", timeZone: "UTC" });
const fmtShort = (d: string) => shortDate.format(new Date(`${d}T12:00:00Z`)).replace(".", "");
const firstName = (name: string | undefined) => (name ?? "").split(" ")[0] || "—";

function distinct(values: (string | number | null | undefined)[]): string[] {
  return [...new Set(values.filter((v) => v !== null && v !== undefined && v !== "").map(String))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
}

/** Pestaña de la búsqueda de inventario: todas las placas vigentes o solo las de un estado. */
export type InvTab = "todas" | SlabState;
export const tabTest = (tab: InvTab) => (r: StockRow) => isCurrent(r) && (tab === "todas" || slabState(r) === tab);

/** Opciones de un filtro con su conteo (los valores vacíos no cuentan). */
export function facetOf(rows: StockRow[], get: (r: StockRow) => string | number | null | undefined, label: (v: string) => string = (v) => v): FacetOption[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const v = get(r);
    if (v === null || v === undefined || v === "") continue;
    m.set(String(v), (m.get(String(v)) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric: true })).map(([v, n]) => ({ value: v, label: label(v), count: n }));
}

export type MaterialViewProps = {
  rows: StockRow[];
  catalog: ProductInfo[];
  flash: Set<string>;
  onOpen: (id: string) => void;
  onChanged: (id: string) => void;
  userId: string;
  people: Record<string, string>;
  canHold: boolean;
  canQuote: boolean;
  tab: InvTab;
  initialQuery?: string;
  initialType?: string | null;
  initialWarehouse?: string | null;
};

const SLABS_SHOWN = 12;

export function MaterialView({ rows, catalog, flash, onOpen, onChanged, userId, people, canHold, canQuote, tab, initialQuery = "", initialType = null, initialWarehouse = null }: MaterialViewProps) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const [query, setQuery] = useState(initialQuery);
  const [f, setF] = useState<Filters>({ ...EMPTY, type: initialType ?? "" });
  const [location, setLocation] = useState("");
  const [warehouse, setWarehouse] = useState(initialWarehouse ?? "");
  const [remnants, setRemnants] = useState<Remnants>("todas");
  const [groupBy, setGroupBy] = useState<GroupBy>("block");
  const [openProducts, setOpenProducts] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);
  const [panel, setPanel] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const set = (k: keyof Filters, v: string) => setF((s) => ({ ...s, [k]: v }));
  const info = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);
  const today = todayMx();
  const canPick = canHold || canQuote;
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const inTab = useMemo(() => rows.filter(tabTest(tab)), [rows, tab]);

  // Si una placa elegida cambia (otra persona la apartó o asignó) y ya no se puede elegir, sale de la selección.
  useEffect(() => {
    setSelected((cur) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of cur) {
        const r = byId.get(id);
        const p = r ? pickable(r, userId) : null;
        if (p && (p.hold || p.quote)) next.add(id);
        else changed = true;
      }
      return changed ? next : cur;
    });
  }, [byId, userId]);

  const options = useMemo(() => {
    const infos = [...new Set(inTab.map((r) => r.product_id))].map((id) => info.get(id));
    return {
      types: facetOf(inTab, (r) => r.product_type, (v) => tl(PRODUCT_TYPE_LABEL[v as ProductType]) ?? v),
      origins: facetOf(inTab, (r) => info.get(r.product_id)?.origin),
      finishes: facetOf(inTab, (r) => r.finish),
      thicknesses: facetOf(inTab, (r) => (r.thickness_mm === null ? null : Number(r.thickness_mm)), (v) => `${v} mm`),
      locations: facetOf(inTab, (r) => r.location_code),
      warehouses: facetOf(inTab, (r) => r.warehouse_code),
      kinds: distinct(infos.map((p) => p?.stock_kind)),
      categories: distinct(infos.map((p) => p?.category)),
      colors: distinct(infos.map((p) => p?.color)),
    };
  }, [inTab, info, tl]);

  const { materials, slabHits } = useMemo(() => {
    const minLength = Number(f.minLength) || 0;
    const minWidth = Number(f.minWidth) || 0;
    const minQty = Number(f.minQty) || 0;
    const q = query.trim();
    const byProduct = new Map<string, StockRow[]>();
    const hits = new Set<string>();
    for (const r of inTab) {
      const p = info.get(r.product_id);
      if (remnants === "solo" && !r.is_remnant) continue;
      if (remnants === "excluir" && r.is_remnant) continue;
      if (f.type && r.product_type !== f.type) continue;
      if (f.kind && p?.stock_kind !== f.kind) continue;
      if (f.origin && p?.origin !== f.origin) continue;
      if (f.category && p?.category !== f.category) continue;
      if (f.color && p?.color !== f.color) continue;
      if (f.thickness && String(Number(r.thickness_mm)) !== f.thickness) continue;
      if (f.finish && r.finish !== f.finish) continue;
      if (location && r.location_code !== location) continue;
      if (warehouse && r.warehouse_code !== warehouse) continue;
      if (minLength && lengthOf(r) < minLength) continue;
      if (minWidth && widthOf(r) < minWidth) continue;
      if (minQty && slabQty(r) < minQty) continue;
      if (q) {
        // Un solo buscador: si coincide con el material se ven todas sus placas; si coincide con la placa
        // (serie, código, bloque, bundle), solo esas y el material se abre solo.
        const isProduct = productMatches([r.product_name, r.sku, r.material, p?.collection, ...(p?.aliases ?? [])], q);
        const isSlab = slabMatches(r, q);
        if (!isProduct && !isSlab) continue;
        if (isSlab && !isProduct) hits.add(r.id);
      }
      const list = byProduct.get(r.product_id);
      if (list) list.push(r);
      else byProduct.set(r.product_id, [r]);
    }
    const list = [...byProduct.entries()]
      .map(([id, units]) => {
        const by = (s: SlabState) => units.filter((u) => slabState(u) === s);
        const sum = (l: StockRow[]) => l.reduce((t, u) => t + slabQty(u), 0);
        const disp = by("disponible"), apart = by("apartada"), ped = by("pedido"), tran = by("transito");
        return {
          id,
          first: units[0],
          info: info.get(id),
          units,
          disp: { n: disp.length, qty: sum(disp) },
          apart: { n: apart.length, qty: sum(apart) },
          ped: { n: ped.length, qty: sum(ped) },
          tran: { n: tran.length, qty: sum(tran) },
          total: sum(units),
        };
      })
      .sort((a, b) => a.first.product_name.localeCompare(b.first.product_name, "es"));
    return { materials: list, slabHits: hits };
  }, [inTab, info, f, remnants, query, location, warehouse]);

  const filterKey = `${tab}|${query}|${JSON.stringify(f)}|${location}|${warehouse}|${remnants}`;
  const { top, shown, footer } = usePager(materials, filterKey);

  // Lo que coincide por placa abre su material solo (sin cerrar los que la persona abrió).
  const autoOpen = useMemo(() => new Set(materials.filter((m) => m.units.some((u) => slabHits.has(u.id))).map((m) => m.id)), [materials, slabHits]);
  const isOpen = (id: string) => openProducts.has(id) || autoOpen.has(id);

  const totals = useMemo(() => {
    let units = 0, m2 = 0, pieces = 0;
    for (const m of materials) for (const u of m.units) {
      units++;
      if (u.unit_code === "M2") m2 += slabQty(u);
      else pieces += slabQty(u);
    }
    return { units, m2, pieces };
  }, [materials]);

  const toggle = (id: string) => setOpenProducts((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOpen = shown.length > 0 && shown.every((m) => isOpen(m.id));
  const filtering = JSON.stringify(f) !== JSON.stringify(EMPTY) || remnants !== "todas" || query.trim() !== "" || !!location || !!warehouse;
  const extraFilters = [f.kind, f.category, f.color, f.minLength, f.minWidth, f.minQty].filter(Boolean).length + (remnants !== "todas" ? 1 : 0) + (groupBy !== "block" ? 1 : 0);
  const clearAll = () => { setF(EMPTY); setRemnants("todas"); setQuery(""); setLocation(""); setWarehouse(""); };
  const pick = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  const text = (k: keyof Filters, label: string) => (
    <Field label={label} htmlFor={`mf-${k}`}>
      <Input id={`mf-${k}`} value={f[k]} inputMode="decimal" onChange={(e) => set(k, e.target.value)} />
    </Field>
  );

  const filterSelects = (
    <>
      <FilterSelect label={tr("Tipo")} value={f.type} options={options.types} onChange={(v) => set("type", v)} />
      <FilterSelect label={tr("Origen")} value={f.origin} options={options.origins} onChange={(v) => set("origin", v)} />
      <FilterSelect label={tr("Acabado")} value={f.finish} options={options.finishes} onChange={(v) => set("finish", v)} />
      <FilterSelect label={tr("Espesor")} value={f.thickness} options={options.thicknesses} onChange={(v) => set("thickness", v)} />
      <FilterSelect label={tr("Ubicación")} value={location} options={options.locations} onChange={setLocation} />
      {(options.warehouses.length > 1 || warehouse) && <FilterSelect label={tr("Almacén")} value={warehouse} options={options.warehouses} onChange={setWarehouse} />}
    </>
  );
  const moreFields = (
    <>
      <Field label={tr("Agrupar placas por")} htmlFor="mf-group">
        <Select id="mf-group" value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
          {(Object.keys(GROUP_LABEL) as GroupBy[]).map((g) => <option key={g} value={g}>{tl(GROUP_LABEL[g])}</option>)}
        </Select>
      </Field>
      <Field label={tr("Clase")} htmlFor="mf-kind">
        <Select id="mf-kind" value={f.kind} onChange={(e) => set("kind", e.target.value)}>
          <option value="">{tr("Todas")}</option>
          {options.kinds.map((v) => <option key={v} value={v}>{tl(STOCK_KIND_LABEL[v as StockKind]) ?? v}</option>)}
        </Select>
      </Field>
      <Field label={tr("Categoría")} htmlFor="mf-category">
        <Select id="mf-category" value={f.category} onChange={(e) => set("category", e.target.value)}>
          <option value="">{tr("Todas")}</option>
          {options.categories.map((v) => <option key={v} value={v}>{v}</option>)}
        </Select>
      </Field>
      <Field label={tr("Remanentes")} htmlFor="mf-rem">
        <Select id="mf-rem" value={remnants} onChange={(e) => setRemnants(e.target.value as Remnants)}>
          <option value="todas">{tr("Todas las placas")}</option>
          <option value="solo">{tr("Solo remanentes")}</option>
          <option value="excluir">{tr("Sin remanentes")}</option>
        </Select>
      </Field>
      {options.colors.length > 0 && (
        <Field label={tr("Color")} htmlFor="mf-color">
          <Select id="mf-color" value={f.color} onChange={(e) => set("color", e.target.value)}>
            <option value="">{tr("Todos")}</option>
            {options.colors.map((v) => <option key={v} value={v}>{v}</option>)}
          </Select>
        </Field>
      )}
      {text("minLength", tr("Largo ≥ (cm)"))}
      {text("minWidth", tr("Ancho ≥ (cm)"))}
      {text("minQty", tr("Cantidad ≥"))}
    </>
  );
  const activeFilters = [f.type, f.origin, f.finish, f.thickness, location, warehouse].filter(Boolean).length + extraFilters;

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 sm:w-80 sm:flex-none">
            <SearchInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // El lector de códigos escribe el código y manda Enter: si es una sola placa, se abre su ficha.
                if (e.key !== "Enter") return;
                const hit = exactSlab(rows.filter(isCurrent), query);
                if (hit) { e.preventDefault(); onOpen(hit.id); }
              }}
              placeholder={tr("Material, serie, bloque o código…")}
              aria-label={tr("Buscar en inventario")}
            />
          </div>
          <div className="hidden sm:contents">{filterSelects}</div>
          <button type="button" className={cn(filterPillClasses(activeFilters > 0), "sm:hidden")} onClick={() => setPanel(true)} aria-haspopup="dialog">
            <Icon name="filter" className="size-3.5" />
            {activeFilters ? tr("Filtros · {n}", { n: activeFilters }) : tr("Filtros")}
          </button>
          <Button variant={more ? "activePill" : "pill"} size="sm" className="max-sm:hidden" onClick={() => setMore((v) => !v)} aria-expanded={more}>
            {more ? tr("Menos filtros") : extraFilters ? tr("Más filtros · {extraFilters}", { extraFilters: extraFilters }) : tr("+ Más filtros")}
          </Button>
          {filtering && <Button variant="ghost" size="sm" className="max-sm:hidden" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
        {more && <div className="grid gap-3 rounded-(--radius-card) bg-(--surface-subtle) p-4 max-sm:hidden sm:grid-cols-3 lg:grid-cols-6">{moreFields}</div>}
      </div>

      <div className="overflow-hidden rounded-(--radius-card) bg-(--surface) shadow-(--shadow-card)">
        {materials.length > 0 && (
          <div className="hidden grid-cols-[minmax(0,1fr)_7rem_13rem_8rem_2.5rem] items-center gap-4 border-b border-(--border-card) px-4 py-3 text-xs font-medium text-(--ink-muted) md:grid">
            <span>{tr("Material")}</span>
            <span>{tr("Tipo")}</span>
            <span>{tr("Placas")}</span>
            <span className="text-right">{tab === "todas" || tab === "disponible" ? tr("Disponible") : tr("Cantidad")}</span>
            <button type="button" onClick={() => setOpenProducts(allOpen ? new Set() : new Set(shown.map((m) => m.id)))} className="justify-self-end rounded-full p-1 hover:bg-(--surface-subtle) hover:text-(--ink)" aria-label={allOpen ? tr("Contraer todo") : tr("Expandir todo")} title={allOpen ? tr("Contraer todo") : tr("Expandir todo")}>
              <svg className={cn("size-4 transition-transform", allOpen && "rotate-180")} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="m5 8 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>
        )}
        <ul className="divide-y divide-(--border-card)">
          {shown.map((m) => {
            const open = isOpen(m.id);
            const unit = m.first.unit_code;
            const aliases = m.info?.aliases?.filter(Boolean) ?? [];
            const facts = [m.info?.origin, m.first.finish, m.first.thickness_mm ? `${Number(m.first.thickness_mm)} mm` : null].filter(Boolean).join(" · ");
            const isSlab = unit === "M2";
            const count = isSlab ? (m.units.length === 1 ? tr("1 placa") : tr("{n} placas", { n: m.units.length })) : formatQty(m.total, unit);
            const parts = [
              tab !== "apartada" && m.apart.n ? tr("{n} apartadas", { n: m.apart.n }) : null,
              tab !== "pedido" && m.ped.n ? tr("{ped} en pedido", { ped: m.ped.n }) : null,
              tab !== "transito" && m.tran.n ? tr("{tran} en camino", { tran: m.tran.n }) : null,
            ].filter(Boolean).join(" · ");
            const typeText = `${tl(PRODUCT_TYPE_LABEL[m.first.product_type as ProductType]) ?? m.first.product_type}${m.info && m.info.stock_kind !== "existencia" ? ` · ${tl(STOCK_KIND_LABEL[m.info.stock_kind as StockKind]) ?? m.info.stock_kind}` : ""}`;
            const all = showAll.has(m.id) || m.units.some((u) => slabHits.has(u.id));
            const units = all ? m.units : m.units.slice(0, SLABS_SHOWN);
            return (
              <li key={m.id} className={cn(open && "bg-(--surface-subtle)")}>
                <button type="button" onClick={() => toggle(m.id)} aria-expanded={open} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-(--surface-subtle) md:grid-cols-[minmax(0,1fr)_7rem_13rem_8rem_2.5rem] md:gap-4">
                  <span className="contents md:flex md:min-w-0 md:items-center md:gap-3">
                    <Thumb src={productImageUrl(m.info?.image_path)} size={44} className="row-span-2 md:row-auto" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-(--ink)">{m.first.product_name}</span>
                      <span className="block truncate text-xs text-(--ink-muted)"><span className="font-mono">{m.first.sku}</span>{facts ? ` · ${facts}` : ""}</span>
                      {aliases.length > 0 && <span className="block truncate text-xs text-(--ink-muted) max-md:hidden">{tr("También:")} {aliases.join(", ")}</span>}
                      <span className="mt-0.5 block text-xs text-(--ink-muted) md:hidden">
                        <span className="font-medium text-(--ink)">{formatQty(tab === "todas" ? m.disp.qty : m.total, unit)}</span>{isSlab ? ` · ${count}` : ""}{parts ? ` · ${parts}` : ""}
                      </span>
                    </span>
                  </span>
                  <span className="hidden text-table text-(--ink-muted) md:block">{typeText}</span>
                  <span className="hidden min-w-0 text-table md:block">
                    <span className="block">{count}</span>
                    {parts && <span className="block truncate text-xs text-(--ink-muted)">{parts}</span>}
                  </span>
                  <span className="hidden text-right text-table font-medium tabular-nums text-(--ink) md:block">{formatQty(tab === "todas" ? m.disp.qty : m.total, unit)}</span>
                  <svg className={cn("size-4 shrink-0 justify-self-end text-(--ink-muted) transition-transform md:mr-1", open && "rotate-180")} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="m5 8 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                {open && (
                  <div className="px-4 pb-4 md:pl-[4.75rem]">
                    <SlabGroups
                      units={units}
                      groupBy={groupBy}
                      flash={flash}
                      onOpen={onOpen}
                      hits={slabHits}
                      selected={selected}
                      onPick={canPick ? pick : null}
                      userId={userId}
                      people={people}
                      today={today}
                    />
                    {!all && m.units.length > SLABS_SHOWN && (
                      <button type="button" onClick={() => setShowAll((s) => new Set(s).add(m.id))} className="mt-2 rounded-full px-2 py-1 text-xs text-(--ink-muted) underline-offset-2 hover:text-(--ink) hover:underline">
                        {tr("Ver las {n} placas restantes", { n: m.units.length - SLABS_SHOWN })}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!materials.length && (
          <EmptyState
            variant={rows.length ? "search" : "empty"}
            compact
            title={rows.length ? (filtering ? tr("Ningún material coincide. Prueba con menos filtros o busca por serie.") : tr("No hay placas en esta pestaña.")) : tr("Aún no hay inventario registrado.")}
            action={filtering ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined}
          />
        )}
      </div>
      <PagerFooter {...footer}>
        {materials.length > 0 && (
          <span className="tabular-nums">
            {totals.units === 1 ? tr("1 placa o lote") : tr("{n} placas o lotes", { n: totals.units })} · {formatQty(totals.m2, "M2")}{totals.pieces ? ` · ${formatQty(totals.pieces, "PZA")}` : ""}
          </span>
        )}
      </PagerFooter>

      <Drawer open={panel} onClose={() => setPanel(false)} label={tr("Filtros")} title={tr("Filtros")} width="max-w-md"
        footer={<div className="flex justify-between gap-2"><Button variant="ghost" onClick={clearAll}>{tr("Limpiar filtros")}</Button><Button onClick={() => setPanel(false)}>{tr("Ver {n} materiales", { n: materials.length })}</Button></div>}>
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">{filterSelects}</div>
          <div className="grid gap-3 sm:grid-cols-2">{moreFields}</div>
        </div>
      </Drawer>

      <PickActions selected={selected} byId={byId} userId={userId} canHold={canHold} canQuote={canQuote} onClear={() => setSelected(new Set())} onHeld={(ids) => { setSelected((s) => { const n = new Set(s); ids.forEach((id) => n.delete(id)); return n; }); ids.forEach(onChanged); }} />
    </div>
  );
}

/** Barra de lo elegido (apartar o agregar a cotización) con sus diálogos; la usan las vistas por material y por placa. */
export function PickActions({ selected, byId, userId, canHold, canQuote, onClear, onHeld }: { selected: Set<string>; byId: Map<string, StockRow>; userId: string; canHold: boolean; canQuote: boolean; onClear: () => void; onHeld: (ids: string[]) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const [holding, setHolding] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const sel = [...selected].map((id) => byId.get(id)).filter(Boolean) as StockRow[];
  const selHold = sel.filter((r) => pickable(r, userId).hold);
  const selQuote = sel.filter((r) => pickable(r, userId).quote);
  const selQty = sel.reduce((t, r) => t + (r.unit_code === "M2" ? slabQty(r) : 0), 0);
  return (
    <>
      {selected.size > 0 && (
        <SelectionBar summary={`${selected.size === 1 ? tr("1 placa") : tr("{n} placas", { n: selected.size })}${selQty ? ` · ${formatQty(selQty, "M2")}` : ""}`} onClear={onClear}>
          {canHold && (
            <button
              type="button"
              disabled={!selHold.length}
              title={selHold.length < selected.size ? tr("Solo se apartan las disponibles") : undefined}
              onClick={() => setHolding(true)}
              className="h-8 rounded-full border border-white/40 px-4 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-40"
            >
              {selHold.length && selHold.length < selected.size ? tr("Apartar {n}", { n: selHold.length }) : tr("Apartar")}
            </button>
          )}
          {canQuote && (
            <button
              type="button"
              disabled={!selQuote.length}
              onClick={() => setQuoting(true)}
              className="h-8 rounded-full bg-white px-4 text-xs font-medium text-(--maya-neutral-black) hover:opacity-90 disabled:opacity-40"
            >
              {tr("Agregar a cotización")}
            </button>
          )}
        </SelectionBar>
      )}
      {holding && (
        <HoldDialog
          units={selHold}
          onClose={() => setHolding(false)}
          onDone={(ids) => {
            setHolding(false);
            onHeld(ids);
          }}
        />
      )}
      {quoting && <QuotePickDialog units={selQuote} onClose={() => setQuoting(false)} />}
    </>
  );
}

function SlabGroups({
  units,
  groupBy,
  flash,
  onOpen,
  hits,
  selected,
  onPick,
  userId,
  people,
  today,
}: {
  units: StockRow[];
  groupBy: GroupBy;
  flash: Set<string>;
  onOpen: (id: string) => void;
  hits: Set<string>;
  selected: Set<string>;
  onPick: ((id: string, on: boolean) => void) | null;
  userId: string;
  people: Record<string, string>;
  today: string;
}) {
  const tr = useTr(ERP_INVENTORY);
  const tl = useTrLoose(ERP_LABELS);
  const groups = useMemo(() => {
    const map = new Map<string, StockRow[]>();
    for (const u of units) {
      const key = (u[groupBy] ?? "").trim() || "—";
      const list = map.get(key);
      if (list) list.push(u);
      else map.set(key, [u]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b, "es", { numeric: true }))
      .map(([key, list]) => ({ key, list: [...list].sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true })) }));
  }, [units, groupBy]);

  return (
    <div className="overflow-hidden rounded-xl bg-(--surface) shadow-[inset_0_0_0_1px_var(--border-card)]">
      {groups.map((g, i) => {
        const withDims = g.list.filter((u) => lengthOf(u) > 0 && widthOf(u) > 0);
        const avg = withDims.length > 1 ? tr("prom. {l} × {w} cm", { l: Math.round(withDims.reduce((t, u) => t + lengthOf(u), 0) / withDims.length), w: Math.round(withDims.reduce((t, u) => t + widthOf(u), 0) / withDims.length) }) : null;
        const total = g.list.reduce((t, u) => t + slabQty(u), 0);
        const free = g.list.filter((u) => pickable(u, userId).hold);
        const allFree = free.length > 0 && free.every((u) => selected.has(u.id));
        return (
          <section key={g.key} aria-label={`${tl(GROUP_LABEL[groupBy])} ${g.key}`} className={cn(i > 0 && "border-t border-(--border-card)")}>
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-(--surface-canvas) px-3 py-1.5 text-xs">
              <span className="font-medium text-(--ink)">{tl(GROUP_LABEL[groupBy])} {g.key}</span>
              <span className="text-(--ink-muted) tabular-nums">{g.list.length === 1 ? tr("1 placa") : tr("{n} placas", { n: g.list.length })} · {formatQty(total, g.list[0].unit_code)}{avg ? ` · ${avg}` : ""}</span>
              {onPick && free.length > 1 && (
                <button type="button" className="ml-auto text-(--ink-muted) underline-offset-2 hover:text-(--ink) hover:underline" onClick={() => free.forEach((u) => onPick(u.id, !allFree))}>
                  {allFree ? tr("Quitar disponibles") : tr("Elegir las {free} disponibles", { free: free.length })}
                </button>
              )}
            </header>
            <ul className="divide-y divide-(--border-card)">
              {g.list.map((u) => (
                <SlabRow
                  key={u.id}
                  row={u}
                  flash={flash.has(u.id)}
                  hit={hits.has(u.id)}
                  selected={selected.has(u.id)}
                  onPick={onPick && (pickable(u, userId).hold || pickable(u, userId).quote) ? (on) => onPick(u.id, on) : onPick ? undefined : null}
                  onOpen={() => onOpen(u.id)}
                  userId={userId}
                  people={people}
                  today={today}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Renglón de placa: serie, medidas, cantidad, ubicación y quién la tiene y hasta cuándo. Clic = ficha; casilla =
 * elegir (undefined: no se puede elegir pero se deja el espacio; null: nadie elige en esta vista).
 */
function SlabRow({
  row: u,
  flash,
  hit,
  selected,
  onPick,
  onOpen,
  userId,
  people,
  today,
}: {
  row: StockRow;
  flash: boolean;
  hit: boolean;
  selected: boolean;
  onPick: ((on: boolean) => void) | null | undefined;
  onOpen: () => void;
  userId: string;
  people: Record<string, string>;
  today: string;
}) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const state = slabState(u);
  const dims = lengthOf(u) > 0 && widthOf(u) > 0 ? formatDims(lengthOf(u), widthOf(u)) : null;
  return (
    <li className={cn("relative flex items-center gap-3 px-3 py-2.5 text-table", selected && "bg-(--surface-subtle)", hit && !selected && "bg-info/5", flash && "maya-row-flash")}>
      {onPick !== null && (
        <span className="relative z-10 flex size-4 shrink-0">
          {onPick && (
            <input type="checkbox" checked={selected} onChange={(e) => onPick(e.target.checked)} aria-label={tr("Elegir placa {serial}", { serial: u.serial })} className="size-4 cursor-pointer accent-(--maya-neutral-black)" />
          )}
        </span>
      )}
      <button type="button" onClick={onOpen} className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-left after:absolute after:inset-0 sm:grid-cols-[7rem_minmax(0,1fr)_6rem_5rem_minmax(0,14rem)]" aria-label={tr("Abrir ficha de la placa {serial}", { serial: u.serial })}>
        <span className="font-mono text-xs font-medium text-(--ink)">{u.serial}</span>
        <span className="truncate text-(--ink-muted) max-sm:col-span-2 max-sm:row-start-2">{[dims, u.barcode, u.supplier_ref && tr("Prov. {ref}", { ref: u.supplier_ref })].filter(Boolean).join(" · ") || "—"}</span>
        <span className="text-right tabular-nums text-(--ink) max-sm:col-start-2 max-sm:row-start-1">{formatQty(slabQty(u), u.unit_code)}</span>
        <span className="truncate text-(--ink-muted) max-sm:hidden">{u.location_code ?? "—"}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-1 max-sm:col-span-2">
          <StatePill row={u} state={state} userId={userId} people={people} today={today} />
          {u.condition_status !== "buena" && !(state === "transito" && u.condition_status === "pendiente_inspeccion") && (
            <Badge tone={CONDITION_TONE[u.condition_status]} className="px-2 py-0 text-xs">{tl(CONDITION_LABEL[u.condition_status])}</Badge>
          )}
          {u.is_remnant && <Badge tone="neutral" className="px-2 py-0 text-xs">{tr("Remanente")}</Badge>}
        </span>
      </button>
    </li>
  );
}

function StatePill({ row: u, state, userId, people, today }: { row: StockRow; state: SlabState; userId: string; people: Record<string, string>; today: string }) {
  const tr = useTr(ERP_INVENTORY);
  const cls = "px-2 py-0 text-xs max-w-full truncate";
  if (state === "transito") return <Badge tone="info" className={cls}>{tr("En tránsito")}</Badge>;
  if (state === "apartada") {
    const who = u.hold_by === userId ? tr("tú") : firstName(u.hold_by ? people[u.hold_by] : undefined);
    return <Badge tone="warning" className={cls} title={tr("Apartada para {hold_customer}", { hold_customer: u.hold_customer ?? "—" })}>Apartada · {u.hold_customer ?? "—"} · {who}</Badge>;
  }
  if (state === "pedido") {
    const soon = holdEndsSoon(u, today);
    const until = u.alloc_order_status === "por_confirmar" && u.alloc_hold_until ? ` · ${fmtShort(u.alloc_hold_until)}` : "";
    return <Badge tone={soon ? "warning" : "info"} className={cls}>Pedido {u.alloc_order_folio ?? ""}{until}</Badge>;
  }
  return <Badge tone="ok" className={cls}>{tr("Disponible")}</Badge>;
}

/** Apartar varias placas para el mismo cliente (Hold de SPS). Una por una; si alguna falla, se dice cuál. */
function HoldDialog({ units, onClose, onDone }: { units: StockRow[]; onClose: () => void; onDone: (ids: string[]) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [v, setV] = useState({ customer_name: "", project: "", notes: "" });
  const qty = units.reduce((t, r) => t + slabQty(r), 0);
  const save = () =>
    start(async () => {
      const done: string[] = [];
      const failed: string[] = [];
      for (const u of units) {
        const r = await holdStockUnit(u.id, { customer_name: v.customer_name, project: v.project || undefined, notes: v.notes || undefined });
        if (r.ok) done.push(u.id);
        else failed.push(`${u.serial}: ${r.error}`);
      }
      if (done.length) toast.ok(tr("{done} {apartadas} para {trim}", { done: done.length, apartadas: done.length === 1 ? "placa apartada" : "placas apartadas", trim: v.customer_name.trim() }));
      if (failed.length) toast.error(failed.slice(0, 3).join(" · "));
      onDone(done);
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Apartar ${units.length} ${units.length === 1 ? "placa" : "placas"}`}
      description={tr("{M2} · {slice}{units}. El apartado no vence: queda hasta que tú o Gerencia lo liberen.", { M2: formatQty(qty, units[0]?.unit_code ?? "M2"), slice: units.map((u) => u.serial).slice(0, 6).join(", "), units: units.length > 6 ? "…" : "" })}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || !v.customer_name.trim()} onClick={save}>{pending ? "Apartando…" : "Apartar"}</Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Cliente")} htmlFor="h-customer"><Input id="h-customer" autoFocus maxLength={200} value={v.customer_name} onChange={(e) => setV((s) => ({ ...s, customer_name: e.target.value }))} /></Field>
        <Field label={tr("Proyecto (opcional)")} htmlFor="h-project"><Input id="h-project" maxLength={200} value={v.project} onChange={(e) => setV((s) => ({ ...s, project: e.target.value }))} /></Field>
        <div className="sm:col-span-2"><Field label={tr("Notas (opcional)")} htmlFor="h-notes"><Textarea id="h-notes" rows={2} maxLength={1000} value={v.notes} onChange={(e) => setV((s) => ({ ...s, notes: e.target.value }))} /></Field></div>
      </div>
    </Dialog>
  );
}

type QuotePick = { id: string; folio: string; status: string; updated_at: string; accounts: { trade_name: string | null; legal_name: string } | null; deals: { code: string; name: string } | null };
const QUOTE_STATUS: Record<string, string> = { borrador: "Borrador", por_aprobar: "Por aprobar", aprobada: "Lista para enviar" };

/**
 * Agregar las placas elegidas a una cotización abierta: abre la cotización con las placas ya puestas en sus líneas
 * (sin guardar), para revisar precio y cantidades antes de guardar.
 */
function QuotePickDialog({ units, onClose }: { units: StockRow[]; onClose: () => void }) {
  const tr = useTr(ERP_INVENTORY);
  const router = useRouter();
  const [quotes, setQuotes] = useState<QuotePick[] | null>(null);
  const [q, setQ] = useState("");
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    realtimeClient()
      .from("quotes")
      .select("id, folio, status, updated_at, accounts(trade_name, legal_name), deals(code, name)")
      .in("status", ["borrador", "por_aprobar", "aprobada"])
      .order("updated_at", { ascending: false })
      .limit(50)
      .then(({ data }) => setQuotes((data ?? []) as unknown as QuotePick[]));
  }, []);
  const materials = [...new Set(units.map((u) => u.product_name))];
  const t = q.trim().toLowerCase();
  const list = (quotes ?? []).filter((x) => !t || [x.folio, x.accounts?.trade_name, x.accounts?.legal_name, x.deals?.code, x.deals?.name].some((v) => v?.toLowerCase().includes(t)));
  const go = (id: string) => router.push(`/erp/sales/cotizaciones/${id}?placas=${units.map((u) => u.id).join(",")}`);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Agregar {units} {placas} a una cotización", { units: units.length, placas: units.length === 1 ? "placa" : "placas" })}
      description={tr("{materials}. Se abre la cotización con las placas en su línea; revisa y guarda. Para una cotización nueva, créala desde el deal.", { materials: materials.join(", ") })}
      footer={<div className="flex justify-end"><Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button></div>}
    >
      <div className="space-y-3">
        <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Folio, cliente o deal…")} aria-label={tr("Buscar cotización")} />
        {quotes === null ? (
          <p className="text-sm text-(--ink-muted)">{tr("Cargando cotizaciones…")}</p>
        ) : !list.length ? (
          <p className="text-sm text-(--ink-muted)">{quotes.length ? tr("Ninguna cotización coincide.") : tr("No tienes cotizaciones abiertas. Crea una desde el deal y vuelve a elegir las placas.")}</p>
        ) : (
          <ul className="max-h-80 divide-y divide-(--border-card) overflow-y-auto rounded-xl border border-(--border-card)">
            {list.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => go(x.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-(--surface-subtle)">
                  <span className="font-mono text-xs font-medium">{x.folio}</span>
                  <span className="min-w-0 flex-1 truncate">{x.accounts?.trade_name || x.accounts?.legal_name || "—"}{x.deals ? <span className="text-(--ink-muted)"> · {x.deals.code} {x.deals.name}</span> : null}</span>
                  <Badge tone={x.status === "borrador" ? "neutral" : "info"} className="px-2 py-0 text-xs">{QUOTE_STATUS[x.status] ?? x.status}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
