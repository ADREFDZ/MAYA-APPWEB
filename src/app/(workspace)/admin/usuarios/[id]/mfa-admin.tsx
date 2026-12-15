"use client";

import { useState, useTransition } from "react";
import { Button, Panel, PanelHeader, useConfirm, useToast } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import { resetMfa } from "./mfa-actions";

/** Verificación en dos pasos del usuario: estado y «Restablecer» (si perdió o cambió de celular). */
export function MfaAdmin({ userId, devices, canReset }: { userId: string; devices: number; canReset: boolean }) {
  const tr = useTr(ADMIN);
  const toast = useToast();
  const confirm = useConfirm();
  const [count, setCount] = useState(devices);
  const [pending, start] = useTransition();

  const reset = async () => {
    const ok = await confirm({
      title: tr("¿Restablecer la verificación en dos pasos?"),
      body: tr("Se quitan sus dispositivos. La próxima vez que entre, el sistema le pedirá activarla de nuevo con su celular."),
      confirmLabel: tr("Restablecer"),
      tone: "warning",
    });
    if (!ok) return;
    start(async () => {
      const r = await resetMfa(userId);
      if (!r.ok) return void toast.error(r.error);
      setCount(0);
      toast.ok(tr("Verificación restablecida."));
    });
  };

  return (
    <Panel className="shadow-card">
      <PanelHeader title={tr("Verificación en dos pasos")} />
      <div className="flex flex-wrap items-center justify-between gap-3 p-6 text-sm">
        <p className="text-ink">
          {count > 0
            ? count === 1
              ? tr("Activada en 1 dispositivo.")
              : tr("Activada en {n} dispositivos.", { n: String(count) })
            : tr("Sin activar. Se le pedirá al dejar su contraseña temporal.")}
        </p>
        {canReset && count > 0 && (
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => void reset()}>
            {pending ? "…" : tr("Restablecer")}
          </Button>
        )}
      </div>
    </Panel>
  );
}
