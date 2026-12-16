"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Input, Select, Switch, useToast } from "@/components/ui";
import { saveDocumentTypes } from "../../purchases/docs-actions";
import { DOC_STAGE_LABEL, type DocStage, type DocType } from "../../purchases/shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";

type Row = DocType & { key: number; code: string };
let seq = 0;

/** Documentos que se piden a un embarque marítimo y la lectura con IA (tope diario en dólares). */
export function DocumentTypesForm({ initial, settings, spentToday, canEdit }: {
  initial: DocType[]; settings: { ai_enabled: boolean; daily_budget_usd: number }; spentToday: number; canEdit: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<Row[]>(initial.map((t) => ({ ...t, key: ++seq })));
  const [ai, setAi] = useState(settings.ai_enabled);
  const [budget, setBudget] = useState(String(settings.daily_budget_usd));
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) => setRows((rs) => { const n = [...rs]; const j = i + d; if (j < 0 || j >= n.length) return rs; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const save = () =>
    start(async () => {
      const r = await saveDocumentTypes({
        types: rows.map((x) => ({ code: x.code || null, name: x.name.trim(), required: x.required, has_prices: x.has_prices, stage: x.stage, ai_read: x.ai_read, is_active: x.is_active })),
        settings: { ai_enabled: ai, daily_budget_usd: budget },
      });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Documentos de embarque guardados"));
      router.refresh();
    });
  return (
    <section className="max-w-4xl space-y-4 rounded-2xl border border-(--border-card) p-5 text-sm">
      <div>
        <h2 className="font-semibold text-(--ink)">{tr("Documentos de embarque")}</h2>
        <p className="mt-1 text-xs text-(--ink-muted)">{tr("Lo que se pide a cada SIPL con envío marítimo. «Con precios»: Almacén no lo ve. «Leer con IA»: al subirlo, Claude lo lee y propone datos para la SIPL; Compras decide cuáles aplica.")}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-(--ink-muted)">
            <tr>
              <th className="pb-2 font-medium">{tr("Documento")}</th>
              <th className="w-24 pb-2 font-medium">{tr("Obligatorio")}</th>
              <th className="w-24 pb-2 font-medium">{tr("Con precios")}</th>
              <th className="w-44 pb-2 font-medium">{tr("Cuándo")}</th>
              <th className="w-24 pb-2 font-medium">{tr("Leer con IA")}</th>
              <th className="w-16 pb-2 font-medium">{tr("Activo")}</th>
              <th className="w-20" />
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {rows.map((r, i) => (
              <tr key={r.key}>
                <td className="py-2 pr-3"><Input aria-label={tr("Nombre del documento")} maxLength={80} disabled={!canEdit} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} /></td>
                <td className="py-2"><Switch size="sm" checked={r.required} disabled={!canEdit} onChange={(v) => set(r.key, { required: v })} label={tr("Obligatorio")} /></td>
                <td className="py-2"><Switch size="sm" checked={r.has_prices} disabled={!canEdit} onChange={(v) => set(r.key, { has_prices: v })} label={tr("Con precios")} /></td>
                <td className="py-2 pr-3">
                  <Select aria-label={tr("Cuándo")} disabled={!canEdit} value={r.stage} onChange={(e) => set(r.key, { stage: e.target.value as DocStage })}>
                    {(Object.keys(DOC_STAGE_LABEL) as DocStage[]).map((s) => <option key={s} value={s}>{tl(DOC_STAGE_LABEL[s])}</option>)}
                  </Select>
                </td>
                <td className="py-2"><Switch size="sm" checked={r.ai_read} disabled={!canEdit} onChange={(v) => set(r.key, { ai_read: v })} label={tr("Leer con IA")} /></td>
                <td className="py-2"><Switch size="sm" checked={r.is_active} disabled={!canEdit} onChange={(v) => set(r.key, { is_active: v })} label={tr("Activo")} /></td>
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
      </div>
      <div className="grid gap-3 rounded-xl bg-(--surface-subtle) p-3 sm:grid-cols-[auto_auto_1fr] sm:items-center">
        <span className="flex items-center gap-2 text-sm font-medium text-(--ink)">
          <Switch checked={ai} disabled={!canEdit} onChange={setAi} label={tr("Lectura con IA")} />
          {tr("Lectura con IA")}
        </span>
        <label className="flex items-center gap-2 whitespace-nowrap text-xs text-(--ink-muted)">
          {tr("Tope diario US$")}
          <Input className="h-8 w-24" inputMode="decimal" aria-label={tr("Tope diario en dólares")} disabled={!canEdit || !ai} value={budget} onChange={(e) => setBudget(e.target.value)} />
        </label>
        <p className="text-xs text-(--ink-muted)">{tr("Hoy van US${n}. Al llegar al tope, los documentos se suben igual y se capturan a mano.", { n: spentToday.toFixed(2) })}</p>
      </div>
      <p className="text-xs text-(--ink-muted)">{tr("Un documento que ya se usó no se borra: se desactiva y deja de pedirse.")}</p>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" disabled={rows.length >= 40} onClick={() => setRows((rs) => [...rs, { key: ++seq, code: "", name: "", required: false, has_prices: false, stage: "antes", ai_read: false, is_active: true }])}>{tr("+ Agregar documento")}</Button>
          <Button size="sm" disabled={pending || rows.some((r) => r.name.trim().length < 2) || !(Number(budget) >= 0)} onClick={save}>{tr("Guardar documentos")}</Button>
        </div>
      )}
    </section>
  );
}
