"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Dialog, EmptyLine, Field, Kpi, KpiRow, MenuItem, MoreMenu, PageHeader, SectionCard, Textarea, Totals, cn, useToast } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { FORMAT_LABEL, parseStatement, type ParsedStatement } from "@/lib/erp/bank-statements";
import { money } from "../../../sales/shared";
import { fmtDate } from "../../../purchases/shared";
import { createMovement, createTransfer, importStatement, voidMovement } from "../actions";
import { MovementDialog, TransferDialog, type LedgerOption } from "../bank-dialogs";
import { MOVEMENT_LABEL, monthLabel, type BankOverview, type MovementKind, type StatementSummary } from "../shared";

export type MovementRow = {
  id: string;
  folio: string;
  moved_on: string;
  kind: MovementKind | "traspaso";
  direction: "abono" | "cargo";
  amount: number;
  description: string;
  reference: string | null;
  ledger_account: string | null;
  status: "registrado" | "anulado";
  void_reason: string | null;
};

/** Texto del PDF línea por línea (página por página), como lo leen los lectores de cada banco. */
async function pdfLines(bytes: Uint8Array): Promise<string> {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes.slice());
    const { text } = await extractText(pdf, { mergePages: false });
    return (text as string[]).join("\n");
  } catch {
    return "";
  }
}

/**
 * Una cuenta bancaria: saldo en libros, sus estados de cuenta por mes (cargar el PDF → revisar el resumen → conciliar)
 * y los movimientos propios del banco (comisiones, intereses, traspasos), que se pueden anular mientras su mes no
 * esté cerrado.
 */
