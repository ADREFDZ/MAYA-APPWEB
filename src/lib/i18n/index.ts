/**
 * Idiomas de la interfaz (ADR-034, ADR-079): español e inglés, por persona. Solo cambia para quien lo elige.
 *
 * Qué se traduce: la interfaz (menús, botones, columnas, avisos, estados fijos del sistema, errores).
 * Qué NO: lo que escribe la gente, el catálogo, las listas que edita Administración, términos fiscales,
 * folios y SKUs, y todo lo que ve el cliente (impresos, PDFs, bot de WhatsApp, correos), que va siempre en español.
 * En inglés el ERP usa las mismas palabras que SPS, para que el equipo no tenga que reaprender.
 *
 * Cómo se usa:
 *   const DICT = defineDict({ save: { es: "Guardar", en: "Save" }, rows: { es: "{n} filas", en: "{n} rows" } });
 *   servidor:  const t = makeT(DICT, await getLocale());   cliente:  const t = useT(DICT);
 *   t("save")  ·  t("rows", { n: 3 })
 * Cada diccionario nuevo se registra en `registry.ts` para que la prueba revise que esté completo.
 *
 * Este archivo no usa nada del servidor: se puede importar desde componentes cliente.
 */
export const LOCALES = ["es", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "es";
export const LANG_COOKIE = "maya_lang";
export const LOCALE_NAME: Record<Locale, string> = { es: "Español", en: "English" };
/** Formato regional de fechas y números para cada idioma. */
export const INTL_LOCALE: Record<Locale, string> = { es: "es-MX", en: "en-US" };
/** Valor del atributo `lang` de la página. */
export const HTML_LANG: Record<Locale, string> = { es: "es-MX", en: "en" };

export type Localized = { es: string; en: string };
export type Dict = Record<string, Localized>;
export type Vars = Record<string, string | number>;

export const pick = (text: Localized, locale: Locale) => text[locale] || text.es;
export const asLocale = (value: string | null | undefined): Locale => (LOCALES as readonly string[]).includes(value ?? "") ? (value as Locale) : DEFAULT_LOCALE;

/** Reemplaza `{nombre}` por su valor. Un hueco sin valor se deja tal cual para que se note. */
export function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{([\p{L}\w]+)\}/gu, (all, name: string) => (name in vars ? String(vars[name]) : all));
}

/** Declara un diccionario: TypeScript exige que cada texto tenga español e inglés. */
export const defineDict = <D extends Dict>(dict: D) => dict;

/** Traductor de un diccionario para un idioma. */
export function makeT<D extends Dict>(dict: D, locale: Locale) {
  return (key: keyof D & string, vars?: Vars) => fill(pick(dict[key], locale), vars);
}
export type Translator<D extends Dict> = ReturnType<typeof makeT<D>>;

/**
 * Frases: el español es la llave y el valor es el inglés. Así el código se sigue leyendo en español y
 * TypeScript avisa si se usa una frase que no está en el diccionario.
 *   const P = definePhrases({ "Guardar": "Save", "{n} filas": "{n} rows" });
 *   const tr = useTr(P);  tr("Guardar")  ·  tr("{n} filas", { n: 3 })
 */
export type Phrases = Record<string, string>;
export const definePhrases = <P extends Phrases>(phrases: P) => phrases;

export function makeTr<P extends Phrases>(phrases: P, locale: Locale) {
  return (es: keyof P & string, vars?: Vars) => fill(locale === "en" ? phrases[es] || es : es, vars);
}
export type Tr<P extends Phrases> = ReturnType<typeof makeTr<P>>;

/**
 * Para textos que vienen de configuración (etapas, columnas, menús): si la frase existe se traduce; si no
 * (por ejemplo una columna que creó Administración), se deja como está escrita.
 */
export function trLoose(phrases: Phrases, es: string, locale: Locale, vars?: Vars): string {
  return fill(locale === "en" ? phrases[es] || es : es, vars);
}

