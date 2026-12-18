"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { friendlyDbError } from "@/lib/erp/inventory";
import { E164_REGEX, RFC_REGEX, normalizePhone, normalizeRfc } from "@/lib/validation/accounts";

/** Alta y edición de clientes con los campos de «New Customer» de SPS (ADR-044). Escribe en `accounts` con sus
 *  permisos (RLS) y el guardián de la base: crédito solo con `finance.credit.manage`. */
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const uuid = z.uuid();
const opt = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v), z.string().max(max).nullable());
const optUuid = z.preprocess((v) => (v === "" ? null : v), z.uuid().nullable());

const addressSchema = z.object({
  street: opt(200),
  ext_number: opt(30),
  int_number: opt(30),
  neighborhood: opt(120),
  city: opt(120),
  state: opt(120),
  postal_code: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().regex(/^[0-9A-Z -]{3,10}$/i, "Código postal inválido").nullable()),
});

const customerSchema = z.object({
  legal_name: z.string().trim().min(2, "Escribe el nombre o razón social").max(200),
  trade_name: opt(200),
  kind: z.enum(["empresa", "persona"]),
  account_type_id: optUuid,
  parent_account_id: optUuid,
  referred_by: opt(200),
  rfc: z.preprocess((v) => (typeof v === "string" ? normalizeRfc(v) || null : v), z.string().regex(RFC_REGEX, "RFC con formato inválido").nullable()),
  tax_regime: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^[0-9]{3}$/, "Régimen fiscal de 3 dígitos").nullable()),
  cfdi_use: z.preprocess((v) => (v === "" ? null : typeof v === "string" ? v.toUpperCase() : v), z.string().regex(/^[A-Z0-9]{3,4}$/, "Uso de CFDI inválido").nullable()),
  fiscal_postal_code: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^[0-9]{5}$/, "CP fiscal de 5 dígitos").nullable()),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().trim().toLowerCase().email("Correo inválido").nullable()),
  accounting_email: z.preprocess((v) => (v === "" ? null : v), z.string().trim().toLowerCase().email("Correo de contabilidad inválido").nullable()),
  phone_e164: z.preprocess((v) => (typeof v === "string" ? normalizePhone(v) || null : v), z.string().regex(E164_REGEX, "Teléfono principal inválido; usa 10 dígitos o +52…").nullable()),
  phone_secondary: opt(30),
  mobile: opt(30),
  website: opt(200),
  preferred_currency: z.enum(["MXN", "USD", "EUR"]),
  owner_id: optUuid,
  secondary_owner_id: optUuid,
  project_manager_id: optUuid,
  branch_id: optUuid,
  price_level: z.string().min(1).max(30),
  tax_code: z.preprocess((v) => (v === "" ? null : v), z.string().max(20).nullable()),
  tax_exempt: z.boolean(),
  tax_exempt_reason: z.preprocess((v) => (v === "" ? null : v), z.enum(["revendedor", "prestador_servicios"]).nullable()),
  payment_terms_code: z.preprocess((v) => (v === "" ? null : v), z.string().max(30).nullable()),
  lead_source: opt(120),
  end_use_segment: z.preprocess((v) => (v === "" ? null : v), z.enum(["arquitecto", "interiorista", "constructor", "desarrollador", "particular", "distribuidor", "otro"]).nullable()),
  default_project_type: z.enum(["stock", "origen"]),
  default_fulfillment: z.enum(["entrega", "recoge", "dropship"]),
  po_required: z.boolean(),
  finance_charges: z.boolean(),
  doc_delivery: z.preprocess((v) => (v === "" ? null : v), z.enum(["correo", "whatsapp", "impreso", "fax"]).nullable()),
  customer_since: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
  sales_alert_note: opt(500),
  delivery_instructions: opt(1000),
  notes: opt(4000),
  is_generic: z.boolean(),
  is_multi_location: z.boolean(),
  // Rol de la cuenta: cliente y especificador se marcan aquí; «proveedor» lo maneja Compras.
  is_customer: z.boolean().default(true),
  is_specifier: z.boolean().default(false),
  billing: addressSchema,
  shipping: addressSchema,
  // Solo Crédito (finance.credit.manage); si no tiene el permiso, no se mandan.
  credit: z
    .object({
      credit_limit: z.coerce.number().min(0, "El límite no puede ser negativo").max(1_000_000_000),
      credit_currency: z.preprocess((v) => (v === "" ? null : v), z.enum(["MXN", "USD", "EUR"]).nullable()),
      credit_days: z.coerce.number().int().min(0).max(365),
      hold_days: z.coerce.number().int().min(0).max(365),
      credit_blocked: z.boolean(),
      credit_lock_exempt: z.boolean(),
      sales_lock_note: opt(500),
      collection_notes: opt(1000),
    })
    .nullable(),
});
export type CustomerInput = z.input<typeof customerSchema>;

const hasAddress = (a: z.infer<typeof addressSchema>) => Object.values(a).some((v) => v !== null);

