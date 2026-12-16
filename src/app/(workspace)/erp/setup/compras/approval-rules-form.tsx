"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Button, Input, Select, useToast } from "@/components/ui";
import { money } from "../../sales/shared";
import { saveApprovalRules } from "../../purchases/actions";
import { APPROVER_ROLE_LABEL, type ApprovalRule } from "../../purchases/shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Row = { key: number; min: string; role: string };
let seq = 0;

/** Rangos «desde X pesos → autoriza Y». El «hasta» de cada uno es el «desde» del siguiente. */
export function ApprovalRulesForm({ initial, canEdit }: { initial: ApprovalRule[]; canEdit: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<Row[]>(initial.map((r) => ({ key: ++seq, min: String(r.min_mxn), role: r.approver_role ?? "" })));
  const sorted = [...rows].sort((a, b) => Number(a.min || 0) - Number(b.min || 0));
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));
  const save = () =>
    start(async () => {
      const r = await saveApprovalRules(sorted.map((x) => ({ min_mxn: x.min === "" ? -1 : Number(x.min), approver_role: x.role || null })));
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Rangos guardados"));
      router.refresh();
    });
  const roleOptions = [["", tr("Compras (sin autorización)")], ...Object.entries(APPROVER_ROLE_LABEL)];
  return (
    <section className="max-w-4xl space-y-4 rounded-2xl border border-(--border-card) p-5 text-sm">
      <div>
        <h2 className="font-semibold text-(--ink)">{tr("Autorización de OC")}</h2>
        <p className="mt-1 text-xs text-(--ink-muted)">{tr("Quién autoriza cada orden de compra según su total en pesos (las OC en dólares o euros se convierten con su tipo de cambio). Dirección puede autorizar cualquiera.")}</p>
      </div>
      {!rows.length && <Alert tone="info">{tr("Sin rangos: Gerencia de ventas autoriza todas las OC.")}</Alert>}
      {rows.length > 0 && Number(sorted[0]?.min || 0) > 0 && (
        <Alert tone="info">{tr("Debajo de {amount} las autoriza Gerencia de ventas.", { amount: money(Number(sorted[0].min), "MXN") })}</Alert>
      )}
      {rows.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-(--ink-muted)">
            <tr><th className="pb-2 font-medium">{tr("Desde (MXN)")}</th><th className="pb-2 font-medium">{tr("Hasta")}</th><th className="pb-2 font-medium">{tr("Autoriza")}</th><th className="w-10" /></tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {sorted.map((r, i) => {
              const next = sorted[i + 1];
              return (
                <tr key={r.key}>
                  <td className="py-2 pr-3"><Input aria-label={tr("Desde (MXN)")} inputMode="decimal" className="text-right" disabled={!canEdit} value={r.min} onChange={(e) => set(r.key, { min: e.target.value.replace(/[^0-9.]/g, "") })} /></td>
                  <td className="py-2 pr-3 tabular-nums text-(--ink-muted)">{next && next.min !== "" ? tr("menos de {amount}", { amount: money(Number(next.min), "MXN") }) : tr("en adelante")}</td>
                  <td className="py-2 pr-3">
                    <Select aria-label={tr("Autoriza")} disabled={!canEdit} value={r.role} onChange={(e) => set(r.key, { role: e.target.value })}>
                      {roleOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Select>
                  </td>
                  <td className="py-2">{canEdit && <Button size="sm" variant="ghost" aria-label={tr("Quitar rango")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>×</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" disabled={rows.length >= 10} onClick={() => setRows((rs) => [...rs, { key: ++seq, min: "", role: "gerencia_ventas" }])}>{tr("+ Agregar rango")}</Button>
          <Button size="sm" disabled={pending || rows.some((r) => r.min === "")} onClick={save}>{tr("Guardar rangos")}</Button>
        </div>
      )}
    </section>
  );
}
