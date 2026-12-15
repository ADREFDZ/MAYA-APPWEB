"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/components/ui";

/**
 * Código de 6 dígitos en casillas separadas: avanza solo, regresa con borrar, acepta pegar el código completo
 * y avisa al completar (para verificar sin botón). En celular abre el teclado numérico y sugiere el código.
 */
export function OtpInput({
  value,
  onChange,
  onComplete,
  disabled,
  invalid,
  autoFocus,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete: (v: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  label: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? "");

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);
  // Después de un error se limpian las casillas: el foco regresa a la primera.
  useEffect(() => {
    if (value === "" && invalid) refs.current[0]?.focus();
  }, [value, invalid]);

  const set = (next: string) => {
    const clean = next.replace(/\D/g, "").slice(0, 6);
    onChange(clean);
    if (clean.length === 6) onComplete(clean);
    refs.current[Math.min(clean.length, 5)]?.focus();
  };

  return (
    <div role="group" aria-label={label} className={cn("flex gap-2 sm:gap-3", invalid && "animate-[maya-shake_300ms_ease-in-out]")}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          aria-label={`${label} ${i + 1}`}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          maxLength={i === 0 ? 6 : 1}
          disabled={disabled}
          value={d}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, "");
            if (!typed) return;
            // Pegar o autocompletar en cualquier casilla llena todo.
            if (typed.length > 1) return set(typed);
            set((value.slice(0, i) + typed).slice(0, 6));
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace") {
              e.preventDefault();
              const cut = d ? i : Math.max(0, i - 1);
              onChange(value.slice(0, cut));
              refs.current[cut]?.focus();
            } else if (e.key === "ArrowLeft") refs.current[Math.max(0, i - 1)]?.focus();
            else if (e.key === "ArrowRight") refs.current[Math.min(5, i + 1)]?.focus();
          }}
          onPaste={(e) => {
            e.preventDefault();
            set(e.clipboardData.getData("text"));
          }}
          className={cn(
            "h-14 w-11 rounded-xl border bg-white text-center text-2xl tabular-nums text-ink outline-none transition-colors sm:h-16 sm:w-13",
            "focus:border-(--maya-neutral-black) focus:ring-2 focus:ring-(--maya-neutral-black)/10 disabled:opacity-60",
            invalid ? "border-danger/60" : "border-(--border-card)",
          )}
        />
      ))}
    </div>
  );
}