/** Textos generales de la barra, los menús y «Mi cuenta». */
export const COMMON = defineDict({
  home: { es: "Inicio", en: "Home" },
  workspace: { es: "Espacio de trabajo", en: "Workspace" },
  allMenus: { es: "Todos los menús", en: "All menus" },
  hideMenu: { es: "Ocultar menú", en: "Hide menu" },
  showMenu: { es: "Mostrar menú", en: "Show menu" },
  soon: { es: "Próximamente", en: "Coming soon" },
  soonShort: { es: "Próximo", en: "Soon" },
  phase: { es: "Fase", en: "Phase" },
  open: { es: "Abrir", en: "Open" },
  admin: { es: "Administración", en: "Administration" },
  myAccount: { es: "Mi cuenta", en: "My account" },
  myProfile: { es: "Mi perfil", en: "My profile" },
  changePassword: { es: "Cambiar contraseña", en: "Change password" },
  signOut: { es: "Cerrar sesión", en: "Sign out" },
  language: { es: "Idioma", en: "Language" },
  languageHint: { es: "Solo cambia para ti", en: "Only changes for you" },
  languageError: { es: "No se pudo guardar el idioma.", en: "Couldn't save the language." },
  erpHome: { es: "Inicio del ERP", en: "ERP Home" },
  viewProgress: { es: "Ver avance", en: "View progress" },
  crmShortcut: { es: "Se abre en el CRM", en: "Opens in the CRM" },
  erpSoon: { es: "Próximamente: facturación, cobranza y bancos.", en: "Coming soon: invoicing, collections and banking." },
  erpSetup: { es: "Configuración del ERP", en: "ERP setup" },
  noAccess: { es: "Tu rol aún no tiene accesos en este menú.", en: "Your role has no shortcuts in this menu yet." },
  search: { es: "Buscar", en: "Search" },
  searchPlaceholder: { es: "Buscar…", en: "Search…" },
  searchLong: { es: "Busca clientes, deals, folios, placas o pantallas…", en: "Search clients, deals, numbers, slabs or screens…" },
  searchScreens: { es: "Pantallas", en: "Screens" },
  searchAll: { es: "Todo", en: "All" },
  searchClients: { es: "Clientes", en: "Clients" },
  searchClientsGroup: { es: "Clientes y contactos", en: "Clients and contacts" },
  searchDeals: { es: "Deals", en: "Deals" },
  searchDealsGroup: { es: "Deals y leads", en: "Deals and leads" },
  searchDocs: { es: "Documentos", en: "Documents" },
  searchStock: { es: "Inventario", en: "Inventory" },
  searchStockGroup: { es: "Materiales y placas", en: "Materials and slabs" },
  searchRecent: { es: "Recientes", en: "Recent" },
  searchGoTo: { es: "Ir a", en: "Go to" },
  searchSeeAll: { es: "Ver todos", en: "See all" },
  searchSearching: { es: "Buscando…", en: "Searching…" },
  searchResults: { es: "{n} resultados", en: "{n} results" },
  searchOneResult: { es: "1 resultado", en: "1 result" },
  searchMinChars: { es: "Escribe al menos 2 letras.", en: "Type at least 2 letters." },
  searchFailed: { es: "No se pudo buscar. Revisa tu conexión e intenta de nuevo.", en: "Search failed. Check your connection and try again." },
  searchRoleNote: { es: "Solo ves lo que tu rol permite", en: "You only see what your role allows" },
  searchMove: { es: "moverte", en: "move" },
  searchOpen: { es: "abrir", en: "open" },
  searchFilter: { es: "cambiar filtro", en: "change filter" },
  close: { es: "Cerrar", en: "Close" },
  noResults: { es: "Nada coincide. Prueba con otra palabra.", en: "Nothing matches. Try another word." },
  searchKeys: { es: "↑↓ para moverte · Enter para abrir · Esc para cerrar", en: "↑↓ to move · Enter to open · Esc to close" },
  menu: { es: "Menú", en: "Menu" },
  breadcrumb: { es: "Ruta", en: "Breadcrumb" },
});

export type DictKey = keyof typeof COMMON;
/** Atajo para los textos generales (se usa desde antes de ADR-079). */
export const t = (locale: Locale, key: DictKey) => pick(COMMON[key], locale);
