/**
 * ERP · Fase 1 — Catálogo de productos e inventario por placa: etiquetas, validaciones y cálculos compartidos
 * entre pantallas y acciones del servidor. Las reglas de negocio pendientes de confirmar (preguntas 4, 5, 7, 10 y 11
 * del documento de planeación) están marcadas aquí para cambiarlas en un solo lugar.
 */
import { z } from "zod";

export const PRODUCT_TYPES = ["placa", "tile", "accesorio", "tarja"] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];
export const PRODUCT_TYPE_LABEL: Record<ProductType, string> = { placa: "Placa", tile: "Tile", accesorio: "Accesorio", tarja: "Tarja" };

export const STOCK_KINDS = ["existencia", "sobre_pedido", "insumo"] as const;
export type StockKind = (typeof STOCK_KINDS)[number];
/** Igual que «Kind» en SPS: Stock, Non Stock (sobre pedido) y Supplies (insumo). Cuánto hay hoy es otra cosa: `stockState`. */
export const STOCK_KIND_LABEL: Record<StockKind, string> = { existencia: "Stock", sobre_pedido: "Sobre pedido", insumo: "Insumo" };

/** Unidad sugerida al crear un producto (se puede cambiar). Placas y tiles en m²; accesorios y tarjas por pieza. */
export const DEFAULT_UNIT: Record<ProductType, string> = { placa: "M2", tile: "M2", accesorio: "PZA", tarja: "PZA" };

/**
 * Datos obligatorios por tipo. PENDIENTE de confirmar con Compras/Operaciones; hoy siguen las revisiones de calidad
 * de la plantilla de SPS (placa: material, acabado, origen y espesor; el precio de lista se captura aparte).
 */
export const REQUIRED_BY_TYPE: Record<ProductType, ("material" | "finish" | "origin" | "thickness_mm")[]> = {
  placa: ["material", "finish", "origin", "thickness_mm"],
  tile: ["material"],
  accesorio: [],
  tarja: [],
};
export const FIELD_LABEL = { material: "Material", finish: "Acabado", origin: "Origen", thickness_mm: "Espesor" } as const;

/** Acabados conocidos (de SPS); se puede escribir otro. */
export const FINISHES = ["Pulido", "Apomazado", "Leather", "Cepillado", "Arenado", "Natural", "Spazzolato"];

export const STOCK_STATUSES = ["disponible", "apartada", "asignada", "vendida", "baja"] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];
export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  disponible: "Disponible",
  apartada: "Apartada",
  asignada: "Asignada a pedido",
  vendida: "Vendida",
  baja: "Baja",
};
export const STOCK_STATUS_TONE: Record<StockStatus, "ok" | "warning" | "info" | "neutral" | "danger"> = {
  disponible: "ok",
  apartada: "warning",
  asignada: "info",
  vendida: "neutral",
  baja: "danger",
};

