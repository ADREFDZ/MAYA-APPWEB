"use client";

/**
 * Inventario por material (rediseño UX-1, ADR-067). Conserva la lógica de «Current Inventory Search» de SPS
 * (materiales que se abren en placas por bloque, bundle o núm. del proveedor; estados de la placa; remanentes),
 * con: tarjetas de estado que filtran, un solo buscador (material, serie, bloque o lectura del escáner), foto y
 * barra de existencias por material, placas como tarjetas que dicen quién las tiene y hasta cuándo, y selección
 * de varias placas para apartarlas o agregarlas a una cotización.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Badge,
  Button,
  Dialog,
  Field,
  Input,
  SearchInput,
  SegmentBar,
  Select,
  SelectionBar,
  StatFilter,
  Textarea,
  cn,
  useToast,
} from "@/components/ui";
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
import { exactSlab, holdEndsSoon, isCurrent, isTransit, pickable, productMatches, slabMatches, slabQty, slabState, stateCounts, type SlabState } from "@/lib/erp/inventory-search";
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
  initialQuery?: string;
};

export function MaterialView({ rows, catalog, flash, onOpen, onChanged, userId, people, canHold, canQuote, initialQuery = "" }: MaterialViewProps) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const [query, setQuery] = useState(initialQuery);
  const [f, setF] = useState<Filters>(EMPTY);
  const [states, setStates] = useState<Set<SlabState>>(new Set());
  const [remnants, setRemnants] = useState<Remnants>("todas");
  const [groupBy, setGroupBy] = useState<GroupBy>("block");
  const [openProducts, setOpenProducts] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [holding, setHolding] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const set = (k: keyof Filters, v: string) => setF((s) => ({ ...s, [k]: v }));
  const info = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);
  const today = todayMx();
  const canPick = canHold || canQuote;

  const counts = useMemo(() => stateCounts(rows, userId, today), [rows, userId, today]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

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
    const infos = [...new Set(rows.map((r) => r.product_id))].map((id) => info.get(id));
    return {
      types: distinct(rows.map((r) => r.product_type)),
      kinds: distinct(infos.map((p) => p?.stock_kind)),
      origins: distinct(infos.map((p) => p?.origin)),
      categories: distinct(infos.map((p) => p?.category)),
      colors: distinct(infos.map((p) => p?.color)),
      thicknesses: distinct(rows.map((r) => (r.thickness_mm === null ? null : Number(r.thickness_mm)))),
      finishes: distinct(rows.map((r) => r.finish)),
    };
  }, [rows, info]);

  const { materials, slabHits } = useMemo(() => {
    const minLength = Number(f.minLength) || 0;
    const minWidth = Number(f.minWidth) || 0;
    const minQty = Number(f.minQty) || 0;
    const q = query.trim();
    const byProduct = new Map<string, StockRow[]>();
    const hits = new Set<string>();
    for (const r of rows) {
      if (!isCurrent(r)) continue;
      const p = info.get(r.product_id);
      if (states.size && !states.has(slabState(r))) continue;
      if (remnants === "solo" && !r.is_remnant) continue;
      if (remnants === "excluir" && r.is_remnant) continue;
      if (f.type && r.product_type !== f.type) continue;
      if (f.kind && p?.stock_kind !== f.kind) continue;
      if (f.origin && p?.origin !== f.origin) continue;
      if (f.category && p?.category !== f.category) continue;
      if (f.color && p?.color !== f.color) continue;
      if (f.thickness && String(Number(r.thickness_mm)) !== f.thickness) continue;
      if (f.finish && r.finish !== f.finish) continue;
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
  }, [rows, info, f, states, remnants, query]);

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
  const toggleState = (st: SlabState) => setStates((cur) => { const n = new Set(cur); if (n.has(st)) n.delete(st); else n.add(st); return n; });
  const allOpen = materials.length > 0 && materials.every((m) => isOpen(m.id));
  const filtering = JSON.stringify(f) !== JSON.stringify(EMPTY) || states.size > 0 || remnants !== "todas" || query.trim() !== "";
  const extraFilters = [f.kind, f.category, f.color, f.minLength, f.minWidth, f.minQty].filter(Boolean).length + (remnants !== "todas" ? 1 : 0) + (groupBy !== "block" ? 1 : 0);

  const pick = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const sel = [...selected].map((id) => byId.get(id)).filter(Boolean) as StockRow[];
  const selHold = sel.filter((r) => pickable(r, userId).hold);
  const selQuote = sel.filter((r) => pickable(r, userId).quote);
  const selQty = sel.reduce((t, r) => t + (r.unit_code === "M2" ? slabQty(r) : 0), 0);

  const select = (k: keyof Filters, label: string, values: string[], render: (v: string) => string = (v) => v) => (
    <Select aria-label={label} value={f[k]} onChange={(e) => set(k, e.target.value)} className={cn("h-9 w-auto min-w-[8.5rem] rounded-full text-xs", f[k] && "border-(--ink)/40 font-medium")}>
      <option value="">{label}</option>
      {values.map((v) => <option key={v} value={v}>{render(v)}</option>)}
    </Select>
  );
  const text = (k: keyof Filters, label: string) => (
    <Field label={label} htmlFor={`mf-${k}`}>
      <Input id={`mf-${k}`} value={f[k]} inputMode="decimal" onChange={(e) => set(k, e.target.value)} />
    </Field>
  );

  return (
    <div className="space-y-4">
      {/* Tarjetas de estado: también son el filtro de estado (como «Slab Status» de SPS). */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatFilter tone="ok" label={tr("Disponibles")} value={counts.disponible.n} hint={formatQty(counts.disponible.m2, "M2")} active={states.has("disponible")} onClick={() => toggleState("disponible")} />
        <StatFilter tone="warning" label={tr("Apartadas")} value={counts.apartada.n} hint={counts.apartada.mine ? `${counts.apartada.mine} tuyas` : "Sin vencimiento"} active={states.has("apartada")} onClick={() => toggleState("apartada")} />
        <StatFilter tone="info" label={tr("En pedido")} value={counts.pedido.n} hint={counts.pedido.soon ? `${counts.pedido.soon} vencen pronto` : counts.pedido.pending ? tr("{pending} por confirmar", { pending: counts.pedido.pending }) : "Todas confirmadas"} active={states.has("pedido")} onClick={() => toggleState("pedido")} />
        <StatFilter tone="neutral" label={tr("En tránsito")} value={counts.transito.n} hint={counts.transito.n ? formatQty(counts.transito.m2, "M2") : tr("Nada en camino")} active={states.has("transito")} onClick={() => toggleState("transito")} />
      </div>

      <div className="space-y-3">
        <SearchInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // El lector de códigos escribe el código y manda Enter: si es una sola placa, se abre su ficha.
            if (e.key !== "Enter") return;
            const hit = exactSlab(rows.filter(isCurrent), query);
            if (hit) { e.preventDefault(); onOpen(hit.id); }
          }}
          placeholder={tr("Material, serie, bloque o escanea el código…")}
          aria-label={tr("Buscar en inventario")}
        />
        <div className="flex flex-wrap items-center gap-2">
          {select("type", "Tipo", options.types, (v) => tl(PRODUCT_TYPE_LABEL[v as ProductType]) ?? v)}
          {select("origin", "Origen", options.origins)}
          {select("thickness", "Espesor", options.thicknesses, (v) => `${v} mm`)}
          {select("finish", "Acabado", options.finishes)}
          <Button variant={more ? "activePill" : "pill"} size="sm" onClick={() => setMore((v) => !v)} aria-expanded={more}>
            {more ? "Menos filtros" : extraFilters ? tr("Más filtros · {extraFilters}", { extraFilters: extraFilters }) : tr("+ Más filtros")}
          </Button>
          {filtering && <Button variant="ghost" size="sm" onClick={() => { setF(EMPTY); setStates(new Set()); setRemnants("todas"); setQuery(""); }}>{tr("Limpiar")}</Button>}
          <p className="ml-auto text-xs text-(--ink-muted) tabular-nums">
            {materials.length} {materials.length === 1 ? "material" : "materiales"} · {totals.units} {totals.units === 1 ? "placa o lote" : "placas o lotes"} · {formatQty(totals.m2, "M2")}
            {totals.pieces ? ` · ${formatQty(totals.pieces, "PZA")}` : ""}
          </p>
        </div>
        {more && (
          <div className="grid gap-3 rounded-(--radius-card) bg-(--surface-subtle) p-4 sm:grid-cols-3 lg:grid-cols-6">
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
            {text("minLength", "Largo ≥ (cm)")}
            {text("minWidth", "Ancho ≥ (cm)")}
            {text("minQty", "Cantidad ≥")}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled={!materials.length} onClick={() => setOpenProducts(allOpen ? new Set() : new Set(materials.map((m) => m.id)))}>
          {allOpen ? "Contraer todo" : "Expandir todo"}
        </Button>
        {canPick && <span className="text-xs text-(--ink-muted)">Abre un material y marca placas para apartarlas{canQuote ? " o cotizarlas" : ""}.</span>}
      </div>

      <ul className="divide-y divide-(--border-card) overflow-hidden rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
        {materials.map((m) => {
          const open = isOpen(m.id);
          const unit = m.first.unit_code;
          const photo = productImageUrl(m.info?.image_path);
          const aliases = m.info?.aliases?.filter(Boolean) ?? [];
          const facts = [m.first.sku, m.info?.origin, m.first.finish, m.first.thickness_mm ? `${Number(m.first.thickness_mm)} mm` : null].filter(Boolean).join(" · ");
          const parts = [
            m.disp.n && `${m.disp.n} ${m.disp.n === 1 ? "disponible" : "disponibles"}`,
            m.apart.n && `${m.apart.n} ${m.apart.n === 1 ? "apartada" : "apartadas"}`,
            m.ped.n && tr("{ped} en pedido", { ped: m.ped.n }),
            m.tran.n && tr("{tran} en tránsito", { tran: m.tran.n }),
          ].filter(Boolean).join(" · ");
          return (
            <li key={m.id}>
              <button type="button" onClick={() => toggle(m.id)} aria-expanded={open} className={cn("flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-(--surface-subtle)", open && "bg-(--surface-subtle)")}>
                <span className="relative size-14 shrink-0 overflow-hidden rounded-xl bg-(--surface-subtle)">
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photo} alt="" loading="lazy" className="size-full object-cover" />
                  ) : (
                    <svg className="absolute inset-0 m-auto size-5 text-(--ink-muted)" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="m4 16 4.5-4.5 3.5 3.5 2.5-2.5L20 18" /></svg>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-(--ink)">{m.first.product_name}</span>
                    <span className="text-xs text-(--ink-muted)">{tl(PRODUCT_TYPE_LABEL[m.first.product_type as ProductType]) ?? m.first.product_type}{m.info && m.info.stock_kind !== "existencia" ? ` · ${tl(STOCK_KIND_LABEL[m.info.stock_kind as StockKind]) ?? m.info.stock_kind}` : ""}</span>
                  </span>
                  <span className="block truncate font-mono text-[11px] text-(--ink-muted)">{facts}</span>
                  {aliases.length > 0 && <span className="block truncate text-[11px] text-(--ink-muted)">También: {aliases.join(", ")}</span>}
                  <SegmentBar
                    className="mt-2 max-w-md"
                    segments={[
                      { value: m.disp.n, tone: "ok", label: "disponibles" },
                      { value: m.apart.n, tone: "warning", label: "apartadas" },
                      { value: m.ped.n, tone: "info", label: tr("en pedido") },
                      { value: m.tran.n, tone: "neutral", label: tr("en tránsito") },
                    ]}
                  />
                  <span className="mt-1 block text-xs text-(--ink-muted)">{parts} — <span className="tabular-nums">{formatQty(m.total, unit)}</span></span>
                </span>
                <span className="hidden text-right sm:block">
                  <span className="block text-lg font-medium tabular-nums text-(--ink)">{formatQty(m.disp.qty, unit)}</span>
                  <span className="block text-[11px] text-(--ink-muted)">disponible</span>
                </span>
                <svg className={cn("size-4 shrink-0 text-(--ink-muted) transition-transform", open && "rotate-180")} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="m5 8 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              {open && (
                <div className="bg-(--surface-subtle) px-4 pb-4">
                  <SlabGroups
                    units={m.units}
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
                </div>
              )}
            </li>
          );
        })}
        {!materials.length && (
          <li className="px-4 py-12 text-center text-sm text-(--ink-muted)">
            {rows.length ? (filtering ? tr("Ningún material coincide. Prueba con menos filtros o busca por serie.") : tr("No hay placas con existencia.")) : tr("Aún no hay inventario registrado.")}
          </li>
        )}
      </ul>

      {selected.size > 0 && (
        <SelectionBar summary={`${selected.size} ${selected.size === 1 ? "placa" : "placas"}${selQty ? ` · ${formatQty(selQty, "M2")}` : ""}`} onClear={() => setSelected(new Set())}>
          {canHold && (
            <button
              type="button"
              disabled={!selHold.length}
              title={selHold.length < selected.size ? tr("Solo se apartan las disponibles") : undefined}
              onClick={() => setHolding(true)}
              className="h-8 rounded-full border border-white/40 px-4 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-40"
            >
              Apartar{selHold.length && selHold.length < selected.size ? ` ${selHold.length}` : ""}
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
            setSelected((s) => { const n = new Set(s); ids.forEach((id) => n.delete(id)); return n; });
            ids.forEach(onChanged);
          }}
        />
      )}
      {quoting && <QuotePickDialog units={selQuote} onClose={() => setQuoting(false)} />}
    </div>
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
    <div className="space-y-4 pt-1">
      {groups.map((g) => {
        const withDims = g.list.filter((u) => lengthOf(u) > 0 && widthOf(u) > 0);
        const avg = withDims.length ? `prom. ${Math.round(withDims.reduce((t, u) => t + lengthOf(u), 0) / withDims.length)} × ${Math.round(withDims.reduce((t, u) => t + widthOf(u), 0) / withDims.length)} cm` : null;
        const total = g.list.reduce((t, u) => t + slabQty(u), 0);
        const free = g.list.filter((u) => pickable(u, userId).hold);
        const allFree = free.length > 0 && free.every((u) => selected.has(u.id));
        return (
          <section key={g.key} aria-label={`${tl(GROUP_LABEL[groupBy])} ${g.key}`}>
            <header className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
              <span className="font-medium text-(--ink)">{tl(GROUP_LABEL[groupBy])} {g.key}</span>
              <span className="text-(--ink-muted) tabular-nums">{g.list.length} {g.list.length === 1 ? "placa" : "placas"} · {formatQty(total, g.list[0].unit_code)}{avg ? ` · ${avg}` : ""}</span>
              {onPick && free.length > 1 && (
                <button type="button" className="ml-auto text-(--ink-muted) underline-offset-2 hover:text-(--ink) hover:underline" onClick={() => free.forEach((u) => onPick(u.id, !allFree))}>
                  {allFree ? "Quitar disponibles" : tr("Elegir las {free} disponibles", { free: free.length })}
                </button>
              )}
            </header>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {g.list.map((u) => (
                <SlabCard
                  key={u.id}
                  row={u}
                  flash={flash.has(u.id)}
                  hit={hits.has(u.id)}
                  selected={selected.has(u.id)}
                  onPick={onPick && (pickable(u, userId).hold || pickable(u, userId).quote) ? (on) => onPick(u.id, on) : null}
                  onOpen={() => onOpen(u.id)}
                  userId={userId}
                  people={people}
                  today={today}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Tarjeta de placa: medidas, cantidad y quién la tiene y hasta cuándo. Clic = ficha; casilla = elegir. */
function SlabCard({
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
  onPick: ((on: boolean) => void) | null;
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
    <div
      className={cn(
        "group relative flex gap-3 rounded-xl border bg-(--surface) p-3 transition-[border-color,box-shadow]",
        selected ? "border-(--ink) ring-1 ring-(--ink)" : "border-(--border-card) hover:border-(--ink)/25",
        hit && !selected && "ring-2 ring-info/40",
        flash && "maya-row-flash",
      )}
    >
      {onPick && (
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onPick(e.target.checked)}
          aria-label={`Elegir placa ${u.serial}`}
          className="mt-0.5 size-4 shrink-0 cursor-pointer accent-(--maya-neutral-black)"
        />
      )}
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left" aria-label={tr("Abrir ficha de la placa {serial}", { serial: u.serial })}>
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-sm font-medium text-(--ink)">{u.serial}</span>
          <span className="text-sm tabular-nums text-(--ink)">{formatQty(slabQty(u), u.unit_code)}</span>
        </span>
        <span className="block truncate text-[11px] text-(--ink-muted)">{[dims, u.barcode, u.supplier_ref && `Prov. ${u.supplier_ref}`].filter(Boolean).join(" · ") || "—"}</span>
        <span className="mt-2 flex flex-wrap items-center gap-1">
          <StatePill row={u} state={state} userId={userId} people={people} today={today} />
          {u.condition_status !== "buena" && !(state === "transito" && u.condition_status === "pendiente_inspeccion") && (
            <Badge tone={CONDITION_TONE[u.condition_status]} className="px-2 py-0 text-[10px]">{tl(CONDITION_LABEL[u.condition_status])}</Badge>
          )}
          {u.is_remnant && <Badge tone="neutral" className="px-2 py-0 text-[10px]">{tr("Remanente")}</Badge>}
        </span>
      </button>
    </div>
  );
}

function StatePill({ row: u, state, userId, people, today }: { row: StockRow; state: SlabState; userId: string; people: Record<string, string>; today: string }) {
  const tr = useTr(ERP_INVENTORY);
  const cls = "px-2 py-0 text-[10px] max-w-full truncate";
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
                  <Badge tone={x.status === "borrador" ? "neutral" : "info"} className="px-2 py-0 text-[10px]">{QUOTE_STATUS[x.status] ?? x.status}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
