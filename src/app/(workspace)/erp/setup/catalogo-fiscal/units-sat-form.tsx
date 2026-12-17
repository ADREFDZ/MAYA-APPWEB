"use client";

import { useState, useTransition } from "react";
import { Button, Input, useToast } from "@/components/ui";
import { saveUnitSat } from "../actions";
import { SAT_UNIT_KEY } from "@/lib/erp/tax";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

type Unit = { code: string; name: string; sat_unit_key: string | null; products: number };

/** Clave de unidad SAT (c_ClaveUnidad) de cada unidad de medida: va en cada concepto de la factura. */
export function UnitsSatForm({ initial, canEdit }: { initial: Unit[]; canEdit: boolean }) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState(initial.map((u) => ({ ...u, sat_unit_key: u.sat_unit_key ?? "" })));
  const [saved, setSaved] = useState(rows);
  const dirty = rows.some((r, i) => r.sat_unit_key !== saved[i]?.sat_unit_key);
  const invalid = rows.some((r) => r.sat_unit_key && !SAT_UNIT_KEY.test(r.sat_unit_key));
  const save = () =>
    start(async () => {
      const r = await saveUnitSat(rows.map((x) => ({ code: x.code, sat_unit_key: x.sat_unit_key })));
      if (!r.ok) return void toast.error(r.error);
      setSaved(rows);
      toast.ok(tr("Claves de unidad guardadas"));
    });
  return (
    <section className="max-w-xl space-y-4 rounded-2xl border border-(--border-card) p-5 text-sm">
      <div>
        <h2 className="font-semibold text-(--ink)">{tr("Unidades de medida")}</h2>
        <p className="mt-1 text-xs text-(--ink-muted)">{tr("Cada unidad con la clave que pide la factura (MTK metro cuadrado, H87 pieza…).")}</p>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-(--ink-muted)">
          <tr><th className="pb-2 font-medium">{tr("Unidad")}</th><th className="w-32 pb-2 font-medium">{tr("Clave SAT")}</th><th className="w-24 pb-2 text-right font-medium">{tr("Productos")}</th></tr>
        </thead>
        <tbody className="divide-y divide-(--border-card)">
          {rows.map((u, i) => (
            <tr key={u.code}>
              <td className="py-2 pr-3">{u.code} · {u.name}</td>
              <td className="py-2 pr-3">
                <Input aria-label={tr("Clave SAT de {u}", { u: u.name })} maxLength={3} disabled={!canEdit} value={u.sat_unit_key} onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, sat_unit_key: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") } : x)))} aria-invalid={!!u.sat_unit_key && !SAT_UNIT_KEY.test(u.sat_unit_key)} />
              </td>
              <td className="py-2 text-right tabular-nums text-(--ink-muted)">{u.products}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" disabled={pending || !dirty || invalid} onClick={save}>{tr("Guardar claves de unidad")}</Button>
        </div>
      )}
    </section>
  );
}
