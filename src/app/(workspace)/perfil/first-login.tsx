"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/overlay";
import { PasswordForm } from "./password-form";
import { useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";

const KEY = "maya-pw-later";

/**
 * Contraseña temporal: al entrar se ofrece cambiarla, pero se puede dejar para después y seguir usando la app.
 * Mientras no la cambie queda una franja discreta arriba para hacerlo cuando quiera.
 */
export function FirstLoginPassword({ name }: { name: string }) {
  const tr = useTr(PROFILE);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let later = false;
    try {
      later = sessionStorage.getItem(KEY) === "1";
    } catch {}
    if (!later) setOpen(true);
  }, []);

  function postpone() {
    try {
      sessionStorage.setItem(KEY, "1");
    } catch {}
    setOpen(false);
  }

  const first = name ? name.split(" ")[0] : "";
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-2.5 text-xs text-(--ink)" role="status">
        <span className="size-2 shrink-0 rounded-full bg-warning" aria-hidden />
        <span className="min-w-0 flex-1">{tr("Sigues con la contraseña temporal. Cámbiala cuando puedas para proteger tu cuenta.")}</span>
        <button type="button" onClick={() => setOpen(true)} className="rounded-full bg-(--maya-neutral-black) px-3 py-1 font-medium !text-white hover:opacity-90">
          {tr("Cambiar ahora")}
        </button>
      </div>
      <Dialog
        open={open}
        onClose={postpone}
        title={first ? tr("Bienvenido, {name}", { name: first }) : tr("Bienvenido")}
        description={tr("Por seguridad te recomendamos cambiar la contraseña temporal. Puedes hacerlo ahora o más tarde desde Mi perfil.")}
        size="lg"
        footer={
          <button type="button" onClick={postpone} className="rounded-full px-4 py-1.5 text-xs font-medium text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
            {tr("Más tarde")}
          </button>
        }
      >
        <PasswordForm submitLabel={tr("Guardar contraseña")} />
      </Dialog>
    </>
  );
}
