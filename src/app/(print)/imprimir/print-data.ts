import type { createClient } from "@/lib/supabase/server";
import { formatDims, formatQty } from "@/lib/erp/inventory";

/**
 * Datos comunes de la cotización y el pedido impresos como SPS (ADR-075): datos de MAYA, cuentas bancarias
 * de la moneda del documento, términos, dirección fiscal del cliente y nombres de las personas.
 * Si el documento ya tiene su copia (`print_snapshot`), se usa esa: reimprimir sale igual que el original.
 */
type Supa = Awaited<ReturnType<typeof createClient>>;

export type Company = { legal_name: string | null; address_line1: string | null; address_line2: string | null; city: string | null; state: string | null; postal_code: string | null; phone: string | null; email: string | null; website: string | null; rfc: string | null };
export type Bank = { bank_name: string; currency_code: string; account_number: string | null; clabe: string | null };
export type Snapshot = { company: Company | null; banks: Bank[]; terms: string | null };
export type Slab = { serial: string; barcode: string | null; block: string | null; bundle: string | null; dims: string };
type UnitRow = { serial: string; barcode: string | null; block: string | null; bundle: string | null; length_cm: number | null; width_cm: number | null; area_m2: number | null };

export const UNIT_SELECT = "serial, barcode, block, bundle, length_cm, width_cm, area_m2";

export function slabOf(u: UnitRow): Slab {
  const dims = u.length_cm && u.width_cm ? `${formatDims(u.length_cm, u.width_cm)}${u.area_m2 ? ` = ${formatQty(u.area_m2, "M2")}` : ""}` : u.area_m2 ? formatQty(u.area_m2, "M2") : "";
  return { serial: u.serial, barcode: u.barcode, block: u.block, bundle: u.bundle, dims };
}

/** Lo que sale impreso hoy (sin copia guardada). */
export async function liveSnapshot(supabase: Supa, currency: string, kind: "cotizacion" | "pedido", warehouseId?: string | null): Promise<Snapshot> {
  const [branches, wh, banks, settings] = await Promise.all([
    supabase.from("branches").select("id, kind, code, legal_name, address_line1, address_line2, city, state, postal_code, phone, email, website, rfc").eq("is_active", true).order("code"),
    warehouseId ? supabase.from("warehouses").select("branch_id").eq("id", warehouseId).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("bank_accounts").select("bank_name, currency_code, account_number, clabe").eq("is_active", true).eq("show_on_documents", true).eq("currency_code", currency).order("position").order("bank_name"),
    supabase.from("sales_settings").select("quote_terms, order_terms").limit(1).maybeSingle(),
  ]);
  type B = Company & { id: string; kind: string; code: string };
  const list = (branches.data ?? []) as B[];
  const branchId = (wh.data as { branch_id: string | null } | null)?.branch_id;
  const company = list.find((b) => b.id === branchId) ?? list.find((b) => b.kind === "centro_distribucion") ?? list[0] ?? null;
  const s = settings.data as { quote_terms: string | null; order_terms: string | null } | null;
  return {
    company,
    banks: (banks.data ?? []) as Bank[],
    terms: kind === "pedido" ? (s?.order_terms ?? s?.quote_terms ?? null) : (s?.quote_terms ?? null),
  };
}

export function companyLines(c: Company | null): string[] {
  if (!c) return [];
  const cityLine = [c.city, c.state].filter(Boolean).join(", ") + (c.postal_code ? ` ${c.postal_code}` : "");
  return [c.address_line1, c.address_line2, cityLine.trim(), c.phone ? `Tel. ${c.phone}` : null, c.website, c.rfc ? `RFC: ${c.rfc}` : null].filter((x): x is string => !!x);
}

/** Cliente para «Facturar a»: razón social, dirección fiscal y RFC. */
export async function billTo(supabase: Supa, accountId: string | null) {
  if (!accountId) return { name: "", lines: [] as string[] };
  const [acc, addr] = await Promise.all([
    supabase.from("accounts").select("legal_name, trade_name, rfc").eq("id", accountId).maybeSingle(),
    supabase.from("addresses").select("kind, street, ext_number, int_number, neighborhood, city, state, postal_code, is_default").eq("account_id", accountId).eq("is_active", true).in("kind", ["fiscal", "otra"]).order("is_default", { ascending: false }),
  ]);
  const a = acc.data as { legal_name: string; trade_name: string | null; rfc: string | null } | null;
  type Ad = { kind: string; street: string | null; ext_number: string | null; int_number: string | null; neighborhood: string | null; city: string | null; state: string | null; postal_code: string | null };
  const list = (addr.data ?? []) as Ad[];
  const f = list.find((x) => x.kind === "fiscal") ?? null;
  const lines = f
    ? [
        [f.street, f.ext_number, f.int_number ? `int. ${f.int_number}` : null].filter(Boolean).join(" "),
        f.neighborhood,
        [[f.city, f.state].filter(Boolean).join(", "), f.postal_code].filter(Boolean).join(" "),
      ].filter((x): x is string => !!x && x.trim() !== "")
    : [];
  if (a?.rfc) lines.push(`RFC: ${a.rfc}`);
  return { name: a?.legal_name ?? "", lines };
}

export async function peopleNames(supabase: Supa): Promise<Record<string, string>> {
  const { data } = await supabase.rpc("crm_people");
  return Object.fromEntries(((data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
}

export const fmtDay = (d: string) =>
  new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d.length === 10 ? `${d}T12:00:00` : d));

/** Fecha en inglés (OC a proveedor extranjero). */
export const fmtDayEn = (d: string) =>
  new Intl.DateTimeFormat("en-US", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
