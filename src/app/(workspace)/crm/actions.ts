"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { canMoveTo, fieldsFor, missingForStage, type CrmKind } from "@/lib/crm/config";
import { layoutSchema, parseCustomValue, parseLayout, type BoardLayout } from "@/lib/crm/layout";
import { activitySchema, codeFromLabel, isStage, newRecordSchema, optionSchema, parseFieldValue } from "@/lib/validation/crm";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const TABLE: Record<CrmKind, "leads" | "deals"> = { lead: "leads", deal: "deals" };
const PATHS = ["/crm/leads", "/crm/deals", "/crm/seguimiento"];
const NO_PERMISSION = "No tienes permiso para modificar este registro.";

/**
 * Antes cada cambio revalidaba /leads, /deals y /seguimiento: eso hacía que la respuesta de CADA edición
 * volviera a dibujar el tablero completo en el servidor (hasta 2,000 registros) y la app se sentía lenta.
 * La pantalla ya se actualiza al instante con el resultado; las páginas dinámicas se vuelven a pedir al navegar.
 */
function refresh() {
  /* intencionalmente vacío */
}
void PATHS;

function friendly(error: { code?: string; message?: string } | null): string {
  if (!error) return "No se pudo guardar.";
  if (error.message?.includes("El valor viene de")) return error.message;
  // Antes que el aviso genérico de permisos: la base avisa con su propio texto cuando es Comentarios AA.
  if (error.message?.includes("Comentarios AA")) return "Solo gerencia puede escribir en Comentarios AA.";
  if (error.code === "42501" || error.message?.includes("row-level security")) return NO_PERMISSION;
  if (error.code === "23514") return error.message?.startsWith("No se puede pasar") ? error.message : "Faltan datos obligatorios para esta etapa o un dato no tiene el formato correcto.";
  return "No se pudo guardar. Intenta de nuevo.";
}

/** Columnas que se devuelven a la pantalla después de guardar. */
const SELECT: Record<CrmKind, string> = {
  lead: "id, code, name, stage, stage_changed_at, next_follow_up, owner_id, origin, client_type, location, whatsapp_e164, email, instagram, quote_sps, disqualify_reason, comments, comments_aa, project, company, contact_name, assigned_at, assigned_by, past_comments, updated_at, updated_by, created_by, deal_id, source_request_id, custom_fields, created_at, deal:deals!leads_deal_fk(code, stage)",
  deal: "id, code, lead_id, name, stage, stage_changed_at, next_follow_up, owner_id, business_line, value_mxn, value_usd, expected_close, forecast, samples, quote_sps, contact_name, amount_paid, so_sps, loss_reason, quote_sent_at, comments, comments_aa, location, sps_mxn, closed_at, negocio, project_type, advance_pct, custom_fields, created_at, created_by, updated_at, updated_by, account_id, contact_id, opportunity_number, value_source, value_ref, value_quote_id, value_order_id, value_currency, value_fx_rate, value_fx_date, contact:contacts!deals_contact_id_fkey(first_name, last_name)",
};

export async function createRecord(input: {
  kind: CrmKind;
  name: string;
  stage: string;
  owner_id: string | null;
  origin?: string;
}): Promise<ActionResult<Record<string, unknown>>> {
  const parsed = newRecordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const { kind, name, stage, origin } = parsed.data;
  if (!isStage(kind, stage)) return { ok: false, error: "Etapa inválida." };
  if (kind === "lead" && stage === "deal") return { ok: false, error: "Los Deals se crean convirtiendo un lead o desde Deals." };
  if (missingForStage(kind, stage, {}).length) return { ok: false, error: "Crea el registro en otra etapa y luego muévelo con sus datos." };

  const user = await getCurrentUser();
  const owner = parsed.data.owner_id ?? user.id;
  const supabase = await createClient();
  const row: Record<string, unknown> = { name, stage, owner_id: owner };
  if (kind === "lead") row.origin = origin ?? "prospeccion";

  const { data, error } = await supabase.from(TABLE[kind]).insert(row).select(SELECT[kind]).single();
  if (error) return { ok: false, error: friendly(error) };
  refresh();
  return { ok: true, data: data as unknown as Record<string, unknown> };
}

