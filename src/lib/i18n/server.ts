import { cache } from "react";
import { cookies } from "next/headers";
import { getSessionProfile } from "@/lib/session";
import { setFormatLocale } from "./format";
import { LANG_COOKIE, asLocale, makeT, makeTr, trLoose, type Dict, type Locale, type Phrases } from "./index";

/**
 * Idioma de quien está viendo la página (ADR-079). Con sesión, el que guardó en su perfil (le sigue en cualquier
 * computadora; si nunca lo eligió, español): así, si otra persona entra en la misma computadora, ve su propio
 * idioma. Sin sesión (pantalla de inicio de sesión), el último que se eligió en este navegador.
 * No agrega consultas: el perfil ya se lee una vez por petición para la sesión.
 */
export const getLocale = cache(async (): Promise<Locale> => {
  const [profile, jar] = await Promise.all([getSessionProfile(), cookies()]);
  const locale = asLocale(profile ? profile.language : jar.get(LANG_COOKIE)?.value);
  setFormatLocale(locale);
  return locale;
});

/** Traductor de un diccionario con el idioma de la persona. */
export async function getT<D extends Dict>(dict: D) {
  return makeT(dict, await getLocale());
}

/** Traductor de frases con el idioma de la persona. */
export async function getTr<P extends Phrases>(phrases: P) {
  return makeTr(phrases, await getLocale());
}

/** Traductor flexible (ver `trLoose`) con el idioma de la persona. */
export async function getTrLoose(phrases: Phrases) {
  const locale = await getLocale();
  return (es: string) => trLoose(phrases, es, locale);
}
