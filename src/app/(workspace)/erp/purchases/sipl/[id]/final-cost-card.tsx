"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Button, Dialog, Field, Input, Select, cn, useToast } from "@/components/ui";
import { formatQty } from "@/lib/erp/inventory";
import { marginOf, minMarginFor, pct, priceForMargin, type PriceSettings } from "@/lib/erp/pricing";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { money } from "../../../sales/shared";
import { setSiplLineTariff } from "../../actions";
import type { LandedData, TariffFraction } from "../../shared";

const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
type Line = LandedData["lines"][number];

/**
 * Costo final y precio sugerido de cada material de la SIPL (ADR-116), solo para quien ve costos.
 * Costo final = aterrizado por unidad (FOB + gastos por cantidad + por valor + IGI por fracción). El mínimo y el
 * sugerido de lista salen de los márgenes de Configuración → Precios; «Lista hoy» es el precio de lista en pesos.
 */
export function FinalCostCard({
  lines, fractions, settings, listMxn, national, pedimentoFraction, reconciled, canEdit, open,
}: {
  lines: Line[];
  fractions: TariffFraction[];
  settings: PriceSettings;
  /** Precio de lista en pesos por producto (misma unidad que la SIPL). */
  listMxn: Record<string, number>;
  /** Producto → es de origen México. */
  national: Record<string, boolean>;
  pedimentoFraction: string | null;
  reconciled: boolean;
  canEdit: boolean;
  open: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const [editing, setEditing] = useState<Line | null>(null);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const m = (v: number | null | undefined) => (v == null ? "—" : money(v, "MXN"));
  const per = (amount: number | undefined, l: Line) => (Number(l.received_qty) > 0 ? Number(amount ?? 0) / Number(l.received_qty) : null);
  const rows = lines.filter((l) => l.product_id);
  const fractionOf = (code: string | null | undefined) => fractions.find((f) => f.code === code) ?? null;
  const missingFraction = rows.some((l) => !l.tariff_code);
  return (
    <section className={cn(CARD, "space-y-3 px-5 pb-5 pt-4")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{tr("Costo final y precio sugerido")}</h2>
          <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Por unidad, en pesos. El IGI se reparte con la tasa de la fracción de cada material; lo demás, como en «Fletes y gastos». Se recalcula si llega otra factura.")}</p>
        </div>
        {reconciled && <Badge tone="ok">{tr("Pedimento conciliado")}</Badge>}
      </div>
      <ul className="divide-y divide-(--border-card) border-t border-(--border-card)">
        {rows.map((l) => {
          const cost = l.unit_landed == null ? null : Number(l.unit_landed);
          const isNat = !!national[l.product_id ?? ""];
          const minM = minMarginFor(isNat, settings);
          const min = priceForMargin(cost, minM);
          const list = listMxn[l.product_id ?? ""];
          const below = list != null && min != null && list < min;
          const f = fractionOf(l.tariff_code);
          const rate = l.tariff_code && l.igi_rate != null ? Number(l.igi_rate) : null;
          const overridden = rate != null && f != null && Math.abs(rate - Number(f.igi_rate)) > 0.00001;
          const fraction = l.tariff_code ? `${l.tariff_code} · ${tr("IGI {r}", { r: pct(rate ?? 0) })}${overridden ? ` · ${tr("ajustada")}` : ""}` : tr("Sin fracción");
          const open_ = openLine === l.line_id;
          return (
            <li key={l.line_id} className="py-3.5">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <div className="min-w-0">
                  <p className="text-table font-medium text-(--ink)">{l.description}</p>
                  <p className="mt-0.5 text-xs text-(--ink-muted)">
                    {formatQty(l.received_qty, l.unit_code)} · {isNat ? tr("Nacional · mínimo {m}", { m: pct(minM) }) : tr("Importado · mínimo {m}", { m: pct(minM) })} ·{" "}
                    {canEdit && open ? (
                      <button type="button" onClick={() => setEditing(l)} className="font-medium text-(--ink) underline decoration-(--border-card) underline-offset-4 hover:decoration-(--ink)" aria-label={tr("Cambiar la fracción de {m}", { m: l.description })}>
                        {fraction}
                      </button>
                    ) : fraction}
                  </p>
                </div>
                <button type="button" onClick={() => setOpenLine(open_ ? null : l.line_id)} aria-expanded={open_} className="shrink-0 text-xs font-medium text-(--ink-muted) underline decoration-(--border-card) underline-offset-4 hover:text-(--ink)">
                  {open_ ? tr("Ocultar desglose") : tr("Ver desglose")}
                </button>
              </div>
              <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 text-table tabular-nums sm:grid-cols-4">
                <Fig label={tr("Costo final")} value={m(cost)} strong />
                <Fig label={tr("Mínimo")} value={m(min)} />
                <Fig label={tr("Sugerido de lista ({m})", { m: pct(settings.list_margin) })} value={m(priceForMargin(cost, settings.list_margin))} />
                <Fig
                  label={tr("Lista hoy")}
                  value={list == null ? tr("Sin precio") : m(list)}
                  sub={list != null && cost != null ? (below ? tr("debajo del mínimo") : tr("margen {m}", { m: pct(marginOf(list, cost)) })) : undefined}
                  warn={below}
                />
              </dl>
              {open_ && (
                <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 rounded-[12px] bg-(--surface-canvas) px-3 py-2.5 text-xs tabular-nums sm:grid-cols-4">
                  <Fig label={tr("FOB")} value={m(l.net_unit)} small />
                  <Fig label={tr("Gastos por cantidad")} value={m(per(l.by_qty, l))} small />
                  <Fig label={tr("Por valor")} value={m(per(l.by_tariff, l))} small />
                  <Fig label={tr("IGI")} value={m(per(l.by_igi, l))} small />
                </dl>
              )}
            </li>
          );
        })}
      </ul>
      {(missingFraction || pedimentoFraction) && (
        <p className="text-xs text-(--ink-muted)">
          {missingFraction ? tr("Hay materiales sin fracción: con IGI en las facturas, a esos no les toca IGI si otros tienen tasa. Ponla en el producto o aquí.") + " " : ""}
          {pedimentoFraction ? tr("El pedimento leído dice fracción {f}.", { f: pedimentoFraction }) : ""}
        </p>
      )}
      {editing && <TariffDialog line={editing} fractions={fractions} onClose={() => setEditing(null)} />}
    </section>
  );
}

/** Una cifra con su etiqueta (tarjeta de costo final). */
function Fig({ label, value, sub, strong, warn, small }: { label: string; value: string; sub?: string; strong?: boolean; warn?: boolean; small?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-(--ink-muted)">{label}</dt>
      <dd className={cn(small ? "text-xs" : "text-table", strong ? "font-semibold text-(--ink)" : "text-(--ink)")}>{value}</dd>
      {sub && <dd className={cn("text-xs", warn ? "text-warning" : "text-(--ink-muted)")}>{sub}</dd>}
    </div>
  );
}

/** Cambiar la fracción y, si hace falta, la tasa de IGI de un renglón (p. ej. 0% por tratado con el origen). */
function TariffDialog({ line, fractions, onClose }: { line: Line; fractions: TariffFraction[]; onClose: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [code, setCode] = useState(line.tariff_code ?? "");
  const f = fractions.find((x) => x.code === code) ?? null;
  // La tasa que llega es la que se usó; solo es «propia del embarque» si difiere de la de su fracción.
  const lineF = fractions.find((x) => x.code === line.tariff_code) ?? null;
  const initialOverride = !!lineF && line.igi_rate != null && Math.abs(Number(line.igi_rate) - Number(lineF.igi_rate)) > 0.00001;
  const [rate, setRate] = useState(initialOverride ? String(Math.round(Number(line.igi_rate) * 10000) / 100) : "");
  const options = fractions.filter((x) => x.is_active || x.code === line.tariff_code);
  const rateOk = rate === "" || (Number(rate) >= 0 && Number(rate) <= 100);
  const save = () =>
    start(async () => {
      const r = await setSiplLineTariff(line.line_id, code || null, rate === "" ? null : Number(rate) / 100);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Fracción guardada: el costo se recalculó"));
      onClose();
      router.refresh();
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title={line.description}
      description={tr("Fracción arancelaria de este renglón. Solo cambia esta SIPL; la del producto se cambia en su ficha.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || !rateOk} onClick={save}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <Field label={tr("Fracción")} htmlFor="tf-code" hint={options.length ? undefined : tr("Aún no hay fracciones: se dan de alta en Configuración → Compras.")}>
          <Select id="tf-code" value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">{tr("La del producto")}</option>
            {options.map((x) => <option key={x.code} value={x.code}>{`${x.code} · ${x.description} · ${pct(Number(x.igi_rate))}`}</option>)}
          </Select>
        </Field>
        <Field label={tr("Tasa de IGI de este embarque")} htmlFor="tf-rate" hint={tr("Vacía = la de la fracción{f}. Escríbela si el pedimento trae otra, p. ej. 0% por tratado.", { f: f ? ` (${pct(Number(f.igi_rate))})` : "" })}>
          <div className="relative">
            <Input id="tf-rate" type="number" inputMode="decimal" min={0} max={100} step="0.5" value={rate} onChange={(e) => setRate(e.target.value)} className="pr-8 tabular-nums" aria-invalid={!rateOk} />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-(--ink-muted)">%</span>
          </div>
        </Field>
      </div>
    </Dialog>
  );
}
