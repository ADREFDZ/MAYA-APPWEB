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

/** Disponibilidad comercial (en SPS: Available, OnHold, OnSO). La baja es condición física, no disponibilidad. */
export const STOCK_STATUSES = ["disponible", "apartada", "asignada", "entregada", "vendida"] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];
export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  disponible: "Disponible",
  apartada: "Apartada",
  asignada: "Asignada a pedido",
  entregada: "Entregada (sin facturar)",
  vendida: "Vendida",
};
export const STOCK_STATUS_TONE: Record<StockStatus, "ok" | "warning" | "info" | "neutral" | "danger"> = {
  disponible: "ok",
  apartada: "warning",
  asignada: "info",
  entregada: "neutral",
  vendida: "neutral",
};

/** Estado logístico (en SPS: OnPackinglist / InStock). El detalle del viaje vive en la SIPL, no en la placa. */
export const LOGISTICS_STATUSES = ["en_transito", "recibida"] as const;
export type LogisticsStatus = (typeof LOGISTICS_STATUSES)[number];
export const LOGISTICS_LABEL: Record<LogisticsStatus, string> = { en_transito: "En tránsito", recibida: "En existencia" };

/** Condición física. «Remanente» es una marca aparte (como el filtro Remnants de SPS). */
export const CONDITION_STATUSES = ["pendiente_inspeccion", "buena", "danada", "baja"] as const;
export type ConditionStatus = (typeof CONDITION_STATUSES)[number];
export const CONDITION_LABEL: Record<ConditionStatus, string> = {
  pendiente_inspeccion: "Por inspeccionar",
  buena: "Buena",
  danada: "Dañada",
  baja: "Baja",
};
export const CONDITION_TONE: Record<ConditionStatus, "ok" | "warning" | "neutral" | "danger"> = {
  pendiente_inspeccion: "warning",
  buena: "ok",
  danada: "danger",
  baja: "neutral",
};

/** Etapas de medida, igual que la ficha de SPS: Packing List, Received y Current. */
export const MEASURE_STAGES = ["packing_list", "recibida", "actual"] as const;
export type MeasureStage = (typeof MEASURE_STAGES)[number];
export const MEASURE_STAGE_LABEL: Record<MeasureStage, string> = { packing_list: "Packing list", recibida: "Recibida", actual: "Actual" };

export const COST_CONCEPT_LABEL: Record<string, string> = {
  fob: "FOB",
  flete_maritimo: "Flete marítimo",
  seguro: "Seguro",
  aduana: "Aduana",
  flete_nacional: "Flete nacional",
  maniobras: "Maniobras",
  otro: "Otro gasto",
  ajuste_tardio: "Ajuste tardío",
  saldo_inicial: "Gastos de importación (SPS)",
  gastos_embarque: "Fletes y gastos del embarque",
};

export const MOVEMENT_KINDS = ["alta", "recepcion", "salida", "devolucion", "ajuste", "reubicacion", "traspaso", "remedicion"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_KIND_LABEL: Record<MovementKind, string> = {
  alta: "Alta",
  recepcion: "Recepción",
  salida: "Salida",
  devolucion: "Devolución",
  ajuste: "Ajuste",
  reubicacion: "Reubicación",
  traspaso: "Traspaso",
  remedicion: "Re-medición",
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
  const cm = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 });
  return `${cm.format(Number(lengthCm))} × ${cm.format(Number(widthCm))} cm`;
}

// ---------------------------------------------------------------------------
// Validaciones (servidor y pantalla)
// ---------------------------------------------------------------------------
const empty = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);
const optText = (max: number) => z.preprocess(empty, z.string().trim().max(max).optional());
const optPositive = (label: string) =>
  z.preprocess(empty, z.coerce.number({ message: `${label}: número inválido` }).positive(`${label} debe ser mayor a 0`).optional());

const optUuid = z.preprocess(empty, z.uuid().optional());

export const productSchema = z
  .object({
    sku: optText(60),
    legacy_sku: optText(60),
    sku_material: z.preprocess(empty, z.string().regex(/^[0-9]{2}$/).optional()),
    sku_origin: z.preprocess(empty, z.string().regex(/^[0-9]{3}$/).optional()),
    sku_supplier: z.preprocess(empty, z.string().regex(/^[0-9]{3}$/).optional()),
    sku_finish: z.preprocess(empty, z.string().regex(/^[0-9]{2}$/).optional()),
    sku_format: z.preprocess(empty, z.string().regex(/^[0-9]{2}$/).optional()),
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
    sat_product_key: z.preprocess(empty, z.string().regex(/^[0-9]{8}$/, "La clave SAT lleva 8 dígitos").optional()),
    tariff_code: z.preprocess(empty, z.string().regex(/^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]{2})?$/, "Fracción inválida").optional()),
    thickness_mm: optPositive("Espesor"),
    default_length_cm: optPositive("Largo"),
    default_width_cm: optPositive("Ancho"),
    weight_kg: z.preprocess(empty, z.coerce.number({ message: "Peso: número inválido" }).min(0).optional()),
    notes: optText(2000),
    reorder_min_qty: optPositive("Mínimo para resurtir"),
    is_active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    // Producto nuevo (sin SKU): las 5 partes del generador son obligatorias.
    if (!v.sku) {
      for (const k of ["sku_material", "sku_origin", "sku_supplier", "sku_finish", "sku_format"] as const) {
        if (!v[k]) ctx.addIssue({ code: "custom", path: [k], message: "Elige una opción para generar el SKU" });
      }
      // Como SPS («Series Name (SAT ClaveProdServ)»): un producto nuevo sale con su clave SAT (ADR-117).
      if (!v.sat_product_key) ctx.addIssue({ code: "custom", path: ["sat_product_key"], message: "Escribe la clave SAT (8 dígitos)" });
    }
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

