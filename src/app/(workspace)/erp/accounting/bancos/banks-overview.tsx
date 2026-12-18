"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Alert, Badge, Button, ButtonLink, EmptyState, Kpi, KpiRow, PageHeader, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { money } from "../../sales/shared";
import { createTransfer, loadOverview } from "./actions";
import { TransferDialog } from "./bank-dialogs";
import { monthLabel, type BankOverview } from "./shared";

/**
 * Bancos: una tarjeta por cuenta con su saldo en libros y cómo va su conciliación; arriba, el total por moneda y lo
 * que falta revisar. Tiempo real con «erp:banks:all» (cobros, pagos, movimientos y conciliaciones).
 */
export function BanksOverview({ initial, canManage, canConfigure, loadError }: { initial: BankOverview[]; canManage: boolean; canConfigure: boolean; loadError?: boolean }) {
  const tr = useTr(ERP_ACCOUNTING);
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [transfer, setTransfer] = useState(false);
  const [pending, start] = useTransition();
  const refresh = async () => {
    const r = await loadOverview();
    if (r.ok && r.data) setRows(r.data);
  };
  useRealtime(["erp:banks:all"], refresh, { onResync: refresh });

  const banks = rows.filter((a) => a.kind === "banco");
  // Pesos y dólares siempre a la vista (la fila de indicadores queda completa); otra moneda solo si hay cuentas.
  const byCur = useMemo(() => {
    const m = new Map<string, number>([["MXN", 0], ["USD", 0]]);
    for (const a of rows) m.set(a.currency_code, (m.get(a.currency_code) ?? 0) + a.book);
    return [...m.entries()].sort((a, b) => (a[0] === "MXN" ? -1 : b[0] === "MXN" ? 1 : a[0].localeCompare(b[0])));
  }, [rows]);
  const inReview = banks.filter((a) => a.open_statement).length;
  const pendingLines = banks.reduce((s, a) => s + a.pending_lines, 0);
  const noFormat = banks.filter((a) => !a.statement_format).length;

  const save = (v: Record<string, unknown>) =>
    start(async () => {
      const r = await createTransfer(v);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Traspaso registrado"));
      setTransfer(false);
      await refresh();
    });

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Bancos")}
        count={rows.length || null}
        lead={tr("Saldo en libros de cada cuenta y la conciliación del mes contra el estado de cuenta del banco.")}
        description={tr("Libros = saldo inicial + cobros + pagos a proveedores + movimientos del banco (comisiones, intereses y traspasos). Cada mes se carga el PDF del banco, se empata renglón por renglón y se cierra cuando la diferencia es cero.")}
        actions={
          <>
            {canConfigure && <ButtonLink href="/erp/setup/cuentas-bancarias" variant="ghost">{tr("Cuentas bancarias")}</ButtonLink>}
            {canManage && banks.length > 1 && <Button onClick={() => setTransfer(true)}>{tr("Traspaso entre cuentas")}</Button>}
          </>
        }
      />
      {loadError && <Alert tone="danger">{tr("No se pudieron cargar las cuentas. Vuelve a intentarlo en un momento.")}</Alert>}

      <KpiRow>
        {byCur.slice(0, 2).map(([c, v]) => {
          const n = rows.filter((a) => a.currency_code === c).length;
          return <Kpi key={c} label={tr("En libros · {cur}", { cur: c })} value={n ? money(v, c) : "—"} context={n === 1 ? tr("1 cuenta") : n ? tr("{n} cuentas", { n: String(n) }) : tr("Sin cuentas en esta moneda")} />;
        })}
        <Kpi label={tr("Meses en revisión")} value={inReview || "—"} context={inReview ? tr("Falta cerrarlos") : tr("Nada pendiente")} attention={inReview > 0} />
        <Kpi label={tr("Movimientos por revisar")} value={pendingLines || "—"} context={pendingLines ? tr("Del banco, sin empatar") : tr("Todo empatado")} attention={pendingLines > 0} />
      </KpiRow>

      {noFormat > 0 && canConfigure && (
        <Alert tone="warning" title={noFormat === 1 ? tr("1 cuenta sin formato de estado de cuenta") : tr("{n} cuentas sin formato de estado de cuenta", { n: String(noFormat) })} action={<ButtonLink href="/erp/setup/cuentas-bancarias" size="sm" variant="ghost">{tr("Configurar")}</ButtonLink>}>
          {tr("Elige el banco del estado de cuenta en cada cuenta para poder cargar su PDF.")}
        </Alert>
      )}

      {!rows.length && !loadError ? (
        <EmptyState
          title={tr("Todavía no hay cuentas bancarias")}
          description={tr("Da de alta las cuentas de MAYA con su cuenta contable para ver sus saldos y conciliarlas.")}
          action={canConfigure ? <ButtonLink href="/erp/setup/cuentas-bancarias">{tr("Dar de alta cuentas")}</ButtonLink> : undefined}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((a) => <AccountCard key={a.id} a={a} />)}
        </div>
      )}

      {transfer && <TransferDialog accounts={banks} pending={pending} onClose={() => setTransfer(false)} onSave={save} />}
    </div>
  );
}

function AccountCard({ a }: { a: BankOverview }) {
  const tr = useTr(ERP_ACCOUNTING);
  const status = (() => {
    if (a.kind === "inversion") return <Badge>{tr("Inversión · saldo de cierre")}</Badge>;
    if (a.kind === "caja") return <Badge>{tr("Caja")}</Badge>;
    if (a.open_statement)
      return <Badge tone={a.pending_lines ? "warning" : "info"}>{a.pending_lines ? tr("{mes} · {n} por revisar", { mes: monthLabel(a.open_statement.period_start), n: String(a.pending_lines) }) : tr("{mes} · listo para cerrar", { mes: monthLabel(a.open_statement.period_start) })}</Badge>;
    if (a.last_closed) return <Badge tone="ok">{tr("Conciliada a {mes}", { mes: monthLabel(a.last_closed, true) })}</Badge>;
    if (!a.statement_format) return <Badge tone="warning">{tr("Sin formato de estado de cuenta")}</Badge>;
    return <Badge>{tr("Sin conciliar")}</Badge>;
  })();
  return (
    <Link
      href={`/erp/accounting/bancos/${a.id}`}
      className="block rounded-(--radius-card) border border-(--border-card) bg-white px-5 py-4 shadow-(--shadow-card) transition-shadow hover:shadow-(--shadow-floating)"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium text-(--ink)">{a.bank_name} <span className="text-(--ink-muted)">{a.currency_code}</span></p>
          <p className="text-xs text-(--ink-muted)">{[a.last4 ? `···${a.last4}` : null, a.ledger_account].filter(Boolean).join(" · ") || tr("Sin cuenta contable")}</p>
        </div>
      </div>
      <p className={cn("mt-3 text-2xl font-medium tabular-nums tracking-tight", a.book < 0 ? "text-danger" : "text-(--ink)")}>{money(a.book, a.currency_code)}</p>
      <p className="text-xs text-(--ink-muted)">{a.opening_date ? tr("En libros hoy") : tr("En libros hoy · sin saldo inicial (lo pone la primera conciliación)")}</p>
      <div className="mt-3">{status}</div>
    </Link>
  );
}
