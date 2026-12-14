/**
 * Lógica pura del bot de ruteo de WhatsApp (sin red ni base de datos).
 * La usa la Edge Function `whatsapp-webhook` y se prueba con Vitest.
 * Reglas: docs/12 §4 · Textos aprobados por Adrian Fernandez (5 nov 2026).
 */

export type BotStep = "start" | "awaiting_intent" | "awaiting_location" | "awaiting_region" | "awaiting_answer" | "done";

export type Inbound =
  | { kind: "text"; text: string }
  | { kind: "button"; id: string; title: string }
  | { kind: "list"; id: string; title: string }
  | { kind: "other"; label: string }; // audio, imagen, ubicación, etc.

export type RegionAlias = { normalized: string; regionId: string };
export type RegionOption = { id: string; name: string };

export type ConversationState = {
  step: BotStep;
  pausedUntil: Date | null;
};

export type MenuAction = "ubicacion" | "registro" | "mensaje" | "chat";

/** Datos que el bot de menú puede preguntar (se guardan con la misma clave que usa el asistente). */
export const QUESTION_KEYS = ["nombre", "empresa", "ofrece", "origen", "necesidad", "material", "correo"] as const;
export type QuestionKey = (typeof QUESTION_KEYS)[number];
/** Pregunta abierta que el bot hace antes de registrar la solicitud (máx. 3 por opción). */
export type MenuQuestion = { key: QuestionKey; text: string };
export const MAX_QUESTIONS = 3;
/** Respuestas: texto corto; lo demás se recorta. */
export const MAX_ANSWER = 300;

export type MenuOption = {
  id: string;
  title: string;
  description: string | null;
  action: MenuAction;
  reply: string;
  routingContactId: string | null;
  keywords: string[];
  questions: MenuQuestion[];
};

export type Decision =
  | { type: "ignore"; reason: "paused" }
  | { type: "send_menu"; nextStep: "awaiting_intent"; retry: boolean }
  | { type: "option"; option: MenuOption }
  | { type: "ask_region"; nextStep: "awaiting_region"; locationText: string }
  | { type: "register_prospect"; regionId?: string; locationText?: string; reason: string }
  | { type: "handoff"; reason: string; locationText?: string }
  | { type: "answer"; text: string };

export const BUTTON_IDS = {
  cotizar: "intent_cotizar",
  proveedor: "intent_proveedor",
  otro: "intent_otro",
} as const;
export const REGION_ROW_PREFIX = "region_";

/** Días que el bot guarda silencio con un número después de canalizarlo (si no hay configuración). */
export const PAUSE_DAYS = 7;

/** minúsculas, sin acentos, solo letras/números separados por un espacio. */
export function normalizeText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Busca la región por estado, ciudad o abreviatura. Coincide por palabras completas
 * y gana el alias más largo ("nuevo leon" le gana a "leon").
 */
export function matchRegion(text: string, aliases: RegionAlias[]): RegionAlias | null {
  const haystack = ` ${normalizeText(text)} `;
  if (haystack.trim() === "") return null;
  let best: RegionAlias | null = null;
  for (const alias of aliases) {
    const needle = ` ${normalizeText(alias.normalized)} `;
    if (needle.trim() === "") continue;
    if (haystack.includes(needle) && (!best || needle.length > best.normalized.length + 2)) {
      best = alias;
    }
  }
  return best;
}

const HUMAN_WORDS = ["persona", "asesor", "asesora", "humano", "alguien", "ejecutivo", "ejecutiva", "agente"];
function hasAny(normalized: string, words: string[]): boolean {
  const padded = ` ${normalized} `;
  return words.some((w) => padded.includes(` ${w} `));
}

export function wantsHuman(text: string): boolean {
  const n = normalizeText(text);
  return /\b(hablar|comunicar|contactar|atender)\b/.test(n) && hasAny(n, HUMAN_WORDS);
}

export const OPTION_ID_PREFIX = "opt_";

/** Ids de botones de versiones anteriores del bot → acción equivalente. */
const LEGACY_IDS: Record<string, MenuAction> = {
  [BUTTON_IDS.cotizar]: "ubicacion",
  [BUTTON_IDS.proveedor]: "registro",
  [BUTTON_IDS.otro]: "chat",
};

