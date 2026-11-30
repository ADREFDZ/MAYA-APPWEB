"use client";

/**
 * Inventario por material, con la misma lógica que «Current Inventory Search» de SPS:
 * filtros de producto y de placa, estado de la placa, remanentes, y cada material con «En existencia» contra
 * «Disponible». Al abrir un material se ven sus placas agrupadas por bloque, bundle o número del proveedor.
 */
import { Fragment, useMemo, useState } from "react";
import { Badge, Button, Field, Input, Select, cn } from "@/components/ui";
import {
  CONDITION_LABEL,
  CONDITION_TONE,
  PRODUCT_TYPE_LABEL,
  STOCK_KIND_LABEL,
  STOCK_STATUS_LABEL,
  STOCK_STATUS_TONE,
  formatDims,
  formatQty,
  type ProductType,
  type StockKind,
} from "@/lib/erp/inventory";
import type { ProductInfo, StockRow } from "./shared";

type GroupBy = "block" | "bundle" | "supplier_ref";
type SlabState = "existencia" | "apartada" | "pedido" | "transito";
type Remnants = "todas" | "solo" | "excluir";

const GROUP_LABEL: Record<GroupBy, string> = { block: "Bloque", bundle: "Bundle", supplier_ref: "Núm. proveedor" };
const SLAB_STATES: { value: SlabState; label: string }[] = [
  { value: "existencia", label: "En existencia" },
  { value: "apartada", label: "Apartada" },
  { value: "pedido", label: "En pedido" },
  { value: "transito", label: "En tránsito" },
];

const EMPTY = { text: "", type: "", kind: "", origin: "", category: "", thickness: "", finish: "", color: "", serial: "", block: "", bundle: "", supp: "", bin: "", barcode: "", minLength: "", minWidth: "", minQty: "" };
type Filters = typeof EMPTY;

const has = (value: string | null | undefined, q: string) => !q || (value ?? "").toLowerCase().includes(q.trim().toLowerCase());
const isTransit = (r: StockRow) => r.logistics_status === "en_transito";
const qtyOf = (r: StockRow) => Number((isTransit(r) ? r.pl_qty : r.qty_on_hand) ?? 0);
const lengthOf = (r: StockRow) => Number(r.length_cm ?? r.pl_length_cm ?? 0);
const widthOf = (r: StockRow) => Number(r.width_cm ?? r.pl_width_cm ?? 0);

function slabState(r: StockRow): SlabState {
  if (isTransit(r)) return "transito";
  if (r.status === "apartada") return "apartada";
  if (r.status === "asignada") return "pedido";
  return "existencia";
}

