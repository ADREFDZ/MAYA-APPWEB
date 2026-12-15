import { ERP_ENABLED } from "./features";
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
  | "chart"
  | "lock"
  | "transfer"
  | "location"
  | "adjust";

export type NavItem = {
  href: string;
  label: string;
  /** Texto en inglés (en el ERP, el mismo nombre que usa SPS). */
  labelEn?: string;
  ready: boolean;
  /** Permiso requerido; con varios, basta tener uno. */
  permission?: string | string[];
  /** Fase del ERP en la que llega (se muestra en lugar de «Próximo»). */
  phase?: number;
  mobileLabel?: string;
  icon?: IconName;
  /** Texto corto para las tarjetas del panel de administración. */
  description?: string;
  descriptionEn?: string;
};

export type SpaceKey = "inicio" | "crm" | "whatsapp" | "erp" | "admin";

export type Space = {
  key: SpaceKey;
  label: string;
  title: string;
  titleEn?: string;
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
    titleEn: "CRM · Sales",
    icon: "crm",
    match: ["/crm/tablero", "/crm/leads", "/crm/deals", "/crm/seguimiento", "/crm/cuentas", "/crm/duplicados", "/crm/metas"],
    items: [
      { href: "/crm/tablero", label: "Tablero", labelEn: "Dashboard", ready: true, icon: "chart", mobileLabel: "Tablero", permission: "crm.config.manage" },
      { href: "/crm/leads", label: "Leads", ready: true, icon: "leads", mobileLabel: "Leads" },
      { href: "/crm/deals", label: "Deals", ready: true, icon: "deals", mobileLabel: "Deals" },
      { href: "/crm/seguimiento", label: "Agenda", labelEn: "Agenda", ready: true, icon: "follow", mobileLabel: "Agenda" },
      { href: "/crm/cuentas", label: "Cuentas y contactos", labelEn: "Accounts & contacts", ready: true, icon: "accounts", mobileLabel: "Cuentas" },
      { href: "/crm/metas", label: "Metas", labelEn: "Goals", ready: true, icon: "chart", permission: "crm.config.manage" },
      { href: "/crm/duplicados", label: "Duplicados", labelEn: "Duplicates", ready: true, icon: "users", permission: ["crm.accounts.update_all", "crm.deals.update_all"] },
      // Consulta de existencias con foto para vendedores: abre la ficha del producto (placas, apartados, precio).
      { href: "/erp/lists/productos?kind=existencia", label: "Existencias", labelEn: "Stock", ready: true, icon: "stock", mobileLabel: "Stock", permission: ["erp.inventory.read", "erp.catalog.read"] },
    ],
  },
  {
    // WhatsApp (ADR-078): Bandeja, solicitudes del bot y su configuración. Solo Administración y Marketing.
    key: "whatsapp",
    label: "WhatsApp",
    title: "WhatsApp",
    icon: "whatsapp",
    match: ["/whatsapp"],
    items: [
      { href: "/whatsapp", label: "Bandeja", labelEn: "Inbox", ready: true, icon: "whatsapp", mobileLabel: "Bandeja", permission: "crm.inbox.manage" },
      { href: "/whatsapp/solicitudes", label: "Solicitudes", labelEn: "Requests", ready: true, icon: "leads", mobileLabel: "Solicitudes", permission: "crm.whatsapp.manage" },
      { href: "/whatsapp/asistente", label: "Asistente IA", labelEn: "AI assistant", ready: true, icon: "automation", permission: "crm.whatsapp.manage" },
      { href: "/whatsapp/flujo", label: "Menú del bot", labelEn: "Bot menu", ready: true, icon: "lists", permission: "crm.whatsapp.manage" },
      { href: "/whatsapp/responsables", label: "Responsables", labelEn: "Owners", ready: true, icon: "users", permission: "crm.whatsapp.manage" },
      { href: "/whatsapp/plantillas", label: "Plantillas", labelEn: "Templates", ready: true, icon: "catalog", permission: "crm.whatsapp.manage" },
      { href: "/whatsapp/mensajes", label: "Mensajes y horario", labelEn: "Messages & hours", ready: true, icon: "follow", permission: "crm.whatsapp.manage" },
      { href: "/whatsapp/conexion", label: "Conexión", labelEn: "Connection", ready: true, icon: "transfer", permission: "crm.whatsapp.manage" },
    ],
  },
  {
    key: "erp",
    label: "ERP",
    title: "ERP · Operación",
    titleEn: "ERP · Operations",
    icon: "erp",
    match: ["/erp"],
    items: [
      // Los mismos ocho menús de Stone Profit, en su orden; el detalle de cada uno vive en `sps-nav.ts`.
      { href: "/erp", label: "Inicio del ERP", labelEn: "ERP Home", ready: true, icon: "erp", mobileLabel: "ERP" },
      { href: "/erp/setup", label: "Configuración", labelEn: "Setup", ready: true, icon: "admin" },
      { href: "/erp/lists", label: "Listas", labelEn: "Lists", ready: true, icon: "lists", mobileLabel: "Listas" },
      { href: "/erp/presales", label: "Preventa", labelEn: "Pre Sales", ready: true, icon: "deals" },
      { href: "/erp/purchases", label: "Compras", labelEn: "Purchases", ready: true, icon: "ship" },
      { href: "/erp/inventory", label: "Inventario", labelEn: "Inventory", ready: true, icon: "stock", mobileLabel: "Inventario" },
      { href: "/erp/sales", label: "Ventas", labelEn: "Sales", ready: true, icon: "orders", mobileLabel: "Ventas" },
      { href: "/erp/accounting", label: "Contabilidad", labelEn: "Accounting", ready: true, icon: "finance" },
      { href: "/erp/reports", label: "Reportes", labelEn: "Reports", ready: true, icon: "chart" },
    ],
  },
];

