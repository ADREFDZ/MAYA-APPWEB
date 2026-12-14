"use client";

import { useActionState, useEffect, useRef } from "react";
import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { addResponsable, type FlowFormState } from "./actions";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

export function AddResponsable() {
  const tr = useTr(WHATSAPP);
  const [state, action, pending] = useActionState<FlowFormState, FormData>(addResponsable, {});
  const formRef = useRef<HTMLFormElement>(null);
  const err = (k: string) => state.fieldErrors?.[k]?.[0];

  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  return (
    <Card className="p-6">
      <form ref={formRef} action={action} className="space-y-4">
        <div>
          <h3 className="text-base font-medium text-ink">{tr("Agregar responsable")}</h3>
          <p className="mt-0.5 text-xs text-ink-muted">{tr("Para opciones del menú como «Showroom Cancún» o «Logística». Se elige en Flujo → «Compartir el contacto de un responsable».")}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Área")} htmlFor="new-label" error={err("label")}>
            <Input id="new-label" name="label" placeholder="Showroom Cancún" required className="h-10" />
          </Field>
          <Field label={tr("Nombre")} htmlFor="new-name" error={err("contact_name")}>
            <Input id="new-name" name="contact_name" required className="h-10" />
          </Field>
          <Field label="WhatsApp" htmlFor="new-wa" error={err("whatsapp_e164")}>
            <Input id="new-wa" name="whatsapp" inputMode="tel" placeholder="477 123 4567" required className="h-10 tabular" />
          </Field>
        </div>
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        <div className="flex items-center justify-end gap-3">
          {state.ok && !pending && <span className="text-xs text-ok">{tr("Agregado")}</span>}
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Agregando…" : "Agregar"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
