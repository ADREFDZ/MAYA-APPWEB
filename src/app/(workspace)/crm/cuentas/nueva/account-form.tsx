"use client";

import { BackButton } from "@/components/layout/back-link";
import { useActionState, useState } from "react";
import { usePathname } from "next/navigation";
import { scopeHref } from "@/lib/space-routes";
import { Alert, Button, Checkbox, Field, FieldError, Input, Panel, Select, Textarea } from "@/components/ui";
import { createAccount, type FormState } from "./actions";
import { DuplicateHint } from "@/components/crm/duplicate-hint";
import { useTr } from "@/lib/i18n/client";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";

export function AccountForm({ types }: { types: { id: string; name: string }[] }) {
  const tr = useTr(CRM_ACCOUNTS);
  const pathname = usePathname();
  const [state, action, pending] = useActionState<FormState, FormData>(createAccount, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];
  // Datos para el aviso de duplicados (el formulario no es controlado; se leen al escribir).
  const [dup, setDup] = useState({ rfc: "", email: "", phone: "" });

  return (
    <form
      action={action}
      onChange={(e) => {
        const f = e.currentTarget.elements as unknown as Record<string, HTMLInputElement | undefined>;
        setDup({ rfc: f.rfc?.value ?? "", email: f.email?.value ?? "", phone: f.phone?.value ?? "" });
      }}
    >
      <input type="hidden" name="_base" value={scopeHref("/crm/cuentas", pathname)} />
      <Panel className="grid gap-6 p-6 md:grid-cols-2 md:p-8">
        <Field label={tr("Razón social o nombre *")} htmlFor="legal_name" error={err("legal_name")} className="md:col-span-2">
          <Input id="legal_name" name="legal_name" required aria-invalid={!!err("legal_name")} />
        </Field>
        <Field label={tr("Nombre comercial")} htmlFor="trade_name">
          <Input id="trade_name" name="trade_name" />
        </Field>
        <Field label={tr("Persona")} htmlFor="kind">
          <Select id="kind" name="kind" defaultValue="empresa">
            <option value="empresa">{tr("Moral (empresa)")}</option>
            <option value="persona">{tr("Física")}</option>
          </Select>
        </Field>
        <Field label={tr("Tipo de cliente")} htmlFor="account_type_id">
          <Select id="account_type_id" name="account_type_id" defaultValue="">
            <option value="">{tr("Sin definir")}</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("RFC")} htmlFor="rfc" error={err("rfc")} hint={tr("Sin guiones; se guarda en mayúsculas.")}>
          <Input id="rfc" name="rfc" maxLength={15} className="uppercase" aria-invalid={!!err("rfc")} />
        </Field>
        <Field label={tr("Correo")} htmlFor="email" error={err("email")}>
          <Input id="email" name="email" type="email" aria-invalid={!!err("email")} />
        </Field>
        <Field label={tr("Teléfono")} htmlFor="phone" error={err("phone_e164")} hint={tr("10 dígitos para México o con +código de país.")}>
          <Input id="phone" name="phone" inputMode="tel" placeholder="477 123 4567" aria-invalid={!!err("phone_e164")} />
        </Field>
        <Field label={tr("Moneda preferida")} htmlFor="preferred_currency">
          <Select id="preferred_currency" name="preferred_currency" defaultValue="MXN">
            <option value="MXN">{tr("MXN")}</option>
            <option value="USD">{tr("USD")}</option>
            <option value="EUR">{tr("EUR")}</option>
          </Select>
        </Field>
        <fieldset className="md:col-span-2">
          <legend className="mb-2 type-data text-ink-muted">{tr("Rol de la cuenta *")}</legend>
          <div className="flex flex-wrap gap-6">
            <Checkbox name="is_customer" defaultChecked label={tr("Cliente")} />
            <Checkbox name="is_supplier" label={tr("Proveedor")} />
            <Checkbox name="is_specifier" label={tr("Especificador (despacho, arquitecto)")} />
          </div>
          {err("is_customer") && <FieldError className="mt-1">{err("is_customer")}</FieldError>}
        </fieldset>
        <Field label={tr("Notas")} htmlFor="notes" className="md:col-span-2">
          <Textarea id="notes" name="notes" rows={3} />
        </Field>
        <DuplicateHint rfc={dup.rfc} email={dup.email} phone={dup.phone} className="md:col-span-2" />
        {state.error && <Alert tone="danger" className="md:col-span-2">{state.error}</Alert>}
        <div className="flex gap-3 md:col-span-2">
          <Button type="submit" disabled={pending}>{pending ? tr("Guardando…") : tr("Guardar cuenta")}</Button>
          <BackButton fallback="/crm/cuentas">{tr("Cancelar")}</BackButton>
        </div>
      </Panel>
    </form>
  );
}
