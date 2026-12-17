"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Badge, Button, ButtonLink, DataTable, DocColumn, DocColumns, DocField, DocSub, MenuItem, MoreMenu, PageHeader, SearchInput, SegmentedControl, Totals, cn, useToast, type DataColumn } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { OriginMap } from "@/components/erp/origin-map";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { formatDate } from "@/lib/crm/config";
import {
  CONDITION_LABEL,
  CONDITION_TONE,
  PRODUCT_TYPE_LABEL,
  STOCK_KIND_LABEL,
  STOCK_STATUS_LABEL,
  STOCK_STATUS_TONE,
  UNIT_SHORT,
  formatDims,
  formatMoney,
  formatQty,
  type ConditionStatus,
  type ProductType,
  type StockKind,
  type StockStatus,
} from "@/lib/erp/inventory";
import { ORDER_STATUS_LABEL } from "../../../sales/orders-shared";
import { QUOTE_STATUS_LABEL } from "../../../sales/shared";
import { PO_STATUS_LABEL, TRANSIT_LABEL } from "../../../purchases/shared";
import { ProductDialog, productImageUrl } from "../products-view";
import type { PriceRow, ProductRow, SkuCode, StockRow } from "../actions";
import { PriceAnalysis } from "./price-analysis";
import { pct, type PriceSettings, type ProductPricing } from "@/lib/erp/pricing";
import { satLabel, type MaterialTax } from "@/lib/erp/tax";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

type Acc = { legal_name: string; trade_name: string | null } | null;
const accName = (a: Acc) => a?.trade_name || a?.legal_name || "—";

export type DetailData = {
  product: ProductRow;
  prices: PriceRow[];
  stock: StockRow | null;
  units: {
    id: string; serial: string; barcode: string | null; block: string | null; bundle: string | null; supplier_ref: string | null; supplier_barcode: string | null;
    length_cm: number | null; width_cm: number | null; rec_length_cm: number | null; rec_width_cm: number | null; pl_length_cm: number | null; pl_width_cm: number | null; qty_on_hand: number | null; unit_code: string; status: StockStatus; logistics_status: "en_transito" | "recibida";
    condition_status: ConditionStatus; is_remnant: boolean; warehouse_code: string | null; location_code: string | null; received_on: string | null;
    hold_id: string | null; hold_customer: string | null; hold_by: string | null; held_at: string | null; alloc_order_id: string | null; alloc_order_folio?: string | null;
  }[];
  holds: { id: string; stock_unit_id: string; customer_name: string; project: string | null; created_at: string; stock_units: { serial: string; block: string | null; bundle: string | null } | null }[];
  quotes: { id: string; qty: number; unit_code: string; unit_price: number; line_total: number; quotes: { id: string; folio: string; version: number; status: keyof typeof QUOTE_STATUS_LABEL; created_at: string; expiry_date: string | null; currency_code: string; project_name: string | null; accounts: Acc } }[];
  orders: { id: string; qty: number; unit_code: string; unit_price: number; line_total: number; sales_orders: { id: string; folio: string; status: keyof typeof ORDER_STATUS_LABEL; created_at: string; currency_code: string; project_name: string | null; accounts: Acc } }[];
  pos: { id: string; qty: number; unit_code: string; eta: string | null; purchase_orders: { id: string; folio: string; status: keyof typeof PO_STATUS_LABEL; created_at: string; requested_ship_date: string | null; accounts: Acc } }[];
  sipl: { id: string; billed_qty: number; unit_code: string; supplier_invoices: { id: string; folio: string; transit_status: keyof typeof TRANSIT_LABEL; eta: string | null; container_number: string | null; invoice_number: string | null; accounts: Acc } }[];
  customerPrices: { id: string; price: number; currency_code: string; unit_code: string; valid_from: string | null; valid_to: string | null; notes: string | null; accounts: Acc }[];
  costs: { currency: string; avgLanded: number | null; lastLanded: number | null; avgFob: number | null; lastFob: number | null } | null;
  /** Costo final y precios sugeridos (ADR-116); solo con permiso de ver costos. */
  pricing: ProductPricing | null;
  priceSettings: PriceSettings | null;
  fraction: { code: string; description: string; igi_rate: number } | null;
};
type Perms = { canManage: boolean; canSeePrices: boolean; canSeeInventory: boolean; canSeeSales: boolean; canSeePurchases: boolean; canSeeCosts: boolean };
const thickness = (mm: number | null) => (mm ? (Number(mm) % 10 === 0 ? `${Number(mm) / 10} cm` : `${Number(mm)} mm`) : null);
const LIST_LABEL: Record<string, string> = { lista: "Precio de lista" };
/** Tarjeta del documento (mismo molde que el pedido). */
const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
const LINK = "font-medium text-(--ink) hover:underline";
/** Placas que se ven de entrada; «Ver todas» muestra el resto. */
const FIRST_UNITS = 10;

