"use client";

/**
 * Apartados (UX-3, ADR-069). Tres pestañas como «Inventory on Hold / on Sale Order / Holds Archive» de SPS:
 * Apartadas (holds activos), En pedido (placas asignadas, con su fecha límite si el pedido está por confirmar)
 * e Histórico (liberados). Filtros Mías, Vencen pronto y Vendedora; elegir varias para liberar; Gerencia puede
 * pasarlas a otra vendedora (erp_hold_transfer). Tiempo real fila por fila (ADR-026).
 */
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Dialog, Field, Input, SearchInput, SegmentedControl, Select, SelectionBar, Textarea, cn, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { daysUntil } from "@/lib/erp/inventory-search";
import { extendOrderHold } from "../../sales/orders-actions";
import { releaseHold, transferHolds } from "../actions";
import { HOLD_SELECT, ORDER_SLAB_SELECT, type HoldRow, type OrderSlab } from "../shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { dateFormat } from "@/lib/i18n/format";

type Tab = "apartadas" | "pedido" | "historico";

type OrderInfo = { id: string; owner_id: string; secondary_owner_id: string | null; project_name: string | null; accounts: { trade_name: string | null; legal_name: string } | null };

const todayMx = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const dayFmt = dateFormat({ day: "numeric", month: "short", timeZone: "UTC" });
const fmtDay = (d: string) => dayFmt.format(new Date(`${d.slice(0, 10)}T12:00:00Z`)).replace(".", "");
const tsDay = (ts: string) => new Date(ts).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

