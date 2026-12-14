"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { Dialog } from "./overlay";
import { cn } from "./cn";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";

/**
 * Confirmaciones propias de MAYA (en lugar del aviso gris del navegador).
 *   const confirm = useConfirm();
 *   if (await confirm({ title: "¿Eliminar la columna?", body: "…", confirmLabel: "Eliminar", tone: "danger" })) …
 */
export type ConfirmOptions = {
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger: acción que borra o no se deshace (botón rojo). */
  tone?: "danger" | "warning" | "neutral";
};

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };
const Ctx = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null);

const ICONS = {
  danger: (
    <path d="M4 7h16M9 7V5h6v2M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M10 11v6M14 11v6" />
  ),
  warning: <path d="M12 4 2.5 20h19L12 4zM12 10v4M12 17v.1" />,
  neutral: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8v.1" />
    </>
  ),
};

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const tr = useTr(UI);
  const [pending, setPending] = useState<Pending | null>(null);
  const last = useRef<Pending | null>(null);
  if (pending) last.current = pending;

  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...o, resolve })), []);
  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };
  // Mientras se cierra con animación se sigue mostrando el último contenido.
  const shown = pending ?? last.current;
  const tone = shown?.tone ?? "neutral";

  return (
    <Ctx.Provider value={confirm}>
      {children}
      <Dialog open={pending !== null} onClose={() => close(false)} title={shown?.title ?? tr("Confirmar")} size="sm" bare>
        {shown && (
          <div className="flex flex-col items-center text-center" style={{ animation: "maya-fade-up 200ms ease-out" }}>
            <span
              className={cn(
                "flex size-12 items-center justify-center rounded-full",
                tone === "danger" ? "bg-danger/10 text-danger" : tone === "warning" ? "bg-warning/15 text-warning" : "bg-(--surface-subtle) text-(--ink)",
              )}
            >
              <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                {ICONS[tone]}
              </svg>
            </span>
            <h2 className="mt-4 text-base font-semibold text-(--ink)">{shown.title}</h2>
            {shown.body && <div className="mt-1.5 text-sm leading-relaxed text-(--ink-muted)">{shown.body}</div>}
            <div className="mt-6 grid w-full grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => close(false)}
                className="h-10 rounded-full border border-(--border-card) bg-white text-sm font-medium text-(--ink) transition-colors hover:bg-(--surface-subtle)"
              >
                {shown.cancelLabel ?? tr("Cancelar")}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => close(true)}
                className={cn(
                  "h-10 rounded-full text-sm font-medium !text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2",
                  tone === "danger" ? "bg-danger" : "bg-(--maya-neutral-black)",
                )}
              >
                {shown.confirmLabel ?? tr("Aceptar")}
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useConfirm necesita <ConfirmProvider>.");
  return c;
}
