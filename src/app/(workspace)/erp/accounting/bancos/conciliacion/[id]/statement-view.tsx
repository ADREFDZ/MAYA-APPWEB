"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DocColumn,
  Field,
  DocColumns,
  EmptyState,
  MenuItem,
  MoreMenu,
  Notice,
  PageHeader,
  SearchInput,
  SectionCard,
  Textarea,
  Totals,
  ViewTabs,
  cn,
  useConfirm,
  useToast,
  type DataColumn,
  type ListView,
} from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { money } from "../../../../sales/shared";
import { fmtDate } from "../../../../purchases/shared";
import { closeStatement, createMovement, loadStatement, matchLine, reopenStatement, unmatchLine, voidMovement } from "../../actions";
import { MatchDialog, MovementDialog, type LedgerOption } from "../../bank-dialogs";
import { firstTab, lineState, monthLabel, type BookEntry, type MatchKind, type StatementDetail, type StatementLineRow } from "../../shared";

type Tab = "todos" | "empatados" | "revisar" | "banco" | "libros";

/** Dónde se abre cada documento de libros. */
const docHref = (kind: MatchKind, id: string, accountId: string) =>
  kind === "cobro" ? `/erp/accounting/cobros/${id}` : kind === "pago" ? `/erp/accounting/pagos-proveedores/${id}` : `/erp/accounting/bancos/${accountId}`;

/**
 * Conciliación de un mes (Bank Reconciliation de SPS): cada movimiento del banco con su documento de libros. Lo que
 * se empató solo viene marcado «auto»; lo dudoso trae una sugerencia para aceptar; lo que solo está en el banco
 * (comisiones, IVA, intereses) se registra ahí mismo; lo que solo está en libros es tránsito. A la derecha, el cuadre
 * y «Cerrar mes», que solo se activa con todo empatado y diferencia cero.
 */
