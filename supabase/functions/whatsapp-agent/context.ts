/**
 * Piezas puras que comparten el simulador y WhatsApp en vivo (ADR-047): límites de la configuración,
 * catálogos con códigos cortos, historial de la conversación, contacto conocido y anuncio de origen.
 */
import type { AgentContext, AgentSettings, CatalogOpt, ChatTurn } from "./agent.ts";

/** Configuración completa del asistente tal como está en `bot_ai_settings`. */
export type AiConfig = AgentSettings & {
  enabled: boolean;
  test_only: boolean;
  daily_budget_usd: number;
  price_input_per_mtok: number;
  price_output_per_mtok: number;
  max_msgs_per_minute: number;
  max_msgs_per_day: number;
  max_catalogs: number;
  max_strikes: number;
  allowed_domains: string[];
  allowed_phones: string[];
};

export type CatalogRow = { id: string; title: string; description: string; file_name: string };

/**
 * Los catálogos se le muestran al modelo con códigos cortos (C1, C2…) y nunca con su id ni su ruta:
 * el servidor traduce el código al archivo. Así ningún mensaje puede pedir «otro» archivo.
 */
export function catalogOptions(rows: CatalogRow[]): { options: CatalogOpt[]; idByCode: Map<string, string> } {
  const idByCode = new Map<string, string>();
  const options = rows.slice(0, 20).map((r, i) => {
    const code = `C${i + 1}`;
    idByCode.set(code, r.id);
    return { code, title: r.title.slice(0, 80), description: (r.description ?? "").slice(0, 200) };
  });
  return { options, idByCode };
}

export type KnownContact = { firstName: string | null; hasAdvisor: boolean; ownerId: string | null };

const firstWord = (s: string | null | undefined) => {
  const w = (s ?? "").trim().split(/[\s/]+/)[0] ?? "";
  return /^[\p{L}][\p{L}'-]{1,30}$/u.test(w) ? w : null;
};

/**
 * Contacto conocido por su teléfono: primero un contacto del CRM con dueño, luego el lead más reciente con dueño.
 * Al modelo solo le llega el nombre de pila y si tiene asesor; el id del asesor queda en el servidor.
 */
export function pickKnownContact(
  contacts: { first_name: string | null; owner_id: string | null; is_active?: boolean | null }[],
  leads: { name: string | null; owner_id: string | null; created_at?: string }[],
  activeOwners: Set<string>,
): KnownContact | null {
  const c = contacts.find((x) => x.is_active !== false && x.owner_id && activeOwners.has(x.owner_id)) ?? contacts.find((x) => x.is_active !== false);
  if (c) return { firstName: firstWord(c.first_name), hasAdvisor: !!(c.owner_id && activeOwners.has(c.owner_id)), ownerId: c.owner_id && activeOwners.has(c.owner_id) ? c.owner_id : null };
  const sorted = [...leads].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const l = sorted.find((x) => x.owner_id && activeOwners.has(x.owner_id)) ?? sorted[0];
  if (l) return { firstName: firstWord(l.name), hasAdvisor: !!(l.owner_id && activeOwners.has(l.owner_id)), ownerId: l.owner_id && activeOwners.has(l.owner_id) ? l.owner_id : null };
  return null;
}

/** Contexto de confianza para el modelo. */
export function toAgentContext(cfg: Partial<AiConfig>, catalogs: CatalogOpt[], known: KnownContact | null): AgentContext {
  return {
    knownContact: known ? { firstName: known.firstName, hasAdvisor: known.hasAdvisor } : null,
    catalogs,
    maxCatalogs: cfg.max_catalogs ?? 2,
    allowedDomains: (cfg.allowed_domains ?? []).map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "")).filter(Boolean),
    allowedPhones: (cfg.allowed_phones ?? []).filter(Boolean),
  };
}

export type MessageRow = { direction: "in" | "out"; author: string; msg_type: string; body: string | null; created_at: string };

/**
 * Historial para el modelo: solo de ESTA conversación, solo texto y los últimos `limit` mensajes.
 * Persona → cliente; bot o IA → asistente; respuestas del equipo (app o celular) → equipo. Los menús del bot
 * entran como texto; los mensajes sin texto se describen entre corchetes.
 */
export function historyFromMessages(rows: MessageRow[], limit = 30): ChatTurn[] {
  return rows
    .slice(-limit)
    .map((r): ChatTurn | null => {
      const text = (r.body ?? "").trim();
      if (!text) return null;
      if (r.direction === "in") return { role: "cliente", text: text.slice(0, 2000) };
      if (r.author === "bot" || r.author === "agent_ai") return { role: "asistente", text: text.slice(0, 2000) };
      return { role: "equipo", text: text.slice(0, 2000) };
    })
    .filter((t): t is ChatTurn => t !== null);
}

export type AdReferral = { source_type?: string; source_id?: string; source_url?: string; headline?: string; body?: string; media_type?: string; ctwa_clid?: string };

/** Anuncio de Meta (Click-to-WhatsApp) del primer mensaje: solo campos conocidos, cortos y como texto. */
export function parseReferral(raw: unknown): AdReferral | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const keys: (keyof AdReferral)[] = ["source_type", "source_id", "source_url", "headline", "body", "media_type", "ctwa_clid"];
  const out: AdReferral = {};
  for (const k of keys) {
    const v = r[k];
    if (typeof v === "string" && v.trim()) out[k] = v.replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, k === "body" ? 300 : 200);
  }
  if (out.source_url && !/^https:\/\/(www\.|m\.|l\.)?(facebook|instagram|fb)\.(com|me)\//i.test(out.source_url)) delete out.source_url;
  return Object.keys(out).length ? out : null;
}

/** Inicio del día en la zona de MAYA (para el tope de gasto diario). */
export function startOfDayIso(timezone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const elapsed = ((get("hour") % 24) * 3600 + get("minute") * 60 + get("second")) * 1000;
  return new Date(now.getTime() - elapsed - now.getMilliseconds()).toISOString();
}
