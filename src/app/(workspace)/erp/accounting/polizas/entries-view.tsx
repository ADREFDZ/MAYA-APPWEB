"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, ButtonLink, Combobox, DataTable, Dialog, Drawer, EmptyState, Field, Input, Notice, NUM_INPUT, PageHeader, PagerFooter, SearchInput, Select, Skeleton, Textarea, ViewTabs, useListView, usePager, useToast, type DataColumn, type ListView } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { manualProblems, monthKey, monthRange, normText, round2, totals, type ManualLine } from "@/lib/erp/accounting";
import { createManualEntry, reverseEntry } from "../actions";
import { ENTRY_FIELDS, ENTRY_LINE_FIELDS, money, sourceHref, type EntryLineRow, type EntryRow } from "../shared";

export type AccountName = { code: string; name: string; accepts_entries: boolean; is_active: boolean };
type Origin = "todas" | "regla" | "manual" | "reversa";

/**
 * Pólizas del mes con el molde «Lista» (ADR-114): mes y «Póliza manual» arriba, aviso de lo que no tiene póliza,
 * pestañas por origen (Automáticas, Manuales, Reversas), buscador, 50 por página y el total de cargos al pie. Cada
 * póliza abre su detalle en un panel con sus movimientos y la póliza inversa.
 */
