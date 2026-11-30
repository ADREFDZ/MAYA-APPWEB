/**
 * Pantallas compartidas entre espacios (ADR-040): el mismo código se abre con el menú del espacio desde donde
 * entró la persona. Cada fila es una pantalla y su dirección en cada espacio.
 */
export const SHARED_ROUTES: Record<string, string>[] = [
  { admin: "/admin/usuarios", erp: "/erp/setup/usuarios" },
  { admin: "/admin/roles", erp: "/erp/setup/roles" },
  { crm: "/crm/cuentas", erp: "/erp/lists/clientes" },
];

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}?`);

/** Ajusta un enlace de una pantalla compartida al espacio en el que se está viendo. */
export function scopeHref(href: string, pathname: string): string {
  for (const row of SHARED_ROUTES) {
    const here = Object.values(row).find((base) => under(pathname, base));
    if (!here) continue;
    const from = Object.values(row).find((base) => under(href, base));
    if (from && from !== here) return here + href.slice(from.length);
  }
  return href;
}
