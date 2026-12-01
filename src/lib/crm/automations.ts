import { z } from "zod";
import { fieldsFor, stagesFor, type CrmKind, type FieldType, type OptionList } from "./config";
import type { BoardLayout } from "./layout";

/**
 * Reglas tipo Monday (tabla crm_rules): 1 disparador + condiciones «y solo si…» + 1 a 10 acciones.
 */

export const TRIGGERS = [
  { code: "registro_creado", label: "Cuando se crea un registro", scheduled: false },
  { code: "cambio_etapa", label: "Cuando la etapa cambia", scheduled: false },
  { code: "cambio_columna", label: "Cuando una columna cambia", scheduled: false },
  { code: "asignado", label: "Cuando se asigna un vendedor", scheduled: false },
  { code: "actividad_registrada", label: "Cuando se registra una actividad", scheduled: false },
  { code: "tiempo_en_etapa", label: "Cuando lleva cierto tiempo en una etapa", scheduled: true },
  { code: "fecha_llega", label: "Cuando llega una fecha", scheduled: true },
  { code: "periodico", label: "Cada cierto tiempo (día, semana o mes)", scheduled: true },
] as const;

export const ACTIONS = [
  { code: "avisar", label: "Avisar" },
  { code: "mover_etapa", label: "Mover a otra etapa" },
  { code: "cambiar_campo", label: "Cambiar una columna" },
  { code: "asignar", label: "Asignar vendedor" },
  { code: "asignar_rueda", label: "Asignar en rueda dentro de un equipo" },
  { code: "programar_seguimiento", label: "Programar el próximo seguimiento" },
  { code: "nota", label: "Agregar una nota al historial" },
  { code: "convertir_deal", label: "Convertir en Deal (solo leads calificados)" },
] as const;

export const OPERATORS = [
  { code: "es", label: "es", needsValue: true },
  { code: "no_es", label: "no es", needsValue: true },
  { code: "vacio", label: "está vacío", needsValue: false },
  { code: "no_vacio", label: "no está vacío", needsValue: false },
  { code: "contiene", label: "contiene", needsValue: true },
  { code: "mayor", label: "es mayor que", needsValue: true },
  { code: "menor", label: "es menor que", needsValue: true },
] as const;

export const RECIPIENTS = [
  { code: "vendedor", label: "al vendedor responsable" },
  { code: "gerencia", label: "a gerencia de ventas" },
  { code: "ambos", label: "al vendedor y a gerencia" },
  { code: "usuario", label: "a una persona" },
  { code: "equipo", label: "a un equipo" },
] as const;

export const ACTIVITY_TYPES = [
  { code: "", label: "cualquier actividad" },
  { code: "intento", label: "un intento de contacto" },
  { code: "respuesta", label: "una respuesta" },
  { code: "nota", label: "una nota" },
] as const;

export const WEEKDAYS = ["", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

export type TriggerType = (typeof TRIGGERS)[number]["code"];
export type ActionType = (typeof ACTIONS)[number]["code"];
export type Operator = (typeof OPERATORS)[number]["code"];

const CODE = /^[a-z0-9_]{1,44}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const conditionSchema = z.object({
  field: z.string().regex(CODE),
  op: z.enum(["es", "no_es", "vacio", "no_vacio", "contiene", "mayor", "menor"]),
  value: z.string().max(200).optional(),
});

const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("avisar"),
    to: z.enum(["vendedor", "gerencia", "ambos", "usuario", "equipo"]),
    user_id: z.string().regex(UUID).optional(),
    team_id: z.string().regex(UUID).optional(),
    mensaje: z.string().trim().max(300).optional(),
  }),
  z.object({ type: z.literal("mover_etapa"), to_stage: z.string().regex(CODE), motivo: z.string().regex(CODE).optional() }),
  z.object({ type: z.literal("cambiar_campo"), field: z.string().regex(CODE), value: z.string().max(200) }),
  z.object({ type: z.literal("asignar"), user_id: z.string().regex(UUID) }),
  z.object({ type: z.literal("asignar_rueda"), team_id: z.string().regex(UUID, "Elige el equipo") }),
  z.object({ type: z.literal("programar_seguimiento"), days: z.number().int().min(0).max(365) }),
  z.object({ type: z.literal("nota"), texto: z.string().trim().min(1, "Escribe la nota").max(500) }),
  z.object({ type: z.literal("convertir_deal"), business_line: z.string().regex(CODE).optional() }),
]);