export function EntriesView({ month, months, initial, accounts, pendingCount, closed, canEdit, loadError }: {
  month: string; months: string[]; initial: EntryRow[]; accounts: AccountName[]; pendingCount: number; closed: boolean; canEdit: boolean; loadError?: boolean;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const locale = useLocale();
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<EntryRow | null>(null);
  const [manual, setManual] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const names = useMemo(() => new Map(accounts.map((a) => [a.code, a.name])), [accounts]);
  const [from, to] = monthRange(month);

  const refetch = async (id: string) => {
    const { data } = await realtimeClient().from("acc_entries").select(ENTRY_FIELDS).eq("id", id).maybeSingle();
    const e = data as EntryRow | null;
    if (!e || e.entry_date < from || e.entry_date >= to) return;
    setRows((l) => (l.some((x) => x.id === id) ? l.map((x) => (x.id === id ? e : x)) : [e, ...l]));
    setOpen((o) => (o?.id === id ? e : o));
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 1400);
  };
  useRealtime<{ id?: string }>(["erp:accounting:all"], ({ table, record }) => {
    if (table === "acc_entries" && record?.id) void refetch(record.id);
  }, {
    onResync: async () => {
      const { data } = await realtimeClient().from("acc_entries").select(ENTRY_FIELDS).gte("entry_date", from).lt("entry_date", to).order("entry_date", { ascending: false }).order("folio", { ascending: false }).limit(2000);
      if (data) setRows(data as EntryRow[]);
    },
  });

  const nq = normText(q);
  const views: ListView<Origin, EntryRow>[] = [
    { value: "todas", label: tr("Todas") },
    { value: "regla", label: tr("Automáticas"), params: { origen: "regla" }, test: (r) => r.origin === "regla" },
    { value: "manual", label: tr("Manuales"), params: { origen: "manual" }, test: (r) => r.origin === "manual" },
    { value: "reversa", label: tr("Reversas"), params: { origen: "reversa" }, test: (r) => r.origin === "reversa" },
  ];
  const { view, setView, counts, inView } = useListView(views, "todas", rows);
  const visible = rows.filter((r) => inView(r) && (!nq || normText(`${r.folio} ${r.memo} ${r.source_label ?? ""}`).includes(nq)));
  const { top, shown, footer } = usePager(visible, `${view}|${q}`);
  const visibleTotal = round2(visible.reduce((s, r) => s + Number(r.total || 0), 0));
  const isCurrent = month === monthKey(new Date());
  const monthLabel = (m: string) => {
    const [y, mm] = m.split("-").map(Number);
    const s = new Date(y, mm - 1, 1).toLocaleDateString(INTL_LOCALE[locale], { month: "long", year: "numeric" });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const dateLabel = (d: string) => {
    const [y, mm, dd] = d.split("-").map(Number);
    return new Date(y, mm - 1, dd).toLocaleDateString(INTL_LOCALE[locale], { day: "numeric", month: "short" });
  };
  const originLabel = (o: EntryRow["origin"]) => (o === "regla" ? tr("Automática") : o === "manual" ? tr("Manual") : tr("Reversa"));

  const columns: DataColumn<EntryRow>[] = [
    { key: "folio", header: tr("Folio"), cell: (r) => <span className="font-medium tabular-nums text-(--ink)">{r.folio}</span>, className: "w-24 whitespace-nowrap", card: "title" },
    { key: "date", header: tr("Fecha"), cell: (r) => <span className="whitespace-nowrap text-(--ink-muted)">{dateLabel(r.entry_date)}</span>, className: "w-24", card: "meta" },
    { key: "memo", header: tr("Movimiento"), cell: (r) => <span className="text-(--ink)">{r.memo || "—"}</span>, card: "sub" },
    { key: "doc", header: tr("Documento"), cell: (r) => <span className="text-(--ink-muted)">{r.source_label ?? "—"}</span> },
    { key: "total", header: tr("Importe"), cell: (r) => <span className="whitespace-nowrap tabular-nums">{money(r.total)}</span>, align: "right", card: "amount" },
    {
      key: "origin", header: tr("Origen"), card: "status", className: "w-40",
      cell: (r) => (
        <span className="inline-flex items-center gap-2 whitespace-nowrap">
          <Badge tone={r.origin === "reversa" ? "info" : "neutral"}>{originLabel(r.origin)}</Badge>
          {r.reversed_by_id && <span className="text-xs text-(--ink-muted)">{tr("revertida")}</span>}
        </span>
      ),
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Pólizas")}
        count={counts[view]}
        status={<Badge tone={closed ? "neutral" : "info"}>{closed ? tr("Mes cerrado") : isCurrent ? tr("Mes en curso") : tr("Mes abierto")}</Badge>}
        lead={tr("Se generan solas con cada movimiento. No se editan: se corrigen con su póliza inversa.")}
        actions={
          <>
            <Select aria-label={tr("Mes")} value={month} onChange={(e) => router.push(`/erp/accounting/polizas?mes=${e.target.value}`)} className="h-10 w-48 rounded-full text-sm">
              {(months.includes(month) ? months : [month, ...months]).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </Select>
            {canEdit && !closed && <Button onClick={() => setManual(true)}><Icon name="plus" className="size-4" />{tr("Póliza manual")}</Button>}
          </>
        }
      />
      {loadError && <Notice tone="danger" title={tr("No se pudo cargar. Revisa que se haya corrido la migración de contabilidad.")} />}
      {pendingCount > 0 && (
        <Notice tone="warning" title={pendingCount === 1 ? tr("1 movimiento de este mes no tiene póliza todavía.") : tr("{n} movimientos de este mes no tienen póliza todavía.", { n: pendingCount })}
          action={<ButtonLink href="/erp/accounting/periodos" size="sm" variant="secondary">{tr("Ver en Periodos y cierre")}</ButtonLink>}>
          {tr("Ahí ves qué le falta a cada uno.")}
        </Notice>
      )}
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Origen")} />
      {rows.length > 0 && (
        <div className="w-full sm:w-80">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Buscar póliza")} placeholder={tr("Folio, documento o concepto")} />
        </div>
      )}

      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={setOpen}
        rowClassName={(r) => flash === r.id && "maya-row-flash"}
        empty={
          rows.length
            ? <EmptyState variant="search" compact title={tr("Ninguna póliza coincide")} action={nq ? <Button variant="secondary" size="sm" onClick={() => setQ("")}>{tr("Limpiar búsqueda")}</Button> : undefined} />
            : <EmptyState title={tr("Sin pólizas en este mes")} description={tr("Aparecen aquí en cuanto un movimiento con regla validada se registra, o cuando alguien hace una póliza manual.")}
                action={<ButtonLink href="/erp/accounting/reglas" size="sm" variant="secondary">{tr("Ver reglas de póliza")}</ButtonLink>} />
        }
        footer={
          <PagerFooter {...footer}>
            {visible.length > 0 && <span className="tabular-nums">{tr("Total de cargos")} <span className="font-medium text-(--ink)">{money(visibleTotal)}</span></span>}
          </PagerFooter>
        }
      />

      {open && <EntryDrawer entry={open} names={names} canEdit={canEdit} onClose={() => setOpen(null)} dateLabel={dateLabel} originLabel={originLabel} onOpenEntry={async (id) => {
        const { data } = await realtimeClient().from("acc_entries").select(ENTRY_FIELDS).eq("id", id).maybeSingle();
        if (data) setOpen(data as EntryRow);
      }} />}
      {manual && <ManualDialog accounts={accounts.filter((a) => a.accepts_entries && a.is_active)} onClose={() => setManual(false)} />}
    </div>
  );
}

function EntryDrawer({ entry, names, canEdit, onClose, dateLabel, originLabel, onOpenEntry }: {
  entry: EntryRow; names: Map<string, string>; canEdit: boolean; onClose: () => void; dateLabel: (d: string) => string;
  originLabel: (o: EntryRow["origin"]) => string; onOpenEntry: (id: string) => void;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const toast = useToast();
  const [loaded, setLoaded] = useState<{ id: string; lines: EntryLineRow[] } | null>(null);
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, start] = useTransition();
  useEffect(() => {
    let alive = true;
    void realtimeClient().from("acc_entry_lines").select(ENTRY_LINE_FIELDS).eq("entry_id", entry.id).order("position")
      .then(({ data }) => alive && setLoaded({ id: entry.id, lines: (data ?? []) as EntryLineRow[] }));
    return () => { alive = false; };
  }, [entry.id]);
  const lines = loaded?.id === entry.id ? loaded.lines : null;
  const t = totals(lines ?? []);
  const href = sourceHref(entry.source_type, entry.source_id);
  const doReverse = () =>
    start(async () => {
      const r = await reverseEntry(entry.id, reason);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Póliza inversa registrada"));
      setReversing(false);
      onOpenEntry(r.data!.id);
    });

  return (
    <Drawer flush open onClose={onClose} width="max-w-2xl" label={entry.folio}
      header={
        <div className="flex items-start justify-between gap-4 border-b border-card-border px-6 pb-4 pt-6">
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">{tr("Póliza")} {entry.folio} · {dateLabel(entry.entry_date)} · {originLabel(entry.origin)}{entry.rule_code ? ` · ${tr("regla")} ${entry.rule_code}` : ""}</p>
            <h2 className="text-xl font-medium text-ink">{entry.memo || tr("Póliza")}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Cerrar")} className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-(--surface-subtle) hover:text-ink">×</button>
        </div>
      }
      footer={canEdit && entry.origin !== "reversa" && !entry.reversed_by_id ? (
        reversing ? (
          <div className="space-y-2">
            <Field label={tr("Motivo de la reversa *")} htmlFor="rev-reason"><Input id="rev-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setReversing(false)}>{tr("Cancelar")}</Button><Button disabled={busy || reason.trim().length < 5} onClick={doReverse}>{tr("Registrar póliza inversa")}</Button></div>
          </div>
        ) : <div className="flex justify-between gap-2"><Button variant="secondary" onClick={() => setReversing(true)}>{tr("Hacer póliza inversa")}</Button><Button variant="ghost" onClick={onClose}>{tr("Cerrar")}</Button></div>
      ) : undefined}>
      <div className="space-y-6 px-6 py-5">
        <section>
          <h3 className="mb-2 text-sm font-medium text-ink">{tr("Movimientos")}</h3>
          {lines === null ? <Skeleton className="h-40 w-full rounded-xl" /> : (
            <table className="w-full text-sm">
              <thead><tr className="border-b border-card-border text-left text-xs text-ink-muted">
                <th className="py-2 pr-3 font-medium">{tr("Cuenta")}</th><th className="py-2 pr-3 font-medium">{tr("Auxiliar")}</th>
                <th className="py-2 pr-3 text-right font-medium">{tr("Cargo")}</th><th className="py-2 text-right font-medium">{tr("Abono")}</th>
              </tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className="border-b border-card-border align-top">
                    <td className="py-2 pr-3"><span className="tabular-nums">{l.account_code}</span> <span className="text-ink-muted">{names.get(l.account_code) ?? ""}</span>
                      {l.currency_code !== "MXN" && l.amount_fx != null && <span className="block text-xs text-ink-muted">{money(l.amount_fx)} {l.currency_code} × {Number(l.fx_rate).toFixed(4)}</span>}</td>
                    <td className="py-2 pr-3 text-ink-muted">{l.aux_label ?? "—"}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{Number(l.debit) ? money(l.debit) : ""}</td>
                    <td className="py-2 text-right tabular-nums">{Number(l.credit) ? money(l.credit) : ""}</td>
                  </tr>
                ))}
                <tr className="font-semibold"><td className="py-2" colSpan={2}>{tr("Total")}</td><td className="py-2 pr-3 text-right tabular-nums">{money(t.debit)}</td><td className="py-2 text-right tabular-nums">{money(t.credit)}</td></tr>
              </tbody>
            </table>
          )}
        </section>
        {(href || entry.cfdi_uuid || entry.reverses_id || entry.reversed_by_id) && (
          <section>
            <h3 className="mb-2 text-sm font-medium text-ink">{tr("Ligada a")}</h3>
            <div className="flex flex-wrap gap-2 text-xs">
              {href && <Link href={href} className="rounded-full border border-card-border px-3 py-1.5 text-ink transition-colors hover:bg-(--surface-subtle)">{entry.source_label ?? tr("Documento")} ›</Link>}
              {entry.cfdi_uuid && <span className="rounded-full border border-card-border px-3 py-1.5">CFDI · {entry.cfdi_uuid.slice(0, 8)}…</span>}
              {entry.reverses_id && <button type="button" onClick={() => onOpenEntry(entry.reverses_id!)} className="rounded-full border border-card-border px-3 py-1.5 text-ink transition-colors hover:bg-(--surface-subtle)">{tr("Póliza original")} ›</button>}
              {entry.reversed_by_id && <button type="button" onClick={() => onOpenEntry(entry.reversed_by_id!)} className="rounded-full border border-card-border px-3 py-1.5 text-ink transition-colors hover:bg-(--surface-subtle)">{tr("Su póliza inversa")} ›</button>}
            </div>
          </section>
        )}
        {entry.reversed_by_id && <p className="text-xs text-ink-muted">{tr("Esta póliza ya tiene su reversa; no se puede revertir otra vez.")}</p>}
      </div>
    </Drawer>
  );
}

