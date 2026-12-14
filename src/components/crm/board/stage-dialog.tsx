"use client";

import { useState, useTransition } from "react";
import { Dialog } from "@/components/ui/overlay";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import type { CrmKind, FieldDef, StageDef } from "@/lib/crm/config";
import type { CrmOption } from "@/lib/crm/data";
import { changeStage, convertLead } from "@/app/(workspace)/crm/actions";
import type { Row } from "./cells";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";

export type StageRequest =
  | { type: "stage"; row: Row; to: string; missing: FieldDef[] }
  | { type: "convert"; row: Row };

/** Ventana del CRM: usa el Dialog reutilizable (entrada con resorte, foco atrapado, Esc y clic afuera cierran). */
export function Modal({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <Dialog open onClose={onClose} title={title} size={wide ? "lg" : "md"} dismissible={!wide}>
      {children}
    </Dialog>
  );
}

/** Pide los datos obligatorios antes de mover un registro de etapa, o la línea al convertir en Deal. */
export function StageDialog({
  kind,
  stages,
  request,
  options,
  onClose,
  onDone,
}: {
  kind: CrmKind;
  stages: StageDef[];
  request: StageRequest;
  options: CrmOption[];
  onClose: () => void;
  onDone: (row: Row | null, message?: string) => void;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const fields: FieldDef[] =
    request.type === "convert"
      ? [
          { key: "business_line", label: tr("Línea de negocio"), type: "option", list: "linea_negocio" },
          { key: "quote_sps", label: tr("QUOTE SPS (p. ej. 1822-1)"), type: "text" },
        ]
      : request.missing;

  const title =
    request.type === "convert"
      ? tr("Convertir en Deal")
      : tr("Mover a «{name}»", { name: L(stages.find((s) => s.code === request.to)?.label ?? request.to) });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      if (request.type === "convert") {
        const res = await convertLead(request.row.id, values.business_line ?? "", values.quote_sps ?? "");
        if (!res.ok) return setError(res.error);
        onDone({ ...request.row, deal_id: res.data?.dealId, next_follow_up: null }, tr("Se creó el Deal en «Cot. Solicitada». El lead se queda en «Calificado» como historial."));
      } else {
        const res = await changeStage(kind, request.row.id, request.to, values);
        if (!res.ok) return setError(res.error);
        onDone((res.data as Row) ?? null);
      }
    });
  }

  return (
    <Modal title={title} onClose={onClose}>
      <p className="text-sm text-(--ink-muted)">
        {request.type === "convert"
          ? tr("«{name}» pidió cotización. Se creará un Deal con el mismo vendedor; el lead se queda en «Calificado» con la marca de Deal.", { name: String(request.row.name) })
          : tr("Completa estos datos para cambiar de etapa:")}
      </p>
      <form onSubmit={submit} className="mt-4 space-y-4">
        {fields.map((f) => (
          <Field key={f.key} label={L(f.label)} htmlFor={`sd-${f.key}`}>
            {f.type === "option" ? (
              <Select
                id={`sd-${f.key}`}
                required
                value={values[f.key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              >
                <option value="">{tr("Elige…")}</option>
                {options
                  .filter((o) => o.list === f.list && o.is_active)
                  .map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
              </Select>
            ) : (
              <Input
                id={`sd-${f.key}`}
                required={!(request.type === "convert" && f.key === "quote_sps")}
                type={f.type === "date" ? "date" : "text"}
                inputMode={f.type === "money" ? "decimal" : undefined}
                placeholder={f.type === "money" ? tr("Sin IVA") : f.key === "quote_sps" ? "1822-1" : f.key === "so_sps" ? "1383" : undefined}
                value={values[f.key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            )}
          </Field>
        ))}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancelar")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? tr("Guardando…") : request.type === "convert" ? tr("Crear Deal") : tr("Mover")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
