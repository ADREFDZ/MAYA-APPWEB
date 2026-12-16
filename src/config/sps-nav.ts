/**
 * Menús del ERP con la misma estructura que Stone Profit (recorrido en solo lectura, 12 nov 2026 — ADR-034):
 * ocho menús, cada uno con su «Home» y sus accesos en el mismo orden. `href` = ya existe en MAYA Systems;
 * sin `href` = todavía no (se muestra «Próximamente» o la fase en la que llega). `crm` = atajo a una pantalla del CRM.
 */
import type { Localized } from "@/lib/i18n";
import type { IconName } from "./navigation";

export type SpsLink = Localized & { href?: string; phase?: number; permission?: string | string[]; crm?: boolean };
export type SpsGroup = Localized & { links: SpsLink[] };
export type SectionKey = "setup" | "lists" | "presales" | "purchases" | "inventory" | "sales" | "accounting" | "reports";
export type SpsSection = Localized & { key: SectionKey; icon: IconName; match: string[]; groups: SpsGroup[] };

const CATALOG = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];
const STOCK = ["erp.inventory.read", "erp.inventory.manage"];
const CONFIG = ["erp.config.manage", "admin.config.manage"];
const QUOTES = ["erp.orders.read", "erp.orders.manage", "crm.deals.read", "crm.deals.read_own"];
const ORDERS = [...QUOTES, "finance.receivables.manage"];
const DELIVERIES = [...ORDERS, "erp.deliveries.manage"];
const HOLDS = ["erp.inventory.read", "erp.inventory.manage", "erp.holds.manage"];
const ADJUST = ["erp.inventory.read", "erp.inventory.manage", "erp.inventory.adjust", "erp.inventory.approve"];
const PURCH = ["erp.purchasing.read", "erp.purchasing.manage", "erp.purchasing.approve", "erp.landed_cost.manage", "erp.inventory.manage"];

