"use client";

/**
 * Apartados (ADR-069) con el molde «Lista» (ADR-114). Pestañas como «Inventory on Hold / on Sale Order / Holds
 * Archive» de SPS: Apartadas (holds activos), En pedido (placas asignadas, con su fecha límite si el pedido está por
 * confirmar), Vencen pronto e Histórico (liberados). Filtro de vendedora (las vendedoras abren en lo suyo); elegir
 * varias para liberar; Gerencia puede pasarlas a otra vendedora (erp_hold_transfer). Tiempo real fila por fila.
 */
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Badge, Button, DataTable, Dialog, EmptyState, Field, FilterSelect, Input, PageHeader, PagerFooter, SearchInput, Select, SelectionBar, Textarea, ViewTabs, cn, usePager, useToast, type DataColumn, type FacetOption, type ListView } from "@/components/ui";
import { setUrlParam } from "@/lib/url-params";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { formatQty } from "@/lib/erp/inventory";
import { daysUntil } from "@/lib/erp/inventory-search";
import { extendOrderHold } from "../../sales/orders-actions";
import { releaseHold, transferHolds } from "../actions";
import { HOLD_SELECT, ORDER_SLAB_SELECT, type HoldRow, type OrderSlab } from "../shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { dateFormat } from "@/lib/i18n/format";

