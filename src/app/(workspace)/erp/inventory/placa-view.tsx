"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Button, DataTable, Drawer, EmptyState, FilterSelect, PagerFooter, SearchInput, cn, filterPillClasses, usePager, type DataColumn } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { CONDITION_LABEL, CONDITION_TONE, PRODUCT_TYPE_LABEL, STOCK_STATUS_LABEL, formatDims, formatQty, type ProductType } from "@/lib/erp/inventory";
import { exactSlab, holdEndsSoon, isCurrent, isTransit, pickable, slabMatches, slabQty, slabState } from "@/lib/erp/inventory-search";
import { productImageUrl } from "@/lib/erp/product-image";
import { dateFormat } from "@/lib/i18n/format";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { PickActions, facetOf, tabTest, type InvTab } from "./material-view";
import type { ProductInfo, StockRow } from "./shared";

export type PlacaTab = InvTab | "agotadas";
const shortDate = dateFormat({ day: "numeric", month: "short", timeZone: "UTC" });
const fmtShort = (d: string) => shortDate.format(new Date(`${d}T12:00:00Z`)).replace(".", "");
const todayMx = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

/** «Sin existencia»: placas vendidas, entregadas, dadas de baja o en cero (solo en la vista por placa). */
export const placaTabTest = (tab: PlacaTab) => (tab === "agotadas" ? (r: StockRow) => !isCurrent(r) : tabTest(tab));

/**
 * Inventario por placa con el molde «Lista» (ADR-110): una placa por renglón con su foto, material, bloque y
 * bundle, medidas, existencia, ubicación y estado (quién la apartó, en qué pedido está o cuándo llega); casillas
 * para apartar o cotizar varias; filtros de tipo, origen, ubicación y bloque; 50 por página con los m² al pie.
 */