type Draft = ManualLine & { key: string };
let seq = 0;
const blank = (): Draft => ({ account_code: "", debit: 0, credit: 0, key: `m${++seq}` });

function ManualDialog({ accounts, onClose }: { accounts: AccountName[]; onClose: () => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const today = new Date();
  const [date, setDate] = useState(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`);
  const [memo, setMemo] = useState("");
  const [rows, setRows] = useState<Draft[]>([blank(), blank()]);
  const [busy, start] = useTransition();
  const opts = useMemo(() => accounts.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}`, keywords: a.name })), [accounts]);
  const up = (key: string, patch: Partial<Draft>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const used = rows.filter((r) => r.account_code || r.debit || r.credit);
  const problems = manualProblems(used, memo);
  const t = totals(used);
  const save = () =>
    start(async () => {
      const r = await createManualEntry({ date, memo, lines: used.map(({ account_code, debit, credit }) => ({ account_code, debit: round2(debit), credit: round2(credit) })) });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Póliza manual registrada"));
      onClose();
    });
  const num = (v: string) => Math.max(0, Number(v.replace(/,/g, "")) || 0);
  return (
    <Dialog open onClose={onClose} size="lg" title={tr("Póliza manual")} description={tr("Solo para lo que no viene de la operación: provisiones, depreciación, cierre. Queda en la bitácora con su motivo.")}
      footer={<div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-sm tabular-nums ${t.debit === t.credit && t.debit > 0 ? "text-ok" : "text-ink-muted"}`}>{tr("Cargos")} {money(t.debit)} · {tr("Abonos")} {money(t.credit)}</span>
        <div className="flex gap-2"><Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button><Button disabled={busy || problems.length > 0} onClick={save}>{busy ? tr("Guardando…") : tr("Registrar póliza")}</Button></div>
      </div>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
          <Field label={tr("Fecha")} htmlFor="mn-date"><Input id="mn-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={tr("Motivo *")} htmlFor="mn-memo"><Textarea id="mn-memo" rows={2} maxLength={1000} value={memo} onChange={(e) => setMemo(e.target.value)} /></Field>
        </div>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-ink-muted"><th className="py-1 pr-2 font-medium">{tr("Cuenta")}</th><th className="w-36 py-1 pr-2 font-medium">{tr("Cargo")}</th><th className="w-36 py-1 pr-2 font-medium">{tr("Abono")}</th><th className="w-8" /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-1 pr-2"><Combobox label={tr("Cuenta")} value={r.account_code || null} options={opts} searchable placeholder={tr("Elige la cuenta")} onChange={(v) => up(r.key, { account_code: v ?? "" })} /></td>
                <td className="py-1 pr-2"><Input aria-label={tr("Cargo")} inputMode="decimal" value={r.debit || ""} onChange={(e) => up(r.key, { debit: num(e.target.value), credit: num(e.target.value) ? 0 : r.credit })} className={NUM_INPUT} /></td>
                <td className="py-1 pr-2"><Input aria-label={tr("Abono")} inputMode="decimal" value={r.credit || ""} onChange={(e) => up(r.key, { credit: num(e.target.value), debit: num(e.target.value) ? 0 : r.debit })} className={NUM_INPUT} /></td>
                <td className="py-1">{rows.length > 2 && <Button size="sm" variant="ghost" aria-label={tr("Quitar renglón")} onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}>×</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length < 40 && <Button size="sm" variant="secondary" onClick={() => setRows((l) => [...l, blank()])}>{tr("Agregar renglón")}</Button>}
        {used.length > 0 && problems.length > 0 && <p className="text-xs text-ink-muted">{tl(problems[0])}</p>}
      </div>
    </Dialog>
  );
}
