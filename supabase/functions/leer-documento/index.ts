/**
 * Edge Function `leer-documento` — lectura con IA de los documentos del embarque (BL, factura, aviso de arribo, pedimento).
 *
 *   POST { doc_id }   (con la sesión de la persona; la base revisa permiso, tope diario y que el tipo se lea)
 *
 * 1. erp_sipl_doc_read_start (como la persona): permiso de Compras, tope diario, marca «leyendo».
 * 2. Descarga el archivo del bucket privado «embarques» con service_role.
 * 3. Claude lo lee y responde con la herramienta registrar_datos (salida estructurada).
 * 4. erp_sipl_doc_read_finish (service_role): valida cada llave, compara con la SIPL y guarda la propuesta y su costo.
 * Nada cambia en la SIPL: Compras revisa la propuesta y elige qué aplicar. La llave vive en ANTHROPIC_API_KEY.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import * as XLSX from "npm:xlsx@0.18.5";
import { fieldsFor, packingPrompt, packingRowsToSlabs, packingToolSchema, systemPrompt, toolSchema, type SiplLineCtx } from "./fields.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ReadError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type Start = {
  path: string;
  mime: string;
  doc_type: string;
  doc_type_name: string;
  model: string;
  sipl: { folio: string; supplier: string | null; currency: string; invoice_number: string | null; containers: string | null };
  lines: SiplLineCtx[] | null;
};
const SHEET_MIMES = ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"];

/** Excel o CSV → texto CSV por hoja (Claude no abre Excel). Máximo ~300 mil caracteres. */
function sheetToText(bytes: Uint8Array, mime: string): string {
  if (mime === "text/csv") return new TextDecoder().decode(bytes).slice(0, 300_000);
  const wb = XLSX.read(bytes, { type: "array" });
  const parts = wb.SheetNames.map((n) => `### Hoja: ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false })}`);
  return parts.join("\n\n").slice(0, 300_000);
}
type Usage = { input_tokens?: number; output_tokens?: number };

async function callClaude(apiKey: string, model: string, body: Record<string, unknown>): Promise<{ data: Record<string, unknown>; model: string }> {
  const post = (m: string) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ ...body, model: m }),
      signal: AbortSignal.timeout(140_000),
    });
  let used = model;
  let res = await post(used);
  if (res.status === 404) {
    // El modelo configurado ya no existe: el Sonnet más reciente disponible.
    const list = await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" } });
    const models = list.ok ? ((await list.json()).data as { id: string }[]) : [];
    const pick = models.find((m) => m.id.includes("sonnet")) ?? models[0];
    if (!pick) throw new ReadError("No hay un modelo de Claude disponible para esta llave.", 502);
    used = pick.id;
    res = await post(used);
  }
  if (res.status === 401) throw new ReadError("La llave de Claude no es válida (ANTHROPIC_API_KEY).", 502);
  if (res.status === 429) throw new ReadError("Claude está ocupado; intenta en un momento.", 502);
  if (res.status === 400) {
    const t = await res.text();
    console.error("leer-documento: Claude 400", t.slice(0, 800));
    if (/credit|billing/i.test(t)) throw new ReadError("La cuenta de Claude no tiene saldo.", 502);
    let detail = "";
    try {
      detail = String(JSON.parse(t)?.error?.message ?? "");
    } catch {
      detail = t;
    }
    if (/pdf|password|encrypt|could not process/i.test(detail)) throw new ReadError("Claude no pudo abrir el archivo (¿PDF protegido o dañado?).", 502);
    throw new ReadError(`Claude rechazó la lectura: ${detail.slice(0, 160)}`, 502);
  }
  if (!res.ok) throw new ReadError(`Claude respondió ${res.status}. Intenta de nuevo.`, 502);
  return { data: (await res.json()) as Record<string, unknown>, model: used };
}

/** Último recurso: un objeto JSON {fields, warnings} escrito como texto. */
function jsonFromText(t: string, key = "fields"): Record<string, unknown> | null {
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const j = JSON.parse(t.slice(a, b + 1));
    return j && typeof j === "object" && key in j ? j : null;
  } catch {
    return null;
  }
}

