/**
 * Menú del ERP por área de trabajo (ADR-089, sustituye el menú copiado de SPS de ADR-034):
 * Ventas, Inventario, Compras, Finanzas y Catálogos. Cada pantalla aparece UNA sola vez; los filtros de una lista
 * (abiertos, míos, por autorizar…) viven dentro de su pantalla; lo que aún no existe no se lista (se consulta en
 * «Avance del ERP»). Configuración no está en el menú: se abre con el engranaje y solo se muestra estando en ella.
 * Las direcciones no cambian (ADR-040): /erp/<menú SPS>/…; el área sale del enlace, no del prefijo de la ruta.
 */
import type { Localized } from "@/lib/i18n";
import type { IconName } from "./navigation";

export type ErpLink = Localized & { href: string; permission?: string | string[]; icon?: IconName; description?: Localized };
export type ErpArea = Localized & { key: AreaKey; icon: IconName; links: ErpLink[] };
export type AreaKey = "ventas" | "inventario" | "compras" | "finanzas" | "catalogos" | "configuracion";

const CATALOG = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];
const PRICES = ["erp.catalog.read", "erp.catalog.manage"];
const STOCK = ["erp.inventory.read", "erp.inventory.manage"];
const CONFIG = ["erp.config.manage", "admin.config.manage"];
const QUOTES = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"];
const ORDERS = [...QUOTES, "finance.receivables.manage"];
const DELIVERIES = [...ORDERS, "erp.deliveries.manage"];
const HOLDS = [...STOCK, "erp.holds.manage"];
const ADJUST = [...STOCK, "erp.inventory.adjust", "erp.inventory.approve"];
const PURCH = ["erp.purchasing.read", "erp.purchasing.manage", "erp.purchasing.approve", "erp.landed_cost.manage", "erp.inventory.manage"];
const PAYABLES = ["finance.payables.manage", "finance.read", ...PURCH];
const LEDGER = "finance.accounting.read";

export const ERP_AREAS: ErpArea[] = [
  {
    key: "ventas", es: "Ventas", en: "Sales", icon: "orders",
    links: [
      { es: "Cotizaciones", en: "Quotes", href: "/erp/sales/cotizaciones", permission: QUOTES },
      { es: "Pedidos de venta", en: "Sale Orders", href: "/erp/sales/pedidos", permission: ORDERS },
      { es: "Remisiones", en: "Delivery Slips", href: "/erp/sales/remisiones", permission: DELIVERIES },
      { es: "Apartados", en: "Holds", href: "/erp/inventory/apartados", permission: HOLDS },
    ],
  },
  {
    key: "inventario", es: "Inventario", en: "Inventory", icon: "stock",
    links: [
      { es: "Resumen", en: "Overview", href: "/erp/inventory", permission: STOCK },
      { es: "Búsqueda de inventario", en: "Inventory Search", href: "/erp/inventory/busqueda", permission: STOCK },
      { es: "Bitácora de movimientos", en: "Inventory Walkthrough", href: "/erp/inventory/bitacora", permission: STOCK },
      { es: "Ajustes", en: "Adjustments", href: "/erp/inventory/ajustes", permission: ADJUST },
      { es: "Conteo físico", en: "Physical Count", href: "/erp/inventory/conteo", permission: ADJUST },
      { es: "Antigüedad", en: "Inventory Aging", href: "/erp/inventory/antiguedad", permission: STOCK },
    ],
  },
  {
    key: "compras", es: "Compras", en: "Purchasing", icon: "ship",
    links: [
      { es: "Requisiciones", en: "Requisitions", href: "/erp/purchases/requisiciones", permission: PURCH },
      { es: "Proveedores por WhatsApp", en: "WhatsApp Supplier Leads", href: "/erp/purchases/solicitudes-proveedores", permission: "erp.purchasing.manage" },
      { es: "Órdenes de compra", en: "Purchase Orders", href: "/erp/purchases/ordenes", permission: PURCH },
      { es: "Facturas y packing lists", en: "Supplier Invoices", href: "/erp/purchases/sipl", permission: PURCH },
      { es: "Facturas de fletes", en: "Freight Bills", href: "/erp/purchases/gastos", permission: [...PURCH, "finance.payables.manage", "finance.read"] },
    ],
  },
  {
    key: "finanzas", es: "Finanzas", en: "Finance", icon: "finance",
    links: [
      { es: "Pagos a proveedores", en: "Supplier Payments", href: "/erp/accounting/pagos-proveedores", permission: PAYABLES },
      { es: "Cuentas bancarias", en: "Bank Accounts", href: "/erp/setup/cuentas-bancarias", permission: [...CONFIG, "finance.payables.manage", "finance.read"] },
      { es: "Pólizas", en: "Journal Entries", href: "/erp/accounting/polizas", permission: LEDGER },
      { es: "Catálogo de cuentas", en: "Chart of Accounts", href: "/erp/accounting/cuentas", permission: LEDGER },
      { es: "Reglas de póliza", en: "Posting Rules", href: "/erp/accounting/reglas", permission: LEDGER },
      { es: "Periodos y cierre", en: "Period Close", href: "/erp/accounting/periodos", permission: LEDGER },
    ],
  },
  {
    key: "catalogos", es: "Catálogos", en: "Catalogs", icon: "catalog",
    links: [
      { es: "Productos", en: "Products", href: "/erp/lists/productos", permission: CATALOG },
      { es: "Lista de precios", en: "Price List", href: "/erp/lists/productos/precios", permission: PRICES },
      { es: "Precios por cliente", en: "Customer Prices", href: "/erp/lists/productos/precios-cliente", permission: PRICES },
      { es: "Clientes", en: "Customers", href: "/erp/lists/clientes" },
      { es: "Proveedores", en: "Suppliers", href: "/erp/purchases/proveedores", permission: PURCH },
    ],
  },
];

