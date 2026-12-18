"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, cn, Input, Select, Switch, useToast } from "@/components/ui";
import { saveClaimSettings, saveDocumentTypes } from "../../purchases/docs-actions";
import { DOC_STAGE_LABEL, type DocScope, type DocStage, type DocType } from "../../purchases/shared";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";

type Row = DocType & { key: number; code: string };
let seq = 0;

/**
 * Documentos de compras: los de la OC (antes de la factura del proveedor) y los del embarque (SIPL), la lectura con IA
 * (tope diario en dólares) y después de cuántos días se avisa de una OC recibida sin cerrar.
 */
export function DocumentTypesForm({ initial, settings, spentToday, canEdit }: {
  initial: DocType[]; settings: { ai_enabled: boolean; daily_budget_usd: number; po_close_reminder_days: number; claim_reminder_days: number }; spentToday: number; canEdit: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<Row[]>(initial.map((t) => ({ ...t, key: ++seq })));
  const [ai, setAi] = useState(settings.ai_enabled);
  const [budget, setBudget] = useState(String(settings.daily_budget_usd));
  const [days, setDays] = useState(String(settings.po_close_reminder_days));
  const [claimDays, setClaimDays] = useState(String(settings.claim_reminder_days));
  const set = (k: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));
  // Subir o bajar dentro de su sección.
  const move = (scope: DocScope, i: number, d: -1 | 1) =>
    setRows((rs) => {
      const mine = rs.filter((r) => r.scope === scope);
      const j = i + d;
      if (j < 0 || j >= mine.length) return rs;
      [mine[i], mine[j]] = [mine[j], mine[i]];
      return [...rs.filter((r) => r.scope !== scope), ...mine];
    });
  const add = (scope: DocScope) => setRows((rs) => [...rs, { key: ++seq, code: "", name: "", required: false, has_prices: scope === "oc", stage: "antes", ai_read: false, is_active: true, scope }]);
  const validDays = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 120;
  const validClaimDays = Number.isInteger(Number(claimDays)) && Number(claimDays) >= 1 && Number(claimDays) <= 60;
  const save = () =>
    start(async () => {
      const ordered = [...rows.filter((r) => r.scope === "oc"), ...rows.filter((r) => r.scope === "sipl")];
      const r = await saveDocumentTypes({
        types: ordered.map((x) => ({ code: x.code || null, name: x.name.trim(), required: x.required, has_prices: x.has_prices, stage: x.stage, ai_read: x.scope === "sipl" && x.ai_read, is_active: x.is_active, scope: x.scope })),
        settings: { ai_enabled: ai, daily_budget_usd: budget, po_close_reminder_days: days },
      });
      if (!r.ok) return void toast.error(r.error);
      if (Number(claimDays) !== settings.claim_reminder_days) {
        const c = await saveClaimSettings(Number(claimDays));
        if (!c.ok) return void toast.error(c.error);
      }
      toast.ok(tr("Documentos de compras guardados"));
      router.refresh();
    });

  const table = (scope: DocScope) => {
    const list = rows.filter((r) => r.scope === scope);
    const sipl = scope === "sipl";
    return (
      <div className="overflow-x-auto">
        <table className={cn("w-full text-sm", sipl ? "min-w-[720px]" : "min-w-[520px]")}>
          <thead className="text-left text-xs text-(--ink-muted)">
            <tr>
              <th className={cn("pb-2 font-medium", sipl && "min-w-64")}>{tr("Documento")}</th>
              <th className="w-24 pb-2 font-medium">{tr("Obligatorio")}</th>
              <th className="w-24 pb-2 font-medium">{tr("Con precios")}</th>
              {sipl && <th className="w-44 pb-2 font-medium">{tr("Cuándo")}</th>}
              {sipl && <th className="w-24 pb-2 font-medium">{tr("Leer con IA")}</th>}
              <th className="w-16 pb-2 font-medium">{tr("Activo")}</th>
              <th className="w-20" />
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {list.map((r, i) => (
              <tr key={r.key}>
                <td className="py-2 pr-3"><Input aria-label={tr("Nombre del documento")} maxLength={80} disabled={!canEdit} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} /></td>
                <td className="py-2"><Switch size="sm" checked={r.required} disabled={!canEdit} onChange={(v) => set(r.key, { required: v })} label={tr("Obligatorio")} /></td>
                <td className="py-2"><Switch size="sm" checked={r.has_prices} disabled={!canEdit} onChange={(v) => set(r.key, { has_prices: v })} label={tr("Con precios")} /></td>
                {sipl && (
                  <td className="py-2 pr-3">
                    <Select aria-label={tr("Cuándo")} disabled={!canEdit} value={r.stage} onChange={(e) => set(r.key, { stage: e.target.value as DocStage })}>
                      {(Object.keys(DOC_STAGE_LABEL) as DocStage[]).map((st) => <option key={st} value={st}>{tl(DOC_STAGE_LABEL[st])}</option>)}
                    </Select>
                  </td>
                )}
                {sipl && <td className="py-2"><Switch size="sm" checked={r.ai_read} disabled={!canEdit} onChange={(v) => set(r.key, { ai_read: v })} label={tr("Leer con IA")} /></td>}
                <td className="py-2"><Switch size="sm" checked={r.is_active} disabled={!canEdit} onChange={(v) => set(r.key, { is_active: v })} label={tr("Activo")} /></td>
                <td className="py-2 text-right">
                  {canEdit && (
                    <span className="inline-flex">
                      <Button size="sm" variant="ghost" aria-label={tr("Subir")} disabled={i === 0} onClick={() => move(scope, i, -1)}>↑</Button>
                      <Button size="sm" variant="ghost" aria-label={tr("Bajar")} disabled={i === list.length - 1} onClick={() => move(scope, i, 1)}>↓</Button>
                      {!r.code && <Button size="sm" variant="ghost" aria-label={tr("Quitar")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>×</Button>}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {canEdit && <Button className="mt-2" size="sm" variant="ghost" disabled={rows.length >= 60} onClick={() => add(scope)}>{tr("+ Agregar documento")}</Button>}
      </div>
    );
  };

  return (
    <section className="max-w-4xl space-y-6 rounded-2xl border border-(--border-card) p-5 text-sm">
      <div className="space-y-3">
        <div>
          <h2 className="font-semibold text-(--ink)">{tr("Documentos de la OC")}</h2>
          <p className="mt-1 text-xs text-(--ink-muted)">{tr("Lo de la compra antes de que exista la factura del proveedor: cotizaciones, OC firmada, fletes. Los obligatorios se revisan al cerrar la OC.")}</p>
        </div>
        {table("oc")}
      </div>
      <div className="space-y-3 border-t border-(--border-card) pt-5">
        <div>
          <h2 className="font-semibold text-(--ink)">{tr("Documentos de embarque")}</h2>
          <p className="mt-1 text-xs text-(--ink-muted)">{tr("Lo que se pide a cada SIPL con envío marítimo. «Con precios»: Almacén no lo ve. «Leer con IA»: al subirlo, Claude lo lee y propone datos para la SIPL; Compras decide cuáles aplica.")}</p>
        </div>
        {table("sipl")}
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
      <div className="grid gap-3 rounded-xl bg-(--surface-subtle) p-3 sm:grid-cols-[auto_1fr] sm:items-center">
        <label className="flex items-center gap-2 whitespace-nowrap text-sm font-medium text-(--ink)">
          {tr("Avisar de OC recibida sin cerrar a los")}
          <Input className="h-8 w-20" inputMode="numeric" aria-label={tr("Días para avisar")} disabled={!canEdit} value={days} onChange={(e) => setDays(e.target.value)} />
          {tr("días")}
        </label>
        <p className="text-xs text-(--ink-muted)">{tr("Le llega a Compras en la campanita, una vez por semana mientras siga abierta.")}</p>
      </div>
      <div className="grid gap-3 rounded-xl bg-(--surface-subtle) p-3 sm:grid-cols-[auto_1fr] sm:items-center">
        <label className="flex items-center gap-2 whitespace-nowrap text-sm font-medium text-(--ink)">
          {tr("Seguimiento a un reclamo sin respuesta a los")}
          <Input className="h-8 w-20" inputMode="numeric" aria-label={tr("Días para el seguimiento del reclamo")} disabled={!canEdit} value={claimDays} onChange={(e) => setClaimDays(e.target.value)} />
          {tr("días")}
        </label>
        <p className="text-xs text-(--ink-muted)">{tr("Al marcar un reclamo como enviado, quien lo envió recibe un pendiente para esa fecha.")}</p>
      </div>
      <p className="text-xs text-(--ink-muted)">{tr("Un documento que ya se usó no se borra: se desactiva y deja de pedirse.")}</p>
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" disabled={pending || rows.some((r) => r.name.trim().length < 2) || !(Number(budget) >= 0) || !validDays || !validClaimDays} onClick={save}>{tr("Guardar documentos")}</Button>
        </div>
      )}
    </section>
  );
}
