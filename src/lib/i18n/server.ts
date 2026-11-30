import { cookies } from "next/headers";
import { LANG_COOKIE, asLocale, type Locale } from "./index";

/** Idioma de quien está viendo la página (cookie propia de su navegador). */
export async function getLocale(): Promise<Locale> {
  return asLocale((await cookies()).get(LANG_COOKIE)?.value);
}
