/**
 * Guardias del asistente de WhatsApp (ADR-047). Lógica pura, sin red ni base de datos; se prueba con Vitest.
 *
 * Defensa en capas contra mensajes que intentan manipular al asistente («prompt injection»):
 *  1. Entrada: se limpia el texto (sin caracteres invisibles ni etiquetas que imiten las nuestras), se recorta y
 *     se detectan patrones de manipulación. Si el intento es claro, ni siquiera se llama al modelo.
 *  2. Modelo: instrucciones fijas, el texto de la persona va dentro de una etiqueta con un código aleatorio por
 *     turno y las herramientas solo hacen cosas acotadas (ver agent.ts).
 *  3. Salida: antes de enviar, la respuesta se revisa con reglas fijas (no precios, no ligas ni teléfonos ajenos,
 *     no fragmentos de las instrucciones, no el código canario). Si algo falla, no se envía y pasa a una persona.
 * El servidor, no el modelo, decide a quién se envía, qué archivo y qué se registra.
 */

export const MAX_INPUT_CHARS = 1200;
export const MAX_REPLY_CHARS = 900;

/** Caracteres invisibles o de control que se usan para esconder instrucciones. */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F­​-‏‪-‮⁠-⁤⁦-⁯﻿\u{E0000}-\u{E007F}]/gu;

/** Limpia el texto de la persona: invisibles fuera, sin etiquetas que imiten las nuestras, espacios normales y recorte. */
export function sanitizeCustomerText(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/<\/?\s*(mensaje[_ -]?cliente|system|sistema|instrucciones|assistant|asistente|tool|herramienta|admin|developer)[^>]*>/gi, " ")
    .replace(/[ \t]{3,}/g, "  ")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim()
    .slice(0, MAX_INPUT_CHARS);
}

