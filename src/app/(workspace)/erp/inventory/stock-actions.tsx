"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { Alert, Badge, Button, Field, Input, SegmentedControl, Select, Switch, Textarea, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { cancelAdjustment, decideAdjustment, holdStockUnit, releaseHold, requestAdjustment } from "./actions";
import { formatWhen } from "./movement-ui";
import { ADJUSTMENT_SELECT, type AdjustmentRow, type StockPerms, type StockRow } from "./shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";

export const ADJ_STATUS_LABEL: Record<AdjustmentRow["status"], string> = {
  pendiente: "Por aprobar",
  aprobado: "Aprobado",
  rechazado: "Rechazado",
  cancelado: "Cancelado",
};
export const ADJ_STATUS_TONE: Record<AdjustmentRow["status"], "warning" | "ok" | "danger" | "neutral"> = {
  pendiente: "warning",
  aprobado: "ok",
  rechazado: "danger",
  cancelado: "neutral",
};

/** Apartado de la placa: quién la apartó y para quién, o el formulario para apartarla. Sin vencimiento. */
export function HoldBlock({ row, perms, people, onChanged }: { row: StockRow; perms: StockPerms; people: Map<string, string>; onChanged: (id: string) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [form, setForm] = useState<{ customer_name: string; project: string; notes: string } | null>(null);
  const [reason, setReason] = useState("");

  // Asignada a un pedido (Allocate de SPS): se libera desde el pedido, no aquí.
  if (row.status === "asignada" && row.alloc_order_id) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-(--border-card) bg-(--surface-subtle) p-4 text-sm">
        <div className="min-w-0">
          <p className="font-medium text-(--ink)">Asignada al {row.alloc_order_folio ? tr("Pedido {alloc_order_folio}", { alloc_order_folio: row.alloc_order_folio }) : tr("pedido de venta")}</p>
          <p className="text-xs text-(--ink-muted)">
            {row.alloc_order_status === "por_confirmar" && row.alloc_hold_until
              ? tr("Por confirmar · apartada hasta el {Date}", { Date: dateFormat({ day: "2-digit", month: "short", year: "numeric" }).format(new Date(`${row.alloc_hold_until}T12:00:00`)) })
              : tr("Para liberarla, hazlo desde el pedido.")}
          </p>
        </div>
        <Link href={`/erp/sales/pedidos/${row.alloc_order_id}`} className="font-medium text-(--ink) underline">{tr("Ver pedido")}</Link>
      </section>
    );
  }

  if (row.hold_id) {
    const mine = row.hold_by === perms.userId;
    const canRelease = perms.releaseAny || (mine && perms.hold);
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/5 p-4">
        <div className="min-w-0 text-sm">
          <p className="font-medium text-(--ink)">Apartada para {row.hold_customer}</p>
          <p className="text-xs text-(--ink-muted)">
            {mine ? "Por ti" : `Por ${row.hold_by ? (people.get(row.hold_by) ?? "otro vendedor") : "—"}`} · {row.held_at ? formatWhen(row.held_at) : ""}
          </p>
        </div>
        {canRelease && (
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label={tr("Motivo para liberar (opcional)")} placeholder={tr("Motivo (opcional)")} value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 w-48 text-xs" />
            <Button
              size="sm"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await releaseHold(row.hold_id!, reason);
                  if (!r.ok) return void toast.error(r.error);
                  toast.ok("Apartado liberado");
                  setReason("");
                  onChanged(row.id);
                })
              }
            >
              {tr("Liberar")}
            </Button>
          </div>
        )}
      </section>
    );
  }

  const canHold = perms.hold && row.status === "disponible" && row.condition_status !== "baja";
  if (!canHold) return null;
  if (!form) {
    return (
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setForm({ customer_name: "", project: "", notes: "" })}>{tr("Apartar placa")}</Button>
      </div>
    );
  }
  return (
    <section className="space-y-3 rounded-2xl border border-(--border-card) p-4">
      <h3 className="text-sm font-medium text-(--ink)">{tr("Apartar placa")}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Cliente")} htmlFor="h-cust">
          <Input id="h-cust" autoFocus value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} />
        </Field>
        <Field label={tr("Proyecto (opcional)")} htmlFor="h-proj">
          <Input id="h-proj" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} />
        </Field>
        <Field label={tr("Notas (opcional)")} htmlFor="h-notes" className="sm:col-span-2">
          <Textarea id="h-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
      </div>
      <p className="text-xs text-(--ink-muted)">{tr("El apartado no vence: queda hasta que tú o Gerencia lo liberen.")}</p>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => setForm(null)}>{tr("Cancelar")}</Button>
        <Button
          size="sm"
          disabled={pending || !form.customer_name.trim()}
          onClick={() =>
            start(async () => {
              const r = await holdStockUnit(row.id, form);
              if (!r.ok) return void toast.error(r.error);
              toast.ok(tr("Placa apartada"));
              setForm(null);
              onChanged(row.id);
            })
          }
        >
          {tr("Apartar")}
        </Button>
      </div>
    </section>
  );
}

