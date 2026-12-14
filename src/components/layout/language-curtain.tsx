"use client";

/**
 * Cortina al cambiar de idioma (ADR-079), como en gpomaya.com: un velo carbón se funde sobre la pantalla con el
 * logo de MAYA y una línea de carga; debajo, la app pide al servidor la misma página ya traducida (sin recargar
 * el navegador) y, cuando llega, el velo se desvanece. Solo la ve quien cambia su idioma.
 *
 * `showLanguageCurtain(next)` la muestra y se resuelve cuando ya cubre la pantalla; `hideLanguageCurtain()` la quita
 * (respeta un tiempo mínimo a la vista para que no parpadee).
 */
import Image from "next/image";
import { useEffect, useState } from "react";
import { LOCALE_NAME, type Locale } from "@/lib/i18n";

const IN_MS = 380; // el velo se funde
const MIN_VISIBLE_MS = 1100; // tiempo mínimo con el logo a la vista
const OUT_MS = 520; // se desvanece

/** El texto va en el idioma al que se cambia. */
const CAPTION: Record<Locale, string> = { es: "Cambiando a", en: "Switching to" };

type State = { target: Locale; phase: "in" | "out" } | null;
let setter: ((s: State | ((prev: State) => State)) => void) | null = null;
let shownAt = 0;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function showLanguageCurtain(next: Locale): Promise<void> {
  shownAt = performance.now();
  setter?.({ target: next, phase: "in" });
  return new Promise((resolve) => setTimeout(resolve, reduced() ? 120 : IN_MS));
}

export function hideLanguageCurtain() {
  const wait = Math.max(0, MIN_VISIBLE_MS - (performance.now() - shownAt));
  setTimeout(() => {
    setter?.((s) => (s ? { ...s, phase: "out" } : s));
    setTimeout(() => setter?.(null), reduced() ? 150 : OUT_MS);
  }, wait);
}

export function LanguageCurtain() {
  const [state, setState] = useState<State>(null);
  useEffect(() => {
    setter = setState;
    return () => {
      setter = null;
    };
  }, []);
  // Red de seguridad: si la página no llegara (sin internet), la cortina no se queda puesta.
  const covering = state?.phase === "in";
  useEffect(() => {
    if (!covering) return;
    const t = setTimeout(hideLanguageCurtain, 12_000);
    return () => clearTimeout(t);
  }, [covering]);
  if (!state) return null;
  return (
    <div className="maya-curtain" data-phase={state.phase} role="status" aria-live="polite" aria-busy={state.phase === "in"}>
      <div className="maya-curtain__center">
        <Image src="/brand/maya-logo-blanco.png" alt="MAYA" width={600} height={89} priority className="maya-curtain__logo" />
        <span className="maya-curtain__line" aria-hidden />
        <span className="maya-curtain__caption">
          {CAPTION[state.target]} <strong>{LOCALE_NAME[state.target]}</strong>
        </span>
      </div>
    </div>
  );
}
