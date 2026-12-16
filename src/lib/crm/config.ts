/**
 * CRM según «CRM - Propuesta.xlsx» (ADR-016): etapas, columnas y reglas.
 * Las etapas y reglas son fijas (las usan las automatizaciones de la base);
 * los textos de las listas (origen, tipo de cliente, motivos…) se editan en Administración.
 */

export type CrmKind = "lead" | "deal";

export type StageDef = {
  code: string;
  number: string;
  label: string;
  color: string;
  /** Qué hace el vendedor en esta etapa (hoja de estatus de la propuesta). */
  guide: string;
  /** Etapa final: ya no genera seguimiento. */
  closed?: boolean;
};

export const LEAD_STAGES: StageDef[] = [
  { code: "por_contactar", number: "1", label: "Por contactar", color: "#D9822B", guide: "Primer mensaje en máximo 2 días." },
  { code: "contactado_sin_respuesta", number: "2", label: "Contactado sin respuesta", color: "#D45D3C", guide: "3 intentos en 2 semanas; si no responde pasa a No calificado." },
  { code: "contactado_con_respuesta", number: "3", label: "Contactado con respuesta", color: "#2A9488", guide: "Seguimiento cada semana por 3 semanas hasta calificarlo." },
  { code: "calificado", number: "4.1", label: "Calificado", color: "#4C9A3F", guide: "Seguimiento mensual hasta que pida cotización." },
  { code: "no_calificado", number: "4.2", label: "No calificado", color: "#B4473C", guide: "Registrar el motivo.", closed: true },
  { code: "deal", number: "5", label: "Deal", color: "#1F1F1F", guide: "Pidió cotización: ya vive en Deals.", closed: true },
];

export const DEAL_STAGES: StageDef[] = [
  { code: "cotizacion_solicitada", number: "1", label: "Cot. Solicitada", color: "#3B73C4", guide: "El cliente pidió precio y se abrió el QUOTE SPS. Enviar la cotización en máximo 3 días hábiles." },
  { code: "cotizacion_enviada", number: "2", label: "Cot. Enviada", color: "#C2477E", guide: "El cliente ya tiene la cotización. Secuencia: 3 días, semana 1, 3, 6 y 12; cada intento cambia de canal y aporta algo nuevo." },
  { code: "en_negociacion", number: "3", label: "Cot. En Negociación", color: "#7A4FB0", guide: "Pidió cambios, precio u otro material. Responder en 24–48 h; contacto mínimo cada semana; 14 días sin respuesta regresa a Enviada." },
  { code: "en_pausa", number: "4", label: "Cot. En Pausa", color: "#C9A227", guide: "Respondió pero pidió esperar. Contacto cada mes." },
  { code: "ganada", number: "5", label: "Deals Ganados", color: "#2E8B57", guide: "El cliente hizo un pago. Registrar la SO SPS.", closed: true },
  { code: "perdida", number: "6", label: "Deals Perdidos", color: "#B4473C", guide: "No compra. Siempre con motivo de pérdida.", closed: true },
];

/** «Puede pasar a…» de la hoja de estatus. Ganados y Perdidos son finales. */
export const DEAL_MOVES: Record<string, string[]> = {
  cotizacion_solicitada: ["cotizacion_enviada"],
  cotizacion_enviada: ["en_negociacion", "en_pausa", "ganada", "perdida"],
  en_negociacion: ["en_pausa", "ganada", "perdida"],
  en_pausa: ["en_negociacion", "ganada", "perdida"],
  ganada: [],
  perdida: [],
};

export function stagesFor(kind: CrmKind): StageDef[] {
  return kind === "lead" ? LEAD_STAGES : DEAL_STAGES;
}

export function stageOf(kind: CrmKind, code: string): StageDef | undefined {
  return stagesFor(kind).find((s) => s.code === code);
}

/** Listas editables (tabla crm_options). */
export type OptionList =
  | "origen"
  | "tipo_cliente"
  | "motivo_no_calificado"
  | "linea_negocio"
  | "pronostico"
  | "motivo_perdida"
  | "negocio"
  | "tipo_proyecto"
  | "anticipo"
  | "rol_contacto";