export const SPS_SECTIONS: SpsSection[] = [
  {
    key: "setup", es: "Configuración", en: "Setup", icon: "admin", match: [],
    groups: [
      {
        es: "Sistema", en: "System",
        links: [
          { es: "Ubicaciones", en: "Locations", href: "/erp/setup/ubicaciones", permission: CONFIG },
          { es: "Reglas de recepción", en: "Receiving Rules", href: "/erp/setup/recepcion", permission: CONFIG },
          { es: "Documentos impresos", en: "Printed Documents", href: "/erp/setup/documentos", permission: CONFIG },
          { es: "Cuentas bancarias", en: "Bank Accounts", href: "/erp/setup/cuentas-bancarias", permission: CONFIG },
          { es: "Compras: autorización y gastos", en: "Purchasing Setup", href: "/erp/setup/compras", permission: [...CONFIG, "erp.purchasing.approve", "erp.landed_cost.manage"] },
          { es: "Usuarios", en: "User Admin", href: "/erp/setup/usuarios", permission: "admin.users.read" },
          { es: "Roles y permisos", en: "Roles & Permissions", href: "/erp/setup/roles", permission: "admin.users.read" },
          { es: "Herramientas de administración", en: "Admin Tools", href: "/erp/setup/avance", permission: CONFIG },
        ],
      },
      {
        es: "Migración", en: "Migration",
        links: [
          { es: "Resumen de migración", en: "Migration Summary", href: "/erp/setup/avance", permission: CONFIG },
          { es: "Importar productos de SPS", en: "Initial Data Migration · Products", href: "/erp/lists/productos/importar", permission: "erp.catalog.manage" },
          { es: "Importar inventario de SPS", en: "Initial Data Migration · Inventory", href: "/erp/inventory/importar", permission: "erp.inventory.manage" },
        ],
      },
    ],
  },
  {
    key: "lists", es: "Listas", en: "Lists", icon: "lists", match: [],
    groups: [
      {
        es: "Artículos", en: "Items",
        links: [
          { es: "Stock", en: "Stock", href: "/erp/lists/productos?kind=existencia", permission: CATALOG },
          { es: "Sobre pedido", en: "Non Stock", href: "/erp/lists/productos?kind=sobre_pedido", permission: CATALOG },
          { es: "Muestras e insumos", en: "Samples/Supplies", href: "/erp/lists/productos?kind=insumo", permission: CATALOG },
          { es: "Lista de precios", en: "Price List", href: "/erp/lists/productos/precios", permission: CATALOG },
          { es: "Precios por cliente", en: "Cust Price List", href: "/erp/lists/productos/precios-cliente", permission: CATALOG },
          { es: "Servicios", en: "Services", phase: 2 },
        ],
      },
      {
        es: "Terceros", en: "Parties",
        links: [
          { es: "Clientes", en: "Customers", href: "/erp/lists/clientes" },
          { es: "Proveedores de inventario", en: "Suppliers", href: "/erp/purchases/proveedores?tipo=mercancia", permission: PURCH },
          { es: "Proveedores de gastos", en: "Vendors", href: "/erp/purchases/proveedores?tipo=servicios", permission: PURCH },
          { es: "Asociados", en: "Associates", phase: 2 },
        ],
      },
      {
        es: "Empresa", en: "Company",
        links: [
          { es: "Ubicaciones", en: "Locations", href: "/erp/setup/ubicaciones", permission: CONFIG },
          { es: "Empleados", en: "Employees", href: "/erp/setup/usuarios", permission: "admin.users.read" },
          { es: "Recursos", en: "Resources" },
          { es: "Consignación", en: "Consignment" },
        ],
      },
      {
        es: "Contabilidad", en: "Accounting",
        links: [
          { es: "Catálogo de cuentas", en: "Chart of Accounts", href: "/erp/accounting/cuentas", permission: "finance.accounting.read" },
          { es: "Impuestos", en: "Tax Codes", phase: 5 },
          { es: "Autoridades fiscales", en: "Tax Authorities", phase: 5 },
        ],
      },
    ],
  },
  {
    key: "presales", es: "Preventa", en: "Pre Sales", icon: "deals", match: [],
    groups: [
      {
        es: "Listas", en: "Lists",
        links: [
          { es: "Asociados", en: "Associates", phase: 2 },
          { es: "Clientes", en: "Customers", href: "/erp/lists/clientes" },
          { es: "Contactos", en: "Contacts", href: "/crm/cuentas", crm: true },
          { es: "Productos", en: "Products", href: "/erp/lists/productos", permission: CATALOG },
          { es: "Servicios", en: "Services", phase: 2 },
        ],
      },
      {
        es: "Flujo de preventa", en: "Pre-sales flow",
        links: [
          { es: "Leads", en: "Leads", href: "/crm/leads", crm: true },
          { es: "Oportunidades (Deals)", en: "Opportunity", href: "/crm/deals", crm: true },
          { es: "Cotizaciones", en: "Quotes", href: "/erp/sales/cotizaciones", permission: QUOTES },
          { es: "Pedidos de venta", en: "Sale Order", href: "/erp/sales/pedidos", permission: ORDERS },
        ],
      },
      {
        es: "Seguimiento", en: "Follow-up",
        links: [
          { es: "Seguimiento por etapa", en: "Quote Follow-Up: Stage", href: "/crm/seguimiento", crm: true },
          { es: "Seguimiento por %", en: "Follow-Up: %", phase: 2 },
          { es: "Mis eventos", en: "My Events" },
          { es: "Mi calendario", en: "My Event Calendar" },
          { es: "Cierre de cotizaciones por lote", en: "Batch Quote Close", phase: 2 },
        ],
      },
      {
        es: "Indicadores", en: "Indicators",
        links: [
          { es: "Tamaño promedio de oportunidad", en: "Avg Opportunity Size", phase: 5 },
          { es: "Pipeline de ventas", en: "Sales Pipeline", href: "/crm/deals", crm: true },
        ],
      },
    ],
  },
  {
    key: "purchases", es: "Compras", en: "Purchases", icon: "ship", match: [],
    groups: [
      {
        es: "Antes de comprar", en: "Pre-purchase",
        links: [
          { es: "Requisiciones", en: "Purchase Requisitions", href: "/erp/purchases/requisiciones", permission: PURCH },
          { es: "Por asignar", en: "To be Allocated", phase: 3 },
          { es: "Proveedores por WhatsApp", en: "WhatsApp Supplier Leads", href: "/erp/purchases/solicitudes-proveedores", permission: "erp.purchasing.manage" },
        ],
      },
      {
        es: "Órdenes de compra", en: "POs",
        links: [
          { es: "Todas las OC", en: "All POs", href: "/erp/purchases/ordenes", permission: PURCH },
          { es: "Nueva OC", en: "New Purchase Order", href: "/erp/purchases/ordenes/nueva", permission: "erp.purchasing.manage" },
          { es: "OC abiertas", en: "Open POs", href: "/erp/purchases/ordenes?estado=abiertas", permission: PURCH },
          { es: "OC en borrador", en: "Draft POs", href: "/erp/purchases/ordenes?estado=borrador", permission: PURCH },
          { es: "OC por autorizar", en: "POs Pending Approval", href: "/erp/purchases/ordenes?estado=por_autorizar", permission: PURCH },
          { es: "Cierre de OC por lote", en: "Batch PO Close", phase: 3 },
        ],
      },
      {
        es: "Facturas de proveedor y packing lists (SIPL)", en: "Supplier Invoices / Packing Lists",
        links: [
          { es: "Todas las SIPL", en: "All Supplier Invoices / Packing Lists", href: "/erp/purchases/sipl", permission: PURCH },
          { es: "SIPL sin recibir", en: "Not Received", href: "/erp/purchases/sipl?estado=transito", permission: PURCH },
          { es: "Inventario en tránsito", en: "Inventory Not Received", href: "/erp/inventory/busqueda?filtro=transito", permission: STOCK },
          { es: "Calendario de llegadas", en: "Calendar", phase: 3 },
          { es: "Devoluciones a proveedor", en: "Inventory Returns", phase: 3 },
        ],
      },
      {
        es: "Fletes", en: "Freight",
        links: [
          { es: "OC de fletes", en: "Freight POs", phase: 3 },
          { es: "Facturas de fletes", en: "Freight Bills", href: "/erp/purchases/gastos", permission: [...PURCH, "finance.payables.manage", "finance.read"] },
          { es: "Proveedores de fletes", en: "Freight Vendors", href: "/erp/purchases/proveedores?tipo=servicios", permission: PURCH },
        ],
      },
      {
        es: "Listas", en: "Lists",
        links: [
          { es: "Proveedores", en: "Suppliers", href: "/erp/purchases/proveedores", permission: PURCH },
          { es: "Productos", en: "Products", href: "/erp/lists/productos", permission: CATALOG },
        ],
      },
    ],
  },
  {
    key: "inventory", es: "Inventario", en: "Inventory", icon: "stock", match: [],
    groups: [
      {
        es: "Productos", en: "Products",
        links: [
          { es: "Stock", en: "Stock", href: "/erp/lists/productos?kind=existencia", permission: CATALOG },
          { es: "Sobre pedido", en: "Non Stock", href: "/erp/lists/productos?kind=sobre_pedido", permission: CATALOG },
          { es: "Lista de precios", en: "Price List", href: "/erp/lists/productos/precios", permission: CATALOG },
          { es: "Precios por cliente", en: "Customer Prices", href: "/erp/lists/productos/precios-cliente", permission: CATALOG },
        ],
      },
      {
        es: "Inventario", en: "Inventory",
        links: [
          { es: "Búsqueda de inventario", en: "Current Inventory Search", href: "/erp/inventory/busqueda", permission: STOCK },
          { es: "Bitácora de movimientos", en: "Inventory Walkthrough", href: "/erp/inventory/bitacora", permission: STOCK },
          { es: "Inventario en tránsito", en: "Inventory in Transit", href: "/erp/inventory/busqueda?filtro=transito", permission: STOCK },
          { es: "Lista de placas", en: "Slab List", href: "/erp/inventory/busqueda?vista=placas", permission: STOCK },
          { es: "Antigüedad de inventario", en: "Inventory Aging", href: "/erp/inventory/antiguedad", permission: STOCK },
        ],
      },
      {
        es: "Apartados y pedidos", en: "Holds & SOs",
        links: [
          { es: "Apartados", en: "Holds", href: "/erp/inventory/apartados", permission: HOLDS },
          { es: "En pedido", en: "SOs", href: "/erp/sales/pedidos?estado=abiertos", permission: ORDERS },
        ],
      },
      {
        es: "Traspasos", en: "Transfers",
        links: [
          { es: "Traspasos", en: "Transfers" },
          { es: "Por traspasar", en: "To Be Transferred" },
        ],
      },
      {
        es: "Ajustes y conteos", en: "Adjustments & counts",
        links: [
          { es: "Ajustes de inventario", en: "Inventory Adjustments", href: "/erp/inventory/ajustes", permission: ADJUST },
          { es: "Conteo físico", en: "Physical Count", href: "/erp/inventory/conteo", permission: ADJUST },
          { es: "Conteo de showroom", en: "Showroom Count" },
        ],
      },
    ],
  },
  {
    key: "sales", es: "Ventas", en: "Sales", icon: "orders", match: [],
    groups: [
      {
        es: "Listas", en: "Lists",
        links: [
          { es: "Asociados", en: "Associates", phase: 2 },
          { es: "Clientes", en: "Customers", href: "/erp/lists/clientes" },
          { es: "Catálogo de productos", en: "Product Master List", href: "/erp/lists/productos", permission: CATALOG },
          { es: "Mano de obra y servicios", en: "Labor / Services", phase: 2 },
        ],
      },
      {
        es: "Preventa", en: "Pre-sales",
        links: [
          { es: "Oportunidades (Deals)", en: "Opportunities", href: "/crm/deals", crm: true },
          { es: "Cotizaciones", en: "Quotes", href: "/erp/sales/cotizaciones", permission: QUOTES },
          { es: "Seguimiento", en: "Follow Up", href: "/crm/seguimiento", crm: true },
        ],
      },
      {
        es: "Pedidos", en: "Sale Orders",
        links: [
          { es: "Todos los pedidos", en: "All Sale Order", href: "/erp/sales/pedidos", permission: ORDERS },
          { es: "Pedidos abiertos", en: "Open Sale Order", href: "/erp/sales/pedidos?estado=abiertos", permission: ORDERS },
          { es: "Mis pedidos", en: "My SOs and Holds", href: "/erp/sales/pedidos?mias=1", permission: ORDERS },
          { es: "Apartados", en: "Holds", href: "/erp/inventory/apartados", permission: HOLDS },
          { es: "Pedidos cerrados", en: "Closed SOs", href: "/erp/sales/pedidos?estado=cerrados", permission: ORDERS },
        ],
      },
      {
        es: "Entregas", en: "Deliveries",
        links: [
          { es: "Remisiones", en: "Delivery Slips", href: "/erp/sales/remisiones", permission: DELIVERIES },
          { es: "Por surtir", en: "Pick Tickets", href: "/erp/sales/remisiones?estado=por_surtir", permission: DELIVERIES },
          { es: "Listas para salir", en: "Delivery Schedule", href: "/erp/sales/remisiones?estado=surtida", permission: DELIVERIES },
          { es: "Hojas de carga", en: "Loading Worksheets", phase: 2 },
        ],
      },
      {
        es: "Facturas", en: "Invoices",
        links: [
          { es: "Proformas", en: "Proforma Invoices", phase: 4 },
          { es: "Facturas", en: "Invoices", phase: 4 },
          { es: "Facturación por lote", en: "Batch Invoices", phase: 4 },
        ],
      },
      {
        es: "Crédito y devoluciones", en: "Credit & returns",
        links: [
          { es: "Crédito retenido", en: "On Credit Hold", phase: 4 },
          { es: "Devoluciones y notas de crédito", en: "Returns / CR Memos", phase: 2 },
          { es: "Notas de cargo", en: "Debit Memos", phase: 4 },
        ],
      },
      {
        es: "Tableros", en: "Dashboards",
        links: [
          { es: "Pipeline por vendedor", en: "Stage pipeline by sales rep", href: "/crm/deals", crm: true },
          { es: "Actividad del CRM por vendedor", en: "CRM activity by sales rep", phase: 5 },
          { es: "Ventas por vendedor", en: "Sales by sales rep", phase: 5 },
          { es: "Presupuesto contra ventas", en: "Budget vs Sales by month", phase: 5 },
        ],
      },
    ],
  },
  {
    key: "accounting", es: "Contabilidad", en: "Accounting", icon: "finance", match: [],
    groups: [
      {
        es: "Por cobrar", en: "Receivables",
        links: [
          { es: "Recibos", en: "Receipts", phase: 4 },
          { es: "Anticipos de clientes (en el pedido)", en: "Deposits", href: "/erp/sales/pedidos?estado=abiertos", permission: ORDERS },
          { es: "Aplicación de pagos", en: "Apply Payments", phase: 4 },
        ],
      },
      {
        es: "Por pagar", en: "Payables",
        links: [
          { es: "Pagos a proveedores", en: "Payments", href: "/erp/accounting/pagos-proveedores", permission: ["finance.payables.manage", "finance.read", ...PURCH] },
          { es: "Anticipos a proveedores por aplicar", en: "Unapplied Prepayments", href: "/erp/accounting/pagos-proveedores?filtro=anticipos", permission: ["finance.payables.manage", "finance.read", ...PURCH] },
          { es: "Nuevo pago a proveedor", en: "New Payment", href: "/erp/accounting/pagos-proveedores/nuevo", permission: "finance.payables.manage" },
          { es: "Facturas de gastos", en: "Bills", href: "/erp/purchases/gastos", permission: [...PURCH, "finance.payables.manage", "finance.read"] },
          { es: "OC de gastos", en: "Expense POs", phase: 4 },
        ],
      },
      {
        es: "Bancos", en: "Banking",
        links: [
          { es: "Cuentas bancarias", en: "Bank Accounts", href: "/erp/setup/cuentas-bancarias", permission: ["erp.config.manage", "admin.config.manage", "finance.payables.manage", "finance.read"] },
          { es: "Depósitos", en: "Deposits", phase: 4 },
          { es: "Traspasos", en: "Transfers", phase: 4 },
          { es: "Conciliación", en: "Reconciliation", phase: 4 },
        ],
      },
      {
        es: "Contabilidad general", en: "General Ledger",
        links: [
          { es: "Pólizas", en: "Journal Entries", href: "/erp/accounting/polizas", permission: "finance.accounting.read" },
          { es: "Catálogo de cuentas", en: "Chart of Accounts", href: "/erp/accounting/cuentas", permission: "finance.accounting.read" },
          { es: "Reglas de póliza", en: "Posting Rules", href: "/erp/accounting/reglas", permission: "finance.accounting.read" },
          { es: "Periodos y cierre", en: "Period Close", href: "/erp/accounting/periodos", permission: "finance.accounting.read" },
          { es: "Exportar a CONTPAQi", en: "Export to CONTPAQi", phase: 5 },
          { es: "Balanza de comprobación", en: "Trial Balance", phase: 5 },
          { es: "Estados financieros", en: "Financial Statements", phase: 5 },
          { es: "Presupuesto", en: "Budget", phase: 5 },
        ],
      },
    ],
  },
  {
    key: "reports", es: "Reportes", en: "Reports", icon: "chart", match: [],
    groups: [
      {
        es: "Familias de reportes", en: "Report families",
        links: [
          { es: "Productos e inventario", en: "Products & Inventory", phase: 5 },
          { es: "Proveedores", en: "Suppliers", phase: 5 },
          { es: "Compras", en: "Purchases", phase: 5 },
          { es: "Clientes", en: "Customers", phase: 5 },
          { es: "Ventas", en: "Sales", phase: 5 },
          { es: "Proyectos", en: "Projects", phase: 5 },
          { es: "Ubicaciones", en: "Locations", phase: 5 },
          { es: "Contabilidad", en: "Accounting", phase: 5 },
          { es: "Cierre", en: "Closing", phase: 5 },
          { es: "Personalizados", en: "Custom", phase: 5 },
        ],
      },
    ],
  },
];

export const sectionHref = (key: SectionKey) => `/erp/${key}`;
export const findSection = (key: string) => SPS_SECTIONS.find((s) => s.key === key);

/**
 * Menú de SPS al que pertenece la ruta (ADR-040). Cada pantalla vive bajo /erp/<menú>/…, pero algunas aparecen
 * en varios menús, como en SPS (Productos está en Listas, Inventario, Compras y Ventas). Si `preferred` —el menú
 * desde el que entró la persona— también la tiene, se marca ese; si no, el dueño de la ruta.
 */
export function activeSection(pathname: string, preferred?: string | null): SpsSection | undefined {
  const exact = SPS_SECTIONS.find((s) => pathname === sectionHref(s.key));
  if (exact) return exact;
  const owner = SPS_SECTIONS.find((s) => pathname.startsWith(`${sectionHref(s.key)}/`));
  const listed = (s: SpsSection) => s.groups.some((g) => g.links.some((l) => l.href && !l.crm && pathname.startsWith(l.href.split("?")[0])));
  const pref = preferred ? SPS_SECTIONS.find((s) => s.key === preferred) : undefined;
  if (pref && (pref === owner || listed(pref))) return pref;
  return owner ?? SPS_SECTIONS.find(listed);
}
