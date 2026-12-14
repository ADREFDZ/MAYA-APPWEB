"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Alert,
  Badge,
  Button,
  Combobox,
  Dialog,
  Drawer,
  EmptyRow,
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
import { setUrlParam } from "@/config/erp-screens";
import {
  CONDITION_LABEL,
  CONDITION_TONE,
  COST_CONCEPT_LABEL,
  MEASURE_STAGE_LABEL,
  PRODUCT_TYPE_LABEL,
  STOCK_STATUS_LABEL,
  STOCK_STATUS_TONE,
  UNIT_SHORT,
  areaM2,
  formatDims,
  formatMoney,
  formatQty,
  type MeasureStage,
  type ProductType,
} from "@/lib/erp/inventory";
import { receiveStockUnit, registerStockUnit, relocateStockUnit, setStockUnitCondition, setStockUnitMeasure, updateStockUnitInfo } from "./actions";
import { KindBadge, QtyCell, formatWhen, whereText } from "./movement-ui";
import { MaterialView } from "./material-view";
import { lifeSteps, type LifeStep } from "@/lib/erp/inventory-search";
import { productImageUrl } from "@/lib/erp/product-image";
import { MOVEMENT_SELECT, STOCK_SELECT, type MovementRow, type ProductInfo, type StockPerms, type StockRow } from "./shared";
import { AdjustBlock, HoldBlock } from "./stock-actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";

type Option = { value: string; label: string };
type ProductOpt = { id: string; sku: string; name: string; unit_code: string };
type LocationOpt = { id: string; code: string; name: string | null; warehouse_id: string };
type StatusFilter = "existencia" | "transito" | "todas" | "agotadas";

