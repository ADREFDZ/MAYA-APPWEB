"use client";

/**
 * Ajustes de inventario (Inventory Adjustments de SPS; ADR-070) con el molde «Lista» (ADR-114). Almacén propone y
 * Gerencia aprueba (ADR-035). Pestañas Por aprobar, Aprobados y Rechazados del mes y Todos; filtros de motivo y de
 * quién propuso; «Nuevo ajuste» (buscar o escanear la placa); quien aprueba elige varios y decide de una vez.
 */
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, DataTable, Dialog, EmptyState, Field, FilterSelect, Notice, PageHeader, PagerFooter, SearchInput, SelectionBar, Textarea, ViewTabs, cn, useListView, usePager, useToast, type DataColumn, type FacetOption, type ListView } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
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

export function AdjustmentsView({ initialRows, people, userId, canApprove, perms, loadError }: { initialRows: AdjustmentRow[]; people: Record<string, string>; userId: string; canApprove: boolean; perms: StockPerms; loadError?: boolean }) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [reason, setReason] = useState("");
  const [who, setWho] = useState("");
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
      window.setTimeout(() => setFlash((s) => { const n = new Set(s); n.delete(row.id); return n; }), 1600);
      if (row.status !== "pendiente") setSelected((s) => { if (!s.has(row.id)) return s; const n = new Set(s); n.delete(row.id); return n; });
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("inventory_adjustments").select(ADJUSTMENT_SELECT).order("requested_at", { ascending: false }).limit(1000);
        if (data) setRows(data as unknown as AdjustmentRow[]);
      },
    },
  );

  const views: ListView<Scope, AdjustmentRow>[] = [
    { value: "pendiente", label: tr("Por aprobar"), test: (r) => r.status === "pendiente" },
    { value: "aprobado", label: tr("Aprobados este mes"), params: { vista: "aprobados" }, test: (r) => r.status === "aprobado" && (r.decided_at ?? r.requested_at) >= month },
    { value: "rechazado", label: tr("Rechazados este mes"), params: { vista: "rechazados" }, test: (r) => r.status === "rechazado" && (r.decided_at ?? r.requested_at) >= month },
    { value: "todos", label: tr("Todos"), params: { vista: "todos" } },
  ];
  const { view, setView, counts, inView } = useListView(views, initialRows.some((r) => r.status === "pendiente") ? "pendiente" : "todos", rows);
  const reasonOf = (r: AdjustmentRow) => r.inventory_adjust_reasons?.name ?? r.reason_code;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (reason && reasonOf(r) !== reason) return false;
      if (who && name(r.requested_by) !== who) return false;
      if (!q) return true;
      return [r.folio, r.stock_units?.serial, r.stock_units?.products?.name, r.stock_units?.products?.sku, r.inventory_adjust_reasons?.name, r.notes].some((v) => v?.toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- name depende de people y userId, que no cambian
  }, [rows, inView, query, reason, who]);
  const { top, shown, footer } = usePager(visible, `${view}|${query}|${reason}|${who}`);
  const facet = (get: (r: AdjustmentRow) => string): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) if (inView(r)) m.set(get(r), (m.get(get(r)) ?? 0) + 1);
    return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(query.trim() || reason || who);
  const clearAll = () => { setQuery(""); setReason(""); setWho(""); };
  const changeView = (v: Scope) => { setView(v); setSelected(new Set()); };
  const selectable = (r: AdjustmentRow) => canApprove && r.status === "pendiente";

  const decideMany = (ids: string[], approve: boolean, notes?: string) =>
    start(async () => {
      let ok = 0;
      const errors: string[] = [];
      for (const id of ids) {
        const res = await decideAdjustment(id, approve, notes);
        if (res.ok) ok++;
        else errors.push(`${rows.find((r) => r.id === id)?.folio ?? ""}: ${res.error}`);
      }
      if (ok) toast.ok(approve ? (ok === 1 ? tr("1 ajuste aprobado") : tr("{n} ajustes aprobados", { n: ok })) : ok === 1 ? tr("1 ajuste rechazado") : tr("{n} ajustes rechazados", { n: ok }));
      if (errors.length) toast.error(errors.slice(0, 3).join(" · "));
      setSelected(new Set());
      setRejecting(null);
    });

  const columns: DataColumn<AdjustmentRow>[] = [
    {
      key: "placa",
      header: tr("Placa"),
      card: "title",
      className: "min-w-48",
      cell: (r) => (
        <span className="block min-w-0">
          <Link href={`/erp/inventory/busqueda?placa=${r.stock_unit_id}`} className="relative z-10 font-mono text-xs font-semibold text-(--ink) hover:underline">{r.stock_units?.serial ?? "—"}</Link>
          <span className="block truncate text-xs text-(--ink-muted)">{[r.folio, r.stock_units?.products?.name].filter(Boolean).join(" · ")}</span>
        </span>
      ),
    },
    {
      key: "motivo",
      header: tr("Motivo"),
      card: "sub",
      className: "min-w-40",
      cell: (r) => (
        <span className="block">
          <span className="text-(--ink)">{reasonOf(r)}</span>
          {r.notes && <span className="block max-w-xs truncate text-xs text-(--ink-muted)" title={r.notes}>{r.notes}</span>}
        </span>
      ),
    },
    {
      key: "cantidad",
      header: tr("Cantidad"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap tabular-nums",
      cell: (r) => (
        <span className="block">
          {r.write_off ? <span className="text-danger">{tr("Baja completa")}</span> : <span className={Number(r.qty_delta) > 0 ? "text-ok" : "text-danger"}>{Number(r.qty_delta) > 0 ? "+" : "−"}{formatQty(Math.abs(Number(r.qty_delta)), r.unit_code)}</span>}
          <span className="block text-xs font-normal text-(--ink-muted)">{tr("había {qty}", { qty: formatQty(r.qty_before, r.unit_code) })}</span>
        </span>
      ),
    },
    {
      key: "propuso",
      header: tr("Propuso"),
      card: "meta",
      className: "whitespace-nowrap",
      cell: (r) => <span className="block">{name(r.requested_by)}<span className="block text-xs text-(--ink-muted)">{formatWhen(r.requested_at)}</span></span>,
    },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) => (
        <span className="block">
          <Badge tone={ADJ_STATUS_TONE[r.status]}>{tl(ADJ_STATUS_LABEL[r.status])}</Badge>
          {r.decided_by && r.status !== "cancelado" && <span className="block max-w-[14rem] truncate text-xs text-(--ink-muted)">{name(r.decided_by)}{r.decision_notes ? ` · ${r.decision_notes}` : ""}</span>}
        </span>
      ),
    },
    {
      key: "acciones",
      header: <span className="sr-only">{tr("Acciones")}</span>,
      align: "right",
      card: "foot",
      className: "whitespace-nowrap",
      cell: (r) =>
        r.status === "pendiente" && canApprove ? (
          <span className="relative z-10 flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setRejecting([r.id])}>{tr("Rechazar")}</Button>
            <Button size="sm" disabled={pending} onClick={() => decideMany([r.id], true)}>{tr("Aprobar")}</Button>
          </span>
        ) : r.status === "pendiente" && r.requested_by === userId ? (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { const res = await cancelAdjustment(r.id); if (!res.ok) toast.error(res.error); else toast.ok(tr("Ajuste cancelado")); })}>{tr("Cancelar ajuste")}</Button>
        ) : null,
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Ajustes de inventario")}
        count={counts[view]}
        lead={tr("Almacén propone y Gerencia aprueba. Nada se descuenta hasta que se aprueba.")}
        actions={canPropose ? <Button onClick={() => setAdding(true)}><Icon name="plus" className="size-4" />{tr("Nuevo ajuste")}</Button> : undefined}
      />
      {loadError && <Notice tone="danger" title={tr("No se pudieron cargar los ajustes. Intenta de nuevo.")} />}
      <ViewTabs views={views} value={view} onChange={changeView} counts={counts} label={tr("Vista de ajustes")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Folio, serie, material o motivo…")} aria-label={tr("Buscar ajustes")} />
          </div>
          <FilterSelect label={tr("Motivo")} value={reason} options={facet(reasonOf)} onChange={setReason} />
          <FilterSelect label={tr("Propuso")} value={who} options={facet((r) => name(r.requested_by))} onChange={setWho} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        rowClassName={(r) => cn(flash.has(r.id) && "maya-row-flash")}
        select={canApprove ? { selected, onChange: setSelected, can: selectable, label: (r) => tr("Elegir {folio}", { folio: r.folio }), allLabel: tr("Elegir todos los pendientes") } : undefined}
        empty={
          <EmptyState
            variant={anyFilter ? "search" : "empty"}
            compact={rows.length > 0}
            title={anyFilter ? tr("Ningún ajuste coincide") : view === "pendiente" ? tr("No hay ajustes por aprobar") : rows.length ? tr("Nada en este filtro") : tr("Aún no hay ajustes")}
            description={rows.length ? undefined : canPropose ? tr("Si una placa se rompió, se midió distinto o no aparece en el conteo, propón un ajuste: busca o escanea la placa y elige el motivo.") : tr("Aquí aparecen los ajustes que propone Almacén y su aprobación.")}
            action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined}
          />
        }
        footer={<PagerFooter {...footer} />}
      />

      {selected.size > 0 && (
        <SelectionBar summary={selected.size === 1 ? tr("1 ajuste por decidir") : tr("{n} ajustes por decidir", { n: selected.size })} onClear={() => setSelected(new Set())}>
          <button type="button" disabled={pending} onClick={() => setRejecting([...selected])} className="h-8 rounded-full border border-white/40 px-4 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-40">{tr("Rechazar")}</button>
          <button type="button" disabled={pending} onClick={() => decideMany([...selected], true)} className="h-8 rounded-full bg-white px-4 text-xs font-medium text-(--maya-neutral-black) hover:opacity-90 disabled:opacity-40">{tr("Aprobar {n}", { n: selected.size })}</button>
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
      title={count === 1 ? tr("Rechazar ajuste") : tr("Rechazar {n} ajustes", { n: count })}
      description={tr("La existencia no cambia. Quien lo propuso ve el motivo.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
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
      title={row ? tr("Ajuste de la placa {serial}", { serial: row.serial }) : tr("Nuevo ajuste")}
      description={row ? tr("{product} · hay {qty}", { product: row.product_name, qty: formatQty(row.qty_on_hand, row.unit_code) }) : tr("Busca la placa por serie o escanea su código.")}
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