export const OPTION_LISTS: { list: OptionList; label: string; usedIn: string }[] = [
  { list: "origen", label: "Origen", usedIn: "Leads" },
  { list: "tipo_cliente", label: "Tipo de cliente", usedIn: "Leads" },
  { list: "motivo_no_calificado", label: "Motivo de no calificado", usedIn: "Leads" },
  { list: "linea_negocio", label: "Línea de negocio", usedIn: "Deals" },
  { list: "pronostico", label: "Pronóstico", usedIn: "Deals" },
  { list: "motivo_perdida", label: "Motivo de pérdida", usedIn: "Deals" },
  { list: "negocio", label: "Negocio", usedIn: "Deals" },
  { list: "tipo_proyecto", label: "Tipo de proyecto", usedIn: "Deals" },
  { list: "anticipo", label: "% Anticipo", usedIn: "Deals" },
  { list: "rol_contacto", label: "Rol del contacto en el proyecto", usedIn: "Deals" },
];

export type FieldType = "text" | "longtext" | "phone" | "email" | "date" | "money" | "bool" | "option" | "owner" | "number" | "dropdown" | "link" | "file" | "rating";

export type FieldDef = {
  key: string;
  label: string;
  type: FieldType;
  list?: OptionList;
  /** Ancho de la columna en la tabla. */
  width?: string;
  /** Solo se muestra como columna en estas etapas (si no, en todas). */
  stages?: string[];
  /** No se muestra como columna; solo en el detalle. */
  detailOnly?: boolean;
  /** Nombre corto para el encabezado de la tabla (el completo sale al pasar el cursor y en el detalle). */
  short?: string;
  /** Columna disponible pero oculta de entrada (se muestra con «Columnas»). ADR-085. */
  hiddenByDefault?: boolean;
  /** Columnas propias de tipo lista. */
  options?: string[];
  multiple?: boolean;
  /** Se llena solo (fecha de ingreso, última actualización): no se edita. */
  readonly?: boolean;
  /** Solo gerencia y dirección (crm.config.manage) la editan; los demás la leen. */
  managerOnly?: boolean;
  /** Formato obligatorio (p. ej. folios de SPS: QUOTE 1822-1, SO 1383). */
  pattern?: { regex: RegExp; message: string };
  /** Bloque de la hoja «Columnas del tablero». */
  block?: string;
  /** Moneda de las columnas de dinero (MXN si no se indica). */
  currency?: "MXN" | "USD";
  /** Columna con la persona que hizo el cambio (se muestra su avatar junto a la fecha, como Monday). */
  byKey?: string;
  byLabel?: string;
};

export const LEAD_FIELDS: FieldDef[] = [
  // Orden y columnas visibles de entrada (ADR-085): Lead, Origen, Ubicación, Seguimiento, Comentarios, Vendedor.
  { key: "origin", label: "Origen", type: "option", list: "origen", width: "w-40" },
  { key: "location", label: "Ubicación", type: "text", width: "w-28" },
  { key: "next_follow_up", label: "Próx. seguimiento", short: "Seguimiento", type: "date", width: "w-36" },
  { key: "comments", label: "Comentarios", type: "longtext", width: "w-40" },
  { key: "owner_id", label: "Vendedor", type: "owner", width: "w-36" },
  { key: "project", label: "Proyecto", type: "text", width: "w-40", hiddenByDefault: true },
  { key: "company", label: "Empresa", type: "text", width: "w-40", hiddenByDefault: true },
  { key: "contact_name", label: "Contacto", type: "text", width: "w-40", hiddenByDefault: true },
  { key: "email", label: "Correo", type: "email", width: "w-44", hiddenByDefault: true },
  { key: "whatsapp_e164", label: "Teléfono", type: "phone", width: "w-36", hiddenByDefault: true },
  { key: "client_type", label: "Tipo de cliente", type: "option", list: "tipo_cliente", width: "w-32", hiddenByDefault: true },
  { key: "quote_sps", label: "Cotización SPS", type: "text", width: "w-32", stages: ["calificado", "deal"] },
  { key: "disqualify_reason", label: "Motivo de descarte", short: "Motivo", type: "option", list: "motivo_no_calificado", width: "w-44", stages: ["no_calificado"] },
  { key: "comments_aa", label: "Comentarios AA", type: "longtext", width: "w-56", managerOnly: true, hiddenByDefault: true },
  { key: "created_at", byKey: "created_by", byLabel: "Registró", label: "Fecha de ingreso", short: "Ingreso", type: "date", width: "w-32", readonly: true, hiddenByDefault: true },
  { key: "assigned_at", byKey: "assigned_by", byLabel: "Asignó", label: "Fecha de asignación", short: "Asignación", type: "date", width: "w-32", readonly: true, hiddenByDefault: true },
  { key: "updated_at", byKey: "updated_by", byLabel: "Modificó", label: "Última actualización", short: "Actualizado", type: "date", width: "w-32", readonly: true, hiddenByDefault: true },
  { key: "instagram", label: "Instagram", type: "text", detailOnly: true },
  { key: "past_comments", label: "Comentarios pasados", type: "longtext", detailOnly: true },
];

