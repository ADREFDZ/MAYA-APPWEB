"use client";

import { useActionState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { updateProfile, type ProfileFormState } from "./actions";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";

export function ProfileForm({ fullName, phone, email }: { fullName: string; phone: string | null; email: string }) {
  const tr = useTr(PROFILE);
  const [state, action, pending] = useActionState<ProfileFormState, FormData>(updateProfile, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];

  return (
    <form action={action} className="space-y-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={tr("Nombre completo")} htmlFor="full_name" error={err("full_name")} className="sm:col-span-2">
          <Input id="full_name" name="full_name" defaultValue={fullName} required autoComplete="name" className="h-10" />
        </Field>
        <Field label={tr("Correo")} htmlFor="email" hint={tr("Lo cambia el administrador.")}>
          <Input id="email" value={email} readOnly disabled className="h-10" />
        </Field>
        <Field label={tr("Teléfono / WhatsApp")} htmlFor="phone" error={err("phone_e164")} hint={tr("10 dígitos o con +código de país.")}>
          <Input id="phone" name="phone" inputMode="tel" placeholder="477 123 4567" defaultValue={phone ?? ""} autoComplete="tel" className="h-10 tabular" />
        </Field>
      </div>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <div className="flex items-center justify-end gap-3 border-t border-card-border pt-4">
        {state.ok && !pending && <span className="text-xs text-ok">{tr("Cambios guardados")}</span>}
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? tr("Guardando…") : tr("Guardar cambios")}
        </Button>
      </div>
    </form>
  );
}