export function InventoryView({
  initialRows,
  catalog,
  products,
  warehouses,
  locations,
  suppliers,
  currencies,
  canManage,
  canSeeCosts,
  perms,
  canQuote = false,
  people = {},
  initialQuery = "",
  initialFilter = "existencia",
  initialView = "material",
  initialOpenId = null,
  initialType = null,
  initialWarehouse = null,
}: {
  initialRows: StockRow[];
  catalog: ProductInfo[];
  products: ProductOpt[];
  warehouses: Option[];
  locations: LocationOpt[];
  suppliers: Option[];
  currencies: string[];
  canManage: boolean;
  canSeeCosts: boolean;
  perms: StockPerms;
  /** Puede agregar placas a cotizaciones (erp.orders.manage). */
  canQuote?: boolean;
  people?: Record<string, string>;
  /** Texto inicial del buscador (?q= en la dirección). */
  initialQuery?: string;
  initialFilter?: StatusFilter;
  initialView?: "material" | "placa";
  initialOpenId?: string | null;
  initialType?: string | null;
  initialWarehouse?: string | null;
}) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState<StatusFilter>(initialFilter);
  const [view, setView] = useState<"material" | "placa">(initialView);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [adding, setAdding] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string | null>(initialType);
  const [whFilter, setWhFilter] = useState<string | null>(initialWarehouse);
  const [movesVersion, setMovesVersion] = useState(0);

  /** Vuelve a pedir SOLO la placa que cambió (con su saldo recalculado) y la aplica en su lugar. */
  const refreshRow = async (id: string) => {
    const { data } = await realtimeClient().from("v_stock_units").select(STOCK_SELECT).eq("id", id).maybeSingle();
    if (!data) return;
    const row = data as unknown as StockRow;
    setRows((list) => {
      const i = list.findIndex((r) => r.id === id);
      if (i < 0) return [row, ...list];
      const next = [...list];
      next[i] = row;
      return next;
    });
    setFlash((s) => new Set(s).add(id));
  };

  const resync = async () => {
    const { data } = await realtimeClient().from("v_stock_units").select(STOCK_SELECT).order("created_at", { ascending: false }).limit(5000);
    if (data) setRows(data as unknown as StockRow[]);
    setMovesVersion((v) => v + 1);
  };
  useRealtime<Record<string, unknown>>(
    ["erp:inventory"],
    ({ table, record }) => {
      // Una importación de SPS manda un solo aviso al terminar: se recarga la lista una vez.
      if (table === "stock_imports") return void resync();
      if (!record) return;
      const id = table === "stock_units" ? (record.id as string) : ["inventory_movements", "stock_unit_measures", "stock_holds", "inventory_adjustments"].includes(table) ? (record.stock_unit_id as string) : null;
      if (!id) return;
      void refreshRow(id);
      if (table === "inventory_movements" && id === openId) setMovesVersion((v) => v + 1);
    },
    { onResync: () => void resync() },
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      const qty = Number(r.qty_on_hand);
      // Como en SPS: «en existencia» y «en packing list (tránsito)» son listas distintas.
      const transit = r.logistics_status === "en_transito";
      if (status === "transito") {
        if (!transit) return false;
      } else if (status !== "todas") {
        if (transit) return false;
        if (status === "existencia" && qty <= 0) return false;
        if (status === "agotadas" && qty > 0) return false;
      }
      if (typeFilter && r.product_type !== typeFilter) return false;
      if (whFilter && r.warehouse_code !== whFilter) return false;
      if (!q) return true;
      return [r.serial, r.barcode, r.sku, r.product_name, r.block, r.bundle, r.location_code, r.material].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, query, status, typeFilter, whFilter]);

  const totals = useMemo(() => {
    const t = { units: 0, m2: 0, pieces: 0 };
    for (const r of visible) {
      const q = Number(r.qty_on_hand);
      if (q <= 0) continue;
      t.units++;
      if (r.unit_code === "M2") t.m2 += q;
      else t.pieces += q;
    }
    return t;
  }, [visible]);

  const open = rows.find((r) => r.id === openId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[240px] flex-1">
          <SegmentedControl
            label={tr("Vista")}
            size="sm"
            value={view}
            onChange={(v) => { setView(v); setUrlParam("vista", v === "placa" ? "placas" : null); if (v === "material") setUrlParam("filtro", null); }}
            options={[
              { value: "material", label: "Por material" },
              { value: "placa", label: tr("Lista de placas") },
            ]}
          />
        </div>
        {canManage && (
          <Button onClick={() => setAdding(true)} disabled={!products.length || !warehouses.length} title={!products.length ? tr("Primero crea productos en el catálogo") : undefined}>
            {tr("+ Alta de placa")}
          </Button>
        )}
      </div>
      {canManage && !products.length && <Alert tone="info">{tr("Para dar de alta placas primero crea los productos en el Catálogo de productos.")}</Alert>}
      {view === "material" ? (
        <MaterialView
          rows={rows}
          catalog={catalog}
          flash={flash}
          onOpen={setOpenId}
          onChanged={(id) => void refreshRow(id)}
          userId={perms.userId}
          people={people}
          canHold={perms.hold}
          canQuote={canQuote}
          initialQuery={initialQuery}
        />
      ) : (
      <>
      <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar por serie, producto, bloque, bundle o ubicación…")} aria-label={tr("Buscar en inventario")} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          label={tr("Existencia")}
          size="sm"
          value={status}
          onChange={(v) => { setStatus(v); setUrlParam("filtro", v === "existencia" ? null : v); setUrlParam("vista", v === "existencia" ? "placas" : null); }}
          options={[
            { value: "existencia", label: "Con existencia" },
            { value: "transito", label: tr("En tránsito") },
            { value: "agotadas", label: "Sin existencia" },
            { value: "todas", label: "Todas" },
          ]}
        />
        {(typeFilter || whFilter) && (
          <div className="flex gap-2">
            {typeFilter && <Button size="sm" variant="pill" onClick={() => setTypeFilter(null)}>{tl(PRODUCT_TYPE_LABEL[typeFilter as ProductType]) ?? typeFilter} ✕</Button>}
            {whFilter && <Button size="sm" variant="pill" onClick={() => setWhFilter(null)}>{whFilter} ✕</Button>}
          </div>
        )}
        <p className="text-xs text-(--ink-muted) tabular-nums">
          {totals.units} {totals.units === 1 ? "registro" : "registros"} con existencia · {formatQty(totals.m2, "M2")}
          {totals.pieces ? ` · ${formatQty(totals.pieces, "PZA")}` : ""}
        </p>
      </div>

      <Table>
        <THead>
          <tr>
            <TH>{tr("Serie")}</TH>
            <TH>{tr("Producto")}</TH>
            <TH>{tr("Bloque / bundle")}</TH>
            <TH>{tr("Medidas")}</TH>
            <TH className="text-right">{tr("Existencia")}</TH>
            <TH>{tr("Ubicación")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => (
            <TR
              key={r.id}
              className={cn("cursor-pointer", flash.has(r.id) && "maya-row-flash")}
              onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}
              onClick={() => setOpenId(r.id)}
            >
              <TD className="font-mono text-xs">{r.serial}</TD>
              <TD>
                <span className="font-medium text-(--ink)">{r.product_name}</span>
                <span className="block text-xs text-(--ink-muted)">{r.sku}{r.finish ? ` · ${r.finish}` : ""}{r.thickness_mm ? ` · ${Number(r.thickness_mm)} mm` : ""}</span>
              </TD>
              <TD className="text-sm">{r.block || r.bundle ? `${r.block ?? "—"} / ${r.bundle ?? "—"}` : "—"}</TD>
              <TD className="whitespace-nowrap text-sm">{formatDims(r.length_cm ?? r.pl_length_cm, r.width_cm ?? r.pl_width_cm)}</TD>
              <TD className="text-right tabular-nums whitespace-nowrap">{formatQty(r.logistics_status === "en_transito" ? r.pl_qty : r.qty_on_hand, r.unit_code)}</TD>
              <TD>{r.location_code ?? <span className="text-(--ink-muted)">{r.logistics_status === "en_transito" ? tr("En tránsito") : tr("Sin ubicación")}</span>}</TD>
              <TD><StateBadges row={r} /></TD>
            </TR>
          ))}
          {!visible.length && (
            <EmptyRow colSpan={7}>
              {rows.length ? tr("Nada coincide con la búsqueda o el filtro.") : canManage ? tr("Aún no hay placas. Usa «+ Alta de placa» con datos de ejemplo para probar.") : tr("Aún no hay placas registradas.")}
            </EmptyRow>
          )}
        </tbody>
      </Table>
      </>
      )}

      {adding && (
        <AddDialog
          products={products}
          warehouses={warehouses}
          locations={locations}
          suppliers={suppliers}
          currencies={currencies}
          canSeeCosts={canSeeCosts}
          onClose={() => setAdding(false)}
          onCreated={(id) => {
            setAdding(false);
            toast.ok(tr("Placa dada de alta"));
            void refreshRow(id);
          }}
        />
      )}

      <UnitDrawer
        row={open}
        imageUrl={open ? productImageUrl(catalog.find((c) => c.id === open.product_id)?.image_path) : null}
        rows={rows}
        onOpen={setOpenId}
        warehouses={warehouses}
        locations={locations}
        suppliers={suppliers}
        canManage={canManage}
        canSeeCosts={canSeeCosts}
        perms={perms}
        movesVersion={movesVersion}
        onClose={() => setOpenId(null)}
        onChanged={(id) => void refreshRow(id)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Alta de placa o lote
// ---------------------------------------------------------------------------
function AddDialog({
  products,
  warehouses,
  locations,
  suppliers,
  currencies,
  canSeeCosts,
  onClose,
  onCreated,
}: {
  products: ProductOpt[];
  warehouses: Option[];
  locations: LocationOpt[];
  suppliers: Option[];
  currencies: string[];
  canSeeCosts: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({ logistics_status: "recibida", warehouse_id: warehouses[0]?.value ?? "", cost_currency: currencies.includes("USD") ? "USD" : currencies[0] ?? "MXN" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const set = (k: string, v: string | null) => setF((s) => ({ ...s, [k]: v ?? "" }));
  const product = products.find((p) => p.id === f.product_id);
  const isArea = product?.unit_code === "M2";
  const isTransit = f.logistics_status === "en_transito";
  const area = areaM2(Number(f.length_cm), Number(f.width_cm));
  const whLocations = locations.filter((l) => l.warehouse_id === f.warehouse_id);

  const submit = () =>
    start(async () => {
      const values: Record<string, string> = { ...f };
      if (isArea) delete values.qty;
      else { delete values.length_cm; delete values.width_cm; }
      if (isTransit) { delete values.warehouse_id; delete values.location_id; delete values.received_on; delete values.landed_cost; }
      if (!canSeeCosts) { delete values.fob_cost; delete values.landed_cost; delete values.cost_currency; }
      else if (!values.fob_cost && !values.landed_cost) delete values.cost_currency;
      const r = await registerStockUnit(values);
      if (!r.ok) {
        setErrors(r.fields ?? {});
        toast.error(r.error);
        return;
      }
      onCreated(r.data!.id);
    });

  const input = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} htmlFor={`a-${k}`} error={errors[k]}>
      <Input id={`a-${k}`} value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} aria-invalid={!!errors[k]} {...props} />
    </Field>
  );

  return (
    <Dialog
      open
      size="lg"
      dismissible={false}
      onClose={onClose}
      title={tr("Alta de placa")}
      description={tr("Carga manual. «En tránsito» crea la placa como en el packing list: sin almacén ni existencia hasta que se recibe.")}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button onClick={submit} disabled={pending}>{pending ? "Guardando…" : tr("Dar de alta")}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          label={tr("Dónde está la placa")}
          size="sm"
          value={isTransit ? "en_transito" : "recibida"}
          onChange={(v) => set("logistics_status", v)}
          options={[
            { value: "recibida", label: "En existencia" },
            { value: "en_transito", label: tr("En tránsito (packing list)") },
          ]}
        />
        <Field label={tr("Producto *")} htmlFor="a-product" error={errors.product_id}>
          <Combobox
            label={tr("Producto")}
            value={f.product_id || null}
            onChange={(v) => set("product_id", v)}
            placeholder={tr("Elige el producto…")}
            searchable
            options={products.map((p) => ({ value: p.id, label: p.name, hint: `${p.sku} · ${UNIT_SHORT[p.unit_code] ?? p.unit_code}`, keywords: p.sku }))}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {input("serial", "Serie *", { placeholder: tr("Número de serie de la placa") })}
          {input("barcode", tr("Código de barras"))}
          {input("block", "Bloque")}
          {input("bundle", "Bundle")}
          {input("supplier_ref", tr("Núm. del proveedor"))}
          {input("supplier_barcode", tr("Código del proveedor"))}
          {isArea ? (
            <>
              {input("length_cm", "Largo (cm) *", { inputMode: "decimal" })}
              {input("width_cm", "Ancho (cm) *", { inputMode: "decimal" })}
              <p className="text-sm text-(--ink-muted) sm:col-span-2">
                Superficie: <span className="font-medium text-(--ink) tabular-nums">{area ? formatQty(area, "M2") : "—"}</span>
              </p>
            </>
          ) : product ? (
            input("qty", `Cantidad (${UNIT_SHORT[product.unit_code] ?? product.unit_code}) *`, { inputMode: "decimal" })
          ) : null}
          {!isTransit && warehouses.length > 1 && (
            <Field label={tr("Almacén *")} htmlFor="a-wh" error={errors.warehouse_id}>
              <Select id="a-wh" value={f.warehouse_id} onChange={(e) => setF((s) => ({ ...s, warehouse_id: e.target.value, location_id: "" }))}>
                {warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
              </Select>
            </Field>
          )}
          {!isTransit && <Field label={tr("Ubicación")} htmlFor="a-loc" error={errors.location_id} hint={whLocations.length ? undefined : tr("Agrega racks o zonas en Catálogos del ERP → Ubicaciones.")}>
            <Select id="a-loc" value={f.location_id ?? ""} onChange={(e) => set("location_id", e.target.value)} disabled={!whLocations.length}>
              <option value="">{tr("Sin ubicación")}</option>
              {whLocations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.name ? ` · ${l.name}` : ""}</option>)}
            </Select>
          </Field>}
          {!isTransit && input("received_on", tr("Fecha de recepción"), { type: "date" })}
          {suppliers.length > 0 && (
            <Field label={tr("Proveedor")} htmlFor="a-sup">
              <Select id="a-sup" value={f.supplier_id ?? ""} onChange={(e) => set("supplier_id", e.target.value)}>
                <option value="">—</option>
                {suppliers.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {canSeeCosts && (
          <div className="grid gap-4 rounded-2xl border border-(--border-card) p-4 sm:grid-cols-3">
            <p className="text-xs text-(--ink-muted) sm:col-span-3">{tr("Costos por unidad (opcional). Solo los ve quien tiene permiso de costos.")}</p>
            <Field label={tr("Moneda")} htmlFor="a-cur">
              <Select id="a-cur" value={f.cost_currency} onChange={(e) => set("cost_currency", e.target.value)}>
                {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
            {input("fob_cost", "Costo FOB", { inputMode: "decimal" })}
            {!isTransit && input("landed_cost", "Costo aterrizado", { inputMode: "decimal" })}
          </div>
        )}
        <Field label={tr("Notas")} htmlFor="a-notes">
          <Textarea id="a-notes" value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Detalle de una placa: datos, ubicación, costos e historial
// ---------------------------------------------------------------------------
type Costs = { currency_code: string; fob_cost: number | null; landed_cost: number | null } | null;

type UnitTab = "detalle" | "historial" | "lote" | "costos";

function UnitDrawer({
  row,
  imageUrl = null,
  rows,
  onOpen,
  warehouses,
  locations,
  suppliers,
  canManage,
  canSeeCosts,
  perms,
  movesVersion,
  onClose,
  onChanged,
}: {
  row: StockRow | null;
  /** Foto del material (la placa todavía no tiene foto propia; llega con I-7). */
  imageUrl?: string | null;
  rows: StockRow[];
  onOpen: (id: string) => void;
  warehouses: Option[];
  locations: LocationOpt[];
  suppliers: Option[];
  canManage: boolean;
  canSeeCosts: boolean;
  perms: StockPerms;
  movesVersion: number;
  onClose: () => void;
  onChanged: (id: string) => void;
}) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [moves, setMoves] = useState<MovementRow[] | null>(null);
  const [costs, setCosts] = useState<Costs>(null);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [info, setInfo] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const id = row?.id ?? null;
  const loadedFor = useRef<string | null>(null);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string | null>(null);
  const [tab, setTab] = useState<UnitTab>("detalle");
  const [editing, setEditing] = useState(false);
  const [delivery, setDelivery] = useState<{ status: string; folio: string | null; date: string | null } | null>(null);

  // Datos editables: se reinician al abrir otra placa (no mientras se escribe).
  useEffect(() => {
    if (!row || loadedFor.current === row.id) return;
    loadedFor.current = row.id;
    setBaseUpdatedAt(row.updated_at);
    setTab("detalle");
    setEditing(false);
    setInfo({ block: row.block ?? "", bundle: row.bundle ?? "", barcode: row.barcode ?? "", notes: row.notes ?? "", received_on: row.received_on ?? "", supplier_id: row.supplier_id ?? "", supplier_ref: row.supplier_ref ?? "", supplier_barcode: row.supplier_barcode ?? "" });
  }, [row]);

  useEffect(() => {
    if (!id) {
      loadedFor.current = null;
      setMoves(null);
      setCosts(null);
      setDelivery(null);
      return;
    }
    let cancelled = false;
    const sb = realtimeClient();
    (async () => {
      const [m, c, p, d] = await Promise.all([
        sb.from("inventory_movements").select(MOVEMENT_SELECT).eq("stock_unit_id", id).order("occurred_at", { ascending: false }).limit(200),
        canSeeCosts ? sb.from("stock_unit_costs").select("currency_code, fob_cost, landed_cost").eq("stock_unit_id", id).maybeSingle() : null,
        people.size ? null : sb.rpc("crm_people"),
        // Hoja de surtido o remisión más reciente de la placa (para la línea de vida).
        sb.from("sales_delivery_lines").select("sales_deliveries(folio, status, created_at, delivered_on)").eq("stock_unit_id", id).limit(20),
      ]);
      if (cancelled) return;
      const dels = ((d.data ?? []) as unknown as { sales_deliveries: { folio: string | null; status: string; created_at: string; delivered_on: string | null } | null }[])
        .map((x) => x.sales_deliveries)
        .filter((x): x is NonNullable<typeof x> => !!x && x.status !== "cancelada")
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      setDelivery(dels[0] ? { status: dels[0].status, folio: dels[0].folio, date: dels[0].delivered_on } : null);
      setMoves((m.data ?? []) as unknown as MovementRow[]);
      setCosts((c?.data as Costs) ?? null);
      if (p?.data) setPeople(new Map((p.data as { id: string; name: string }[]).map((x) => [x.id, x.name])));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, movesVersion, canSeeCosts]);

  if (!row) return null;
  const whLocations = locations.filter((l) => l.warehouse_id === row.warehouse_id);
  const original: Record<string, string> = { block: row.block ?? "", bundle: row.bundle ?? "", barcode: row.barcode ?? "", notes: row.notes ?? "", received_on: row.received_on ?? "", supplier_id: row.supplier_id ?? "", supplier_ref: row.supplier_ref ?? "", supplier_barcode: row.supplier_barcode ?? "" };
  const changed = Object.fromEntries(Object.entries(info).filter(([k, v]) => v !== original[k]));
  // Otra persona cambió la placa mientras aquí hay cambios sin guardar: aviso discreto.
  const remoteChanged = Object.keys(changed).length > 0 && !!baseUpdatedAt && row.updated_at !== baseUpdatedAt;

  const saveInfo = () =>
    start(async () => {
      const r = await updateStockUnitInfo(row.id, changed);
      if (!r.ok) return void toast.error(r.error);
      toast.ok("Datos guardados");
      loadedFor.current = null; // al llegar la versión guardada se vuelven a tomar sus datos
      onChanged(row.id);
    });

  const relocate = (locationId: string) =>
    start(async () => {
      const r = await relocateStockUnit(row.id, locationId || null);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Ubicación actualizada"));
      onChanged(row.id);
    });

  const supplierName = suppliers.find((x) => x.value === row.supplier_id)?.label ?? null;
  const transit = row.logistics_status === "en_transito";
  // Serie, material, bloque, bundle, núm. del proveedor y fecha ya están en la cabecera del panel.
  const facts: [string, React.ReactNode][] = [
    [tr("Ubicación"), transit ? tr("En tránsito") : [row.warehouse_code, row.location_code].filter(Boolean).join(" · ") || "—"],
    ["Proveedor", supplierName ?? "—"],
    ["Tipo", tl(PRODUCT_TYPE_LABEL[row.product_type as ProductType]) ?? row.product_type],
    ["Acabado y espesor", [row.finish, row.thickness_mm ? `${Number(row.thickness_mm)} mm` : null].filter(Boolean).join(" · ") || "—"],
    [tr("Código de barras"), row.barcode ?? "—"],
    [tr("Código anterior"), row.supplier_barcode ?? "—"],
    ["SKU", <span key="k" className="font-mono text-xs">{row.sku}</span>],
  ];

  const lotKey = row.block ? "block" : row.bundle ? "bundle" : null;
  const lotCount = lotKey ? rows.filter((r) => r.product_id === row.product_id && r[lotKey] === row[lotKey]).length : 0;
  const steps = lifeSteps({
    transit,
    receivedOn: row.received_on ?? (moves ?? []).filter((m) => m.kind === "recepcion" || m.kind === "alta").map((m) => m.occurred_at.slice(0, 10)).sort()[0] ?? null,
    status: row.status,
    heldAt: row.held_at,
    orderFolio: row.alloc_order_folio ?? null,
    delivery,
    exitDate: (moves ?? []).find((m) => m.kind === "salida")?.occurred_at.slice(0, 10) ?? null,
  });
  const len = row.length_cm ?? row.rec_length_cm ?? row.pl_length_cm;
  const wid = row.width_cm ?? row.rec_width_cm ?? row.pl_width_cm;
  const goTo = (t: UnitTab, anchor: string) => {
    setTab(t);
    requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <Drawer
      open={!!row}
      onClose={onClose}
      width="sm:max-w-2xl"
      label={tr("Placa {serial}", { serial: row.serial })}
      header={
        <div className="border-b border-(--border-card) px-6 pb-4 pt-5">
          <div className="flex items-start gap-4">
            <span className="relative size-20 shrink-0 overflow-hidden rounded-xl bg-(--surface-subtle)">
              {imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="" className="size-full object-cover" />
              ) : (
                <svg className="absolute inset-0 m-auto size-6 text-(--ink-muted)" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="m4 16 4.5-4.5 3.5 3.5 2.5-2.5L20 18" /></svg>
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-mono text-lg font-medium text-(--ink)">{row.serial}</h2>
                <StateBadges row={row} />
              </div>
              <p className="truncate text-sm font-medium text-(--ink)">{row.product_name}</p>
              <p className="truncate text-xs text-(--ink-muted)">{[row.block && `Bloque ${row.block}`, row.bundle && `Bundle ${row.bundle}`, row.supplier_ref && `Prov. ${row.supplier_ref}`, row.barcode].filter(Boolean).join(" · ") || row.sku}</p>
              <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <div><dt className="text-[11px] text-(--ink-muted)">{tr("Medidas")}</dt><dd className="font-medium tabular-nums">{len && wid ? formatDims(len, wid) : "—"}</dd></div>
                <div><dt className="text-[11px] text-(--ink-muted)">{tr("Cantidad")}</dt><dd className="font-medium tabular-nums">{formatQty(transit ? row.pl_qty : row.qty_on_hand, row.unit_code)}</dd></div>
                <div><dt className="text-[11px] text-(--ink-muted)">{transit ? "Llega" : "Recibida"}</dt><dd className="font-medium">{transit ? tr("En tránsito") : row.received_on ? fmtDay(row.received_on) : "—"}</dd></div>
              </dl>
            </div>
            <button type="button" onClick={onClose} aria-label={tr("Cerrar")} className="flex size-8 shrink-0 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
              <svg className="size-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" /></svg>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5 px-6 py-5">
        {remoteChanged && <Alert tone="warning">{tr("Otra persona acaba de cambiar esta placa. Revisa antes de guardar o descarta tus cambios para ver la versión más reciente.")}</Alert>}

        {/* Quién la tiene y hasta cuándo (apartado o pedido), visible en todas las pestañas. */}
        <HoldBlock row={row} perms={perms} people={people} onChanged={onChanged} />

        <LifeLine steps={steps} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            label={tr("Sección de la ficha")}
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: "detalle" as UnitTab, label: "Detalle" },
              { value: "historial" as UnitTab, label: "Historial" },
              { value: "lote" as UnitTab, label: lotKey ? `Mismo ${lotKey === "block" ? "bloque" : "bundle"} (${lotCount})` : "Mismo lote" },
              ...(canSeeCosts ? [{ value: "costos" as UnitTab, label: "Costos" }] : []),
            ]}
          />
          <div className="flex flex-wrap items-center gap-1">
            <a href={`/imprimir/etiquetas?placas=${row.id}`} target="_blank" rel="noreferrer" className="rounded-full border border-(--border-card) px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--surface-subtle)">{tr("Etiqueta")}</a>
            {canManage && row.unit_code === "M2" && !transit && <button type="button" onClick={() => goTo("detalle", "ficha-medidas")} className="rounded-full border border-(--border-card) px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--surface-subtle)">{tr("Remedir")}</button>}
            {perms.adjust && !transit && row.condition_status !== "baja" && <button type="button" onClick={() => goTo("historial", "ficha-ajuste")} className="rounded-full border border-(--border-card) px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--surface-subtle)">{tr("Proponer ajuste")}</button>}
          </div>
        </div>

        {tab === "detalle" && (
          <>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl border border-(--border-card) p-4 text-sm sm:grid-cols-4">
              {facts.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-(--ink-muted)">{label}</dt>
                  <dd className="truncate font-medium text-(--ink)">{value}</dd>
                </div>
              ))}
            </dl>

            <div id="ficha-medidas" className="scroll-mt-4">
              <MeasuresBlock row={row} costs={canSeeCosts ? costs : null} canManage={canManage} onChanged={onChanged} />
            </div>

            {canManage && !editing && (
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>{tr("Editar datos de la placa")}</Button>
            )}
            {(editing || (!canManage && row.notes)) && (
            <section className="space-y-3">
              <h3 className="text-sm font-medium text-(--ink)">{canManage ? tr("Editar datos de la placa") : "Notas"}</h3>
              <div className="grid gap-3 sm:grid-cols-3">
                {([["block", "Bloque"], ["bundle", "Bundle"], ["barcode", tr("Código de barras")], ["supplier_barcode", tr("Código del proveedor (anterior)")], ["supplier_ref", tr("Núm. del proveedor")]] as const).map(([k, label]) => (
                  <Field key={k} label={label} htmlFor={`d-${k}`}>
                    <Input id={`d-${k}`} value={info[k] ?? ""} disabled={!canManage} onChange={(e) => setInfo((x) => ({ ...x, [k]: e.target.value }))} />
                  </Field>
                ))}
                <Field label={tr("Fecha de recepción")} htmlFor="d-rec">
                  <Input id="d-rec" type="date" value={info.received_on ?? ""} disabled={!canManage} onChange={(e) => setInfo((x) => ({ ...x, received_on: e.target.value }))} />
                </Field>
                {(suppliers.length > 0 || row.supplier_id) && (
                  <Field label={tr("Proveedor")} htmlFor="d-sup" className="sm:col-span-3">
                    <Select id="d-sup" value={info.supplier_id ?? ""} disabled={!canManage} onChange={(e) => setInfo((x) => ({ ...x, supplier_id: e.target.value }))}>
                      <option value="">—</option>
                      {suppliers.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                    </Select>
                  </Field>
                )}
                <Field label={tr("Notas")} htmlFor="d-notes" className="sm:col-span-3">
                  <Textarea id="d-notes" value={info.notes ?? ""} disabled={!canManage} onChange={(e) => setInfo((x) => ({ ...x, notes: e.target.value }))} />
                </Field>
              </div>
              {canManage && (
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => { setInfo(original); setBaseUpdatedAt(row.updated_at); setEditing(false); }}>{Object.keys(changed).length ? "Descartar" : tr("Cerrar")}</Button>
                  {Object.keys(changed).length > 0 && <Button size="sm" onClick={saveInfo} disabled={pending}>{tr("Guardar cambios")}</Button>}
                </div>
              )}
            </section>
            )}
          </>
        )}

        {tab === "historial" && (
          <>
            {transit ? (
              canManage ? <ReceiveBlock row={row} warehouses={warehouses} locations={locations} onChanged={onChanged} /> : <Alert tone="info">{tr("Esta placa viene en tránsito: todavía no se recibe en bodega.")}</Alert>
            ) : whLocations.length === 0 && !row.location_id ? null : (
              <section className="space-y-2">
                <h3 className="text-sm font-medium text-(--ink)">{tr("Ubicación actual")}</h3>
                {canManage ? (
                  <Select aria-label={tr("Ubicación")} value={row.location_id ?? ""} disabled={pending || !whLocations.length} onChange={(e) => relocate(e.target.value)}>
                    <option value="">{tr("Sin ubicación")}</option>
                    {whLocations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.name ? ` · ${l.name}` : ""}</option>)}
                  </Select>
                ) : (
                  <p className="text-sm">{row.location_code ?? tr("Sin ubicación")}</p>
                )}
                {canManage && !whLocations.length && <p className="text-xs text-(--ink-muted)">{tr("Agrega racks o zonas en Catálogos del ERP → Ubicaciones.")}</p>}
              </section>
            )}
            <div id="ficha-ajuste" className="scroll-mt-4">
              <AdjustBlock row={row} perms={perms} people={people} onChanged={onChanged} />
            </div>
            <section className="space-y-2">
              <h3 className="text-sm font-medium text-(--ink)">{tr("Historial de movimientos")}</h3>
              {moves === null ? (
                <p className="text-sm text-(--ink-muted)">{tr("Cargando…")}</p>
              ) : moves.length ? (
                <ol className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
                  {moves.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2"><KindBadge kind={m.kind} /> <span className="text-(--ink-muted)">{whereText(m)}</span></div>
                        <p className="text-xs text-(--ink-muted)">
                          {formatWhen(m.occurred_at)} · {m.created_by ? people.get(m.created_by) ?? "—" : "Sistema"}
                          {m.reference ? ` · ${m.reference}` : ""}{m.notes ? ` · ${m.notes}` : ""}
                        </p>
                      </div>
                      <span className="tabular-nums"><QtyCell qty={m.qty} unit={m.unit_code} /></span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-(--ink-muted)">{transit ? tr("Sin movimientos: la existencia empieza cuando se recibe.") : "Sin movimientos."}</p>
              )}
            </section>
          </>
        )}

        {tab === "lote" && <LotBlock row={row} rows={rows} onOpen={onOpen} />}

        {tab === "costos" && canSeeCosts && (
          <section className="space-y-3">
            <h3 className="text-sm font-medium text-(--ink)">{tr("Costo por unidad y de dónde sale")}</h3>
            {costs ? (
              <dl className="grid grid-cols-2 gap-2 text-sm sm:max-w-sm">
                <dt className="text-(--ink-muted)">{tr("FOB (packing list)")}</dt><dd className="text-right tabular-nums">{formatMoney(costs.fob_cost, costs.currency_code)}</dd>
                <dt className="text-(--ink-muted)">{tr("Aterrizado")}</dt><dd className="text-right tabular-nums">{formatMoney(costs.landed_cost, costs.currency_code)}</dd>
              </dl>
            ) : (
              <p className="text-sm text-(--ink-muted)">{tr("Sin costos registrados.")}</p>
            )}
            <CostLayers id={row.id} version={movesVersion} />
          </section>
        )}
      </div>
    </Drawer>
  );
}

const dayFmt = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDay = (d: string) => dayFmt.format(new Date(`${d.slice(0, 10)}T12:00:00Z`)).replace(".", "");

/** Línea de vida: recibida → apartada → pedido → surtida → entregada. */
function LifeLine({ steps }: { steps: LifeStep[] }) {
  const tr = useTr(ERP_INVENTORY);
  return (
    <ol className="flex items-start" aria-label={tr("Línea de vida de la placa")}>
      {steps.map((s, i) => {
        const on = s.state === "hecho" || s.state === "actual";
        return (
          <li key={s.key} className="relative flex flex-1 flex-col items-center text-center" aria-current={s.state === "actual" ? "step" : undefined}>
            {i > 0 && <span aria-hidden className={cn("absolute right-1/2 top-[5px] h-0.5 w-full", on ? "bg-(--ink)/70" : "bg-(--border-card)")} />}
            <span
              aria-hidden
              className={cn(
                "relative z-10 size-3 rounded-full border-2",
                s.state === "actual" ? "border-(--ink) bg-(--ink) ring-4 ring-(--ink)/10" : s.state === "hecho" ? "border-(--ink)/70 bg-(--ink)/70" : "border-(--border-card) bg-(--surface)",
              )}
            />
            <span className={cn("mt-1.5 text-[11px] leading-tight", on ? "font-medium text-(--ink)" : s.state === "omitido" ? "text-(--ink-muted) line-through decoration-(--ink-muted)/40" : "text-(--ink-muted)")}>{s.label}</span>
            <span className="text-[10px] text-(--ink-muted)">{s.date ? fmtDay(s.date) : s.state === "omitido" ? tr("no aplicó") : "—"}</span>
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Estados de la placa, como en SPS: logístico, disponibilidad, condición y remanente por separado
// ---------------------------------------------------------------------------
function StateBadges({ row }: { row: StockRow }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const transit = row.logistics_status === "en_transito";
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {transit && <Badge tone="info">{tr("En tránsito")}</Badge>}
      {(!transit || row.status !== "disponible") && <Badge tone={STOCK_STATUS_TONE[row.status]}>{tl(STOCK_STATUS_LABEL[row.status])}</Badge>}
      {row.condition_status !== "buena" && !(transit && row.condition_status === "pendiente_inspeccion") && (
        <Badge tone={CONDITION_TONE[row.condition_status]}>{tl(CONDITION_LABEL[row.condition_status])}</Badge>
      )}
      {row.is_remnant && <Badge tone="neutral">{tr("Remanente")}</Badge>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Tres medidas (packing list, recibida y actual), condición física y remanente
// ---------------------------------------------------------------------------
function MeasuresBlock({ row, costs, canManage, onChanged }: { row: StockRow; costs: Costs; canManage: boolean; onChanged: (id: string) => void }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [stage, setStage] = useState<MeasureStage>("actual");
  const [len, setLen] = useState("");
  const [wid, setWid] = useState("");
  const transit = row.logistics_status === "en_transito";
  const lines: { stage: MeasureStage; dims: string; qty: number | null }[] = [
    { stage: "packing_list", dims: formatDims(row.pl_length_cm, row.pl_width_cm), qty: row.pl_qty },
    { stage: "recibida", dims: formatDims(row.rec_length_cm, row.rec_width_cm), qty: row.rec_qty },
    { stage: "actual", dims: formatDims(row.length_cm, row.width_cm), qty: transit ? null : Number(row.qty_on_hand) },
  ];
  const unitCost = (st: MeasureStage) => (!costs ? null : st === "packing_list" ? costs.fob_cost : costs.landed_cost);
  const COST_NAME: Record<MeasureStage, string> = { packing_list: "FOB", recibida: "Aterrizado", actual: "Actual" };

  const saveMeasure = () =>
    start(async () => {
      const r = await setStockUnitMeasure(row.id, stage, { length_cm: len, width_cm: wid });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(`Medida ${tl(MEASURE_STAGE_LABEL[stage]).toLowerCase()} guardada`);
      setLen("");
      setWid("");
      onChanged(row.id);
    });
  const saveCondition = (value: string) =>
    start(async () => {
      const r = await setStockUnitCondition(row.id, value);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Condición actualizada"));
      onChanged(row.id);
    });
  const saveRemnant = (value: boolean) =>
    start(async () => {
      const r = await updateStockUnitInfo(row.id, { is_remnant: value ? "true" : "false" });
      if (!r.ok) return void toast.error(r.error);
      onChanged(row.id);
    });

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium text-(--ink)">{tr("Medidas y condición")}</h3>
      <div className="overflow-hidden rounded-2xl border border-(--border-card)">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-(--ink-muted)">
            <tr><th className="px-4 py-2 font-medium">{tr("Etapa")}</th><th className="px-4 py-2 font-medium">{tr("Medidas")}</th><th className="px-4 py-2 text-right font-medium">{tr("Área o cantidad")}</th>{costs && <><th className="px-4 py-2 text-right font-medium">{tr("Costo unitario")}</th><th className="px-4 py-2 text-right font-medium">{tr("Costo total")}</th><th className="px-4 py-2 font-medium">{tr("Costo")}</th></>}</tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {lines.map((l) => (
              <tr key={l.stage}>
                <td className="px-4 py-2">{tl(MEASURE_STAGE_LABEL[l.stage])}</td>
                <td className="px-4 py-2 whitespace-nowrap">{l.dims}</td>
                <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">{l.qty ? formatQty(l.qty, row.unit_code) : "—"}</td>
                {costs && (
                  <>
                    <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">{formatMoney(unitCost(l.stage), costs.currency_code)}</td>
                    <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">{l.qty && unitCost(l.stage) ? formatMoney(Number(unitCost(l.stage)) * Number(l.qty), costs.currency_code) : "—"}</td>
                    <td className="px-4 py-2 text-(--ink-muted)">{COST_NAME[l.stage]}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManage && row.unit_code === "M2" && (
        <div className="grid items-end gap-3 sm:grid-cols-[1.2fr_1fr_1fr_auto]">
          <Field label={tr("Capturar medida")} htmlFor="m-stage">
            <Select id="m-stage" value={stage} onChange={(e) => setStage(e.target.value as MeasureStage)}>
              {(["actual", "recibida", "packing_list"] as const).map((v) => <option key={v} value={v}>{tl(MEASURE_STAGE_LABEL[v])}</option>)}
            </Select>
          </Field>
          <Field label={tr("Largo (cm)")} htmlFor="m-len"><Input id="m-len" inputMode="decimal" value={len} onChange={(e) => setLen(e.target.value)} /></Field>
          <Field label={tr("Ancho (cm)")} htmlFor="m-wid"><Input id="m-wid" inputMode="decimal" value={wid} onChange={(e) => setWid(e.target.value)} /></Field>
          <Button size="sm" onClick={saveMeasure} disabled={pending || !len || !wid}>{tr("Guardar")}</Button>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Condición física")} htmlFor="m-cond">
          <Select id="m-cond" value={row.condition_status} disabled={!canManage || pending || row.condition_status === "baja"} onChange={(e) => saveCondition(e.target.value)}>
            {(["pendiente_inspeccion", "buena", "danada"] as const).map((v) => <option key={v} value={v}>{tl(CONDITION_LABEL[v])}</option>)}
            {row.condition_status === "baja" && <option value="baja">{CONDITION_LABEL.baja}</option>}
          </Select>
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={row.is_remnant} disabled={!canManage || pending} onChange={(e) => saveRemnant(e.target.checked)} />
          {tr("Es remanente")}
        </label>
      </div>
      <p className="text-xs text-(--ink-muted)">{tr("Las medidas no cambian la existencia. La baja se hará con un ajuste con motivo y aprobación.")}</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Recibir una placa en tránsito
// ---------------------------------------------------------------------------
function ReceiveBlock({ row, warehouses, locations, onChanged }: { row: StockRow; warehouses: Option[]; locations: LocationOpt[]; onChanged: (id: string) => void }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [f, setF] = useState<Record<string, string>>({ warehouse_id: warehouses[0]?.value ?? "", condition: "pendiente_inspeccion" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const isArea = row.unit_code === "M2";
  const whLocations = locations.filter((l) => l.warehouse_id === f.warehouse_id);

  const submit = () =>
    start(async () => {
      const r = await receiveStockUnit(row.id, f);
      if (!r.ok) {
        setErrors(r.fields ?? {});
        return void toast.error(r.error);
      }
      toast.ok(tr("Placa recibida"));
      onChanged(row.id);
    });

  return (
    <section className="space-y-3 rounded-2xl border border-(--border-card) p-4">
      <h3 className="text-sm font-medium text-(--ink)">{tr("Recibir en bodega")}</h3>
      <p className="text-xs text-(--ink-muted)">
        Viene en tránsito{row.pl_qty ? tr(" con {unit_code} según el packing list", { unit_code: formatQty(row.pl_qty, row.unit_code) }) : ""}. Al recibirla entra a la existencia.
        {isArea ? tr(" Deja las medidas vacías si llegó igual que en el packing list.") : ""}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {warehouses.length > 1 && (
          <Field label={tr("Almacén *")} htmlFor="r-wh" error={errors.warehouse_id}>
            <Select id="r-wh" value={f.warehouse_id} onChange={(e) => setF((s) => ({ ...s, warehouse_id: e.target.value, location_id: "" }))}>
              {warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
            </Select>
          </Field>
        )}
        <Field label={tr("Ubicación")} htmlFor="r-loc" error={errors.location_id}>
          <Select id="r-loc" value={f.location_id ?? ""} onChange={(e) => set("location_id", e.target.value)} disabled={!whLocations.length}>
            <option value="">{tr("Sin ubicación")}</option>
            {whLocations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.name ? ` · ${l.name}` : ""}</option>)}
          </Select>
        </Field>
        {isArea ? (
          <>
            <Field label={tr("Largo recibido (cm)")} htmlFor="r-len" error={errors.length_cm}><Input id="r-len" inputMode="decimal" value={f.length_cm ?? ""} onChange={(e) => set("length_cm", e.target.value)} /></Field>
            <Field label={tr("Ancho recibido (cm)")} htmlFor="r-wid" error={errors.width_cm}><Input id="r-wid" inputMode="decimal" value={f.width_cm ?? ""} onChange={(e) => set("width_cm", e.target.value)} /></Field>
          </>
        ) : (
          <Field label={`Cantidad recibida (${UNIT_SHORT[row.unit_code] ?? row.unit_code})`} htmlFor="r-qty" error={errors.qty}><Input id="r-qty" inputMode="decimal" value={f.qty ?? ""} onChange={(e) => set("qty", e.target.value)} /></Field>
        )}
        <Field label={tr("Fecha de recepción")} htmlFor="r-date" error={errors.received_on}><Input id="r-date" type="date" value={f.received_on ?? ""} onChange={(e) => set("received_on", e.target.value)} /></Field>
        <Field label={tr("Condición")} htmlFor="r-cond">
          <Select id="r-cond" value={f.condition} onChange={(e) => set("condition", e.target.value)}>
            {(["pendiente_inspeccion", "buena", "danada"] as const).map((v) => <option key={v} value={v}>{tl(CONDITION_LABEL[v])}</option>)}
          </Select>
        </Field>
      </div>
      <div className="flex justify-end">
        <Button size="sm" onClick={submit} disabled={pending || !f.warehouse_id}>{pending ? "Recibiendo…" : "Recibir placa"}</Button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Capas de costo: de dónde sale el costo aterrizado (solo quien ve costos)
// ---------------------------------------------------------------------------
type CostLayer = { id: string; concept: string; currency_code: string; unit_amount: number; source_ref: string | null; notes: string | null; occurred_on: string };

function CostLayers({ id, version }: { id: string; version: number }) {
  const tl = useTrLoose(ERP_LABELS);
  const [layers, setLayers] = useState<CostLayer[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await realtimeClient()
        .from("stock_unit_cost_layers")
        .select("id, concept, currency_code, unit_amount, source_ref, notes, occurred_on")
        .eq("stock_unit_id", id)
        .order("created_at", { ascending: true })
        .limit(100);
      if (!cancelled) setLayers((data ?? []) as unknown as CostLayer[]);
    })();
    return () => { cancelled = true; };
  }, [id, version]);
  if (!layers?.length) return null;
  return (
    <ol className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card) text-sm">
      {layers.map((l) => (
        <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
          <span>
            {tl(COST_CONCEPT_LABEL[l.concept]) ?? l.concept}
            <span className="block text-xs text-(--ink-muted)">{l.occurred_on}{l.source_ref ? ` · ${l.source_ref}` : ""}{l.notes ? ` · ${l.notes}` : ""}</span>
          </span>
          <span className="tabular-nums">{formatMoney(l.unit_amount, l.currency_code)}</span>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Mismo lote: las demás placas del mismo bloque (o bundle), para combinar vetas
// ---------------------------------------------------------------------------
function LotBlock({ row, rows, onOpen }: { row: StockRow; rows: StockRow[]; onOpen: (id: string) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const key = row.block ? "block" : row.bundle ? "bundle" : null;
  const lot = key ? rows.filter((r) => r.product_id === row.product_id && r[key] === row[key]).sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true })) : [];
  if (!key) return <p className="text-sm text-(--ink-muted)">{tr("Esta placa no tiene bloque ni bundle registrado, así que no se puede saber cuáles son de su mismo lote.")}</p>;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium text-(--ink)">{key === "block" ? `Bloque ${row.block}` : `Bundle ${row.bundle}`} · {lot.length} {lot.length === 1 ? "placa" : "placas"}</h3>
      <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
        <table className="w-full text-sm">
          <thead className="border-b border-(--border-card) text-left text-xs text-(--ink-muted)">
            <tr><th className="px-4 py-2 font-medium">{tr("Serie")}</th><th className="px-4 py-2 font-medium">{tr("Bundle")}</th><th className="px-4 py-2 font-medium">{tr("Núm. prov.")}</th><th className="px-4 py-2 text-right font-medium">{tr("Medidas y cantidad")}</th><th className="px-4 py-2 font-medium">{tr("Estado")}</th></tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {lot.map((u) => {
              const t = u.logistics_status === "en_transito";
              const len = u.length_cm ?? u.pl_length_cm;
              const wid = u.width_cm ?? u.pl_width_cm;
              return (
                <tr key={u.id} className={cn(u.id === row.id ? "bg-(--surface-subtle) font-medium" : "cursor-pointer hover:bg-(--surface-subtle)")} onClick={() => u.id !== row.id && onOpen(u.id)}>
                  <td className="px-4 py-2 font-mono text-xs">{u.serial}</td>
                  <td className="px-4 py-2">{u.bundle ?? "—"}</td>
                  <td className="px-4 py-2">{u.supplier_ref ?? "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">{len && wid ? `${formatDims(len, wid)} = ` : ""}{formatQty(t ? u.pl_qty : u.qty_on_hand, u.unit_code)}</td>
                  <td className="px-4 py-2"><StateBadges row={u} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-(--ink-muted)">{tr("Cuando existan pedidos, aquí también se verá quién compró placas de este lote.")}</p>
    </section>
  );
}