type Unit = DetailData["units"][number];
type Move = "cotizaciones" | "pedidos" | "apartadas" | "compras" | "transito" | "especiales";

/** Un renglón de «Movimiento del material»: qué es, con quién, cuánto y su estado. */
function MoveRow({ href, title, sub, right, badge }: { href?: string; title: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode; badge?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-table">{href ? <Link href={href} className={LINK}>{title}</Link> : <span className="font-medium text-(--ink)">{title}</span>}</p>
        {sub && <p className="mt-0.5 text-xs text-(--ink-muted)">{sub}</p>}
      </div>
      {right && <span className="shrink-0 text-table tabular-nums text-(--ink)">{right}</span>}
      {badge}
    </li>
  );
}

/**
 * Ficha del producto con el molde de documento (ADR-103): datos del material con su foto, las placas en bodega,
 * el movimiento del material (cotizaciones, pedidos, apartadas, compras, tránsito y precios especiales) y, a la
 * derecha, existencia, precio y resurtido. Cada parte aparece según los permisos.
 */
export function ProductDetail({ initial, units, currencies, skuCodes, fractions, taxDefaults, satUnit, perms }: {
  initial: DetailData; units: { value: string; label: string }[]; currencies: string[]; skuCodes: SkuCode[];
  fractions: { code: string; description: string; igi_rate: number }[];
  /** Datos fiscales por material (ADR-117) y la clave SAT de la unidad del producto. */
  taxDefaults: MaterialTax[]; satUnit: string | null; perms: Perms;
}) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const router = useRouter();
  const toast = useToast();
  const d = initial;
  const [override, setOverride] = useState<ProductRow | null>(null);
  const p = override && override.updated_at >= d.product.updated_at ? override : d.product;
  const [editing, setEditing] = useState(false);
  const [unitQuery, setUnitQuery] = useState("");
  const [allUnits, setAllUnits] = useState(false);
  const unit = UNIT_SHORT[p.unit_code] ?? p.unit_code.toLowerCase();
  const isSlab = p.product_type === "placa";
  const photo = productImageUrl(p.image_path);

  const onHand = d.units.filter((u) => u.logistics_status === "recibida");
  const transitUnits = d.units.filter((u) => u.logistics_status === "en_transito");
  const allocated = d.units.filter((u) => u.status === "asignada");
  const sum = (list: Unit[]) => list.reduce((a, u) => a + Number(u.qty_on_hand ?? 0), 0);
  const available = onHand.filter((u) => u.status === "disponible");
  const held = onHand.filter((u) => u.status === "apartada");
  // Lo que viene en camino: las placas del packing list si ya se capturaron; si no, lo facturado en las SIPL sin recibir.
  const transitQty = transitUnits.length ? sum(transitUnits) : d.sipl.reduce((a, s) => a + Number(s.billed_qty ?? 0), 0);
  const onPo = d.pos.reduce((a, l) => a + Number(l.qty ?? 0), 0);

  const shownUnits = useMemo(() => {
    const q = unitQuery.trim().toLowerCase();
    const list = [...onHand].sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true }));
    return q ? list.filter((u) => [u.serial, u.barcode, u.block, u.bundle, u.supplier_ref, u.location_code, u.hold_customer, u.alloc_order_folio].some((v) => v?.toLowerCase().includes(q))) : list;
  }, [onHand, unitQuery]);
  const visibleUnits = allUnits || unitQuery.trim() ? shownUnits : shownUnits.slice(0, FIRST_UNITS);
  const labelsHref = unitQuery.trim() && shownUnits.length <= 300 ? `/imprimir/etiquetas?placas=${shownUnits.map((u) => u.id).join(",")}` : `/imprimir/etiquetas?producto=${p.id}`;

  const moves: { value: Move; label: string; count: number }[] = [
    ...(perms.canSeeSales ? [{ value: "cotizaciones" as Move, label: tr("Cotizaciones"), count: d.quotes.length }, { value: "pedidos" as Move, label: tr("Pedidos"), count: d.orders.length }] : []),
    ...(perms.canSeeInventory ? [{ value: "apartadas" as Move, label: tr("Apartadas"), count: d.holds.length + allocated.length }] : []),
    ...(perms.canSeePurchases ? [{ value: "compras" as Move, label: tr("Compras"), count: d.pos.length }] : []),
    ...(perms.canSeeInventory || perms.canSeePurchases ? [{ value: "transito" as Move, label: tr("En tránsito"), count: d.sipl.length + transitUnits.length }] : []),
    ...(perms.canSeePrices ? [{ value: "especiales" as Move, label: tr("Precios especiales"), count: d.customerPrices.length }] : []),
  ];
  const [move, setMove] = useState<Move | null>(() => (moves.find((m) => m.count > 0) ?? moves[0])?.value ?? null);

  const topics = ["erp:catalog", ...(perms.canSeeInventory ? ["erp:inventory"] : []), ...(perms.canSeeSales ? ["erp:quotes:all", "erp:orders:all"] : []), ...(perms.canSeePurchases ? ["erp:purchasing:all"] : [])];
  const qtyN = (q: number, n?: number) => (!q && !n ? "—" : `${formatQty(q, p.unit_code)}${n != null ? ` · ${n}` : ""}`);

  const unitColumns: DataColumn<Unit>[] = [
    {
      key: "serie",
      header: tr("Serie"),
      card: "title",
      cell: (u) => (
        <span className="block">
          <span className="font-mono text-xs font-semibold text-(--ink)">{u.serial}</span>
          {u.is_remnant && <span className="ml-1.5 text-xs text-(--ink-muted)">{tr("Retazo")}</span>}
          {u.barcode && <span className="block font-mono text-xs text-(--ink-muted)">{u.barcode}</span>}
        </span>
      ),
    },
    {
      key: "bloque",
      header: tr("Bloque · bundle"),
      card: "sub",
      cell: (u) => (
        <span className="block">
          {[u.block, u.bundle].filter(Boolean).join(" · ") || "—"}
          {(u.supplier_ref || u.supplier_barcode) && <span className="block text-xs text-(--ink-muted)">{tr("Proveedor: {ref}", { ref: u.supplier_ref ?? u.supplier_barcode ?? "" })}</span>}
        </span>
      ),
    },
    {
      key: "cantidad",
      header: tr("Cantidad"),
      align: "right",
      card: "amount",
      cell: (u) => {
        const l = u.length_cm ?? u.rec_length_cm ?? u.pl_length_cm;
        const w = u.width_cm ?? u.rec_width_cm ?? u.pl_width_cm;
        return (
          <span className="block whitespace-nowrap">
            {formatQty(u.qty_on_hand, u.unit_code)}
            {isSlab && l && w ? <span className="block text-xs font-normal text-(--ink-muted)">{formatDims(l, w)}</span> : null}
          </span>
        );
      },
    },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (u) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone={STOCK_STATUS_TONE[u.status]}>{tl(STOCK_STATUS_LABEL[u.status])}</Badge>
          {u.condition_status !== "buena" && <Badge tone={CONDITION_TONE[u.condition_status]}>{tl(CONDITION_LABEL[u.condition_status])}</Badge>}
          {(u.hold_customer || u.alloc_order_folio) && (
            <span className="block w-full text-xs text-(--ink-muted)">{u.hold_customer ?? tr("Pedido {alloc_order_folio}", { alloc_order_folio: u.alloc_order_folio ?? "" })}</span>
          )}
        </span>
      ),
    },
  ];

  const facts: [string, React.ReactNode, React.ReactNode?][] = [
    [tr("Tipo / Forma"), tl(PRODUCT_TYPE_LABEL[p.product_type as ProductType]) ?? p.product_type],
    [tr("Categoría"), p.category, p.material],
    [tr("Grupo / Serie"), p.collection],
    [tr("Acabado"), p.finish],
    [tr("Espesor"), thickness(p.thickness_mm)],
    [tr("Color base"), p.color],
    [tr("Medida típica"), p.default_length_cm && p.default_width_cm ? formatDims(p.default_length_cm, p.default_width_cm) : null],
    [tr("Se vende por"), isSlab ? tr("Placa completa, en m²") : `${p.unit_code} (${unit})`],
    [tr("Origen"), p.origin],
    ...(p.weight_kg ? ([[tr("Peso"), `${p.weight_kg} kg`]] as [string, React.ReactNode][]) : []),
  ];

  return (
    <div className="space-y-5">
      <LiveRefresh topics={topics} />
      <PageHeader
        back={{ href: "/erp/lists/productos", label: tr("Productos") }}
        title={p.name}
        status={!p.is_active ? <Badge>{tr("Inactivo")}</Badge> : undefined}
        lead={
          <>
            <span className="font-mono text-xs">{p.sku}</span>
            {" · "}
            {tl(STOCK_KIND_LABEL[p.stock_kind as StockKind]) ?? p.stock_kind}
            {isSlab && <> · {tr("por placa (serie)")}</>}
            {p.aliases?.length ? <> · AKA {p.aliases.join(", ")}</> : null}
            {p.legacy_sku ? <> · {tr("SKU anterior {sku}", { sku: p.legacy_sku })}</> : null}
          </>
        }
        actions={
          <>
            <MoreMenu label={tr("Más acciones del producto")}>
              {(close) => (
                <>
                  <MenuItem onClick={() => { close(); window.print(); }}>{tr("Imprimir la ficha")}</MenuItem>
                  {perms.canSeeInventory && onHand.length > 0 && <MenuItem onClick={() => { close(); window.open(`/imprimir/etiquetas?producto=${p.id}`, "_blank", "noopener"); }}>{tr("Imprimir etiquetas")}</MenuItem>}
                  {perms.canSeePrices && <MenuItem onClick={() => { close(); router.push("/erp/lists/productos/precios-cliente"); }}>{tr("Precios por cliente")}</MenuItem>}
                </>
              )}
            </MoreMenu>
            <Button variant={perms.canManage ? "primary" : "secondary"} onClick={() => setEditing(true)}>{perms.canManage ? tr("Editar") : tr("Ver ficha completa")}</Button>
          </>
        }
      />

      <DocColumns>
        <DocColumn>
          {/* Datos del material */}
          <section className={cn(CARD, "p-5 max-lg:order-1")}>
            <div className="flex flex-col gap-5 sm:flex-row">
              <div className="flex shrink-0 flex-col items-center gap-1.5">
                {photo ? (
                  <>
                    <a href={productImageUrl(p.image_path, "lg") ?? undefined} target="_blank" rel="noreferrer" title={tr("Ver en grande")} className="block">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo} alt={p.name} className="h-48 w-full rounded-2xl object-cover sm:size-44" />
                    </a>
                    <a href={productImageUrl(p.image_path, "original") ?? undefined} target="_blank" rel="noreferrer" className="text-xs font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">
                      {tr("Ver original")}
                    </a>
                  </>
                ) : (
                  <span className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-2xl bg-(--surface-subtle) text-xs text-(--ink-muted) sm:size-44 sm:gap-2">
                    <Icon name="image" className="size-6" />
                    {tr("Sin foto")}
                    {perms.canManage && <button type="button" onClick={() => setEditing(true)} className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)">{tr("Agregar foto")}</button>}
                  </span>
                )}
              </div>
              <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-4 @container sm:grid-cols-3">
                {facts.map(([label, value, sub]) => (
                  <DocField key={label} label={label}>
                    {value || <span className="font-normal text-(--ink-muted)">—</span>}
                    {sub ? <DocSub>{sub}</DocSub> : null}
                  </DocField>
                ))}
              </dl>
            </div>
            {(p.notes || p.source) && (
              <div className="mt-5 space-y-1 border-t border-(--border-card) pt-4 text-xs text-(--ink-muted)">
                {p.notes && <p className="whitespace-pre-line text-table text-(--ink)">{p.notes}</p>}
                <p>{[p.source === "sps" ? tr("Importado de SPS") : p.source === "manual" ? tr("Captura manual") : p.source, tr("modificado el {date}", { date: formatDate(p.updated_at) })].filter(Boolean).join(" · ")}</p>
              </div>
            )}
          </section>

          {/* Placas en bodega */}
          {perms.canSeeInventory && p.stock_kind !== "sobre_pedido" && (
            <section className={cn(CARD, "max-lg:order-3")}>
              <header className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-4">
                <h2 className="text-base font-medium text-(--ink)">
                  {isSlab ? tr("Placas en bodega") : tr("Existencia en bodega")} <span className="text-sm font-normal tabular-nums text-(--ink-muted)">{onHand.length}</span>
                </h2>
                {onHand.length > 0 && (
                  <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">
                    <div className="w-full sm:w-56"><SearchInput value={unitQuery} onChange={(e) => setUnitQuery(e.target.value)} placeholder={tr("Serie, bloque, bundle…")} aria-label={tr("Buscar placas")} /></div>
                    <ButtonLink href={labelsHref} target="_blank" rel="noreferrer" variant="secondary" size="sm">
                      <Icon name="print" className="size-4" />
                      {tr("Imprimir etiquetas")}
                    </ButtonLink>
                  </div>
                )}
              </header>
              <DataTable
                rows={visibleUnits}
                columns={unitColumns}
                rowKey={(u) => u.id}
                href={(u) => `/erp/inventory/busqueda?placa=${u.id}`}
                className="[&>div:first-child]:rounded-none [&>div:first-child]:border-x-0 [&>div:first-child]:border-b-0 [&>div:first-child]:shadow-none max-md:px-3 max-md:pb-3"
                empty={<p className="px-5 pb-5 text-table text-(--ink-muted)">{onHand.length ? tr("Ninguna placa coincide.") : tr("No hay existencia de este producto.")}</p>}
              />
              {!unitQuery.trim() && shownUnits.length > FIRST_UNITS && (
                <p className="border-t border-(--border-card) px-5 py-3 text-xs text-(--ink-muted) print:hidden">
                  {allUnits ? tr("{n} placas", { n: shownUnits.length }) : tr("{shown} de {n}", { shown: FIRST_UNITS, n: shownUnits.length })}
                  {" · "}
                  <button type="button" onClick={() => setAllUnits((v) => !v)} className={LINK}>{allUnits ? tr("Ver menos") : tr("Ver todas")}</button>
                </p>
              )}
            </section>
          )}

          {/* Movimiento del material */}
          {moves.length > 0 && move && (
            <section className={cn(CARD, "max-lg:order-4")}>
              <header className="space-y-3 px-5 pb-2 pt-4">
                <h2 className="text-base font-medium text-(--ink)">{tr("Movimiento del material")}</h2>
                <div className="overflow-x-auto print:hidden">
                  <SegmentedControl<Move> label={tr("Movimiento del material")} size="sm" value={move} onChange={setMove} options={moves.map((m) => ({ value: m.value, label: m.label, count: m.count }))} />
                </div>
              </header>
              <ul className="divide-y divide-(--border-card) border-t border-(--border-card)">
                {move === "cotizaciones" &&
                  (d.quotes.length ? d.quotes.map((l) => (
                    <MoveRow key={l.id} href={`/erp/sales/cotizaciones/${l.quotes.id}`} title={<>{tr("Cotización {folio}", { folio: l.quotes.folio })} · {accName(l.quotes.accounts)}</>}
                      sub={[l.quotes.project_name, `${formatQty(l.qty, l.unit_code)} × ${formatMoney(l.unit_price, l.quotes.currency_code)}`, l.quotes.expiry_date ? tr("vence {date}", { date: formatDate(l.quotes.expiry_date) }) : null].filter(Boolean).join(" · ")}
                      right={formatMoney(l.line_total, l.quotes.currency_code)} badge={<Badge tone="info">{tl(QUOTE_STATUS_LABEL[l.quotes.status]) ?? l.quotes.status}</Badge>} />
                  )) : <Empty>{tr("Ninguna cotización abierta incluye este producto.")}</Empty>)}
                {move === "pedidos" &&
                  (d.orders.length ? d.orders.map((l) => (
                    <MoveRow key={l.id} href={`/erp/sales/pedidos/${l.sales_orders.id}`} title={<>{tr("Pedido {folio}", { folio: l.sales_orders.folio })} · {accName(l.sales_orders.accounts)}</>}
                      sub={[l.sales_orders.project_name, `${formatQty(l.qty, l.unit_code)} × ${formatMoney(l.unit_price, l.sales_orders.currency_code)}`, formatDate(l.sales_orders.created_at)].filter(Boolean).join(" · ")}
                      right={formatMoney(l.line_total, l.sales_orders.currency_code)} badge={<Badge tone="info">{tl(ORDER_STATUS_LABEL[l.sales_orders.status]) ?? l.sales_orders.status}</Badge>} />
                  )) : <Empty>{tr("Ningún pedido abierto incluye este producto.")}</Empty>)}
                {move === "apartadas" &&
                  (d.holds.length + allocated.length ? (
                    <>
                      {d.holds.map((h) => (
                        <MoveRow key={h.id} href={`/erp/inventory/busqueda?placa=${h.stock_unit_id}`} title={<>{h.stock_units?.serial ?? "—"} · {h.customer_name}</>}
                          sub={[[h.stock_units?.block, h.stock_units?.bundle].filter(Boolean).join(" · "), h.project, tr("desde el {date}", { date: formatDate(h.created_at) })].filter(Boolean).join(" · ")}
                          badge={<Badge tone={STOCK_STATUS_TONE.apartada}>{tl(STOCK_STATUS_LABEL.apartada)}</Badge>} />
                      ))}
                      {allocated.map((u) => (
                        <MoveRow key={u.id} href={u.alloc_order_id ? `/erp/sales/pedidos/${u.alloc_order_id}` : undefined} title={<>{u.serial} · {u.alloc_order_folio ? tr("Pedido {alloc_order_folio}", { alloc_order_folio: u.alloc_order_folio }) : tr("Ver pedido")}</>}
                          sub={[u.block, u.bundle].filter(Boolean).join(" · ") || undefined} right={formatQty(u.qty_on_hand, u.unit_code)}
                          badge={<Badge tone={STOCK_STATUS_TONE.asignada}>{tl(STOCK_STATUS_LABEL.asignada)}</Badge>} />
                      ))}
                    </>
                  ) : <Empty>{tr("No hay placas apartadas ni asignadas a pedidos.")}</Empty>)}
                {move === "compras" &&
                  (d.pos.length ? d.pos.map((l) => (
                    <MoveRow key={l.id} href={`/erp/purchases/ordenes/${l.purchase_orders.id}`} title={<>{tr("OC {folio}", { folio: l.purchase_orders.folio })} · {accName(l.purchase_orders.accounts)}</>}
                      sub={[formatDate(l.purchase_orders.created_at), l.purchase_orders.requested_ship_date ? tr("embarque {date}", { date: formatDate(l.purchase_orders.requested_ship_date) }) : null, l.eta ? tr("ETA {date}", { date: formatDate(l.eta) }) : null].filter(Boolean).join(" · ")}
                      right={formatQty(l.qty, l.unit_code)} badge={<Badge tone="info">{tl(PO_STATUS_LABEL[l.purchase_orders.status]) ?? l.purchase_orders.status}</Badge>} />
                  )) : <Empty>{tr("Ninguna orden de compra abierta incluye este producto.")}</Empty>)}
                {move === "transito" &&
                  (d.sipl.length + transitUnits.length ? (
                    <>
                      {d.sipl.map((s) => (
                        <MoveRow key={s.id} href={`/erp/purchases/sipl/${s.supplier_invoices.id}`} title={<>{tr("SIPL {folio}", { folio: s.supplier_invoices.folio })} · {accName(s.supplier_invoices.accounts)}</>}
                          sub={[s.supplier_invoices.invoice_number ? tr("Factura {n}", { n: s.supplier_invoices.invoice_number }) : null, s.supplier_invoices.container_number, s.supplier_invoices.eta ? tr("ETA {date}", { date: formatDate(s.supplier_invoices.eta) }) : null].filter(Boolean).join(" · ")}
                          right={formatQty(s.billed_qty, s.unit_code)} badge={<Badge tone="info">{tl(TRANSIT_LABEL[s.supplier_invoices.transit_status]) ?? s.supplier_invoices.transit_status}</Badge>} />
                      ))}
                      {transitUnits.length > 0 && (
                        <MoveRow title={transitUnits.length === 1 ? tr("1 placa del packing list") : tr("{n} placas del packing list", { n: transitUnits.length })}
                          sub={transitUnits.slice(0, 6).map((u) => u.serial).join(", ") + (transitUnits.length > 6 ? "…" : "")} right={formatQty(sum(transitUnits), p.unit_code)} />
                      )}
                    </>
                  ) : <Empty>{tr("Nada en camino para este producto.")}</Empty>)}
                {move === "especiales" &&
                  (d.customerPrices.length ? d.customerPrices.map((c) => (
                    <MoveRow key={c.id} title={accName(c.accounts)}
                      sub={[`${c.valid_from ? formatDate(c.valid_from) : "—"} – ${c.valid_to ? formatDate(c.valid_to) : tr("sin fin")}`, c.notes].filter(Boolean).join(" · ")}
                      right={`${formatMoney(c.price, c.currency_code)} / ${UNIT_SHORT[c.unit_code] ?? c.unit_code}`} />
                  )) : <Empty>{tr("Sin precios especiales. Se dan de alta en Precios por cliente.")}</Empty>)}
              </ul>
            </section>
          )}
        </DocColumn>

        <DocColumn sticky>
          {perms.canSeeInventory && (
            <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-2")}>
              <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Existencia")}</h2>
              {p.stock_kind === "sobre_pedido" ? (
                <>
                  <p className="text-table text-(--ink-muted)">{tr("Producto sobre pedido: se compra cuando se vende.")}</p>
                  {(transitQty > 0 || onPo > 0) && (
                    <Totals className="mt-3" rows={[
                      { key: "tr", label: tr("En tránsito"), value: qtyN(transitQty) },
                      ...(perms.canSeePurchases ? [{ key: "po", label: tr("En OC sin embarcar"), value: qtyN(onPo) }] : []),
                    ]} />
                  )}
                </>
              ) : (
                <Totals
                  rows={[
                    { key: "in", label: tr("En bodega"), value: qtyN(sum(onHand), onHand.length), kind: "total" },
                    { key: "av", label: tr("Disponible"), value: qtyN(sum(available), available.length) },
                    { key: "he", label: tr("Apartada"), value: qtyN(sum(held), held.length) },
                    { key: "al", label: tr("En pedido"), value: qtyN(sum(allocated), allocated.length) },
                    { key: "tr", label: tr("En tránsito"), value: qtyN(transitQty, transitUnits.length || undefined) },
                    ...(perms.canSeePurchases ? [{ key: "po", label: tr("En OC sin embarcar"), value: qtyN(onPo) }] : []),
                  ]}
                  meter={onHand.length ? { pct: (sum(available) / Math.max(sum(onHand), 0.0001)) * 100, label: tr("Libre para vender"), tone: "ok", hint: tr("{pct}% de lo que hay en bodega está libre para vender.", { pct: Math.round((sum(available) / Math.max(sum(onHand), 0.0001)) * 100) }) } : undefined}
                />
              )}
            </section>
          )}

          {perms.canSeePrices && (
            <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-5")}>
              <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Precio")}</h2>
              <Totals rows={[
                ...(d.prices.length
                  ? d.prices.map((x, i) => ({ key: x.id, label: tl(LIST_LABEL[x.price_list]) ?? x.price_list, value: `${formatMoney(x.price, x.currency_code)} / ${UNIT_SHORT[x.unit_code] ?? x.unit_code}`, kind: i === 0 ? ("total" as const) : undefined }))
                  : [{ key: "none", label: tr("Precio de lista"), value: tr("Sin precio"), kind: "muted" as const }]),
                { key: "esp", label: tr("Precios especiales"), value: !d.customerPrices.length ? tr("Ninguno") : d.customerPrices.length === 1 ? tr("1 cliente") : tr("{n} clientes", { n: d.customerPrices.length }) },
              ]} />
              {perms.canSeeCosts && d.costs && (
                <PriceAnalysis
                  pricing={d.pricing}
                  settings={d.priceSettings}
                  costs={d.costs}
                  listMxn={d.prices.find((x) => x.currency_code === "MXN" && x.unit_code === p.unit_code)?.price ?? null}
                  unit={unit}
                  unitCode={p.unit_code}
                  productId={p.id}
                  canManage={perms.canManage}
                  onSaved={() => router.refresh()}
                />
              )}
            </section>
          )}

          <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-6")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Datos fiscales")}</h2>
            <Totals rows={[
              { key: "sat", label: tr("Clave SAT"), value: p.sat_product_key ? satLabel(p.sat_product_key, taxDefaults) : tr("Falta"), kind: p.sat_product_key ? undefined : ("muted" as const) },
              { key: "unit", label: tr("Unidad SAT"), value: satUnit ? [satUnit, units.find((u) => u.value === p.unit_code)?.label.split(" · ")[1]].filter(Boolean).join(" · ") : "—" },
              { key: "frac", label: tr("Fracción arancelaria"), value: p.tariff_code ? `${p.tariff_code}${d.fraction ? ` · IGI ${pct(Number(d.fraction.igi_rate))}` : ""}` : "—" },
              { key: "sku", label: tr("SKU (NoIdentificación)"), value: p.sku },
            ]} />
            {!p.sat_product_key && perms.canManage && (
              <p className="mt-2 text-xs text-(--ink-muted)">{tr("Sin clave SAT no se puede facturar este material. Edítalo o llénalo desde Configuración → Datos fiscales del catálogo.")}</p>
            )}
          </section>

          <section className={cn(CARD, "px-5 pb-5 pt-4 max-lg:order-7")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Resurtido")}</h2>
            <Totals rows={[
              { key: "sup", label: tr("Proveedor preferido"), value: p.sps_supplier_name || "—" },
              { key: "min", label: tr("Mínimo para resurtir"), value: p.reorder_min_qty ? formatQty(p.reorder_min_qty, p.unit_code) : "—" },
            ]} />
            {p.origin && <OriginMap origin={p.origin} className="mt-4 h-36 w-full overflow-hidden rounded-xl" />}
          </section>
        </DocColumn>
      </DocColumns>

      {editing && (
        <ProductDialog
          product={p}
          stock={d.stock ?? undefined}
          prices={d.prices}
          units={units}
          currencies={currencies}
          canManage={perms.canManage}
          canSeePrices={perms.canSeePrices}
          skuCodes={skuCodes}
          fractions={fractions}
          taxDefaults={taxDefaults}
          remoteNotice={false}
          onClose={() => setEditing(false)}
          onSaved={(row) => {
            setOverride(row);
            setEditing(false);
            toast.ok(tr("Producto guardado"));
            router.refresh();
          }}
          onPrice={() => router.refresh()}
        />
      )}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <li className="px-5 py-4 text-table text-(--ink-muted)">{children}</li>;
}
