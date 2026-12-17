"use client";

import { useTransition } from "react";
import { Button, Totals, useConfirm, useToast, type TotalRow } from "@/components/ui";
import { formatMoney } from "@/lib/erp/inventory";
import { DEFAULT_PRICE_SETTINGS, marginOf, pct, type PriceSettings, type ProductPricing } from "@/lib/erp/pricing";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import { savePrice } from "../actions";

/**
 * Costo final y precio sugerido del producto (ADR-116), solo para quien ve costos: costo final promedio de sus
 * placas en existencia (o el último), precio mínimo por su origen, sugerido de lista y margen de la lista de hoy.
 */
export function PriceAnalysis({
  pricing, settings, costs, listMxn, unit, unitCode, productId, canManage, onSaved,
}: {
  pricing: ProductPricing | null;
  settings: PriceSettings | null;
  costs: { currency: string; avgFob: number | null; lastLanded: number | null };
  listMxn: number | null;
  unit: string;
  unitCode: string;
  productId: string;
  canManage: boolean;
  onSaved: () => void;
}) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const s = settings ?? DEFAULT_PRICE_SETTINGS;
  const m = (n: number | null | undefined) => (n == null ? "—" : formatMoney(n, "MXN"));
  const margin = pricing ? marginOf(listMxn, pricing.cost) : null;
  const below = pricing != null && listMxn != null && listMxn < pricing.min_price;

  const rows: TotalRow[] = pricing
    ? [
        { key: "cf", label: pricing.basis === "existencia" ? tr("Costo final promedio") : tr("Costo final (última placa)"), value: m(pricing.cost) },
        { key: "mn", label: tr("Precio mínimo (margen {m})", { m: pct(pricing.min_margin) }), value: m(pricing.min_price) },
        { key: "sg", label: tr("Sugerido de lista (margen {m})", { m: pct(s.list_margin) }), value: m(pricing.suggested_price) },
        ...(margin != null ? [{ key: "mg", label: below ? tr("Margen de la lista hoy · debajo del mínimo") : tr("Margen de la lista hoy"), value: pct(margin), kind: below ? undefined : ("ok" as const) }] : []),
      ]
    : [{ key: "none", label: tr("Costo final"), value: tr("Sin costo todavía"), kind: "muted" }];

  const applySuggested = async () => {
    if (!pricing) return;
    const ok = await confirm({
      title: tr("¿Usar {p} como precio de lista?", { p: m(pricing.suggested_price) }),
      body: listMxn != null ? tr("Reemplaza el precio de lista en pesos de hoy ({p}). Las cotizaciones ya hechas no cambian.", { p: m(listMxn) }) : tr("Será el precio de lista en pesos. Las cotizaciones ya hechas no cambian."),
      confirmLabel: tr("Usar el sugerido"),
      tone: "neutral",
    });
    if (!ok) return;
    start(async () => {
      const r = await savePrice(productId, { currency_code: "MXN", unit_code: unitCode, price: pricing.suggested_price });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Precio de lista actualizado"));
      onSaved();
    });
  };

  return (
    <>
      <p className="mb-2 mt-4 text-xs text-(--ink-muted)">{tr("Costo y margen por {unit}, en pesos · solo con permiso de ver costos", { unit })}</p>
      <Totals rows={rows} />
      {below && <p className="mt-1.5 text-xs text-warning">{tr("La lista deja menos margen que el mínimo.")}</p>}
      {pricing && (
        <p className="mt-2 text-xs text-(--ink-muted)">
          {pricing.basis === "existencia"
            ? tr("Promedio de {n} en existencia ({q} {unit}). Margen antes de la comisión.", { n: pricing.slabs === 1 ? tr("1 placa") : tr("{n} placas", { n: pricing.slabs }), q: pricing.qty.toLocaleString("es-MX", { maximumFractionDigits: 2 }), unit })
            : tr("Sin existencia: se usa el costo de la última placa. Margen antes de la comisión.")}
        </p>
      )}
      <Totals
        className="mt-3"
        rows={[
          { key: "ll", label: tr("Último aterrizado"), value: costs.lastLanded != null ? formatMoney(costs.lastLanded, costs.currency) : "—", kind: "muted" },
          { key: "af", label: tr("FOB promedio"), value: costs.avgFob != null ? formatMoney(costs.avgFob, costs.currency) : "—", kind: "muted" },
        ]}
      />
      {pricing && canManage && listMxn !== pricing.suggested_price && (
        <Button variant="secondary" size="sm" className="mt-4 w-full" disabled={pending} onClick={applySuggested}>{tr("Usar el sugerido como precio de lista")}</Button>
      )}
    </>
  );
}
