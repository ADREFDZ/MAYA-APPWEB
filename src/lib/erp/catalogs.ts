/**
 * Catálogos del ERP (Fase 0): una sola definición para la pantalla, la validación y el guardado.
 * La seguridad real la ponen las políticas RLS de cada tabla; aquí solo se decide qué se muestra y qué se acepta.
 */
import { z } from "zod";

export type ColumnType = "text" | "number" | "bool" | "select" | "date";
export type CatalogColumn = {
  key: string;
  label: string;
  type: ColumnType;
  /** Opciones fijas para `select` (o se llenan en la página, p. ej. almacenes). */
  options?: { value: string; label: string }[];
  required?: boolean;
  /** Solo se escribe al crear (llaves como `code`). */
  createOnly?: boolean;
  /** Nunca editable (se muestra). */
  readOnly?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  pattern?: RegExp;
  patternHint?: string;
  width?: string;
  hint?: string;
};

export type CatalogDef = {
  table: string;
  title: string;
  /** Nombre en singular para «Agregar …». */
  singular: string;
  description: string;
  /** Columna(s) que identifican la fila. */
  key: string[];
  columns: CatalogColumn[];
  /** Permisos que pueden editar (cualquiera). */
  editors: string[];
  /** Se puede agregar filas. */
  canCreate: boolean;
  orderBy: string;
  /** Al crear: valores fijos adicionales. */
  defaults?: Record<string, unknown>;
};

const CODE = /^[a-z0-9_]{2,30}$/;
const UPPER = /^[A-Z0-9_-]{1,30}$/;
const ACTIVE: CatalogColumn = { key: "is_active", label: "Activo", type: "bool", width: "w-20" };
const CONFIG = ["erp.config.manage", "admin.config.manage"];

