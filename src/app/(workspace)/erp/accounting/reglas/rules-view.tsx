"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Combobox, Field, FieldError, Select, Switch, Textarea, useConfirm, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import {
  AMOUNT_KEYS, AMOUNT_LABEL, AUTO_KEYS, AUX_KINDS, AUX_LABEL, DATE_BASIS_LABEL, FX_BASES, FX_BASIS_LABEL, GROUP_LABEL, RULE_GROUPS, STATUS_LABEL,
  previewRule, ruleProblems, sampleFor, type AmountKey, type AuxKind, type FxBasis, type RuleLine, type RuleStatus, type Side,
} from "@/lib/erp/accounting";
import { saveRule, setStrictMode, validateRule } from "../actions";
import { money, type RuleLineRow, type RuleRow } from "../shared";

export type AccountOption = { code: string; name: string; currency_code: string };
const DOT: Record<RuleStatus, string> = { validada: "bg-ok", por_validar: "bg-warning", sin_regla: "bg-(--border-card)" };
const CHIP: Record<RuleStatus, string> = { validada: "bg-ok/10 text-ok", por_validar: "bg-warning/15 text-warning", sin_regla: "bg-(--surface-subtle) text-ink-muted" };

export function RulesView({ rules, lines, accounts, strict, canEdit, initialCode }: {
  rules: RuleRow[]; lines: RuleLineRow[]; accounts: AccountOption[]; strict: boolean; canEdit: boolean; initialCode: string | null;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [selected, setSelected] = useState<string | null>(initialCode ?? rules.find((r) => r.status === "por_validar")?.code ?? rules[0]?.code ?? null);
  const [strictOn, setStrictOn] = useState(strict);
  const [dirty, setDirty] = useState(false);
  const [, start] = useTransition();

  // Pantalla de configuración: un cambio de otra persona trae la página de nuevo (salvo mientras edito).
  useRealtime(["erp:accounting:all"], ({ table }) => {
    if (["acc_rules", "acc_rule_lines", "acc_settings"].includes(table) && !dirty) router.refresh();
  }, { onResync: () => !dirty && router.refresh() });

  const rule = rules.find((r) => r.code === selected) ?? null;
  const ruleLines = useMemo(() => lines.filter((l) => l.rule_code === selected).sort((a, b) => a.position - b.position), [lines, selected]);
  const validated = rules.filter((r) => r.status === "validada").length;

  const pick = async (code: string) => {
    if (code === selected) return;
    if (dirty && !(await confirm({ title: tr("¿Salir sin guardar?"), body: tr("Los cambios de esta regla se pierden."), confirmLabel: tr("Salir sin guardar"), tone: "danger" }))) return;
    setDirty(false);
    setSelected(code);
    router.replace(`/erp/accounting/reglas?regla=${code}`, { scroll: false });
  };
  const toggleStrict = (v: boolean) => {
    setStrictOn(v);
    start(async () => {
      const r = await setStrictMode(v);
      if (!r.ok) { setStrictOn(!v); toast.error(r.error); }
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-stretch gap-3">
        <div className="flex min-w-[220px] flex-col justify-center rounded-2xl border border-card-border bg-white px-5 py-3">
          <p className="text-sm font-semibold text-ink">{tr("{n} de {t} validadas", { n: validated, t: rules.length })}</p>
          <div className="mt-2 h-1.5 w-48 overflow-hidden rounded-full bg-(--surface-subtle)" role="progressbar" aria-valuenow={validated} aria-valuemax={rules.length} aria-label={tr("Reglas validadas")}>
            <div className="h-full rounded-full bg-ok transition-all" style={{ width: `${rules.length ? (validated / rules.length) * 100 : 0}%` }} />
          </div>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl border border-card-border bg-white px-5 py-3">
          <Switch label={tr("Modo estricto")} checked={strictOn} disabled={!canEdit} onChange={toggleStrict} />
          <div className="min-w-0 text-sm">
            <p className="font-medium text-ink">{tr("Modo estricto")} · {strictOn ? tr("Prendido") : tr("Apagado")}</p>
            <p className="text-xs text-ink-muted">{strictOn ? tr("Un movimiento sin regla validada se detiene y no se guarda.") : tr("Un movimiento sin regla validada se guarda y queda «pendiente de póliza». Se prende al validar todas.")}</p>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <nav aria-label={tr("Reglas")} className="self-start rounded-2xl border border-card-border bg-white p-2">
          {RULE_GROUPS.map((g) => {
            const list = rules.filter((r) => r.grp === g);
            if (!list.length) return null;
            return (
              <div key={g} className="mb-1">
                <p className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wider text-ink-muted">{tl(GROUP_LABEL[g])}</p>
                {list.map((r) => (
                  <button key={r.code} type="button" onClick={() => void pick(r.code)} aria-current={r.code === selected ? "true" : undefined}
                    title={tl(STATUS_LABEL[r.status])}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors hover:bg-(--surface-subtle)/60 ${r.code === selected ? "bg-(--surface-subtle) font-semibold text-ink" : "text-ink"}`}>
                    <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[r.status]}`} />
                    <span className="text-ink-muted">{r.code}</span>
                    <span className="min-w-0">{tl(r.name)}</span>
                    <span className="sr-only">· {tl(STATUS_LABEL[r.status])}</span>
                  </button>
                ))}
              </div>
            );
          })}
          <p className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-2 pt-3 text-xs text-ink-muted">
            {(["validada", "por_validar", "sin_regla"] as RuleStatus[]).map((s) => <span key={s} className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-full ${DOT[s]}`} />{tl(STATUS_LABEL[s])}</span>)}
          </p>
        </nav>
        {rule ? (
          <RuleEditor key={`${rule.code}-${rule.updated_at}`} rule={rule} initial={ruleLines} accounts={accounts} canEdit={canEdit} onDirty={setDirty} />
        ) : <p className="text-sm text-ink-muted">{tr("Elige una regla.")}</p>}
      </div>
    </div>
  );
}

type Draft = RuleLine & { key: string };
let seq = 0;
const toDraft = (l: Partial<RuleLine>): Draft => ({ side: l.side ?? "cargo", account_code: l.account_code ?? "", account_code_usd: l.account_code_usd ?? null, amount_key: l.amount_key ?? "total", aux_kind: l.aux_kind ?? "ninguno", fx_basis: l.fx_basis ?? "documento", key: `l${++seq}` });

function RuleEditor({ rule, initial, accounts, canEdit, onDirty }: { rule: RuleRow; initial: RuleLineRow[]; accounts: AccountOption[]; canEdit: boolean; onDirty: (d: boolean) => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const [rows, setRows] = useState<Draft[]>(() => initial.map(toDraft));
  const [editing, setEditing] = useState<string | null>(null);
  const [notes, setNotes] = useState(rule.notes);
  const [showNotes, setShowNotes] = useState(false);
  const [busy, start] = useTransition();
  const names = useMemo(() => new Map(accounts.map((a) => [a.code, a.name])), [accounts]);
  const touch = (next: Draft[]) => { setRows(next); onDirty(true); };
  const update = (key: string, patch: Partial<Draft>) => touch(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const preview = previewRule(rows, sampleFor(rule.code));
  const amountOf = (key: string) => { const i = rows.findIndex((r) => r.key === key); return preview.rows[i] ? preview.rows[i].debit || preview.rows[i].credit : 0; };
  const problems = ruleProblems(rows);

  const add = (side: Side) => {
    const d = toDraft({ side });
    touch([...rows, d]);
    setEditing(d.key);
  };
  const save = () =>
    start(async () => {
      const r = await saveRule(rule.code, rows.map((r) => {
        const l: Omit<typeof r, "key"> & { key?: string } = { ...r };
        delete l.key;
        return { ...l, account_code_usd: l.account_code_usd || null };
      }), notes);
      if (!r.ok) return void toast.error(r.error);
      onDirty(false);
      toast.ok(tr("Regla guardada; queda por validar"));
    });
  const setValid = (ok: boolean) =>
    start(async () => {
      const r = await validateRule(rule.code, ok);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(ok ? tr("Regla validada") : tr("Regla regresada a «Por validar»"));
    });

  const column = (side: Side) => {
    const list = rows.filter((r) => r.side === side);
    const total = side === "cargo" ? preview.debit : preview.credit;
    return (
      <div className="flex flex-col overflow-hidden rounded-2xl border border-card-border">
        <div className="flex items-center justify-between border-b border-card-border bg-(--surface-subtle)/50 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
          <span>{side === "cargo" ? tr("Cargos") : tr("Abonos")}</span><span>{tr("Ejemplo")}</span>
        </div>
        <div className="flex-1">
          {list.map((r) => (
            <div key={r.key} className="border-b border-card-border">
              <button type="button" disabled={!canEdit} onClick={() => setEditing(editing === r.key ? null : r.key)} aria-expanded={editing === r.key}
                className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors ${canEdit ? "hover:bg-(--surface-subtle)/50" : ""} ${editing === r.key ? "bg-(--surface-subtle)/60" : ""}`}>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">{r.account_code ? `${r.account_code} ${names.get(r.account_code) ?? ""}` : <span className="text-warning">{tr("Elige la cuenta")}</span>}</span>
                  <span className="mt-0.5 block text-xs text-ink-muted">
                    {tl(AMOUNT_LABEL[r.amount_key])}
                    {r.aux_kind !== "ninguno" && <> · {tr("auxiliar:")} {tl(AUX_LABEL[r.aux_kind]).toLowerCase()}</>}
                    {r.account_code_usd && <> · {tr("en USD:")} {r.account_code_usd}</>}
                    {r.fx_basis === "origen" && <> · {tr("al tipo de cambio de origen")}</>}
                  </span>
                </span>
                {AUTO_KEYS.includes(r.amount_key)
                  ? <span className="shrink-0 text-xs text-ink-muted">{tr("La calcula el sistema")}</span>
                  : <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">{money(amountOf(r.key))}</span>}
              </button>
              {editing === r.key && canEdit && (
                <LineForm row={r} accounts={accounts} onChange={(p) => update(r.key, p)} onRemove={() => { touch(rows.filter((x) => x.key !== r.key)); setEditing(null); }} onDone={() => setEditing(null)} />
              )}
            </div>
          ))}
          {canEdit && rows.length < 20 && (
            <button type="button" onClick={() => add(side)} className="w-full px-4 py-2.5 text-left text-sm text-ink-muted hover:text-ink">
              {side === "cargo" ? tr("+ Agregar cargo") : tr("+ Agregar abono")}
            </button>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-card-border bg-(--surface-subtle)/50 px-4 py-2.5 text-sm font-semibold">
          <span>{side === "cargo" ? tr("Total cargos") : tr("Total abonos")}</span><span className="tabular-nums">{money(total)}</span>
        </div>
      </div>
    );
  };

  return (
    <section className="min-w-0">
      <p className="flex items-center gap-2 text-xs text-ink-muted">
        {rule.code} · {tl(GROUP_LABEL[rule.grp])}
        <span className={`rounded-full px-2.5 py-0.5 font-medium ${CHIP[rule.status]}`}>{tl(STATUS_LABEL[rule.status])}</span>
      </p>
      <h2 className="mt-1 text-2xl font-medium text-ink">{tl(rule.name)}</h2>
      <p className="mt-1 text-sm text-ink-muted">{tl(rule.trigger_text)} {tr("Fecha contable:")} {tl(DATE_BASIS_LABEL[rule.date_basis] ?? rule.date_basis)}.</p>
      {rule.cfdi_relation && <p className="mt-1 text-sm text-ink-muted">{tr("Pide el CFDI relacionado (relación {r}); sin él, el movimiento queda pendiente.", { r: rule.cfdi_relation })}</p>}
      {rows.some((r) => AUTO_KEYS.includes(r.amount_key)) && <p className="mt-1 text-sm text-ink-muted">{tr("En dólares, la diferencia entre el tipo de cambio de origen y el del movimiento va sola a la utilidad o pérdida cambiaria.")}</p>}

      <div className="mt-5 grid gap-4 md:grid-cols-2">{column("cargo")}{column("abono")}</div>

      <p className={`mt-3 text-sm ${rows.length === 0 ? "text-ink-muted" : preview.balanced ? "text-ok" : "text-warning"}`}>
        {rows.length === 0 ? tr("Sin renglones: este movimiento todavía no genera póliza.") : preview.balanced ? `✓ ${tr("Cuadra con el ejemplo del plan.")}` : tr("No cuadra con el ejemplo del plan; revisa los importes.")}
      </p>
      {problems.length > 0 && <FieldError className="mt-1">{problems.map((p) => tl(p)).join(" ")}</FieldError>}
      {canEdit && <p className="mt-1 text-xs text-ink-muted">{tr("Toca un renglón para cambiar su cuenta, qué importe toma, el auxiliar, la cuenta si es USD o su tipo de cambio.")}</p>}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => setShowNotes((v) => !v)} aria-expanded={showNotes} className="text-sm text-ink-muted hover:text-ink">
          {tr("Notas para el contador")}{notes.trim() ? " (1)" : ""} {showNotes ? "▴" : "▾"}
        </button>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {rule.status === "validada"
              ? <Button variant="secondary" disabled={busy} onClick={() => setValid(false)}>{tr("Regresar a por validar")}</Button>
              : <Button variant="secondary" disabled={busy || rule.status === "sin_regla"} onClick={() => setValid(true)}>{tr("Marcar como validada")}</Button>}
            <Button disabled={busy || problems.length > 0} onClick={save}>{busy ? tr("Guardando…") : tr("Guardar")}</Button>
          </div>
        )}
      </div>
      {showNotes && (
        <Textarea aria-label={tr("Notas para el contador")} rows={3} maxLength={2000} value={notes} disabled={!canEdit} onChange={(e) => { setNotes(e.target.value); onDirty(true); }} className="mt-2" />
      )}
    </section>
  );
}

