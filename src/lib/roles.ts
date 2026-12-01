/**
 * Roles en palabras: color, orden y qué puede hacer cada uno en el CRM, calculado de sus permisos reales.
 * Las capacidades salen de role_permissions; aquí solo se traducen a frases.
 */
export const ROLE_ORDER = ["direccion", "admin_sistema", "gerencia_ventas", "vendedor", "marketing", "operaciones", "compras", "almacen", "finanzas", "contador"];
export const CRM_ROLES = ["direccion", "admin_sistema", "gerencia_ventas", "vendedor", "marketing"];
export const ROLE_COLORS: Record<string, string> = {
  direccion: "#1F1F1F",
  admin_sistema: "#7A4FB0",
  gerencia_ventas: "#2F6FB2",
  vendedor: "#2E8B57",
  marketing: "#B0528A",
  operaciones: "#C26A2E",
  compras: "#3A8C8C",
  almacen: "#C9A227",
  finanzas: "#B4473C",
  contador: "#7E7C77",
};
export const roleColor = (code: string) => ROLE_COLORS[code] ?? "#7E7C77";
export const roleRank = (code: string) => (ROLE_ORDER.indexOf(code) + 1 || 99);

export type Capability = { area: string; label: string; level: "todo" | "propio" | "no" };

/** Lo que un conjunto de permisos permite, en frases. */
export function capabilities(perms: Set<string>): Capability[] {
  const has = (p: string) => perms.has(p);
  const lvl = (all: string, own?: string): Capability["level"] => (has(all) ? "todo" : own && has(own) ? "propio" : "no");
  return [
    { area: "Leads y deals", label: "Ver", level: lvl("crm.deals.read", "crm.deals.read_own") },
    { area: "Leads y deals", label: "Editar y mover de etapa", level: lvl("crm.deals.update_all", "crm.deals.update_own") },
    { area: "Leads y deals", label: "Crear", level: has("crm.deals.create") ? "todo" : "no" },
    { area: "Leads y deals", label: "Borrar", level: has("crm.deals.delete") ? "todo" : "no" },
    { area: "Cuentas y contactos", label: "Ver", level: lvl("crm.accounts.read_all", "crm.accounts.read_own") },
    { area: "Cuentas y contactos", label: "Editar", level: lvl("crm.accounts.update_all", "crm.accounts.update_own") },
    { area: "Cuentas y contactos", label: "Reasignar a otro vendedor", level: has("crm.accounts.reassign") ? "todo" : "no" },
    { area: "Configuración", label: "Tablero de ventas, columnas, listas, equipos y automatizaciones", level: has("crm.config.manage") ? "todo" : "no" },
    { area: "Configuración", label: "WhatsApp y bot", level: has("crm.whatsapp.manage") ? "todo" : "no" },
    { area: "Administración", label: "Consultar usuarios y roles", level: has("admin.users.read") ? "todo" : "no" },
    { area: "Administración", label: "Dar de alta y cambiar usuarios", level: has("admin.users.manage") ? "todo" : "no" },
    { area: "Administración", label: "Bitácora de auditoría", level: has("admin.audit.read") ? "todo" : "no" },
  ];
}