export const CATALOGS: CatalogDef[] = [
  {
    table: "warehouses",
    singular: "almacén",
    title: "Almacenes",
    description: "Por ahora solo León (showroom y bodega). Las demás ubicaciones se agregan cuando se confirmen.",
    key: ["id"],
    orderBy: "code",
    editors: CONFIG,
    canCreate: true,
    columns: [
      { key: "code", label: "Código", type: "text", required: true, createOnly: true, pattern: UPPER, patternHint: "MAYÚSCULAS, números o guion", width: "w-28" },
      { key: "name", label: "Nombre", type: "text", required: true, maxLength: 80 },
      { key: "branch_id", label: "Sucursal", type: "select", required: true },
      {
        key: "kind",
        label: "Tipo",
        type: "select",
        required: true,
        options: [
          { value: "cedis", label: "Centro de distribución" },
          { value: "showroom", label: "Showroom" },
          { value: "transito", label: "En tránsito" },
        ],
      },
      { key: "holds_stock", label: "Guarda inventario", type: "bool", width: "w-28", hint: "Si no, solo exhibe" },
      ACTIVE,
    ],
  },
  {
    table: "warehouse_locations",
    singular: "ubicación",
    title: "Ubicaciones",
    description: "Racks, zonas o patio dentro de cada almacén. Cada placa tendrá su ubicación.",
    key: ["id"],
    orderBy: "position",
    editors: CONFIG,
    canCreate: true,
    columns: [
      { key: "warehouse_id", label: "Almacén", type: "select", required: true, createOnly: true },
      { key: "code", label: "Código", type: "text", required: true, pattern: UPPER, patternHint: "Ej. R-01, PATIO-A", width: "w-28" },
      { key: "name", label: "Descripción", type: "text", maxLength: 80 },
      {
        key: "kind",
        label: "Tipo",
        type: "select",
        required: true,
        options: [
          { value: "rack", label: "Rack" },
          { value: "zona", label: "Zona" },
          { value: "patio", label: "Patio" },
          { value: "exhibicion", label: "Exhibición" },
          { value: "cuarentena", label: "Cuarentena (dañadas)" },
        ],
      },
      { key: "position", label: "Orden", type: "number", min: 0, max: 9999, width: "w-20" },
      ACTIVE,
    ],
  },
  {
    table: "currencies",
    singular: "moneda",
    title: "Monedas",
    description: "Monedas en que se compra y se vende.",
    key: ["code"],
    orderBy: "code",
    editors: ["admin.config.manage"],
    canCreate: true,
    columns: [
      { key: "code", label: "Código", type: "text", required: true, createOnly: true, pattern: /^[A-Z]{3}$/, patternHint: "3 letras (ISO), ej. USD", width: "w-24" },
      { key: "name", label: "Nombre", type: "text", required: true, maxLength: 60 },
      { key: "decimals", label: "Decimales", type: "number", min: 0, max: 4, width: "w-24" },
      ACTIVE,
    ],
  },
  {
    table: "exchange_rates",
    singular: "tipo de cambio",
    title: "Tipo de cambio",
    description: "Pesos por cada unidad de la moneda, por día. Cada documento guardará el tipo de cambio que usó.",
    key: ["id"],
    orderBy: "rate_date",
    editors: ["finance.fx.manage"],
    canCreate: true,
    defaults: { base_currency_code: "MXN", source: "manual" },
    columns: [
      { key: "rate_date", label: "Fecha", type: "date", required: true, width: "w-36" },
      { key: "currency_code", label: "Moneda", type: "select", required: true, width: "w-28" },
      { key: "rate", label: "Pesos por unidad", type: "number", required: true, min: 0.0001, max: 1000 },
      {
        key: "source",
        label: "Fuente",
        type: "select",
        required: true,
        width: "w-36",
        hint: "El DOF llega solo cada día hábil; si hay dos el mismo día, gana el DOF.",
        // Los mismos valores que acepta la base (exchange_rates_source_check).
        options: [
          { value: "manual", label: "Captura manual" },
          { value: "dof", label: "DOF (Banxico FIX)" },
          { value: "banxico", label: "Banxico (otro)" },
          { value: "documento", label: "De un documento" },
        ],
      },
    ],
  },
  {
    table: "units_of_measure",
    singular: "unidad",
    title: "Unidades",
    description: "Unidades de venta y de inventario. Las placas se manejan en m²; los accesorios por pieza.",
    key: ["code"],
    orderBy: "code",
    editors: ["admin.config.manage"],
    canCreate: true,
    columns: [
      { key: "code", label: "Código", type: "text", required: true, createOnly: true, pattern: UPPER, patternHint: "Ej. M2, PZA", width: "w-24" },
      { key: "name", label: "Nombre", type: "text", required: true, maxLength: 40 },
      {
        key: "dimension",
        label: "Mide",
        type: "select",
        required: true,
        options: [
          { value: "area", label: "Área" },
          { value: "pieza", label: "Piezas" },
          { value: "longitud", label: "Longitud" },
          { value: "volumen", label: "Volumen" },
          { value: "peso", label: "Peso" },
        ],
      },
      { key: "decimals", label: "Decimales", type: "number", min: 0, max: 4, width: "w-24" },
      ACTIVE,
    ],
  },
  {
    table: "payment_terms",
    singular: "condición de pago",
    title: "Condiciones de pago",
    description: "Contado, anticipo o crédito, para clientes y proveedores.",
    key: ["code"],
    orderBy: "position",
    editors: CONFIG,
    canCreate: true,
    columns: [
      { key: "code", label: "Código", type: "text", required: true, createOnly: true, pattern: CODE, patternHint: "minúsculas y guion bajo", width: "w-32" },
      { key: "name", label: "Nombre", type: "text", required: true, maxLength: 80 },
      { key: "days", label: "Días", type: "number", min: 0, max: 365, width: "w-20" },
      { key: "advance_pct", label: "% anticipo", type: "number", min: 0, max: 100, width: "w-24" },
      {
        key: "applies_to",
        label: "Aplica a",
        type: "select",
        options: [
          { value: "ambos", label: "Clientes y proveedores" },
          { value: "clientes", label: "Clientes" },
          { value: "proveedores", label: "Proveedores" },
        ],
      },
      ACTIVE,
    ],
  },
  {
    table: "tax_rates",
    singular: "impuesto",
    title: "Impuestos",
    description: "Tasas que se aplican en cotizaciones y facturas.",
    key: ["code"],
    orderBy: "code",
    editors: CONFIG,
    canCreate: true,
    columns: [
      { key: "code", label: "Código", type: "text", required: true, createOnly: true, pattern: /^[A-Z0-9_]{2,20}$/, patternHint: "Ej. IVA16", width: "w-28" },
      { key: "name", label: "Nombre", type: "text", required: true, maxLength: 60 },
      { key: "rate", label: "Tasa (0–1)", type: "number", required: true, min: 0, max: 1, width: "w-28", hint: "0.16 = 16%" },
      { key: "is_default", label: "Predeterminado", type: "bool", width: "w-28" },
      ACTIVE,
    ],
  },
  {
    table: "document_series",
    singular: "folio",
    title: "Folios",
    description: "Prefijo y consecutivo de cada documento. El consecutivo avanza solo y nunca se repite.",
    key: ["doc_type"],
    orderBy: "doc_type",
    editors: CONFIG,
    canCreate: false,
    columns: [
      { key: "name", label: "Documento", type: "text", readOnly: true },
      { key: "prefix", label: "Prefijo", type: "text", required: true, pattern: /^[A-Z0-9-]{1,10}$/, patternHint: "MAYÚSCULAS, hasta 10", width: "w-28" },
      { key: "padding", label: "Dígitos", type: "number", min: 1, max: 10, width: "w-20" },
      { key: "next_number", label: "Siguiente", type: "number", readOnly: true, width: "w-24" },
      ACTIVE,
    ],
  },
  {
    table: "inventory_adjust_reasons",
    singular: "motivo",
    title: "Motivos de ajuste",
    description: "Por qué entra o sale una placa fuera de compras y ventas. Los que piden aprobación esperan a Operaciones. La cuenta contable es la de la baja; sin cuenta, su póliza queda pendiente.",
    key: ["code"],
    orderBy: "position",
    editors: CONFIG,
    canCreate: true,
    columns: [
      { key: "code", label: "Código", type: "text", required: true, createOnly: true, pattern: CODE, patternHint: "minúsculas y guion bajo", width: "w-32" },
      { key: "name", label: "Motivo", type: "text", required: true, maxLength: 80 },
      {
        key: "direction",
        label: "Dirección",
        type: "select",
        required: true,
        options: [
          { value: "entrada", label: "Entrada" },
          { value: "salida", label: "Salida" },
          { value: "ambos", label: "Ambos" },
        ],
      },
      { key: "requires_approval", label: "Pide aprobación", type: "bool", width: "w-28" },
      { key: "account_code", label: "Cuenta contable", type: "select", hint: "Cuenta de la baja (CONTPAQi)" },
      { key: "posts_entry", label: "Genera póliza", type: "bool", width: "w-28", hint: "Apágalo en movimientos internos" },
      ACTIVE,
    ],
  },
];