export async function updateField(kind: CrmKind, id: string, key: string, raw: unknown): Promise<ActionResult<Record<string, unknown>>> {
  if (key.startsWith("c_")) return updateCustomField(kind, id, key, raw);
  const parsed = parseFieldValue(kind, key, raw);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const field = fieldsFor(kind).find((f) => f.key === key);
  if (field?.managerOnly && !(await canConfigure())) {
    return { ok: false, error: `Solo gerencia puede escribir en ${field.label}.` };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.from(TABLE[kind]).update({ [key]: parsed.value }).eq("id", id).select(SELECT[kind]).maybeSingle();
  if (error) return { ok: false, error: friendly(error) };
  if (!data) return { ok: false, error: NO_PERMISSION };
  refresh();
  return { ok: true, data: data as unknown as Record<string, unknown> };
}

/** Cambia de etapa; `extra` trae los campos obligatorios que pidió el diálogo. */
export async function changeStage(
  kind: CrmKind,
  id: string,
  stage: string,
  extra: Record<string, unknown> = {},
): Promise<ActionResult<Record<string, unknown>>> {
  if (!isStage(kind, stage)) return { ok: false, error: "Etapa inválida." };
  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from(TABLE[kind]).select(SELECT[kind]).eq("id", id).maybeSingle();
  if (readError || !current) return { ok: false, error: NO_PERMISSION };
  const record = current as unknown as Record<string, unknown>;

  const move = canMoveTo(kind, String(record.stage), stage, Boolean(record.deal_id), await canConfigure());
  if (!move.ok) return { ok: false, error: move.reason ?? "Ya está en esa etapa." };

  const patch: Record<string, unknown> = { stage };
  for (const [key, raw] of Object.entries(extra)) {
    const v = parseFieldValue(kind, key, raw);
    if (!v.ok) return { ok: false, error: v.error };
    patch[key] = v.value;
  }
  const missing = missingForStage(kind, stage, { ...record, ...patch });
  if (missing.length) return { ok: false, error: `Falta: ${missing.map((f) => f.label).join(", ")}.` };

  // Solo cambia si sigue en la etapa que se leyó: si otra persona lo movió mientras tanto, no se pisa su cambio.
  const { data, error } = await supabase.from(TABLE[kind]).update(patch).eq("id", id).eq("stage", String(record.stage)).select(SELECT[kind]).maybeSingle();
  if (error) return { ok: false, error: friendly(error) };
  if (!data) {
    const { data: now } = await supabase.from(TABLE[kind]).select("stage").eq("id", id).maybeSingle();
    if (now && (now as { stage: string }).stage !== record.stage) return { ok: false, error: "Otra persona acaba de cambiar la etapa. Revisa la versión más reciente e inténtalo de nuevo." };
    return { ok: false, error: NO_PERMISSION };
  }
  refresh();
  return { ok: true, data: data as unknown as Record<string, unknown> };
}

/** Borra un lead o deal (gerencia y dirección cualquiera; cada vendedor los suyos). Queda en la bitácora de auditoría. */
export async function deleteRecord(kind: CrmKind, id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.from(TABLE[kind]).delete().eq("id", id).select("id");
  if (error) return { ok: false, error: friendly(error) };
  if (!data?.length) return { ok: false, error: "No tienes permiso para borrar este registro." };
  refresh();
  return { ok: true };
}

export async function convertLead(id: string, businessLine: string, quoteSps = ""): Promise<ActionResult<{ dealId: string }>> {
  const line = parseFieldValue("deal", "business_line", businessLine);
  if (!line.ok || !line.value) return { ok: false, error: "Elige la línea de negocio." };
  const quote = parseFieldValue("deal", "quote_sps", quoteSps);
  if (!quote.ok) return { ok: false, error: quote.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("crm_convert_lead", { p_lead_id: id, p_business_line: line.value, p_quote_sps: quote.value ?? null });
  if (error) return { ok: false, error: error.code === "22023" ? (error.message.includes("QUOTE") ? "El QUOTE SPS debe ser el folio de SPS, p. ej. 1822-1." : "Solo un lead en «Calificado» se convierte en Deal.") : friendly(error) };
  refresh();
  return { ok: true, data: { dealId: String(data) } };
}

export type Activity = {
  id: string;
  kind: string;
  channel: string | null;
  content: string;
  created_at: string;
  author: string | null;
  /** Líneas «documento» (Paso 5): documento del ERP enlazado. */
  ref_type: string | null;
  ref_id: string | null;
};

export async function listActivities(kind: CrmKind, id: string): Promise<Activity[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_activities")
    .select("id, kind, channel, content, created_at, ref_type, ref_id, author:profiles!crm_activities_created_by_fkey(full_name, email)")
    .eq(kind === "lead" ? "lead_id" : "deal_id", id)
    .order("created_at", { ascending: false })
    .limit(100);
  return (data ?? []).map((a) => {
    const author = (Array.isArray(a.author) ? a.author[0] : a.author) as { full_name?: string; email?: string } | null;
    return {
      id: a.id,
      kind: a.kind,
      channel: a.channel,
      content: a.content,
      created_at: a.created_at,
      author: author?.full_name || author?.email || null,
      ref_type: (a.ref_type as string | null) ?? null,
      ref_id: (a.ref_id as string | null) ?? null,
    };
  });
}

export async function addActivity(input: {
  kind: CrmKind;
  id: string;
  type: "intento" | "respuesta" | "nota";
  channel: string | null;
  content: string;
}): Promise<ActionResult> {
  const parsed = activitySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Revisa el registro." };
  const { kind, id, type, channel, content } = parsed.data;
  if (type === "nota" && !content) return { ok: false, error: "Escribe la nota." };
  const supabase = await createClient();
  // Una sola operación en la base: la actividad y, si toca, el cambio de etapa del lead
  // (por contactar → contactado sin/con respuesta). Si algo falla, no queda nada a medias.
  const { error } = await supabase.rpc("crm_add_activity", { p_kind: kind, p_id: id, p_type: type, p_channel: channel, p_content: content });
  if (error) return { ok: false, error: friendly(error) };
  // Deals: una respuesta NO cambia el estatus sola. Si solo dice «gracias», sigue en Cot. Enviada;
  // si pide cambios o precio, el vendedor lo pasa a Negociación; si pide esperar, a Pausa (hoja de estatus).
  refresh();
  return { ok: true };
}

async function updateCustomField(kind: CrmKind, id: string, key: string, raw: unknown): Promise<ActionResult<Record<string, unknown>>> {
  const supabase = await createClient();
  const { data: settings } = await supabase.from("crm_board_settings").select("layout").eq("kind", kind).maybeSingle();
  const def = parseLayout(settings?.layout).custom.find((c) => c.key === key);
  if (!def) return { ok: false, error: "Esa columna ya no existe." };
  const parsed = parseCustomValue(def.type, raw, def);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { data, error } = await supabase.rpc("crm_set_custom_field", { p_kind: kind, p_id: id, p_key: key, p_value: parsed.value });
  if (error) return { ok: false, error: friendly(error) };
  refresh();
  return { ok: true, data: { id, custom_fields: data } };
}

// ---------------------------------------------------------------------------
// Diseño del tablero (grupos y columnas) — solo administración y gerencia
// ---------------------------------------------------------------------------
export async function saveLayout(kind: CrmKind, layout: BoardLayout): Promise<ActionResult> {
  if (!(await canConfigure())) return { ok: false, error: "Solo administración y gerencia pueden cambiar el tablero." };
  const parsed = layoutSchema.safeParse(layout);
  if (!parsed.success || (kind !== "lead" && kind !== "deal")) return { ok: false, error: "Configuración inválida." };
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_board_settings")
    .update({ layout: parsed.data, updated_at: new Date().toISOString(), updated_by: user.id })
    .eq("kind", kind)
    .select("kind")
    .maybeSingle();
  if (error || !data) return { ok: false, error: "No se pudo guardar el diseño del tablero." };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Listas editables (Administración → Listas del CRM)
// ---------------------------------------------------------------------------
async function canConfigure() {
  const user = await getCurrentUser();
  return user.permissions.has("crm.config.manage");
}

export async function addOption(list: string, label: string): Promise<ActionResult> {
  if (!(await canConfigure())) return { ok: false, error: "Tu rol no puede editar las listas." };
  const parsed = optionSchema.safeParse({ list, label });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const supabase = await createClient();
  const { count } = await supabase.from("crm_options").select("id", { count: "exact", head: true }).eq("list", parsed.data.list);
  const { error } = await supabase.from("crm_options").insert({
    list: parsed.data.list,
    code: codeFromLabel(parsed.data.label),
    label: parsed.data.label,
    position: (count ?? 0) + 1,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "Ya existe una opción con ese nombre." : "No se pudo guardar." };
  revalidatePath("/admin/crm");
  return { ok: true };
}

export async function updateOption(id: string, patch: { label?: string; is_active?: boolean; position?: number }): Promise<ActionResult> {
  if (!(await canConfigure())) return { ok: false, error: "Tu rol no puede editar las listas." };
  const clean: Record<string, unknown> = {};
  if (patch.label !== undefined) {
    const l = patch.label.trim();
    if (l.length < 1 || l.length > 60) return { ok: false, error: "Escribe entre 1 y 60 caracteres." };
    clean.label = l;
  }
  if (patch.is_active !== undefined) clean.is_active = patch.is_active;
  if (patch.position !== undefined && Number.isInteger(patch.position)) clean.position = patch.position;
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { error } = await supabase.from("crm_options").update({ ...clean, updated_at: new Date().toISOString(), updated_by: user.id }).eq("id", id);
  if (error) return { ok: false, error: "No se pudo guardar." };
  revalidatePath("/admin/crm");
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Archivos de columnas «Archivo»
// ---------------------------------------------------------------------------
/** Enlace temporal (2 min) para abrir un archivo; solo si la persona puede ver el registro. */
export async function fileDownloadUrl(kind: CrmKind, id: string, path: string): Promise<string | null> {
  if (!path.startsWith(`${kind}/${id}/`)) return null;
  const supabase = await createClient();
  const { data } = await supabase.storage.from("crm-archivos").createSignedUrl(path, 120);
  return data?.signedUrl ?? null;
}

// ---------------------------------------------------------------------------
// Vistas guardadas — de cada persona (RLS: solo las propias)
// ---------------------------------------------------------------------------
export type SavedView = { id: string; kind: CrmKind; name: string; config: Record<string, unknown>; position: number };

export async function createView(kind: CrmKind, name: string, config: Record<string, unknown>): Promise<ActionResult<SavedView>> {
  const clean = name.trim().slice(0, 60);
  if (!clean) return { ok: false, error: "Ponle nombre a la vista." };
  if (kind !== "lead" && kind !== "deal") return { ok: false, error: "Tablero inválido." };
  if (JSON.stringify(config).length > 20000) return { ok: false, error: "La vista tiene demasiados filtros." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_user_views")
    .insert({ kind, name: clean, config, position: Date.now() % 1_000_000 })
    .select("id, kind, name, config, position")
    .single();
  if (error || !data) return { ok: false, error: "No se pudo guardar la vista." };
  return { ok: true, data: data as SavedView };
}

export async function updateView(id: string, patch: { name?: string; config?: Record<string, unknown> }): Promise<ActionResult> {
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) {
    const clean = patch.name.trim().slice(0, 60);
    if (!clean) return { ok: false, error: "Ponle nombre a la vista." };
    row.name = clean;
  }
  if (patch.config !== undefined) {
    if (JSON.stringify(patch.config).length > 20000) return { ok: false, error: "La vista tiene demasiados filtros." };
    row.config = patch.config;
  }
  const supabase = await createClient();
  const { data, error } = await supabase.from("crm_user_views").update(row).eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "No se pudo actualizar la vista." };
  return { ok: true };
}

export async function deleteView(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("crm_user_views").delete().eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "No se pudo borrar la vista." };
  return { ok: true };
}
