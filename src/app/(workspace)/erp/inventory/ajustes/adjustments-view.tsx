"use client";

/**
 * Ajustes de inventario (Inventory Adjustments de SPS; UX-4, ADR-070). Almacén propone y Gerencia aprueba
 * (ADR-035). Tarjetas de estado que filtran, «+ Nuevo ajuste» (buscar o escanear la placa y usar el mismo
 * formulario de la ficha), y para quien aprueba: aprobar o rechazar varios a la vez.
 */
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Dialog, EmptyState, Field, SearchInput, SelectionBar, StatFilter, Textarea, cn, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { cancelAdjustment, decideAdjustment } from "../actions";
import { formatWhen } from "../movement-ui";
import { ADJUSTMENT_SELECT, STOCK_SELECT, type AdjustmentRow, type StockPerms, type StockRow } from "../shared";
import { ADJ_STATUS_LABEL, ADJ_STATUS_TONE, AdjustBlock } from "../stock-actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";

type Scope = "pendiente" | "aprobado" | "rechazado" | "todos";
const monthStart = () => `${new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" }).slice(0, 7)}-01`;

export function AdjustmentsView({ initialRows, people, userId, canApprove, perms }: { initialRows: AdjustmentRow[]; people: Record<string, string>; userId: string; canApprove: boolean; perms: StockPerms }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [scope, setScope] = useState<Scope>(initialRows.some((r) => r.status === "pendiente") ? "pendiente" : "todos");
  const [query, setQuery] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState<string[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, start] = useTransition();
  const canPropose = perms.adjust || perms.approve;
  const month = monthStart();
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("Tú") : (people[id] ?? "—"));

  useRealtime<Record<string, unknown>>(
    ["erp:inventory"],
    async ({ table, record }) => {
      if (table !== "inventory_adjustments" || !record) return;
      const { data } = await realtimeClient().from("inventory_adjustments").select(ADJUSTMENT_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as AdjustmentRow;
      setRows((list) => {
        const i = list.findIndex((r) => r.id === row.id);
        if (i < 0) return [row, ...list];
        const next = [...list];
        next[i] = row;
        return next;
      });
      setFlash((s) => new Set(s).add(row.id));
      if (row.status !== "pendiente") setSelected((s) => { if (!s.has(row.id)) return s; const n = new Set(s); n.delete(row.id); return n; });
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("inventory_adjustments").select(ADJUSTMENT_SELECT).order("requested_at", { ascending: false }).limit(1000);
        if (data) setRows(data as unknown as AdjustmentRow[]);
      },
    },
  );

  const counts = useMemo(() => ({
    pendiente: rows.filter((r) => r.status === "pendiente").length,
    aprobado: rows.filter((r) => r.status === "aprobado" && (r.decided_at ?? r.requested_at) >= month).length,
    rechazado: rows.filter((r) => r.status === "rechazado" && (r.decided_at ?? r.requested_at) >= month).length,
  }), [rows, month]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (scope === "pendiente" && r.status !== "pendiente") return false;
      if ((scope === "aprobado" || scope === "rechazado") && (r.status !== scope || (r.decided_at ?? r.requested_at) < month)) return false;
      if (!q) return true;
      return [r.folio, r.stock_units?.serial, r.stock_units?.products?.name, r.stock_units?.products?.sku, r.inventory_adjust_reasons?.name, r.notes].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, scope, query, month]);

  const toggleScope = (s: Scope) => { setScope((cur) => (cur === s ? "todos" : s)); setSelected(new Set()); };
  const selectable = (r: AdjustmentRow) => canApprove && r.status === "pendiente";
  const visiblePending = visible.filter(selectable);
  const allSel = visiblePending.length > 0 && visiblePending.every((r) => selected.has(r.id));

  const decideMany = (ids: string[], approve: boolean, notes?: string) =>
    start(async () => {
      let ok = 0;
      const errors: string[] = [];
      for (const id of ids) {
        const res = await decideAdjustment(id, approve, notes);
        if (res.ok) ok++;
        else errors.push(`${rows.find((r) => r.id === id)?.folio ?? ""}: ${res.error}`);
      }
      if (ok) toast.ok(`${ok} ${ok === 1 ? "ajuste" : "ajustes"} ${approve ? (ok === 1 ? "aprobado" : "aprobados") : ok === 1 ? "rechazado" : "rechazados"}`);
      if (errors.length) toast.error(errors.slice(0, 3).join(" · "));
      setSelected(new Set());
      setRejecting(null);
    });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatFilter tone="warning" label={tr("Por aprobar")} value={counts.pendiente} hint={counts.pendiente ? (canApprove ? tr("Esperan tu decisión") : "Esperan a Gerencia") : "Nada pendiente"} active={scope === "pendiente"} onClick={() => toggleScope("pendiente")} />
        <StatFilter tone="ok" label={tr("Aprobados")} value={counts.aprobado} hint={tr("Este mes")} active={scope === "aprobado"} onClick={() => toggleScope("aprobado")} />
        <StatFilter tone="neutral" label={tr("Rechazados")} value={counts.rechazado} hint={tr("Este mes")} active={scope === "rechazado"} onClick={() => toggleScope("rechazado")} />
        <StatFilter tone="info" label={tr("Todos")} value={rows.length} hint={tr("Histórico completo")} active={scope === "todos"} onClick={() => { setScope("todos"); setSelected(new Set()); }} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[240px] flex-1">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Folio, serie, material o motivo…")} aria-label={tr("Buscar ajustes")} />
        </div>
        {canPropose && <Button onClick={() => setAdding(true)}>{tr("+ Nuevo ajuste")}</Button>}
      </div>

      {visible.length > 0 ? (
        <div className="overflow-x-auto rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="border-b border-(--border-card) text-left text-xs text-(--ink-muted)">
              <tr>
                {canApprove && (
                  <th className="w-8 px-4 py-2.5">
                    {visiblePending.length > 0 && <input type="checkbox" aria-label={tr("Elegir todos los pendientes")} checked={allSel} onChange={(e) => setSelected(e.target.checked ? new Set(visiblePending.map((r) => r.id)) : new Set())} className="size-4 accent-(--maya-neutral-black)" />}
                  </th>
                )}
                <th className="px-4 py-2.5 font-medium">{tr("Folio · placa")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Motivo")}</th>
                <th className="px-4 py-2.5 text-right font-medium">{tr("Cantidad")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Propuso")}</th>
                <th className="px-4 py-2.5 font-medium">{tr("Estado")}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-(--border-card)">
              {visible.map((r) => (
                <tr key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash", selected.has(r.id) && "bg-(--surface-subtle)")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
                  {canApprove && (
                    <td className="px-4 py-3">
                      {selectable(r) && <input type="checkbox" aria-label={`Elegir ${r.folio}`} checked={selected.has(r.id)} onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} className="size-4 accent-(--maya-neutral-black)" />}
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <span className="font-mono text-xs text-(--ink-muted)">{r.folio}</span>
                    <Link href={`/erp/inventory/busqueda?placa=${r.stock_unit_id}`} className="block font-mono text-sm font-medium text-(--ink) hover:underline">{r.stock_units?.serial ?? "—"}</Link>
                    <span className="block text-xs text-(--ink-muted)">{r.stock_units?.products?.name}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-(--ink)">{r.inventory_adjust_reasons?.name ?? r.reason_code}</span>
                    {r.notes && <span className="block max-w-xs text-xs text-(--ink-muted)">{r.notes}</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                    {r.write_off ? <span className="text-danger">{tr("Baja completa")}</span> : <span className={Number(r.qty_delta) > 0 ? "text-ok" : "text-danger"}>{Number(r.qty_delta) > 0 ? "+" : "−"}{formatQty(Math.abs(Number(r.qty_delta)), r.unit_code)}</span>}
                    <span className="block text-xs text-(--ink-muted)">había {formatQty(r.qty_before, r.unit_code)}</span>
                  </td>
                  <td className="px-4 py-3">
                    {name(r.requested_by)}
                    <span className="block text-xs text-(--ink-muted)">{formatWhen(r.requested_at)}</span>
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={ADJ_STATUS_TONE[r.status]}>{tl(ADJ_STATUS_LABEL[r.status])}</Badge>
                    {r.decided_by && r.status !== "cancelado" && <span className="block max-w-[14rem] text-xs text-(--ink-muted)">{name(r.decided_by)}{r.decision_notes ? ` · ${r.decision_notes}` : ""}</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    {r.status === "pendiente" && canApprove ? (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" disabled={pending} onClick={() => setRejecting([r.id])}>{tr("Rechazar")}</Button>
                        <Button size="sm" disabled={pending} onClick={() => decideMany([r.id], true)}>{tr("Aprobar")}</Button>
                      </div>
                    ) : r.status === "pendiente" && r.requested_by === userId ? (
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { const res = await cancelAdjustment(r.id); if (!res.ok) toast.error(res.error); else toast.ok("Ajuste cancelado"); })}>{tr("Cancelar")}</Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
          <EmptyState
            title={query ? tr("Ningún ajuste coincide") : scope === "pendiente" ? tr("No hay ajustes por aprobar") : rows.length ? tr("Nada en este filtro") : tr("Aún no hay ajustes")}
            description={canPropose ? tr("Si una placa se rompió, se midió distinto o no aparece en el conteo, propón un ajuste: busca o escanea la placa y elige el motivo.") : tr("Aquí aparecen los ajustes que propone Almacén y su aprobación.")}
            action={canPropose && !query ? <Button size="sm" onClick={() => setAdding(true)}>{tr("+ Nuevo ajuste")}</Button> : undefined}
          />
        </div>
      )}

      {selected.size > 0 && (
        <SelectionBar summary={tr("{size} {ajustes} por decidir", { size: selected.size, ajustes: selected.size === 1 ? "ajuste" : "ajustes" })} onClear={() => setSelected(new Set())}>
          <button type="button" disabled={pending} onClick={() => setRejecting([...selected])} className="h-8 rounded-full border border-white/40 px-4 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-40">{tr("Rechazar")}</button>
          <button type="button" disabled={pending} onClick={() => decideMany([...selected], true)} className="h-8 rounded-full bg-white px-4 text-xs font-medium text-(--maya-neutral-black) hover:opacity-90 disabled:opacity-40">Aprobar {selected.size}</button>
        </SelectionBar>
      )}

      {rejecting && <RejectDialog count={rejecting.length} pending={pending} onClose={() => setRejecting(null)} onSave={(notes) => decideMany(rejecting, false, notes)} />}
      {adding && <NewAdjustmentDialog perms={perms} people={people} onClose={() => setAdding(false)} />}
    </div>
  );
}

function RejectDialog({ count, pending, onClose, onSave }: { count: number; pending: boolean; onClose: () => void; onSave: (notes: string) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const [notes, setNotes] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={count === 1 ? "Rechazar ajuste" : `Rechazar ${count} ajustes`}
      description={tr("La existencia no cambia. Quien lo propuso ve el motivo.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant="danger" disabled={pending || !notes.trim()} onClick={() => onSave(notes)}>{tr("Rechazar")}</Button>
        </div>
      }
    >
      <Field label={tr("Motivo del rechazo")} htmlFor="rej-notes"><Textarea id="rej-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </Dialog>
  );
}

/** «+ Nuevo ajuste»: buscar o escanear la placa y usar el mismo formulario de ajustes de la ficha. */
function NewAdjustmentDialog({ perms, people, onClose }: { perms: StockPerms; people: Record<string, string>; onClose: () => void }) {
  const tr = useTr(ERP_INVENTORY);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<StockRow[] | null>(null);
  const [row, setRow] = useState<StockRow | null>(null);
  const [searching, setSearching] = useState(false);
  const peopleMap = useMemo(() => new Map(Object.entries(people)), [people]);

  const search = async () => {
    const t = q.trim().replace(/[%_,()]/g, "");
    if (t.length < 2) return;
    setSearching(true);
    const { data } = await realtimeClient()
      .from("v_stock_units")
      .select(STOCK_SELECT)
      .or(`serial.ilike.%${t}%,barcode.ilike.%${t}%,supplier_barcode.ilike.%${t}%`)
      .neq("condition_status", "baja")
      .limit(20);
    const list = (data ?? []) as unknown as StockRow[];
    setSearching(false);
    // Lectura exacta de un escáner: se abre directo.
    const exact = list.filter((r) => [r.barcode, r.supplier_barcode, r.serial].some((v) => v && v.toLowerCase() === t.toLowerCase()));
    if (exact.length === 1) return setRow(exact[0]);
    setHits(list);
  };
  const reload = async (id: string) => {
    const { data } = await realtimeClient().from("v_stock_units").select(STOCK_SELECT).eq("id", id).maybeSingle();
    if (data) setRow(data as unknown as StockRow);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={row ? tr("Ajuste de la placa {serial}", { serial: row.serial }) : "Nuevo ajuste"}
      description={row ? `${row.product_name} · hay ${formatQty(row.qty_on_hand, row.unit_code)}` : tr("Busca la placa por serie o escanea su código.")}
      footer={
        <div className="flex justify-between gap-2">
          {row ? <Button variant="ghost" onClick={() => { setRow(null); setHits(null); }}>{tr("Elegir otra placa")}</Button> : <span />}
          <Button variant="secondary" onClick={onClose}>{tr("Cerrar")}</Button>
        </div>
      }
    >
      {row ? (
        <AdjustBlock key={row.id} row={row} perms={perms} people={peopleMap} onChanged={(id) => void reload(id)} initialOpen />
      ) : (
        <div className="space-y-3">
          <SearchInput
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }}
            placeholder={tr("Serie o código de barras y Enter…")}
            aria-label={tr("Buscar placa")}
          />
          {searching ? (
            <p className="text-sm text-(--ink-muted)">{tr("Buscando…")}</p>
          ) : hits === null ? (
            <p className="text-xs text-(--ink-muted)">{tr("Con el lector: escanea y la placa se abre sola.")}</p>
          ) : hits.length ? (
            <ul className="max-h-72 divide-y divide-(--border-card) overflow-y-auto rounded-xl border border-(--border-card)">
              {hits.map((h) => (
                <li key={h.id}>
                  <button type="button" onClick={() => setRow(h)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-(--surface-subtle)">
                    <span className="font-mono text-xs font-medium">{h.serial}</span>
                    <span className="min-w-0 flex-1 truncate">{h.product_name}</span>
                    <span className="text-xs tabular-nums text-(--ink-muted)">{formatQty(h.logistics_status === "en_transito" ? h.pl_qty : h.qty_on_hand, h.unit_code)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-(--ink-muted)">{tr("No hay placas con esa serie o código.")}</p>
          )}
        </div>
      )}
    </Dialog>
  );
}
