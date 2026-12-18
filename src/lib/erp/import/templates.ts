/**
 * Plantillas de importación desde Stone Profit (SPS) — Fase 0.
 *
 * Cada plantilla describe un Excel que exporta SPS: qué columna va a qué campo del ERP, cómo se convierte,
 * qué es obligatorio y qué revisiones de calidad se hacen. NO importa nada: en la Fase 6 se usan para la
 * importación de prueba y para calcular los indicadores de calidad de datos de «Avance del ERP».
 *
 * Las columnas salen de las exportaciones reales de SPS al 30-oct-2026 (solo su estructura; sin datos).
 */
import { isBlank, norm, toNumber } from "./parse";

export type FieldType = "text" | "number" | "money" | "date" | "bool" | "currency" | "enum" | "dimensions" | "thickness" | "po_status";

export type ImportField = {
  /** Encabezado exacto en el Excel de SPS. */
  source: string;
  /** Campo destino en el ERP. */
  target: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Para `enum`: valor de SPS → valor del ERP. */
  dict?: Record<string, string>;
  /** Para `enum`: conservar el texto original si no está en el diccionario (con aviso). */
  keepUnknown?: boolean;
  /** Qué hace el ERP con el dato si no es obvio (p. ej. «se liga al catálogo de condiciones»). */
  note?: string;
};

export type Severity = "error" | "aviso";
export type Row = Record<string, unknown>;

export type ImportCheck = {
  code: string;
  label: string;
  severity: Severity;
  /** Indicador de «Avance del ERP» al que suma (erp_quality_checks.code). */
  quality?: string;
  /** true = la fila tiene el problema. */
  test: (row: Row) => boolean;
};

export type ImportTemplate = {
  code: string;
  name: string;
  /** Nombre del reporte en SPS. */
  spsReport: string;
  /** SPS exporta .xlsx y también .xls que en realidad son tablas HTML. */
  format: "xlsx" | "xls-html";
  /** En .xls HTML, qué tabla del archivo trae los datos. */
  tableIndex?: number;
  target: string;
  phase: number;
  /** Campos que identifican un registro (no deben repetirse). */
  key: string[];
  fields: ImportField[];
  checks: ImportCheck[];
  /** Filas que no son datos (subtotales, totales). */
  skipRow?: (raw: Row) => boolean;
  /** Revisiones que comparan filas entre sí (p. ej. clientes duplicados). */
  crossChecks?: (rows: Row[]) => { index: number; code: string; label: string; severity: Severity; quality?: string }[];
  /**
   * De dónde salen los encabezados (ADR-129): «excel» = de una exportación real de SPS; «pantalla» = de las
   * columnas que SPS muestra en su lista y su formulario; se confirman con el Excel al exportarlo en la Fase 6.
   */
  headersFrom: "excel" | "pantalla";
  /** Dónde está el reporte en SPS (menú › pantalla). */
  spsPath?: string;
  /** Qué parte del corte resuelve y qué no (texto corto para la pantalla de mapeo). */
  purpose?: string;
};

// ---------------------------------------------------------------------------
// Diccionarios SPS → ERP
// ---------------------------------------------------------------------------
export const PRODUCT_TYPES: Record<string, string> = { SLAB: "placa", TILE: "tile", ACCESORIES: "accesorio", ACCESSORIES: "accesorio", SINK: "tarja" };
export const STOCK_KINDS: Record<string, string> = { Stock: "existencia", "Non Stock": "sobre_pedido", Supplies: "insumo" };
export const UNITS: Record<string, string> = { SQM: "M2", EA: "PZA", PC: "PZA", ML: "ML", CBM: "M3" };
export const FINISHES: Record<string, string> = {
  Honed: "Apomazado",
  Polished: "Pulido",
  Natural: "Natural",
  Leather: "Leather",
  Brushed: "Cepillado",
  "Sand Blast": "Arenado",
  Spazzolato: "Spazzolato",
};
export const CUSTOMER_TYPES: Record<string, string> = {
  Architect: "arquitecto",
  "Custom Builder": "constructor",
  Homeowner: "particular",
  Designer: "interiorista",
  "Wholesale&Retailer": "distribuidor",
  "KB Dealer": "distribuidor",
};
export const PAYMENT_TERMS: Record<string, string> = { "C.O.D": "contado", COD: "contado", "Net 30": "neto_30", "Net 15": "neto_15", "Net 60": "neto_60" };
export const LOCATIONS: Record<string, string> = { MSI: "LEON", "MSI - Sureste": "CANCUN" };
/** Tipo de proveedor de SPS → el del ERP (mercancía o servicios). */
export const SUPPLIER_KINDS: Record<string, string> = { Inventory: "mercancia", "Inventory Supplier": "mercancia", Vendor: "servicios", "Non Inventory Vendor": "servicios", "Freight Forwarder": "servicios" };
/** «SIPL Status» de SPS → estado del viaje en el ERP. */
export const SHIPMENT_STATUS: Record<string, string> = {
  "Not Received": "no_enviado",
  "Ready to ship": "listo",
  "On the water": "en_el_mar",
  "At Port": "en_puerto",
  "On the Rail": "en_tren",
  "On the Road": "en_camino",
};
export const SLAB_STATUS: Record<string, string> = { ONSO: "asignada" };

