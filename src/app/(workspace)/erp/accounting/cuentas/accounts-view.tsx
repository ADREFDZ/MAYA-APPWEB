"use client";

import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Checkbox, Dialog, EmptyState, Field, Input, SearchField, SegmentedControl, Select, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { AUX_KINDS, AUX_LABEL, CLASSES, CLASS_LABEL, normText, treeOrder, type AccountClass, type AuxKind } from "@/lib/erp/accounting";
import { saveAccount } from "../actions";
import { ACCOUNT_FIELDS, type AccountRow } from "../shared";

type Filter = "todas" | AccountClass;

export function AccountsView({ initial, canEdit }: { initial: AccountRow[]; canEdit: boolean }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const [rows, setRows] = useState(initial);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("todas");
  const [editing, setEditing] = useState<AccountRow | "new" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const refetch = async (code: string) => {
    const { data } = await realtimeClient().from("acc_accounts").select(ACCOUNT_FIELDS).eq("code", code).maybeSingle();
    setRows((l) => (data ? (l.some((x) => x.code === code) ? l.map((x) => (x.code === code ? (data as AccountRow) : x)) : [...l, data as AccountRow]) : l.filter((x) => x.code !== code)));
    setFlash(code);
    setTimeout(() => setFlash((f) => (f === code ? null : f)), 1400);
  };
  useRealtime<{ code?: string }>(["erp:accounting:all"], ({ table, record, old }) => {
    if (table !== "acc_accounts") return;
    const c = record?.code ?? old?.code;
    if (c) void refetch(c);
  }, {
    onResync: async () => {
      const { data } = await realtimeClient().from("acc_accounts").select(ACCOUNT_FIELDS).order("code").limit(2000);
      if (data) setRows(data as AccountRow[]);
    },
  });

  const tree = useMemo(() => treeOrder(rows), [rows]);
  const shown = useMemo(() => {
    const n = normText(q);
    return tree.filter((a) => (filter === "todas" || a.class === filter) && (!n || normText(`${a.code} ${a.name}`).includes(n)));
  }, [tree, q, filter]);
  const hasKids = useMemo(() => new Set(rows.map((r) => r.parent_code).filter(Boolean)), [rows]);

  if (!rows.length) {
    return <EmptyState title={tr("Todavía no hay cuentas")} description={tr("Corre en Supabase el SQL del catálogo de SPS que te pasó Claude; trae las cuentas y el borrador de reglas.")} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={q} onChange={setQ} label={tr("Buscar cuenta")} placeholder={tr("Buscar por número o nombre")} className="w-full max-w-sm" />
        <SegmentedControl<Filter> size="sm" label={tr("Tipo de cuenta")} value={filter} onChange={setFilter}
          options={[{ value: "todas", label: tr("Todas") }, ...CLASSES.map((c) => ({ value: c, label: tl(CLASS_LABEL[c]) }))]} />
        <span className="text-xs text-ink-muted">{shown.length} {tr("cuentas")}</span>
        {canEdit && <Button size="sm" className="ml-auto" onClick={() => setEditing("new")}>{tr("+ Nueva cuenta")}</Button>}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-card-border bg-white">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-card-border text-left text-xs text-ink-muted">
              <th className="px-5 py-3 font-medium">{tr("Cuenta")}</th>
              <th className="px-4 py-3 font-medium">{tr("Nombre")}</th>
              <th className="px-4 py-3 font-medium">{tr("Tipo")}</th>
              <th className="px-4 py-3 font-medium">{tr("Agrupador SAT")}</th>
              <th className="px-4 py-3 font-medium">{tr("Se liga a")}</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.code} className={`border-b border-card-border last:border-0 ${a.is_active ? "" : "opacity-50"} ${flash === a.code ? "maya-row-flash" : ""}`}>
                <td className="whitespace-nowrap px-5 py-2.5 tabular-nums" style={{ paddingLeft: 20 + a.depth * 18 }}>
                  <span className={hasKids.has(a.code) ? "font-semibold text-ink" : "text-ink"}>{a.code}</span>
                </td>
                <td className="px-4 py-2.5">
                  <span className={hasKids.has(a.code) ? "font-semibold text-ink" : "text-ink"}>{a.name}</span>
                  {a.currency_code !== "MXN" && <span className="ml-2 text-xs text-ink-muted">{a.currency_code}</span>}
                  {!a.accepts_entries && <span className="ml-2 text-xs text-ink-muted">· {tr("agrupa")}</span>}
                </td>
                <td className="px-4 py-2.5 text-xs text-ink-muted">{tl(CLASS_LABEL[a.class])} · {a.nature === "deudora" ? tr("deudora") : tr("acreedora")}</td>
                <td className="px-4 py-2.5 tabular-nums text-ink-muted">{a.sat_code ?? "—"}</td>
                <td className="px-4 py-2.5">{a.link_kind !== "ninguno" ? <Badge>{tl(AUX_LABEL[a.link_kind])}</Badge> : <span className="text-ink-muted">—</span>}</td>
                <td className="px-4 py-2.5 text-right">{canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing(a)}>{tr("Editar")}</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <AccountDialog row={editing === "new" ? null : editing} accounts={rows} onClose={() => setEditing(null)} onSaved={(c) => { setEditing(null); void refetch(c); }} />}
    </div>
  );
}