function distinct(values: (string | number | null | undefined)[]): string[] {
  return [...new Set(values.filter((v) => v !== null && v !== undefined && v !== "").map(String))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
}

export function MaterialView({
  rows,
  catalog,
  flash,
  onOpen,
}: {
  rows: StockRow[];
  catalog: ProductInfo[];
  flash: Set<string>;
  onOpen: (id: string) => void;
}) {
  const [f, setF] = useState<Filters>(EMPTY);
  const [states, setStates] = useState<Set<SlabState>>(new Set());
  const [remnants, setRemnants] = useState<Remnants>("todas");
  const [groupBy, setGroupBy] = useState<GroupBy>("block");
  const [openProducts, setOpenProducts] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);
  const set = (k: keyof Filters, v: string) => setF((s) => ({ ...s, [k]: v }));
  const info = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);

  // Opciones de los filtros: solo lo que existe en el inventario cargado.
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

  const materials = useMemo(() => {
    const minLength = Number(f.minLength) || 0;
    const minWidth = Number(f.minWidth) || 0;
    const minQty = Number(f.minQty) || 0;
    const byProduct = new Map<string, StockRow[]>();
    for (const r of rows) {
      // Lo que ya no tiene existencia (vendido, baja o agotado) no es inventario actual.
      if (r.status === "vendida" || r.condition_status === "baja" || qtyOf(r) <= 0) continue;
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
      if (!has(r.serial, f.serial) || !has(r.block, f.block) || !has(r.bundle, f.bundle) || !has(r.supplier_ref, f.supp)) continue;
      if (!has(r.location_code, f.bin)) continue;
      if (f.barcode.trim() && !has(r.barcode, f.barcode) && !has(r.supplier_barcode, f.barcode)) continue;
      if (minLength && lengthOf(r) < minLength) continue;
      if (minWidth && widthOf(r) < minWidth) continue;
      if (minQty && qtyOf(r) < minQty) continue;
      if (f.text.trim()) {
        const q = f.text.trim().toLowerCase();
        const hay = [r.product_name, r.sku, r.material, p?.collection, ...(p?.aliases ?? [])];
        if (!hay.some((v) => v?.toLowerCase().includes(q))) continue;
      }
      const list = byProduct.get(r.product_id);
      if (list) list.push(r);
      else byProduct.set(r.product_id, [r]);
    }
    return [...byProduct.entries()]
      .map(([id, units]) => {
        const inStock = units.filter((u) => !isTransit(u));
        const available = inStock.filter((u) => u.status === "disponible");
        const transit = units.filter(isTransit);
        const sum = (list: StockRow[]) => list.reduce((t, u) => t + qtyOf(u), 0);
        return { id, first: units[0], info: info.get(id), units, inStock: { n: inStock.length, qty: sum(inStock) }, available: { n: available.length, qty: sum(available) }, transit: { n: transit.length, qty: sum(transit) } };
      })
      .sort((a, b) => a.first.product_name.localeCompare(b.first.product_name, "es"));
  }, [rows, info, f, states, remnants]);

  const totals = useMemo(() => {
    let units = 0, m2 = 0, pieces = 0;
    for (const m of materials) for (const u of m.units) {
      units++;
      if (u.unit_code === "M2") m2 += qtyOf(u);
      else pieces += qtyOf(u);
    }
    return { units, m2, pieces };
  }, [materials]);

  const toggle = (id: string) => setOpenProducts((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOpen = materials.length > 0 && materials.every((m) => openProducts.has(m.id));
  const filtering = JSON.stringify(f) !== JSON.stringify(EMPTY) || states.size > 0 || remnants !== "todas";

  const text = (k: keyof Filters, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} htmlFor={`mf-${k}`}>
      <Input id={`mf-${k}`} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} />
    </Field>
  );
  const select = (k: keyof Filters, label: string, values: string[], render: (v: string) => string = (v) => v) => (
    <Field label={label} htmlFor={`mf-${k}`}>
      <Select id={`mf-${k}`} value={f[k]} onChange={(e) => set(k, e.target.value)}>
        <option value="">Todos</option>
        {values.map((v) => <option key={v} value={v}>{render(v)}</option>)}
      </Select>
    </Field>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl border border-(--border-card) bg-(--surface) p-4">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
            <div className="sm:col-span-2">{text("text", "Nombre, alias o SKU", { placeholder: "Buscar material…" })}</div>
            {select("type", "Tipo", options.types, (v) => PRODUCT_TYPE_LABEL[v as ProductType] ?? v)}
            {select("kind", "Clase", options.kinds, (v) => STOCK_KIND_LABEL[v as StockKind] ?? v)}
            {select("origin", "Origen", options.origins)}
            {select("category", "Categoría", options.categories)}
            {select("thickness", "Espesor", options.thicknesses, (v) => `${v} mm`)}
            {select("finish", "Acabado", options.finishes)}
          </div>
          {more && <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-10">
            {text("serial", "Serie")}
            {text("block", "Bloque")}
            {text("bundle", "Bundle")}
            {text("supp", "Núm. proveedor")}
            {text("bin", "Ubicación")}
            {text("barcode", "Código de barras")}
            {text("minLength", "Largo ≥ (cm)", { inputMode: "decimal" })}
            {text("minWidth", "Ancho ≥ (cm)", { inputMode: "decimal" })}
            {text("minQty", "Cantidad ≥", { inputMode: "decimal" })}
            {options.colors.length > 0 && select("color", "Color", options.colors)}
          </div>}
        </div>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-2xl bg-(--surface-subtle) px-4 py-3 text-sm">
          <Field label="Agrupar placas por" htmlFor="mf-group">
            <Select id="mf-group" value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
              {(Object.keys(GROUP_LABEL) as GroupBy[]).map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}
            </Select>
          </Field>
          <div role="group" aria-label="Estado de la placa" className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-2">
            <span className="text-xs font-medium text-(--ink-muted)">Estado de la placa</span>
            {SLAB_STATES.map((s) => (
              <label key={s.value} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={states.has(s.value)}
                  onChange={(e) => setStates((cur) => { const n = new Set(cur); if (e.target.checked) n.add(s.value); else n.delete(s.value); return n; })}
                />
                {s.label}
              </label>
            ))}
          </div>
          <Field label="Remanentes" htmlFor="mf-rem">
            <Select id="mf-rem" value={remnants} onChange={(e) => setRemnants(e.target.value as Remnants)}>
              <option value="todas">Todas las placas</option>
              <option value="solo">Solo remanentes</option>
              <option value="excluir">Sin remanentes</option>
            </Select>
          </Field>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" disabled={!materials.length} onClick={() => setOpenProducts(allOpen ? new Set() : new Set(materials.map((m) => m.id)))}>
            {allOpen ? "Contraer todo" : "Expandir todo"}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setMore((v) => !v)} aria-expanded={more}>{more ? "Ocultar filtros de placa" : "Filtros de placa"}</Button>
          {filtering && <Button variant="ghost" size="sm" onClick={() => { setF(EMPTY); setStates(new Set()); setRemnants("todas"); }}>Limpiar filtros</Button>}
        </div>
        <p className="text-xs text-(--ink-muted) tabular-nums">
          {materials.length} {materials.length === 1 ? "material" : "materiales"} · {totals.units} {totals.units === 1 ? "placa o lote" : "placas o lotes"} · {formatQty(totals.m2, "M2")}
          {totals.pieces ? ` · ${formatQty(totals.pieces, "PZA")}` : ""}
        </p>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-(--border-card) bg-(--surface)">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="border-b border-(--border-card) text-left text-xs text-(--ink-muted)">
            <tr>
              <th className="px-4 py-3 font-medium">Material (SKU)</th>
              <th className="px-4 py-3 font-medium">Inventario</th>
              <th className="px-4 py-3 font-medium">Tipo</th>
              <th className="px-4 py-3 font-medium">Clase</th>
              <th className="px-4 py-3 font-medium">Categoría</th>
              <th className="px-4 py-3 font-medium">Origen</th>
              <th className="px-4 py-3 font-medium">Acabado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {materials.map((m) => {
              const open = openProducts.has(m.id);
              const unit = m.first.unit_code;
              const aliases = m.info?.aliases?.filter(Boolean) ?? [];
              return (
                <Fragment key={m.id}>
                  <tr className={cn("cursor-pointer align-top hover:bg-(--surface-subtle)", open && "bg-(--surface-subtle)")} onClick={() => toggle(m.id)} aria-expanded={open}>
                    <td className="px-4 py-3">
                      <span className="font-medium text-(--ink)">{m.first.product_name}</span>
                      <span className="block font-mono text-xs text-(--ink-muted)">{m.first.sku}</span>
                      {aliases.length > 0 && <span className="block text-xs text-(--ink-muted)">También: {aliases.join(", ")}</span>}
                    </td>
                    <td className="px-4 py-3">
                      <dl className="grid grid-cols-[auto_auto_1fr] gap-x-4 gap-y-0.5 tabular-nums whitespace-nowrap">
                        <dt className="text-(--ink-muted)">En existencia</dt><dd className="text-right">{m.inStock.n}</dd><dd className="text-right">{formatQty(m.inStock.qty, unit)}</dd>
                        <dt className="text-(--ink-muted)">Disponible</dt><dd className="text-right">{m.available.n}</dd><dd className="text-right">{formatQty(m.available.qty, unit)}</dd>
                        {m.transit.n > 0 && (<><dt className="text-(--ink-muted)">En tránsito</dt><dd className="text-right">{m.transit.n}</dd><dd className="text-right">{formatQty(m.transit.qty, unit)}</dd></>)}
                      </dl>
                    </td>
                    <td className="px-4 py-3">{PRODUCT_TYPE_LABEL[m.first.product_type as ProductType] ?? m.first.product_type}</td>
                    <td className="px-4 py-3">{m.info ? STOCK_KIND_LABEL[m.info.stock_kind as StockKind] ?? m.info.stock_kind : "—"}</td>
                    <td className="px-4 py-3">{m.info?.category ?? "—"}</td>
                    <td className="px-4 py-3">{m.info?.origin ?? "—"}</td>
                    <td className="px-4 py-3">{m.first.finish ?? "—"}{m.first.thickness_mm ? ` · ${Number(m.first.thickness_mm)} mm` : ""}</td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={7} className="bg-(--surface-subtle) px-4 pb-4">
                        <SlabGroups units={m.units} groupBy={groupBy} flash={flash} onOpen={onOpen} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!materials.length && (
              <tr><td colSpan={7} className="px-4 py-10 text-center text-(--ink-muted)">{rows.length ? "Ningún material coincide con los filtros." : "Aún no hay inventario registrado."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SlabGroups({ units, groupBy, flash, onOpen }: { units: StockRow[]; groupBy: GroupBy; flash: Set<string>; onOpen: (id: string) => void }) {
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
    <div className="overflow-x-auto rounded-2xl border border-(--border-card) bg-(--surface)">
      <table className="w-full text-sm">
        <thead className="border-b border-(--border-card) text-left text-xs text-(--ink-muted)">
          <tr>
            <th className="px-3 py-2 font-medium">Serie</th>
            <th className="px-3 py-2 font-medium">Código</th>
            <th className="px-3 py-2 font-medium">Bloque</th>
            <th className="px-3 py-2 font-medium">Bundle</th>
            <th className="px-3 py-2 font-medium">Núm. prov.</th>
            <th className="px-3 py-2 font-medium">Ubicación</th>
            <th className="px-3 py-2 text-right font-medium">Medidas y cantidad</th>
            <th className="px-3 py-2 font-medium">Estado</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-(--border-card)">
          {groups.map((g) => {
            const inStock = g.list.filter((u) => !isTransit(u));
            const available = inStock.filter((u) => u.status === "disponible");
            const withDims = g.list.filter((u) => lengthOf(u) > 0 && widthOf(u) > 0);
            const avg = withDims.length
              ? `Prom. ${Math.round(withDims.reduce((t, u) => t + lengthOf(u), 0) / withDims.length)} × ${Math.round(withDims.reduce((t, u) => t + widthOf(u), 0) / withDims.length)} cm · `
              : "";
            const total = g.list.reduce((t, u) => t + qtyOf(u), 0);
            const locations = distinct(g.list.map((u) => u.warehouse_code));
            return (
              <Fragment key={g.key}>
                <tr className="bg-(--surface-subtle) text-xs font-medium text-(--ink)">
                  <td className="px-3 py-2" colSpan={5}>{GROUP_LABEL[groupBy]} {g.key}</td>
                  <td className="px-3 py-2">{locations.join(", ") || "En tránsito"}</td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{avg}Total {formatQty(total, g.list[0].unit_code)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{inStock.length} en existencia · {available.length} disp.</td>
                </tr>
                {g.list.map((u) => (
                  <tr key={u.id} className={cn("cursor-pointer hover:bg-(--surface-subtle)", flash.has(u.id) && "maya-row-flash")} onClick={() => onOpen(u.id)}>
                    <td className="px-3 py-2 font-mono text-xs">{u.serial}</td>
                    <td className="px-3 py-2 font-mono text-xs">{u.barcode ?? "—"}</td>
                    <td className="px-3 py-2">{u.block ?? "—"}</td>
                    <td className="px-3 py-2">{u.bundle ?? "—"}</td>
                    <td className="px-3 py-2">{u.supplier_ref ?? "—"}</td>
                    <td className="px-3 py-2">{isTransit(u) ? <span className="text-(--ink-muted)">En tránsito</span> : [u.warehouse_code, u.location_code].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {lengthOf(u) > 0 && widthOf(u) > 0 ? `${formatDims(lengthOf(u), widthOf(u))} = ` : ""}{formatQty(qtyOf(u), u.unit_code)}
                    </td>
                    <td className="px-3 py-2"><SlabBadges row={u} /></td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SlabBadges({ row }: { row: StockRow }) {
  const transit = isTransit(row);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {transit && <Badge tone="info">En tránsito</Badge>}
      {(!transit || row.status !== "disponible") && <Badge tone={STOCK_STATUS_TONE[row.status]}>{STOCK_STATUS_LABEL[row.status]}</Badge>}
      {row.condition_status !== "buena" && !(transit && row.condition_status === "pendiente_inspeccion") && (
        <Badge tone={CONDITION_TONE[row.condition_status]}>{CONDITION_LABEL[row.condition_status]}</Badge>
      )}
      {row.is_remnant && <Badge tone="neutral">Remanente</Badge>}
    </span>
  );
}