type Tab = "apartadas" | "pedido" | "vencen" | "historico";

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
  // Las vendedoras ven primero lo suyo; Gerencia ve todo.
  const [seller, setSeller] = useState(canHold && !releaseAny ? userId : "");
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
        window.setTimeout(() => setFlash((s) => { const n = new Set(s); n.delete(row.id); return n; }), 1600);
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
  const holdsReleased = useMemo(() => rows.filter((r) => r.status === "liberado"), [rows]);
  const endsSoon = (s: OrderSlab) => s.alloc_order_status === "por_confirmar" && !!s.alloc_hold_until && daysUntil(today, s.alloc_hold_until) <= 2;
  const orderOf = (s: OrderSlab) => (s.alloc_order_id ? orders.get(s.alloc_order_id) : undefined);
  const slabsInTab = tab === "vencen" ? slabs.filter(endsSoon) : slabs;
  const holdsInTab = tab === "historico" ? holdsReleased : holdsActive;
  const isSlabs = tab === "pedido" || tab === "vencen";

  const holdsVisible = useMemo(
    () =>
      holdsInTab.filter((r) => {
        if (seller && r.held_by !== seller) return false;
        if (!q) return true;
        return [r.customer_name, r.project, r.stock_units?.serial, r.stock_units?.products?.name, r.stock_units?.products?.sku, people[r.held_by]].some((v) => v?.toLowerCase().includes(q));
      }),
    [holdsInTab, seller, q, people],
  );
  const slabsVisible = useMemo(
    () =>
      slabsInTab
        .filter((s) => {
          const o = orderOf(s);
          if (seller && !(o && (o.owner_id === seller || o.secondary_owner_id === seller))) return false;
          if (!q) return true;
          return [s.serial, s.product_name, s.sku, s.alloc_order_folio, o?.project_name, o?.accounts?.trade_name, o?.accounts?.legal_name].some((v) => v?.toLowerCase().includes(q));
        })
        .sort((x, y) => (x.alloc_hold_until ?? "9999").localeCompare(y.alloc_hold_until ?? "9999") || (x.alloc_order_folio ?? "").localeCompare(y.alloc_order_folio ?? "") || x.serial.localeCompare(y.serial, "es", { numeric: true })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slabsInTab, orders, seller, q],
  );
  const holdsPager = usePager(holdsVisible, `${tab}|${seller}|${q}`);
  const slabsPager = usePager(slabsVisible, `${tab}|${seller}|${q}`);

  const sellerOptions: FacetOption[] = (() => {
    const m = new Map<string, number>();
    if (isSlabs) for (const s of slabsInTab) { const o = orderOf(s); if (o) m.set(o.owner_id, (m.get(o.owner_id) ?? 0) + 1); }
    else for (const r of holdsInTab) m.set(r.held_by, (m.get(r.held_by) ?? 0) + 1);
    if (seller && !m.has(seller)) m.set(seller, 0);
    return [...m.entries()].map(([id, n]) => ({ value: id, label: name(id), count: n })).sort((x, y) => x.label.localeCompare(y.label, "es"));
  })();
  const anyFilter = !!(q || seller);
  const clearAll = () => { setQuery(""); setSeller(""); };

  const canRelease = (r: HoldRow) => r.status === "activo" && (releaseAny || (r.held_by === userId && canHold));
  const sel = holdsActive.filter((r) => selected.has(r.id));
  const selReleasable = sel.filter(canRelease);
  const changeTab = (t: Tab) => { setTab(t); setSelected(new Set()); setUrlParam("vista", t === "apartadas" ? null : t); };

  const releaseMany = (reason: string) =>
    start(async () => {
      let ok = 0;
      const errors: string[] = [];
      for (const r of selReleasable) {
        const res = await releaseHold(r.id, reason);
        if (res.ok) ok++;
        else errors.push(`${r.stock_units?.serial ?? "—"}: ${res.error}`);
      }
      if (ok) toast.ok(ok === 1 ? tr("1 apartado liberado") : tr("{n} apartados liberados", { n: ok }));
      if (errors.length) toast.error(errors.slice(0, 3).join(" · "));
      setReleasing(false);
      setSelected(new Set());
    });

  const moveMany = (to: string, reason: string) =>
    start(async () => {
      const res = await transferHolds(sel.map((r) => r.id), to, reason);
      if (!res.ok) return void toast.error(res.error);
      toast.ok(tr("{n} apartados pasaron a {name}", { n: res.data ?? sel.length, name: people[to] ?? tr("la vendedora") }));
      setMoving(false);
      setSelected(new Set());
    });

  const tabViews: ListView<Tab, never>[] = [
    { value: "apartadas", label: tr("Apartadas") },
    { value: "pedido", label: tr("En pedido") },
    { value: "vencen", label: tr("Vencen pronto") },
    { value: "historico", label: tr("Histórico") },
  ];
  const tabCounts: Record<Tab, number> = { apartadas: holdsActive.length, pedido: slabs.length, vencen: slabs.filter(endsSoon).length, historico: holdsReleased.length };

  const slabCell = (serial: string | undefined, id: string, sub: string) => (
    <span className="block min-w-0">
      <Link href={`/erp/inventory/busqueda?placa=${id}`} className="relative z-10 font-mono text-xs font-semibold text-(--ink) hover:underline">{serial ?? "—"}</Link>
      <span className="block truncate text-xs text-(--ink-muted)">{sub}</span>
    </span>
  );

  const holdColumns: DataColumn<HoldRow>[] = [
    { key: "placa", header: tr("Placa"), card: "title", className: "min-w-48", cell: (r) => slabCell(r.stock_units?.serial, r.stock_unit_id, `${r.stock_units?.products?.name ?? "—"}${r.stock_units?.area_m2 ? ` · ${formatQty(r.stock_units.area_m2, r.stock_units.products?.unit_code ?? "M2")}` : ""}`) },
    {
      key: "cliente",
      header: tr("Cliente · obra"),
      card: "sub",
      className: "min-w-44",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block text-(--ink)">{r.customer_name}</span>
          {(r.project || r.notes) && <span className="block max-w-xs truncate text-xs text-(--ink-muted)" title={r.notes ?? undefined}>{[r.project, r.notes?.split("\n").pop()].filter(Boolean).join(" · ")}</span>}
        </span>
      ),
    },
    { key: "vendedora", header: tr("Vendedora"), card: "meta", className: "whitespace-nowrap", cell: (r) => name(r.held_by) },
    {
      key: "fecha",
      header: tab === "historico" ? tr("Liberado") : tr("Desde"),
      card: "meta",
      className: "whitespace-nowrap",
      cell: (r) =>
        r.status === "liberado" ? (
          <span className="block text-xs text-(--ink-muted)">
            <span className="block text-table text-(--ink)">{r.released_at ? fmtDay(tsDay(r.released_at)) : "—"}</span>
            {[r.released_by ? name(r.released_by) : null, r.release_reason].filter(Boolean).join(" · ")}
          </span>
        ) : (
          <span className="block">{fmtDay(tsDay(r.created_at))}<span className="block text-xs text-(--ink-muted)">{tr("sin fecha límite")}</span></span>
        ),
    },
    {
      key: "accion",
      header: <span className="sr-only">{tr("Acciones")}</span>,
      align: "right",
      card: "status",
      className: "whitespace-nowrap",
      cell: (r) =>
        r.status === "liberado" ? <Badge tone="neutral">{tr("Liberado")}</Badge> : canRelease(r) ? (
          <Button size="sm" variant="secondary" className="relative z-10" disabled={pending} onClick={() => { setSelected(new Set([r.id])); setReleasing(true); }}>{tr("Liberar")}</Button>
        ) : (
          <Badge tone="warning">{tr("Apartada")}</Badge>
        ),
    },
  ];

  const slabColumns: DataColumn<OrderSlab>[] = [
    { key: "placa", header: tr("Placa"), card: "title", className: "min-w-48", cell: (s) => slabCell(s.serial, s.id, `${s.product_name} · ${formatQty(s.qty_on_hand, s.unit_code)}`) },
    {
      key: "pedido",
      header: tr("Pedido · cliente"),
      card: "sub",
      className: "min-w-44",
      cell: (s) => {
        const o = orderOf(s);
        const pend = s.alloc_order_status === "por_confirmar";
        return (
          <span className="block min-w-0">
            {s.alloc_order_id ? <Link href={`/erp/sales/pedidos/${s.alloc_order_id}`} className="relative z-10 font-medium text-(--ink) hover:underline">{tr("Pedido {folio}", { folio: s.alloc_order_folio ?? "" })}</Link> : "—"}
            <span className="block truncate text-xs text-(--ink-muted)">{[o?.accounts?.trade_name || o?.accounts?.legal_name, o?.project_name].filter(Boolean).join(" · ") || (pend ? tr("Por confirmar") : tr("Confirmado"))}</span>
          </span>
        );
      },
    },
    { key: "vendedora", header: tr("Vendedora"), card: "meta", className: "whitespace-nowrap", cell: (s) => { const o = orderOf(s); return o ? name(o.owner_id) : "—"; } },
    {
      key: "hasta",
      header: tr("Hasta"),
      card: "status",
      className: "whitespace-nowrap",
      cell: (s) => {
        const pend = s.alloc_order_status === "por_confirmar";
        const d = pend && s.alloc_hold_until ? daysUntil(today, s.alloc_hold_until) : null;
        const tone = d !== null && d < 0 ? "text-danger" : d !== null && d <= 2 ? "text-warning" : "";
        return pend && s.alloc_hold_until ? (
          <span className="block">
            <span className={cn("block", tone || "text-(--ink)")}>{fmtDay(s.alloc_hold_until)}</span>
            <span className={cn("block text-xs", tone || "text-(--ink-muted)")}>
              {d === null ? "" : d < 0 ? tr("venció hace {d} {días}", { d: -d, días: -d === 1 ? tr("día") : tr("días") }) : d === 0 ? tr("vence hoy") : d === 1 ? tr("vence mañana") : tr("{d} días", { d: d })}
            </span>
          </span>
        ) : (
          <span className="text-(--ink-muted)">{pend ? "—" : tr("Confirmado: no vence")}</span>
        );
      },
    },
    {
      key: "accion",
      header: <span className="sr-only">{tr("Acciones")}</span>,
      align: "right",
      card: "foot",
      className: "whitespace-nowrap",
      cell: (s) => {
        const o = orderOf(s);
        const pend = s.alloc_order_status === "por_confirmar";
        const d = pend && s.alloc_hold_until ? daysUntil(today, s.alloc_hold_until) : null;
        const mineOrder = !!o && (o.owner_id === userId || o.secondary_owner_id === userId);
        return pend && s.alloc_order_id && s.alloc_hold_until && canExtend && (mineOrder || releaseAny) ? (
          <Button size="sm" className="relative z-10" variant={d !== null && d <= 2 ? "primary" : "secondary"} onClick={() => setExtending({ orderId: s.alloc_order_id!, folio: s.alloc_order_folio ?? "", until: s.alloc_hold_until! })}>{tr("Alargar")}</Button>
        ) : null;
      },
    },
  ];

  const emptyHolds = anyFilter
    ? { title: tr("Nada coincide con el filtro"), description: undefined }
    : tab === "historico"
      ? { title: tr("Aún no hay apartados liberados"), description: undefined }
      : { title: tr("No hay placas apartadas"), description: tr("Aparta desde Búsqueda de inventario: marca las placas y toca «Apartar».") };
  const emptySlabs = anyFilter
    ? { title: tr("Nada coincide con el filtro"), description: undefined }
    : tab === "vencen"
      ? { title: tr("Nada vence pronto"), description: tr("Ninguna placa de pedido vence en los próximos 2 días.") }
      : { title: tr("No hay placas en pedidos"), description: tr("Se asignan al aceptar una cotización o desde el pedido.") };

  return (
    <div className="space-y-4">
      <PageHeader
        title={tr("Apartados")}
        count={tabCounts[tab]}
        lead={tr("Quién tiene cada placa y hasta cuándo. Los apartados no vencen; las placas de pedidos por confirmar sí (15 días, se pueden alargar).")}
      />
      <ViewTabs views={tabViews} value={tab} onChange={changeTab} counts={tabCounts} label={tr("Vista de apartados")} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-80">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={isSlabs ? tr("Placa, material, pedido o cliente…") : tr("Placa, material, cliente u obra…")} aria-label={tr("Buscar apartados")} />
        </div>
        <FilterSelect label={tr("Vendedora")} value={seller} options={sellerOptions} onChange={setSeller} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>

      {isSlabs ? (
        <DataTable
          rows={slabsPager.shown}
          columns={slabColumns}
          rowKey={(s) => s.id}
          empty={<EmptyState variant={anyFilter ? "search" : "empty"} title={emptySlabs.title} description={emptySlabs.description} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />}
          footer={
            <PagerFooter {...slabsPager.footer}>
              {!orderTopic && slabs.length > 0 && <span>{tr("El cliente y la vendedora de cada pedido solo los ve quien puede consultar pedidos.")}</span>}
            </PagerFooter>
          }
        />
      ) : (
        <DataTable
          rows={holdsPager.shown}
          columns={holdColumns}
          rowKey={(r) => r.id}
          rowClassName={(r) => cn(flash.has(r.id) && "maya-row-flash")}
          select={tab === "apartadas" && (canHold || releaseAny) ? { selected, onChange: setSelected, can: (r) => canRelease(r) || releaseAny, label: (r) => tr("Elegir {serial}", { serial: r.stock_units?.serial ?? "" }), allLabel: tr("Elegir todos los de esta página") } : undefined}
          empty={<EmptyState variant={anyFilter ? "search" : "empty"} title={emptyHolds.title} description={emptyHolds.description} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />}
          footer={<PagerFooter {...holdsPager.footer} />}
        />
      )}

      {tab === "apartadas" && sel.length > 0 && (
        <SelectionBar summary={sel.length === 1 ? tr("1 apartado") : tr("{n} apartados", { n: sel.length })} onClear={() => setSelected(new Set())}>
          {releaseAny && (
            <button type="button" onClick={() => setMoving(true)} className="h-8 rounded-full border border-white/40 px-4 text-xs font-medium text-white hover:bg-white/10">{tr("Pasar a otra vendedora")}</button>
          )}
          <button type="button" disabled={!selReleasable.length} onClick={() => setReleasing(true)} className="h-8 rounded-full bg-white px-4 text-xs font-medium text-(--maya-neutral-black) hover:opacity-90 disabled:opacity-40">
            {selReleasable.length && selReleasable.length < sel.length ? tr("Liberar {n}", { n: selReleasable.length }) : tr("Liberar")}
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
      title={count === 1 ? tr("Liberar la placa {serials}", { serials: serials[0] }) : tr("Liberar {n} apartados", { n: count })}
      description={`${count > 1 ? `${serials.slice(0, 8).join(", ")}${serials.length > 8 ? "…" : ""}. ` : ""}${tr("Quedan disponibles para cualquier vendedora. Queda en el histórico con el motivo.")}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending} onClick={() => onSave(reason)}>{pending ? tr("Liberando…") : tr("Liberar")}</Button>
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
      title={count === 1 ? tr("Pasar 1 apartado a otra vendedora") : tr("Pasar {n} apartados a otra vendedora", { n: count })}
      description={tr("El apartado no se libera: solo cambia de dueña. Queda anotado en el apartado y les avisa a las dos en la campana.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || !to} onClick={() => onSave(to, reason)}>{pending ? tr("Pasando…") : tr("Pasar")}</Button>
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
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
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
                {tr("+{n} días", { n })}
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