function AccountDialog({ row, accounts, onClose, onSaved }: { row: AccountRow | null; accounts: AccountRow[]; onClose: () => void; onSaved: (code: string) => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [v, setV] = useState({
    code: row?.code ?? "", name: row?.name ?? "", parent_code: row?.parent_code ?? "", class: row?.class ?? ("gasto" as AccountClass),
    nature: row?.nature ?? ("deudora" as "deudora" | "acreedora"), currency_code: row?.currency_code ?? ("MXN" as "MXN" | "USD" | "EUR"),
    sat_code: row?.sat_code ?? "", link_kind: row?.link_kind ?? ("ninguno" as AuxKind), accepts_entries: row?.accepts_entries ?? true, is_active: row?.is_active ?? true,
  });
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));
  const parents = accounts.filter((a) => a.code !== v.code).sort((a, b) => a.code.localeCompare(b.code, "es", { numeric: true }));
  const save = () =>
    start(async () => {
      const r = await saveAccount({ ...v, parent_code: v.parent_code || null }, !row);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(row ? tr("Cuenta guardada") : tr("Cuenta dada de alta"));
      onSaved(v.code.trim());
    });
  return (
    <Dialog open onClose={onClose} title={row ? `${row.code} · ${row.name}` : tr("Nueva cuenta")}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button><Button disabled={pending || v.code.trim().length < 3 || v.name.trim().length < 2} onClick={save}>{pending ? tr("Guardando…") : tr("Guardar")}</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Número de cuenta *")} htmlFor="ac-code" hint={row ? tr("El número no se cambia.") : tr("Como en el catálogo, p. ej. 603.014")}>
          <Input id="ac-code" value={v.code} disabled={!!row} maxLength={25} onChange={(e) => set("code", e.target.value)} />
        </Field>
        <Field label={tr("Nombre *")} htmlFor="ac-name"><Input id="ac-name" value={v.name} maxLength={160} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label={tr("Cuenta padre")} htmlFor="ac-parent">
          <Select id="ac-parent" value={v.parent_code} onChange={(e) => set("parent_code", e.target.value)}>
            <option value="">{tr("Ninguna (cuenta de mayor)")}</option>
            {parents.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Tipo")} htmlFor="ac-class">
          <Select id="ac-class" value={v.class} onChange={(e) => set("class", e.target.value as AccountClass)}>
            {CLASSES.map((c) => <option key={c} value={c}>{tl(CLASS_LABEL[c])}</option>)}
          </Select>
        </Field>
        <Field label={tr("Naturaleza")} htmlFor="ac-nature">
          <Select id="ac-nature" value={v.nature} onChange={(e) => set("nature", e.target.value as "deudora" | "acreedora")}>
            <option value="deudora">{tr("Deudora")}</option><option value="acreedora">{tr("Acreedora")}</option>
          </Select>
        </Field>
        <Field label={tr("Moneda")} htmlFor="ac-cur">
          <Select id="ac-cur" value={v.currency_code} onChange={(e) => set("currency_code", e.target.value as "MXN" | "USD" | "EUR")}><option>MXN</option><option>USD</option><option>EUR</option></Select>
        </Field>
        <Field label={tr("Código agrupador del SAT")} htmlFor="ac-sat" hint={tr("Lo define el contador, p. ej. 102.01")}><Input id="ac-sat" value={v.sat_code} maxLength={6} onChange={(e) => set("sat_code", e.target.value)} /></Field>
        <Field label={tr("Se liga a")} htmlFor="ac-link" hint={tr("Qué lleva cada renglón como auxiliar.")}>
          <Select id="ac-link" value={v.link_kind} onChange={(e) => set("link_kind", e.target.value as AuxKind)}>
            {AUX_KINDS.map((k) => <option key={k} value={k}>{k === "ninguno" ? tr("Nada") : tl(AUX_LABEL[k])}</option>)}
          </Select>
        </Field>
        <Checkbox label={tr("Acepta movimientos (no es solo de agrupación)")} checked={v.accepts_entries} onChange={(e) => set("accepts_entries", e.target.checked)} />
        <Checkbox label={tr("Activa")} checked={v.is_active} onChange={(e) => set("is_active", e.target.checked)} />
      </div>
    </Dialog>
  );
}
