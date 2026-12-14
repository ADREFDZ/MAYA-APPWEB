"use client";

import { useState, useTransition } from "react";
import { Button, Field, Input, Select, useToast } from "@/components/ui";
import type { ReceivingRules } from "@/lib/erp/receiving";
import { saveReceivingRules } from "../actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

export function RulesForm({ initial, canEdit }: { initial: ReceivingRules; canEdit: boolean }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(initial);
  const [v, setV] = useState({ ...initial, sample_per_block: String(initial.sample_per_block) });
  const changed = Number(v.sample_per_block) !== saved.sample_per_block || v.measure_wins !== saved.measure_wins || v.damaged_to !== saved.damaged_to;
  const save = () =>
    start(async () => {
      const next = { sample_per_block: Number(v.sample_per_block), measure_wins: v.measure_wins, damaged_to: v.damaged_to };
      const r = await saveReceivingRules(next);
      if (!r.ok) return void toast.error(r.error);
      setSaved(next);
      toast.ok("Reglas guardadas");
    });
  return (
    <section className="max-w-2xl space-y-5 rounded-2xl border border-(--border-card) p-5">
      <Field label={tr("Placas a medir por bloque")} htmlFor="rr-sample" hint={tr("La pantalla sugiere cuáles medir, repartidas a lo largo del bloque (primera, última…). 0 = no sugerir.")}>
        <Input id="rr-sample" type="number" min={0} max={50} className="w-28" disabled={!canEdit} value={v.sample_per_block} onChange={(e) => setV((x) => ({ ...x, sample_per_block: e.target.value }))} />
      </Field>
      <Field label={tr("Si la medida real no coincide con el packing list")} htmlFor="rr-wins">
        <Select id="rr-wins" disabled={!canEdit} value={v.measure_wins} onChange={(e) => setV((x) => ({ ...x, measure_wins: e.target.value as ReceivingRules["measure_wins"] }))}>
          <option value="real">{tr("Manda la medida real")}</option>
          <option value="packing_list">{tr("Manda el packing list (la real queda en la revisión de la SIPL)")}</option>
        </Select>
      </Field>
      <Field label={tr("Las placas dañadas entran como")} htmlFor="rr-dmg" hint={tr("En ninguno de los dos casos se pueden vender hasta que Gerencia cambie su condición.")}>
        <Select id="rr-dmg" disabled={!canEdit} value={v.damaged_to} onChange={(e) => setV((x) => ({ ...x, damaged_to: e.target.value as ReceivingRules["damaged_to"] }))}>
          <option value="danada">{tr("Dañada")}</option>
          <option value="pendiente_inspeccion">{tr("Por inspeccionar")}</option>
        </Select>
      </Field>
      <div className="space-y-1 rounded-xl bg-(--surface-subtle) p-3 text-xs text-(--ink-muted)">
        <p>{tr("Las placas que")} <b className="text-(--ink)">{tr("no llegaron")}</b> {tr("no entran a existencia: quedan como faltantes y Compras recibe un aviso para el reclamo.")}</p>
        <p>{tr("Quien registra y termina la recepción es")} <b className="text-(--ink)">{tr("Almacén")}</b> {tr("(permiso «Administrar inventario»).")}</p>
      </div>
      {canEdit && (
        <div className="flex justify-end">
          <Button disabled={pending || !changed || !(Number(v.sample_per_block) >= 0)} onClick={save}>{tr("Guardar")}</Button>
        </div>
      )}
    </section>
  );
}
