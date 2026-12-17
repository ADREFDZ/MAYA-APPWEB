"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, cn, Dialog, Field, FieldError, Input, SegmentBar, Select, StatFilter, Textarea, useToast } from "@/components/ui";
import { BackLink } from "@/components/layout/back-link";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { RESULT_LABEL, byBlock, findByScan, receiptSummary, sampleIds, type CheckResult, type ReceivingRules } from "@/lib/erp/receiving";
import { checkSlabs, finishReceipt } from "../../../actions";
import { measureOf, supplierName, today, type SiplLine, type SiplRow, type SiplSlab } from "../../../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

export type Check = { result: CheckResult; length_cm: number | null; width_cm: number | null; qty: number | null; notes: string | null; checked_by: string | null; checked_at: string };
type Wh = { id: string; code: string; name: string };
type Filter = "pendientes" | "bien" | "danada" | "falta" | "medir" | null;

const RESULT_TONE: Record<CheckResult, string> = {
  bien: "bg-ok/15 text-ok ring-ok/40",
  danada: "bg-warning/20 text-warning ring-warning/40",
  falta: "bg-info/15 text-info ring-info/40",
};
const n = (v: string) => v.trim().replace(/\s/g, "").replace(/,(?=\d{1,2}$)/, ".").replace(/,/g, "");

/**
 * Recepción guiada de un contenedor (I-3, ADR-072). Almacén escanea o toca cada placa: llegó bien, dañada o no llegó;
 * mide las sugeridas y anota. El avance se guarda al momento (se puede seguir otro día o entre varias personas) y al
 * terminar la SIPL entra a existencia con las reglas de Configuración → Reglas de recepción.
 */