export type Condition = z.infer<typeof conditionSchema>;
export type RuleAction = z.infer<typeof actionSchema>;

export const ruleSchema = z
  .object({
    id: z.string().regex(UUID).optional(),
    kind: z.enum(["lead", "deal"]),
    name: z.string().trim().min(3, "Escribe un nombre (mínimo 3 letras)").max(120),
    is_active: z.boolean(),
    trigger_type: z.enum(["registro_creado", "cambio_etapa", "cambio_columna", "asignado", "actividad_registrada", "tiempo_en_etapa", "fecha_llega", "periodico"]),
    trigger_config: z.object({
      stage: z.string().regex(CODE).optional(),
      days: z.number().int().min(0).max(365).optional(),
      desde: z.enum(["etapa", "cotizacion"]).optional(),
      min_intentos: z.number().int().min(1).max(20).nullable().optional(),
      sin_respuesta: z.boolean().optional(),
      /** Sin respuesta en los últimos N días (si no, desde que entró a la etapa). */
      sin_respuesta_dias: z.number().int().min(1).max(365).optional(),
      /** Contar días hábiles en lugar de naturales. */
      habiles: z.boolean().optional(),
      from_stage: z.string().regex(CODE).optional(),
      to_stage: z.string().regex(CODE).optional(),
      column: z.string().regex(CODE).optional(),
      to_value: z.string().max(200).optional(),
      offset_days: z.number().int().min(-365).max(365).optional(),
      activity: z.enum(["", "intento", "respuesta", "nota"]).optional(),
      frequency: z.enum(["diario", "semanal", "mensual"]).optional(),
      weekday: z.number().int().min(1).max(7).optional(),
      monthday: z.number().int().min(1).max(31).optional(),
    }),
    conditions: z.array(conditionSchema).max(10),
    actions: z.array(actionSchema).min(1, "Agrega al menos una acción").max(10),
  })
  .superRefine((r, ctx) => {
    const stages = stagesFor(r.kind).map((s) => s.code);
    const t = r.trigger_config;
    const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    if (r.trigger_type === "tiempo_en_etapa") {
      if (!t.stage || !stages.includes(t.stage)) bad(["trigger_config", "stage"], "Elige la etapa.");
      if (t.days === undefined) bad(["trigger_config", "days"], "Escribe los días.");
    }
    if (r.trigger_type === "cambio_columna" && !t.column) bad(["trigger_config", "column"], "Elige la columna.");
    if (r.trigger_type === "fecha_llega" && !t.column) bad(["trigger_config", "column"], "Elige la columna de fecha.");
    for (const s of [t.stage, t.from_stage, t.to_stage]) if (s && !stages.includes(s)) bad(["trigger_config"], "Etapa inválida.");
    const scheduled = TRIGGERS.find((x) => x.code === r.trigger_type)?.scheduled;
    r.actions.forEach((a, i) => {
      if (a.type === "mover_etapa") {
        if (!stages.includes(a.to_stage)) bad(["actions", i], "Elige a qué etapa se mueve.");
        if (r.kind === "lead" && a.to_stage === "deal") bad(["actions", i], "A Deal se llega con «Convertir en Deal».");
        if (!scheduled && r.trigger_type === "cambio_etapa") bad(["actions", i], "Para evitar cadenas, «cambio de etapa» no puede mover de etapa otra vez.");
      }
      if (a.type === "avisar" && a.to === "usuario" && !a.user_id) bad(["actions", i], "Elige a quién se avisa.");
      if (a.type === "avisar" && a.to === "equipo" && !a.team_id) bad(["actions", i], "Elige el equipo al que se avisa.");
      if (a.type === "convertir_deal" && r.kind !== "lead") bad(["actions", i], "Solo los leads se convierten en Deal.");
    });
  });