/** Configuración del ERP: se abre desde el engranaje (/erp/setup) y su menú solo aparece estando dentro. */
export const ERP_CONFIG: ErpArea = {
  key: "configuracion", es: "Configuración", en: "Setup", icon: "admin",
  links: [
    { es: "Ubicaciones", en: "Locations", href: "/erp/setup/ubicaciones", description: { es: "Bodegas y showroom donde vive el inventario.", en: "Warehouses and showroom where inventory lives." }, icon: "location", permission: CONFIG },
    { es: "Reglas de recepción", en: "Receiving Rules", href: "/erp/setup/recepcion", description: { es: "Qué se revisa al recibir material y quién lo aprueba.", en: "What is checked when material arrives and who approves it." }, icon: "ship", permission: CONFIG },
    { es: "Documentos impresos", en: "Printed Documents", href: "/erp/setup/documentos", description: { es: "Datos y condiciones de cotizaciones, pedidos y remisiones impresas.", en: "Details and terms on printed quotes, orders and slips." }, icon: "invoice", permission: CONFIG },
    { es: "Compras: autorización y gastos", en: "Purchasing Setup", href: "/erp/setup/compras", description: { es: "Quién autoriza órdenes de compra y cómo se reparten los gastos.", en: "Who approves purchase orders and how costs are allocated." }, icon: "orders", permission: [...CONFIG, "erp.purchasing.approve", "erp.landed_cost.manage"] },
    { es: "Avance del ERP", en: "ERP Progress", href: "/erp/setup/avance", description: { es: "Qué módulos del ERP están listos, en pruebas o por venir.", en: "Which ERP modules are ready, in testing or coming." }, icon: "progress", permission: CONFIG },
    { es: "Importar productos de SPS", en: "Import Products from SPS", href: "/erp/lists/productos/importar", description: { es: "Cargar el catálogo de productos exportado de Stone Profit.", en: "Load the product catalog exported from Stone Profit." }, icon: "transfer", permission: "erp.catalog.manage" },
    { es: "Importar inventario de SPS", en: "Import Inventory from SPS", href: "/erp/inventory/importar", description: { es: "Cargar las placas y existencias exportadas de Stone Profit.", en: "Load slabs and stock exported from Stone Profit." }, icon: "transfer", permission: "erp.inventory.manage" },
  ],
};

export const ERP_CONFIG_HOME = "/erp/setup";
export const ERP_CONFIG_PERMISSION = [...CONFIG, "admin.users.read", "erp.catalog.manage", "erp.inventory.manage"];
export const ERP_PROGRESS = { href: "/erp/setup/avance", permission: CONFIG };

const pathOf = (href: string) => href.split("?")[0];
const under = (pathname: string, href: string) => pathname === pathOf(href) || pathname.startsWith(`${pathOf(href)}/`);

/**
 * Área del menú a la que pertenece una dirección: la del enlace que más se le parece (prefijo más largo).
 * Así /erp/inventory/apartados es de Ventas y /erp/setup/cuentas-bancarias de Finanzas. Lo que queda bajo
 * /erp/setup sin enlace propio es de Configuración.
 */
export function areaOf(pathname: string): ErpArea | undefined {
  let best: { area: ErpArea; len: number } | undefined;
  for (const area of [...ERP_AREAS, ERP_CONFIG]) {
    for (const l of area.links) {
      const len = pathOf(l.href).length;
      if (under(pathname, l.href) && (!best || len > best.len)) best = { area, len };
    }
  }
  if (best) return best.area;
  if (under(pathname, ERP_CONFIG_HOME)) return ERP_CONFIG;
  return undefined;
}

/** Todas las rutas del menú (con Configuración), para no repetir como pestaña una pantalla que ya es enlace. */
export const ALL_ERP_LINKS = [...ERP_AREAS, ERP_CONFIG].flatMap((a) => a.links.map((l) => l.href));
