"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Input, Select, Switch, useToast } from "@/components/ui";
import { saveExpenseTypes } from "../../purchases/actions";
import { ALLOCATION_LABEL, type ExpenseType } from "../../purchases/shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Row = { key: number; code: string | null; name: string; treatment: "m2" | "valor" | "igi" | "acredita"; is_active: boolean };
let seq = 0;

/** Tipos de gasto de importación: si van al costo de las placas y cómo se reparten (como «por cantidad» y «por arancel» de SPS). */
export function ExpenseTypesForm({ initial, canEdit }: { initial: ExpenseType[]; canEdit: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<Row[]>(initial.map((t) => ({ key: ++seq, code: t.code, name: t.name, treatment: t.at_cost ? (t.allocation ?? "m2") : "acredita", is_active: t.is_active })));
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) => setRows((rs) => { const n = [...rs]; const j = i + d; if (j < 0 || j >= n.length) return rs; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const save = () =>
    start(async () => {
      const r = await saveExpenseTypes(rows.map((x) => ({ code: x.code, name: x.name.trim(), at_cost: x.treatment !== "acredita", allocation: x.treatment === "acredita" ? null : x.treatment, is_active: x.is_active })));
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Tipos de gasto guardados"));
      router.refresh();
    });
  return (
    <section className="max-w-4xl space-y-4 rounded-2xl border border-(--border-card) p-5 text-sm">
      <div>
        <h2 className="font-semibold text-(--ink)">{tr("Tipos de gasto de importación")}</h2>
        <p className="mt-1 text-xs text-(--ink-muted)">{tr("Cada renglón de una factura de flete o gasto lleva su tipo. Los que van al costo se reparten entre las placas por m² recibido, por valor o, el IGI, por valor × la tasa de la fracción de cada material; el IVA de importación no va al costo: se acredita (1104-002).")}</p>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-(--ink-muted)">
          <tr><th className="pb-2 font-medium">{tr("Tipo")}</th><th className="w-80 pb-2 font-medium">{tr("Cómo entra")}</th><th className="w-20 pb-2 font-medium">{tr("Activo")}</th><th className="w-24" /></tr>
        </thead>
        <tbody className="divide-y divide-(--border-card)">
          {rows.map((r, i) => (
            <tr key={r.key}>
              <td className="py-2 pr-3"><Input aria-label={tr("Nombre del tipo")} maxLength={80} disabled={!canEdit} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} /></td>
              <td className="py-2 pr-3">
                <Select aria-label={tr("Cómo entra")} disabled={!canEdit} value={r.treatment} onChange={(e) => set(r.key, { treatment: e.target.value as Row["treatment"] })}>
                  <option value="m2">{tr("Al costo")} · {tr(ALLOCATION_LABEL.m2)}</option>
                  <option value="valor">{tr("Al costo")} · {tr(ALLOCATION_LABEL.valor)}</option>
                  <option value="igi">{tr("Al costo")} · {tr(ALLOCATION_LABEL.igi)}</option>
                  <option value="acredita">{tr("Se acredita (IVA de importación)")}</option>
                </Select>
              </td>
              <td className="py-2"><Switch checked={r.is_active} disabled={!canEdit} onChange={(v) => set(r.key, { is_active: v })} label={tr("Activo")} /></td>
              <td className="py-2 text-right">
                {canEdit && (
                  <span className="inline-flex">
                    <Button size="sm" variant="ghost" aria-label={tr("Subir")} disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                    <Button size="sm" variant="ghost" aria-label={tr("Bajar")} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>↓</Button>
                    {!r.code && <Button size="sm" variant="ghost" aria-label={tr("Quitar")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>×</Button>}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-(--ink-muted)">{tr("Un tipo que ya se usó no se borra: se desactiva y deja de salir en facturas nuevas.")}</p>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" disabled={rows.length >= 40} onClick={() => setRows((rs) => [...rs, { key: ++seq, code: null, name: "", treatment: "m2", is_active: true }])}>{tr("+ Agregar tipo")}</Button>
          <Button size="sm" disabled={pending || rows.some((r) => r.name.trim().length < 2)} onClick={save}>{tr("Guardar tipos")}</Button>
        </div>
      )}
    </section>
  );
}
