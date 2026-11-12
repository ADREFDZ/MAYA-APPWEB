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
import {
  PRODUCT_TYPE_LABEL,
  STOCK_STATUS_LABEL,
  STOCK_STATUS_TONE,
  UNIT_SHORT,
  areaM2,
  formatDims,
  formatMoney,
  formatQty,
  type ProductType,
} from "@/lib/erp/inventory";
import { registerStockUnit, relocateStockUnit, updateStockUnitInfo } from "./actions";
import { KindBadge, QtyCell, formatWhen, whereText } from "./movement-ui";
import { MOVEMENT_SELECT, STOCK_SELECT, type MovementRow, type StockRow } from "./shared";

type Option = { value: string; label: string };
type ProductOpt = { id: string; sku: string; name: string; unit_code: string };
type LocationOpt = { id: string; code: string; name: string | null; warehouse_id: string };
type StatusFilter = "existencia" | "todas" | "agotadas";

export function InventoryView({
  initialRows,
  products,
  warehouses,
  locations,
  suppliers,
  currencies,
  canManage,
  canSeeCosts,
}: {
  initialRows: StockRow[];
  products: ProductOpt[];
  warehouses: Option[];
  locations: LocationOpt[];
  suppliers: Option[];
  currencies: string[];
  canManage: boolean;
  canSeeCosts: boolean;
}) {
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("existencia");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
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
      const id = table === "stock_units" ? (record.id as string) : table === "inventory_movements" ? (record.stock_unit_id as string) : null;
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
      if (status === "existencia" && qty <= 0) return false;
      if (status === "agotadas" && qty > 0) return false;
      if (!q) return true;
      return [r.serial, r.barcode, r.sku, r.product_name, r.block, r.bundle, r.location_code, r.material].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, query, status]);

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
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por serie, producto, bloque, bundle o ubicación…" aria-label="Buscar en inventario" />
        </div>
        {canManage && (
          <Button onClick={() => setAdding(true)} disabled={!products.length || !warehouses.length} title={!products.length ? "Primero crea productos en el catálogo" : undefined}>
            + Alta de placa
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          label="Existencia"
          size="sm"
          value={status}
          onChange={setStatus}
          options={[
            { value: "existencia", label: "Con existencia" },
            { value: "agotadas", label: "Sin existencia" },
            { value: "todas", label: "Todas" },
          ]}
        />
        <p className="text-xs text-(--ink-muted) tabular-nums">
          {totals.units} {totals.units === 1 ? "registro" : "registros"} con existencia · {formatQty(totals.m2, "M2")}
          {totals.pieces ? ` · ${formatQty(totals.pieces, "PZA")}` : ""}
        </p>
      </div>
      {canManage && !products.length && <Alert tone="info">Para dar de alta placas primero crea los productos en el Catálogo de productos.</Alert>}

      <Table>
        <THead>
          <tr>
            <TH>Serie</TH>
            <TH>Producto</TH>
            <TH>Bloque / bundle</TH>
            <TH>Medidas</TH>
            <TH className="text-right">Existencia</TH>
            <TH>Ubicación</TH>
            <TH>Estado</TH>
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
              <TD className="whitespace-nowrap text-sm">{formatDims(r.length_cm, r.width_cm)}</TD>
              <TD className="text-right tabular-nums whitespace-nowrap">{formatQty(r.qty_on_hand, r.unit_code)}</TD>
              <TD>{r.location_code ?? <span className="text-(--ink-muted)">Sin ubicación</span>}</TD>
              <TD><Badge tone={STOCK_STATUS_TONE[r.status]}>{STOCK_STATUS_LABEL[r.status]}</Badge></TD>
            </TR>
          ))}
          {!visible.length && (
            <EmptyRow colSpan={7}>
              {rows.length ? "Nada coincide con la búsqueda o el filtro." : canManage ? "Aún no hay placas. Usa «+ Alta de placa» con datos de ejemplo para probar." : "Aún no hay placas registradas."}
            </EmptyRow>
          )}
        </tbody>
      </Table>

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
            toast.ok("Placa dada de alta");
            void refreshRow(id);
          }}
        />
      )}

      <UnitDrawer
        row={open}
        locations={locations}
        suppliers={suppliers}
        canManage={canManage}
        canSeeCosts={canSeeCosts}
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
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({ warehouse_id: warehouses[0]?.value ?? "", cost_currency: currencies.includes("USD") ? "USD" : currencies[0] ?? "MXN" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const set = (k: string, v: string | null) => setF((s) => ({ ...s, [k]: v ?? "" }));
  const product = products.find((p) => p.id === f.product_id);
  const isArea = product?.unit_code === "M2";
  const area = areaM2(Number(f.length_cm), Number(f.width_cm));
  const whLocations = locations.filter((l) => l.warehouse_id === f.warehouse_id);

  const submit = () =>
    start(async () => {
      const values: Record<string, string> = { ...f };
      if (isArea) delete values.qty;
      else { delete values.length_cm; delete values.width_cm; }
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
      title="Alta de placa"
      description="Para pruebas con datos de ejemplo. En la Fase 3 las placas se darán de alta al recibir el embarque."
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} disabled={pending}>{pending ? "Guardando…" : "Dar de alta"}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Producto *" htmlFor="a-product" error={errors.product_id}>
          <Combobox
            label="Producto"
            value={f.product_id || null}
            onChange={(v) => set("product_id", v)}
            placeholder="Elige el producto…"
            searchable
            options={products.map((p) => ({ value: p.id, label: p.name, hint: `${p.sku} · ${UNIT_SHORT[p.unit_code] ?? p.unit_code}`, keywords: p.sku }))}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {input("serial", "Serie *", { placeholder: "Número de serie de la placa" })}
          {input("barcode", "Código de barras")}
          {input("block", "Bloque")}
          {input("bundle", "Bundle")}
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
          {warehouses.length > 1 && (
            <Field label="Almacén *" htmlFor="a-wh" error={errors.warehouse_id}>
              <Select id="a-wh" value={f.warehouse_id} onChange={(e) => setF((s) => ({ ...s, warehouse_id: e.target.value, location_id: "" }))}>
                {warehouses.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Ubicación" htmlFor="a-loc" error={errors.location_id} hint={whLocations.length ? undefined : "Agrega racks o zonas en Catálogos del ERP → Ubicaciones."}>
            <Select id="a-loc" value={f.location_id ?? ""} onChange={(e) => set("location_id", e.target.value)} disabled={!whLocations.length}>
              <option value="">Sin ubicación</option>
              {whLocations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.name ? ` · ${l.name}` : ""}</option>)}
            </Select>
          </Field>
          {input("received_on", "Fecha de recepción", { type: "date" })}
          {suppliers.length > 0 && (
            <Field label="Proveedor" htmlFor="a-sup">
              <Select id="a-sup" value={f.supplier_id ?? ""} onChange={(e) => set("supplier_id", e.target.value)}>
                <option value="">—</option>
                {suppliers.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {canSeeCosts && (
          <div className="grid gap-4 rounded-2xl border border-(--border-card) p-4 sm:grid-cols-3">
            <p className="text-xs text-(--ink-muted) sm:col-span-3">Costos por unidad (opcional). Solo los ve quien tiene permiso de costos.</p>
            <Field label="Moneda" htmlFor="a-cur">
              <Select id="a-cur" value={f.cost_currency} onChange={(e) => set("cost_currency", e.target.value)}>
                {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
            {input("fob_cost", "Costo FOB", { inputMode: "decimal" })}
            {input("landed_cost", "Costo aterrizado", { inputMode: "decimal" })}
          </div>
        )}
        <Field label="Notas" htmlFor="a-notes">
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

function UnitDrawer({
  row,
  locations,
  suppliers,
  canManage,
  canSeeCosts,
  movesVersion,
  onClose,
  onChanged,
}: {
  row: StockRow | null;
  locations: LocationOpt[];
  suppliers: Option[];
  canManage: boolean;
  canSeeCosts: boolean;
  movesVersion: number;
  onClose: () => void;
  onChanged: (id: string) => void;
}) {
  const toast = useToast();
  const [moves, setMoves] = useState<MovementRow[] | null>(null);
  const [costs, setCosts] = useState<Costs>(null);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [info, setInfo] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const id = row?.id ?? null;
  const loadedFor = useRef<string | null>(null);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string | null>(null);

  // Datos editables: se reinician al abrir otra placa (no mientras se escribe).
  useEffect(() => {
    if (!row || loadedFor.current === row.id) return;
    loadedFor.current = row.id;
    setBaseUpdatedAt(row.updated_at);
    setInfo({ block: row.block ?? "", bundle: row.bundle ?? "", barcode: row.barcode ?? "", notes: row.notes ?? "", received_on: row.received_on ?? "", supplier_id: row.supplier_id ?? "" });
  }, [row]);

  useEffect(() => {
    if (!id) {
      loadedFor.current = null;
      setMoves(null);
      setCosts(null);
      return;
    }
    let cancelled = false;
    const sb = realtimeClient();
    (async () => {
      const [m, c, p] = await Promise.all([
        sb.from("inventory_movements").select(MOVEMENT_SELECT).eq("stock_unit_id", id).order("occurred_at", { ascending: false }).limit(200),
        canSeeCosts ? sb.from("stock_unit_costs").select("currency_code, fob_cost, landed_cost").eq("stock_unit_id", id).maybeSingle() : null,
        people.size ? null : sb.rpc("crm_people"),
      ]);
      if (cancelled) return;
      setMoves((m.data ?? []) as unknown as MovementRow[]);
      setCosts((c?.data as Costs) ?? null);
      if (p?.data) setPeople(new Map((p.data as { id: string; name: string }[]).map((x) => [x.id, x.name])));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, movesVersion, canSeeCosts]);

  if (!row) return <Drawer open={false} onClose={onClose}>{null}</Drawer>;
  const whLocations = locations.filter((l) => l.warehouse_id === row.warehouse_id);
  const original: Record<string, string> = { block: row.block ?? "", bundle: row.bundle ?? "", barcode: row.barcode ?? "", notes: row.notes ?? "", received_on: row.received_on ?? "", supplier_id: row.supplier_id ?? "" };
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
      toast.ok("Ubicación actualizada");
      onChanged(row.id);
    });

  return (
    <Drawer open={!!row} onClose={onClose} title={`Placa ${row.serial}`} width="max-w-2xl">
      <div className="space-y-6">
        {remoteChanged && <Alert tone="warning">Otra persona acaba de cambiar esta placa. Revisa antes de guardar o descarta tus cambios para ver la versión más reciente.</Alert>}
        <section className="space-y-1">
          <p className="text-lg font-medium text-(--ink)">{row.product_name}</p>
          <p className="text-sm text-(--ink-muted)">
            {row.sku} · {PRODUCT_TYPE_LABEL[row.product_type as ProductType] ?? row.product_type}
            {row.material ? ` · ${row.material}` : ""}{row.finish ? ` · ${row.finish}` : ""}{row.thickness_mm ? ` · ${Number(row.thickness_mm)} mm` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Badge tone={STOCK_STATUS_TONE[row.status]}>{STOCK_STATUS_LABEL[row.status]}</Badge>
            <Badge tone="inverse">{formatQty(row.qty_on_hand, row.unit_code)}</Badge>
            {row.length_cm && <span className="text-sm text-(--ink-muted)">{formatDims(row.length_cm, row.width_cm)}</span>}
            <span className="text-sm text-(--ink-muted)">· {row.warehouse_code}</span>
            {row.supplier_ref && <span className="text-sm text-(--ink-muted)">· Núm. proveedor {row.supplier_ref}</span>}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium text-(--ink)">Ubicación</h3>
          {canManage ? (
            <Select aria-label="Ubicación" value={row.location_id ?? ""} disabled={pending || !whLocations.length} onChange={(e) => relocate(e.target.value)}>
              <option value="">Sin ubicación</option>
              {whLocations.map((l) => <option key={l.id} value={l.id}>{l.code}{l.name ? ` · ${l.name}` : ""}</option>)}
            </Select>
          ) : (
            <p className="text-sm">{row.location_code ?? "Sin ubicación"}</p>
          )}
          {canManage && !whLocations.length && <p className="text-xs text-(--ink-muted)">Agrega racks o zonas en Catálogos del ERP → Ubicaciones.</p>}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-medium text-(--ink)">Datos de la placa</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {([["block", "Bloque"], ["bundle", "Bundle"], ["barcode", "Código de barras"]] as const).map(([k, label]) => (
              <Field key={k} label={label} htmlFor={`d-${k}`}>
                <Input id={`d-${k}`} value={info[k] ?? ""} disabled={!canManage} onChange={(e) => setInfo((s) => ({ ...s, [k]: e.target.value }))} />
              </Field>
            ))}
            <Field label="Fecha de recepción" htmlFor="d-rec">
              <Input id="d-rec" type="date" value={info.received_on ?? ""} disabled={!canManage} onChange={(e) => setInfo((s) => ({ ...s, received_on: e.target.value }))} />
            </Field>
            {(suppliers.length > 0 || row.supplier_id) && (
              <Field label="Proveedor" htmlFor="d-sup" className="sm:col-span-2">
                <Select id="d-sup" value={info.supplier_id ?? ""} disabled={!canManage} onChange={(e) => setInfo((s) => ({ ...s, supplier_id: e.target.value }))}>
                  <option value="">—</option>
                  {suppliers.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Notas" htmlFor="d-notes" className="sm:col-span-2">
              <Textarea id="d-notes" value={info.notes ?? ""} disabled={!canManage} onChange={(e) => setInfo((s) => ({ ...s, notes: e.target.value }))} />
            </Field>
          </div>
          {canManage && Object.keys(changed).length > 0 && (
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => { setInfo(original); setBaseUpdatedAt(row.updated_at); }}>Descartar</Button>
              <Button size="sm" onClick={saveInfo} disabled={pending}>Guardar cambios</Button>
            </div>
          )}
          <p className="text-xs text-(--ink-muted)">Las medidas y la cantidad no se editan: se corrigen con un ajuste (llega con la aprobación de ajustes).</p>
        </section>

        {canSeeCosts && (
          <section className="space-y-2">
            <h3 className="text-sm font-medium text-(--ink)">Costos por unidad</h3>
            {costs ? (
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt className="text-(--ink-muted)">FOB</dt><dd className="tabular-nums">{formatMoney(costs.fob_cost, costs.currency_code)}</dd>
                <dt className="text-(--ink-muted)">Aterrizado</dt><dd className="tabular-nums">{formatMoney(costs.landed_cost, costs.currency_code)}</dd>
              </dl>
            ) : (
              <p className="text-sm text-(--ink-muted)">Sin costos registrados.</p>
            )}
          </section>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-medium text-(--ink)">Historial de movimientos</h3>
          {moves === null ? (
            <p className="text-sm text-(--ink-muted)">Cargando…</p>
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
            <p className="text-sm text-(--ink-muted)">Sin movimientos.</p>
          )}
        </section>
      </div>
    </Drawer>
  );
}
