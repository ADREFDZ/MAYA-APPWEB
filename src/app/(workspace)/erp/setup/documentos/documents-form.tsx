"use client";

import { useState, useTransition } from "react";
import { Button, Field, Input, Textarea, useToast } from "@/components/ui";
import { saveDocumentSettings } from "../actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

type V = { rfc: string; quote_terms: string; order_terms: string };

export function DocumentsForm({ branchId, initial, canEdit }: { branchId: string | null; initial: V; canEdit: boolean }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(initial);
  const [v, setV] = useState(initial);
  const changed = v.rfc !== saved.rfc || v.quote_terms !== saved.quote_terms || v.order_terms !== saved.order_terms;
  const count = (t: string) => t.split(/\r?\n/).filter((x) => x.trim()).length;
  const save = () =>
    start(async () => {
      const r = await saveDocumentSettings({ branch_id: branchId, ...v });
      if (!r.ok) return void toast.error(r.error);
      setSaved(v);
      toast.ok("Documentos guardados");
    });
  return (
    <section className="max-w-3xl space-y-5 rounded-2xl border border-(--border-card) p-5">
      <Field label={tr("RFC de MAYA")} htmlFor="doc-rfc" hint={tr("Sale arriba de la cotización y el pedido.")}>
        <Input id="doc-rfc" className="w-56 uppercase" maxLength={13} disabled={!canEdit || !branchId} value={v.rfc} onChange={(e) => setV((x) => ({ ...x, rfc: e.target.value }))} />
      </Field>
      <Field label={tr("Términos y condiciones de la cotización ({quote_terms} puntos)", { quote_terms: count(v.quote_terms) })} htmlFor="doc-qt" hint={tr("Un punto por renglón.")}>
        <Textarea id="doc-qt" rows={12} maxLength={8000} disabled={!canEdit} value={v.quote_terms} onChange={(e) => setV((x) => ({ ...x, quote_terms: e.target.value }))} />
      </Field>
      <Field label={tr("Términos y condiciones del pedido ({order_terms} puntos)", { order_terms: count(v.order_terms) })} htmlFor="doc-ot" hint={tr("Vacío = los mismos de la cotización.")}>
        <Textarea id="doc-ot" rows={8} maxLength={8000} disabled={!canEdit} value={v.order_terms} onChange={(e) => setV((x) => ({ ...x, order_terms: e.target.value }))} />
      </Field>
      {canEdit && (
        <div className="flex justify-end">
          <Button disabled={pending || !changed} onClick={save}>{tr("Guardar")}</Button>
        </div>
      )}
    </section>
  );
}
