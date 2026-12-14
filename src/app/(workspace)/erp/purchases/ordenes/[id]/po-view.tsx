"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Dialog, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { BackLink } from "@/components/layout/back-link";
import { formatQty } from "@/lib/erp/inventory";
import { money } from "../../../sales/shared";
import { closePo, createSipl } from "../../actions";
import {
  INCOTERMS, PO_STATUS_LABEL, PO_STATUS_TONE, SHIPMENT_METHOD_LABEL, SIPL_STATUS_LABEL, SIPL_STATUS_TONE, TRANSIT_LABEL, TRANSIT_STATUSES,
  fmtDate, supplierName, type PoLine, type PoRow,
} from "../../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { dateFormat } from "@/lib/i18n/format";

export type LineProgress = { billed: number; received: number };
const whenFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });

/** Orden de compra emitida: renglones con su avance, sus SIPL y las acciones de Compras (nueva SIPL, cerrar, cancelar). */
export function PoView({ po, lines, progress, people, userId, canEdit, showCosts }: {
  po: PoRow; lines: PoLine[]; progress: Record<string, LineProgress>; people: Record<string, string>; userId: string; canEdit: boolean; showCosts: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<"sipl" | "close" | "cancel" | null>(null);
  const [stale, setStale] = useState(false);
  const own = useRef(0);
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));
  const open = po.status === "emitida" || po.status === "parcial";
  const sipls = po.supplier_invoices.slice().sort((a, b) => a.folio.localeCompare(b.folio));
  const live = sipls.filter((s) => s.status !== "cancelada");

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    ({ table, record }) => {
      const mine = (table === "purchase_orders" && record?.id === po.id) || (table === "supplier_invoices" && record?.po_id === po.id);
      if (!mine) return;
      if (Date.now() - own.current > 4000) setStale(true);
      router.refresh();
    },
    { onResync: () => router.refresh() },
  );

  const run = (fn: () => Promise<{ ok: boolean; error?: string; data?: { id: string } }>, okMsg: string, goTo?: (id: string) => string) =>
    start(async () => {
      own.current = Date.now();
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? tr("No se pudo."));
      toast.ok(okMsg);
      setDialog(null);
      if (goTo && r.data?.id) router.push(goTo(r.data.id));
      else router.refresh();
    });

  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/purchases/ordenes" fallbackLabel="Órdenes de compra" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-(--ink) sm:text-2xl">
            {tr("Orden de compra")} <span className="font-mono">{po.folio}</span>
            {po.ship_to?.code && <span className="text-(--ink-muted)"> @ {po.ship_to.code}</span>}
          </h1>
          <p className="mt-1 text-xs text-(--ink-muted)">
            Capturada por {name(po.created_by)} el {whenFmt.format(new Date(po.created_at))}
            {po.issued_at && <> · emitida por {name(po.issued_by)} el {whenFmt.format(new Date(po.issued_at))}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={PO_STATUS_TONE[po.status]}>{tl(PO_STATUS_LABEL[po.status])}</Badge>
          {canEdit && open && <Button size="sm" onClick={() => setDialog("sipl")}>{tr("Agregar factura / packing list")}</Button>}
          {canEdit && open && <Button size="sm" variant="secondary" onClick={() => setDialog("close")}>{tr("Cerrar OC")}</Button>}
          {canEdit && po.status !== "cerrada" && po.status !== "cancelada" && !live.length && <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}>{tr("Cancelar")}</Button>}
          {canEdit && po.status === "recibida" && <Button size="sm" variant="secondary" onClick={() => setDialog("close")}>{tr("Cerrar OC")}</Button>}
        </div>
      </div>

      {stale && <Alert tone="info">{tr("Otra persona actualizó esta OC; ya ves la versión más reciente.")}</Alert>}
      {(po.status === "cerrada" || po.status === "cancelada") && <Alert tone={po.status === "cancelada" ? "danger" : "info"}>{po.status === "cancelada" ? "Cancelada" : "Cerrada"}{po.close_reason ? `: ${po.close_reason}` : "."}</Alert>}

      <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Info label={tr("Proveedor")} value={`${supplierName(po.accounts)}${po.accounts?.phone_e164 ? `\n${po.accounts.phone_e164}` : ""}`} />
        <Info label={tr("SO del proveedor")} value={po.supplier_so ?? "—"} />
        <Info label={tr("Embarque solicitado")} value={fmtDate(po.requested_ship_date)} />
        <Info label={tr("Enviar a")} value={po.ship_to ? `${po.ship_to.code} · ${po.ship_to.name}` : "—"} />
        <Info label={tr("Moneda")} value={po.currency_code + (po.exchange_rate ? ` · TC ${Number(po.exchange_rate).toFixed(4)}` : "")} />
        <Info label={tr("Condiciones de pago")} value={po.payment_terms_text ?? "—"} />
        <Info label={tr("Notas para el proveedor")} value={po.notes ?? "—"} />
        <Info label={tr("Notas internas")} value={po.internal_notes ?? "—"} />
      </section>

      {/* Renglones */}
      <section className="overflow-x-auto rounded-2xl border border-(--border-card)">
        <table className="w-full min-w-[860px] text-xs">
          <thead className="bg-(--surface-subtle) text-(--ink-muted)">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{tr("Producto")}</th>
              <th className="px-3 py-2 text-left font-medium">{tr("ETA")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Cantidad")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("En SIPL")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Recibido")}</th>
              <th className="px-3 py-2 text-right font-medium">{tr("Saldo")}</th>
              {showCosts && <th className="px-3 py-2 text-right font-medium">{tr("Costo unitario")}</th>}
              {showCosts && <th className="px-3 py-2 text-right font-medium">{tr("Importe")}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {lines.map((l) => {
              const pr = progress[l.id] ?? { billed: 0, received: 0 };
              const bal = Math.max(0, Number(l.qty) - pr.received);
              return (
                <tr key={l.id}>
                  <td className="px-3 py-2">
                    <span className="font-medium text-(--ink)">{l.description}</span>
                    <span className="block text-(--ink-muted)">{l.products?.sku ? <span className="font-mono">{l.products.sku}</span> : l.line_kind === "cargo" ? "Cargo" : ""}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{l.eta ? fmtDate(l.eta) : ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.qty, l.unit_code)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pr.billed ? formatQty(pr.billed, l.unit_code) : ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pr.received ? formatQty(pr.received, l.unit_code) : ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.line_kind === "producto" ? formatQty(bal, l.unit_code) : ""}</td>
                  {showCosts && <td className="px-3 py-2 text-right tabular-nums">{money(l.unit_cost, po.currency_code)}</td>}
                  {showCosts && <td className="px-3 py-2 text-right tabular-nums">{money(l.line_total, po.currency_code)}</td>}
                </tr>
              );
            })}
          </tbody>
          {showCosts && (
            <tfoot className="text-(--ink)">
              <tr className="border-t border-(--border-card)"><td colSpan={7} className="px-3 py-1.5 text-right text-(--ink-muted)">{tr("Subtotal")}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(po.subtotal, po.currency_code)}</td></tr>
              <tr><td colSpan={7} className="px-3 py-1.5 text-right text-(--ink-muted)">{tr("Impuesto")}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(po.tax_total, po.currency_code)}</td></tr>
              <tr className="font-semibold"><td colSpan={7} className="px-3 py-1.5 text-right">{tr("Total")}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(po.total, po.currency_code)}</td></tr>
            </tfoot>
          )}
        </table>
      </section>

      {/* SIPL */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-(--ink)">{tr("Facturas del proveedor y packing lists")}</h2>
        {sipls.length ? (
          <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
            <table className="w-full min-w-[640px] text-xs">
              <thead className="bg-(--surface-subtle) text-(--ink-muted)">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{tr("SIPL")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Contenedor")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Viaje")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("ETA")}</th>
                  <th className="px-3 py-2 text-left font-medium">{tr("Estado")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-card)">
                {sipls.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 font-mono font-semibold"><Link href={`/erp/purchases/sipl/${s.id}`} className="hover:underline">{s.folio}</Link></td>
                    <td className="px-3 py-2">{s.container_number ?? "—"}</td>
                    <td className="px-3 py-2">{s.status === "capturada" ? tl(TRANSIT_LABEL[s.transit_status]) : ""}</td>
                    <td className="whitespace-nowrap px-3 py-2">{fmtDate(s.eta)}</td>
                    <td className="px-3 py-2"><Badge tone={SIPL_STATUS_TONE[s.status]}>{tl(SIPL_STATUS_LABEL[s.status])}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-(--ink-muted)">{tr("Aún no hay SIPL. Cuando el proveedor mande su factura y packing list, agrégalos aquí.")}</p>
        )}
      </section>

      {dialog === "sipl" && (
        <SiplDialog po={po} lines={lines} progress={progress} pending={pending} showCosts={showCosts} onClose={() => setDialog(null)}
          onSave={(v) => run(() => createSipl(po.id, v), tr("SIPL creada: ahora captura el packing list"), (id) => `/erp/purchases/sipl/${id}`)} />
      )}
      {dialog === "close" && (
        <ReasonDialog title={tr("Cerrar OC {folio}", { folio: po.folio })} description={tr("La OC deja de esperar material. Lo que ya se recibió no cambia.")} confirm={tr("Cerrar OC")} pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => closePo(po.id, false, t), "OC cerrada")} />
      )}
      {dialog === "cancel" && (
        <ReasonDialog title={tr("Cancelar OC {folio}", { folio: po.folio })} description={tr("Solo se cancela si no tiene SIPL.")} confirm={tr("Cancelar OC")} danger pending={pending} onClose={() => setDialog(null)} onSave={(t) => run(() => closePo(po.id, true, t), "OC cancelada")} />
      )}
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