type Reason = { code: string; name: string; direction: "entrada" | "salida" | "ambos" };

/** Ajustes de la placa: proponer (Almacén), aprobar o rechazar (Dirección / Operaciones) y su historial. */
export function AdjustBlock({ row, perms, people, onChanged, initialOpen = false }: { row: StockRow; perms: StockPerms; people: Map<string, string>; onChanged: (id: string) => void; /** Abre el formulario de una vez (desde «+ Nuevo ajuste»). */ initialOpen?: boolean }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [list, setList] = useState<AdjustmentRow[] | null>(null);
  const [reasons, setReasons] = useState<Reason[]>([]);
  const [open, setOpen] = useState(initialOpen);
  const [dir, setDir] = useState<"salida" | "entrada">("salida");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [writeOff, setWriteOff] = useState(false);
  const [notes, setNotes] = useState("");
  const [decision, setDecision] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const sb = realtimeClient();
    (async () => {
      const [a, r] = await Promise.all([
        sb.from("inventory_adjustments").select(ADJUSTMENT_SELECT).eq("stock_unit_id", row.id).order("requested_at", { ascending: false }).limit(30),
        reasons.length ? null : sb.from("inventory_adjust_reasons").select("code, name, direction").eq("is_active", true).order("position"),
      ]);
      if (cancelled) return;
      setList((a.data ?? []) as unknown as AdjustmentRow[]);
      if (r?.data) setReasons(r.data as Reason[]);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.id, version]);

  useRealtime<Record<string, unknown>>(["erp:inventory"], ({ table, record }) => {
    if (table === "inventory_adjustments" && record?.stock_unit_id === row.id) setVersion((v) => v + 1);
  });

  const transit = row.logistics_status === "en_transito";
  const baja = row.condition_status === "baja";
  const pendingAdj = list?.find((a) => a.status === "pendiente") ?? null;
  const canPropose = (perms.adjust || perms.approve) && !transit && !baja && !pendingAdj;
  const reasonOpts = reasons.filter((r) => (writeOff ? r.direction !== "entrada" : r.direction === "ambos" || r.direction === dir));

  const submit = () =>
    start(async () => {
      const n = Number(qty);
      const r = await requestAdjustment(row.id, { reason_code: reason, write_off: writeOff, qty_delta: writeOff ? undefined : dir === "salida" ? -n : n, notes });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(r.data?.applied ? "Ajuste aplicado" : tr("Ajuste enviado a aprobación"));
      setOpen(false);
      setQty("");
      setReason("");
      setNotes("");
      setWriteOff(false);
      setVersion((v) => v + 1);
      onChanged(row.id);
    });

  const decide = (approve: boolean) =>
    pendingAdj &&
    start(async () => {
      const r = await decideAdjustment(pendingAdj.id, approve, decision);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(approve ? "Ajuste aprobado" : "Ajuste rechazado");
      setDecision("");
      setVersion((v) => v + 1);
      onChanged(row.id);
    });

  if (!perms.adjust && !perms.approve && !list?.length) return null;

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-(--ink)">{tr("Ajustes")}</h3>
        {canPropose && !open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{tr("Proponer ajuste")}</Button>}
      </div>

      {pendingAdj && (
        <div className="space-y-2 rounded-2xl border border-warning/40 bg-warning/5 p-4 text-sm">
          <p className="font-medium text-(--ink)">
            {pendingAdj.folio} · {pendingAdj.write_off ? tr("Baja de la placa") : formatQty(pendingAdj.qty_delta, pendingAdj.unit_code)} · {pendingAdj.inventory_adjust_reasons?.name ?? pendingAdj.reason_code}
          </p>
          <p className="text-xs text-(--ink-muted)">
            Propuesto por {people.get(pendingAdj.requested_by) ?? "—"} · {formatWhen(pendingAdj.requested_at)}{pendingAdj.notes ? ` · ${pendingAdj.notes}` : ""}
          </p>
          {perms.approve ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Input aria-label={tr("Comentario")} placeholder={tr("Comentario (obligatorio para rechazar)")} value={decision} onChange={(e) => setDecision(e.target.value)} className="h-8 min-w-0 flex-1 text-xs" />
              <Button size="sm" variant="danger" disabled={pending} onClick={() => decide(false)}>{tr("Rechazar")}</Button>
              <Button size="sm" disabled={pending} onClick={() => decide(true)}>{tr("Aprobar")}</Button>
            </div>
          ) : pendingAdj.requested_by === perms.userId ? (
            <div className="flex justify-end">
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { const r = await cancelAdjustment(pendingAdj.id); if (!r.ok) return void toast.error(r.error); toast.ok("Ajuste cancelado"); setVersion((v) => v + 1); })}>{tr("Cancelar mi ajuste")}</Button>
            </div>
          ) : (
            <p className="text-xs text-(--ink-muted)">{tr("Espera aprobación de Dirección u Operaciones. La existencia no cambia hasta entonces.")}</p>
          )}
        </div>
      )}

      {open && (
        <div className="space-y-3 rounded-2xl border border-(--border-card) p-4">
          <div className="flex flex-wrap items-center gap-4">
            {!writeOff && (
              <SegmentedControl label={tr("Tipo de ajuste")} size="sm" value={dir} onChange={(v) => { setDir(v); setReason(""); }} options={[{ value: "salida", label: "Quitar" }, { value: "entrada", label: tr("Agregar") }]} />
            )}
            <label className="flex items-center gap-2 text-sm text-(--ink)">
              <Switch size="sm" checked={writeOff} onChange={(v) => { setWriteOff(v); setReason(""); }} label={tr("Dar de baja la placa completa")} />
              {tr("Dar de baja la placa completa")}
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {!writeOff && (
              <Field label={`Cantidad (${row.unit_code === "M2" ? "m²" : row.unit_code})`} htmlFor="adj-qty" hint={`Hay ${formatQty(row.qty_on_hand, row.unit_code)}`}>
                <Input id="adj-qty" type="number" inputMode="decimal" min="0" step="0.0001" value={qty} onChange={(e) => setQty(e.target.value)} />
              </Field>
            )}
            <Field label={tr("Motivo")} htmlFor="adj-reason">
              <Select id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">{tr("Elige…")}</option>
                {reasonOpts.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
              </Select>
            </Field>
            <Field label={tr("Notas")} htmlFor="adj-notes" className="sm:col-span-2">
              <Textarea id="adj-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
          {writeOff && row.status !== "disponible" && <Alert tone="warning">{tr("La placa está apartada o asignada: libérala antes de darla de baja.")}</Alert>}
          <p className="text-xs text-(--ink-muted)">{perms.approve ? tr("Tienes permiso de aprobar: el ajuste se aplica al guardar.") : tr("Se envía a Dirección u Operaciones; la existencia cambia cuando lo aprueben.")}</p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{tr("Cancelar")}</Button>
            <Button size="sm" disabled={pending || !reason || (!writeOff && !(Number(qty) > 0))} onClick={submit}>
              {perms.approve ? "Aplicar ajuste" : tr("Enviar a aprobación")}
            </Button>
          </div>
        </div>
      )}

      {list && list.filter((a) => a.status !== "pendiente").length > 0 && (
        <ol className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
          {list.filter((a) => a.status !== "pendiente").map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="text-(--ink)">{a.folio} · {a.inventory_adjust_reasons?.name ?? a.reason_code}</p>
                <p className="text-xs text-(--ink-muted)">{a.decided_at ? formatWhen(a.decided_at) : formatWhen(a.requested_at)} · {a.decided_by ? (people.get(a.decided_by) ?? "—") : "—"}{a.decision_notes ? ` · ${a.decision_notes}` : ""}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="tabular-nums text-xs">{a.write_off ? "Baja" : formatQty(a.qty_delta, a.unit_code)}</span>
                <Badge tone={ADJ_STATUS_TONE[a.status]}>{tl(ADJ_STATUS_LABEL[a.status])}</Badge>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