export function StatementView({ initial, ledger, canManage, canReopen }: { initial: StatementDetail; ledger: LedgerOption[]; canManage: boolean; canReopen: boolean }) {
  const tr = useTr(ERP_ACCOUNTING);
  const toast = useToast();
  const confirm = useConfirm();
  const [s, setS] = useState(initial);
  const [tab, setTab] = useState<Tab>(firstTab(initial.totals));
  const [q, setQ] = useState("");
  const [matching, setMatching] = useState<StatementLineRow | null>(null);
  const [registering, setRegistering] = useState<StatementLineRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<StatementLineRow | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const saving = useRef(0);
  const open = canManage && s.status === "en_revision";
  const cur = s.currency_code;

  const reload = async () => {
    const r = await loadStatement(s.id);
    if (r.ok && r.data) setS(r.data);
  };
  // Cambios de otras personas (cobros, pagos, movimientos o esta conciliación): una sola recarga agrupada.
  const timer = useRef<number | undefined>(undefined);
  useRealtime<Record<string, unknown>>(
    ["erp:banks:all"],
    ({ record }) => {
      if (saving.current > 0) return;
      if (record?.statement_id && record.statement_id !== s.id) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(reload, 600);
    },
    { onResync: reload },
  );

  const run = (key: string, fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: string) => {
    setBusy(key);
    saving.current += 1;
    start(async () => {
      const r = await fn();
      saving.current -= 1;
      setBusy(null);
      if (!r.ok) return void toast.error(r.error);
      if (done) toast.ok(done);
      await reload();
    });
  };

  const counts = useMemo(() => {
    const c = { todos: s.lines.length, empatados: 0, revisar: 0, banco: 0, libros: s.book_only.length } as Record<Tab, number>;
    for (const l of s.lines) {
      const st = lineState(l);
      if (st === "ok") c.empatados++;
      else if (st === "sug") c.revisar++;
      else c.banco++;
    }
    return c;
  }, [s]);
  const views: ListView<Tab, StatementLineRow>[] = [
    { value: "todos", label: tr("Todos") },
    { value: "empatados", label: tr("Empatados") },
    { value: "revisar", label: tr("Por revisar") },
    { value: "banco", label: tr("Solo en el banco") },
    { value: "libros", label: tr("Solo en libros") },
  ];

  const needle = q.trim().toLowerCase();
  const hit = (...v: (string | null | undefined)[]) => !needle || v.some((x) => x?.toLowerCase().includes(needle) || false);
  const lines = s.lines.filter((l) => {
    const st = lineState(l);
    if (tab === "empatados" && st !== "ok") return false;
    if (tab === "revisar" && st !== "sug") return false;
    if (tab === "banco" && st !== "bank") return false;
    return hit(l.description, l.counterparty, l.reference, l.tracking, l.detail, l.match?.folio, l.suggest?.folio, String(l.amount));
  });
  const book = s.book_only.filter((b) => hit(b.folio, b.label, b.reference, String(b.amount)));

  const signed = (dir: "abono" | "cargo", amount: number) => (
    <span className={cn("whitespace-nowrap tabular-nums", dir === "abono" ? "text-ok" : "text-(--ink)")}>{dir === "abono" ? "+" : "−"}{money(amount, cur)}</span>
  );
  const kindName = (k: MatchKind) => (k === "cobro" ? tr("Cobro") : k === "pago" ? tr("Pago") : tr("Movimiento del banco"));

  const columns: DataColumn<StatementLineRow>[] = [
    { key: "fecha", header: tr("Fecha"), className: "w-24 whitespace-nowrap", cell: (l) => <span className="text-table text-(--ink-muted)">{fmtDate(l.date)}</span> },
    {
      key: "banco",
      header: tr("Movimiento del banco"),
      card: "title",
      className: "min-w-64",
      cell: (l) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium">{l.description}</span>
          <span className="block truncate text-xs text-(--ink-muted)">
            {[l.counterparty, l.reference ? tr("Ref. {r}", { r: l.reference }) : null].filter(Boolean).join(" · ")}
            <span className="md:hidden">{l.counterparty || l.reference ? " · " : ""}{fmtDate(l.date)}</span>
          </span>
        </span>
      ),
    },
    { key: "importe", header: tr("Importe"), align: "right", card: "amount", cell: (l) => signed(l.direction, l.amount) },
    {
      key: "libros",
      header: tr("En libros"),
      card: "status",
      className: "min-w-72",
      cell: (l) => {
        const st = lineState(l);
        if (st === "ok" && l.match && l.match_kind && l.match_id)
          return (
            <span className="flex items-center gap-2">
              <Badge tone="ok">{l.match_mode === "auto" ? tr("Empatado · auto") : tr("Empatado")}</Badge>
              <Link href={docHref(l.match_kind, l.match_id, s.bank_account_id)} className="min-w-0 truncate text-table hover:underline">
                <span className="font-mono text-xs font-semibold">{l.match.folio}</span> <span className="text-(--ink-muted)">{l.match.label && l.match.label !== l.description ? l.match.label : kindName(l.match_kind)}</span>
              </Link>
              {open && (l.match_kind === "movimiento" ? (
                <Button size="sm" variant="ghost" className="ml-auto" disabled={pending} onClick={() => { setReason(""); setVoiding(l); }}>
                  {tr("Anular")}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" className="ml-auto" disabled={pending} onClick={() => run(l.id, () => unmatchLine(l.id), tr("Empate deshecho"))}>
                  {tr("Deshacer")}
                </Button>
              ))}
            </span>
          );
        if (st === "sug" && l.suggest && l.suggest_kind && l.suggest_id)
          return (
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 text-table">
                <span className="text-(--ink-muted)">{tr("¿Es")} </span>
                <Link href={docHref(l.suggest_kind, l.suggest_id, s.bank_account_id)} className="hover:underline"><span className="font-mono text-xs font-semibold">{l.suggest.folio}</span></Link>
                <span className="text-(--ink-muted)"> · {[l.suggest.label, fmtDate(l.suggest.date)].filter(Boolean).join(" · ")}?</span>
              </span>
              {open && (
                <span className="ml-auto flex gap-1">
                  <Button size="sm" disabled={pending} onClick={() => run(l.id, () => matchLine(l.id, l.suggest_kind!, l.suggest_id!), tr("Empatado"))}>{busy === l.id ? tr("Empatando…") : tr("Sí, empatar")}</Button>
                  <Button size="sm" variant="secondary" disabled={pending} onClick={() => setMatching(l)}>{tr("Otro")}</Button>
                </span>
              )}
            </span>
          );
        return (
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone="warning">{tr("Sin documento")}</Badge>
            {open && (
              <span className="ml-auto flex gap-1">
                <Button size="sm" disabled={pending} onClick={() => setRegistering(l)}>{tr("Registrar")}</Button>
                <Button size="sm" variant="secondary" disabled={pending} onClick={() => setMatching(l)}>{tr("Empatar")}</Button>
              </span>
            )}
          </span>
        );
      },
    },
  ];

  const bookColumns: DataColumn<BookEntry>[] = [
    { key: "fecha", header: tr("Fecha"), className: "w-24 whitespace-nowrap", cell: (b) => <span className="text-table text-(--ink-muted)">{fmtDate(b.date)}</span> },
    {
      key: "doc",
      header: tr("Documento"),
      card: "title",
      className: "min-w-64",
      cell: (b) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium"><span className="font-mono text-xs font-semibold">{b.folio}</span> · {kindName(b.kind)}</span>
          <span className="block truncate text-xs text-(--ink-muted)">{[b.label, b.reference].filter(Boolean).join(" · ") || "—"}</span>
        </span>
      ),
    },
    { key: "importe", header: tr("Importe"), align: "right", card: "amount", cell: (b) => signed(b.direction, b.amount) },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (b) => <Badge tone="info">{b.date > s.period_end ? tr("Mes siguiente") : tr("En tránsito")}</Badge>,
    },
  ];

  const t = s.totals;
  const ready = t.unmatched === 0 && t.difference === 0;
  const doClose = async () => {
    const ok = await confirm({
      title: tr("¿Cerrar {mes}?", { mes: monthLabel(s.period_start, true) }),
      body: tr("Los movimientos empatados de este mes ya no se pueden deshacer ni anular. Reabrirlo lo autoriza Dirección."),
      confirmLabel: tr("Cerrar mes"),
    });
    if (ok) run("close", () => closeStatement(s.id), tr("Mes conciliado y cerrado"));
  };
  const doReopen = async () => {
    const ok = await confirm({ title: tr("¿Reabrir {mes}?", { mes: monthLabel(s.period_start, true) }), body: tr("Vuelve a quedar en revisión para corregir empates."), confirmLabel: tr("Reabrir"), tone: "warning" });
    if (ok) run("reopen", () => reopenStatement(s.id), tr("Mes reabierto"));
  };

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: `/erp/accounting/bancos/${s.bank_account_id}`, label: `${s.bank_name} ${cur}` }}
        eyebrow={`${s.bank_name} ${cur}${s.last4 ? ` ···${s.last4}` : ""}`}
        title={tr("Conciliación de {mes}", { mes: monthLabel(s.period_start, true) })}
        status={s.status === "cerrado" ? <Badge tone="ok">{tr("Cerrado")}</Badge> : <Badge tone="warning">{tr("En revisión")}</Badge>}
        lead={s.file_name ? tr("Estado de cuenta: {file}", { file: s.file_name }) : undefined}
        actions={
          canReopen && s.status === "cerrado" ? (
            <MoreMenu label={tr("Más acciones de la conciliación")}>
              {(close) => <MenuItem onClick={() => { close(); void doReopen(); }}>{tr("Reabrir mes")}</MenuItem>}
            </MoreMenu>
          ) : undefined
        }
      />

      <DocColumns>
        <DocColumn>
          <SectionCard title={tr("Movimientos")} sub={counts.empatados === 1 ? tr("{n} del banco · 1 empatado", { n: String(s.lines.length) }) : tr("{n} del banco · {m} empatados", { n: String(s.lines.length), m: String(counts.empatados) })} className="max-lg:order-2">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ViewTabs views={views} value={tab} onChange={setTab} counts={counts} label={tr("Movimientos de la conciliación")} />
                <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar concepto, referencia o folio")} className="w-full sm:w-64" aria-label={tr("Buscar")} />
              </div>
              {tab === "libros" ? (
                <>
                  <p className="text-xs text-(--ink-muted)">{tr("Cobros, pagos y movimientos registrados hasta el fin del mes que el banco todavía no refleja. Se quedan en tránsito y se empatan con el estado de cuenta siguiente.")}</p>
                  <DataTable
                    rows={book}
                    columns={bookColumns}
                    rowKey={(b) => `${b.kind}:${b.id}`}
                    href={(b) => docHref(b.kind, b.id, s.bank_account_id)}
                    empty={<EmptyState compact title={needle ? tr("Nada coincide con la búsqueda") : tr("No hay nada en tránsito")} />}
                  />
                </>
              ) : (
                <DataTable
                  rows={lines}
                  columns={columns}
                  rowKey={(l) => l.id}
                  rowClassName={(l) => busy === l.id && "opacity-60"}
                  empty={
                    <EmptyState
                      compact
                      variant={needle ? "search" : "empty"}
                      title={needle ? tr("Nada coincide con la búsqueda") : tab === "revisar" ? tr("No hay sugerencias por revisar") : tab === "banco" ? tr("Todo lo del banco ya tiene su documento") : tr("Sin movimientos")}
                    />
                  }
                />
              )}
            </div>
          </SectionCard>
        </DocColumn>

        <DocColumn sticky>
          <SectionCard title={tr("Cuadre")} sub={tr("Al {date}", { date: fmtDate(s.period_end) })} className="max-lg:order-1">
            <div className="space-y-4">
              <Totals
                rows={[
                  { key: "bank", label: tr("Saldo final del banco"), value: money(s.closing, cur) },
                  { key: "tin", label: tr("+ Depósitos en tránsito"), value: money(t.transit_in, cur), kind: "muted" },
                  { key: "tout", label: tr("− Cargos en tránsito"), value: money(t.transit_out, cur), kind: "muted" },
                  { key: "adj", label: tr("Saldo ajustado"), value: money(t.adjusted, cur) },
                  { key: "book", label: tr("Saldo en libros"), value: money(t.book, cur) },
                  { key: "diff", label: tr("Diferencia"), value: <span className={t.difference === 0 ? "text-ok" : "text-danger"}>{money(t.difference, cur)}</span>, kind: "total" },
                ]}
              />
              <dl className="grid grid-cols-2 gap-2 text-xs text-(--ink-muted)">
                <div><dt>{tr("Saldo inicial")}</dt><dd className="tabular-nums text-(--ink)">{money(s.opening, cur)}</dd></div>
                <div className="text-right"><dt>{tr("Depósitos / cargos")}</dt><dd className="tabular-nums text-(--ink)">{money(s.deposits, cur)} / {money(s.charges, cur)}</dd></div>
              </dl>
              {s.status === "cerrado" ? (
                <Notice tone="ok" title={tr("Mes conciliado")}>{s.closed_at ? tr("Cerrado el {date}.", { date: fmtDate(s.closed_at.slice(0, 10)) }) : null}</Notice>
              ) : (
                <>
                  {t.unmatched > 0 ? (
                    <Notice tone="warning" title={t.unmatched === 1 ? tr("1 movimiento del banco sin documento") : tr("{n} movimientos del banco sin documento", { n: String(t.unmatched) })}>
                      {t.suggested === 1 ? tr("1 tiene sugerencia: revísala en «Por revisar».") : t.suggested ? tr("{n} tienen sugerencia: revísalas en «Por revisar».", { n: String(t.suggested) }) : t.unmatched === 1 ? tr("Regístralo o empátalo en «Solo en el banco».") : tr("Regístralos o empátalos en «Solo en el banco».")}
                    </Notice>
                  ) : t.difference !== 0 ? (
                    <Notice tone="danger" title={tr("Todo empata, pero hay diferencia")}>{tr("Revisa el saldo inicial de la cuenta o documentos registrados con otra fecha o importe.")}</Notice>
                  ) : (
                    <Notice tone="ok" title={tr("Todo cuadra")}>{tr("Ya puedes cerrar el mes.")}</Notice>
                  )}
                  {canManage && (
                    <Button className="w-full" disabled={!ready || pending} onClick={doClose}>{busy === "close" ? tr("Cerrando…") : tr("Cerrar mes")}</Button>
                  )}
                </>
              )}
            </div>
          </SectionCard>
        </DocColumn>
      </DocColumns>

      {matching && (
        <MatchDialog
          line={matching}
          accountId={s.bank_account_id}
          currency={cur}
          pending={pending}
          onClose={() => setMatching(null)}
          onSave={(b) => { const l = matching; setMatching(null); run(l.id, () => matchLine(l.id, b.kind, b.id), tr("Empatado")); }}
        />
      )}
      {voiding && voiding.match && (
        <Dialog
          open
          onClose={() => setVoiding(null)}
          title={tr("¿Anular el movimiento {f}?", { f: voiding.match.folio })}
          description={tr("Se reversa su póliza y el renglón del banco vuelve a quedar sin documento. Si es un traspaso, se anula en las dos cuentas.")}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setVoiding(null)}>{tr("Regresar")}</Button>
              <Button
                variant="danger"
                disabled={pending || !reason.trim()}
                onClick={() => { const l = voiding; setVoiding(null); run(l.id, () => voidMovement(l.match_id!, reason), tr("Movimiento anulado")); }}
              >
                {tr("Anular")}
              </Button>
            </div>
          }
        >
          <Field label={tr("Motivo")} htmlFor="st-void"><Textarea id="st-void" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Dialog>
      )}
      {registering && (
        <MovementDialog
          line={registering}
          account={{ id: s.bank_account_id, currency_code: cur }}
          ledger={ledger}
          pending={pending}
          onClose={() => setRegistering(null)}
          onSave={(v) => {
            const l = registering;
            setRegistering(null);
            run(l.id, async () => { const r = await createMovement(v); return r.ok ? { ok: true } : r; }, tr("Movimiento registrado y empatado"));
          }}
        />
      )}
    </div>
  );
}
