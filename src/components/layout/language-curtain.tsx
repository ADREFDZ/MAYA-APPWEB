"use client";

/**
 * Cortina al cambiar de idioma (ADR-079), como en gpomaya.com: baja una cortina carbón con el logo de MAYA y una
 * línea de carga, la página se vuelve a cargar ya traducida debajo y la cortina se levanta. Así nunca se ve una
 * pantalla a medio cambiar. Solo la ve quien cambia su idioma.
 *
 * Cómo se conecta: `lowerLanguageCurtain(next)` la baja y avisa al servidor con una cookie de pocos segundos; al
 * recargar, el layout lee esa cookie y dibuja la cortina ya cerrada desde el primer cuadro, y aquí se levanta.
 */
import Image from "next/image";
import { useEffect, useState } from "react";
import { CURTAIN_COOKIE, LOCALE_NAME, type Locale } from "@/lib/i18n";
const ENTER_MS = 900; // baja la cortina y aparece el logo
const HOLD_MS = 450; // el logo queda a la vista un momento ya con la página lista
const EXIT_MS = 760; // se levanta

/** El texto va en el idioma al que se cambia. */
const CAPTION: Record<Locale, string> = { es: "Cambiando a", en: "Switching to" };

type Phase = "hidden" | "enter" | "covered" | "exit";
let open: ((next: Locale) => void) | null = null;
let close: (() => void) | null = null;

/** Si no se pudo guardar el idioma: la cortina se levanta y la página se queda como estaba. */
export function raiseLanguageCurtain() {
  document.cookie = `${CURTAIN_COOKIE}=; path=/; max-age=0; samesite=lax`;
  close?.();
}

/** Baja la cortina; se resuelve cuando ya cubre toda la pantalla. */
export function lowerLanguageCurtain(next: Locale): Promise<void> {
  open?.(next);
  document.cookie = `${CURTAIN_COOKIE}=${next}; path=/; max-age=20; samesite=lax`;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return new Promise((resolve) => setTimeout(resolve, reduced ? 150 : ENTER_MS));
}

export function LanguageCurtain({ arriving }: { arriving: Locale | null }) {
  const [phase, setPhase] = useState<Phase>(arriving ? "covered" : "hidden");
  const [target, setTarget] = useState<Locale | null>(arriving);

  useEffect(() => {
    open = (next) => {
      setTarget(next);
      setPhase("enter");
    };
    close = () => {
      setPhase("exit");
      setTimeout(() => setPhase("hidden"), EXIT_MS);
    };
    return () => {
      open = null;
      close = null;
    };
  }, []);

  // Llegando de un cambio de idioma: la página ya está traducida; se levanta la cortina.
  useEffect(() => {
    if (!arriving) return;
    document.cookie = `${CURTAIN_COOKIE}=; path=/; max-age=0; samesite=lax`;
    let t2: ReturnType<typeof setTimeout> | undefined;
    const t1 = setTimeout(() => {
      setPhase("exit");
      t2 = setTimeout(() => setPhase("hidden"), EXIT_MS);
    }, HOLD_MS);
    return () => {
      clearTimeout(t1);
      if (t2) clearTimeout(t2);
    };
  }, [arriving]);

  if (phase === "hidden" || !target) return null;
  return (
    <div className="maya-curtain" data-phase={phase} role="status" aria-live="polite" aria-busy={phase !== "exit"}>
      <div className="maya-curtain__center">
        <Image src="/brand/maya-logo-blanco.png" alt="MAYA" width={600} height={89} priority className="maya-curtain__logo" />
        <span className="maya-curtain__line" aria-hidden />
        <span className="maya-curtain__caption">
          {CAPTION[target]} <strong>{LOCALE_NAME[target]}</strong>
        </span>
      </div>
    </div>
  );
}