export const stockUnitSchema = z.object({
  serial: z.string().trim().min(1, "Escribe la serie").max(60),
  barcode: optText(80),
  product_id: z.uuid({ message: "Elige el producto" }),
  logistics_status: z.enum(LOGISTICS_STATUSES).default("recibida"),
  // En tránsito la placa todavía no tiene almacén.
  warehouse_id: optUuid,
  supplier_ref: optText(60),
  supplier_barcode: optText(80),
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
}).superRefine((v, ctx) => {
  if (v.logistics_status === "recibida" && !v.warehouse_id) ctx.addIssue({ code: "custom", path: ["warehouse_id"], message: "Elige el almacén" });
});
export type StockUnitInput = z.infer<typeof stockUnitSchema>;

/** La cantidad inicial depende de la unidad del producto: en m² salen de las medidas; lo demás se captura. */
export function quantityError(unitCode: string, v: Pick<StockUnitInput, "length_cm" | "width_cm" | "qty">): string | null {
  if (unitCode === "M2") return v.length_cm && v.width_cm ? null : "Captura largo y ancho: los m² salen de las medidas.";
  return v.qty ? null : `Captura la cantidad en ${UNIT_SHORT[unitCode] ?? unitCode}.`;
}

export const stockInfoSchema = z.object({
  barcode: optText(80),
  supplier_ref: optText(60),
  supplier_barcode: optText(80),
  is_remnant: z.preprocess(empty, z.enum(["true", "false"]).optional()),
  block: optText(60),
  bundle: optText(60),
  supplier_id: optUuid,
  received_on: z.preprocess(empty, z.iso.date({ message: "Fecha inválida" }).optional()),
  notes: optText(2000),
});

/** Recibir una placa en tránsito. Sin medidas se toma la del packing list. */
export const receiveSchema = z.object({
  warehouse_id: z.uuid({ message: "Elige el almacén" }),
  location_id: optUuid,
  length_cm: optPositive("Largo"),
  width_cm: optPositive("Ancho"),
  qty: optPositive("Cantidad"),
  received_on: z.preprocess(empty, z.iso.date({ message: "Fecha inválida" }).optional()),
  condition: z.preprocess(empty, z.enum(["pendiente_inspeccion", "buena", "danada"]).optional()),
  notes: optText(1000),
});

export const measureSchema = z.object({
  length_cm: z.coerce.number({ message: "Largo: número inválido" }).positive("Largo debe ser mayor a 0").max(999999),
  width_cm: z.coerce.number({ message: "Ancho: número inválido" }).positive("Ancho debe ser mayor a 0").max(999999),
});

/** Mensaje entendible para errores de la base de datos. */
export function friendlyDbError(error: { code?: string; message?: string } | null | undefined, fallback = "No se pudo guardar. Intenta de nuevo."): string {
  if (!error) return fallback;
  if (error.code === "23505") return error.message?.includes("serial") ? "Ya existe una placa con esa serie." : error.message?.includes("barcode") ? "Ese código de barras ya está en otra placa." : "Ya existe un registro con ese código.";
  if (error.code === "42501" && error.message && !error.message.includes("row-level security") && !error.message.includes("permission denied")) return error.message;
  if (error.code === "42501" || error.message?.includes("row-level security")) return "No tienes permiso para hacer este cambio.";
  // Mensajes propios de las funciones del ERP (vienen en español).
  if ((error.code === "23514" || error.code === "23503" || error.code === "P0001") && error.message && !error.message.includes("violates")) return error.message;
  if (error.code === "23514") return "Algún valor está fuera de lo permitido.";
  if (error.code === "23503") return "El registro relacionado no existe.";
  return fallback;
}

// ---------------------------------------------------------------------------
// Generador de SKU (ADR-037): material 2 + origen 3 + proveedor 3 + acabado 2 + formato 2 + consecutivo 3.
// La pantalla solo muestra el código base; el consecutivo lo asigna la base de datos al guardar.
// ---------------------------------------------------------------------------
export const SKU_PARTS = [
  { key: "sku_material", kind: "material", label: "Tipo de material", digits: 2 },
  { key: "sku_origin", kind: "origen", label: "Lugar de origen", digits: 3 },
  { key: "sku_supplier", kind: "proveedor", label: "Proveedor", digits: 3 },
  { key: "sku_finish", kind: "acabado", label: "Acabado", digits: 2 },
  { key: "sku_format", kind: "formato", label: "Formato", digits: 2 },
] as const;
export type SkuPartKey = (typeof SKU_PARTS)[number]["key"];

/** Código base (12 dígitos) o null si falta alguna parte o no tiene sus dígitos. */
export function skuBase(parts: Partial<Record<SkuPartKey, string | null | undefined>>): string | null {
  let out = "";
  for (const p of SKU_PARTS) {
    const v = parts[p.key] ?? "";
    if (!new RegExp(`^[0-9]{${p.digits}}$`).test(v)) return null;
    out += v;
  }
  return out;
}
