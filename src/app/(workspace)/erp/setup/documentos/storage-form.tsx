"use client";

import { useState, useTransition } from "react";
import { Button, Field, Input, Textarea, useToast } from "@/components/ui";
import { saveStorageSettings } from "../actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

type V = { storage_free_days: string; storage_fee: string; storage_notice_text: string };

/** Aviso de material disponible: días sin costo, tarifa de almacenaje y texto que firma el cliente. */
export function StorageForm({ initial, canEdit }: { initial: V; canEdit: boolean }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(initial);
  const [v, setV] = useState(initial);
  const changed = (Object.keys(v) as (keyof V)[]).some((k) => v[k] !== saved[k]);
  const save = () =>
    start(async () => {
      const r = await saveStorageSettings(v);
      if (!r.ok) return void toast.error(r.error);
      setSaved(v);
      toast.ok(tr("Almacenaje guardado"));
    });
  return (
    <section className="max-w-3xl space-y-5 rounded-2xl border border-(--border-card) p-5">
      <div>
        <h2 className="text-sm font-semibold text-(--ink)">{tr("Aviso de material disponible y almacenaje")}</h2>
        <p className="text-xs text-(--ink-muted)">{tr("Cuando el material del pedido está en bodega, se avisa al cliente. Desde el aviso corren los días sin costo; después se cobra almacenaje.")}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Días sin costo")} htmlFor="st-days" hint={tr("Corren desde el aviso al cliente.")}>
          <Input id="st-days" type="number" min={0} max={365} disabled={!canEdit} value={v.storage_free_days} onChange={(e) => setV((x) => ({ ...x, storage_free_days: e.target.value }))} />
        </Field>
        <Field label={tr("Tarifa por m² al día (MXN)")} htmlFor="st-fee" hint={tr("Vacía = aún no definida; la app cuenta días y m², sin importe.")}>
          <Input id="st-fee" type="number" min={0} step="0.01" disabled={!canEdit} value={v.storage_fee} onChange={(e) => setV((x) => ({ ...x, storage_fee: e.target.value }))} />
        </Field>
      </div>
      <Field label={tr("Texto del aviso")} htmlFor="st-text" hint={tr("Usa {f} para la fecha desde la que está disponible y {v} para el último día sin costo. Cada aviso guarda el texto que firmó el cliente.", { f: "{fecha}", v: "{vence}" })}>
        <Textarea id="st-text" rows={5} maxLength={2000} disabled={!canEdit} value={v.storage_notice_text} onChange={(e) => setV((x) => ({ ...x, storage_notice_text: e.target.value }))} />
      </Field>
      {canEdit && (
        <div className="flex justify-end">
          <Button disabled={pending || !changed} onClick={save}>{tr("Guardar")}</Button>
        </div>
      )}
    </section>
  );
}