export type Rule = z.infer<typeof ruleSchema>;

export type RuleRow = Rule & {
  id: string;
  is_system: boolean;
  run_count: number;
  affected_total: number;
  last_run_at: string | null;
  last_affected: number | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

// ---------------------------------------------------------------------------
// Columnas disponibles para disparadores, condiciones y «cambiar columna»
// ---------------------------------------------------------------------------
export type RuleField = { key: string; label: string; type: FieldType | "stage" | "number" | "rating" | "dropdown"; list?: OptionList; options?: string[] };

export function ruleFields(kind: CrmKind, layout?: BoardLayout): RuleField[] {
  const base: RuleField[] = [{ key: "stage", label: "Etapa", type: "stage" }];
  for (const f of fieldsFor(kind)) if (f.type !== "longtext") base.push({ key: f.key, label: f.label, type: f.type, list: f.list });
  for (const c of layout?.custom ?? []) {
    base.push({
      key: c.key,
      label: c.label,
      type: c.type === "dropdown" ? "dropdown" : c.type === "rating" ? "rating" : c.type === "number" ? "number" : (c.type as FieldType),
      options: c.options,
    });
  }
  return base;
}

/** Campos que una regla puede escribir (los mismos que permite la base). */
export const WRITABLE: Record<CrmKind, string[]> = {
  lead: ["origin", "client_type", "location", "whatsapp_e164", "email", "instagram", "quote_sps", "disqualify_reason", "next_follow_up"],
  deal: ["business_line", "value_mxn", "expected_close", "forecast", "samples", "quote_sps", "amount_paid", "so_sps", "loss_reason", "next_follow_up"],
};

export function writableFields(kind: CrmKind, layout?: BoardLayout): RuleField[] {
  return ruleFields(kind, layout).filter((f) => f.key.startsWith("c_") || WRITABLE[kind].includes(f.key));
}

export function dateFields(kind: CrmKind, layout?: BoardLayout): RuleField[] {
  return ruleFields(kind, layout).filter((f) => f.type === "date");
}

// ---------------------------------------------------------------------------
// Frases legibles
// ---------------------------------------------------------------------------
type Labels = { field: (k: string) => string; value: (field: string, v: string) => string; person: (id?: string) => string; team?: (id?: string) => string };

const stageLabel = (kind: CrmKind, code?: string) => stagesFor(kind).find((s) => s.code === code)?.label ?? "…";

export function describeTrigger(r: Pick<Rule, "kind" | "trigger_type" | "trigger_config">, L?: Labels): string {
  const noun = r.kind === "lead" ? "un lead" : "un deal";
  const t = r.trigger_config;
  const f = (k?: string) => (k ? (L?.field(k) ?? k) : "…");
  switch (r.trigger_type) {
    case "registro_creado":
      return `Cuando se crea ${noun}`;
    case "cambio_etapa":
      if (t.from_stage && t.to_stage) return `Cuando la etapa cambia de «${stageLabel(r.kind, t.from_stage)}» a «${stageLabel(r.kind, t.to_stage)}»`;
      if (t.to_stage) return `Cuando ${noun} pasa a «${stageLabel(r.kind, t.to_stage)}»`;
      if (t.from_stage) return `Cuando ${noun} sale de «${stageLabel(r.kind, t.from_stage)}»`;
      return `Cuando ${noun} cambia de etapa`;
    case "cambio_columna":
      return t.to_value ? `Cuando «${f(t.column)}» cambia a «${L?.value(t.column ?? "", t.to_value) ?? t.to_value}»` : `Cuando «${f(t.column)}» cambia`;
    case "asignado":
      return `Cuando se asigna un vendedor a ${noun}`;
    case "actividad_registrada":
      return `Cuando se registra ${ACTIVITY_TYPES.find((a) => a.code === (t.activity ?? ""))?.label ?? "una actividad"}`;
    case "fecha_llega": {
      const off = t.offset_days ?? 0;
      const when = off === 0 ? "llega" : off > 0 ? `pasan ${off} días de` : `faltan ${-off} días para`;
      return off === 0 ? `Cuando llega la fecha de «${f(t.column)}»` : `Cuando ${when} la fecha de «${f(t.column)}»`;
    }
    case "periodico":
      return t.frequency === "semanal"
        ? `Cada ${WEEKDAYS[t.weekday ?? 1]}`
        : t.frequency === "mensual"
          ? `Cada mes, el día ${t.monthday ?? 1}`
          : "Cada día";
    default: {
      const desde = t.desde === "cotizacion" ? " desde que se envió la cotización" : "";
      const parts = [`Cuando ${noun} lleva ${t.days ?? "…"} día${t.days === 1 ? "" : "s"}${t.habiles ? " hábiles" : ""} en «${stageLabel(r.kind, t.stage)}»${desde}`];
      if (t.min_intentos) parts.push(`con ${t.min_intentos}+ intentos`);
      if (t.sin_respuesta) parts.push(t.sin_respuesta_dias ? `sin respuesta en los últimos ${t.sin_respuesta_dias} días` : "sin respuesta");
      return parts.join(", ");
    }
  }
}

export function describeCondition(c: Condition, kind: CrmKind, L?: Labels): string {
  const op = OPERATORS.find((o) => o.code === c.op);
  const field = c.field === "stage" ? "Etapa" : (L?.field(c.field) ?? c.field);
  const value = c.field === "stage" ? stageLabel(kind, c.value) : (L?.value(c.field, c.value ?? "") ?? c.value);
  return `«${field}» ${op?.label ?? c.op}${op?.needsValue ? ` «${value}»` : ""}`;
}

export function describeAction(a: RuleAction, kind: CrmKind, L?: Labels): string {
  switch (a.type) {
    case "avisar":
      if (a.to === "equipo") return `avisar al equipo ${L?.team?.(a.team_id) ?? ""}`.trim();
      return a.to === "usuario" ? `avisar a ${L?.person(a.user_id) ?? "una persona"}` : `avisar ${RECIPIENTS.find((r) => r.code === a.to)?.label ?? ""}`;
    case "mover_etapa":
      return `mover a «${stageLabel(kind, a.to_stage)}»`;
    case "cambiar_campo": {
      const v = a.value === "__hoy__" ? "hoy" : a.value === "__vacio__" ? "vacío" : (L?.value(a.field, a.value) ?? a.value);
      return `poner «${L?.field(a.field) ?? a.field}» en «${v}»`;
    }
    case "asignar":
      return `asignar a ${L?.person(a.user_id) ?? "un vendedor"}`;
    case "asignar_rueda":
      return `asignar en rueda dentro de ${L?.team?.(a.team_id) ?? "un equipo"}`;
    case "programar_seguimiento":
      return `programar seguimiento en ${a.days} días`;
    case "nota":
      return "agregar una nota al historial";
    case "convertir_deal":
      return "convertir en Deal";
  }
}

export function describeRule(r: Pick<Rule, "kind" | "trigger_type" | "trigger_config" | "conditions" | "actions">, L?: Labels) {
  return {
    when: describeTrigger(r, L),
    conditions: r.conditions.map((c) => describeCondition(c, r.kind, L)),
    actions: r.actions.map((a) => describeAction(a, r.kind, L)),
  };
}