/** Opción elegida por botón, lista, número ("2") o palabras clave/título en texto libre. */
export function selectOption(input: Inbound, options: MenuOption[]): MenuOption | null {
  if (options.length === 0) return null;
  if (input.kind === "button" || input.kind === "list") {
    if (input.id.startsWith(OPTION_ID_PREFIX)) {
      const hit = options.find((o) => `${OPTION_ID_PREFIX}${o.id}` === input.id);
      if (hit) return hit;
    }
    const legacy = LEGACY_IDS[input.id];
    if (legacy) return options.find((o) => o.action === legacy) ?? null;
  }
  const raw = input.kind === "text" ? input.text : input.kind === "other" ? "" : input.title;
  const n = normalizeText(raw);
  if (!n) return null;
  if (/^\d{1,2}$/.test(n)) return options[Number(n) - 1] ?? null;

  const padded = ` ${n} `;
  const byTitle = options.find((o) => {
    const t = normalizeText(o.title);
    return t !== "" && padded.includes(` ${t} `);
  });
  if (byTitle) return byTitle;

  let best: MenuOption | null = null;
  let bestHits = 0;
  for (const o of options) {
    const hits = o.keywords.filter((k) => {
      const kw = normalizeText(k);
      return kw !== "" && padded.includes(` ${kw} `);
    }).length;
    if (hits > bestHits) {
      best = o;
      bestHits = hits;
    }
  }
  return best;
}

function inboundText(input: Inbound): string {
  if (input.kind === "text") return input.text;
  if (input.kind === "other") return "";
  return input.title;
}

/** Decide el siguiente paso de la conversación. */
export function decide(
  state: ConversationState,
  input: Inbound,
  aliases: RegionAlias[],
  regions: RegionOption[],
  options: MenuOption[],
  now: Date = new Date(),
): Decision {
  if (state.pausedUntil && state.pausedUntil > now) return { type: "ignore", reason: "paused" };

  const text = inboundText(input);

  // En cualquier momento: pedir hablar con una persona → se atiende en el chat (docs/12 §4.4).
  if (text && wantsHuman(text)) return { type: "handoff", reason: "Pidió hablar con una persona" };

  // Conversación nueva o reactivada tras la pausa.
  const step: BotStep = state.step === "done" ? "start" : state.step;
  const tapped = input.kind === "button" || input.kind === "list";

  if (step === "start") {
    const option = tapped ? selectOption(input, options) : null;
    return option ? { type: "option", option } : { type: "send_menu", nextStep: "awaiting_intent", retry: false };
  }

  if (step === "awaiting_intent") {
    const option = selectOption(input, options);
    return option ? { type: "option", option } : { type: "send_menu", nextStep: "awaiting_intent", retry: true };
  }

  if (step === "awaiting_location") {
    // Tocar otra opción del menú cambia de rumbo.
    const option = tapped ? selectOption(input, options) : null;
    if (option && option.action !== "ubicacion") return { type: "option", option };
    const hit = matchRegion(text, aliases);
    if (hit) return { type: "register_prospect", regionId: hit.regionId, locationText: text, reason: `Ubicación reconocida: "${hit.normalized}"` };
    return { type: "ask_region", nextStep: "awaiting_region", locationText: text };
  }

  if (step === "awaiting_answer") {
    // Tocar otra opción del menú cambia de rumbo; cualquier otra cosa es la respuesta.
    const option = tapped ? selectOption(input, options) : null;
    if (option) return { type: "option", option };
    const answer = input.kind === "other" ? `(${input.label})` : text;
    return { type: "answer", text: answer };
  }

  // awaiting_region
  if (input.kind === "list" && input.id.startsWith(REGION_ROW_PREFIX)) {
    const regionId = input.id.slice(REGION_ROW_PREFIX.length);
    if (regions.some((r) => r.id === regionId)) return { type: "register_prospect", regionId, reason: "Eligió la región en la lista" };
  }
  const hit = matchRegion(text, aliases);
  if (hit) return { type: "register_prospect", regionId: hit.regionId, locationText: text, reason: `Ubicación reconocida: "${hit.normalized}"` };
  // Sin región reconocida: se registra igual y el administrador decide a quién asignarlo.
  return { type: "register_prospect", locationText: text || undefined, reason: "No se identificó la región" };
}

/** Hasta 3 opciones se muestran como botones; de 4 a 10, como lista. */
export const MAX_BUTTONS = 3;
export const MAX_OPTIONS = 10;
export function menuMode(count: number): "buttons" | "list" {
  return count <= MAX_BUTTONS ? "buttons" : "list";
}

// ---------------------------------------------------------------------------
// Textos (tono MAYA: sobrio, de usted). Se editan en la app (tabla bot_messages);
// estos son los valores por omisión si la tabla no tiene el mensaje.
// ---------------------------------------------------------------------------

export type MessageKey =
  | "bienvenida"
  | "menu_repetir"
  | "pedir_ubicacion"
  | "pedir_region"
  | "canalizado_region"
  | "registro_prospecto"
  | "canalizado_compras"
  | "atencion_en_chat"
  | "fuera_de_horario"
  | "despedida";

export type MenuButton = { id: string; title: string };
export type BotMessage = { body: string; buttons: MenuButton[] | null; listButton: string | null; active: boolean };
export type BotMessages = Record<MessageKey, BotMessage>;

