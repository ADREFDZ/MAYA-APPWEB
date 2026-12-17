"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Button, Input, Select, Switch, useConfirm, useToast } from "@/components/ui";
import { fillMaterialTax, saveMaterialTax } from "../actions";
import { SAT_PRODUCT_KEY, type MaterialTax } from "@/lib/erp/tax";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

type Row = MaterialTax & { key: number };
type Preview = { material: string; products: number; missing_sat: number; missing_fraction: number; fillable: number };
let seq = 0;

/**
 * Datos fiscales por material (ADR-117): la clave SAT y la fracción que se proponen al dar de alta un producto y con
 * las que «Llenar» completa los productos que no las tienen. «Confirmado» = revisado (SPS, Marco o COMEX).
 */
export function MaterialTaxForm({ initial, fractions, preview, canEdit, canFill }: {
  initial: MaterialTax[]; fractions: { code: string; description: string; igi_rate: number }[]; preview: Preview[]; canEdit: boolean; canFill: boolean;
}) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<Row[]>(initial.map((r) => ({ ...r, key: ++seq })));
  const [dirty, setDirty] = useState(false);
  const set = (k: number, patch: Partial<Row>) => { setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r))); setDirty(true); };
  const count = (m: string) => preview.find((p) => p.material.toLocaleLowerCase("es") === m.trim().toLocaleLowerCase("es"));
  const fillable = preview.reduce((t, p) => t + p.fillable, 0);
  const noMaterial = preview.find((p) => p.material === "");
  const covered = new Set(initial.map((r) => r.material.toLocaleLowerCase("es")));
  const others = preview.filter((p) => p.material && !covered.has(p.material.toLocaleLowerCase("es"))).sort((a, b) => b.products - a.products);
  const invalid = rows.some((r) => r.material.trim().length < 2 || (r.sat_product_key && !SAT_PRODUCT_KEY.test(r.sat_product_key)));

  const save = () =>
    start(async () => {
      const r = await saveMaterialTax(rows.map((x) => ({ material: x.material.trim(), sat_product_key: x.sat_product_key, sat_description: x.sat_description, tariff_code: x.tariff_code, confirmed: x.confirmed })));
      if (!r.ok) return void toast.error(r.error);
      setDirty(false);
      toast.ok(tr("Datos fiscales guardados"));
      router.refresh();
    });
  const fill = async () => {
    const ok = await confirm({
      title: tr("¿Llenar {n} productos?", { n: fillable }),
      body: tr("Se pone el material que dice su SKU a los que no tienen, y la clave SAT y la fracción de su material a los que les faltan. Lo que ya está capturado no cambia."),
      confirmLabel: tr("Llenar"),
      tone: "neutral",
    });
    if (!ok) return;
    start(async () => {
      const r = await fillMaterialTax();
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Listo: {a} con material, {b} con clave SAT y {c} con fracción", { a: r.data!.material, b: r.data!.sat, c: r.data!.fraction }));
      router.refresh();
    });
  };

  return (
    <section className="max-w-5xl space-y-4 rounded-2xl border border-(--border-card) p-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-semibold text-(--ink)">{tr("Por material")}</h2>
          <p className="mt-1 text-xs text-(--ink-muted)">{tr("Lo que se propone al dar de alta un producto y con lo que se llenan los que no lo tienen. En SPS la clave SAT va en «Series Name».")}</p>
        </div>
        {canFill && (
          <Button size="sm" disabled={pending || dirty || fillable === 0} onClick={fill} title={dirty ? tr("Guarda primero los cambios") : undefined}>
            {fillable === 0 ? tr("Nada que llenar") : tr("Llenar {n} productos sin dato", { n: fillable })}
          </Button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="text-left text-xs text-(--ink-muted)">
            <tr>
              <th className="w-44 pb-2 font-medium">{tr("Material")}</th>
              <th className="w-32 pb-2 font-medium">{tr("Clave SAT")}</th>
              <th className="w-36 pb-2 font-medium">{tr("Descripción SAT")}</th>
              <th className="pb-2 font-medium">{tr("Fracción arancelaria")}</th>
              <th className="w-24 pb-2 text-right font-medium">{tr("Productos")}</th>
              <th className="w-28 pb-2 pl-3 font-medium">{tr("Confirmado")}</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {rows.map((r) => {
              const c = count(r.material);
              return (
                <tr key={r.key}>
                  <td className="py-2 pr-3"><Input aria-label={tr("Material")} maxLength={80} disabled={!canEdit} value={r.material} onChange={(e) => set(r.key, { material: e.target.value })} /></td>
                  <td className="py-2 pr-3"><Input aria-label={tr("Clave SAT")} inputMode="numeric" maxLength={8} placeholder="11111605" disabled={!canEdit} value={r.sat_product_key ?? ""} onChange={(e) => set(r.key, { sat_product_key: e.target.value.replace(/\D/g, "") || null })} className="tabular-nums" aria-invalid={!!r.sat_product_key && !SAT_PRODUCT_KEY.test(r.sat_product_key)} /></td>
                  <td className="py-2 pr-3"><Input aria-label={tr("Descripción SAT")} maxLength={120} disabled={!canEdit} value={r.sat_description ?? ""} onChange={(e) => set(r.key, { sat_description: e.target.value || null })} /></td>
                  <td className="py-2 pr-3">
                    <Select aria-label={tr("Fracción arancelaria")} disabled={!canEdit} value={r.tariff_code ?? ""} onChange={(e) => set(r.key, { tariff_code: e.target.value || null })}>
                      <option value="">{tr("Sin fracción")}</option>
                      {fractions.map((f) => <option key={f.code} value={f.code}>{`${f.code} · ${f.description} · ${Math.round(Number(f.igi_rate) * 1000) / 10}%`}</option>)}
                    </Select>
                  </td>
                  <td className="py-2 text-right tabular-nums text-(--ink-muted)">{c ? c.products : 0}</td>
                  <td className="py-2 pl-3">
                    {canEdit ? <Switch checked={r.confirmed} onChange={(v) => set(r.key, { confirmed: v })} label={tr("Confirmado")} /> : r.confirmed ? <Badge tone="ok">{tr("Confirmado")}</Badge> : <Badge tone="warning">{tr("Por confirmar")}</Badge>}
                  </td>
                  <td className="py-2 text-right">{canEdit && <Button size="sm" variant="ghost" aria-label={tr("Quitar")} onClick={() => { setRows((rs) => rs.filter((x) => x.key !== r.key)); setDirty(true); }}>×</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(others.length > 0 || noMaterial) && (
        <p className="text-xs text-(--ink-muted)">
          {tr("Sin regla todavía:")}{" "}
          {others.slice(0, 8).map((o) => `${o.material} (${o.products})`).join(", ")}
          {noMaterial ? `${others.length ? ", " : ""}${tr("sin material ({n}): grifería RSM y otros", { n: noMaterial.products })}` : ""}.{" "}
          {tr("Marco confirma su clave SAT; se agregan aquí cuando se sepa.")}
        </p>
      )}
      <p className="text-xs text-(--ink-muted)">{tr("La tasa de IGI de cada fracción se cambia en Configuración → Compras. Cambia por origen y tratado: la de cada embarque se toma del pedimento.")}</p>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" disabled={rows.length >= 80} onClick={() => { setRows((rs) => [...rs, { key: ++seq, material: "", sat_product_key: null, sat_description: null, tariff_code: null, confirmed: false }]); setDirty(true); }}>{tr("+ Agregar material")}</Button>
          <Button size="sm" disabled={pending || !dirty || invalid} onClick={save}>{tr("Guardar datos fiscales")}</Button>
        </div>
      )}
    </section>
  );
}