const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const daysSince = (iso: unknown, today = new Date()) => (typeof iso === "string" ? Math.floor((today.getTime() - new Date(iso).getTime()) / 864e5) : null);
const has = (v: unknown) => !isBlank(v);
const num = (v: unknown) => (typeof v === "number" ? v : 0);

// ---------------------------------------------------------------------------
// Plantillas
// ---------------------------------------------------------------------------
export const TEMPLATES: ImportTemplate[] = [
  {
    code: "productos",
    name: "Productos",
    spsReport: "Export Products",
    format: "xls-html",
    tableIndex: 0,
    target: "Catálogo de productos (Fase 1)",
    phase: 1,
    headersFrom: "excel",
    key: ["sku"],
    fields: [
      { source: "ID", target: "sps_id", label: "ID SPS", type: "text" },
      { source: "Product Name", target: "name", label: "Nombre", type: "text", required: true },
      { source: "SKU", target: "sku", label: "SKU", type: "text", required: true },
      { source: "Type", target: "product_type", label: "Tipo", type: "enum", dict: PRODUCT_TYPES, required: true },
      { source: "Kind", target: "stock_kind", label: "Existencia / sobre pedido", type: "enum", dict: STOCK_KINDS },
      { source: "Category", target: "category", label: "Categoría", type: "text" },
      { source: "Sub Category", target: "material", label: "Material", type: "text" },
      { source: "Finish", target: "finish", label: "Acabado", type: "enum", dict: FINISHES, keepUnknown: true },
      { source: "Origin", target: "origin", label: "Origen", type: "text" },
      { source: "Thickness", target: "thickness_mm", label: "Espesor (mm)", type: "thickness" },
      { source: "Base Colors", target: "color", label: "Color", type: "text" },
      { source: "Units of Measure", target: "unit", label: "Unidad", type: "enum", dict: UNITS, required: true },
      { source: "Product Size", target: "size", label: "Medida", type: "text" },
      { source: "Default Length", target: "default_length", label: "Largo", type: "number" },
      { source: "Default Width", target: "default_width", label: "Ancho", type: "number" },
      { source: "Weight", target: "weight", label: "Peso", type: "number" },
      { source: "Preferred Supplier", target: "preferred_supplier", label: "Proveedor preferido", type: "text" },
      { source: "Supplier Cost", target: "supplier_cost", label: "Costo proveedor", type: "money" },
      { source: "AVG Est Cost", target: "avg_cost", label: "Costo promedio", type: "money" },
      { source: "RET", target: "list_price", label: "Precio de lista", type: "money" },
      { source: "Notes", target: "notes", label: "Notas", type: "text" },
      { source: "CreatedOn", target: "created_on", label: "Alta en SPS", type: "date" },
    ],
    checks: [
      { code: "placa_sin_espesor", label: "Placa sin espesor", severity: "error", quality: "placas_completas", test: (r) => r.product_type === "placa" && !has(r.thickness_mm) },
      { code: "placa_sin_acabado", label: "Placa sin acabado", severity: "error", quality: "placas_completas", test: (r) => r.product_type === "placa" && !has(r.finish) },
      { code: "placa_sin_origen", label: "Placa sin origen", severity: "error", quality: "placas_completas", test: (r) => r.product_type === "placa" && !has(r.origin) },
      { code: "placa_sin_precio", label: "Placa sin precio de lista", severity: "error", quality: "placas_completas", test: (r) => r.product_type === "placa" && !(num(r.list_price) > 0) },
    ],
  },
  {
    code: "inventario",
    name: "Inventario por placa",
    spsReport: "Inventory In Stock - Detail",
    format: "xlsx",
    target: "Inventario por placa (Fase 1)",
    phase: 1,
    headersFrom: "excel",
    key: ["serial"],
    fields: [
      { source: "Product", target: "product_name", label: "Producto", type: "text", required: true },
      { source: "SKU", target: "sku", label: "SKU", type: "text", required: true },
      { source: "Type", target: "product_type", label: "Tipo", type: "enum", dict: PRODUCT_TYPES },
      { source: "Kind", target: "stock_kind", label: "Existencia / sobre pedido", type: "enum", dict: STOCK_KINDS },
      { source: "Serial#", target: "serial", label: "Serie", type: "text", required: true },
      { source: "BarcodeID", target: "barcode", label: "Código de barras", type: "text" },
      { source: "Block", target: "block", label: "Bloque", type: "text" },
      { source: "Bundle", target: "bundle", label: "Bundle", type: "text" },
      { source: "Bin", target: "location", label: "Ubicación", type: "text" },
      { source: "Dimensions", target: "dimensions", label: "Medidas (cm)", type: "dimensions" },
      { source: "Instock Qty", target: "qty", label: "Cantidad", type: "number", required: true },
      { source: "Units", target: "unit", label: "Unidad", type: "enum", dict: UNITS },
      { source: "Supplier", target: "supplier", label: "Proveedor", type: "text" },
      { source: "Unit FOB Cost", target: "fob_cost", label: "Costo FOB unitario", type: "money" },
      { source: "Unit Landed Cost", target: "landed_cost", label: "Costo aterrizado unitario", type: "money" },
      { source: "Asset Value", target: "asset_value", label: "Valor", type: "money" },
      { source: "Location", target: "warehouse", label: "Almacén", type: "enum", dict: LOCATIONS },
      { source: "Slab Status", target: "slab_status", label: "Estado", type: "enum", dict: SLAB_STATUS, keepUnknown: true },
      { source: "Customer Ref", target: "customer_ref", label: "Cliente", type: "text" },
      { source: "Notes", target: "notes", label: "Notas", type: "text" },
      { source: "Received Date", target: "received_on", label: "Fecha de recepción", type: "date" },
    ],
    checks: [
      { code: "sin_ubicacion", label: "Placa sin ubicación en bodega", severity: "aviso", quality: "placas_ubicacion", test: (r) => !has(r.location) },
      { code: "cliente_sin_pedido", label: "Placa de cliente sin pedido formal", severity: "aviso", quality: "placas_cliente", test: (r) => has(r.customer_ref) && r.slab_status !== "asignada" },
      { code: "placa_sin_medidas", label: "Placa sin medidas", severity: "aviso", test: (r) => r.product_type === "placa" && !has(r.dimensions) },
      { code: "aterrizado_menor_fob", label: "Costo aterrizado menor que el FOB", severity: "aviso", test: (r) => num(r.landed_cost) > 0 && num(r.landed_cost) < num(r.fob_cost) },
    ],
  },
  {
    code: "clientes",
    name: "Clientes",
    spsReport: "Export Customers",
    format: "xls-html",
    tableIndex: 0,
    target: "Cuentas (CRM) y clientes del ERP (Fase 2)",
    phase: 2,
    headersFrom: "excel",
    key: ["sps_id"],
    fields: [
      { source: "Customer Name", target: "name", label: "Nombre", type: "text", required: true },
      { source: "Customer ID", target: "sps_id", label: "ID SPS", type: "text", required: true },
      { source: "Code", target: "code", label: "Código", type: "text" },
      { source: "Customer Type", target: "account_type", label: "Tipo de cliente", type: "enum", dict: CUSTOMER_TYPES },
      { source: "Primary Sales Person", target: "seller_name", label: "Vendedor", type: "text" },
      { source: "Currency", target: "currency", label: "Moneda", type: "currency", required: true },
      { source: "Payment Terms", target: "payment_terms", label: "Condiciones", type: "enum", dict: PAYMENT_TERMS, keepUnknown: true },
      { source: "Credit Limit", target: "credit_limit", label: "Límite de crédito", type: "money" },
      { source: "EIN Number", target: "rfc", label: "RFC", type: "text" },
      { source: "Email", target: "email", label: "Correo", type: "text" },
      { source: "Phone1", target: "phone", label: "Teléfono", type: "text" },
      { source: "Mobile", target: "mobile", label: "Celular", type: "text" },
      { source: "Bill To Address", target: "street", label: "Calle", type: "text" },
      { source: "Bill To City", target: "city", label: "Ciudad", type: "text" },
      { source: "Bill To State", target: "state", label: "Estado", type: "text" },
      { source: "Bill To Zip", target: "postal_code", label: "Código postal", type: "text" },
      { source: "Bill To Country", target: "country", label: "País", type: "text" },
      { source: "Status", target: "is_active", label: "Activo", type: "enum", dict: { Active: "true", "In Active": "false", Inactive: "false" } },
      { source: "Parent Location", target: "branch", label: "Sucursal", type: "text" },
      { source: "Referred By", target: "referred_by", label: "Referido por", type: "text" },
      { source: "Customer Since", target: "customer_since", label: "Cliente desde", type: "date" },
    ],
    checks: [
      { code: "sin_rfc", label: "Cliente sin RFC", severity: "aviso", quality: "clientes_completos", test: (r) => !has(r.rfc) },
      { code: "rfc_invalido", label: "RFC con formato inválido", severity: "error", quality: "clientes_completos", test: (r) => has(r.rfc) && !RFC.test(String(r.rfc).toUpperCase().replace(/[\s-]/g, "")) },
      { code: "sin_tipo", label: "Cliente sin tipo", severity: "aviso", quality: "clientes_completos", test: (r) => !has(r.account_type) },
      { code: "sin_vendedor", label: "Cliente sin vendedor (o «Pool»)", severity: "aviso", quality: "clientes_completos", test: (r) => !has(r.seller_name) || norm(String(r.seller_name)) === "pool" },
      { code: "sin_correo", label: "Cliente sin correo", severity: "aviso", test: (r) => !has(r.email) },
    ],
    crossChecks: (rows) => {
      // SPS obliga un cliente por moneda: mismo RFC o mismo nombre (sin «USD», «MXN», puntos) = probable duplicado.
      const out: ReturnType<NonNullable<ImportTemplate["crossChecks"]>> = [];
      const seen = new Map<string, number>();
      rows.forEach((r, i) => {
        const keys = [
          has(r.rfc) ? `rfc:${String(r.rfc).toUpperCase().replace(/[\s-]/g, "")}` : null,
          has(r.name) ? `n:${norm(String(r.name)).replace(/\b(usd|mxn|dlls?|dolares|pesos)\b/g, "").replace(/[^a-z0-9]/g, "")}` : null,
        ].filter(Boolean) as string[];
        for (const k of keys) {
          if (seen.has(k)) {
            out.push({ index: i, code: "posible_duplicado", label: "Posible cliente duplicado", severity: "aviso", quality: "clientes_duplicados" });
            break;
          }
        }
        for (const k of keys) if (!seen.has(k)) seen.set(k, i);
      });
      return out;
    },
  },
  {
    code: "ordenes_compra",
    name: "Órdenes de compra abiertas",
    spsReport: "Open Purchase Orders",
    format: "xlsx",
    target: "Órdenes de compra (Fase 3)",
    phase: 3,
    headersFrom: "excel",
    key: ["po_number"],
    fields: [
      { source: "P.O.#", target: "po_number", label: "OC", type: "text", required: true },
      { source: "Created by", target: "created_by_name", label: "Creada por", type: "text" },
      { source: "Date", target: "po_date", label: "Fecha", type: "date", required: true },
      { source: "ETA Date", target: "eta", label: "Llegada estimada", type: "date" },
      { source: "Inventory Supplier", target: "supplier", label: "Proveedor", type: "text", required: true },
      { source: "Container#", target: "container", label: "Contenedor", type: "text" },
      { source: "Customer Reference", target: "customer_ref", label: "Cliente", type: "text" },
      { source: "Payment Terms", target: "payment_terms", label: "Condiciones", type: "enum", dict: PAYMENT_TERMS, keepUnknown: true },
      { source: "SO #", target: "so_number", label: "Pedido de venta", type: "text" },
      { source: "Job Name", target: "job_name", label: "Obra", type: "text" },
      { source: "Status", target: "status", label: "Estatus", type: "po_status" },
      { source: "Purchase Location", target: "warehouse", label: "Almacén", type: "enum", dict: LOCATIONS },
      { source: "Foreign Total", target: "foreign_total", label: "Total moneda extranjera", type: "money" },
      { source: "Total", target: "total_mxn", label: "Total MXN", type: "money" },
      { source: "No. of Inv", target: "invoices", label: "Facturas del proveedor", type: "number" },
      { source: "Supplier SO#", target: "supplier_so", label: "SO del proveedor", type: "text" },
      { source: "Approval Status", target: "approval_status", label: "Autorización", type: "text", note: "Una OC sin autorizar en SPS entra «por autorizar» y sigue los rangos de monto del ERP." },
    ],
    checks: [
      { code: "oc_recibida_abierta", label: "OC recibida por completo pero abierta", severity: "error", quality: "oc_resueltas", test: (r) => { const s = r.status as { pct: number; stage: string | null } | null; return Boolean(s && (s.pct >= 100 || s.stage === "received")); } },
      { code: "oc_vieja", label: "OC con más de un año", severity: "aviso", quality: "oc_resueltas", test: (r) => (daysSince(r.po_date) ?? 0) > 365 },
      { code: "oc_total_cero", label: "OC con total en cero", severity: "aviso", test: (r) => num(r.total_mxn) === 0 },
    ],
  },
  {
    code: "anticipos",
    name: "Anticipos (recibos)",
    spsReport: "Receipts",
    format: "xls-html",
    tableIndex: 2,
    target: "Anticipos (Fase 2) y cobros (Fase 4)",
    phase: 2,
    headersFrom: "excel",
    key: ["receipt"],
    fields: [
      { source: "Receipt#", target: "receipt", label: "Recibo", type: "text", required: true },
      { source: "Type", target: "type", label: "Tipo", type: "text" },
      { source: "Customer", target: "customer", label: "Cliente", type: "text", required: true },
      { source: "Date", target: "date", label: "Fecha", type: "date", required: true },
      { source: "Method", target: "method", label: "Forma de pago", type: "text" },
      { source: "Advance Ref#", target: "order_ref", label: "Pedido", type: "text" },
      { source: "Amount", target: "amount", label: "Monto", type: "money", required: true },
      { source: "Amount in HC", target: "amount_mxn", label: "Monto MXN", type: "money" },
      { source: "App. Amt.", target: "applied", label: "Aplicado", type: "money" },
      { source: "Balance", target: "balance", label: "Saldo", type: "money" },
      { source: "Dep#/Bank", target: "bank", label: "Banco", type: "text" },
      { source: "Memo", target: "memo", label: "Nota", type: "text" },
    ],
    checks: [
      { code: "anticipo_sin_aplicar", label: "Anticipo con saldo sin aplicar", severity: "aviso", quality: "anticipos_conciliados", test: (r) => num(r.balance) > 0.99 },
      { code: "anticipo_viejo", label: "Anticipo sin aplicar de más de un año", severity: "error", quality: "anticipos_conciliados", test: (r) => num(r.balance) > 0.99 && (daysSince(r.date) ?? 0) > 365 },
    ],
  },
  {
    code: "cxc",
    name: "Cuentas por cobrar",
    spsReport: "Aged Receivables",
    format: "xlsx",
    target: "Cartera (Fase 4)",
    phase: 4,
    headersFrom: "excel",
    key: ["customer", "code"],
    fields: [
      { source: "Customer", target: "customer", label: "Cliente", type: "text", required: true },
      { source: "Customer Code", target: "code", label: "Código", type: "text" },
      { source: "Cust. Sales Rep", target: "seller_name", label: "Vendedor", type: "text" },
      { source: "Cust. Type", target: "account_type", label: "Tipo", type: "enum", dict: CUSTOMER_TYPES },
      { source: "Cust.Terms", target: "payment_terms", label: "Condiciones", type: "enum", dict: PAYMENT_TERMS, keepUnknown: true },
      { source: "0 - 30", target: "d0_30", label: "0–30 días", type: "money" },
      { source: "31 - 60", target: "d31_60", label: "31–60 días", type: "money" },
      { source: "61 - 90", target: "d61_90", label: "61–90 días", type: "money" },
      { source: "Over90", target: "d90", label: "Más de 90 días", type: "money" },
      { source: "Balance Due", target: "balance", label: "Saldo", type: "money", required: true },
    ],
    checks: [
      { code: "saldo_negativo", label: "Saldo negativo (anticipos sin aplicar)", severity: "aviso", quality: "anticipos_conciliados", test: (r) => num(r.balance) < -0.99 },
      { code: "residuo", label: "Residuo de centavos", severity: "aviso", quality: "residuos", test: (r) => num(r.balance) !== 0 && Math.abs(num(r.balance)) < 1 },
    ],
  },
  {
    code: "cxp",
    name: "Cuentas por pagar",
    spsReport: "Aged Payables",
    format: "xlsx",
    target: "Pagos a proveedores (Fase 4)",
    phase: 4,
    headersFrom: "excel",
    key: ["party", "transaction"],
    skipRow: (raw) => isBlank(raw["Transaction #"]),
    fields: [
      { source: "Party Name", target: "party", label: "Proveedor", type: "text", required: true },
      { source: "Type", target: "type", label: "Tipo", type: "text" },
      { source: "Location", target: "warehouse", label: "Almacén", type: "enum", dict: LOCATIONS },
      { source: "Transaction #", target: "transaction", label: "Transacción", type: "text", required: true },
      { source: "Invoice #", target: "invoice", label: "Factura", type: "text" },
      { source: "Invoice Date", target: "invoice_date", label: "Fecha factura", type: "date" },
      { source: "Due Date", target: "due_date", label: "Vencimiento", type: "date" },
      { source: "Past Due(days)", target: "past_due_days", label: "Días vencida", type: "number" },
      { source: "Balance Due", target: "balance", label: "Saldo", type: "money", required: true },
    ],
    checks: [{ code: "cxp_vieja", label: "Cuenta por pagar con más de 90 días", severity: "aviso", quality: "cxp_antiguas", test: (r) => num(r.past_due_days) > 90 }],
  },

  // ---- Compras (ADR-129): encabezados tomados de las pantallas de SPS el 18-dic-2026; se confirman con el Excel. ----
  {
    code: "proveedores",
    name: "Proveedores de material",
    spsReport: "Inventory Suppliers",
    spsPath: "Lists › Inventory Suppliers (botón Excel)",
    format: "xlsx",
    target: "Proveedores (Fase 3)",
    phase: 3,
    headersFrom: "pantalla",
    purpose: "Catálogo de proveedores con su moneda, país y condiciones de pago. Los de servicios (fletes, agentes) vienen de «Non Inventory Vendors» con la misma plantilla.",
    key: ["name"],
    fields: [
      { source: "Name", target: "name", label: "Nombre o razón social", type: "text", required: true },
      { source: "Code", target: "code", label: "Código en SPS", type: "text", note: "Se guarda como referencia para buscarlo." },
      { source: "Contact Name", target: "contact_name", label: "Contacto", type: "text" },
      { source: "Type", target: "supplier_kind", label: "Tipo de proveedor", type: "enum", dict: SUPPLIER_KINDS, keepUnknown: true, note: "Vacío en la lista de material = mercancía." },
      { source: "Currency", target: "currency", label: "Moneda habitual", type: "currency", required: true },
      { source: "Address", target: "address", label: "Dirección", type: "text" },
      { source: "Country", target: "country", label: "País", type: "text", note: "Se convierte a la clave de 2 letras (MX, BR, IT…)." },
      { source: "Phones", target: "phones", label: "Teléfonos", type: "text" },
      { source: "Email Address", target: "email", label: "Correo", type: "text" },
      { source: "RFC Number", target: "rfc", label: "RFC", type: "text" },
      { source: "Pmt.Terms", target: "supplier_terms", label: "Condiciones de pago", type: "enum", dict: PAYMENT_TERMS, keepUnknown: true, note: "Se liga al catálogo de condiciones; las que no estén se dan de alta antes (p. ej. «70% Advance - 30% Upon Shipping Notice»)." },
      { source: "Location", target: "warehouse", label: "Ubicación", type: "enum", dict: LOCATIONS },
      { source: "Status", target: "status", label: "Estatus", type: "text", note: "«Inactive» entra como inactivo." },
    ],
    checks: [
      { code: "sin_condiciones", label: "Proveedor sin condiciones de pago", severity: "aviso", test: (r) => !has(r.supplier_terms) },
      { code: "mx_sin_rfc", label: "Proveedor mexicano sin RFC", severity: "aviso", test: (r) => r.currency === "MXN" && !has(r.rfc) },
      { code: "rfc_invalido", label: "RFC con formato inválido", severity: "error", test: (r) => has(r.rfc) && !RFC.test(String(r.rfc).toUpperCase().replace(/[\s-]/g, "")) },
    ],
    crossChecks: (rows) => {
      // Mismo proveedor escrito distinto («ALLY GROUP» y «Ally Group Co. Ltd»).
      const out: { index: number; code: string; label: string; severity: Severity }[] = [];
      const seen = new Map<string, number>();
      rows.forEach((r, i) => {
        const k = norm(String(r.name ?? "")).replace(/[^a-z0-9 ]/g, " ").replace(/\b(s ?a|de|c ?v|co|ltd|limited|inc|group)\b/g, " ").replace(/\s+/g, " ").trim();
        if (!k) return;
        if (seen.has(k)) out.push({ index: i, code: "posible_duplicado", label: "Posible proveedor duplicado", severity: "aviso" });
        else seen.set(k, i);
      });
      return out;
    },
  },
  {
    code: "sipl_transito",
    name: "Facturas y packing lists sin recibir",
    spsReport: "Supplier Invoices (Not Received)",
    spsPath: "Purchases › Purchasing Home › Inventory Not Received",
    format: "xlsx",
    target: "SIPL y embarques (Fase 3)",
    phase: 3,
    headersFrom: "pantalla",
    purpose: "Los contenedores que van en camino el día del corte, con su viaje y lo que se le debe al proveedor. Sus renglones vienen de «Material en tránsito» y las placas de cada packing list.",
    key: ["sipl"],
    fields: [
      { source: "SIPL#", target: "sipl", label: "SIPL", type: "text", required: true, note: "Se conserva el folio de SPS." },
      { source: "P.O.#", target: "po_number", label: "OC", type: "text" },
      { source: "Entry Dt.", target: "entry_date", label: "Fecha de captura", type: "date" },
      { source: "Invoice#", target: "invoice", label: "Factura del proveedor", type: "text" },
      { source: "PaymentTerms", target: "payment_terms", label: "Condiciones", type: "enum", dict: PAYMENT_TERMS, keepUnknown: true },
      { source: "Supplier SO#", target: "supplier_so", label: "SO del proveedor", type: "text" },
      { source: "Container#", target: "containers", label: "Contenedores", type: "text", note: "Varios separados por «||»." },
      { source: "Supplier", target: "supplier", label: "Proveedor", type: "text", required: true },
      { source: "Ship To", target: "warehouse", label: "Enviar a", type: "enum", dict: LOCATIONS },
      { source: "Ship Dt.", target: "ship_date", label: "Fecha de embarque", type: "date" },
      { source: "ETA Dt.", target: "eta", label: "Llegada estimada", type: "date" },
      { source: "SIPL Status", target: "transit_status", label: "Estado del viaje", type: "enum", dict: SHIPMENT_STATUS, keepUnknown: true },
      { source: "Freight Forwarder", target: "forwarder", label: "Agente de carga", type: "text" },
      { source: "Received Dt.", target: "received_date", label: "Recibida", type: "date" },
      { source: "Amount", target: "amount_mxn", label: "Importe MXN", type: "money", required: true },
      { source: "Balance Due", target: "balance", label: "Saldo por pagar", type: "money" },
    ],
    checks: [
      { code: "sin_contenedor", label: "En el mar o en puerto sin contenedor", severity: "aviso", test: (r) => (r.transit_status === "en_el_mar" || r.transit_status === "en_puerto") && !has(r.containers) },
      { code: "sin_eta", label: "Embarcada sin fecha de llegada", severity: "aviso", test: (r) => has(r.ship_date) && !has(r.eta) },
      { code: "eta_vencida", label: "Llegada estimada vencida hace más de 30 días", severity: "aviso", test: (r) => (daysSince(r.eta) ?? 0) > 30 },
      { code: "sin_oc", label: "SIPL sin OC", severity: "aviso", test: (r) => !has(r.po_number) },
      { code: "vieja_sin_recibir", label: "Sin recibir desde hace más de un año", severity: "error", test: (r) => (daysSince(r.entry_date) ?? 0) > 365 },
    ],
  },
  {
    code: "transito_lineas",
    name: "Material en tránsito",
    spsReport: "In-Transit List",
    spsPath: "Purchases › Purchasing Home › Inventory in Transit › List",
    format: "xlsx",
    target: "Renglones de la SIPL (Fase 3)",
    phase: 3,
    headersFrom: "pantalla",
    purpose: "Qué material trae cada SIPL sin recibir y cuánto. Al recibirlo en el ERP nacen las placas, igual que hoy.",
    key: ["sipl", "sku", "quantity"],
    fields: [
      { source: "Product", target: "product", label: "Material", type: "text", required: true },
      { source: "SKU", target: "sku", label: "SKU", type: "text", required: true, note: "Se liga al producto por SKU." },
      { source: "PO#", target: "po_number", label: "OC", type: "text" },
      { source: "SIPL#", target: "sipl", label: "SIPL", type: "text", required: true },
      { source: "Slabs", target: "slabs", label: "Placas", type: "number" },
      { source: "Quantity", target: "quantity", label: "Cantidad", type: "number", required: true },
      { source: "Units", target: "unit", label: "Unidad", type: "enum", dict: UNITS },
      { source: "Location", target: "warehouse", label: "Ubicación", type: "enum", dict: LOCATIONS },
      { source: "Supplier", target: "supplier", label: "Proveedor", type: "text" },
      { source: "Container#", target: "containers", label: "Contenedores", type: "text" },
      { source: "Vessel", target: "vessel", label: "Buque", type: "text" },
      { source: "Customer/Loc/SO Ref.", target: "customer_ref", label: "Cliente o pedido", type: "text", note: "Se guarda como referencia; el apartado para un pedido se revisa al importar." },
    ],
    checks: [
      { code: "sin_placas", label: "Material en m² sin número de placas", severity: "aviso", test: (r) => r.unit === "M2" && !(num(r.slabs) > 0) },
      { code: "cantidad_cero", label: "Cantidad en cero", severity: "error", test: (r) => !(num(r.quantity) > 0) },
    ],
  },
  {
    code: "pagos_proveedor",
    name: "Anticipos a proveedor sin aplicar",
    spsReport: "Payments",
    spsPath: "Accounting › Payables › Payments (All Payments)",
    format: "xlsx",
    target: "Pagos a proveedor (Fase 4)",
    phase: 4,
    headersFrom: "pantalla",
    purpose: "Solo los pagos con «Unapplied Balance»: entran como anticipo y se ligan a mano a su OC o SIPL, porque SPS no lo trae en la lista.",
    key: ["payee", "reference", "date"],
    skipRow: (raw) => !(toNumber(raw["Unapplied Balance"]) ?? 0),
    fields: [
      { source: "Payment Date", target: "date", label: "Fecha", type: "date", required: true },
      { source: "Type", target: "payee_type", label: "Tipo", type: "text" },
      { source: "Payee", target: "payee", label: "Proveedor", type: "text", required: true },
      { source: "Check/Ref No.#", target: "reference", label: "Referencia", type: "text" },
      { source: "Bank", target: "bank", label: "Cuenta bancaria", type: "text", note: "Se liga a la cuenta bancaria del catálogo." },
      { source: "Payment Method", target: "method", label: "Forma de pago", type: "text" },
      { source: "Memo", target: "memo", label: "Nota", type: "text" },
      { source: "Payment Amt.in HC", target: "amount_mxn", label: "Monto MXN", type: "money" },
      { source: "Payment Amt.", target: "amount", label: "Monto", type: "money", required: true },
      { source: "Applied Amt.", target: "applied", label: "Aplicado", type: "money" },
      { source: "Unapplied Balance", target: "balance", label: "Por aplicar", type: "money", required: true },
    ],
    checks: [
      { code: "anticipo_viejo", label: "Anticipo sin aplicar de más de 180 días", severity: "aviso", test: (r) => (daysSince(r.date) ?? 0) > 180 },
      { code: "no_es_proveedor", label: "El pago no es a un proveedor", severity: "aviso", test: (r) => has(r.payee_type) && norm(String(r.payee_type)) === "customer" },
    ],
  },
  {
    code: "notas_credito_proveedor",
    name: "Notas de crédito de proveedor abiertas",
    spsReport: "Supplier Credit Memos",
    spsPath: "Purchases › Supplier Invoices › Supplier Credit Memos",
    format: "xlsx",
    target: "Reclamos al proveedor (Fase 3)",
    phase: 3,
    headersFrom: "pantalla",
    purpose: "Solo las que tienen saldo: entran como reclamo aceptado con ese saldo por aplicar. Las ya aplicadas se quedan en SPS.",
    key: ["return_number"],
    skipRow: (raw) => !(toNumber(raw["Balance Due"]) ?? 0),
    fields: [
      { source: "Sup. Return#", target: "return_number", label: "Reclamo", type: "text", required: true, note: "Mismo folio que en el ERP: <SIPL>-R<n>." },
      { source: "Sup. Credit Memo#", target: "credit_memo", label: "Nota de crédito del proveedor", type: "text" },
      { source: "Date", target: "date", label: "Fecha", type: "date", required: true },
      { source: "Sup. Invoice#", target: "sipl", label: "SIPL", type: "text", required: true },
      { source: "P.O.#", target: "po_number", label: "OC", type: "text" },
      { source: "Container#", target: "containers", label: "Contenedor", type: "text" },
      { source: "Supplier", target: "supplier", label: "Proveedor", type: "text", required: true },
      { source: "Status", target: "status", label: "Estatus", type: "text" },
      { source: "Amount", target: "amount", label: "Importe", type: "money", required: true },
      { source: "Balance Due", target: "balance", label: "Saldo por aplicar", type: "money" },
    ],
    checks: [{ code: "nc_vieja", label: "Nota de crédito con saldo de más de 90 días", severity: "aviso", test: (r) => (daysSince(r.date) ?? 0) > 90 }],
  },
];

export const templateByCode = (code: string) => TEMPLATES.find((t) => t.code === code);