const msg = (body: string, extra: Partial<BotMessage> = {}): BotMessage => ({
  body,
  buttons: null,
  listButton: null,
  active: true,
  ...extra,
});

export const DEFAULT_MESSAGES: BotMessages = {
  bienvenida: msg("Bienvenido a MAYA Stone Imports.\nPara dirigir su mensaje a la persona indicada, elija una opción.", {
    listButton: "Ver opciones",
  }),
  menu_repetir: msg("Para dirigir su mensaje a la persona indicada, elija una de estas opciones."),
  pedir_ubicacion: msg("¿En qué estado o ciudad se ubica su proyecto?"),
  pedir_region: msg("No identificamos la ubicación. Elija la región de su proyecto.", { listButton: "Ver regiones" }),
  canalizado_region: msg("Gracias. Le compartimos el contacto de {nombre}, responsable de la región {region}, quien dará seguimiento a su proyecto."),
  registro_prospecto: msg("Gracias. Nuestro equipo de ventas ya tiene sus datos y se pondrá en contacto con usted en un lapso máximo de 48 horas para brindarle una solución a su proyecto."),
  canalizado_compras: msg("Gracias por su interés en colaborar con MAYA. Le compartimos el contacto del área de Compras, que evaluará su propuesta."),
  atencion_en_chat: msg("Gracias. Un asesor de MAYA le escribirá en este mismo chat a la brevedad."),
  fuera_de_horario: msg("Recibimos su mensaje fuera de nuestro horario de atención. Quedó registrado y le daremos seguimiento en cuanto abramos.", { active: false }),
  despedida: msg("MAYA Stone Imports · Curaduría de piedra natural.", { active: false }),
};

/** Menú por omisión (si la tabla bot_menu_options no existe o está vacía). */
export const DEFAULT_OPTIONS: MenuOption[] = [
  { id: "default-cotizar", title: "Cotizar proyecto", description: null, action: "ubicacion", reply: "¿En qué estado o ciudad se ubica su proyecto?", routingContactId: null, keywords: ["cotizar", "cotizacion", "precio", "presupuesto", "proyecto"], questions: [] },
  { id: "default-proveedor", title: "Soy proveedor", description: null, action: "registro", reply: "Gracias por su interés en colaborar con MAYA. El área de Compras ya tiene sus datos, revisará su propuesta y se pondrá en contacto con usted.", routingContactId: null, keywords: ["proveedor", "distribuidor", "fabricante", "ofrecemos"], questions: [] },
  { id: "default-otro", title: "Otro tema", description: null, action: "chat", reply: "Gracias. Un asesor de MAYA le escribirá en este mismo chat a la brevedad.", routingContactId: null, keywords: [], questions: [] },
];

export type MenuOptionRow = {
  id: string;
  title: string;
  description: string | null;
  action: string;
  reply: string;
  routing_contact_id: string | null;
  keywords: string[] | null;
  questions?: unknown;
  is_active: boolean;
};

/** Preguntas válidas de una opción (clave conocida, sin repetir, texto 1–1024), máx. 3. */
export function resolveQuestions(raw: unknown): MenuQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: MenuQuestion[] = [];
  for (const q of raw) {
    const key = (q as { key?: unknown })?.key;
    const text = typeof (q as { text?: unknown })?.text === "string" ? ((q as { text: string }).text).trim() : "";
    if (typeof key !== "string" || !(QUESTION_KEYS as readonly string[]).includes(key)) continue;
    if (!text || text.length > LIMITS.body || out.some((x) => x.key === key)) continue;
    out.push({ key: key as QuestionKey, text });
    if (out.length === MAX_QUESTIONS) break;
  }
  return out;
}

/** Lo que el bot guarda mientras hace las preguntas: a dónde va la solicitud y lo ya contestado. */
export type PendingRequest = {
  kind: "prospecto" | "area";
  text: string;
  profile: string | null;
  menuOptionId: string | null;
  regionId: string | null;
  locationText: string | null;
  suggestedId: string | null;
  reason: string;
};
export type BotFlow = { pending: PendingRequest; questions: MenuQuestion[]; answers: Partial<Record<QuestionKey, string>> };

/** Guarda la respuesta a la pregunta en curso. Devuelve la siguiente pregunta o null si ya terminó. */
export function recordAnswer(flow: BotFlow, text: string): { flow: BotFlow; next: MenuQuestion | null } {
  const current = flow.questions.find((q) => !(q.key in flow.answers));
  if (!current) return { flow, next: null };
  const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_ANSWER);
  const answers = { ...flow.answers, [current.key]: clean || "—" };
  const updated = { ...flow, answers };
  return { flow: updated, next: flow.questions.find((q) => !(q.key in answers)) ?? null };
}

