"use client";

/**
 * Idioma en componentes cliente (ADR-079). El layout del espacio de trabajo pone `<I18nProvider>` con el idioma
 * de la persona; cualquier componente lo lee con `useLocale()` o traduce con `useT(DICT)`, sin pasarlo por props.
 */
import { createContext, useContext, useMemo } from "react";
import { setFormatLocale } from "./format";
import { DEFAULT_LOCALE, makeT, makeTr, trLoose, type Dict, type Locale, type Phrases, type Vars } from "./index";

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE);

export function I18nProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  setFormatLocale(locale);
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export const useLocale = () => useContext(LocaleContext);

export function useT<D extends Dict>(dict: D) {
  const locale = useLocale();
  return useMemo(() => makeT(dict, locale), [dict, locale]);
}

export function useTr<P extends Phrases>(phrases: P) {
  const locale = useLocale();
  return useMemo(() => makeTr(phrases, locale), [phrases, locale]);
}

/** Traductor flexible para textos de configuración (ver `trLoose`). */
export function useTrLoose(phrases: Phrases) {
  const locale = useLocale();
  return useMemo(() => (es: string, vars?: Vars) => trLoose(phrases, es, locale, vars), [phrases, locale]);
}