/** Folios reales de SPS: QUOTE = oportunidad-versión («1822-1»); SO = número de pedido («1383»). */
const SPS_QUOTE = { regex: /^\d{3,6}-\d{1,2}$/, message: "Usa el folio de SPS: oportunidad-versión, p. ej. 1822-1." };
const SPS_SO = { regex: /^\d{3,6}$/, message: "Usa el número de pedido de SPS, p. ej. 1383." };

/** Columnas de Deals en los cinco bloques de la hoja, de izquierda a derecha. «Deal» y «Estatus» van fijos al inicio. */
export const DEAL_FIELDS: FieldDef[] = [
  // Visibles de entrada (ADR-085): avance, seguimiento, cierre, valor en pesos y vendedor; el resto en «Columnas».
  { key: "next_follow_up", label: "Próximo seguimiento", short: "Seguimiento", type: "date", width: "w-36", block: "Qué sigue" },
  { key: "expected_close", label: "Fecha estimada de cierre", short: "Cierre", type: "date", width: "w-32", block: "Valor" },
  { key: "value_mxn", label: "Valor (MXN S/IVA)", short: "Valor MXN", type: "money", width: "w-32", block: "Valor" },
  { key: "owner_id", label: "Vendedor", type: "owner", width: "w-32", block: "Identificación" },
  { key: "comments", label: "Comentarios", type: "longtext", width: "w-56", block: "Fin", hiddenByDefault: true },
  { key: "loss_reason", label: "Motivo pérdida", type: "option", list: "motivo_perdida", width: "w-44", block: "Negociación y cierre", stages: ["perdida"] },
  { key: "quote_sps", label: "Quote SPS", type: "text", width: "w-28", block: "Identificación", pattern: SPS_QUOTE, hiddenByDefault: true },
  { key: "business_line", label: "Línea de negocio", type: "option", list: "linea_negocio", width: "w-36", block: "Valor", hiddenByDefault: true },
  { key: "sps_mxn", label: "SPS (MXN S/IVA)", short: "SPS MXN", type: "money", width: "w-36", block: "Valor", hiddenByDefault: true },
  { key: "forecast", label: "Pronóstico", type: "option", list: "pronostico", width: "w-40", block: "Negociación y cierre", hiddenByDefault: true },
  { key: "samples", label: "Muestras", type: "bool", width: "w-24", block: "Negociación y cierre", hiddenByDefault: true },
  { key: "so_sps", label: "SPS SO", type: "text", width: "w-28", block: "Negociación y cierre", pattern: SPS_SO, hiddenByDefault: true },
  { key: "location", label: "Ubicación", type: "text", width: "w-32", block: "Identificación", hiddenByDefault: true },
  // Muestra el contacto principal de «Contactos del proyecto» (ADR-057); si no hay, el texto que venía de Monday.
  // Se edita desde el deal (Contactos del proyecto), no en la celda.
  { key: "contact_name", label: "Contacto", type: "text", width: "w-40", block: "Identificación", readonly: true, hiddenByDefault: true },
  { key: "comments_aa", label: "Comentarios AA", type: "longtext", width: "w-56", block: "Fin", managerOnly: true, hiddenByDefault: true },
  { key: "created_at", byKey: "created_by", byLabel: "Registró", label: "Fecha de ingreso", short: "Ingreso", type: "date", width: "w-32", block: "Fin", readonly: true, hiddenByDefault: true },
  { key: "updated_at", byKey: "updated_by", byLabel: "Modificó", label: "Última actualización", short: "Actualizado", type: "date", width: "w-32", block: "Fin", readonly: true, hiddenByDefault: true },
  { key: "closed_at", label: "Fecha de cierre real", short: "Cierre real", type: "date", width: "w-32", block: "Negociación y cierre", readonly: true, hiddenByDefault: true },
  { key: "negocio", label: "Negocio", type: "option", list: "negocio", width: "w-32", block: "Valor", hiddenByDefault: true },
  { key: "project_type", label: "Tipo de proyecto", type: "option", list: "tipo_proyecto", width: "w-32", block: "Valor", hiddenByDefault: true },
  { key: "advance_pct", label: "% Anticipo", type: "option", list: "anticipo", width: "w-28", block: "Negociación y cierre", hiddenByDefault: true },
  { key: "value_usd", label: "Valor (USD S/IVA)", short: "Valor USD", type: "money", width: "w-36", block: "Valor", currency: "USD", hiddenByDefault: true },
  { key: "amount_paid", label: "Monto pagado", type: "money", detailOnly: true },
];