export const MOVEMENT_KINDS = ["alta", "recepcion", "salida", "devolucion", "ajuste", "reubicacion", "traspaso"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_KIND_LABEL: Record<MovementKind, string> = {
  alta: "Alta",
  recepcion: "Recepción",
  salida: "Salida",
  devolucion: "Devolución",
  ajuste: "Ajuste",
  reubicacion: "Reubicación",
  traspaso: "Traspaso",
};

/**
 * Estado de un producto según su existencia (ADR-031). No hay «activo/inactivo» manual: sale de las placas o piezas
 * disponibles. Solo los productos con «mínimo para resurtir» generan aviso; los demás sin existencia quedan como
 * historial (por ejemplo, los materiales que MAYA ya no trae) y no hacen ruido.
 */
export const STOCK_STATES = ["con_existencia", "por_resurtir", "sin_existencia", "sobre_pedido"] as const;
export type StockState = (typeof STOCK_STATES)[number];
export const STOCK_STATE_LABEL: Record<StockState, string> = {
  con_existencia: "Con existencia",
  por_resurtir: "Por resurtir",
  sin_existencia: "Sin existencia",
  sobre_pedido: "Sobre pedido",
};
export const STOCK_STATE_TONE: Record<StockState, "ok" | "warning" | "neutral" | "info"> = {
  con_existencia: "ok",
  por_resurtir: "warning",
  sin_existencia: "neutral",
  sobre_pedido: "info",
};

export function stockState(
  product: { stock_kind: string; reorder_min_qty?: number | string | null },
  qtyAvailable: number | string | null | undefined,
): StockState {
  const qty = Number(qtyAvailable ?? 0);
  const min = product.reorder_min_qty === null || product.reorder_min_qty === undefined ? null : Number(product.reorder_min_qty);
  if (qty > 0) return min !== null && qty <= min ? "por_resurtir" : "con_existencia";
  if (min !== null) return "por_resurtir";
  return product.stock_kind === "existencia" ? "sin_existencia" : "sobre_pedido";
}

export const UNIT_SHORT: Record<string, string> = { M2: "m²", PZA: "pza", ML: "ml", KG: "kg", JGO: "jgo" };

// ---------------------------------------------------------------------------
// Cálculos
// ---------------------------------------------------------------------------

/**
 * m² de una placa con su medida registrada (cm), a 4 decimales, igual que la base de datos.
 * El redondeo comercial (para cotizar) se define con Ventas: pregunta 7.
 */
export function areaM2(lengthCm: number | null | undefined, widthCm: number | null | undefined): number | null {
  if (!lengthCm || !widthCm || lengthCm <= 0 || widthCm <= 0) return null;
  return Math.round(((lengthCm * widthCm) / 10000) * 10000) / 10000;
}

const nf = (d: number) => new Intl.NumberFormat("es-MX", { minimumFractionDigits: d, maximumFractionDigits: d });

/** «6.08 m²», «5 pza». */
export function formatQty(qty: number | string | null | undefined, unit: string): string {
  const n = Number(qty ?? 0);
  const decimals = unit === "M2" || unit === "ML" || unit === "KG" ? 2 : Number.isInteger(n) ? 0 : 2;
  return `${nf(decimals).format(n)} ${UNIT_SHORT[unit] ?? unit.toLowerCase()}`;
}

export function formatMoney(amount: number | string | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  return new Intl.NumberFormat("es-MX", { style: "currency", currency, currencyDisplay: "code" }).format(Number(amount));
}

export function formatDims(lengthCm: number | null | undefined, widthCm: number | null | undefined): string {
  if (!lengthCm || !widthCm) return "—";
  return `${nf(0).format(Number(lengthCm))} × ${nf(0).format(Number(widthCm))} cm`;
}

// ---------------------------------------------------------------------------
// Validaciones (servidor y pantalla)
// ---------------------------------------------------------------------------
const empty = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);
const optText = (max: number) => z.preprocess(empty, z.string().trim().max(max).optional());
const optPositive = (label: string) =>
  z.preprocess(empty, z.coerce.number({ message: `${label}: número inválido` }).positive(`${label} debe ser mayor a 0`).optional());

export const productSchema = z
  .object({
    sku: z.string().trim().min(1, "Escribe el SKU").max(60),
    name: z.string().trim().min(1, "Escribe el nombre").max(200),
    product_type: z.enum(PRODUCT_TYPES, { message: "Elige el tipo" }),
    stock_kind: z.enum(STOCK_KINDS).default("existencia"),
    unit_code: z.string().trim().regex(/^[A-Z0-9]{1,10}$/, "Elige la unidad"),
    category: optText(80),
    collection: optText(80),
    material: optText(120),
    color: optText(80),
    finish: optText(60),
    origin: optText(80),
    thickness_mm: optPositive("Espesor"),
    default_length_cm: optPositive("Largo"),
    default_width_cm: optPositive("Ancho"),
    weight_kg: z.preprocess(empty, z.coerce.number({ message: "Peso: número inválido" }).min(0).optional()),
    notes: optText(2000),
    reorder_min_qty: optPositive("Mínimo para resurtir"),
    is_active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    for (const f of REQUIRED_BY_TYPE[v.product_type]) {
      if (v[f] === undefined) ctx.addIssue({ code: "custom", path: [f], message: `${FIELD_LABEL[f]} es obligatorio para ${PRODUCT_TYPE_LABEL[v.product_type].toLowerCase()}` });
    }
  });
