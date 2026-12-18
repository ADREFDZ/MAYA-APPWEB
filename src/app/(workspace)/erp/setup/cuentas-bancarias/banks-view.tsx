"use client";

import { useState, useTransition } from "react";
import { Badge, Button, Checkbox, Dialog, EmptyState, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { saveBankAccount } from "../actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { FORMAT_LABEL, STATEMENT_FORMATS, type StatementFormat } from "@/lib/erp/bank-statements";

export type BankRow = { id: string; bank_name: string; currency_code: string; account_number: string | null; clabe: string | null; ledger_account: string | null; show_on_documents: boolean; position: number; notes: string | null; is_active: boolean; kind: "banco" | "inversion" | "caja"; statement_format: StatementFormat | null };
const SELECT = "id, bank_name, currency_code, account_number, clabe, ledger_account, show_on_documents, position, notes, is_active, kind, statement_format";
const sort = (l: BankRow[]) => [...l].sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.position - b.position || a.bank_name.localeCompare(b.bank_name, "es"));

export type LedgerOption = { code: string; name: string };

export function BanksView({ initial, canEdit, ledger = [] }: { initial: BankRow[]; canEdit: boolean; ledger?: LedgerOption[] }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [editing, setEditing] = useState<BankRow | "new" | null>(null);
  const upsert = (r: BankRow) => setRows((l) => sort(l.some((x) => x.id === r.id) ? l.map((x) => (x.id === r.id ? r : x)) : [...l, r]));
  const refetch = async (id: string) => {
    const { data } = await realtimeClient().from("bank_accounts").select(SELECT).eq("id", id).maybeSingle();
    if (data) upsert(data as BankRow);
    else setRows((l) => l.filter((x) => x.id !== id));
  };
  useRealtime<{ id?: string }>(["erp:config"], ({ table, record, old }) => {
    if (table !== "bank_accounts") return;
    const id = record?.id ?? old?.id;
    if (id) void refetch(id);
  }, {
    onResync: async () => {
      const { data } = await realtimeClient().from("bank_accounts").select(SELECT);
      if (data) setRows(sort(data as BankRow[]));
    },
  });

  return (
    <div className="max-w-4xl space-y-3">
      {canEdit && <div className="flex justify-end"><Button size="sm" onClick={() => setEditing("new")}>{tr("+ Nueva cuenta")}</Button></div>}
      {rows.length ? (
        <ul className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
          {rows.map((b) => (
            <li key={b.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 text-sm ${b.is_active ? "" : "opacity-60"}`}>
              <div className="min-w-[200px] flex-1">
                <p className="font-semibold text-(--ink)">{b.bank_name} · {b.currency_code}</p>
                <p className="text-xs text-(--ink-muted)">{[b.account_number && tr("Cuenta {n}", { n: b.account_number }), b.clabe && tr("CLABE {n}", { n: b.clabe })].filter(Boolean).join(" · ") || tr("Sin número")}</p>
              </div>
              <span className="text-xs text-(--ink-muted)">{[b.ledger_account ? tr("Cuenta contable {n}", { n: b.ledger_account }) : tr("Sin cuenta contable"), b.kind === "inversion" ? tr("Inversión") : b.kind === "caja" ? tr("Caja") : b.statement_format ? tr("Estado de cuenta {bank}", { bank: FORMAT_LABEL[b.statement_format] }) : null].filter(Boolean).join(" · ")}</span>
              {b.show_on_documents && b.is_active && <Badge tone="info">{tr("Sale en documentos")}</Badge>}
              {!b.is_active && <Badge>{tr("Inactiva")}</Badge>}
              {canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing(b)}>{tr("Editar")}</Button>}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={tr("Sin cuentas bancarias")} description={tr("Da de alta las cuentas donde los clientes pagan para que salgan en la cotización y el pedido.")} />
      )}
      {editing && (
        <BankDialog
          ledger={ledger}
          row={editing === "new" ? null : editing}
          nextPosition={rows.length ? Math.max(...rows.map((r) => r.position)) + 1 : 0}
          onClose={() => setEditing(null)}
          onSaved={async (id, isNew) => {
            toast.ok(isNew ? tr("Cuenta dada de alta") : tr("Cuenta guardada"));
            setEditing(null);
            await refetch(id);
          }}
        />
      )}
    </div>
  );
}

function BankDialog({ row, ledger, nextPosition, onClose, onSaved }: { row: BankRow | null; ledger: LedgerOption[]; nextPosition: number; onClose: () => void; onSaved: (id: string, isNew: boolean) => void }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [v, setV] = useState({
    bank_name: row?.bank_name ?? "", currency_code: row?.currency_code ?? "MXN", account_number: row?.account_number ?? "", clabe: row?.clabe ?? "",
    ledger_account: row?.ledger_account ?? "", show_on_documents: row?.show_on_documents ?? true, is_active: row?.is_active ?? true,
    position: String(row?.position ?? nextPosition), notes: row?.notes ?? "",
    kind: row?.kind ?? "banco", statement_format: row?.statement_format ?? "",
  });
  const f = (k: "bank_name" | "account_number" | "clabe" | "ledger_account" | "position" | "notes") => ({ value: v[k], onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  const save = () =>
    start(async () => {
      const r = await saveBankAccount(row?.id ?? null, v);
      if (!r.ok) return void toast.error(r.error);
      onSaved(r.data!.id, !row);
    });
  return (
    <Dialog open onClose={onClose} title={row ? `${row.bank_name} · ${row.currency_code}` : tr("Nueva cuenta bancaria")}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button><Button disabled={pending || v.bank_name.trim().length < 2} onClick={save}>{tr("Guardar")}</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Banco *")} htmlFor="ba-bank"><Input id="ba-bank" maxLength={80} {...f("bank_name")} /></Field>
        <Field label={tr("Moneda")} htmlFor="ba-cur"><Select id="ba-cur" value={v.currency_code} onChange={(e) => setV((x) => ({ ...x, currency_code: e.target.value }))}><option>{tr("MXN")}</option><option>{tr("USD")}</option><option>{tr("EUR")}</option></Select></Field>
        <Field label={tr("Número de cuenta")} htmlFor="ba-acc"><Input id="ba-acc" inputMode="numeric" maxLength={30} {...f("account_number")} /></Field>
        <Field label={tr("CLABE (18 dígitos)")} htmlFor="ba-clabe"><Input id="ba-clabe" inputMode="numeric" maxLength={22} {...f("clabe")} /></Field>
        <Field label={tr("Cuenta contable")} htmlFor="ba-gl" hint={tr("La del catálogo de CONTPAQi, p. ej. 1102-001-000. De aquí sale la póliza de cada cobro y pago.")}>
          {ledger.length ? (
            <Select id="ba-gl" value={v.ledger_account} onChange={(e) => setV((x) => ({ ...x, ledger_account: e.target.value }))}>
              <option value="">{tr("Sin cuenta contable")}</option>
              {ledger.map((a) => <option key={a.code} value={a.code}>{`${a.code} · ${a.name}`}</option>)}
            </Select>
          ) : <Input id="ba-gl" maxLength={30} {...f("ledger_account")} />}
        </Field>
        <Field label={tr("Tipo")} htmlFor="ba-kind">
          <Select id="ba-kind" value={v.kind} onChange={(e) => setV((x) => ({ ...x, kind: e.target.value as BankRow["kind"], statement_format: e.target.value === "banco" ? x.statement_format : "" }))}>
            <option value="banco">{tr("Cuenta de cheques (se concilia)")}</option>
            <option value="inversion">{tr("Inversión (solo saldo de cierre)")}</option>
            <option value="caja">{tr("Caja")}</option>
          </Select>
        </Field>
        <Field label={tr("Estado de cuenta en PDF")} htmlFor="ba-fmt" hint={tr("De qué banco es el PDF que se carga en la conciliación.")}>
          <Select id="ba-fmt" value={v.statement_format} disabled={v.kind !== "banco"} onChange={(e) => setV((x) => ({ ...x, statement_format: e.target.value }))}>
            <option value="">{tr("Sin estado de cuenta")}</option>
            {STATEMENT_FORMATS.map((k) => <option key={k} value={k}>{FORMAT_LABEL[k]}</option>)}
          </Select>
        </Field>
        <Field label={tr("Orden en documentos")} htmlFor="ba-pos"><Input id="ba-pos" type="number" min={0} max={999} {...f("position")} /></Field>
        <Field label={tr("Notas")} htmlFor="ba-notes" className="sm:col-span-2"><Textarea id="ba-notes" rows={2} maxLength={500} {...f("notes")} /></Field>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Checkbox label={tr("Sale en cotizaciones y pedidos impresos")} checked={v.show_on_documents} onChange={(e) => setV((x) => ({ ...x, show_on_documents: e.target.checked }))} />
          <Checkbox label={tr("Activa")} checked={v.is_active} onChange={(e) => setV((x) => ({ ...x, is_active: e.target.checked }))} />
        </div>
      </div>
    </Dialog>
  );
}
