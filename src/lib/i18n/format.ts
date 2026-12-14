/**
 * Fechas y números según el idioma de quien ve la pantalla (ADR-079).
 * Los números se escriben igual en México y EE. UU. (1,234.56); cambian los nombres de meses y días.
 * Las fechas sin hora («2026-12-13») se leen como día local, nunca como UTC, para que no se recorran un día.
 */
import { INTL_LOCALE, type Locale } from "./index";

type DateInput = string | Date | null | undefined;
export type DateStyle = "dayMonth" | "short" | "long" | "weekday";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Convierte a Date; las fechas sin hora quedan en el día local. */
export function toDate(value: DateInput): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (DATE_ONLY.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const DATE_OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  dayMonth: { day: "numeric", month: "short" },
  short: { day: "numeric", month: "short", year: "numeric" },
  long: { day: "numeric", month: "long", year: "numeric" },
  weekday: { weekday: "short", day: "numeric", month: "short" },
};

/** «13 dic 2026» / «Dec 13, 2026». Sin fecha: «—». */
export function formatDate(value: DateInput, locale: Locale, style: DateStyle = "short"): string {
  const d = toDate(value);
  return d ? d.toLocaleDateString(INTL_LOCALE[locale], DATE_OPTIONS[style]) : "—";
}

/** «13 dic 2026, 9:05 a.m.» / «Dec 13, 2026, 9:05 AM». */
export function formatDateTime(value: DateInput, locale: Locale): string {
  const d = toDate(value);
  return d ? d.toLocaleString(INTL_LOCALE[locale], { ...DATE_OPTIONS.short, hour: "numeric", minute: "2-digit" }) : "—";
}

/** «9:05 a.m.» / «9:05 AM». */
export function formatTime(value: DateInput, locale: Locale): string {
  const d = toDate(value);
  return d ? d.toLocaleTimeString(INTL_LOCALE[locale], { hour: "numeric", minute: "2-digit" }) : "—";
}

/** Número con separador de miles y los decimales pedidos. */
export function formatNumber(value: number | null | undefined, locale: Locale, decimals = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString(INTL_LOCALE[locale], { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