export type ProductInput = z.infer<typeof productSchema>;

export const priceSchema = z.object({
  currency_code: z.string().regex(/^[A-Z]{3}$/, "Moneda inválida"),
  unit_code: z.string().regex(/^[A-Z0-9]{1,10}$/, "Unidad inválida"),
  price: z.coerce.number({ message: "Precio inválido" }).min(0, "El precio no puede ser negativo").max(99_999_999),
});

const optUuid = z.preprocess(empty, z.uuid().optional());
export const stockUnitSchema = z.object({
  serial: z.string().trim().min(1, "Escribe la serie").max(60),
  barcode: optText(80),
  product_id: z.uuid({ message: "Elige el producto" }),
  warehouse_id: z.uuid({ message: "Elige el almacén" }),
  location_id: optUuid,
  block: optText(60),
  bundle: optText(60),
  length_cm: optPositive("Largo"),
  width_cm: optPositive("Ancho"),
  qty: optPositive("Cantidad"),
  supplier_id: optUuid,
  received_on: z.preprocess(empty, z.iso.date({ message: "Fecha inválida" }).optional()),
  notes: optText(2000),
  cost_currency: z.preprocess(empty, z.string().regex(/^[A-Z]{3}$/).optional()),
  fob_cost: z.preprocess(empty, z.coerce.number({ message: "Costo FOB inválido" }).min(0).optional()),
  landed_cost: z.preprocess(empty, z.coerce.number({ message: "Costo aterrizado inválido" }).min(0).optional()),
});
export type StockUnitInput = z.infer<typeof stockUnitSchema>;

/** La cantidad inicial depende de la unidad del producto: en m² salen de las medidas; lo demás se captura. */
export function quantityError(unitCode: string, v: Pick<StockUnitInput, "length_cm" | "width_cm" | "qty">): string | null {
  if (unitCode === "M2") return v.length_cm && v.width_cm ? null : "Captura largo y ancho: los m² salen de las medidas.";
  return v.qty ? null : `Captura la cantidad en ${UNIT_SHORT[unitCode] ?? unitCode}.`;
}

export const stockInfoSchema = z.object({
  barcode: optText(80),
  block: optText(60),
  bundle: optText(60),
  supplier_id: optUuid,
  received_on: z.preprocess(empty, z.iso.date({ message: "Fecha inválida" }).optional()),
  notes: optText(2000),
});

/** Mensaje entendible para errores de la base de datos. */
export function friendlyDbError(error: { code?: string; message?: string } | null | undefined, fallback = "No se pudo guardar. Intenta de nuevo."): string {
  if (!error) return fallback;
  if (error.code === "23505") return error.message?.includes("serial") ? "Ya existe una placa con esa serie." : error.message?.includes("barcode") ? "Ese código de barras ya está en otra placa." : "Ya existe un registro con ese código.";
  if (error.code === "42501" || error.message?.includes("row-level security")) return "No tienes permiso para hacer este cambio.";
  // Mensajes propios de las funciones del ERP (vienen en español).
  if ((error.code === "23514" || error.code === "23503" || error.code === "P0001") && error.message && !error.message.includes("violates")) return error.message;
  if (error.code === "23514") return "Algún valor está fuera de lo permitido.";
  if (error.code === "23503") return "El registro relacionado no existe.";
  return fallback;
}
