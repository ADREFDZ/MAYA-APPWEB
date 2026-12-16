/**
 * Pestañas de cada pantalla del ERP (ADR-036). Como en SPS, al entrar a una pantalla solo se ve lo de esa
 * pantalla: el menú lateral muestra SUS pestañas, nunca las de otras secciones. Las secciones se cambian en la
 * barra superior. `params` = parámetros de la dirección que distinguen una pestaña de otra en la misma ruta.
 */
import type { Localized } from "@/lib/i18n";

export type ScreenTab = Localized & { href?: string; permission?: string | string[]; phase?: number };
export type ErpScreen = Localized & { key: string; prefixes: string[]; params: string[]; tabs: ScreenTab[] };

const CATALOG = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];
const STOCK = ["erp.inventory.read", "erp.inventory.manage"];
const QUOTES = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"];
const ORDERS = [...QUOTES, "finance.receivables.manage"];
const PURCH = ["erp.purchasing.read", "erp.purchasing.manage", "erp.purchasing.approve", "erp.landed_cost.manage", "erp.inventory.manage"];

export const ERP_SCREENS: ErpScreen[] = [
  {
    key: "pagos_proveedores", es: "Pagos a proveedores", en: "Supplier Payments", prefixes: ["/erp/accounting/pagos-proveedores"], params: ["filtro"],
    tabs: [
      { es: "Pagos", en: "Payments", href: "/erp/accounting/pagos-proveedores", permission: ["finance.payables.manage", "finance.read", ...PURCH] },
      { es: "Anticipos por aplicar", en: "Unapplied Prepayments", href: "/erp/accounting/pagos-proveedores?filtro=anticipos", permission: ["finance.payables.manage", "finance.read", ...PURCH] },
      { es: "Nuevo pago", en: "New Payment", href: "/erp/accounting/pagos-proveedores/nuevo", permission: "finance.payables.manage" },
      { es: "Facturas y packing lists", en: "Supplier Invoices", href: "/erp/purchases/sipl", permission: PURCH },
      { es: "Facturas de fletes y gastos", en: "Freight Bills", href: "/erp/purchases/gastos", permission: [...PURCH, "finance.payables.manage", "finance.read"] },
    ],
  },
  {
    key: "contabilidad", es: "Contabilidad general", en: "General Ledger", prefixes: ["/erp/accounting/"], params: ["mes"],
    tabs: [
      { es: "Pólizas", en: "Journal Entries", href: "/erp/accounting/polizas", permission: "finance.accounting.read" },
      { es: "Catálogo de cuentas", en: "Chart of Accounts", href: "/erp/accounting/cuentas", permission: "finance.accounting.read" },
      { es: "Reglas de póliza", en: "Posting Rules", href: "/erp/accounting/reglas", permission: "finance.accounting.read" },
      { es: "Periodos y cierre", en: "Period Close", href: "/erp/accounting/periodos", permission: "finance.accounting.read" },
      { es: "Exportar a CONTPAQi", en: "Export to CONTPAQi", phase: 5 },
    ],
  },
  {
    key: "productos", es: "Productos", en: "Products", prefixes: ["/erp/lists/productos"], params: ["kind", "nuevo"],
    tabs: [
      { es: "Resumen de productos", en: "Products Master List", href: "/erp/lists/productos/resumen", permission: CATALOG },
      { es: "Todos", en: "All", href: "/erp/lists/productos", permission: CATALOG },
      { es: "Nuevo producto", en: "New Product", href: "/erp/lists/productos?nuevo=1", permission: "erp.catalog.manage" },
      { es: "Stock", en: "Stock Products", href: "/erp/lists/productos?kind=existencia", permission: CATALOG },
      { es: "Sobre pedido", en: "Non Stock Products", href: "/erp/lists/productos?kind=sobre_pedido", permission: CATALOG },
      { es: "Insumos", en: "Supplies", href: "/erp/lists/productos?kind=insumo", permission: CATALOG },
      { es: "Lista de precios", en: "Price List", href: "/erp/lists/productos/precios", permission: ["erp.catalog.read", "erp.catalog.manage"] },
      { es: "Precios por cliente", en: "Customer Price List", href: "/erp/lists/productos/precios-cliente", permission: ["erp.catalog.read", "erp.catalog.manage"] },
      { es: "Importar desde SPS", en: "Import from SPS", href: "/erp/lists/productos/importar", permission: "erp.catalog.manage" },
    ],
  },
  {
    key: "inventario", es: "Inventario", en: "Inventory", prefixes: ["/erp/inventory/"], params: ["filtro", "vista"],
    tabs: [
      { es: "Búsqueda de inventario", en: "Current Inventory Search", href: "/erp/inventory/busqueda", permission: STOCK },
      { es: "Lista de placas", en: "Slab List", href: "/erp/inventory/busqueda?vista=placas", permission: STOCK },
      { es: "En tránsito", en: "In Transit", href: "/erp/inventory/busqueda?filtro=transito", permission: STOCK },
      { es: "Apartados", en: "Holds", href: "/erp/inventory/apartados", permission: [...STOCK, "erp.holds.manage"] },
      { es: "Ajustes", en: "Adjustments", href: "/erp/inventory/ajustes", permission: [...STOCK, "erp.inventory.adjust", "erp.inventory.approve"] },
      { es: "Conteo físico", en: "Physical Count", href: "/erp/inventory/conteo", permission: [...STOCK, "erp.inventory.adjust", "erp.inventory.approve"] },
      { es: "Antigüedad", en: "Inventory Aging", href: "/erp/inventory/antiguedad", permission: STOCK },
      { es: "Bitácora de movimientos", en: "Inventory Walkthrough", href: "/erp/inventory/bitacora", permission: STOCK },
      { es: "Importar desde SPS", en: "Import from SPS", href: "/erp/inventory/importar", permission: "erp.inventory.manage" },
    ],
  },
  {
    key: "cotizaciones", es: "Cotizaciones", en: "Quotes", prefixes: ["/erp/sales/cotizaciones"], params: ["estado", "mias"],
    tabs: [
      { es: "Todas", en: "All", href: "/erp/sales/cotizaciones", permission: QUOTES },
      { es: "Mis cotizaciones", en: "My Quotes", href: "/erp/sales/cotizaciones?mias=1", permission: QUOTES },
      { es: "Descuento por aprobar", en: "Pending approval", href: "/erp/sales/cotizaciones?estado=por_aprobar", permission: QUOTES },
      { es: "Deals (CRM)", en: "Deals (CRM)", href: "/crm/deals", permission: ["crm.deals.read", "crm.deals.read_own"] },
    ],
  },
  {
    key: "pedidos", es: "Pedidos de venta", en: "Sale Orders", prefixes: ["/erp/sales/pedidos"], params: ["estado", "mias"],
    tabs: [
      { es: "Pedidos de venta", en: "Sale Order", href: "/erp/sales/pedidos", permission: ORDERS },
      { es: "Mis pedidos", en: "My Sale Order", href: "/erp/sales/pedidos?mias=1", permission: ORDERS },
      { es: "Nuevo (desde cotización)", en: "New Sale Order", href: "/erp/sales/cotizaciones", permission: QUOTES },
      { es: "Abiertos", en: "Open SOs", href: "/erp/sales/pedidos?estado=abiertos", permission: ORDERS },
      { es: "Cerrados", en: "Closed SOs", href: "/erp/sales/pedidos?estado=cerrados", permission: ORDERS },
      { es: "Cancelados", en: "Voided SOs", href: "/erp/sales/pedidos?estado=cancelados", permission: ORDERS },
      { es: "Apartados", en: "Holds", href: "/erp/inventory/apartados", permission: ["erp.inventory.read", "erp.inventory.manage", "erp.holds.manage"] },
    ],
  },
  {
    key: "remisiones", es: "Remisiones", en: "Delivery Slips", prefixes: ["/erp/sales/remisiones"], params: ["estado"],
    tabs: [
      { es: "Por surtir", en: "Pick Tickets", href: "/erp/sales/remisiones?estado=por_surtir", permission: [...ORDERS, "erp.deliveries.manage"] },
      { es: "Listas para salir", en: "Ready to ship", href: "/erp/sales/remisiones?estado=surtida", permission: [...ORDERS, "erp.deliveries.manage"] },
      { es: "Entregadas", en: "Fulfilled", href: "/erp/sales/remisiones?estado=entregada", permission: [...ORDERS, "erp.deliveries.manage"] },
      { es: "Todas", en: "All Delivery Slips", href: "/erp/sales/remisiones", permission: [...ORDERS, "erp.deliveries.manage"] },
      { es: "Pedidos abiertos", en: "Open SOs", href: "/erp/sales/pedidos?estado=abiertos", permission: ORDERS },
    ],
  },
  {
    key: "clientes", es: "Clientes", en: "Customers", prefixes: ["/erp/lists/clientes"], params: [],
    tabs: [
      { es: "Clientes", en: "Customers", href: "/erp/lists/clientes", permission: ["crm.accounts.read_all", "crm.accounts.read_own"] },
      { es: "Nuevo cliente", en: "New Customer", href: "/erp/lists/clientes/nueva", permission: "crm.accounts.create" },
      { es: "Precios por cliente", en: "Customer Price List", href: "/erp/lists/productos/precios-cliente", permission: ["erp.catalog.read", "erp.catalog.manage"] },
      { es: "Solicitudes de cambio", en: "Profile Change Requests" },
      { es: "Catálogo del cliente", en: "Customer Catalog" },
    ],
  },
  {
    key: "ordenes_compra", es: "Órdenes de compra", en: "Purchase Orders", prefixes: ["/erp/purchases/ordenes"], params: ["estado"],
    tabs: [
      { es: "Órdenes de compra", en: "Purchase Orders", href: "/erp/purchases/ordenes", permission: PURCH },
      { es: "Nueva OC", en: "New Purchase Order", href: "/erp/purchases/ordenes/nueva", permission: "erp.purchasing.manage" },
      { es: "Abiertas", en: "Open POs", href: "/erp/purchases/ordenes?estado=abiertas", permission: PURCH },
      { es: "En borrador", en: "Draft POs", href: "/erp/purchases/ordenes?estado=borrador", permission: PURCH },
      { es: "Por autorizar", en: "Pending Approval", href: "/erp/purchases/ordenes?estado=por_autorizar", permission: PURCH },
      { es: "Cerradas", en: "Closed POs", href: "/erp/purchases/ordenes?estado=cerradas", permission: PURCH },
      { es: "Solicitudes de compra", en: "Pre-Purchase Requests" },
      { es: "Facturas y packing lists", en: "Supplier Invoices", href: "/erp/purchases/sipl", permission: PURCH },
    ],
  },
  {
    key: "sipl", es: "Facturas y packing lists", en: "Supplier Invoices / Packing Lists", prefixes: ["/erp/purchases/sipl"], params: ["estado"],
    tabs: [
      { es: "Todas", en: "All", href: "/erp/purchases/sipl", permission: PURCH },
      { es: "Sin recibir", en: "Not Received", href: "/erp/purchases/sipl?estado=transito", permission: PURCH },
      { es: "Recibidas", en: "Received", href: "/erp/purchases/sipl?estado=recibidas", permission: PURCH },
      { es: "Facturas de fletes", en: "Freight Bills", href: "/erp/purchases/gastos", permission: PURCH },
      { es: "Inventario en tránsito", en: "Inventory Not Received", href: "/erp/inventory/busqueda?filtro=transito", permission: ["erp.inventory.read", "erp.inventory.manage"] },
      { es: "Órdenes de compra", en: "Purchase Orders", href: "/erp/purchases/ordenes", permission: PURCH },
    ],
  },
  {
    key: "gastos", es: "Facturas de fletes", en: "Freight Bills", prefixes: ["/erp/purchases/gastos"], params: [],
    tabs: [
      { es: "Facturas de fletes", en: "Freight Bills", href: "/erp/purchases/gastos", permission: [...PURCH, "finance.payables.manage", "finance.read"] },
      { es: "Nueva factura", en: "New Bill", href: "/erp/purchases/gastos/nueva", permission: ["erp.landed_cost.manage", "erp.purchasing.manage", "finance.payables.manage"] },
      { es: "Proveedores de fletes", en: "Freight Vendors", href: "/erp/purchases/proveedores?tipo=servicios", permission: PURCH },
      { es: "Facturas y packing lists", en: "Supplier Invoices", href: "/erp/purchases/sipl", permission: PURCH },
    ],
  },
  {
    key: "proveedores", es: "Proveedores", en: "Suppliers", prefixes: ["/erp/purchases/proveedores"], params: ["tipo"],
    tabs: [
      { es: "Todos", en: "All", href: "/erp/purchases/proveedores", permission: PURCH },
      { es: "De inventario", en: "Inventory Suppliers", href: "/erp/purchases/proveedores?tipo=mercancia", permission: PURCH },
      { es: "De gastos", en: "Vendors", href: "/erp/purchases/proveedores?tipo=servicios", permission: PURCH },
    ],
  },
  {
    key: "ubicaciones", es: "Ubicaciones", en: "Locations", prefixes: ["/erp/setup/ubicaciones"], params: ["nueva"],
    tabs: [
      { es: "Ubicaciones", en: "Locations", href: "/erp/setup/ubicaciones" },
      { es: "Nueva ubicación", en: "New Location", href: "/erp/setup/ubicaciones?nueva=1", permission: ["erp.config.manage", "admin.config.manage"] },
      { es: "Regiones", en: "Regions" },
    ],
  },
];

export function findScreen(pathname: string): ErpScreen | undefined {
  return ERP_SCREENS.find((s) => s.prefixes.some((p) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`))));
}

/** Pestaña activa: misma ruta y mismos valores en los parámetros que distinguen pestañas. */
export function isTabActive(screen: ErpScreen, tab: ScreenTab, pathname: string, search: URLSearchParams): boolean {
  if (!tab.href) return false;
  const url = new URL(tab.href, "http://x");
  if (url.pathname !== pathname) return false;
  return screen.params.every((k) => (url.searchParams.get(k) ?? "") === (search.get(k) ?? ""));
}

/** Cambia un parámetro de la dirección sin recargar (para que el menú lateral siga a los filtros de la pantalla). */
export function setUrlParam(key: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(null, "", url.pathname + (url.search ? url.search : ""));
}