export function HoldsView({
  initialRows,
  initialSlabs,
  initialOrders,
  people,
  sellers,
  userId,
  canHold,
  releaseAny,
  canExtend,
  orderTopic,
  initialTab = "apartadas",
}: {
  initialRows: HoldRow[];
  initialSlabs: OrderSlab[];
  initialOrders: OrderInfo[];
  people: Record<string, string>;
  sellers: { id: string; name: string }[];
  userId: string;
  canHold: boolean;
  releaseAny: boolean;
  canExtend: boolean;
  orderTopic: string | null;
  initialTab?: Tab;
}) {
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [slabs, setSlabs] = useState(initialSlabs);
  const [orders, setOrders] = useState(() => new Map(initialOrders.map((o) => [o.id, o])));
  const [tab, setTab] = useState<Tab>(initialTab);
  const [mine, setMine] = useState(canHold && !releaseAny);
  const [soon, setSoon] = useState(false);
  const [seller, setSeller] = useState("");
  const [query, setQuery] = useState("");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [releasing, setReleasing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [extending, setExtending] = useState<{ orderId: string; folio: string; until: string } | null>(null);
  const [pending, start] = useTransition();
  const today = todayMx();
  const name = (id: string | null | undefined) => (!id ? "—" : id === userId ? tr("Tú") : (people[id] ?? "—"));

  const reloadSlabs = async () => {
    const sb = realtimeClient();
    const { data } = await sb.from("v_stock_units").select(ORDER_SLAB_SELECT).eq("status", "asignada").limit(2000);
    const list = (data ?? []) as unknown as OrderSlab[];
    setSlabs(list);
    const missing = [...new Set(list.map((s) => s.alloc_order_id).filter((x): x is string => !!x && !orders.has(x)))];
    if (orderTopic && missing.length) {
      const { data: os } = await sb.from("sales_orders").select("id, owner_id, secondary_owner_id, project_name, accounts(trade_name, legal_name)").in("id", missing);
      if (os?.length) setOrders((m) => { const n = new Map(m); for (const o of os as unknown as OrderInfo[]) n.set(o.id, o); return n; });
    }
  };

  // Tiempo real: el apartado que cambió (fila por fila) y, si cambia una placa o un pedido, la lista «En pedido».
  useRealtime<Record<string, unknown>>(
    orderTopic ? ["erp:inventory", orderTopic] : ["erp:inventory"],
    async ({ table, record }) => {
      if (table === "stock_holds" && record) {
        const { data } = await realtimeClient().from("stock_holds").select(HOLD_SELECT).eq("id", record.id as string).maybeSingle();
        if (!data) return;
        const row = data as unknown as HoldRow;
        setRows((list) => {
          const i = list.findIndex((r) => r.id === row.id);
          if (i < 0) return [row, ...list];
          const next = [...list];
          next[i] = row;
          return next;
        });
        setFlash((s) => new Set(s).add(row.id));
        if (row.status !== "activo") setSelected((s) => { if (!s.has(row.id)) return s; const n = new Set(s); n.delete(row.id); return n; });
      } else if (table === "stock_units" || table === "sales_orders" || table === "sales_order_allocations") {
        void reloadSlabs();
      }
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("stock_holds").select(HOLD_SELECT).order("created_at", { ascending: false }).limit(1000);
        if (data) setRows(data as unknown as HoldRow[]);
        void reloadSlabs();
      },
    },
  );

  const q = query.trim().toLowerCase();
  const holdsActive = useMemo(() => rows.filter((r) => r.status === "activo"), [rows]);
  const holdsVisible = useMemo(() => {
    const list = tab === "historico" ? rows.filter((r) => r.status === "liberado") : holdsActive;
    return list.filter((r) => {
      if (mine && r.held_by !== userId) return false;
      if (seller && r.held_by !== seller) return false;
      if (!q) return true;
      return [r.customer_name, r.project, r.stock_units?.serial, r.stock_units?.products?.name, r.stock_units?.products?.sku, people[r.held_by]].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, holdsActive, tab, mine, seller, q, userId, people]);

  const endsSoon = (s: OrderSlab) => s.alloc_order_status === "por_confirmar" && !!s.alloc_hold_until && daysUntil(today, s.alloc_hold_until) <= 2;
  const slabsVisible = useMemo(
    () =>
      slabs
        .filter((s) => {
          const o = s.alloc_order_id ? orders.get(s.alloc_order_id) : undefined;
          if (mine && !(o && (o.owner_id === userId || o.secondary_owner_id === userId))) return false;
          if (seller && !(o && (o.owner_id === seller || o.secondary_owner_id === seller))) return false;
          if (soon && !endsSoon(s)) return false;
          if (!q) return true;
          return [s.serial, s.product_name, s.sku, s.alloc_order_folio, o?.project_name, o?.accounts?.trade_name, o?.accounts?.legal_name].some((v) => v?.toLowerCase().includes(q));
        })
        .sort((a, b) => (a.alloc_hold_until ?? "9999").localeCompare(b.alloc_hold_until ?? "9999") || (a.alloc_order_folio ?? "").localeCompare(b.alloc_order_folio ?? "") || a.serial.localeCompare(b.serial, "es", { numeric: true })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slabs, orders, mine, seller, soon, q, userId, today],
  );
  const soonCount = slabs.filter(endsSoon).length;

  const canRelease = (r: HoldRow) => r.status === "activo" && (releaseAny || (r.held_by === userId && canHold));
  const sel = holdsActive.filter((r) => selected.has(r.id));
  const selReleasable = sel.filter(canRelease);
  const toggle = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const changeTab = (t: Tab) => { setTab(t); setSelected(new Set()); if (t !== "pedido") setSoon(false); };

  const releaseMany = (reason: string) =>
    start(async () => {
      let ok = 0;
      const errors: string[] = [];
      for (const r of selReleasable) {
        const res = await releaseHold(r.id, reason);
        if (res.ok) ok++;
        else errors.push(`${r.stock_units?.serial ?? "—"}: ${res.error}`);
      }
      if (ok) toast.ok(`${ok} ${ok === 1 ? "apartado liberado" : "apartados liberados"}`);
      if (errors.length) toast.error(errors.slice(0, 3).join(" · "));
      setReleasing(false);
      setSelected(new Set());
    });

  const moveMany = (to: string, reason: string) =>
    start(async () => {
      const res = await transferHolds(sel.map((r) => r.id), to, reason);
      if (!res.ok) return void toast.error(res.error);
      toast.ok(`${res.data ?? sel.length} ${res.data === 1 ? "apartado pasó" : "apartados pasaron"} a ${people[to] ?? "la vendedora"}`);
      setMoving(false);
      setSelected(new Set());
    });

  const header = (cols: string[]) => (
    <thead className="border-b border-(--border-card) text-left text-xs text-(--ink-muted)">
      <tr>{cols.map((c, i) => <th key={i} className={cn("px-4 py-2.5 font-medium", i === cols.length - 1 && "text-right")}>{c}</th>)}</tr>
    </thead>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label={tr("Apartados")}
          size="sm"
          value={tab}
          onChange={changeTab}
          options={[
            { value: "apartadas" as Tab, label: `Apartadas ${holdsActive.length}` },
            { value: "pedido" as Tab, label: `En pedido ${slabs.length}` },
            { value: "historico" as Tab, label: tr("Histórico") },
          ]}
        />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canHold && <Button size="sm" variant={mine ? "activePill" : "pill"} aria-pressed={mine} onClick={() => setMine((v) => !v)}>{tr("Mías")}</Button>}
          {tab === "pedido" && (
            <Button size="sm" variant={soon ? "activePill" : "pill"} aria-pressed={soon} onClick={() => setSoon((v) => !v)} className={cn(!soon && soonCount > 0 && "text-warning")}>
              Vencen pronto {soonCount}
            </Button>
          )}
          <Select aria-label={tr("Vendedora")} value={seller} onChange={(e) => setSeller(e.target.value)} className={cn("h-8 w-auto min-w-[9rem] rounded-full text-xs", seller && "border-(--ink)/40 font-medium")}>
            <option value="">{tr("Vendedora")}</option>
            {Object.entries(people).sort((a, b) => a[1].localeCompare(b[1], "es")).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </Select>
        </div>
      </div>
      <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tab === "pedido" ? tr("Placa, material, pedido, cliente u obra…") : tr("Placa, material, cliente u obra…")} aria-label={tr("Buscar apartados")} />

      {tab !== "pedido" ? (
        <div className="overflow-x-auto rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
          <table className="w-full min-w-[760px] text-sm">
            {header(tab === "apartadas" ? ["", tr("Placa"), tr("Cliente · obra"), "Vendedora", "Desde", ""] : [tr("Placa"), tr("Cliente · obra"), "Vendedora", "Desde", "Liberado"])}
            <tbody className="divide-y divide-(--border-card)">
              {holdsVisible.map((r) => {
                const u = r.stock_units;
                return (
                  <tr key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash", selected.has(r.id) && "bg-(--surface-subtle)")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
                    {tab === "apartadas" && (
                      <td className="w-8 px-4 py-3">
                        {(canRelease(r) || releaseAny) && <input type="checkbox" checked={selected.has(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} aria-label={`Elegir ${u?.serial ?? "apartado"}`} className="size-4 accent-(--maya-neutral-black)" />}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <Link href={`/erp/inventory/busqueda?placa=${r.stock_unit_id}`} className="font-mono text-sm font-medium text-(--ink) hover:underline">{u?.serial ?? "—"}</Link>
                      <span className="block text-xs text-(--ink-muted)">{u?.products?.name ?? "—"}{u?.area_m2 ? ` · ${formatQty(u.area_m2, u.products?.unit_code ?? "M2")}` : ""}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-(--ink)">{r.customer_name}</span>
                      {r.project && <span className="block text-xs text-(--ink-muted)">{r.project}</span>}
                      {r.notes && <span className="block max-w-xs truncate text-[11px] text-(--ink-muted)" title={r.notes}>{r.notes.split("\n").pop()}</span>}
                    </td>
                    <td className="px-4 py-3">{name(r.held_by)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{fmtDay(tsDay(r.created_at))}<span className="block text-[11px] text-(--ink-muted)">{tr("sin fecha límite")}</span></td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {r.status === "liberado" ? (
                        <span className="text-xs text-(--ink-muted)">{r.released_at ? fmtDay(tsDay(r.released_at)) : ""}{r.released_by ? ` · ${name(r.released_by)}` : ""}{r.release_reason ? <span className="block max-w-[16rem] truncate" title={r.release_reason}>{r.release_reason}</span> : null}</span>
                      ) : canRelease(r) ? (
                        <Button size="sm" variant="secondary" disabled={pending} onClick={() => { setSelected(new Set([r.id])); setReleasing(true); }}>{tr("Liberar")}</Button>
                      ) : (
                        <Badge tone="warning" className="px-2 py-0 text-[10px]">{tr("Apartada")}</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!holdsVisible.length && (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-sm text-(--ink-muted)">
                  {tab === "historico" ? tr("Aún no hay apartados liberados.") : rows.length && (mine || seller || q) ? tr("Nada coincide con el filtro.") : tr("No hay placas apartadas. Aparta desde Búsqueda de inventario: marca las placas y toca «Apartar».")}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-(--radius-card) border border-(--border-card) bg-(--surface)">
          <table className="w-full min-w-[760px] text-sm">
            {header([tr("Placa"), tr("Pedido · cliente"), "Vendedora", "Hasta", ""])}
            <tbody className="divide-y divide-(--border-card)">
              {slabsVisible.map((s) => {
                const o = s.alloc_order_id ? orders.get(s.alloc_order_id) : undefined;
                const pend = s.alloc_order_status === "por_confirmar";
                const d = pend && s.alloc_hold_until ? daysUntil(today, s.alloc_hold_until) : null;
                const mineOrder = !!o && (o.owner_id === userId || o.secondary_owner_id === userId);
                return (
                  <tr key={s.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link href={`/erp/inventory/busqueda?placa=${s.id}`} className="font-mono text-sm font-medium text-(--ink) hover:underline">{s.serial}</Link>
                      <span className="block text-xs text-(--ink-muted)">{s.product_name} · {formatQty(s.qty_on_hand, s.unit_code)}</span>
                    </td>
                    <td className="px-4 py-3">
                      {s.alloc_order_id ? <Link href={`/erp/sales/pedidos/${s.alloc_order_id}`} className="font-medium text-(--ink) hover:underline">Pedido {s.alloc_order_folio}</Link> : "—"}
                      <span className="block text-xs text-(--ink-muted)">{[o?.accounts?.trade_name || o?.accounts?.legal_name, o?.project_name].filter(Boolean).join(" · ") || (pend ? "Por confirmar" : "Confirmado")}</span>
                    </td>
                    <td className="px-4 py-3">{o ? name(o.owner_id) : "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {pend && s.alloc_hold_until ? (
                        <>
                          <span className={cn(d !== null && d < 0 ? "text-danger" : d !== null && d <= 2 ? "text-warning" : "text-(--ink)")}>{fmtDay(s.alloc_hold_until)}</span>
                          <span className={cn("block text-[11px]", d !== null && d < 0 ? "text-danger" : d !== null && d <= 2 ? "text-warning" : "text-(--ink-muted)")}>
                            {d === null ? "" : d < 0 ? tr("venció hace {d} {días}", { d: -d, días: -d === 1 ? tr("día") : tr("días") }) : d === 0 ? "vence hoy" : d === 1 ? tr("vence mañana") : tr("{d} días", { d: d })}
                          </span>
                        </>
                      ) : (
                        <span className="text-(--ink-muted)">{pend ? "—" : tr("Confirmado: no vence")}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {pend && s.alloc_order_id && s.alloc_hold_until && canExtend && (mineOrder || releaseAny) && (
                        <Button size="sm" variant={d !== null && d <= 2 ? "primary" : "secondary"} onClick={() => setExtending({ orderId: s.alloc_order_id!, folio: s.alloc_order_folio ?? "", until: s.alloc_hold_until! })}>{tr("Alargar")}</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!slabsVisible.length && (
                <tr><td colSpan={5} className="px-4 py-12 text-center text-sm text-(--ink-muted)">
                  {slabs.length ? tr("Nada coincide con el filtro.") : tr("No hay placas en pedidos. Se asignan al aceptar una cotización o desde el pedido.")}
                </td></tr>
              )}
            </tbody>
          </table>
          {!orderTopic && slabs.length > 0 && <p className="border-t border-(--border-card) px-4 py-2 text-xs text-(--ink-muted)">{tr("El cliente y la vendedora de cada pedido solo los ve quien puede consultar pedidos.")}</p>}
        </div>
      )}

      {tab === "apartadas" && sel.length > 0 && (
        <SelectionBar summary={`${sel.length} ${sel.length === 1 ? "apartado" : "apartados"}`} onClear={() => setSelected(new Set())}>
          {releaseAny && (
            <button type="button" onClick={() => setMoving(true)} className="h-8 rounded-full border border-white/40 px-4 text-xs font-medium text-white hover:bg-white/10">{tr("Pasar a otra vendedora")}</button>
          )}
          <button type="button" disabled={!selReleasable.length} onClick={() => setReleasing(true)} className="h-8 rounded-full bg-white px-4 text-xs font-medium text-(--maya-neutral-black) hover:opacity-90 disabled:opacity-40">
            Liberar{selReleasable.length && selReleasable.length < sel.length ? ` ${selReleasable.length}` : ""}
          </button>
        </SelectionBar>
      )}

      {releasing && selReleasable.length > 0 && (
        <ReleaseDialog count={selReleasable.length} serials={selReleasable.map((r) => r.stock_units?.serial ?? "—")} pending={pending} onClose={() => { setReleasing(false); if (selReleasable.length === 1 && sel.length === 1) setSelected(new Set()); }} onSave={releaseMany} />
      )}
      {moving && sel.length > 0 && (
        <MoveDialog count={sel.length} sellers={sellers} pending={pending} onClose={() => setMoving(false)} onSave={moveMany} />
      )}
      {extending && (
        <ExtendDialog
          folio={extending.folio}
          current={extending.until}
          pending={pending}
          onClose={() => setExtending(null)}
          onSave={(until) =>
            start(async () => {
              const r = await extendOrderHold(extending.orderId, until);
              if (!r.ok) return void toast.error(r.error);
              toast.ok(tr("Placas del Pedido {folio} apartadas hasta el {until}", { folio: extending.folio, until: fmtDay(until) }));
              setExtending(null);
              void reloadSlabs();
            })
          }
        />
      )}
    </div>
  );
}

function ReleaseDialog({ count, serials, pending, onClose, onSave }: { count: number; serials: string[]; pending: boolean; onClose: () => void; onSave: (reason: string) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const [reason, setReason] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={count === 1 ? tr("Liberar la placa {serials}", { serials: serials[0] }) : `Liberar ${count} apartados`}
      description={`${count > 1 ? `${serials.slice(0, 8).join(", ")}${serials.length > 8 ? "…" : ""}. ` : ""}Quedan disponibles para cualquier vendedora. Queda en el histórico con el motivo.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending} onClick={() => onSave(reason)}>{pending ? "Liberando…" : "Liberar"}</Button>
        </div>
      }
    >
      <Field label={tr("Motivo (opcional)")} htmlFor="rel-reason"><Textarea id="rel-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Dialog>
  );
}

function MoveDialog({ count, sellers, pending, onClose, onSave }: { count: number; sellers: { id: string; name: string }[]; pending: boolean; onClose: () => void; onSave: (to: string, reason: string) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Pasar ${count} ${count === 1 ? "apartado" : "apartados"} a otra vendedora`}
      description={tr("El apartado no se libera: solo cambia de dueña. Queda anotado en el apartado y les avisa a las dos en la campana.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || !to} onClick={() => onSave(to, reason)}>{pending ? "Pasando…" : "Pasar"}</Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <Field label={tr("Nueva vendedora")} htmlFor="mv-to">
          <Select id="mv-to" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">{tr("Elige…")}</option>
            {sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Motivo (opcional)")} htmlFor="mv-reason"><Input id="mv-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("Vacaciones, cambio de cartera…")} /></Field>
      </div>
    </Dialog>
  );
}

function ExtendDialog({ folio, current, pending, onClose, onSave }: { folio: string; current: string; pending: boolean; onClose: () => void; onSave: (until: string) => void }) {
  const tr = useTr(ERP_INVENTORY);
  const t = todayMx();
  const add = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const base = current > t ? current : t;
  const min = add(t, 1);
  const max = add(t, 90);
  const [until, setUntil] = useState(() => (add(base, 15) > max ? max : add(base, 15)));
  const valid = until >= min && until <= max;
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Alargar fecha · Pedido {folio}", { folio: folio })}
      description={tr("Hoy vencen el {current}. Aplica a todas las placas del pedido y queda en el historial del deal.", { current: fmtDay(current) })}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !valid} onClick={() => onSave(until)}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label={tr("Atajos")}>
          {[7, 15, 30].map((n) => {
            const d = add(base, n);
            return (
              <button key={n} type="button" disabled={d > max} aria-pressed={until === d} onClick={() => setUntil(d)} className={cn("rounded-full border px-3 py-1.5 text-xs font-medium disabled:opacity-40", until === d ? "border-(--ink) bg-(--ink) text-(--ink-on-inverse)" : "border-(--border-card) text-(--ink) hover:bg-(--surface-subtle)")}>
                +{n} días
              </button>
            );
          })}
        </div>
        <Field label={tr("Nueva fecha")} htmlFor="ex-until" hint={tr("Hasta 90 días a partir de hoy.")}>
          <Input id="ex-until" type="date" min={min} max={max} value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