type SLine = { po_line_id: string | null; description: string; unit_code: string; billed_qty: string; unit_cost: string };

/** Add Supplier Invoice/Packing List: datos del embarque y cantidades facturadas por renglón (lo pendiente por omisión). */
function SiplDialog({ po, lines, progress, pending, showCosts, onClose, onSave }: {
  po: PoRow; lines: PoLine[]; progress: Record<string, LineProgress>; pending: boolean; showCosts: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [h, setH] = useState({ invoice_number: "", invoice_date: "", bl_date: "", due_date: "", eta: "", shipment_method: "maritimo", shipment_terms: "FOB", container_number: "", freight_forwarder: "", transit_status: "no_enviado", exchange_rate: po.exchange_rate?.toString() ?? "", notes: "" });
  const [rows, setRows] = useState<SLine[]>(
    lines.map((l) => ({
      po_line_id: l.id, description: l.description, unit_code: l.unit_code,
      billed_qty: String(Math.max(0, Math.round((Number(l.qty) - (progress[l.id]?.billed ?? 0)) * 10000) / 10000)), unit_cost: String(l.unit_cost),
    })),
  );
  const f = (k: keyof typeof h) => ({ value: h[k], onChange: (e: { target: { value: string } }) => setH((x) => ({ ...x, [k]: e.target.value })) });
  const set = (i: number, patch: Partial<SLine>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => Number(r.billed_qty) > 0);
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Nueva SIPL de la OC {folio}", { folio: po.folio })}
      description={tr("Factura del proveedor y packing list. El folio es el de la OC (o con letra si ya hay otra). Las placas se capturan en el siguiente paso.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !chosen.length} onClick={() => onSave({ ...h, exchange_rate: po.currency_code === "MXN" ? null : h.exchange_rate, lines: chosen.map((r) => ({ ...r, unit_cost: showCosts ? r.unit_cost : null })) })}>{tr("Crear SIPL")}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tr("Factura del proveedor")} htmlFor="sp-inv"><Input id="sp-inv" maxLength={80} {...f("invoice_number")} /></Field>
          <Field label={tr("Fecha de factura")} htmlFor="sp-invd"><Input id="sp-invd" type="date" {...f("invoice_date")} /></Field>
          <Field label={tr("Vence")} htmlFor="sp-due"><Input id="sp-due" type="date" {...f("due_date")} /></Field>
          <Field label={tr("Fecha de B/L (embarque)")} htmlFor="sp-bl"><Input id="sp-bl" type="date" {...f("bl_date")} /></Field>
          <Field label={tr("ETA")} htmlFor="sp-eta"><Input id="sp-eta" type="date" {...f("eta")} /></Field>
          <Field label={tr("Estado del viaje")} htmlFor="sp-ts"><Select id="sp-ts" {...f("transit_status")}>{TRANSIT_STATUSES.map((t) => <option key={t} value={t}>{tl(TRANSIT_LABEL[t])}</option>)}</Select></Field>
          <Field label={tr("Método")} htmlFor="sp-met"><Select id="sp-met" {...f("shipment_method")}>{Object.entries(SHIPMENT_METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label={tr("Incoterm")} htmlFor="sp-inc"><Select id="sp-inc" {...f("shipment_terms")}>{INCOTERMS.map((t) => <option key={t} value={t}>{t === "otro" ? "Otro" : t}</option>)}</Select></Field>
          <Field label={tr("Contenedor")} htmlFor="sp-cont"><Input id="sp-cont" maxLength={40} {...f("container_number")} /></Field>
          <Field label={tr("Agente de carga")} htmlFor="sp-ff" className="sm:col-span-2"><Input id="sp-ff" maxLength={120} {...f("freight_forwarder")} /></Field>
          {po.currency_code !== "MXN" && <Field label={tr("Tipo de cambio")} htmlFor="sp-rate"><Input id="sp-rate" inputMode="decimal" {...f("exchange_rate")} /></Field>}
        </div>
        <div className="overflow-x-auto rounded-xl border border-(--border-card)">
          <table className="w-full text-xs">
            <thead className="bg-(--surface-subtle) text-(--ink-muted)">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{tr("Renglón")}</th>
                <th className="w-32 px-3 py-2 text-right font-medium">{tr("Facturado")}</th>
                {showCosts && <th className="w-32 px-3 py-2 text-right font-medium">{tr("Costo unitario")}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-(--border-card)">
              {rows.map((r, i) => (
                <tr key={r.po_line_id ?? `x${i}`}>
                  <td className="px-3 py-2">
                    {r.po_line_id ? <span className="font-medium text-(--ink)">{r.description}</span> : <Input aria-label={tr("Cargo extra")} placeholder={tr("Cargo extra (muestras, racks…)")} maxLength={300} value={r.description} onChange={(e) => set(i, { description: e.target.value })} />}
                  </td>
                  <td className="px-3 py-2"><Input aria-label={tr("Cantidad facturada")} inputMode="decimal" className="text-right" value={r.billed_qty} onChange={(e) => set(i, { billed_qty: e.target.value })} /></td>
                  {showCosts && <td className="px-3 py-2"><Input aria-label={tr("Costo unitario")} inputMode="decimal" className="text-right" value={r.unit_cost} onChange={(e) => set(i, { unit_cost: e.target.value })} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setRows((rs) => [...rs, { po_line_id: null, description: "", unit_code: "PZA", billed_qty: "1", unit_cost: "0" }])}>{tr("+ Cargo extra")}</Button>
        <Field label={tr("Notas impresas")} htmlFor="sp-notes"><Textarea id="sp-notes" rows={2} maxLength={2000} {...f("notes")} /></Field>
      </div>
    </Dialog>
  );
}

function ReasonDialog({ title, description, confirm, danger, pending, onClose, onSave }: { title: string; description: string; confirm: string; danger?: boolean; pending: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const [t, setT] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant={danger ? "danger" : "primary"} disabled={pending || !t.trim()} onClick={() => onSave(t)}>{confirm}</Button>
        </div>
      }
    >
      <Field label={tr("Motivo")} htmlFor="rs-text"><Textarea id="rs-text" rows={3} maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field>
    </Dialog>
  );
}