/** FIX (Banxico SF43718) de los 10 días antes de la fecha de pago del pedimento; se guarda con fuente «banxico». */
async function saveFixHistory(paid: string) {
  const token = Deno.env.get("BANXICO_TOKEN");
  if (!token || !/^\d{4}-\d{2}-\d{2}$/.test(paid)) return;
  const end = new Date(`${paid}T12:00:00Z`);
  if (Number.isNaN(end.getTime()) || end.getTime() > Date.now() + 86_400_000) return;
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const from = new Date(end.getTime() - 10 * 86_400_000);
  const to = new Date(end.getTime() - 86_400_000);
  const url = `https://www.banxico.org.mx/SieAPIRest/service/v1/series/SF43718/datos/${day(from)}/${day(to)}`;
  const res = await fetch(url, { headers: { "Bmx-Token": token, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return;
  // deno-lint-ignore no-explicit-any
  const body = (await res.json().catch(() => null)) as any;
  const datos: { fecha: string; dato: string }[] = body?.bmx?.series?.[0]?.datos ?? [];
  const rates = datos
    .map((d) => {
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d.fecha);
      return { date: m ? `${m[3]}-${m[2]}-${m[1]}` : "", rate: Number(String(d.dato).replace(",", "")) };
    })
    .filter((d) => d.date && Number.isFinite(d.rate) && d.rate > 0);
  if (rates.length) await admin.rpc("erp_save_banxico_fix", { p_rates: rates });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Inicia sesión." }, 401);
  const user = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });

  let docId = "";
  try {
    const body = await req.json().catch(() => ({}));
    docId = String(body?.doc_id ?? "");
    if (!UUID.test(docId)) return json({ error: "Documento no válido." }, 400);
  } catch {
    return json({ error: "Solicitud no válida." }, 400);
  }

  // 1) Permiso, tope y «leyendo» (como la persona: aplica su sesión y su verificación en dos pasos).
  const { data: start, error: startErr } = await user.rpc("erp_sipl_doc_read_start", { p_doc: docId });
  if (startErr || !start) return json({ error: startErr?.message ?? "No se pudo empezar la lectura." }, startErr?.code === "42501" ? 403 : 400);
  const s = start as Start;

  let usage: Usage = {};
  let model = s.model;
  try {
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new ReadError("Falta la llave de Claude (secreto ANTHROPIC_API_KEY).", 503);

    // 2) El archivo (privado).
    const file = await admin.storage.from("embarques").download(s.path);
    if (file.error || !file.data) throw new ReadError("No se encontró el archivo.", 404);
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    const isSheet = SHEET_MIMES.includes(s.mime);
    const block = isSheet
      ? { type: "text", text: `Contenido del archivo (CSV):\n${sheetToText(bytes, s.mime)}` }
      : s.mime === "application/pdf"
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: encodeBase64(bytes) } }
        : { type: "image", source: { type: "base64", media_type: s.mime, data: encodeBase64(bytes) } };

    // 3) Lectura con salida estructurada. tool_choice «auto»: algunos modelos no aceptan forzar la herramienta;
    //    si contesta en texto, se toma el JSON.
    const packing = s.doc_type === "packing_list";
    const lines = s.lines ?? [];
    const r = await callClaude(apiKey, s.model, packing
      ? {
        max_tokens: 16000,
        system: packingPrompt(lines, s.sipl),
        tools: [packingToolSchema()],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: [block, { type: "text", text: "Lee el packing list y registra todas las placas llamando la herramienta registrar_placas una sola vez." }] }],
      }
      : {
        max_tokens: s.doc_type === "pedimento" ? 6000 : 1500,
        system: systemPrompt(s.doc_type_name, s.sipl, s.doc_type),
        tools: [toolSchema(fieldsFor(s.doc_type))],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: [block, { type: "text", text: "Lee el documento y registra los datos llamando la herramienta registrar_datos una sola vez." }] }],
      });
    model = r.model;
    usage = (r.data.usage as Usage) ?? {};
    const content = (r.data.content as { type: string; name?: string; input?: unknown; text?: string }[]) ?? [];
    const toolName = packing ? "registrar_placas" : "registrar_datos";
    const tool = content.find((c) => c.type === "tool_use" && c.name === toolName);
    const raw = (tool?.input ?? jsonFromText(content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n"), packing ? "rows" : "fields")) as Record<string, unknown> | null;
    if (!raw) throw new ReadError(r.data.stop_reason === "max_tokens" ? "El packing list es muy largo para leerlo de una vez; divídelo en partes." : "Claude no devolvió datos.", 502);
    const warnings = Array.isArray(raw.warnings) ? (raw.warnings as unknown[]).map(String) : [];
    if (packing && r.data.stop_reason === "max_tokens") warnings.unshift("El documento es muy largo: puede que falten placas al final. Revisa el total.");
    const input = packing ? { slabs: packingRowsToSlabs(raw.rows, lines), warnings } : raw;

    // 4) La base valida y guarda.
    const { error: finErr } = await admin.rpc("erp_sipl_doc_read_finish", {
      p_doc: docId, p_ok: true, p_result: input, p_error: null,
      p_tokens_in: usage.input_tokens ?? 0, p_tokens_out: usage.output_tokens ?? 0, p_model: model,
    });
    if (finErr) throw new ReadError("No se pudo guardar la lectura.", 500);
    // 5) Pedimento: el FIX de Banxico de los días anteriores al pago, para comparar el tipo de cambio (si falla, no tumba la lectura).
    if (s.doc_type === "pedimento") {
      // deno-lint-ignore no-explicit-any
      const paid = String((raw as any)?.fields?.customs_cleared_on?.value ?? "");
      await saveFixHistory(paid).catch(() => undefined);
    }
    return json({ ok: true });
  } catch (e) {
    const msg = e instanceof ReadError ? e.message : e instanceof DOMException && e.name === "TimeoutError" ? "La lectura tardó demasiado. Intenta de nuevo." : "No se pudo leer el documento.";
    await admin.rpc("erp_sipl_doc_read_finish", {
      p_doc: docId, p_ok: false, p_result: null, p_error: msg,
      p_tokens_in: usage.input_tokens ?? 0, p_tokens_out: usage.output_tokens ?? 0, p_model: model,
    });
    return json({ error: msg }, e instanceof ReadError ? e.status : 500);
  }
});
