"use client";

import { useState } from "react";
import { Input } from "./form";
import { cn } from "./cn";

/**
 * Campo de contraseña con botón para mostrarla u ocultarla. Úsalo en todo lugar donde se escriba una
 * contraseña (login, restablecer, cambiar contraseña) para que se vea y se comporte igual.
 */
export function PasswordInput({
  className,
  showLabel = "Mostrar contraseña",
  hideLabel = "Ocultar contraseña",
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & { showLabel?: string; hideLabel?: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={visible ? "text" : "password"} className={cn("pr-12", className)} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? hideLabel : showLabel}
        aria-pressed={visible}
        title={visible ? hideLabel : showLabel}
        className="absolute inset-y-0 right-1 my-auto flex size-9 items-center justify-center rounded-lg text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)"
      >
        <svg className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="M3 3l18 18" />}
        </svg>
      </button>
    </div>
  );
}
