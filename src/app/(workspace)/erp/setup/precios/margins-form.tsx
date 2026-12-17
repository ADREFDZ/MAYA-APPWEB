"use client";

import { useState, useTransition } from "react";
import { Button, Field, Input, useToast } from "@/components/ui";
import { savePriceSettings } from "../actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { priceForMargin, type PriceSettings } from "@/lib/erp/pricing";
import { formatMoney } from "@/lib/erp/inventory";

type K = keyof PriceSettings;
const toPct = (n: number) => String(Math.round(n * 1000) / 10);

/** Márgenes para el precio (ADR-116): se escriben en %, se guardan como fracción. */
export function MarginsForm({ initial, canEdit }: { initial: PriceSettings; canEdit: boolean }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const init = Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, toPct(v)])) as Record<K, string>;
  const [saved, setSaved] = useState(init);
  const [v, setV] = useState(init);
  const changed = (Object.keys(v) as K[]).some((k) => v[k] !== saved[k]);
  const num = (k: K) => Number(v[k]) / 100;
  const field = (k: K, label: string, hint: string) => (
    <Field label={label} htmlFor={`pm-${k}`} hint={hint}>
      <div className="relative">
        <Input id={`pm-${k}`} type="number" inputMode="decimal" min={0} max={k === "commission_pct" ? 100 : 95} step="0.5" disabled={!canEdit} value={v[k]} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} className="pr-9 tabular-nums" />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-(--ink-muted)">%</span>
      </div>
    </Field>
  );
  const save = () =>
    start(async () => {
      const r = await savePriceSettings(Object.fromEntries((Object.keys(v) as K[]).map((k) => [k, v[k] === "" ? "" : num(k)])));
      if (!r.ok) return void toast.error(r.error);
      setSaved(v);
      toast.ok(tr("Márgenes guardados"));
    });
  // Ejemplo con un costo de $1,000 para que se entienda qué hace cada porcentaje.
  const base = formatMoney(1000, "MXN");
  const ex = (m: number) => { const p = priceForMargin(1000, m); return p == null ? "—" : formatMoney(p, "MXN"); };
  return (
    <section className="max-w-3xl space-y-5 rounded-2xl border border-(--border-card) p-5">
      <div>
        <h2 className="text-sm font-semibold text-(--ink)">{tr("Márgenes para el precio")}</h2>
        <p className="text-xs text-(--ink-muted)">{tr("Margen = (precio − costo final) ÷ precio, antes de la comisión, como la hoja de rentabilidad del equipo. El costo final es el aterrizado de las placas: FOB, fletes y gastos, IGI por fracción, DTA y prevalidación.")}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("min_margin_imported", tr("Margen mínimo · importado"), tr("Debajo de este margen la cotización avisa. Costo {c} → mínimo {p}.", { c: base, p: ex(num("min_margin_imported")) }))}
        {field("min_margin_national", tr("Margen mínimo · nacional (México)"), tr("Para material de origen México. Costo {c} → mínimo {p}.", { c: base, p: ex(num("min_margin_national")) }))}
        {field("list_margin", tr("Margen del precio de lista sugerido"), tr("Costo {c} → lista sugerida {p}.", { c: base, p: ex(num("list_margin")) }))}
        {field("commission_pct", tr("Comisión de venta"), tr("% de la rentabilidad (precio sin IVA − costo final). Solo se muestra como estimada."))}
      </div>
      {canEdit && (
        <div className="flex justify-end">
          <Button disabled={pending || !changed || (Object.keys(v) as K[]).some((k) => v[k] === "")} onClick={save}>{tr("Guardar márgenes")}</Button>
        </div>
      )}
    </section>
  );
}
