export type IconName =
  | "home"
  | "crm"
  | "erp"
  | "admin"
  | "leads"
  | "deals"
  | "follow"
  | "accounts"
  | "catalog"
  | "stock"
  | "orders"
  | "finance"
  | "users"
  | "automation"
  | "lists"
  | "whatsapp"
  | "progress"
  | "shield"
  | "ship"
  | "invoice"
  | "chart";

export type NavItem = {
  href: string;
  label: string;
  ready: boolean;
  /** Permiso requerido; con varios, basta tener uno. */
  permission?: string | string[];
  /** Fase del ERP en la que llega (se muestra en lugar de «Próximo»). */
  phase?: number;
  mobileLabel?: string;
  icon?: IconName;
  /** Texto corto para las tarjetas del panel de administración. */
  description?: string;
};

export type SpaceKey = "inicio" | "crm" | "erp" | "admin";

export type Space = {
  key: SpaceKey;
  label: string;
  title: string;
  icon: IconName;
  /** Rutas que pertenecen a este espacio (para marcarlo activo). */
  match: string[];
  items: NavItem[];
};

export const SPACES: Space[] = [
  { key: "inicio", label: "Inicio", title: "Inicio", icon: "home", match: ["/"], items: [] },
  {
    key: "crm",
    label: "CRM",
    title: "CRM · Ventas",
    icon: "crm",
    match: ["/leads", "/deals", "/seguimiento", "/cuentas"],
    items: [
      { href: "/leads", label: "Leads", ready: true, icon: "leads", mobileLabel: "Leads" },
      { href: "/deals", label: "Deals", ready: true, icon: "deals", mobileLabel: "Deals" },
      { href: "/seguimiento", label: "Seguimiento", ready: true, icon: "follow", mobileLabel: "Seguir" },
      { href: "/cuentas", label: "Cuentas y contactos", ready: true, icon: "accounts", mobileLabel: "Cuentas" },
    ],
  },
  {
    key: "erp",
    label: "ERP",
    title: "ERP · Operación",
    icon: "erp",
    match: ["/erp", "/catalogo", "/inventario", "/ventas", "/compras", "/embarques", "/facturacion", "/cobranza", "/pagos", "/reportes"],
    items: [
      { href: "/erp", label: "Resumen del ERP", ready: true, icon: "erp" },
      { href: "/catalogo", label: "Catálogo de productos", ready: true, phase: 1, permission: ["erp.catalog.read", "erp.catalog.manage"], icon: "catalog" },
      { href: "/inventario", label: "Inventario por placa", ready: true, phase: 1, permission: ["erp.inventory.read", "erp.inventory.manage"], icon: "stock" },
      { href: "/inventario/bitacora", label: "Bitácora de movimientos", ready: true, phase: 1, permission: ["erp.inventory.read", "erp.inventory.manage"], icon: "lists" },
      { href: "/ventas", label: "Cotizaciones y pedidos", ready: false, phase: 2, permission: ["erp.orders.read", "erp.orders.manage"], icon: "orders" },
      { href: "/compras", label: "Órdenes de compra", ready: false, phase: 3, permission: "erp.purchasing.read", icon: "orders" },
      { href: "/embarques", label: "Embarques y costo aterrizado", ready: false, phase: 3, permission: "erp.purchasing.read", icon: "ship" },
      { href: "/facturacion", label: "Facturación", ready: false, phase: 4, permission: "finance.read", icon: "invoice" },
      { href: "/cobranza", label: "Cobranza y cartera", ready: false, phase: 4, permission: "finance.read", icon: "finance" },
      { href: "/pagos", label: "Pagos a proveedores", ready: false, phase: 4, permission: "finance.read", icon: "finance" },
      { href: "/reportes", label: "Reportes", ready: false, phase: 5, permission: ["finance.reports.read", "finance.costs.read"], icon: "chart" },
    ],
  },
];

export const ADMIN_ITEMS: NavItem[] = [
  {
    href: "/admin/usuarios",
    label: "Usuarios y permisos",
    ready: true,
    permission: "admin.users.read",
    icon: "users",
    description: "Alta de personas, roles, accesos y contraseñas temporales.",
  },
  {
    href: "/admin/roles",
    label: "Roles y permisos",
    ready: true,
    permission: "admin.users.read",
    icon: "shield",
    description: "Qué puede ver y hacer cada rol: ventas, operaciones, compras, almacén y finanzas.",
  },
  {
    href: "/admin/erp",
    label: "Avance del ERP",
    ready: true,
    permission: ["erp.config.manage", "admin.config.manage"],
    icon: "progress",
    description: "Fases, módulos y tareas del ERP; calidad de datos y plantillas de importación.",
  },
  {
    href: "/admin/erp/catalogos",
    label: "Catálogos del ERP",
    ready: true,
    permission: ["erp.config.manage", "admin.config.manage", "finance.fx.manage"],
    icon: "catalog",
    description: "Almacenes, ubicaciones, monedas y tipo de cambio, unidades, condiciones, impuestos, folios y motivos.",
  },
  {
    href: "/admin/ventas",
    label: "Equipo de ventas",
    ready: true,
    permission: "crm.config.manage",
    icon: "accounts",
    description: "Quién aparece como vendedor en filtros y asignación, y su región.",
  },
  {
    href: "/admin/automatizaciones",
    label: "Automatizaciones",
    ready: true,
    permission: "crm.config.manage",
    icon: "automation",
    description: "Reglas «cuando… entonces…» para Leads y Deals, con historial.",
  },
  {
    href: "/admin/crm",
    label: "Listas del CRM",
    ready: true,
    permission: "crm.config.manage",
    icon: "lists",
    description: "Orígenes, tipos de cliente, motivos y demás opciones.",
  },
  {
    href: "/admin/whatsapp",
    label: "WhatsApp",
    ready: true,
    permission: "crm.config.manage",
    icon: "whatsapp",
    description: "Bandeja de solicitudes, responsables y mensajes del bot.",
  },
];

/**
 * Qué espacios ve cada quien (según permisos reales, no por nombre de rol):
 * CRM solo quien trabaja leads o deals; ERP quien tiene algún permiso de operación o finanzas;
 * el administrador de sistema (admin.users.manage) ve todos los menús.
 */
export function spaceAccess(perms: Set<string>) {
  const sysAdmin = perms.has("admin.users.manage");
  const has = (p?: string | string[]) => !p || (Array.isArray(p) ? p.some((x) => perms.has(x)) : perms.has(p));
  const crm = ["crm.deals.read", "crm.deals.read_own", "crm.leads.read", "crm.config.manage"].some((p) => perms.has(p));
  const erp = Array.from(perms).some((p) => p.startsWith("erp.") || p.startsWith("finance."));
  const allowItem = (i: NavItem) => sysAdmin || has(i.permission);
  return {
    crm: sysAdmin || crm,
    erp: sysAdmin || erp,
    admin: ADMIN_ITEMS.some(allowItem),
    allowItem,
    has,
  };
}

export function activeSpace(pathname: string): SpaceKey {
  if (pathname.startsWith("/admin")) return "admin";
  const found = SPACES.find((s) => s.key !== "inicio" && s.match.some((m) => pathname.startsWith(m)));
  return found?.key ?? "inicio";
}
