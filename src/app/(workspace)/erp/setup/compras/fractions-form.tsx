"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Input, Switch, useToast } from "@/components/ui";
import { saveTariffFractions } from "../../purchases/actions";
import type { TariffFraction } from "../../purchases/shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Row = { key: number; saved: boolean; code: string; description: string; rate: string; is_active: boolean };
let seq = 0;
const CODE = /^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{2})?$/;

/** Fracciones arancelarias con su tasa de IGI (ADR-116): cada producto lleva la suya y el IGI de la SIPL se reparte con ella. */
export function FractionsForm({ initial, canEdit }: { initial: TariffFraction[]; canEdit: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<Row[]>(initial.map((f) => ({ key: ++seq, saved: true, code: f.code, description: f.description, rate: String(Math.round(Number(f.igi_rate) * 10000) / 100), is_active: f.is_active })));
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));
  const invalid = rows.some((r) => !CODE.test(r.code.trim()) || r.description.trim().length < 2 || r.rate === "" || !(Number(r.rate) >= 0 && Number(r.rate) <= 100));
  const save = () =>
    start(async () => {
      const r = await saveTariffFractions(rows.map((x) => ({ code: x.code.trim(), description: x.description.trim(), igi_rate: Number(x.rate) / 100, is_active: x.is_active })));
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Fracciones guardadas"));
      setRows((rs) => rs.map((x) => ({ ...x, saved: true })));
      router.refresh();
    });
  return (
    <section className="max-w-4xl space-y-4 rounded-2xl border border-(--border-card) p-5 text-sm">
      <div>
        <h2 className="font-semibold text-(--ink)">{tr("Fracciones arancelarias")}</h2>
        <p className="mt-1 text-xs text-(--ink-muted)">{tr("Cada producto lleva su fracción y la SIPL la toma; en la SIPL se puede corregir por renglón (p. ej. 0% por tratado con el país de origen). El IGI de las facturas se reparte con estas tasas. COMEX confirma fracciones y tasas con el pedimento.")}</p>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl bg-(--surface-subtle) px-4 py-3 text-xs text-(--ink-muted)">{tr("Aún no hay fracciones. Mientras no haya, el IGI se reparte por valor, como cualquier impuesto.")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-(--ink-muted)">
            <tr><th className="w-40 pb-2 font-medium">{tr("Fracción")}</th><th className="pb-2 font-medium">{tr("Descripción")}</th><th className="w-28 pb-2 font-medium">{tr("IGI")}</th><th className="w-20 pb-2 font-medium">{tr("Activa")}</th><th className="w-10" /></tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-2 pr-3">
                  <Input aria-label={tr("Fracción")} placeholder="6802.91.01" maxLength={13} disabled={!canEdit || r.saved} value={r.code} onChange={(e) => set(r.key, { code: e.target.value })} className="tabular-nums" aria-invalid={r.code !== "" && !CODE.test(r.code.trim())} />
                </td>
                <td className="py-2 pr-3"><Input aria-label={tr("Descripción")} maxLength={160} disabled={!canEdit} value={r.description} onChange={(e) => set(r.key, { description: e.target.value })} /></td>
                <td className="py-2 pr-3">
                  <div className="relative">
                    <Input aria-label={tr("Tasa de IGI")} type="number" inputMode="decimal" min={0} max={100} step="0.5" disabled={!canEdit} value={r.rate} onChange={(e) => set(r.key, { rate: e.target.value })} className="pr-8 text-right tabular-nums" />
                    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-(--ink-muted)">%</span>
                  </div>
                </td>
                <td className="py-2"><Switch checked={r.is_active} disabled={!canEdit} onChange={(v) => set(r.key, { is_active: v })} label={tr("Activa")} /></td>
                <td className="py-2 text-right">{canEdit && !r.saved && <Button size="sm" variant="ghost" aria-label={tr("Quitar")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>×</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-(--ink-muted)">{tr("Una fracción guardada no se borra ni cambia de número: se desactiva.")}</p>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" disabled={rows.length >= 200} onClick={() => setRows((rs) => [...rs, { key: ++seq, saved: false, code: "", description: "", rate: "0", is_active: true }])}>{tr("+ Agregar fracción")}</Button>
          <Button size="sm" disabled={pending || invalid} onClick={save}>{tr("Guardar fracciones")}</Button>
        </div>
      )}
    </section>
  );
}