const ANSWER_LABEL: Record<QuestionKey, string> = {
  nombre: "Nombre", empresa: "Empresa", ofrece: "Ofrece", origen: "Origen", necesidad: "Necesidad", material: "Material", correo: "Correo",
};
/** Resumen de una línea con lo que contestó la persona (para Solicitudes y el aviso al área). */
export function answersSummary(flow: BotFlow): string {
  return flow.questions
    .filter((q) => flow.answers[q.key] && flow.answers[q.key] !== "—")
    .map((q) => `${ANSWER_LABEL[q.key]}: ${flow.answers[q.key]}`)
    .join(" · ");
}

const ACTIONS: MenuAction[] = ["ubicacion", "registro", "mensaje", "chat"];

/** Opciones activas y válidas, en orden (máx. 10). Sin opciones válidas, usa el menú por omisión. */
export function resolveOptions(rows: MenuOptionRow[] | null | undefined): MenuOption[] {
  const out = (rows ?? [])
    .filter((r) => r.is_active && ACTIONS.includes(r.action as MenuAction) && r.title?.trim() && r.reply?.trim())
    .slice(0, MAX_OPTIONS)
    .map((r) => ({
      id: r.id,
      title: r.title.trim().slice(0, 20),
      description: r.description?.trim() ? r.description.trim().slice(0, 72) : null,
      action: r.action as MenuAction,
      reply: r.reply.trim(),
      routingContactId: r.routing_contact_id,
      keywords: r.keywords ?? [],
      questions: resolveQuestions(r.questions),
    }));
  return out.length ? out : DEFAULT_OPTIONS;
}

/** Límites de WhatsApp para mensajes interactivos. */
export const LIMITS = { body: 1024, buttonTitle: 20, listButton: 20 } as const;

export type BotMessageRow = {
  key: string;
  body: string;
  buttons: unknown;
  list_button: string | null;
  is_active: boolean;
};

/** Combina lo guardado en la base con los valores por omisión, sin aceptar datos inválidos. */
export function resolveMessages(rows: BotMessageRow[] | null | undefined): BotMessages {
  const out: BotMessages = structuredClone(DEFAULT_MESSAGES);
  for (const row of rows ?? []) {
    if (!(row.key in out)) continue;
    const key = row.key as MessageKey;
    const base = out[key];
    const body = (row.body ?? "").trim();
    let buttons = base.buttons;
    if (base.buttons && Array.isArray(row.buttons)) {
      // Los ids son fijos (el bot depende de ellos); solo se toman los títulos.
      buttons = base.buttons.map((b) => {
        const saved = (row.buttons as { id?: string; title?: string }[]).find((x) => x?.id === b.id);
        const title = saved?.title?.trim();
        return title && title.length <= LIMITS.buttonTitle ? { id: b.id, title } : b;
      });
    }
    const listButton = row.list_button?.trim();
    out[key] = {
      body: body && body.length <= LIMITS.body ? body : base.body,
      buttons,
      listButton: base.listButton !== null && listButton && listButton.length <= LIMITS.listButton ? listButton : base.listButton,
      active: row.is_active,
    };
  }
  return out;
}

/** Reemplaza {nombre} y {region}; lo que no tenga valor se quita. */
export function render(template: string, vars: Record<string, string | null | undefined>): string {
  return template
    .replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export type BusinessHours = Partial<Record<"1" | "2" | "3" | "4" | "5" | "6" | "7", [string, string]>>;

/** ¿La hora local (zona horaria del negocio) cae dentro del horario? Día ISO: 1 = lunes … 7 = domingo. */
export function isWithinHours(hours: BusinessHours, timezone: string, now: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = String(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1) as keyof BusinessHours;
  const range = hours[day];
  if (!range) return false;
  const current = `${get("hour").padStart(2, "0")}:${get("minute").padStart(2, "0")}`;
  return current >= range[0] && current < range[1];
}

/** Descripciones cortas para la lista de regiones (máx. 72 caracteres en WhatsApp). */
export const REGION_DESCRIPTIONS: Record<string, string> = {
  Centro: "CDMX, Edomex, Guerrero, Hidalgo, Morelos, Puebla, Tlaxcala",
  Norte: "BC, BCS, Chihuahua, Coahuila, Durango, NL, Sinaloa, Sonora, Tamps",
  Occidente: "Colima, Jalisco, Michoacán, Nayarit",
  "Bajío": "Aguascalientes, Guanajuato, Querétaro, SLP, Zacatecas",
  Sureste: "Campeche, Chiapas, Oaxaca, QRoo, Tabasco, Veracruz, Yucatán",
};

/** wa_id de Meta → E.164. México: 521XXXXXXXXXX (formato antiguo) → +52XXXXXXXXXX. */
export function waIdToE164(waId: string): string {
  const digits = waId.replace(/\D/g, "");
  if (digits.startsWith("521") && digits.length === 13) return `+52${digits.slice(3)}`;
  return `+${digits}`;
}