/**
 * Valor del deal que viene de una cotización o pedido (ADR-061): no se edita a mano.
 * Devuelve el documento («Cotización 9004-2», «Pedido 9004») o null si se puede editar.
 */
export function docValueLock(record: Record<string, unknown>, key: string): string | null {
  if (key !== "value_mxn" && key !== "value_usd" && key !== "sps_mxn") return null;
  const source = record.value_source;
  if (!source || source === "manual") return null;
  return typeof record.value_ref === "string" && record.value_ref ? record.value_ref : "una cotización o pedido";
}

/** Enlace al documento del ERP de una línea «documento» del historial (ADR-062). */
export function docHref(refType: string | null | undefined, refId: string | null | undefined): string | null {
  if (!refId) return null;
  if (refType === "cotizacion") return `/erp/sales/cotizaciones/${refId}`;
  if (refType === "pedido") return `/erp/sales/pedidos/${refId}`;
  if (refType === "remision") return `/erp/sales/remisiones/${refId}`;
  return null;
}

/** Filtro del historial: todo, lo que registra ventas (seguimiento) o lo del ERP (documentos). */
export type HistoryFilter = "todo" | "seguimiento" | "documentos";
export function matchesHistoryFilter(kind: string, filter: HistoryFilter): boolean {
  if (filter === "todo") return true;
  return filter === "documentos" ? kind === "documento" : kind !== "documento";
}

export function fieldsFor(kind: CrmKind): FieldDef[] {
  return kind === "lead" ? LEAD_FIELDS : DEAL_FIELDS;
}

export function columnsFor(kind: CrmKind, stage: string): FieldDef[] {
  return fieldsFor(kind).filter((f) => !f.detailOnly && (!f.stages || f.stages.includes(stage)));
}

/** Campos obligatorios para entrar a una etapa. */
export const REQUIRED_FOR_STAGE: Record<CrmKind, Record<string, string[]>> = {
  lead: {
    calificado: ["client_type", "location"],
    no_calificado: ["disqualify_reason"],
  },
  // «a|b» = basta con uno de los dos (valor en MXN o en USD).
  deal: {
    cotizacion_enviada: ["quote_sps", "value_mxn|value_usd"],
    en_negociacion: ["value_mxn|value_usd"],
    ganada: ["so_sps", "value_mxn|value_usd"],
    perdida: ["loss_reason"],
  },
};

export type CrmRecord = Record<string, unknown> & { id: string; stage: string };

function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
}