export function PlacaView({
  rows,
  catalog,
  tab,
  flash,
  onOpen,
  onChanged,
  userId,
  people,
  canHold,
  canQuote,
  initialQuery = "",
  initialType = null,
  initialWarehouse = null,
}: {
  rows: StockRow[];
  catalog: ProductInfo[];
  tab: PlacaTab;
  flash: Set<string>;
  onOpen: (id: string) => void;
  onChanged: (id: string) => void;
  userId: string;
  people: Record<string, string>;
  canHold: boolean;
  canQuote: boolean;
  initialQuery?: string;
  initialType?: string | null;
  initialWarehouse?: string | null;
}) {
  const tr = useTr(ERP_INVENTORY);
  const tl = useTrLoose(ERP_LABELS);
  const [q, setQ] = useState(initialQuery);
  const [type, setType] = useState(initialType ?? "");
  const [origin, setOrigin] = useState("");
  const [location, setLocation] = useState("");
  const [block, setBlock] = useState("");
  const [warehouse, setWarehouse] = useState(initialWarehouse ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState(false);
  const info = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const today = todayMx();
  const canPick = canHold || canQuote;
  const canSelect = (r: StockRow) => {
    const p = pickable(r, userId);
    return (canHold && p.hold) || (canQuote && p.quote);
  };

  // Si una placa elegida cambia y ya no se puede elegir, sale de la selección.
  useEffect(() => {
    setSelected((cur) => {
      const next = new Set([...cur].filter((id) => { const r = byId.get(id); return r ? canSelect(r) : false; }));
      return next.size === cur.size ? cur : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byId]);

  const inTab = useMemo(() => rows.filter(placaTabTest(tab)), [rows, tab]);
  const visible = useMemo(() => {
    const s = q.trim();
    return inTab.filter((r) => {
      if (type && r.product_type !== type) return false;
      if (origin && info.get(r.product_id)?.origin !== origin) return false;
      if (location && r.location_code !== location) return false;
      if (block && r.block !== block) return false;
      if (warehouse && r.warehouse_code !== warehouse) return false;
      if (!s) return true;
      return slabMatches(r, s) || [r.product_name, r.sku, r.material, r.location_code].some((v) => v?.toLowerCase().includes(s.toLowerCase()));
    });
  }, [inTab, q, type, origin, location, block, warehouse, info]);
  const { top, shown, footer } = usePager(visible, `${tab}|${q}|${type}|${origin}|${location}|${block}|${warehouse}`);

  const totals = useMemo(() => {
    let m2 = 0, pieces = 0;
    for (const r of visible) {
      const n = slabQty(r);
      if (r.unit_code === "M2") m2 += n;
      else pieces += n;
    }
    return { m2, pieces };
  }, [visible]);

  const anyFilter = !!(q.trim() || type || origin || location || block || warehouse);
  const clearAll = () => { setQ(""); setType(""); setOrigin(""); setLocation(""); setBlock(""); setWarehouse(""); };
  const dimsOf = (r: StockRow) => {
    const l = Number(r.length_cm ?? r.pl_length_cm ?? 0), w = Number(r.width_cm ?? r.pl_width_cm ?? 0);
    return l > 0 && w > 0 ? formatDims(l, w) : null;
  };

  const status = (r: StockRow) => {
    if (!isCurrent(r)) return <Badge tone="neutral">{r.status === "vendida" || r.status === "entregada" ? tl(STOCK_STATUS_LABEL[r.status]) : tr("Sin existencia")}</Badge>;
    const st = slabState(r);
    if (st === "transito") return <Badge tone="info">{tr("En tránsito")}</Badge>;
    if (st === "apartada") {
      const who = r.hold_by === userId ? tr("tú") : (r.hold_by ? people[r.hold_by] : "")?.split(" ")[0] || "—";
      return <Badge tone="warning" title={tr("Apartada para {hold_customer}", { hold_customer: r.hold_customer ?? "—" })}>{tr("Apartada · {who}", { who })}</Badge>;
    }
    if (st === "pedido") {
      const until = r.alloc_order_status === "por_confirmar" && r.alloc_hold_until ? ` · ${fmtShort(r.alloc_hold_until)}` : "";
      return <Badge tone={holdEndsSoon(r, today) ? "warning" : "neutral"}>{tr("Pedido {folio}", { folio: r.alloc_order_folio ?? "" })}{until}</Badge>;
    }
    return <Badge tone="ok">{tr("Disponible")}</Badge>;
  };

  const filterSelects = (
    <>
      <FilterSelect label={tr("Tipo")} value={type} options={facetOf(inTab, (r) => r.product_type, (v) => tl(PRODUCT_TYPE_LABEL[v as ProductType]) ?? v)} onChange={setType} />
      <FilterSelect label={tr("Origen")} value={origin} options={facetOf(inTab, (r) => info.get(r.product_id)?.origin)} onChange={setOrigin} />
      <FilterSelect label={tr("Ubicación")} value={location} options={facetOf(inTab, (r) => r.location_code)} onChange={setLocation} />
      <FilterSelect label={tr("Bloque")} value={block} options={facetOf(inTab, (r) => r.block)} onChange={setBlock} />
      {warehouse && <FilterSelect label={tr("Almacén")} value={warehouse} options={facetOf(inTab, (r) => r.warehouse_code)} onChange={setWarehouse} />}
    </>
  );
  const activeFilters = [type, origin, location, block, warehouse].filter(Boolean).length;

  const columns: DataColumn<StockRow>[] = [
    { key: "placa", header: tr("Placa"), card: "title", className: "w-36", cell: (r) => <span className="font-mono text-xs font-semibold text-(--ink)">{r.serial}</span> },
    {
      key: "material",
      header: tr("Material"),
      card: "sub",
      className: "min-w-56",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{r.product_name}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{[r.block || r.bundle ? tr("Bloque {block}", { block: `${r.block ?? "—"} / ${r.bundle ?? "—"}` }) : r.sku, r.is_remnant ? tr("Remanente") : null].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    },
    { key: "medidas", header: tr("Medidas"), card: "meta", className: "whitespace-nowrap", cell: (r) => dimsOf(r) ?? <span className="text-(--ink-muted)">—</span> },
    { key: "existencia", header: tr("Existencia"), align: "right", card: "amount", className: "whitespace-nowrap", cell: (r) => formatQty(isTransit(r) ? r.pl_qty : r.qty_on_hand, r.unit_code) },
    { key: "ubicacion", header: tr("Ubicación"), className: "whitespace-nowrap max-md:hidden", cell: (r) => r.location_code ?? <span className="text-(--ink-muted)">{isTransit(r) ? "—" : tr("Sin ubicación")}</span> },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1">
          {status(r)}
          {r.condition_status !== "buena" && !(isTransit(r) && r.condition_status === "pendiente_inspeccion") && <Badge tone={CONDITION_TONE[r.condition_status]}>{tl(CONDITION_LABEL[r.condition_status])}</Badge>}
        </span>
      ),
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 sm:w-80 sm:flex-none">
          <SearchInput
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              // El lector de códigos escribe el código y manda Enter: si es una sola placa, se abre su ficha.
              if (e.key !== "Enter") return;
              const hit = exactSlab(rows, q);
              if (hit) { e.preventDefault(); onOpen(hit.id); }
            }}
            placeholder={tr("Serie, material, bloque o ubicación…")}
            aria-label={tr("Buscar en inventario")}
          />
        </div>
        <div className="hidden sm:contents">{filterSelects}</div>
        <button type="button" className={cn(filterPillClasses(activeFilters > 0), "sm:hidden")} onClick={() => setPanel(true)} aria-haspopup="dialog">
          <Icon name="filter" className="size-3.5" />
          {activeFilters ? tr("Filtros · {n}", { n: activeFilters }) : tr("Filtros")}
        </button>
        {anyFilter && <Button variant="ghost" size="sm" className="max-sm:hidden" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={(r) => onOpen(r.id)}
        thumb={(r) => productImageUrl(info.get(r.product_id)?.image_path)}
        rowClassName={(r) => cn(flash.has(r.id) && "maya-row-flash", !isCurrent(r) && "opacity-60")}
        select={canPick ? { selected, onChange: setSelected, can: canSelect, label: (r) => tr("Elegir placa {serial}", { serial: r.serial }), allLabel: tr("Elegir todas las de esta página") } : undefined}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={anyFilter ? tr("Ninguna placa coincide con la búsqueda.") : tr("No hay placas en esta pestaña.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay inventario registrado.")} />
          )
        }
        footer={
          <PagerFooter {...footer}>
            {visible.length > 0 && <span className="tabular-nums">{formatQty(totals.m2, "M2")}{totals.pieces ? ` · ${formatQty(totals.pieces, "PZA")}` : ""}</span>}
          </PagerFooter>
        }
      />
      <Drawer open={panel} onClose={() => setPanel(false)} label={tr("Filtros")} title={tr("Filtros")} width="max-w-md"
        footer={<div className="flex justify-between gap-2"><Button variant="ghost" onClick={clearAll}>{tr("Limpiar filtros")}</Button><Button onClick={() => setPanel(false)}>{tr("Ver {n} placas", { n: visible.length })}</Button></div>}>
        <div className="flex flex-wrap gap-2">{filterSelects}</div>
      </Drawer>
      <PickActions selected={selected} byId={byId} userId={userId} canHold={canHold} canQuote={canQuote} onClear={() => setSelected(new Set())} onHeld={(ids) => { setSelected((s) => { const n = new Set(s); ids.forEach((id) => n.delete(id)); return n; }); ids.forEach(onChanged); }} />
    </div>
  );
}