/** Crea o actualiza el cliente y sus direcciones de facturación y envío (las principales de cada tipo). */
export async function saveCustomer(id: string | null, values: unknown): Promise<ActionResult<{ id: string }>> {
  const user = await getCurrentUser();
  if (id ? !uuid.safeParse(id).success : !user.permissions.has("crm.accounts.create")) return { ok: false, error: "No tienes permiso para dar de alta clientes." };
  const parsed = customerSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa los datos del cliente." };
  const { billing, shipping, credit, ...rest } = parsed.data;
  if (credit && !user.permissions.has("finance.credit.manage")) return { ok: false, error: "Las condiciones de crédito las define Crédito y cobranza." };
  if (rest.tax_exempt && !rest.tax_exempt_reason) return { ok: false, error: "Indica el motivo de la exención de IVA." };

  const supabase = await createClient();
  // Al menos un rol. Si la cuenta ya es proveedor, puede quedar sin rol de venta (sigue en Compras).
  if (!rest.is_customer && !rest.is_specifier) {
    const supplier = id ? ((await supabase.from("accounts").select("is_supplier").eq("id", id).maybeSingle()).data as { is_supplier: boolean } | null)?.is_supplier : false;
    if (!supplier) return { ok: false, error: "Marca si es cliente, especificador o los dos." };
  }

  const row: Record<string, unknown> = { ...rest, ...(credit ?? {}) };
  if (!rest.owner_id) delete row.owner_id;
  // «notes» no admite vacío en la base: sin notas se guarda texto vacío.
  row.notes = rest.notes ?? "";
  if (!rest.tax_exempt) row.tax_exempt_reason = null;

  let accountId = id;
  if (id) {
    const { error } = await supabase.from("accounts").update(row).eq("id", id);
    if (error) return { ok: false, error: friendlyDbError(error, error.code === "23505" ? "Ya existe un cliente con ese RFC." : "No se pudo guardar el cliente.") };
  } else {
    const { data, error } = await supabase.from("accounts").insert(row).select("id").single();
    if (error || !data) return { ok: false, error: friendlyDbError(error, error?.code === "23505" ? "Ya existe un cliente con ese RFC." : "No se pudo dar de alta el cliente.") };
    accountId = data.id as string;
  }

  // Calle, números, colonia, ciudad y estado no admiten vacío en la base: sin dato se guarda texto vacío.
  const addrRow = (x: typeof billing) => ({ ...x, street: x.street ?? "", ext_number: x.ext_number ?? "", int_number: x.int_number ?? "", neighborhood: x.neighborhood ?? "", city: x.city ?? "", state: x.state ?? "" });
  for (const [kind, label, a] of [["fiscal", "Facturación", billing], ["entrega", "Envío", shipping]] as const) {
    const { data: current } = await supabase.from("addresses").select("id").eq("account_id", accountId!).eq("kind", kind).eq("is_active", true).order("is_default", { ascending: false }).limit(1).maybeSingle();
    if (current) {
      const { error } = await supabase.from("addresses").update(addrRow(a)).eq("id", current.id as string);
      if (error) return { ok: false, error: friendlyDbError(error, "El cliente se guardó, pero no la dirección.") };
    } else if (hasAddress(a)) {
      const { error } = await supabase.from("addresses").insert({ ...addrRow(a), account_id: accountId, kind, label, country: "MX", is_default: true });
      if (error) return { ok: false, error: friendlyDbError(error, "El cliente se guardó, pero no la dirección.") };
    }
  }
  return { ok: true, data: { id: accountId! } };
}

const contactSchema = z.object({
  first_name: z.string().trim().min(1, "Escribe el nombre").max(100),
  last_name: opt(100),
  job_title: opt(100),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().trim().toLowerCase().email("Correo inválido").nullable()),
  phone_e164: z.preprocess((v) => (typeof v === "string" ? normalizePhone(v) || null : v), z.string().regex(E164_REGEX, "Teléfono inválido; usa 10 dígitos o +52…").nullable()),
});

export async function addContact(accountId: string, values: unknown): Promise<ActionResult> {
  if (!uuid.safeParse(accountId).success) return { ok: false, error: "Cliente inválido." };
  const parsed = contactSchema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Revisa el contacto." };
  const supabase = await createClient();
  const { count } = await supabase.from("contacts").select("id", { count: "exact", head: true }).eq("account_id", accountId).eq("is_active", true);
  // Apellidos y puesto no admiten vacío en la base: sin dato se guarda texto vacío.
  const { error } = await supabase.from("contacts").insert({ ...parsed.data, last_name: parsed.data.last_name ?? "", job_title: parsed.data.job_title ?? "", whatsapp_e164: parsed.data.phone_e164, account_id: accountId, is_primary: !count });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo agregar el contacto.") };
  return { ok: true };
}

export async function addCustomerNote(accountId: string, body: string): Promise<ActionResult> {
  if (!uuid.safeParse(accountId).success || !body.trim() || body.length > 1000) return { ok: false, error: "Escribe la nota." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("crm_account_add_note", { p_account: accountId, p_body: body.trim() });
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo guardar la nota.") };
  return { ok: true };
}

export async function setCustomerActive(accountId: string, active: boolean): Promise<ActionResult> {
  if (!uuid.safeParse(accountId).success) return { ok: false, error: "Cliente inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("accounts").update({ is_active: active }).eq("id", accountId);
  if (error) return { ok: false, error: friendlyDbError(error, "No se pudo cambiar el estado.") };
  return { ok: true };
}
