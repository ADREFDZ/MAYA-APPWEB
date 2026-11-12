"use client";

import { useActionState } from "react";
import { Alert, Button } from "@/components/ui";
import { signOutOtherSessions, type ProfileFormState } from "./actions";

export function SessionsControl() {
  const [state, action, pending] = useActionState<ProfileFormState>(signOutOtherSessions, {});
  return (
    <div className="space-y-3">
      <form action={action}>
        <Button type="submit" variant="secondary" size="sm" disabled={pending}>
          {pending ? "Cerrando…" : "Cerrar sesión en otros dispositivos"}
        </Button>
      </form>
      {state.ok && <Alert tone="ok">Listo. Las otras computadoras y celulares tendrán que volver a iniciar sesión.</Alert>}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
    </div>
  );
}