/** Campos que faltan para poder mover el registro a la etapa indicada. */
export function missingForStage(kind: CrmKind, stage: string, record: Record<string, unknown>): FieldDef[] {
  const keys = REQUIRED_FOR_STAGE[kind][stage] ?? [];
  const fields = fieldsFor(kind);
  const missing: FieldDef[] = [];
  for (const k of keys) {
    const alternatives = k.split("|");
    if (alternatives.some((a) => !isEmpty(record[a]))) continue;
    const f = fields.find((x) => x.key === alternatives[0])!;
    missing.push(alternatives.length > 1 ? { ...f, label: `${f.label} (o el valor en USD)` } : f);
  }
  // «Otro» como motivo de pérdida exige el detalle en Comentarios.
  if (kind === "deal" && stage === "perdida" && record.loss_reason === "otro" && isEmpty(record.comments)) {
    missing.push(fields.find((f) => f.key === "comments")!);
  }
  return missing;
}

/**
 * Leads: un lead pasa a «Deal» solo con «Convertir en Deal».
 * Deals: solo los movimientos de la hoja; gerencia y dirección (`canOverride`) pueden corregir cualquiera.
 */
export function canMoveTo(kind: CrmKind, from: string, to: string, hasDeal = false, canOverride = false): { ok: boolean; reason?: string } {
  if (from === to) return { ok: false };
  if (kind === "lead" && hasDeal) return { ok: false, reason: "Este lead ya es Deal: queda como historial y se trabaja en Deals." };
  if (kind === "lead" && to === "deal") return { ok: false, reason: "Usa «Convertir en Deal» para crear la cotización." };
  if (kind === "lead" && from === "deal") return { ok: false, reason: "Este lead ya es un Deal; continúa en Deals." };
  if (kind === "deal" && !canOverride && !(DEAL_MOVES[from] ?? []).includes(to)) {
    const label = (c: string) => DEAL_STAGES.find((s) => s.code === c)?.label ?? c;
    const next = DEAL_MOVES[from] ?? [];
    return {
      ok: false,
      reason: next.length
        ? `De «${label(from)}» solo puede pasar a: ${next.map(label).join(", ")}.`
        : `«${label(from)}» es etapa final. Si fue un error, pide a gerencia que lo corrija.`,
    };
  }
  return { ok: true };
}

/** Días completos desde una fecha (para «días en etapa»). */
export function daysSince(iso: string, now: Date = new Date()): number {
  const ms = now.getTime() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
}

/** Estado del próximo seguimiento respecto a hoy (fecha local YYYY-MM-DD). */
export function followUpState(date: string | null | undefined, today: string): "none" | "overdue" | "today" | "upcoming" {
  if (!date) return "none";
  if (date < today) return "overdue";
  if (date === today) return "today";
  return "upcoming";
}

export function todayInMexico(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(now);
}

const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const moneyUsd = new Intl.NumberFormat("es-MX", { style: "currency", currency: "USD", currencyDisplay: "code", maximumFractionDigits: 0 });
export function formatMoney(v: unknown, currency: "MXN" | "USD" = "MXN"): string {
  const n = typeof v === "number" ? v : Number(v);
  return v === null || v === undefined || v === "" || Number.isNaN(n) ? "—" : (currency === "USD" ? moneyUsd : money).format(n);
}

/** +524777040874 → +52 477 704 0874 (otros países se muestran tal cual). */
export function formatPhone(v: string | null | undefined): string {
  if (!v) return "—";
  const m = /^\+52(1?)(\d{3})(\d{3})(\d{4})$/.exec(v);
  return m ? `+52 ${m[2]} ${m[3]} ${m[4]}` : v;
}

export function formatDate(d: string | null | undefined): string {
  if (!d) return "—";
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

export const ACTIVITY_KINDS = [
  { code: "intento", label: "Intento de contacto" },
  { code: "respuesta", label: "Respondió" },
  { code: "nota", label: "Nota" },
] as const;

export const ACTIVITY_CHANNELS = [
  { code: "whatsapp", label: "WhatsApp" },
  { code: "llamada", label: "Llamada" },
  { code: "correo", label: "Correo" },
  { code: "visita", label: "Visita" },
  { code: "otro", label: "Otro" },
] as const;