export function ReceiveView({ sipl: s, lines, slabs, initialChecks, rules, warehouses, allocations, people, userId }: {
  sipl: SiplRow; lines: SiplLine[]; slabs: SiplSlab[]; initialChecks: Record<string, Check>; rules: ReceivingRules;
  warehouses: Wh[]; allocations: Record<string, string>; people: Record<string, string>; userId: string;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [checks, setChecks] = useState<Record<string, Check>>(initialChecks);
  const [filter, setFilter] = useState<Filter>(null);
  const [scan, setScan] = useState("");
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [editing, setEditing] = useState<SiplSlab | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const saving = useRef(new Set<string>());
  const focusScan = () => document.getElementById("rc-scan")?.focus();

  const unitOf = useMemo(() => new Map(lines.map((l) => [l.id, l.unit_code])), [lines]);
  const lineName = useMemo(() => new Map(lines.map((l) => [l.id, l.description])), [lines]);
  const sample = useMemo(() => sampleIds(slabs, rules.sample_per_block), [slabs, rules.sample_per_block]);
  const plQtyOf = (u: SiplSlab) => Number(measureOf(u, "packing_list")?.qty ?? 0);
  const sum = receiptSummary(slabs.map((u) => ({ id: u.id, plQty: plQtyOf(u) })), checks, rules);
  const allM2 = lines.every((l) => l.unit_code === "M2");
  const measuredSample = [...sample].filter((id) => checks[id] && checks[id].result !== "falta" && (checks[id].length_cm || checks[id].qty)).length;
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));

  // Otra persona marcó una placa: se trae solo esa fila (nunca se recarga todo).
  useRealtime<{ id?: string; sipl_id?: string }>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (table === "supplier_invoices" && record?.id === s.id) return void router.refresh();
      if (table !== "sipl_receipt_checks" || !record?.id || !slabs.some((u) => u.id === record.id)) return;
      const id = record.id;
      if (saving.current.has(id)) return; // eco de mi propio guardado
      const { data } = await realtimeClient().from("sipl_receipt_checks").select("result, length_cm, width_cm, qty, notes, checked_by, checked_at").eq("stock_unit_id", id).maybeSingle();
      setChecks((c) => {
        const next = { ...c };
        if (data) next[id] = data as Check;
        else delete next[id];
        return next;
      });
      setFlash(id);
      setTimeout(() => setFlash((f) => (f === id ? null : f)), 1200);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("sipl_receipt_checks").select("stock_unit_id, result, length_cm, width_cm, qty, notes, checked_by, checked_at").eq("sipl_id", s.id);
        setChecks(Object.fromEntries(((data ?? []) as (Check & { stock_unit_id: string })[]).map(({ stock_unit_id, ...c }) => [stock_unit_id, c])));
      },
    },
  );

  /** Guarda al instante; si falla, regresa como estaba y avisa. */
  const mark = (ids: string[], result: CheckResult | null, extra: Partial<Check> = {}) => {
    if (!ids.length) return;
    const prev = checks;
    const now = new Date().toISOString();
    setChecks((c) => {
      const next = { ...c };
      for (const id of ids) {
        if (!result) delete next[id];
        else if (ids.length === 1) next[id] = { ...{ length_cm: null, width_cm: null, qty: null, notes: null }, ...extra, result, checked_by: userId, checked_at: now };
        else next[id] = { ...(c[id] ?? { length_cm: null, width_cm: null, qty: null, notes: null }), ...(result === "falta" ? { length_cm: null, width_cm: null, qty: null } : {}), result, checked_by: userId, checked_at: now };
      }
      return next;
    });
    ids.forEach((id) => saving.current.add(id));
    start(async () => {
      const r = await checkSlabs(s.id, ids, result, extra);
      setTimeout(() => ids.forEach((id) => saving.current.delete(id)), 1500);
      if (!r.ok) {
        setChecks(prev);
        toast.error(r.error);
      }
    });
  };

  const onScan = () => {
    const u = findByScan(slabs, scan);
    if (!u) {
      toast.error(tr("No encontré «{trim}» en esta SIPL.", { trim: scan.trim() }));
      return;
    }
    setScan("");
    setLastScan(u.id);
    document.getElementById(`placa-${u.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    // Escanear = llegó bien. Si es de las que hay que medir, se abre para capturar la medida.
    if (sample.has(u.id) && !checks[u.id]) setEditing(u);
    else if (!checks[u.id]) mark([u.id], "bien");
    else toast.ok(`${u.serial} ya estaba revisada (${tl(RESULT_LABEL[checks[u.id].result]).toLowerCase()}).`);
  };

  const visible = slabs.filter((u) => {
    const c = checks[u.id];
    if (filter === "pendientes") return !c;
    if (filter === "medir") return sample.has(u.id);
    if (filter) return c?.result === filter;
    return true;
  });
  const groups = useMemo(() => {
    const out: { line: string; blocks: ReturnType<typeof byBlock<SiplSlab>> }[] = [];
    for (const l of lines) {
      const mine = visible.filter((u) => u.supplier_invoice_line_id === l.id);
      if (mine.length) out.push({ line: l.id, blocks: byBlock(mine) });
    }
    return out;
  }, [lines, visible]);
  const pendingIds = slabs.filter((u) => !checks[u.id]).map((u) => u.id);
  const qtyLabel = (q: number) => (allM2 ? formatQty(q, "M2") : q.toLocaleString("es-MX", { maximumFractionDigits: 2 }));

  return (
    <div className="space-y-5 pb-24">
      <BackLink fallback={`/erp/purchases/sipl/${s.id}`} fallbackLabel={`SIPL ${s.folio}`} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-(--ink) sm:text-2xl">{tr("Recibir contenedor · SIPL")} <span className="font-mono">{s.folio}</span></h1>
          <p className="mt-1 text-xs text-(--ink-muted)">
            {[s.container_number && `Contenedor ${s.container_number}`, supplierName(s.accounts), `${slabs.length} placas`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <a href={`/imprimir/recepcion/${s.id}`} target="_blank" rel="noreferrer" className="rounded-full px-3 py-1.5 text-sm font-medium text-(--ink) hover:bg-(--surface-subtle)">{tr("Hoja de recepción")}</a>
      </div>

      <div className="space-y-2">
        <div className="flex items-baseline justify-between text-xs">
          <span className="font-medium text-(--ink)">{sum.checked} de {sum.total} revisadas</span>
          <span className="text-(--ink-muted)">
            {rules.sample_per_block > 0 ? tr("Medidas: {measuredSample} de {size} sugeridas · ", { measuredSample: measuredSample, size: sample.size }) : ""}
            {rules.measure_wins === "real" ? tr("manda la medida real") : tr("manda el packing list")}
          </span>
        </div>
        <SegmentBar
          label={tr("Avance de la recepción")}
          segments={[
            { value: sum.ok, tone: "ok", label: "Bien" },
            { value: sum.damaged, tone: "warning", label: tr("Dañadas") },
            { value: sum.missing, tone: "info", label: "No llegaron" },
            { value: sum.pending, tone: "neutral", label: "Sin revisar" },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <StatFilter label={tr("Sin revisar")} value={sum.pending} active={filter === "pendientes"} onClick={() => setFilter((f) => (f === "pendientes" ? null : "pendientes"))} />
        <StatFilter label={tr("Llegaron bien")} value={sum.ok} tone="ok" active={filter === "bien"} onClick={() => setFilter((f) => (f === "bien" ? null : "bien"))} />
        <StatFilter label={tr("Dañadas")} value={sum.damaged} tone="warning" active={filter === "danada"} onClick={() => setFilter((f) => (f === "danada" ? null : "danada"))} />
        <StatFilter label={tr("No llegaron")} value={sum.missing} tone="info" active={filter === "falta"} onClick={() => setFilter((f) => (f === "falta" ? null : "falta"))} />
        <StatFilter label={tr("Por medir")} value={sample.size} hint={tr("{sample_per_block} por bloque", { sample_per_block: rules.sample_per_block })} active={filter === "medir"} onClick={() => setFilter((f) => (f === "medir" ? null : "medir"))} />
      </div>

      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-(--border-card) p-3">
        <Field label={tr("Escanear placa")} htmlFor="rc-scan" hint={tr("Código MSI, serie o código del proveedor. Escanear la marca como «llegó bien».")} className="min-w-[240px] flex-1">
          <Input
            id="rc-scan"
            autoFocus
            autoComplete="off"
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && scan.trim()) {
                e.preventDefault();
                onScan();
              }
            }}
            placeholder={tr("Escanea o escribe y presiona Enter")}
          />
        </Field>
        <Button variant="secondary" disabled={pending || !pendingIds.length} onClick={() => mark(pendingIds, "bien")}>
          Marcar {pendingIds.length} restantes como bien
        </Button>
      </div>

      {groups.map((g) => (
        <section key={g.line} className="overflow-hidden rounded-2xl border border-(--border-card)">
          <header className="bg-(--surface-subtle) px-4 py-2.5 text-xs font-semibold text-(--ink)">{lineName.get(g.line)}</header>
          {g.blocks.map((b) => (
            <div key={b.block} className="border-t border-(--border-card) first:border-t-0">
              <p className="px-4 pt-3 text-xs font-medium uppercase tracking-wide text-(--ink-muted)">Bloque {b.block} · {b.slabs.length} placas</p>
              <ul className="divide-y divide-(--border-card)">
                {b.slabs.map((u) => {
                  const c = checks[u.id];
                  const unit = unitOf.get(u.supplier_invoice_line_id) ?? "M2";
                  const pl = measureOf(u, "packing_list");
                  const real = c && c.result !== "falta" && (c.length_cm || c.qty);
                  return (
                    <li key={u.id} id={`placa-${u.id}`} className={cn("flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs", flash === u.id && "maya-row-flash", lastScan === u.id && "bg-info/5")}>
                      <div className="min-w-[150px] flex-1">
                        <p className="font-mono font-semibold text-(--ink)">
                          {u.serial}
                          {sample.has(u.id) && <Badge tone="info" className="ml-2 px-2">{tr("Medir")}</Badge>}
                          {allocations[u.id] && <Badge className="ml-2 px-2">Pedido {allocations[u.id]}</Badge>}
                        </p>
                        <p className="text-(--ink-muted)">
                          {[u.barcode, u.bundle && `Bundle ${u.bundle}`, u.supplier_ref && `Prov. ${u.supplier_ref}`].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <div className="w-36 text-right tabular-nums">
                        <p className="text-(--ink-muted)">{tr("Packing list")}</p>
                        <p className="text-(--ink)">{pl ? (unit === "M2" ? `${formatDims(pl.length_cm, pl.width_cm)} · ${formatQty(pl.qty, unit)}` : formatQty(pl.qty, unit)) : "—"}</p>
                      </div>
                      <div className="w-36 text-right tabular-nums">
                        <p className="text-(--ink-muted)">{tr("Medida real")}</p>
                        <p className={cn(real ? "font-medium text-(--ink)" : "text-(--ink-muted)")}>
                          {real ? (unit === "M2" ? `${formatDims(c.length_cm, c.width_cm)} · ${formatQty(c.qty, unit)}` : formatQty(c.qty, unit)) : "—"}
                        </p>
                      </div>
                      <div className="flex items-center gap-1" role="group" aria-label={`Resultado ${u.serial}`}>
                        {(["bien", "danada", "falta"] as CheckResult[]).map((r) => (
                          <button
                            key={r}
                            type="button"
                            aria-pressed={c?.result === r}
                            disabled={pending && saving.current.has(u.id)}
                            onClick={() => (c?.result === r ? mark([u.id], null) : mark([u.id], r, r === "falta" ? {} : { length_cm: c?.length_cm ?? null, width_cm: c?.width_cm ?? null, qty: c?.qty ?? null, notes: c?.notes ?? null }))}
                            className={cn(
                              "rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring)",
                              c?.result === r ? cn("ring-1", RESULT_TONE[r]) : "text-(--ink-muted) hover:bg-(--surface-subtle)",
                            )}
                          >
                            {r === "bien" ? "Bien" : r === "danada" ? tr("Dañada") : tr("No llegó")}
                          </button>
                        ))}
                        <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>{c?.notes ? "Nota ✓" : "Medir / nota"}</Button>
                      </div>
                      {c && (
                        <p className="basis-full text-xs text-(--ink-muted)">
                          {c.notes && <span className="text-(--ink)">{c.notes} · </span>}
                          {tl(RESULT_LABEL[c.result])} · {name(c.checked_by)}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ))}
      {!visible.length && <p className="rounded-2xl border border-dashed border-(--border-card) px-4 py-8 text-center text-sm text-(--ink-muted)">{tr("No hay placas con ese filtro.")}</p>}

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-(--border-card) bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-(--ink-muted)">
            {sum.done
              ? tr("Listo para entrar: {damaged} placas · {inQty} (packing list {plQty})", { damaged: sum.ok + sum.damaged, inQty: qtyLabel(sum.inQty), plQty: qtyLabel(sum.plQty) })
              : tr("Faltan {pending} placas por revisar. Tu avance ya está guardado.", { pending: sum.pending })}
          </p>
          <Button disabled={pending || !sum.done} onClick={() => setFinishing(true)}>{tr("Terminar recepción")}</Button>
        </div>
      </div>

      {editing && (
        <EditDialog
          slab={editing}
          unit={unitOf.get(editing.supplier_invoice_line_id) ?? "M2"}
          check={checks[editing.id]}
          suggested={sample.has(editing.id)}
          onClose={() => {
            setEditing(null);
            focusScan();
          }}
          onSave={(result, extra) => {
            mark([editing.id], result, extra);
            setEditing(null);
            focusScan();
          }}
        />
      )}
      {finishing && (
        <FinishDialog
          sipl={s}
          sum={sum}
          qtyLabel={qtyLabel}
          rules={rules}
          warehouses={warehouses}
          pending={pending}
          onClose={() => setFinishing(false)}
          onSave={(v) =>
            start(async () => {
              const r = await finishReceipt(s.id, v);
              if (!r.ok) return void toast.error(r.error);
              const d = r.data;
              toast.ok(tr("Recepción terminada: {received} placas en existencia{missing}", { received: d?.received ?? 0, missing: d?.missing ? tr(" · {missing} faltantes avisadas a Compras", { missing: d.missing }) : "" }) + ".");
              router.push(`/erp/purchases/sipl/${s.id}`);
            })
          }
        />
      )}
    </div>
  );
}

function EditDialog({ slab, unit, check, suggested, onClose, onSave }: {
  slab: SiplSlab; unit: string; check?: Check; suggested: boolean; onClose: () => void; onSave: (r: CheckResult, extra: Partial<Check>) => void;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const pl = measureOf(slab, "packing_list");
  const [result, setResult] = useState<CheckResult>(check?.result ?? "bien");
  const [v, setV] = useState({ length_cm: check?.length_cm?.toString() ?? "", width_cm: check?.width_cm?.toString() ?? "", qty: check?.qty?.toString() ?? "", notes: check?.notes ?? "" });
  const isM2 = unit === "M2";
  const len = Number(n(v.length_cm)) || null;
  const wid = Number(n(v.width_cm)) || null;
  const area = isM2 && len && wid ? Math.round(((len * wid) / 10000) * 10000) / 10000 : null;
  const bad = result !== "falta" && (isM2 ? (v.length_cm || v.width_cm) && !(len && wid && len > 0 && wid > 0) : v.qty && !(Number(n(v.qty)) > 0));
  const save = () =>
    onSave(result, {
      length_cm: result !== "falta" && isM2 ? len : null,
      width_cm: result !== "falta" && isM2 ? wid : null,
      qty: result === "falta" ? null : isM2 ? area : Number(n(v.qty)) || null,
      notes: v.notes.trim() || null,
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Placa {serial}", { serial: slab.serial })}
      description={suggested ? tr("Es de las sugeridas para medir en su bloque. Escribe la medida real en cm.") : "Medida real (opcional) y nota."}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={!!bad} onClick={save}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex gap-1" role="group" aria-label={tr("Resultado")}>
          {(["bien", "danada", "falta"] as CheckResult[]).map((r) => (
            <button key={r} type="button" aria-pressed={result === r} onClick={() => setResult(r)}
              className={cn("rounded-full px-3 py-1.5 text-sm font-medium", result === r ? cn("ring-1", RESULT_TONE[r]) : "text-(--ink-muted) hover:bg-(--surface-subtle)")}>
              {tl(RESULT_LABEL[r])}
            </button>
          ))}
        </div>
        {result !== "falta" && (
          <div className="grid gap-3 sm:grid-cols-3">
            {isM2 ? (
              <>
                <Field label={tr("Largo real (cm)")} htmlFor="ed-len" hint={pl?.length_cm ? `Packing list: ${pl.length_cm}` : undefined}>
                  <Input id="ed-len" autoFocus inputMode="decimal" value={v.length_cm} onChange={(e) => setV((x) => ({ ...x, length_cm: e.target.value }))} />
                </Field>
                <Field label={tr("Ancho real (cm)")} htmlFor="ed-wid" hint={pl?.width_cm ? `Packing list: ${pl.width_cm}` : undefined}>
                  <Input id="ed-wid" inputMode="decimal" value={v.width_cm} onChange={(e) => setV((x) => ({ ...x, width_cm: e.target.value }))} />
                </Field>
                <div className="text-xs">
                  <p className="text-(--ink-muted)">{tr("m² reales")}</p>
                  <p className="mt-2 font-medium tabular-nums text-(--ink)">{area ? formatQty(area, "M2") : "—"}</p>
                  {pl?.qty != null && <p className="text-(--ink-muted)">Packing list {formatQty(pl.qty, "M2")}</p>}
                </div>
              </>
            ) : (
              <Field label={`Cantidad real (${unit})`} htmlFor="ed-qty" hint={pl?.qty != null ? `Packing list: ${formatQty(pl.qty, unit)}` : undefined}>
                <Input id="ed-qty" autoFocus inputMode="decimal" value={v.qty} onChange={(e) => setV((x) => ({ ...x, qty: e.target.value }))} />
              </Field>
            )}
          </div>
        )}
        <Field label={tr("Nota")} htmlFor="ed-notes" hint={result === "danada" ? tr("Describe el daño (esquina rota, fisura…). Queda en la ficha de la placa.") : result === "falta" ? tr("Se manda a Compras para el reclamo.") : undefined}>
          <Textarea id="ed-notes" rows={2} maxLength={500} value={v.notes} onChange={(e) => setV((x) => ({ ...x, notes: e.target.value }))} />
        </Field>
        {bad && <FieldError className="mt-0">{tr("Revisa la medida: largo y ancho deben ser mayores a 0.")}</FieldError>}
      </div>
    </Dialog>
  );
}

function FinishDialog({ sipl, sum, qtyLabel, rules, warehouses, pending, onClose, onSave }: {
  sipl: SiplRow; sum: ReturnType<typeof receiptSummary>; qtyLabel: (q: number) => string; rules: ReceivingRules; warehouses: Wh[]; pending: boolean;
  onClose: () => void; onSave: (v: { warehouse_id: string; received_on: string }) => void;
}) {
  const tr = useTr(ERP_PURCHASES);
  const [v, setV] = useState({ warehouse_id: sipl.warehouse_id ?? warehouses[0]?.id ?? "", received_on: today() });
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Terminar recepción · SIPL {folio}", { folio: sipl.folio })}
      description={tr("Las placas que llegaron entran a existencia con un movimiento de recepción cada una. Esto no se puede deshacer; un error se corrige con un ajuste.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !v.warehouse_id} onClick={() => onSave(v)}>Recibir {sum.ok + sum.damaged} placas</Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Almacén")} htmlFor="fn-wh">
            <Select id="fn-wh" value={v.warehouse_id} onChange={(e) => setV((x) => ({ ...x, warehouse_id: e.target.value }))}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select>
          </Field>
          <Field label={tr("Fecha de recepción")} htmlFor="fn-date"><Input id="fn-date" type="date" max={today()} value={v.received_on} onChange={(e) => setV((x) => ({ ...x, received_on: e.target.value }))} /></Field>
        </div>
        <ul className="space-y-1 rounded-xl bg-(--surface-subtle) p-3 text-xs">
          <li><b>{sum.ok}</b> {sum.ok === 1 ? tr("llegó bien → entra disponible") : "llegaron bien → entran disponibles"}.</li>
          {sum.damaged > 0 && <li><b>{sum.damaged}</b> {sum.damaged === 1 ? tr("dañada → entra") : tr("dañadas → entran")} como «{rules.damaged_to === "danada" ? tr("dañada") : tr("por inspeccionar")}» y no se venden hasta que Gerencia decida.</li>}
          {sum.missing > 0 && <li><b>{sum.missing}</b> {sum.missing === 1 ? tr("no llegó → no entra; se queda como faltante") : tr("no llegaron → no entran; se quedan como faltantes")} y se avisa a Compras para el reclamo.</li>}
          <li>Entra {qtyLabel(sum.inQty)} contra {qtyLabel(sum.plQty)} del packing list ({rules.measure_wins === "real" ? tr("con la medida real donde se midió") : tr("con las medidas del packing list")}).</li>
        </ul>
        {(sum.damaged > 0 || sum.missing > 0) && <Alert tone="info">{tr("Compras recibe un aviso con el resumen para reclamar al proveedor.")}</Alert>}
      </div>
    </Dialog>
  );
}
