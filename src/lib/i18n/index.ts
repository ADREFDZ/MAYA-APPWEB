/**
 * Idiomas de la interfaz (ADR-034): español e inglés, por persona. Solo cambia para quien lo elige.
 * En inglés los menús del ERP usan las mismas palabras que SPS, para que el equipo no tenga que reaprender.
 * Este archivo no usa nada del servidor: se puede importar desde componentes cliente.
 */
export const LOCALES = ["es", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "es";
export const LANG_COOKIE = "maya_lang";
export const LOCALE_NAME: Record<Locale, string> = { es: "Español", en: "English" };

export type Localized = { es: string; en: string };
export const pick = (text: Localized, locale: Locale) => text[locale] ?? text.es;
export const asLocale = (value: string | null | undefined): Locale => (LOCALES as readonly string[]).includes(value ?? "") ? (value as Locale) : DEFAULT_LOCALE;

const DICT = {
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
  erpHome: { es: "Inicio del ERP", en: "ERP Home" },
  viewProgress: { es: "Ver avance", en: "View progress" },
  crmShortcut: { es: "Se abre en el CRM", en: "Opens in the CRM" },
  noAccess: { es: "Tu rol aún no tiene accesos en este menú.", en: "Your role has no shortcuts in this menu yet." },
} satisfies Record<string, Localized>;

export type DictKey = keyof typeof DICT;
export const t = (locale: Locale, key: DictKey) => pick(DICT[key], locale);