export const catalogByTable = (table: string) => CATALOGS.find((c) => c.table === table);

/** Esquema de validación de una fila según su catálogo (crear o editar). */
export function rowSchema(def: CatalogDef, mode: "create" | "update", selectOptions: Record<string, string[]> = {}) {
  const shape: Record<string, z.ZodType> = {};
  for (const col of def.columns) {
    if (col.readOnly || (mode === "update" && col.createOnly)) continue;
    let s: z.ZodType;
    switch (col.type) {
      case "bool":
        s = z.boolean();
        break;
      case "number": {
        let n = z.coerce.number({ message: `${col.label}: número inválido` });
        if (col.min !== undefined) n = n.min(col.min, `${col.label}: mínimo ${col.min}`);
        if (col.max !== undefined) n = n.max(col.max, `${col.label}: máximo ${col.max}`);
        s = n;
        break;
      }
      case "date":
        s = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `${col.label}: fecha inválida`);
        break;
      case "select": {
        const allowed = col.options?.map((o) => o.value) ?? selectOptions[col.key] ?? [];
        s = z.string().refine((v) => allowed.length === 0 || allowed.includes(v), `${col.label}: opción inválida`);
        break;
      }
      default: {
        let t = z.string().trim();
        if (col.maxLength) t = t.max(col.maxLength, `${col.label}: máximo ${col.maxLength} caracteres`);
        if (col.pattern) t = t.regex(col.pattern, `${col.label}: ${col.patternHint ?? "formato inválido"}`);
        s = t;
      }
    }
    if (col.required) {
      shape[col.key] = col.type === "text" ? (s as z.ZodString).min(1, `Falta ${col.label}`) : s;
    } else {
      shape[col.key] = z.union([s, z.literal(""), z.null()]).optional().transform((v) => (v === "" ? null : v));
    }
  }
  return z.object(shape).strict();
}