export const ADMIN_ITEMS: NavItem[] = [
  {
    href: "/admin/usuarios",
    label: "Usuarios y permisos",
    labelEn: "Users & permissions",
    ready: true,
    permission: "admin.users.read",
    icon: "users",
    description: "Alta de personas, roles, accesos y contraseñas temporales.",
    descriptionEn: "Add people, roles, access and temporary passwords.",
  },
  {
    href: "/admin/roles",
    label: "Roles y permisos",
    labelEn: "Roles & permissions",
    ready: true,
    permission: "admin.users.read",
    icon: "shield",
    description: "Qué puede ver y hacer cada rol: ventas, operaciones, compras, almacén y finanzas.",
    descriptionEn: "What each role can see and do: sales, operations, purchasing, warehouse and finance.",
  },
  {
    href: "/admin/catalogos",
    label: "Catálogos generales",
    labelEn: "General catalogs",
    ready: true,
    permission: ["erp.config.manage", "admin.config.manage", "finance.fx.manage"],
    icon: "catalog",
    description: "Monedas y tipo de cambio, unidades, condiciones de pago, impuestos, folios y motivos de ajuste.",
    descriptionEn: "Currencies and exchange rates, units, payment terms, taxes, folios and adjustment reasons.",
  },
  {
    href: "/admin/notificaciones",
    label: "Avisos",
    labelEn: "Notifications",
    ready: true,
    permission: "admin.users.manage",
    icon: "follow",
    description: "Qué avisos se mandan por correo y qué sonido tiene cada uno en la app.",
    descriptionEn: "Which notifications are emailed and which sound each one plays in the app.",
  },
  {
    href: "/admin/equipos",
    label: "Equipos",
    labelEn: "Teams",
    ready: true,
    permission: "crm.config.manage",
    icon: "accounts",
    description: "Vendedores y otros equipos para filtros y automatizaciones.",
    descriptionEn: "Salespeople and other teams for filters and automations.",
  },
  {
    href: "/admin/automatizaciones",
    label: "Automatizaciones",
    labelEn: "Automations",
    ready: true,
    permission: "crm.config.manage",
    icon: "automation",
    description: "Reglas «cuando… entonces…» para Leads y Deals, con historial.",
    descriptionEn: "“When… then…” rules for Leads and Deals, with history.",
  },
  {
    href: "/admin/crm",
    label: "Listas del CRM",
    labelEn: "CRM lists",
    ready: true,
    permission: "crm.config.manage",
    icon: "lists",
    description: "Orígenes, tipos de cliente, motivos y demás opciones.",
    descriptionEn: "Sources, client types, reasons and other options.",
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
  const whatsapp = perms.has("crm.inbox.manage") || perms.has("crm.whatsapp.manage");
  // Con el ERP apagado se ocultan también sus catálogos en Administración.
  const allowItem = (i: NavItem) => (ERP_ENABLED || i.href !== "/admin/catalogos") && (sysAdmin || has(i.permission));
  return {
    crm: sysAdmin || crm,
    whatsapp: sysAdmin || whatsapp,
    erp: ERP_ENABLED && (sysAdmin || erp),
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
