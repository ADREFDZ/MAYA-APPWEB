"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Combobox, Dialog, Field, Input, Select, Textarea } from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { money } from "../../sales/shared";
import { fmtDate, today } from "../../purchases/shared";
import { loadOpenBook } from "./actions";
import { MOVEMENT_KINDS, MOVEMENT_LABEL, guessMovementKind, type BankOverview, type BookEntry, type MovementKind, type StatementLineRow } from "./shared";

export type LedgerOption = { code: string; name: string };

/** Traspaso entre dos cuentas de la misma moneda (sale de una y entra a la otra el mismo día). */
export function TransferDialog({ accounts, from, pending, onClose, onSave }: { accounts: BankOverview[]; from?: string; pending: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const [v, setV] = useState({ from_account: from ?? accounts[0]?.id ?? "", to_account: "", amount: "", moved_on: today(), reference: "" });
  const src = accounts.find((a) => a.id === v.from_account);
  const targets = accounts.filter((a) => a.id !== v.from_account && a.currency_code === src?.currency_code);
  const label = (a: BankOverview) => `${a.bank_name} · ${a.currency_code}${a.last4 ? ` ···${a.last4}` : ""}`;
  const ok = !!src && !!v.to_account && Number(v.amount) > 0 && !!v.moved_on;
  return (
    <Dialog open onClose={onClose} title={tr("Traspaso entre cuentas")} description={tr("Sale de una cuenta y entra a otra de la misma moneda. Queda en los libros de las dos y genera su póliza.")}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button><Button disabled={pending || !ok} onClick={() => onSave(v)}>{tr("Registrar traspaso")}</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Sale de")} htmlFor="tf-from">
          <Select id="tf-from" value={v.from_account} onChange={(e) => setV((x) => ({ ...x, from_account: e.target.value, to_account: "" }))}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
          </Select>
        </Field>
        <Field label={tr("Entra a")} htmlFor="tf-to">
          <Select id="tf-to" value={v.to_account} onChange={(e) => setV((x) => ({ ...x, to_account: e.target.value }))}>
            <option value="">{targets.length ? tr("Elige la cuenta…") : tr("No hay otra cuenta en esa moneda")}</option>
            {targets.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
          </Select>
        </Field>
        <Field label={src ? tr("Importe ({cur})", { cur: src.currency_code }) : tr("Importe")} htmlFor="tf-amt"><Input id="tf-amt" inputMode="decimal" className="text-right" value={v.amount} onChange={(e) => setV((x) => ({ ...x, amount: e.target.value }))} /></Field>
        <Field label={tr("Fecha")} htmlFor="tf-date"><Input id="tf-date" type="date" max={today()} value={v.moved_on} onChange={(e) => setV((x) => ({ ...x, moved_on: e.target.value }))} /></Field>
        <Field label={tr("Referencia del banco")} htmlFor="tf-ref" className="sm:col-span-2"><Input id="tf-ref" maxLength={120} value={v.reference} onChange={(e) => setV((x) => ({ ...x, reference: e.target.value }))} /></Field>
      </div>
    </Dialog>
  );
}

/**
 * Registrar un movimiento propio del banco. Desde un renglón del estado de cuenta toma su fecha, lado e importe y
 * queda empatado; suelto se capturan.
 */
export function MovementDialog({ line, account, ledger, pending, onClose, onSave }: {
  line?: StatementLineRow | null; account: { id: string; currency_code: string }; ledger: LedgerOption[]; pending: boolean; onClose: () => void; onSave: (v: Record<string, unknown>) => void;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const [v, setV] = useState({
    kind: (line ? guessMovementKind(line.description, line.direction) : "comision") as MovementKind,
    direction: (line?.direction ?? "cargo") as "abono" | "cargo",
    amount: line ? String(line.amount) : "",
    moved_on: line?.date ?? today(),
    description: line?.description ?? "",
    ledger_account: "",
  });
  const kinds = MOVEMENT_KINDS.filter((k) => (v.direction === "abono" ? k === "interes" || k === "otro" : k !== "interes"));
  useEffect(() => { if (!kinds.includes(v.kind)) setV((x) => ({ ...x, kind: kinds[0] })); }, [kinds, v.kind]);
  const ok = (line || Number(v.amount) > 0) && (v.kind !== "otro" || !!v.ledger_account);
  return (
    <Dialog open onClose={onClose} title={line ? tr("Registrar movimiento del banco") : tr("Nuevo movimiento del banco")}
      description={line ? tr("{date} · {amount}. Queda en libros con su póliza y empatado con este renglón.", { date: fmtDate(line.date), amount: money(line.amount, account.currency_code) }) : tr("Comisiones, intereses u otros cargos y abonos que hace el banco.")}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button><Button disabled={pending || !ok} onClick={() => onSave({ ...v, line_id: line?.id ?? null, bank_account_id: line ? null : account.id, direction: line ? null : v.direction, amount: line ? null : v.amount, moved_on: line ? null : v.moved_on })}>{tr("Registrar")}</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {!line && (
          <>
            <Field label={tr("Lado")} htmlFor="mv-dir">
              <Select id="mv-dir" value={v.direction} onChange={(e) => setV((x) => ({ ...x, direction: e.target.value as "abono" | "cargo" }))}>
                <option value="cargo">{tr("Cargo (sale dinero)")}</option>
                <option value="abono">{tr("Abono (entra dinero)")}</option>
              </Select>
            </Field>
            <Field label={tr("Importe ({cur})", { cur: account.currency_code })} htmlFor="mv-amt"><Input id="mv-amt" inputMode="decimal" className="text-right" value={v.amount} onChange={(e) => setV((x) => ({ ...x, amount: e.target.value }))} /></Field>
            <Field label={tr("Fecha")} htmlFor="mv-date"><Input id="mv-date" type="date" max={today()} value={v.moved_on} onChange={(e) => setV((x) => ({ ...x, moved_on: e.target.value }))} /></Field>
          </>
        )}
        <Field label={tr("Qué es")} htmlFor="mv-kind" className={line ? "sm:col-span-2" : undefined}>
          <Select id="mv-kind" value={v.kind} onChange={(e) => setV((x) => ({ ...x, kind: e.target.value as MovementKind }))}>
            {kinds.map((k) => <option key={k} value={k}>{tl(MOVEMENT_LABEL[k])}</option>)}
          </Select>
        </Field>
        {v.kind === "otro" && (
          <Field label={tr("Cuenta contable de la contrapartida")} htmlFor="mv-gl" className="sm:col-span-2">
            <Combobox
              label={tr("Cuenta contable de la contrapartida")}
              searchable
              className="w-full"
              placeholder={tr("Busca por número o nombre…")}
              emptyText={tr("Ninguna cuenta coincide")}
              value={v.ledger_account || null}
              onChange={(code) => setV((x) => ({ ...x, ledger_account: code ?? "" }))}
              options={ledger.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}`, keywords: a.name }))}
            />
          </Field>
        )}
        <Field label={tr("Descripción")} htmlFor="mv-desc" className="sm:col-span-2"><Textarea id="mv-desc" rows={2} maxLength={300} value={v.description} onChange={(e) => setV((x) => ({ ...x, description: e.target.value }))} /></Field>
        {v.kind === "comision" && <p className="text-xs text-(--ink-muted) sm:col-span-2">{tr("Va a Comisiones bancarias (5003-012). Su IVA se registra aparte, con el renglón del IVA.")}</p>}
        {v.kind === "iva_comision" && <p className="text-xs text-(--ink-muted) sm:col-span-2">{tr("Va a IVA acreditable (1104-001).")}</p>}
        {v.kind === "interes" && <p className="text-xs text-(--ink-muted) sm:col-span-2">{tr("Va a Intereses ganados (4003).")}</p>}
      </div>
    </Dialog>
  );
}

/** Empatar a mano: documentos de libros sin empatar del mismo lado e importe. */
export function MatchDialog({ line, accountId, currency, pending, onClose, onSave }: { line: StatementLineRow; accountId: string; currency: string; pending: boolean; onClose: () => void; onSave: (b: BookEntry) => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const [docs, setDocs] = useState<BookEntry[] | null>(null);
  const [sel, setSel] = useState<string>("");
  useEffect(() => {
    loadOpenBook(accountId, line.direction, line.amount).then((r) => setDocs(r.ok ? r.data ?? [] : []));
  }, [accountId, line.direction, line.amount]);
  const pick = docs?.find((d) => `${d.kind}:${d.id}` === sel) ?? null;
  const kindLabel = (k: BookEntry["kind"]) => (k === "cobro" ? tr("Cobro") : k === "pago" ? tr("Pago a proveedor") : tr("Movimiento del banco"));
  return (
    <Dialog open onClose={onClose} title={tr("Empatar con un documento")} description={tr("{date} · {amount} · {desc}", { date: fmtDate(line.date), amount: money(line.amount, currency), desc: line.description })}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button><Button disabled={pending || !pick} onClick={() => pick && onSave(pick)}>{tr("Empatar")}</Button></div>}>
      {docs === null ? (
        <p className="text-sm text-(--ink-muted)">{tr("Cargando documentos…")}</p>
      ) : !docs.length ? (
        <Alert tone="info">{line.direction === "abono" ? tr("No hay cobros sin empatar por ese importe en esta cuenta. Si el dinero es de un cliente, registra el cobro en Finanzas → Cobros; si es del banco, regístralo como movimiento del banco.") : tr("No hay pagos sin empatar por ese importe en esta cuenta. Si es un pago a proveedor, regístralo en Pagos a proveedores; si es del banco, regístralo como movimiento del banco.")}</Alert>
      ) : (
        <div className="max-h-80 space-y-1.5 overflow-y-auto">
          {docs.map((d) => {
            const k = `${d.kind}:${d.id}`;
            return (
              <label key={k} className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm ${sel === k ? "border-(--maya-neutral-black)" : "border-(--border-card)"}`}>
                <span className="flex items-center gap-2">
                  <input type="radio" name="doc" className="accent-(--maya-neutral-black)" checked={sel === k} onChange={() => setSel(k)} />
                  <span><span className="font-medium">{d.folio}</span> <span className="text-(--ink-muted)">· {kindLabel(d.kind)}</span><span className="block text-xs text-(--ink-muted)">{[d.label, fmtDate(d.date), d.reference].filter(Boolean).join(" · ")}</span></span>
                </span>
                <span className="text-sm font-medium tabular-nums">{money(d.amount, currency)}</span>
              </label>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}
