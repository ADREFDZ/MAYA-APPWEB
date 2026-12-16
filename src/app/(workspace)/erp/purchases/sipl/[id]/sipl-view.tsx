"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Dialog, Field, Input, Select, Textarea, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { ownChangeAt } from "./own-change";
import { BackLink } from "@/components/layout/back-link";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { money } from "../../../sales/shared";
import { addSlabs, cancelSipl, removeSlab, updateSipl } from "../../actions";
import {
  INCOTERMS, SHIPMENT_METHOD_LABEL, SIPL_STATUS_LABEL, SIPL_STATUS_TONE, TRANSIT_LABEL, TRANSIT_STATUSES,
  fmtDate, measureOf, supplierName, today, type LandedData, type SiplLine, type SiplRow, type SiplSlab, type TransitStatus,
} from "../../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { dateFormat } from "@/lib/i18n/format";

type Wh = { id: string; code: string; name: string };
type Check = { result: "bien" | "danada" | "falta"; notes: string | null };
const whenFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });

/**
 * SIPL como en SPS: 1 captura del packing list (placas en tránsito con serie SIPL-n y código MSI) → 2 etiquetas →
 * 3 recibir inventario (Almacén) → 4 pagos (parte 2). Compras actualiza el estado del viaje mientras llega.
 */
