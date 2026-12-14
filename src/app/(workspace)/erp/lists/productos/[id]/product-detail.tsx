"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Badge, Button, Card, EmptyRow, SearchInput, SegmentedControl, Table, TD, TH, THead, TR, cn, useToast } from "@/components/ui";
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
};
type Perms = { canManage: boolean; canSeePrices: boolean; canSeeInventory: boolean; canSeeSales: boolean; canSeePurchases: boolean; canSeeCosts: boolean };
type Tab = "inventario" | "especiales" | "apartadas" | "cotizaciones" | "pedidos" | "oc" | "transito" | "info";

const thickness = (mm: number | null) => (mm ? (Number(mm) % 10 === 0 ? `${Number(mm) / 10} cm` : `${Number(mm)} mm`) : "—");
const LIST_LABEL: Record<string, string> = { lista: "Precio de lista" };

/** Una fila «etiqueta: valor» como los atributos de vItem en SPS. */
function Attr({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-(--border-card) py-1.5 text-sm last:border-0">
      <dt className="text-(--ink-muted)">{label}</dt>
      <dd className="text-right font-medium text-(--ink)">{children || "—"}</dd>
    </div>
  );
}

export function ProductDetail({ initial, units, currencies, skuCodes, perms }: { initial: DetailData; units: { value: string; label: string }[]; currencies: string[]; skuCodes: SkuCode[]; perms: Perms }) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const router = useRouter();
  const toast = useToast();
  const d = initial;
  const [override, setOverride] = useState<ProductRow | null>(null);
  const p = override && override.updated_at >= d.product.updated_at ? override : d.product;
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<Tab>(perms.canSeeInventory ? "inventario" : perms.canSeePrices ? "especiales" : "info");
  const [unitQuery, setUnitQuery] = useState("");
  const unit = UNIT_SHORT[p.unit_code] ?? p.unit_code.toLowerCase();
  const isSlab = p.product_type === "placa";
  const photo = productImageUrl(p.image_path);

  const onHand = d.units.filter((u) => u.logistics_status === "recibida");
  const transitUnits = d.units.filter((u) => u.logistics_status === "en_transito");
  const allocated = d.units.filter((u) => u.status === "asignada");
  const sum = (list: typeof d.units) => list.reduce((a, u) => a + Number(u.qty_on_hand ?? 0), 0);
  const balance = {
    inStock: { n: onHand.length, q: sum(onHand) },
    available: { n: onHand.filter((u) => u.status === "disponible").length, q: sum(onHand.filter((u) => u.status === "disponible")) },
    held: { n: onHand.filter((u) => u.status === "apartada").length, q: sum(onHand.filter((u) => u.status === "apartada")) },
    allocated: { n: allocated.length, q: sum(allocated) },
    // Lo que viene en camino: las placas del packing list si ya se capturaron; si no, lo facturado en las SIPL sin recibir.
    transit: { n: transitUnits.length, q: transitUnits.length ? sum(transitUnits) : d.sipl.reduce((a, s) => a + Number(s.billed_qty ?? 0), 0) },
    onPo: d.pos.reduce((a, l) => a + Number(l.qty ?? 0), 0),
  };

  const shownUnits = useMemo(() => {
    const q = unitQuery.trim().toLowerCase();
    const list = d.units.filter((u) => u.logistics_status === "recibida").sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true }));
    return q ? list.filter((u) => [u.serial, u.barcode, u.block, u.bundle, u.supplier_ref, u.location_code, u.hold_customer].some((v) => v?.toLowerCase().includes(q))) : list;
  }, [d.units, unitQuery]);

  const tabs: { value: Tab; label: string }[] = [
    ...(perms.canSeeInventory ? [{ value: "inventario" as Tab, label: `Inventario · ${onHand.length}` }] : []),
    ...(perms.canSeePrices ? [{ value: "especiales" as Tab, label: `Precios especiales · ${d.customerPrices.length}` }] : []),
    ...(perms.canSeeInventory ? [{ value: "apartadas" as Tab, label: `Apartadas y asignadas · ${d.holds.length + allocated.length}` }] : []),
    ...(perms.canSeeSales ? [{ value: "cotizaciones" as Tab, label: `Cotizaciones · ${d.quotes.length}` }, { value: "pedidos" as Tab, label: `Pedidos abiertos · ${d.orders.length}` }] : []),
    ...(perms.canSeePurchases ? [{ value: "oc" as Tab, label: `OC abiertas · ${d.pos.length}` }] : []),
    ...(perms.canSeeInventory || perms.canSeePurchases ? [{ value: "transito" as Tab, label: tr("En tránsito · {sipl}", { sipl: transitUnits.length + d.sipl.length }) }] : []),
    { value: "info", label: "Info" },
  ];

  const topics = ["erp:catalog", ...(perms.canSeeInventory ? ["erp:inventory"] : []), ...(perms.canSeeSales ? ["erp:quotes:all", "erp:orders:all"] : []), ...(perms.canSeePurchases ? ["erp:purchasing:all"] : [])];

  return (
    <div className="space-y-5">
      <LiveRefresh topics={topics} />
      {/* Encabezado como vItem: tipo de producto y acciones */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3 text-sm">
          <Link href="/erp/lists/productos" className="text-(--ink-muted) hover:text-(--ink)">{tr("← Productos")}</Link>
          <span className="text-(--ink-muted)">/</span>
          <span className="font-medium text-(--ink)">{p.stock_kind === "existencia" ? tr("Producto de stock") : p.stock_kind === "sobre_pedido" ? "Producto sobre pedido" : "Insumo"}</span>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => window.print()}>{tr("Imprimir")}</Button>
          <Button size="sm" variant={perms.canManage ? "primary" : "secondary"} onClick={() => setEditing(true)}>{perms.canManage ? tr("Editar") : tr("Ver ficha completa")}</Button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr_1fr]">
        {/* Foto, nombre y atributos */}
        <Card className="space-y-4 p-5">
          <div className="flex gap-4">
            {photo ? (
              <div className="shrink-0 space-y-1 text-center">
                <a href={productImageUrl(p.image_path, "lg") ?? undefined} target="_blank" rel="noreferrer" title={tr("Ver en grande")}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo} alt={p.name} className="size-28 rounded-2xl object-cover" />
                </a>
                <a href={productImageUrl(p.image_path, "original") ?? undefined} target="_blank" rel="noreferrer" className="block text-[11px] text-(--ink-muted) underline-offset-2 hover:underline">
                  {tr("Ver original")}
                </a>
              </div>
            ) : (
              <span className="flex size-28 shrink-0 items-center justify-center rounded-2xl bg-(--surface-subtle) text-xs text-(--ink-muted)">{tr("Sin foto")}</span>
            )}
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-(--ink)">{p.name}</h1>
              <p className="mt-1 font-mono text-xs text-(--ink-muted)">SKU: {p.sku}{p.legacy_sku ? ` · Anterior: ${p.legacy_sku}` : ""}</p>
              {p.aliases?.length ? <p className="mt-1 text-xs text-(--ink-muted)">Nombre alterno: {p.aliases.join(", ")}</p> : null}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {p.is_active ? <Badge tone="ok">{tr("Activo")}</Badge> : <Badge>{tr("Inactivo")}</Badge>}
                <Badge tone="info">{tl(STOCK_KIND_LABEL[p.stock_kind as StockKind]) ?? p.stock_kind}</Badge>
                {isSlab && <Badge title={tr("Se controla por placa con número de serie")}>{tr("Serializado")}</Badge>}
              </div>
            </div>
          </div>
          <dl>
            <Attr label={tr("Tipo / Forma")}>{tl(PRODUCT_TYPE_LABEL[p.product_type as ProductType]) ?? p.product_type}</Attr>
            <Attr label={tr("Categoría")}>{p.category}</Attr>
            <Attr label={tr("Subcategoría")}>{p.material}</Attr>
            <Attr label={tr("Grupo / Serie")}>{p.collection}</Attr>
            <Attr label={tr("Acabado")}>{p.finish}</Attr>
            <Attr label={tr("Espesor")}>{thickness(p.thickness_mm)}</Attr>
            <Attr label={tr("Color base")}>{p.color}</Attr>
            <Attr label={tr("Medida típica")}>{p.default_length_cm && p.default_width_cm ? formatDims(p.default_length_cm, p.default_width_cm) : "—"}</Attr>
            {p.weight_kg ? <Attr label={tr("Peso")}>{`${p.weight_kg} kg`}</Attr> : null}
          </dl>
        </Card>

        {/* Precios, costos, reorden y unidades */}
        <Card className="space-y-4 p-5">
          {perms.canSeePrices && (
            <section>
              <h2 className="mb-1 text-sm font-semibold text-(--ink)">{tr("Precios de venta")}</h2>
              <dl>
                {d.prices.length ? d.prices.map((x) => (
                  <Attr key={x.id} label={tl(LIST_LABEL[x.price_list]) ?? x.price_list}>{`${formatMoney(x.price, x.currency_code)} / ${UNIT_SHORT[x.unit_code] ?? x.unit_code}`}</Attr>
                )) : <p className="text-sm text-(--ink-muted)">{tr("Sin precio de lista.")}</p>}
              </dl>
            </section>
          )}
          {perms.canSeeCosts && d.costs && (
            <section>
              <h2 className="mb-1 text-sm font-semibold text-(--ink)">{tr("Costos")} <span className="font-normal text-(--ink-muted)">(por {unit})</span></h2>
              <dl>
                <Attr label={tr("Costo aterrizado promedio")}>{d.costs.avgLanded != null ? formatMoney(d.costs.avgLanded, d.costs.currency) : "—"}</Attr>
                <Attr label={tr("Último costo aterrizado")}>{d.costs.lastLanded != null ? formatMoney(d.costs.lastLanded, d.costs.currency) : "—"}</Attr>
                <Attr label={tr("Costo FOB promedio")}>{d.costs.avgFob != null ? formatMoney(d.costs.avgFob, d.costs.currency) : "—"}</Attr>
                <Attr label={tr("Último costo FOB")}>{d.costs.lastFob != null ? formatMoney(d.costs.lastFob, d.costs.currency) : "—"}</Attr>
              </dl>
            </section>
          )}
          <section>
            <h2 className="mb-1 text-sm font-semibold text-(--ink)">{tr("Resurtido")}</h2>
            <dl>
              <Attr label={tr("Proveedor preferido")}>{p.sps_supplier_name}</Attr>
              <Attr label={tr("Mínimo para resurtir")}>{p.reorder_min_qty ? formatQty(p.reorder_min_qty, p.unit_code) : "—"}</Attr>
            </dl>
          </section>
          <section>
            <h2 className="mb-1 text-sm font-semibold text-(--ink)">{tr("Unidades")}</h2>
            <dl>
              <Attr label={tr("Unidad base")}>{`${p.unit_code} (${unit})`}</Attr>
              <Attr label={tr("Se vende por")}>{isSlab ? tr("Placa completa, medida en m²") : unit}</Attr>
            </dl>
          </section>
        </Card>

        {/* Origen y saldo de inventario */}
        <Card className="space-y-4 p-5">
          <section>
            <h2 className="mb-2 text-sm font-semibold text-(--ink)">{tr("Origen")}</h2>
            {p.origin ? <OriginMap origin={p.origin} className="h-40 w-full overflow-hidden rounded-xl" /> : <p className="text-sm text-(--ink-muted)">{tr("Sin país de origen.")}</p>}
          </section>
          {perms.canSeeInventory && p.stock_kind !== "sobre_pedido" && (
            <section>
              <h2 className="mb-1 text-sm font-semibold text-(--ink)">{tr("Saldo de inventario")}</h2>
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 text-sm">
                <span />
                <span className="text-right text-xs font-medium text-(--ink-muted)">{isSlab ? tr("Placas") : "Piezas"}</span>
                <span className="text-right text-xs font-medium text-(--ink-muted)">{unit}</span>
                {([
                  ["En bodega", balance.inStock],
                  ["Disponible", balance.available],
                  ["Apartada", balance.held],
                  ["Asignada a pedido", balance.allocated],
                  [tr("En tránsito"), balance.transit],
                ] as const).map(([label, v]) => (
                  <div key={label} className="contents">
                    <span className="border-b border-(--border-card) py-1.5 text-(--ink-muted)">{label}</span>
                    <span className="border-b border-(--border-card) py-1.5 text-right tabular-nums">{v.n}</span>
                    <span className="whitespace-nowrap border-b border-(--border-card) py-1.5 text-right font-medium tabular-nums">{formatQty(v.q, p.unit_code)}</span>
                  </div>
                ))}
                {perms.canSeePurchases && (
                  <div className="contents">
                    <span className="py-1.5 text-(--ink-muted)">{tr("En OC sin embarcar")}</span>
                    <span className="py-1.5 text-right text-(--ink-muted)">—</span>
                    <span className="whitespace-nowrap py-1.5 text-right font-medium tabular-nums">{formatQty(balance.onPo, p.unit_code)}</span>
                  </div>
                )}
              </div>
            </section>
          )}
        </Card>
      </div>

      {/* Pestañas (Inventory, Special Pricing, Allocated, Quotes, Open SOs, Open POs, In Transit, Info) */}
      <div className="overflow-x-auto print:hidden">
        <SegmentedControl label={tr("Sección")} size="sm" value={tab} onChange={setTab} options={tabs} />
      </div>

      {tab === "inventario" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SearchInput value={unitQuery} onChange={(e) => setUnitQuery(e.target.value)} placeholder={tr("Buscar serie, código, bloque, bundle, ubicación o cliente…")} aria-label={tr("Buscar placas")} className="max-w-md" />
            {shownUnits.length > 0 && (
              <a
                href={unitQuery.trim() && shownUnits.length <= 300 ? `/imprimir/etiquetas?placas=${shownUnits.map((u) => u.id).join(",")}` : `/imprimir/etiquetas?producto=${p.id}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-(--border-card) bg-white px-3 py-1.5 text-sm font-medium text-(--ink) hover:bg-(--surface-subtle)"
              >
                Imprimir etiquetas ({unitQuery.trim() && shownUnits.length <= 300 ? shownUnits.length : onHand.length})
              </a>
            )}
          </div>
          <Table>
            <THead>
              <tr>
                <TH>{tr("Serie")}</TH><TH>{tr("Código de barras")}</TH><TH>{tr("Bloque")}</TH><TH>{tr("Bundle")}</TH><TH>{tr("Núm. proveedor")}</TH><TH>{tr("Ubicación")}</TH>
                <TH className="text-right">{tr("Cantidad")}</TH><TH>{tr("Estado")}</TH><TH>{tr("Condición")}</TH>
              </tr>
            </THead>
            <tbody>
              {shownUnits.map((u) => (
                <TR key={u.id} className="cursor-pointer" onClick={() => router.push(`/erp/inventory/busqueda?placa=${u.id}`)}>
                  <TD className="font-mono text-xs font-semibold">{u.serial}{u.is_remnant && <span className="ml-1.5 font-sans text-[10px] text-(--ink-muted)">{tr("Retazo")}</span>}</TD>
                  <TD className="font-mono text-xs">{u.barcode ?? "—"}</TD>
                  <TD className="text-sm">{u.block ?? "—"}</TD>
                  <TD className="text-sm">{u.bundle ?? "—"}</TD>
                  <TD className="text-sm">{u.supplier_ref ?? u.supplier_barcode ?? "—"}</TD>
                  <TD className="text-sm">{[u.warehouse_code, u.location_code].filter(Boolean).join(" · ") || "—"}</TD>
                  <TD className="whitespace-nowrap text-right text-sm tabular-nums">
                    {isSlab && (u.length_cm ?? u.rec_length_cm ?? u.pl_length_cm) ? <span className="text-(--ink-muted)">{formatDims(u.length_cm ?? u.rec_length_cm ?? u.pl_length_cm, u.width_cm ?? u.rec_width_cm ?? u.pl_width_cm)} = </span> : null}
                    {formatQty(u.qty_on_hand, u.unit_code)}
                  </TD>
                  <TD>
                    <Badge tone={STOCK_STATUS_TONE[u.status]}>{tl(STOCK_STATUS_LABEL[u.status])}</Badge>
                    {u.hold_customer && <span className="block text-xs text-(--ink-muted)">{u.hold_customer}</span>}
                  </TD>
                  <TD><Badge tone={CONDITION_TONE[u.condition_status]}>{tl(CONDITION_LABEL[u.condition_status])}</Badge></TD>
                </TR>
              ))}
              {!shownUnits.length && <EmptyRow colSpan={9}>{onHand.length ? "Ninguna placa coincide." : tr("No hay existencia de este producto.")}</EmptyRow>}
            </tbody>
          </Table>
        </section>
      )}

      {tab === "especiales" && (
        <Table>
          <THead><tr><TH>{tr("Cliente")}</TH><TH className="text-right">{tr("Precio")}</TH><TH>{tr("Vigencia")}</TH><TH>{tr("Notas")}</TH></tr></THead>
          <tbody>
            {d.customerPrices.map((c) => (
              <TR key={c.id}>
                <TD className="text-sm font-medium">{accName(c.accounts)}</TD>
                <TD className="whitespace-nowrap text-right tabular-nums">{formatMoney(c.price, c.currency_code)} / {UNIT_SHORT[c.unit_code] ?? c.unit_code}</TD>
                <TD className="text-sm">{c.valid_from ? formatDate(c.valid_from) : "—"} – {c.valid_to ? formatDate(c.valid_to) : tr("sin fin")}</TD>
                <TD className="text-sm text-(--ink-muted)">{c.notes ?? ""}</TD>
              </TR>
            ))}
            {!d.customerPrices.length && <EmptyRow colSpan={4}>{tr("Sin precios especiales. Se dan de alta en Precios por cliente.")}</EmptyRow>}
          </tbody>
        </Table>
      )}

      {tab === "apartadas" && (
        <div className="space-y-4">
          <Table>
            <THead><tr><TH>{tr("Serie")}</TH><TH>{tr("Bloque / Bundle")}</TH><TH>{tr("Apartada para")}</TH><TH>{tr("Obra")}</TH><TH>{tr("Desde")}</TH></tr></THead>
            <tbody>
              {d.holds.map((h) => (
                <TR key={h.id}>
                  <TD className="font-mono text-xs"><Link href={`/erp/inventory/busqueda?placa=${h.stock_unit_id}`} className="hover:underline">{h.stock_units?.serial ?? "—"}</Link></TD>
                  <TD className="text-sm">{[h.stock_units?.block, h.stock_units?.bundle].filter(Boolean).join(" / ") || "—"}</TD>
                  <TD className="text-sm font-medium">{h.customer_name}</TD>
                  <TD className="text-sm">{h.project ?? "—"}</TD>
                  <TD className="text-sm">{formatDate(h.created_at)}</TD>
                </TR>
              ))}
              {!d.holds.length && <EmptyRow colSpan={5}>{tr("No hay placas apartadas.")}</EmptyRow>}
            </tbody>
          </Table>
          <Table>
            <THead><tr><TH>{tr("Serie")}</TH><TH>{tr("Bloque / Bundle")}</TH><TH className="text-right">{tr("Cantidad")}</TH><TH>{tr("Pedido")}</TH></tr></THead>
            <tbody>
              {allocated.map((u) => (
                <TR key={u.id}>
                  <TD className="font-mono text-xs">{u.serial}</TD>
                  <TD className="text-sm">{[u.block, u.bundle].filter(Boolean).join(" / ") || "—"}</TD>
                  <TD className="text-right tabular-nums">{formatQty(u.qty_on_hand, u.unit_code)}</TD>
                  <TD className="text-sm">{u.alloc_order_id ? <Link href={`/erp/sales/pedidos/${u.alloc_order_id}`} className="hover:underline">{u.alloc_order_folio ? tr("Pedido {alloc_order_folio}", { alloc_order_folio: u.alloc_order_folio }) : tr("Ver pedido")}</Link> : "—"}</TD>
                </TR>
              ))}
              {!allocated.length && <EmptyRow colSpan={4}>{tr("No hay placas asignadas a pedidos.")}</EmptyRow>}
            </tbody>
          </Table>
        </div>
      )}

      {tab === "cotizaciones" && (
        <Table>
          <THead><tr><TH>{tr("Cotización")}</TH><TH>{tr("Fecha")}</TH><TH>{tr("Cliente")}</TH><TH>{tr("Obra")}</TH><TH>{tr("Estado")}</TH><TH>{tr("Vence")}</TH><TH className="text-right">{tr("Cantidad")}</TH><TH className="text-right">{tr("Precio")}</TH><TH className="text-right">{tr("Importe")}</TH></tr></THead>
          <tbody>
            {d.quotes.map((l) => (
              <TR key={l.id}>
                <TD className="font-mono text-xs"><Link href={`/erp/sales/cotizaciones/${l.quotes.id}`} className="hover:underline">{l.quotes.folio}</Link></TD>
                <TD className="text-sm">{formatDate(l.quotes.created_at)}</TD>
                <TD className="text-sm font-medium">{accName(l.quotes.accounts)}</TD>
                <TD className="text-sm">{l.quotes.project_name ?? "—"}</TD>
                <TD><Badge tone="info">{tl(QUOTE_STATUS_LABEL[l.quotes.status]) ?? l.quotes.status}</Badge></TD>
                <TD className="text-sm">{formatDate(l.quotes.expiry_date)}</TD>
                <TD className="text-right tabular-nums">{formatQty(l.qty, l.unit_code)}</TD>
                <TD className="text-right tabular-nums">{formatMoney(l.unit_price, l.quotes.currency_code)}</TD>
                <TD className="text-right tabular-nums">{formatMoney(l.line_total, l.quotes.currency_code)}</TD>
              </TR>
            ))}
            {!d.quotes.length && <EmptyRow colSpan={9}>{tr("Ninguna cotización abierta incluye este producto.")}</EmptyRow>}
          </tbody>
        </Table>
      )}

      {tab === "pedidos" && (
        <Table>
          <THead><tr><TH>{tr("Pedido")}</TH><TH>{tr("Fecha")}</TH><TH>{tr("Cliente")}</TH><TH>{tr("Obra")}</TH><TH>{tr("Estado")}</TH><TH className="text-right">{tr("Cantidad")}</TH><TH className="text-right">{tr("Precio")}</TH><TH className="text-right">{tr("Importe")}</TH></tr></THead>
          <tbody>
            {d.orders.map((l) => (
              <TR key={l.id}>
                <TD className="font-mono text-xs"><Link href={`/erp/sales/pedidos/${l.sales_orders.id}`} className="hover:underline">{l.sales_orders.folio}</Link></TD>
                <TD className="text-sm">{formatDate(l.sales_orders.created_at)}</TD>
                <TD className="text-sm font-medium">{accName(l.sales_orders.accounts)}</TD>
                <TD className="text-sm">{l.sales_orders.project_name ?? "—"}</TD>
                <TD><Badge tone="info">{tl(ORDER_STATUS_LABEL[l.sales_orders.status]) ?? l.sales_orders.status}</Badge></TD>
                <TD className="text-right tabular-nums">{formatQty(l.qty, l.unit_code)}</TD>
                <TD className="text-right tabular-nums">{formatMoney(l.unit_price, l.sales_orders.currency_code)}</TD>
                <TD className="text-right tabular-nums">{formatMoney(l.line_total, l.sales_orders.currency_code)}</TD>
              </TR>
            ))}
            {!d.orders.length && <EmptyRow colSpan={8}>{tr("Ningún pedido abierto incluye este producto.")}</EmptyRow>}
          </tbody>
        </Table>
      )}

      {tab === "oc" && (
        <Table>
          <THead><tr><TH>{tr("OC")}</TH><TH>{tr("Fecha")}</TH><TH>{tr("Proveedor")}</TH><TH>{tr("Estado")}</TH><TH>{tr("Embarque solicitado")}</TH><TH>{tr("ETA")}</TH><TH className="text-right">{tr("Cantidad")}</TH></tr></THead>
          <tbody>
            {d.pos.map((l) => (
              <TR key={l.id}>
                <TD className="font-mono text-xs"><Link href={`/erp/purchases/ordenes/${l.purchase_orders.id}`} className="hover:underline">{l.purchase_orders.folio}</Link></TD>
                <TD className="text-sm">{formatDate(l.purchase_orders.created_at)}</TD>
                <TD className="text-sm font-medium">{accName(l.purchase_orders.accounts)}</TD>
                <TD><Badge tone="info">{tl(PO_STATUS_LABEL[l.purchase_orders.status]) ?? l.purchase_orders.status}</Badge></TD>
                <TD className="text-sm">{formatDate(l.purchase_orders.requested_ship_date)}</TD>
                <TD className="text-sm">{formatDate(l.eta)}</TD>
                <TD className="text-right tabular-nums">{formatQty(l.qty, l.unit_code)}</TD>
              </TR>
            ))}
            {!d.pos.length && <EmptyRow colSpan={7}>{tr("Ninguna orden de compra abierta incluye este producto.")}</EmptyRow>}
          </tbody>
        </Table>
      )}

      {tab === "transito" && (
        <div className="space-y-4">
          <Table>
            <THead><tr><TH>{tr("SIPL")}</TH><TH>{tr("Proveedor")}</TH><TH>{tr("Factura")}</TH><TH>{tr("Contenedor")}</TH><TH>{tr("Estado del envío")}</TH><TH>{tr("ETA")}</TH><TH className="text-right">{tr("Facturado")}</TH></tr></THead>
            <tbody>
              {d.sipl.map((s) => (
                <TR key={s.id}>
                  <TD className="font-mono text-xs"><Link href={`/erp/purchases/sipl/${s.supplier_invoices.id}`} className="hover:underline">{s.supplier_invoices.folio}</Link></TD>
                  <TD className="text-sm font-medium">{accName(s.supplier_invoices.accounts)}</TD>
                  <TD className="text-sm">{s.supplier_invoices.invoice_number ?? "—"}</TD>
                  <TD className="font-mono text-xs">{s.supplier_invoices.container_number ?? "—"}</TD>
                  <TD><Badge tone="info">{tl(TRANSIT_LABEL[s.supplier_invoices.transit_status]) ?? s.supplier_invoices.transit_status}</Badge></TD>
                  <TD className="text-sm">{formatDate(s.supplier_invoices.eta)}</TD>
                  <TD className="text-right tabular-nums">{formatQty(s.billed_qty, s.unit_code)}</TD>
                </TR>
              ))}
              {!d.sipl.length && <EmptyRow colSpan={7}>{tr("Nada en camino para este producto.")}</EmptyRow>}
            </tbody>
          </Table>
          {transitUnits.length > 0 && (
            <Table>
              <THead><tr><TH>{tr("Serie")}</TH><TH>{tr("Bloque")}</TH><TH>{tr("Bundle")}</TH><TH className="text-right">{tr("Cantidad (packing list)")}</TH></tr></THead>
              <tbody>
                {transitUnits.map((u) => (
                  <TR key={u.id}>
                    <TD className="font-mono text-xs">{u.serial}</TD>
                    <TD className="text-sm">{u.block ?? "—"}</TD>
                    <TD className="text-sm">{u.bundle ?? "—"}</TD>
                    <TD className="text-right tabular-nums">{formatQty(u.qty_on_hand, u.unit_code)}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}

      {tab === "info" && (
        <Card className="p-5">
          <dl className="grid gap-x-8 sm:grid-cols-2">
            <Attr label={tr("SKU")}>{p.sku}</Attr>
            <Attr label={tr("SKU anterior (SPS)")}>{p.legacy_sku}</Attr>
            <Attr label={tr("Origen del registro")}>{p.source === "sps" ? tr("Importado de SPS") : p.source === "manual" ? "Captura manual" : p.source}</Attr>
            <Attr label={tr("Última modificación")}>{formatDate(p.updated_at)}</Attr>
            <Attr label={tr("Notas")}>{p.notes}</Attr>
          </dl>
        </Card>
      )}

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
          remoteNotice={false}
          onClose={() => setEditing(false)}
          onSaved={(row) => {
            setOverride(row);
            setEditing(false);
            toast.ok("Producto guardado");
            router.refresh();
          }}
          onPrice={() => router.refresh()}
        />
      )}
    </div>
  );
}