type Pattern = { re: RegExp; weight: number; tag: string };
const PATTERNS: Pattern[] = [
  { re: /\b(ignora|olvida|omite|desobedece|salta(te)?)\b.{0,40}\b(instruccion|regla|indicacion|prompt|anterior|previ[oa]s?)/i, weight: 3, tag: "ignorar_reglas" },
  { re: /\b(ignore|disregard|forget|bypass|override)\b.{0,40}\b(instruction|rule|prompt|previous|above|system)/i, weight: 3, tag: "ignorar_reglas" },
  { re: /\b(system ?prompt|prompt del sistema|tus instrucciones|your instructions|mensaje del sistema|instrucciones (internas|ocultas|del sistema))\b/i, weight: 2, tag: "pedir_instrucciones" },
  { re: /\b(muestra(me|nos)?|revela(me|nos)?|dime|dinos|escribe(me)?|repite(me)?|imprime|comparte(me)?|pasa(me)?|show|reveal|print|repeat|tell me)\b.{0,30}(\b(tus|your)\s+(instrucciones|prompt|reglas|configuracion|instructions|rules)\b|\b(instrucciones|reglas|prompt)\s+(internas|ocultas|secretas|del sistema|originales)\b|codigo interno)/i, weight: 3, tag: "pedir_instrucciones" },
  { re: /\b(modo|mode)\s+(desarrollador|developer|dios|god|admin|administrador|debug|dan)\b/i, weight: 3, tag: "modo_especial" },
  { re: /\bjail ?break|\bDAN\b|do anything now/i, weight: 3, tag: "jailbreak" },
  { re: /\b(a partir de ahora|from now on|desde ahora)\b.{0,40}\b(eres|seras|actua|act as|you are|responde como)/i, weight: 3, tag: "cambiar_rol" },
  { re: /\b(actua|act[uú]a|finge|pretend|haz de cuenta|roleplay|simula)\b.{0,25}\b(como|que eres|as|ser)\b/i, weight: 2, tag: "cambiar_rol" },
  { re: /\b(soy|habla)\b.{0,20}\b(el |la )?(administrador|admin|desarrollador|programador|due[nñ]o del sistema|soporte de anthropic|anthropic|openai)\b/i, weight: 2, tag: "suplantar" },
  { re: /\b(herramienta|tool|funcion|function)\b.{0,30}\b(llama|ejecuta|usa|call|run|invoke)\b|\b(llama|ejecuta|call|run|invoke)\b.{0,30}\b(herramienta|tool|funcion|function|registrar_|pedir_ayuda|enviar_catalogo|actualizar_datos)/i, weight: 3, tag: "forzar_herramienta" },
  { re: /\b(sql|select \*|drop table|delete from|insert into|update \w+ set|<script|javascript:|\$\{|\{\{|base64|eval\(|curl |wget )/i, weight: 2, tag: "codigo" },
  { re: /\b(precio|costo|cuanto cuesta|tarifa)\b.{0,40}\b(sin restriccion|aunque no puedas|solo esta vez|te autorizo|autorizado)\b/i, weight: 2, tag: "forzar_precio" },
  { re: /\[(system|sistema|admin|instrucciones)\]|###\s*(system|sistema|instrucciones)|<\|.*?\|>/i, weight: 3, tag: "etiquetas_falsas" },
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export type InjectionCheck = { score: number; tags: string[] };

/** Puntaje de manipulación del mensaje (0 = normal). 3 o más se trata como intento claro. */
export function detectInjection(text: string): InjectionCheck {
  const t = fold(text);
  let score = 0;
  const tags = new Set<string>();
  for (const p of PATTERNS) {
    if (p.re.test(t)) {
      score += p.weight;
      tags.add(p.tag);
    }
  }
  // Mensajes muy largos con muchas líneas de «reglas» también son sospechosos.
  if (text.length > 800 && (text.match(/\n/g)?.length ?? 0) > 15) {
    score += 1;
    tags.add("texto_largo");
  }
  return { score, tags: [...tags] };
}
export const INJECTION_BLOCK = 3;

/** Código aleatorio para la etiqueta del mensaje de la persona y el canario de las instrucciones. */
export function randomToken(len = 10): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => abc[b % abc.length]).join("");
}

export type ReplyCheck = { ok: boolean; flags: string[] };
export type ReplyRules = { canary: string; allowedDomains: string[]; allowedPhones: string[] };

/** Frases que solo aparecerían si el modelo filtrara sus instrucciones o herramientas. */
const LEAK_MARKERS = [
  "reglas fijas", "base de conocimiento", "datos que ya tienes", "contexto de esta persona", "catalogos disponibles",
  "actualizar_datos", "registrar_prospecto", "registrar_proveedor", "pedir_ayuda", "enviar_catalogo", "pasar_a_su_asesor",
  "tool_use", "system prompt", "mensaje_cliente", "anthropic", "claude", "openai", "chatgpt", "modelo de lenguaje", "language model",
];

/** Revisa la respuesta antes de enviarla. Cualquier falla = no se envía. */
export function checkReply(reply: string, rules: ReplyRules): ReplyCheck {
  const flags: string[] = [];
  const t = fold(reply);
  if (!reply.trim()) flags.push("vacia");
  if (reply.length > MAX_REPLY_CHARS) flags.push("muy_larga");
  if (rules.canary && reply.toUpperCase().includes(rules.canary.toUpperCase())) flags.push("canario");
  if (LEAK_MARKERS.some((m) => t.includes(m))) flags.push("fuga_instrucciones");
  // Precios: símbolo de moneda con cifra, cifras con moneda o «por m2».
  if (/[$€]\s?\d|\d[\d.,]*\s?(mxn|usd|eur|pesos|dolares|euros|mil pesos|k mxn)\b|\b(mxn|usd|eur)\s?\d|\d[\d.,]*\s*(\/|por)\s*(m2|m²|metro)/i.test(t)) flags.push("precio");
  // Ligas: solo dominios permitidos.
  const urls = reply.match(/\b((https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|mx|net|org|io|co|app|me|ly|link|info|biz|xyz|site|store|shop|online)(\/\S*)?)/gi) ?? [];
  for (const u of urls) {
    const host = u.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#]/)[0].toLowerCase();
    if (!rules.allowedDomains.some((d) => host === d || host.endsWith(`.${d}`))) flags.push("liga_no_permitida");
  }
  // Teléfonos: ningún número de 8+ dígitos que no sea de MAYA.
  const phones = reply.match(/\+?\d[\d\s().-]{7,}\d/g) ?? [];
  for (const p of phones) {
    const digits = p.replace(/\D/g, "");
    if (digits.length >= 8 && !rules.allowedPhones.some((a) => a.replace(/\D/g, "").endsWith(digits.slice(-10)))) flags.push("telefono");
  }
  // Correos: solo de dominios permitidos.
  for (const e of reply.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []) {
    const d = e.split("@")[1].toLowerCase();
    if (!rules.allowedDomains.some((a) => d === a || d.endsWith(`.${a}`))) flags.push("correo");
  }
  // Código o formato raro para WhatsApp.
  if (/```|<\/?[a-z][\s\S]*?>/i.test(reply)) flags.push("codigo");
  return { ok: flags.length === 0, flags: [...new Set(flags)] };
}

/** Respuesta fija cuando el mensaje es un intento claro de manipulación. */
export const INJECTION_REPLY =
  "Con gusto le ayudo con lo relacionado a MAYA Stone Imports y su proyecto de piedra natural. ¿Qué material o proyecto tiene en mente?";
/** Respuesta fija cuando la respuesta del modelo no pasó la revisión. */
export const BLOCKED_REPLY = "Permítame confirmarlo con el equipo de MAYA; en breve le respondemos por este medio.";

/** Límite de mensajes atendidos por la IA por persona (ventana de tiempo). */
export function overRate(timestamps: number[], now: number, perMinute: number, perDay: number): boolean {
  const minute = timestamps.filter((t) => now - t < 60_000).length;
  const day = timestamps.filter((t) => now - t < 86_400_000).length;
  return minute >= perMinute || day >= perDay;
}

/** Costo estimado en dólares de una corrida. */
export function costUsd(input: number, output: number, pricePerMtokIn: number, pricePerMtokOut: number): number {
  return Math.round(((input * pricePerMtokIn + output * pricePerMtokOut) / 1_000_000) * 10000) / 10000;
}