export function SiplView({ sipl: s, lines, slabs, checks = {}, people, userId, canPurchase, canPackingList, canReceive, showCosts, landed = null, canBills = false }: {
  sipl: SiplRow; lines: SiplLine[]; slabs: SiplSlab[]; warehouses?: Wh[]; checks?: Record<string, Check>; people: Record<string, string>; userId: string;
  canPurchase: boolean; canPackingList: boolean; canReceive: boolean; showCosts: boolean; landed?: LandedData | null; canBills?: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<{ kind: "slabs"; line: SiplLine } | { kind: "cancel" | "shipment" } | null>(null);
  const [transit, setTransit] = useState<TransitStatus>(s.transit_status);
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));
  const open = s.status === "capturada";
  const byLine = useMemo(() => {
    const m = new Map<string, SiplSlab[]>();
    for (const u of slabs) m.set(u.supplier_invoice_line_id, [...(m.get(u.supplier_invoice_line_id) ?? []), u]);
    return m;
  }, [slabs]);
  const inTransit = slabs.filter((u) => u.logistics_status === "en_transito");
  const reviewed = inTransit.filter((u) => checks[u.id]).length;
  const missing = slabs.filter((u) => u.logistics_status === "en_transito" && checks[u.id]?.result === "falta");
  const step = s.status === "recibida" ? 3 : slabs.length ? 2 : 1;

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    ({ table, record }) => {
      // Un gasto nuevo, editado o cancelado de esta SIPL cambia su costo aterrizado.
      if (table === "vendor_bills" && record?.sipl_id === s.id) return void router.refresh();
      if (table !== "supplier_invoices" || record?.id !== s.id) return;
      if (Date.now() - own.current > 4000 && Date.now() - ownChangeAt() > 15000) setStale(true);
      if (typeof record.transit_status === "string") setTransit(record.transit_status as TransitStatus);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) =>
    start(async () => {
      own.current = Date.now();
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      setDialog(null);
      router.refresh();
    });

  // Estado del viaje: cambio al instante y se guarda solo ese campo; si falla, se regresa.
  const changeTransit = (v: TransitStatus) => {
    const prev = transit;
    setTransit(v);
    own.current = Date.now();
    start(async () => {
      const r = await updateSipl(s.id, { transit_status: v });
      if (!r.ok) {
        setTransit(prev);
        toast.error(r.error);
      }
    });
  };

  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/purchases/sipl" fallbackLabel="Facturas y packing lists" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-(--ink) sm:text-2xl">
            {tr("SIPL")} <span className="font-mono">{s.folio}</span>
            {s.warehouses?.code && <span className="text-(--ink-muted)"> @ {s.warehouses.code}</span>}
          </h1>
          <p className="mt-1 text-xs text-(--ink-muted)">
            Creada desde la <Link href={`/erp/purchases/ordenes/${s.po_id}`} className="font-medium text-(--ink) hover:underline">OC {s.purchase_orders?.folio}</Link> por {name(s.created_by)} el {whenFmt.format(new Date(s.created_at))}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={SIPL_STATUS_TONE[s.status]}>{tl(SIPL_STATUS_LABEL[s.status])}</Badge>
          {s.status !== "cancelada" && slabs.length > 0 && (
            <a href={`/imprimir/etiquetas?sipl=${s.id}`} target="_blank" rel="noreferrer" className="rounded-full px-3 py-1.5 text-sm font-medium text-(--ink) hover:bg-(--surface-subtle)">
              Etiquetas ({slabs.length})
            </a>
          )}
          {s.status !== "cancelada" && slabs.length > 0 && (
            <a href={`/imprimir/recepcion/${s.id}`} target="_blank" rel="noreferrer" className="rounded-full px-3 py-1.5 text-sm font-medium text-(--ink) hover:bg-(--surface-subtle)">
              {tr("Hoja de recepción")}
            </a>
          )}
          {open && canPurchase && <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "shipment" })}>{tr("Editar embarque")}</Button>}
          {open && canPurchase && <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel" })}>{tr("Cancelar")}</Button>}
        </div>
      </div>

      {s.status !== "cancelada" ? (
        <ol className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {["Packing list", "Etiquetas", "Recibir inventario", "Pagos"].map((label, i) => {
            const done = i + 1 < step || (i + 1 === 3 && s.status === "recibida");
            const current = i + 1 === step && s.status !== "recibida";
            return (
              <li key={label} className={cn("rounded-xl border px-3 py-2", done || current ? "border-(--ink) text-(--ink)" : "border-(--border-card) text-(--ink-muted)", done && "bg-(--surface-subtle)")}>
                <span className="font-medium">{i + 1}. {label}</span>
                <span className="block text-(--ink-muted)">
                  {i === 0 && `${slabs.length} placa${slabs.length === 1 ? "" : "s"}`}
                  {i === 1 && (slabs.length ? tr("Listas para imprimir") : tr("Después del packing list"))}
                  {i === 2 && (s.received_on ? fmtDate(s.received_on) : open ? "Almacén" : "")}
                  {i === 3 && tr("Con Cuentas por pagar")}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <Alert tone="danger">Cancelada{s.cancel_reason ? `: ${s.cancel_reason}` : "."}</Alert>
      )}
      {stale && <Alert tone="info">{tr("Otra persona actualizó esta SIPL; ya ves la versión más reciente.")}</Alert>}
      {s.status === "recibida" && <Alert tone="info">Recibida por {name(s.received_by)} el {fmtDate(s.received_on)}. Las placas ya están en existencia con su costo.</Alert>}
      {s.status === "recibida" && missing.length > 0 && (
        <Alert tone="warning">{missing.length} placa{missing.length === 1 ? "" : "s"} no llegaron ({missing.map((u) => u.serial).join(", ")}): quedan como faltantes para el reclamo al proveedor.</Alert>
      )}

      <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Info label={tr("Proveedor")} value={supplierName(s.accounts)} />
        <Info label={tr("Factura del proveedor")} value={[s.invoice_number, s.invoice_date && fmtDate(s.invoice_date)].filter(Boolean).join(" · ") || "—"} />
        <Info label={tr("Vence")} value={fmtDate(s.due_date)} />
        <Info label={tr("Condiciones de pago")} value={s.payment_terms_text ?? "—"} />
        <Info label={tr("Embarque (B/L)")} value={fmtDate(s.bl_date)} />
        <Info label={tr("ETA")} value={fmtDate(s.eta)} />
        <Info label={tr("Método · Incoterm")} value={[s.shipment_method && tl(SHIPMENT_METHOD_LABEL[s.shipment_method]), s.shipment_terms].filter(Boolean).join(" · ") || "—"} />
        <div className="min-w-0">
          <p className="text-[11px] text-(--ink-muted)">{tr("Estado del viaje")}</p>
          {open && canPurchase ? (
            <Select aria-label={tr("Estado del viaje")} className="mt-0.5 h-9" value={transit} onChange={(e) => changeTransit(e.target.value as TransitStatus)}>
              {TRANSIT_STATUSES.map((t) => <option key={t} value={t}>{tl(TRANSIT_LABEL[t])}</option>)}
            </Select>
          ) : (
            <p className="mt-0.5 font-medium text-(--ink)">{open ? tl(TRANSIT_LABEL[transit]) : "—"}</p>
          )}
        </div>
        <Info label={tr("Contenedores")} value={s.container_number ?? "—"} />
        <Info label={tr("BL · buque")} value={[s.bl_number, [s.vessel, s.voyage].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "—"} />
        <Info label={tr("Ruta")} value={s.port_loading || s.port_discharge ? `${s.port_loading ?? "—"} → ${s.port_discharge ?? "—"}` : "—"} />
        {(s.pedimento_number || s.customs_cleared_on) && (
          <Info label={tr("Pedimento")} value={[s.pedimento_number, s.customs_cleared_on && fmtDate(s.customs_cleared_on), s.pedimento_exchange_rate && `TC ${Number(s.pedimento_exchange_rate).toFixed(4)}`].filter(Boolean).join(" · ")} />
        )}
        <Info label={tr("Agente de carga")} value={s.freight_forwarder ?? "—"} />
        <Info label={tr("Moneda")} value={s.currency_code + (s.exchange_rate ? ` · TC ${Number(s.exchange_rate).toFixed(4)}` : "")} />
        {showCosts && <Info label={tr("Importe de la factura")} value={money(s.total, s.currency_code)} />}
        {s.notes && <Info label={tr("Notas impresas")} value={s.notes} />}
      </section>

      {lines.map((l) => {
        const units = byLine.get(l.id) ?? [];
        const plQty = units.reduce((t, u) => t + Number(measureOf(u, "packing_list")?.qty ?? 0), 0);
        const recQty = units.reduce((t, u) => t + Number(measureOf(u, "recibida")?.qty ?? 0), 0);
        return (
          <section key={l.id} className="overflow-hidden rounded-2xl border border-(--border-card)">
            <header className="flex flex-wrap items-center justify-between gap-3 bg-(--surface-subtle) px-4 py-3 text-xs">
              <div>
                <p className="font-semibold text-(--ink)">{l.description}</p>
                <p className="text-(--ink-muted)">{l.products?.sku ? <span className="font-mono">{l.products.sku}</span> : "Cargo extra"}</p>
              </div>
              <dl className="flex flex-wrap gap-x-5 gap-y-1 text-right">
                <Num label={tr("Facturado")} value={formatQty(l.billed_qty, l.unit_code)} />
                {l.product_id && <Num label={tr("Packing list")} value={formatQty(plQty, l.unit_code)} />}
                {l.product_id && <Num label={tr("Recibido")} value={recQty ? formatQty(recQty, l.unit_code) : "—"} />}
                {showCosts && <Num label={tr("Costo unitario")} value={money(l.unit_cost, s.currency_code)} />}
                {showCosts && <Num label={tr("Importe")} value={money(l.line_total, s.currency_code)} />}
                {landed && l.product_id && (() => {
                  const x = landed.lines.find((y) => y.line_id === l.id);
                  return x?.unit_landed != null ? <Num label={tr("Costo aterrizado unitario")} value={money(x.unit_landed, "MXN")} /> : null;
                })()}
              </dl>
              {open && canPackingList && l.product_id && <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "slabs", line: l })}>{tr("Capturar packing list")}</Button>}
            </header>
            {l.product_id && (
              units.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] text-xs">
                    <thead className="text-(--ink-muted)">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">{tr("Serie")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("Código")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("Bloque")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("Bundle")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("Núm. proveedor")}</th>
                        <th className="px-3 py-2 text-right font-medium">{tr("Packing list")}</th>
                        <th className="px-3 py-2 text-right font-medium">{tr("Recibida")}</th>
                        <th className="px-3 py-2 text-left font-medium">{tr("Estado")}</th>
                        <th className="w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-(--border-card)">
                      {units.map((u) => {
                        const pl = measureOf(u, "packing_list");
                        const rc = measureOf(u, "recibida");
                        return (
                          <tr key={u.id}>
                            <td className="px-3 py-2 font-mono font-semibold">{u.serial}</td>
                            <td className="px-3 py-2 font-mono">{u.barcode ?? ""}</td>
                            <td className="px-3 py-2">{u.block ?? ""}</td>
                            <td className="px-3 py-2">{u.bundle ?? ""}</td>
                            <td className="px-3 py-2">{u.supplier_ref ?? ""}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{pl ? <MeasureCell m={pl} unit={l.unit_code} /> : "—"}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{rc ? <MeasureCell m={rc} unit={l.unit_code} /> : ""}</td>
                            <td className="px-3 py-2">
                              {u.logistics_status === "en_transito" ? (checks[u.id]?.result === "falta" ? <span className="font-medium text-info">{tr("No llegó")}</span> : tr("En tránsito")) : u.condition_status === "danada" ? <span className="font-medium text-warning">{tr("En existencia · dañada")}</span> : "En existencia"}
                              {checks[u.id]?.notes && <span className="block text-(--ink-muted)">{checks[u.id]?.notes}</span>}
                            </td>
                            <td className="px-1 py-2">
                              {open && canPackingList && u.logistics_status === "en_transito" && (
                                <Button size="sm" variant="ghost" aria-label={`Quitar ${u.serial}`} disabled={pending} onClick={() => run(() => removeSlab(u.id), tr("Placa {serial} quitada", { serial: u.serial }))}>×</Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-4 py-4 text-xs text-(--ink-muted)">{open ? tr("Sin placas todavía. Captura o pega el packing list del proveedor.") : "Sin placas."}</p>
              )
            )}
          </section>
        );
      })}

      {landed && <LandedSection sipl={s} landed={landed} canBills={canBills} />}

      {open && (
        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-(--border-card) bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <p className="text-xs text-(--ink-muted)">
            {reviewed > 0
              ? tr("Recepción en curso: {reviewed} de {inTransit} placas revisadas.", { reviewed: reviewed, inTransit: inTransit.length })
              : !inTransit.length ? tr("Captura el packing list para poder recibir el contenedor.")
              : canReceive ? tr("Almacén: cuando llegue el contenedor, revisa las {inTransit} placas una por una.", { inTransit: inTransit.length }) : tr("Almacén recibe el inventario cuando llega.")}
          </p>
          {canReceive && inTransit.length > 0 && (
            <Link href={`/erp/purchases/sipl/${s.id}/recibir`} className="rounded-full bg-(--maya-neutral-black) px-4 py-2 text-sm font-medium text-white">
              {reviewed > 0 ? tr("Seguir recepción") : "Recibir contenedor"}
            </Link>
          )}
        </div>
      )}

      {dialog?.kind === "slabs" && (
        <SlabsDialog line={dialog.line} pending={pending} onClose={() => setDialog(null)} onSave={(rows) => run(() => addSlabs(dialog.line.id, rows), tr("{rows} placa{s} en tránsito", { rows: rows.length, s: rows.length === 1 ? "" : "s" }))} />
      )}
      {dialog?.kind === "shipment" && <ShipmentDialog sipl={s} pending={pending} onClose={() => setDialog(null)} onSave={(v) => run(() => updateSipl(s.id, v), "Embarque guardado")} />}
      {dialog?.kind === "cancel" && <CancelDialog folio={s.folio} pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => cancelSipl(s.id, t), "SIPL cancelada")} />}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-(--ink-muted)">{label}</p>
      <p className="mt-0.5 whitespace-pre-line font-medium text-(--ink)">{value}</p>
    </div>
  );
}
function Num({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-(--ink-muted)">{label}</dt>
      <dd className="font-medium tabular-nums text-(--ink)">{value}</dd>
    </div>
  );
}
function MeasureCell({ m, unit }: { m: { length_cm: number | null; width_cm: number | null; qty: number | null }; unit: string }) {
  return unit === "M2" ? (
    <>{formatDims(m.length_cm, m.width_cm)}<span className="block text-(--ink-muted)">{formatQty(m.qty, unit)}</span></>
  ) : (
    <>{formatQty(m.qty, unit)}</>
  );
}

// ------------------------------------------------------------------ packing list
type SlabInput = { block: string; bundle: string; length_cm: string; width_cm: string; thickness_mm: string; supplier_ref: string; qty: string };
const EMPTY_SLAB: SlabInput = { block: "", bundle: "", length_cm: "", width_cm: "", thickness_mm: "", supplier_ref: "", qty: "" };
const n = (v: string) => v.trim().replace(/\s/g, "").replace(/,(?=\d{1,2}$)/, ".").replace(/,/g, "");

/** Captura del packing list. Acepta pegar desde Excel (una placa por renglón, columnas separadas por tabulador). */
function SlabsDialog({ line, pending, onClose, onSave }: { line: SiplLine; pending: boolean; onClose: () => void; onSave: (rows: Record<string, unknown>[]) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const isM2 = line.unit_code === "M2";
  const [rows, setRows] = useState<SlabInput[]>([{ ...EMPTY_SLAB }]);
  const [paste, setPaste] = useState("");
  const cols: (keyof SlabInput)[] = isM2 ? ["block", "bundle", "length_cm", "width_cm", "thickness_mm", "supplier_ref"] : ["block", "bundle", "qty", "supplier_ref"];
  const labels: Record<keyof SlabInput, string> = { block: "Bloque", bundle: "Bundle", length_cm: "Largo (cm)", width_cm: "Ancho (cm)", thickness_mm: "Espesor (mm)", supplier_ref: "Núm. proveedor", qty: `Cantidad (${line.unit_code})` };
  const set = (i: number, k: keyof SlabInput, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const filled = rows.filter((r) => (isM2 ? r.length_cm && r.width_cm : r.qty));
  const m2 = isM2 ? filled.reduce((t, r) => t + (Number(n(r.length_cm)) * Number(n(r.width_cm))) / 10000, 0) : 0;
  const applyPaste = () => {
    const parsed = paste
      .split(/\r?\n/)
      .map((l) => l.split("\t"))
      .filter((c) => c.some((x) => x.trim()))
      .filter((c) => !/[a-z]{4,}/i.test(c[isM2 ? 2 : 2] ?? "")) // salta el encabezado
      .map((c) => Object.fromEntries(cols.map((k, i) => [k, (c[i] ?? "").trim()])) as Partial<SlabInput>)
      .map((r) => ({ ...EMPTY_SLAB, ...r }));
    if (!parsed.length) return;
    setRows((rs) => [...rs.filter((r) => Object.values(r).some(Boolean)), ...parsed]);
    setPaste("");
  };
  const save = () =>
    onSave(
      filled.map((r) => ({
        block: r.block, bundle: r.bundle, supplier_ref: r.supplier_ref,
        length_cm: isM2 ? n(r.length_cm) : null, width_cm: isM2 ? n(r.width_cm) : null, thickness_mm: isM2 ? n(r.thickness_mm) : null, qty: isM2 ? null : n(r.qty),
      })),
    );
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Packing list · ${line.description}`}
      description={isM2 ? tr("Una placa por renglón con sus medidas del packing list; los m² se calculan. La serie (SIPL-n) y el código MSI los pone el sistema.") : tr("Un renglón por lote con su cantidad.")}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-(--ink-muted)">{filled.length} {isM2 ? `placas · ${formatQty(m2, "M2")}` : "lotes"} · facturado {formatQty(line.billed_qty, line.unit_code)}</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
            <Button disabled={pending || !filled.length} onClick={save}>{tr("Guardar placas")}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Pegar desde Excel")} htmlFor="pl-paste" hint={tr("Columnas en este orden: {k}.", { k: cols.map((k) => labels[k]).join(" · ") })}>
          <Textarea id="pl-paste" rows={3} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={tr("Copia las celdas del packing list y pégalas aquí")} />
        </Field>
        <Button size="sm" variant="secondary" disabled={!paste.trim()} onClick={applyPaste}>{tr("Agregar lo pegado")}</Button>
        <div className="max-h-[45vh] overflow-auto rounded-xl border border-(--border-card)">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-(--surface-subtle) text-(--ink-muted)">
              <tr>
                <th className="w-8 px-2 py-2 text-left font-medium">#</th>
                {cols.map((k) => <th key={k} className="px-2 py-2 text-left font-medium">{labels[k]}</th>)}
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-(--border-card)">
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="px-2 py-1 text-(--ink-muted)">{i + 1}</td>
                  {cols.map((k) => (
                    <td key={k} className="px-1 py-1">
                      <Input aria-label={`${labels[k]} ${i + 1}`} className="h-9" inputMode={k === "block" || k === "bundle" || k === "supplier_ref" ? undefined : "decimal"} value={r[k]} onChange={(e) => set(i, k, e.target.value)} />
                    </td>
                  ))}
                  <td className="px-1 py-1"><Button size="sm" variant="ghost" aria-label={tr("Quitar")} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>×</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setRows((rs) => [...rs, { ...EMPTY_SLAB, block: rs.at(-1)?.block ?? "", bundle: rs.at(-1)?.bundle ?? "", thickness_mm: rs.at(-1)?.thickness_mm ?? "" }])}>{tr("+ Renglón")}</Button>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ embarque y cancelación
function ShipmentDialog({ sipl: s, pending, onClose, onSave }: { sipl: SiplRow; pending: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const initial = {
    invoice_number: s.invoice_number ?? "", invoice_date: s.invoice_date ?? "", due_date: s.due_date ?? "", bl_date: s.bl_date ?? "", eta: s.eta ?? "",
    shipment_method: s.shipment_method ?? "", shipment_terms: s.shipment_terms ?? "", container_number: s.container_number ?? "", freight_forwarder: s.freight_forwarder ?? "",
    exchange_rate: s.exchange_rate?.toString() ?? "", notes: s.notes ?? "", internal_notes: s.internal_notes ?? "",
    bl_number: s.bl_number ?? "", vessel: s.vessel ?? "", voyage: s.voyage ?? "", port_loading: s.port_loading ?? "", port_discharge: s.port_discharge ?? "",
    arrived_on: s.arrived_on ?? "", customs_cleared_on: s.customs_cleared_on ?? "", pedimento_number: s.pedimento_number ?? "",
    pedimento_exchange_rate: s.pedimento_exchange_rate?.toString() ?? "", gross_weight_kg: s.gross_weight_kg?.toString() ?? "",
  };
  const [v, setV] = useState(initial);
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  // Solo los campos que cambiaron.
  const changed = Object.fromEntries(Object.entries(v).filter(([k, val]) => val !== initial[k as keyof typeof initial]));
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Embarque · SIPL ${s.folio}`}
      size="lg"
      description={tr("Los cambios de fechas quedan en el seguimiento del embarque.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !Object.keys(changed).length} onClick={() => onSave(changed)}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={tr("Factura del proveedor")} htmlFor="sh-inv"><Input id="sh-inv" maxLength={80} {...f("invoice_number")} /></Field>
        <Field label={tr("Fecha de factura")} htmlFor="sh-invd"><Input id="sh-invd" type="date" {...f("invoice_date")} /></Field>
        <Field label={tr("Vence")} htmlFor="sh-due"><Input id="sh-due" type="date" {...f("due_date")} /></Field>
        <Field label={tr("Fecha de B/L")} htmlFor="sh-bl"><Input id="sh-bl" type="date" {...f("bl_date")} /></Field>
        <Field label={tr("ETA")} htmlFor="sh-eta"><Input id="sh-eta" type="date" {...f("eta")} /></Field>
        <Field label={tr("Llegó a puerto")} htmlFor="sh-arr"><Input id="sh-arr" type="date" max={today()} {...f("arrived_on")} /></Field>
        <Field label={tr("Despacho aduanal")} htmlFor="sh-clr"><Input id="sh-clr" type="date" max={today()} {...f("customs_cleared_on")} /></Field>
        <Field label={tr("Número de BL")} htmlFor="sh-bln"><Input id="sh-bln" maxLength={60} {...f("bl_number")} /></Field>
        <Field label={tr("Buque")} htmlFor="sh-ves"><Input id="sh-ves" maxLength={120} {...f("vessel")} /></Field>
        <Field label={tr("Viaje")} htmlFor="sh-voy"><Input id="sh-voy" maxLength={40} {...f("voyage")} /></Field>
        <Field label={tr("Puerto de carga")} htmlFor="sh-pol"><Input id="sh-pol" maxLength={80} {...f("port_loading")} /></Field>
        <Field label={tr("Puerto de descarga")} htmlFor="sh-pod"><Input id="sh-pod" maxLength={80} {...f("port_discharge")} /></Field>
        <Field label={tr("Peso bruto (kg)")} htmlFor="sh-kg"><Input id="sh-kg" inputMode="decimal" {...f("gross_weight_kg")} /></Field>
        <Field label={tr("Contenedores")} htmlFor="sh-cont" className="sm:col-span-2"><Input id="sh-cont" maxLength={200} placeholder="CMAU2565910, TLLU2821510" {...f("container_number")} /></Field>
        <Field label={tr("Pedimento")} htmlFor="sh-ped"><Input id="sh-ped" maxLength={40} {...f("pedimento_number")} /></Field>
        <Field label={tr("Tipo de cambio del pedimento")} htmlFor="sh-pedtc"><Input id="sh-pedtc" inputMode="decimal" {...f("pedimento_exchange_rate")} /></Field>
        <Field label={tr("Método")} htmlFor="sh-met"><Select id="sh-met" {...f("shipment_method")}><option value="">—</option>{Object.entries(SHIPMENT_METHOD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label={tr("Incoterm")} htmlFor="sh-inc"><Select id="sh-inc" {...f("shipment_terms")}><option value="">—</option>{INCOTERMS.map((t) => <option key={t} value={t}>{t === "otro" ? "Otro" : t}</option>)}</Select></Field>
        {s.currency_code !== "MXN" && <Field label={tr("Tipo de cambio")} htmlFor="sh-rate"><Input id="sh-rate" inputMode="decimal" {...f("exchange_rate")} /></Field>}
        <Field label={tr("Agente de carga")} htmlFor="sh-ff" className="sm:col-span-3"><Input id="sh-ff" maxLength={120} {...f("freight_forwarder")} /></Field>
        <Field label={tr("Notas impresas")} htmlFor="sh-notes" className="sm:col-span-3"><Textarea id="sh-notes" rows={2} maxLength={2000} {...f("notes")} /></Field>
        <Field label={tr("Notas internas")} htmlFor="sh-inotes" className="sm:col-span-3"><Textarea id="sh-inotes" rows={2} maxLength={2000} {...f("internal_notes")} /></Field>
      </div>
    </Dialog>
  );
}

function CancelDialog({ folio, pending, onClose, onSave }: { folio: string; pending: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const [t, setT] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Cancelar SIPL {folio}", { folio: folio })}
      description={tr("Se quitan sus placas en tránsito (no tienen historia). La OC sigue abierta.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant="danger" disabled={pending || !t.trim()} onClick={() => onSave(t)}>{tr("Cancelar SIPL")}</Button>
        </div>
      }
    >
      <Field label={tr("Motivo")} htmlFor="cn-text"><Textarea id="cn-text" rows={3} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field>
    </Dialog>
  );
}

/** Pestaña «Freight Bills» de la SIPL en SPS: gastos aplicados y reparto por renglón según lo recibido. Importes en MXN. */
function LandedSection({ sipl, landed, canBills }: { sipl: SiplRow; landed: LandedData; canBills: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const m = (v: number | null | undefined) => (v == null ? "—" : money(v, "MXN"));
  const totQty = landed.bills.reduce((t, b) => t + Number(b.by_qty), 0) + Number(landed.other_charges);
  const totTariff = landed.bills.reduce((t, b) => t + Number(b.by_tariff), 0);
  const tot = landed.lines.reduce(
    (a, l) => ({ fob: a.fob + Number(l.fob_ext), qty: a.qty + Number(l.by_qty), tariff: a.tariff + Number(l.by_tariff), freight: a.freight + Number(l.freight), landed: a.landed + Number(l.landed_ext) }),
    { fob: 0, qty: 0, tariff: 0, freight: 0, landed: 0 },
  );
  const th = "px-3 py-2 font-medium";
  return (
    <section className="space-y-4 rounded-2xl border border-(--border-card) p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-(--ink)">Fletes y gastos ({landed.bills.length + (Number(landed.other_charges) ? 1 : 0)})</h2>
        {canBills && sipl.status !== "cancelada" && (
          <Link href={`/erp/purchases/gastos/nueva?sipl=${sipl.id}`} className="rounded-full bg-(--maya-neutral-black) px-3 py-1.5 text-xs font-medium text-white">{tr("+ Agregar factura de flete")}</Link>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-xs">
          <thead className="text-(--ink-muted)">
            <tr>
              <th className={`${th} text-left`}>{tr("Factura")}</th><th className={`${th} text-left`}>{tr("Fecha")}</th><th className={`${th} text-left`}>{tr("Proveedor")}</th>
              <th className={`${th} text-right`}>{tr("Por cantidad/peso")}</th><th className={`${th} text-right`}>{tr("Por arancel")}</th><th className={`${th} text-right`}>{tr("Flete extendido")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {landed.bills.map((b) => (
              <tr key={b.id}>
                <td className="px-3 py-2 font-mono"><Link href={`/erp/purchases/gastos/${b.id}`} className="hover:underline">{b.invoice_number || tr("Transacción {folio}", { folio: b.folio })}</Link></td>
                <td className="px-3 py-2">{fmtDate(b.invoice_date)}</td>
                <td className="px-3 py-2">{b.vendor}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(b.by_qty)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(b.by_tariff)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(b.extended)}</td>
              </tr>
            ))}
            {Number(landed.other_charges) !== 0 && (
              <tr>
                <td className="px-3 py-2 font-mono">{sipl.invoice_number ?? sipl.folio}</td>
                <td className="px-3 py-2">{fmtDate(sipl.invoice_date)}</td>
                <td className="px-3 py-2">{supplierName(sipl.accounts)} <span className="text-(--ink-muted)">{tr("(otros cargos de esta SIPL)")}</span></td>
                <td className="px-3 py-2 text-right tabular-nums">{m(landed.other_charges)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(0)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(landed.other_charges)}</td>
              </tr>
            )}
            {!landed.bills.length && !Number(landed.other_charges) && (
              <tr><td colSpan={6} className="px-3 py-4 text-center text-(--ink-muted)">{tr("Sin gastos todavía. Agrega las facturas del agente, maniobras, fletes y seguro.")}</td></tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-(--border-card) font-semibold">
              <td className="px-3 py-2" colSpan={3}>{tr("Totales")}</td>
              <td className="px-3 py-2 text-right tabular-nums">{m(totQty)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{m(totTariff)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{m(totQty + totTariff)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <h3 className="text-xs font-semibold text-(--ink)">
        Reparto por renglón (según cantidades {landed.status === "recibida" ? "recibidas" : tr("del packing list, hasta recibir")}) <span className="font-normal text-(--ink-muted)">· Estado: {tl(SIPL_STATUS_LABEL[sipl.status])}</span>
      </h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1100px] text-xs">
          <thead className="text-(--ink-muted)">
            <tr>
              <th className={`${th} text-left`}>{tr("Producto")}</th>
              <th className={`${th} text-right`}>{tr("Cant. recibida")}<br />(A)</th>
              <th className={`${th} text-right`}>{tr("Costo FOB unitario")}</th>
              <th className={`${th} text-right`}>{tr("FOB extendido")}<br />(B)</th>
              <th className={`${th} text-right`}>{tr("Costo neto unitario")}<br />(C = B/A)</th>
              <th className={`${th} text-right`}>{tr("Por cantidad/peso")}</th>
              <th className={`${th} text-right`}>{tr("Por arancel")}</th>
              <th className={`${th} text-right`}>{tr("Flete total")}<br />(D)</th>
              <th className={`${th} text-right`}>{tr("Flete unitario")}<br />(E = D/A)</th>
              <th className={`${th} text-right`}>{tr("Costo aterrizado unitario")}<br />(F = C+E)</th>
              <th className={`${th} text-right`}>{tr("Aterrizado extendido")}<br />(G = F×A)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {landed.lines.map((l) => (
              <tr key={l.line_id}>
                <td className="px-3 py-2 font-medium">{l.description}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.received_qty, l.unit_code)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(sipl.currency_code === "MXN" ? l.unit_cost : Number(l.unit_cost) * Number(sipl.exchange_rate ?? 0))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.fob_ext)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.net_unit)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.by_qty)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.by_tariff)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.freight)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.unit_freight)}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{m(l.unit_landed)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.landed_ext)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-(--border-card) font-semibold">
              <td className="px-3 py-2" colSpan={3}>{tr("Total")}</td>
              <td className="px-3 py-2 text-right tabular-nums">{m(tot.fob)}</td>
              <td />
              <td className="px-3 py-2 text-right tabular-nums">{m(tot.qty)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{m(tot.tariff)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{m(tot.freight)}</td>
              <td colSpan={2} />
              <td className="px-3 py-2 text-right tabular-nums">{m(tot.landed)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {sipl.currency_code !== "MXN" && !sipl.exchange_rate && <Alert tone="warning">{tr("Falta el tipo de cambio de la SIPL: sin él no se puede calcular en pesos ni recibir.")}</Alert>}
    </section>
  );
}
