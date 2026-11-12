"use client";

import { useActionState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { updateProfile, type ProfileFormState } from "./actions";

export function ProfileForm({ fullName, phone, email }: { fullName: string; phone: string | null; email: string }) {
  const [state, action, pending] = useActionState<ProfileFormState, FormData>(updateProfile, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];

  return (
    <form action={action} className="space-y-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Nombre completo" htmlFor="full_name" error={err("full_name")} className="sm:col-span-2">
          <Input id="full_name" name="full_name" defaultValue={fullName} required autoComplete="name" className="h-10" />
        </Field>
        <Field label="Correo" htmlFor="email" hint="Lo cambia el administrador.">
          <Input id="email" value={email} readOnly disabled className="h-10" />
        </Field>
        <Field label="Teléfono / WhatsApp" htmlFor="phone" error={err("phone_e164")} hint="10 dígitos o con +código de país.">
          <Input id="phone" name="phone" inputMode="tel" placeholder="477 123 4567" defaultValue={phone ?? ""} autoComplete="tel" className="h-10 tabular" />
        </Field>
      </div>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <div className="flex items-center justify-end gap-3 border-t border-card-border pt-4">
        {state.ok && !pending && <span className="text-xs text-ok">Cambios guardados</span>}
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar cambios"}
        </Button>
      </div>
    </form>
  );
}
