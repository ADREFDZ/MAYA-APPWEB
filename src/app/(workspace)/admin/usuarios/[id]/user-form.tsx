"use client";

import { BackButton } from "@/components/layout/back-link";
import { useActionState } from "react";
import { Alert, Button, Checkbox, Field, Input, Panel, PanelHeader, Select } from "@/components/ui";
import { updateUser, type UserFormState } from "./actions";

type Props = {
  user: { id: string; email: string; full_name: string; branch_id: string | null; is_active: boolean };
  roles: { id: string; name: string; description: string }[];
  userRoleIds: string[];
  branches: { id: string; name: string }[];
  canManage: boolean;
};

export function UserForm({ user, roles, userRoleIds, branches, canManage }: Props) {
  const [state, action, pending] = useActionState<UserFormState, FormData>(updateUser, {});

  return (
    <form action={action} className="grid gap-6 lg:grid-cols-3">
      <input type="hidden" name="id" value={user.id} />
      <Panel className="lg:col-span-1">
        <PanelHeader title="Datos" />
        <fieldset disabled={!canManage} className="space-y-5 p-5">
          <Field label="Correo" htmlFor="email" hint="El correo de acceso se cambia en Supabase.">
            <Input id="email" value={user.email} readOnly />
          </Field>
          <Field label="Nombre" htmlFor="full_name">
            <Input id="full_name" name="full_name" defaultValue={user.full_name} />
          </Field>
          <Field label="Ubicación" htmlFor="branch_id">
            <Select id="branch_id" name="branch_id" defaultValue={user.branch_id ?? ""}>
              <option value="">Sin sucursal</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          <Checkbox name="is_active" defaultChecked={user.is_active} label="Usuario activo (puede entrar y ver datos)" />
        </fieldset>
      </Panel>

      <Panel className="lg:col-span-2">
        <PanelHeader title="Roles" />
        <fieldset disabled={!canManage} className="divide-y divide-border-light">
          {roles.map((r) => (
            <label key={r.id} className="flex cursor-pointer items-start gap-3 px-5 py-3 hover:bg-row-hover">
              <input type="checkbox" name="role_ids" value={r.id} defaultChecked={userRoleIds.includes(r.id)} className="mt-1 size-4 accent-(--maya-neutral-black)" />
              <span>
                <span className="block">{r.name}</span>
                <span className="block text-small text-ink-muted">{r.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Panel>

      <div className="space-y-3 lg:col-span-3">
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        {state.ok && <Alert tone="ok">Cambios guardados.</Alert>}
        <div className="flex gap-3">
          {canManage && <Button type="submit" disabled={pending}>{pending ? "Guardando…" : "Guardar cambios"}</Button>}
          <BackButton fallback="/admin/usuarios">Volver</BackButton>
        </div>
        {!canManage && <p className="text-small text-ink-muted">Tu rol permite consultar, no modificar.</p>}
      </div>
    </form>
  );
}
