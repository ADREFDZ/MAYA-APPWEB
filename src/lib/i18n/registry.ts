/**
 * Todos los diccionarios de la app (ADR-079). La prueba `i18n.test.ts` revisa que cada texto tenga español
 * e inglés y los mismos huecos `{nombre}` en los dos. Al crear un diccionario o frases nuevas, agrégalos aquí.
 */
import { COMMON, type Dict, type Phrases } from "./index";
import { ALL_PHRASES } from "./phrases";

export const ALL_DICTS: Record<string, Dict> = {
  common: COMMON,
};

export { ALL_PHRASES };
export type { Phrases };
