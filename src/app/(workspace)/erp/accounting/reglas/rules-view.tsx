"use client";

import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Combobox, Select, Switch, Textarea, useConfirm, useToast } from "@/components/ui";
import { useRouter } from "next/navigation";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import {
  AMOUNT_KEYS, AMOUNT_LABEL, AUX_KINDS, AUX_LABEL, DATE_BASIS_LABEL, GROUP_LABEL, RULE_GROUPS, STATUS_LABEL,
  previewRule, ruleProblems, sampleFor, type AmountKey, type AuxKind, type RuleLine, type RuleStatus, type Side,
} from "@/lib/erp/accounting";
import { saveRule, setStrictMode, validateRule } from "../actions";
import { money, type RuleLineRow, type RuleRow } from "../shared";

export type AccountOption = { code: string; name: string; currency_code: string };
const TONE: Record<RuleStatus, "ok" | "warning" | "neutral"> = { validada: "ok", por_validar: "warning", sin_regla: "neutral" };

export function RulesView({ rules, lines, accounts, strict, canEdit, initialCode }: {
  rules: RuleRow[]; lines: RuleLineRow[]; accounts: AccountOption[]; strict: boolean; canEdit: boolean; initialCode: string | null;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<string | null>(initialCode ?? rules.find((r) => r.status !== "validada")?.code ?? rules[0]?.code ?? null);
  const [strictOn, setStrictOn] = useState(strict);
  const [dirty, setDirty] = useState(false);
  const [, start] = useTransition();
  const confirm = useConfirm();

  // Pantalla de configuración: con cualquier cambio de otra persona se trae la página de nuevo (salvo si yo edito).
  useRealtime(["erp:accounting:all"], ({ table }) => {
    if (["acc_rules", "acc_rule_lines", "acc_settings"].includes(table) && !dirty) router.refresh();
  }, { onResync: () => !dirty && router.refresh() });

  const rule = rules.find((r) => r.code === selected) ?? null;
  const ruleLines = useMemo(() => lines.filter((l) => l.rule_code === selected).sort((a, b) => a.position - b.position), [lines, selected]);

  const pick = async (code: string) => {
    if (dirty && !(await confirm({ title: tr("¿Salir sin guardar?"), body: tr("Los cambios de esta regla se pierden."), confirmLabel: tr("Salir sin guardar"), tone: "danger" }))) return;
    setDirty(false);
    setSelected(code);
  };

  const toggleStrict = (v: boolean) => {
    setStrictOn(v);
    start(async () => {
      const r = await setStrictMode(v);
      if (!r.ok) { setStrictOn(!v); toast.error(r.error); }
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-card-border bg-white px-5 py-3">
        <Switch label={tr("Modo estricto")} checked={strictOn} disabled={!canEdit} onChange={toggleStrict} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium text-ink">{tr("Modo estricto")}</p>
          <p className="text-xs text-ink-muted">
            {strictOn ? tr("Prendido: un movimiento sin regla validada se detiene y no se guarda.") : tr("Apagado: un movimiento sin regla validada se guarda y queda «pendiente de póliza» hasta que se resuelva.")}
          </p>
        </div>
        <span className="text-xs text-ink-muted">{rules.filter((r) => r.status === "validada").length} / {rules.length} {tr("validadas")}</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <nav aria-label={tr("Reglas")} className="overflow-hidden rounded-2xl border border-card-border bg-white">
          {RULE_GROUPS.map((g) => {
            const list = rules.filter((r) => r.grp === g);
            if (!list.length) return null;
            return (
              <div key={g}>
                <p className="bg-(--surface-subtle)/60 px-4 pb-1.5 pt-3 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{tl(GROUP_LABEL[g])}</p>
                {list.map((r) => (
                  <button key={r.code} type="button" onClick={() => void pick(r.code)} aria-current={r.code === selected ? "true" : undefined}
                    className={`flex w-full items-center justify-between gap-2 border-b border-card-border px-4 py-2.5 text-left text-sm last:border-0 hover:bg-(--surface-subtle)/50 ${r.code === selected ? "bg-(--surface-subtle) font-semibold" : ""}`}>
                    <span className="min-w-0 truncate"><span className="text-ink-muted">{r.code}</span> {tl(r.name)}</span>
                    <Badge tone={TONE[r.status]} className="shrink-0">{tl(STATUS_LABEL[r.status])}</Badge>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        {rule ? (
          <RuleEditor key={`${rule.code}-${rule.updated_at}`} rule={rule} initial={ruleLines} accounts={accounts} canEdit={canEdit} onDirty={setDirty} />
        ) : (
          <p className="text-sm text-ink-muted">{tr("Elige una regla.")}</p>
        )}
      </div>
    </div>
  );
}

type Draft = RuleLine & { key: string };
let seq = 0;
const toDraft = (l: Partial<RuleLine>): Draft => ({ side: l.side ?? "cargo", account_code: l.account_code ?? "", account_code_usd: l.account_code_usd ?? null, amount_key: l.amount_key ?? "total", aux_kind: l.aux_kind ?? "ninguno", key: `l${++seq}` });

function RuleEditor({ rule, initial, accounts, canEdit, onDirty }: { rule: RuleRow; initial: RuleLineRow[]; accounts: AccountOption[]; canEdit: boolean; onDirty: (d: boolean) => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const [rows, setRows] = useState<Draft[]>(() => initial.map(toDraft));
  const [notes, setNotes] = useState(rule.notes);
  const [busy, start] = useTransition();
  const opts = useMemo(() => accounts.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}`, keywords: a.name })), [accounts]);
  const usdOpts = useMemo(() => [{ value: "", label: tr("Misma cuenta") }, ...accounts.filter((a) => a.currency_code !== "MXN").map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }))], [accounts, tr]);
  const touch = (next: Draft[]) => { setRows(next); onDirty(true); };
  const update = (key: string, patch: Partial<Draft>) => touch(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const preview = previewRule(rows, sampleFor(rule.code));
  const problems = ruleProblems(rows);

  const save = () =>
    start(async () => {
      const r = await saveRule(rule.code, rows.map(({ key: _k, ...l }) => ({ ...l, account_code_usd: l.account_code_usd || null })), notes);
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

  return (
    <section className="rounded-2xl border border-card-border bg-white p-5 sm:p-6">
      <p className="text-xs text-ink-muted">{rule.code} · {tl(GROUP_LABEL[rule.grp])}</p>
      <h2 className="text-xl font-medium text-ink">{tl(rule.name)}</h2>
      <p className="mt-1 text-sm text-ink-muted">{tl(rule.trigger_text)} {tr("Fecha contable:")} {tl(DATE_BASIS_LABEL[rule.date_basis] ?? rule.date_basis)}.</p>

      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-card-border text-left text-xs text-ink-muted">
              <th className="py-2 pr-3 font-medium">{tr("Lado")}</th>
              <th className="py-2 pr-3 font-medium">{tr("Cuenta")}</th>
              <th className="py-2 pr-3 font-medium">{tr("Importe")}</th>
              <th className="py-2 pr-3 font-medium">{tr("Auxiliar")}</th>
              <th className="py-2 pr-3 font-medium">{tr("Si es USD")}</th>
              <th className="py-2 text-right font-medium">{tr("Ejemplo")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key} className="border-b border-card-border align-top last:border-0">
                <td className="py-2 pr-3">
                  <Select aria-label={tr("Lado")} value={r.side} disabled={!canEdit} onChange={(e) => update(r.key, { side: e.target.value as Side })} className="h-9 w-28 text-xs">
                    <option value="cargo">{tr("Cargo")}</option><option value="abono">{tr("Abono")}</option>
                  </Select>
                </td>
                <td className="py-2 pr-3"><div className="w-64"><Combobox label={tr("Cuenta")} value={r.account_code || null} options={opts} searchable placeholder={tr("Elige la cuenta")} onChange={(v) => canEdit && update(r.key, { account_code: v ?? "" })} /></div></td>
                <td className="py-2 pr-3">
                  <Select aria-label={tr("Importe")} value={r.amount_key} disabled={!canEdit} onChange={(e) => update(r.key, { amount_key: e.target.value as AmountKey })} className="h-9 w-48 text-xs">
                    {AMOUNT_KEYS.map((k) => <option key={k} value={k}>{tl(AMOUNT_LABEL[k])}</option>)}
                  </Select>
                </td>
                <td className="py-2 pr-3">
                  <Select aria-label={tr("Auxiliar")} value={r.aux_kind} disabled={!canEdit} onChange={(e) => update(r.key, { aux_kind: e.target.value as AuxKind })} className="h-9 w-32 text-xs">
                    {AUX_KINDS.map((k) => <option key={k} value={k}>{tl(AUX_LABEL[k])}</option>)}
                  </Select>
                </td>
                <td className="py-2 pr-3"><div className="w-48"><Combobox label={tr("Si es USD")} value={r.account_code_usd ?? ""} options={usdOpts} onChange={(v) => canEdit && update(r.key, { account_code_usd: v || null })} /></div></td>
                <td className="py-2 pt-4 text-right tabular-nums text-ink">{money(preview.rows[i]?.debit || preview.rows[i]?.credit)}</td>
                <td className="py-2 pl-2 text-right">
                  {canEdit && <Button size="sm" variant="ghost" aria-label={tr("Quitar renglón")} onClick={() => touch(rows.filter((x) => x.key !== r.key))}>×</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && rows.length < 20 && <button type="button" className="mt-2 text-sm text-ink-muted hover:text-ink" onClick={() => touch([...rows, toDraft({ side: rows.length ? "abono" : "cargo" })])}>{tr("+ Agregar renglón")}</button>}

      <div className={`mt-4 rounded-xl px-4 py-3 text-sm ${rows.length === 0 ? "bg-(--surface-subtle) text-ink-muted" : preview.balanced ? "bg-ok/10 text-ok" : "bg-warning/15 text-warning"}`}>
        {rows.length === 0
          ? tr("Sin renglones: este movimiento todavía no genera póliza.")
          : <><b>{tr("Prueba con el ejemplo del plan:")}</b> {tr("cargos")} {money(preview.debit)} · {tr("abonos")} {money(preview.credit)} · {preview.balanced ? tr("cuadra.") : tr("no cuadra; revisa los importes.")}</>}
      </div>
      {problems.length > 0 && <p className="mt-2 text-xs text-danger">{problems.map((p) => tl(p)).join(" ")}</p>}

      <div className="mt-4">
        <label htmlFor="rule-notes" className="text-xs font-medium text-ink-muted">{tr("Notas para el contador")}</label>
        <Textarea id="rule-notes" rows={2} maxLength={2000} value={notes} disabled={!canEdit} onChange={(e) => { setNotes(e.target.value); onDirty(true); }} className="mt-1" />
      </div>

      {canEdit && (
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {rule.status === "validada"
            ? <Button variant="secondary" disabled={busy} onClick={() => setValid(false)}>{tr("Regresar a por validar")}</Button>
            : <Button variant="secondary" disabled={busy || rule.status === "sin_regla"} onClick={() => setValid(true)}>{tr("Marcar como validada")}</Button>}
          <Button disabled={busy || problems.length > 0} onClick={save}>{busy ? tr("Guardando…") : tr("Guardar")}</Button>
        </div>
      )}
    </section>
  );
}