export function AccountView({ account: a, accounts, statements, movements, ledger, canManage }: {
  account: BankOverview;
  accounts: BankOverview[];
  statements: StatementSummary[];
  movements: MovementRow[];
  ledger: LedgerOption[];
  canManage: boolean;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<{ name: string; p: ParsedStatement } | null>(null);
  const [movement, setMovement] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [voiding, setVoiding] = useState<MovementRow | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();

  const reconcilable = a.kind === "banco" && !!a.statement_format;
  const name = `${a.bank_name} ${a.currency_code}${a.last4 ? ` ···${a.last4}` : ""}`;

  const onFile = async (f: File | undefined) => {
    if (!f || !a.statement_format) return;
    if (f.size > 15 * 1024 * 1024) return void toast.error(tr("El PDF pesa más de 15 MB."));
    setReading(true);
    const text = await pdfLines(new Uint8Array(await f.arrayBuffer()));
    setReading(false);
    if (file.current) file.current.value = "";
    if (!text.trim()) return void toast.error(tr("No se pudo leer el PDF. Usa el estado de cuenta original que descargas del banco (no escaneado)."));
    setPreview({ name: f.name, p: parseStatement(a.statement_format, text, a.currency_code) });
  };

  const load = () =>
    preview &&
    start(async () => {
      const p = preview.p;
      const r = await importStatement(a.id, {
        file_name: preview.name.slice(0, 200),
        period_start: p.periodStart,
        period_end: p.periodEnd,
        opening: p.opening,
        deposits: p.deposits,
        charges: p.charges,
        closing: p.closing,
        lines: p.lines.map((l) => ({ n: l.n, date: l.date, description: l.description, detail: l.detail || null, direction: l.direction, amount: l.amount, balance: l.balance, reference: l.reference, tracking: l.tracking, counterparty: l.counterparty })),
      });
      if (!r.ok || !r.data) return void toast.error(r.ok ? tr("No se pudo cargar el estado de cuenta.") : r.error);
      toast.ok(tr("Estado de cuenta cargado"));
      setPreview(null);
      router.push(`/erp/accounting/bancos/conciliacion/${r.data.id}`);
    });

  const saveMovement = (v: Record<string, unknown>) =>
    start(async () => {
      const r = await createMovement(v);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Movimiento registrado"));
      setMovement(false);
      router.refresh();
    });
  const saveTransfer = (v: Record<string, unknown>) =>
    start(async () => {
      const r = await createTransfer(v);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Traspaso registrado"));
      setTransfer(false);
      router.refresh();
    });
  const doVoid = () =>
    voiding &&
    start(async () => {
      const r = await voidMovement(voiding.id, reason);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(voiding.kind === "traspaso" ? tr("Traspaso anulado en las dos cuentas") : tr("Movimiento anulado"));
      setVoiding(null);
      setReason("");
      router.refresh();
    });

  const p = preview?.p;
  const wrongCurrency = !!p && p.currency !== a.currency_code;
  const blocked = !!p && (p.problems.length > 0 || wrongCurrency || !p.lines.length);
  const kindLabel = (m: MovementRow) => (m.kind === "traspaso" ? tr("Traspaso") : tl(MOVEMENT_LABEL[m.kind]));

  return (
    <div className="space-y-5">
      <LiveRefresh topics={["erp:banks:all"]} />
      <PageHeader
        back={{ href: "/erp/accounting/bancos", label: tr("Bancos") }}
        title={name}
        lead={[a.ledger_account, a.statement_format ? tr("Estado de cuenta {bank}", { bank: FORMAT_LABEL[a.statement_format] }) : null].filter(Boolean).join(" · ") || undefined}
        actions={
          canManage ? (
            <>
              {reconcilable && (
                <>
                  <input ref={file} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
                  <Button disabled={reading} onClick={() => file.current?.click()}>{reading ? tr("Leyendo el PDF…") : tr("Cargar estado de cuenta")}</Button>
                </>
              )}
              <MoreMenu label={tr("Más acciones de la cuenta")}>
                {(close) => (
                  <>
                    <MenuItem onClick={() => { close(); setMovement(true); }}>{tr("Registrar movimiento del banco")}</MenuItem>
                    {accounts.length > 1 && <MenuItem onClick={() => { close(); setTransfer(true); }}>{tr("Traspaso a otra cuenta")}</MenuItem>}
                  </>
                )}
              </MoreMenu>
            </>
          ) : undefined
        }
      />

      {a.kind === "banco" && !a.statement_format && (
        <Alert tone="warning" title={tr("Falta el formato del estado de cuenta")}>{tr("En Cuentas bancarias elige de qué banco es el PDF de esta cuenta para poder cargarlo.")}</Alert>
      )}
      {a.kind === "inversion" && <Alert tone="info">{tr("Cuenta de inversión: se registra su saldo de cierre; no se concilia renglón por renglón.")}</Alert>}

      <KpiRow>
        <Kpi label={tr("En libros hoy")} value={money(a.book, a.currency_code)} context={a.opening_date ? tr("Desde el {date}", { date: fmtDate(a.opening_date) }) : tr("Sin saldo inicial todavía")} />
        <Kpi label={tr("Conciliada a")} value={a.last_closed ? monthLabel(a.last_closed) : "—"} context={a.last_closed ? tr("Último mes cerrado") : tr("Ningún mes cerrado")} />
        <Kpi
          label={tr("En revisión")}
          value={a.open_statement ? monthLabel(a.open_statement.period_start) : "—"}
          context={a.open_statement ? (a.pending_lines === 1 ? tr("1 movimiento por revisar") : a.pending_lines ? tr("{n} movimientos por revisar", { n: String(a.pending_lines) }) : tr("Listo para cerrar")) : tr("Nada pendiente")}
          attention={!!a.open_statement && a.pending_lines > 0}
          href={a.open_statement ? `/erp/accounting/bancos/conciliacion/${a.open_statement.id}` : undefined}
        />
        <Kpi label={tr("Movimientos del banco")} value={movements.filter((m) => m.status === "registrado").length || "—"} context={tr("Comisiones, intereses y traspasos")} />
      </KpiRow>

      <div className="grid gap-5 lg:grid-cols-2">
        <SectionCard title={tr("Conciliaciones")} sub={tr("Un estado de cuenta por mes. Se cierra cuando todo empata y la diferencia es cero.")}>
          {!statements.length ? (
            <EmptyLine>{reconcilable ? tr("Carga el PDF del primer mes para empezar.") : tr("Sin estados de cuenta.")}</EmptyLine>
          ) : (
            <ul className="divide-y divide-(--border-card)">
              {statements.map((s) => (
                <li key={s.id}>
                  <Link href={`/erp/accounting/bancos/conciliacion/${s.id}`} className="-mx-2 flex items-center gap-3 rounded-[12px] px-2 py-2.5 transition-colors hover:bg-(--surface-canvas)">
                    <span className="min-w-0 flex-1">
                      <span className="block text-table font-medium text-(--ink)">{monthLabel(s.period_start)}</span>
                      <span className="block truncate text-xs text-(--ink-muted)">{s.lines === 1 ? tr("1 movimiento · saldo final {amount}", { amount: money(s.closing, a.currency_code) }) : tr("{n} movimientos · saldo final {amount}", { n: String(s.lines), amount: money(s.closing, a.currency_code) })}</span>
                    </span>
                    {s.status === "cerrado" ? <Badge tone="ok">{tr("Cerrado")}</Badge> : s.unmatched ? <Badge tone="warning">{tr("{n} por revisar", { n: String(s.unmatched) })}</Badge> : <Badge tone="info">{tr("Listo para cerrar")}</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title={tr("Movimientos del banco")} sub={tr("Lo que hace el banco y no es cobro ni pago: comisiones, IVA, intereses y traspasos.")}>
          {!movements.length ? (
            <EmptyLine>{tr("Se registran desde la conciliación o con «Registrar movimiento del banco».")}</EmptyLine>
          ) : (
            <ul className="divide-y divide-(--border-card)">
              {movements.slice(0, 50).map((m) => (
                <li key={m.id} className={cn("flex items-center gap-3 py-2.5", m.status === "anulado" && "opacity-60")}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-table font-medium text-(--ink)">{m.description}</span>
                    <span className="block truncate text-xs text-(--ink-muted)">{[m.folio, fmtDate(m.moved_on), kindLabel(m), m.status === "anulado" ? tr("Anulado") : null].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className={cn("shrink-0 text-table font-medium tabular-nums", m.status === "anulado" ? "line-through" : m.direction === "abono" ? "text-ok" : "text-(--ink)")}>
                    {m.direction === "cargo" ? "−" : "+"}{money(m.amount, a.currency_code)}
                  </span>
                  {canManage && m.status === "registrado" && (
                    <MoreMenu label={tr("Acciones del movimiento")} quiet>
                      {(close) => <MenuItem tone="danger" onClick={() => { close(); setVoiding(m); }}>{m.kind === "traspaso" ? tr("Anular traspaso") : tr("Anular movimiento")}</MenuItem>}
                    </MoreMenu>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {preview && p && (
        <Dialog
          open
          onClose={() => setPreview(null)}
          title={tr("Revisa el estado de cuenta")}
          description={tr("{file} · {month}", { file: preview.name, month: monthLabel(p.periodStart) })}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPreview(null)}>{tr("Regresar")}</Button>
              <Button disabled={pending || blocked} onClick={load}>{tr("Cargar y empatar")}</Button>
            </div>
          }
        >
          <div className="space-y-4">
            {wrongCurrency && <Alert tone="danger">{tr("El estado de cuenta es en {cur} y la cuenta es en {acc}. Revisa que sea el PDF de esta cuenta.", { cur: p.currency, acc: a.currency_code })}</Alert>}
            {p.problems.length > 0 && (
              <Alert tone="danger" title={tr("No cuadra con el resumen del banco")}>
                <ul className="list-disc pl-4">{p.problems.map((x) => <li key={x}>{x}</li>)}</ul>
              </Alert>
            )}
            {!blocked && <Alert tone="ok">{tr("Los movimientos cuadran con el resumen del banco.")}</Alert>}
            <Totals
              rows={[
                { key: "per", label: tr("Periodo"), value: `${fmtDate(p.periodStart)} – ${fmtDate(p.periodEnd)}` },
                { key: "op", label: tr("Saldo inicial"), value: money(p.opening, p.currency) },
                { key: "dep", label: tr("Depósitos ({n})", { n: String(p.lines.filter((l) => l.direction === "abono").length) }), value: money(p.deposits, p.currency) },
                { key: "chg", label: tr("Cargos ({n})", { n: String(p.lines.filter((l) => l.direction === "cargo").length) }), value: `−${money(p.charges, p.currency)}` },
                { key: "cl", label: tr("Saldo final"), value: money(p.closing, p.currency), kind: "total" },
              ]}
            />
            {!a.opening_date && !blocked && <p className="text-xs text-(--ink-muted)">{tr("Es la primera conciliación de la cuenta: su saldo inicial en libros será el saldo inicial de este estado de cuenta.")}</p>}
          </div>
        </Dialog>
      )}

      {movement && <MovementDialog account={{ id: a.id, currency_code: a.currency_code }} ledger={ledger} pending={pending} onClose={() => setMovement(false)} onSave={saveMovement} />}
      {transfer && <TransferDialog accounts={accounts} from={a.id} pending={pending} onClose={() => setTransfer(false)} onSave={saveTransfer} />}
      {voiding && (
        <Dialog
          open
          onClose={() => setVoiding(null)}
          title={voiding.kind === "traspaso" ? tr("¿Anular el traspaso {f}?", { f: voiding.folio }) : tr("¿Anular el movimiento {f}?", { f: voiding.folio })}
          description={voiding.kind === "traspaso" ? tr("Se anula en las dos cuentas y se reversa su póliza. Si estaba empatado en una conciliación abierta, ese renglón vuelve a quedar por revisar.") : tr("Se reversa su póliza. Si estaba empatado en una conciliación abierta, ese renglón vuelve a quedar por revisar.")}
          footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setVoiding(null)}>{tr("Regresar")}</Button><Button variant="danger" disabled={pending || !reason.trim()} onClick={doVoid}>{tr("Anular")}</Button></div>}
        >
          <Field label={tr("Motivo")} htmlFor="mv-void"><Textarea id="mv-void" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Dialog>
      )}
    </div>
  );
}