function LineForm({ row, accounts, onChange, onRemove, onDone }: { row: Draft; accounts: AccountOption[]; onChange: (p: Partial<Draft>) => void; onRemove: () => void; onDone: () => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const opts = useMemo(() => accounts.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}`, keywords: a.name })), [accounts]);
  const usdOpts = useMemo(() => [{ value: "", label: tr("Misma cuenta") }, ...accounts.filter((a) => a.currency_code !== "MXN").map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }))], [accounts, tr]);
  const id = row.key;
  return (
    <div className="grid gap-3 bg-(--surface-subtle)/40 px-4 pb-4 pt-2 sm:grid-cols-2">
      <Field label={tr("Cuenta")} htmlFor={`${id}-acc`} className="sm:col-span-2">
        <Combobox label={tr("Cuenta")} value={row.account_code || null} options={opts} searchable placeholder={tr("Elige la cuenta")} onChange={(v) => onChange({ account_code: v ?? "" })} />
      </Field>
      <Field label={tr("Importe")} htmlFor={`${id}-amt`}>
        <Select id={`${id}-amt`} value={row.amount_key} onChange={(e) => onChange({ amount_key: e.target.value as AmountKey })}>
          {AMOUNT_KEYS.map((k) => <option key={k} value={k}>{tl(AMOUNT_LABEL[k])}</option>)}
        </Select>
      </Field>
      <Field label={tr("Auxiliar")} htmlFor={`${id}-aux`}>
        <Select id={`${id}-aux`} value={row.aux_kind} onChange={(e) => onChange({ aux_kind: e.target.value as AuxKind })}>
          {AUX_KINDS.map((k) => <option key={k} value={k}>{k === "ninguno" ? tr("Nada") : tl(AUX_LABEL[k])}</option>)}
        </Select>
      </Field>
      <Field label={tr("Lado")} htmlFor={`${id}-side`}>
        <Select id={`${id}-side`} value={row.side} onChange={(e) => onChange({ side: e.target.value as Side })}>
          <option value="cargo">{tr("Cargo")}</option><option value="abono">{tr("Abono")}</option>
        </Select>
      </Field>
      <Field label={tr("Si es USD")} htmlFor={`${id}-usd`}>
        <Combobox label={tr("Si es USD")} value={row.account_code_usd ?? ""} options={usdOpts} onChange={(v) => onChange({ account_code_usd: v || null })} />
      </Field>
      <Field label={tr("Tipo de cambio")} htmlFor={`${id}-fx`} className="sm:col-span-2">
        <Select id={`${id}-fx`} value={row.fx_basis ?? "documento"} disabled={AUTO_KEYS.includes(row.amount_key)} onChange={(e) => onChange({ fx_basis: e.target.value as FxBasis })}>
          {FX_BASES.map((k) => <option key={k} value={k}>{tl(FX_BASIS_LABEL[k])}</option>)}
        </Select>
      </Field>
      <div className="flex justify-between sm:col-span-2">
        <Button size="sm" variant="ghost" onClick={onRemove}>{tr("Quitar renglón")}</Button>
        <Button size="sm" variant="secondary" onClick={onDone}>{tr("Listo")}</Button>
      </div>
    </div>
  );
}
