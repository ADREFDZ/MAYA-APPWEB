/** Clientes del ERP como Customers de SPS (ADR-044). Es la misma cuenta del CRM con sus datos de cliente. */
export type CustomerRow = {
  id: string;
  code: string;
  customer_number: number | null;
  kind: "empresa" | "persona";
  legal_name: string;
  trade_name: string | null;
  is_customer: boolean;
  is_supplier: boolean;
  is_specifier: boolean;
  is_active: boolean;
  account_type_id: string | null;
  parent_account_id: string | null;
  referred_by: string | null;
  rfc: string | null;
  tax_regime: string | null;
  cfdi_use: string | null;
  fiscal_postal_code: string | null;
  email: string | null;
  accounting_email: string | null;
  phone_e164: string | null;
  phone_secondary: string | null;
  mobile: string | null;
  website: string | null;
  preferred_currency: string;
  owner_id: string | null;
  secondary_owner_id: string | null;
  created_by?: string | null;
  project_manager_id: string | null;
  branch_id: string | null;
  price_level: string;
  tax_code: string | null;
  tax_exempt: boolean;
  tax_exempt_reason: string | null;
  payment_terms_code: string | null;
  lead_source: string | null;
  end_use_segment: string | null;
  default_project_type: "stock" | "origen";
  default_fulfillment: "entrega" | "recoge" | "dropship";
  po_required: boolean;
  finance_charges: boolean;
  doc_delivery: string | null;
  hold_days: number;
  customer_since: string | null;
  credit_limit: number;
  credit_currency: string | null;
  credit_days: number;
  credit_blocked: boolean;
  credit_lock_exempt: boolean;
  sales_alert_note: string | null;
  sales_lock_note: string | null;
  delivery_instructions: string | null;
  collection_notes: string | null;
  is_generic: boolean;
  is_multi_location: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
  account_types?: { name: string; sps_name: string | null } | null;
  branches?: { code: string } | null;
};

export const CUSTOMER_COLUMNS =
  "id, code, customer_number, kind, legal_name, trade_name, is_customer, is_supplier, is_specifier, is_active, account_type_id, parent_account_id, referred_by, rfc, tax_regime, cfdi_use, fiscal_postal_code, email, accounting_email, phone_e164, phone_secondary, mobile, website, preferred_currency, owner_id, secondary_owner_id, project_manager_id, branch_id, price_level, tax_code, tax_exempt, tax_exempt_reason, payment_terms_code, lead_source, end_use_segment, default_project_type, default_fulfillment, po_required, finance_charges, doc_delivery, hold_days, customer_since, credit_limit, credit_currency, credit_days, credit_blocked, credit_lock_exempt, sales_alert_note, sales_lock_note, delivery_instructions, collection_notes, is_generic, is_multi_location, notes, created_at, created_by, updated_at";
export const CUSTOMER_SELECT = `${CUSTOMER_COLUMNS}, account_types(name, sps_name), branches(code)`;

/** Para la lista (más ligera) — incluye dirección y contacto principal. */
export const CUSTOMER_LIST_SELECT =
  "id, code, customer_number, legal_name, trade_name, is_active, is_customer, is_specifier, is_supplier, is_generic, rfc, tax_regime, fiscal_postal_code, account_type_id, phone_e164, mobile, email, owner_id, secondary_owner_id, branch_id, price_level, tax_code, payment_terms_code, preferred_currency, referred_by, credit_blocked, sales_lock_note, updated_at, account_types(name), branches(code), addresses(kind, street, ext_number, int_number, neighborhood, city, state, postal_code, is_default, is_active), contacts(first_name, last_name, is_primary, is_active)";

export type CustomerListRow = Pick<
  CustomerRow,
  "id" | "code" | "customer_number" | "legal_name" | "trade_name" | "is_active" | "is_customer" | "is_specifier" | "is_supplier" | "is_generic" | "rfc" | "tax_regime" | "fiscal_postal_code" | "account_type_id" | "phone_e164" | "mobile" | "email" | "owner_id" | "secondary_owner_id" | "branch_id" | "price_level" | "tax_code" | "payment_terms_code" | "preferred_currency" | "referred_by" | "credit_blocked" | "sales_lock_note" | "updated_at"
> & {
  account_types: { name: string } | null;
  branches: { code: string } | null;
  addresses: Address[] | null;
  contacts: { first_name: string; last_name: string | null; is_primary: boolean; is_active: boolean }[] | null;
};

export type Address = {
  id?: string;
  kind: "fiscal" | "entrega" | "obra" | "otra";
  label?: string | null;
  street: string | null;
  ext_number: string | null;
  int_number: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country?: string | null;
  is_default: boolean;
  is_active: boolean;
};

export const PRICE_LEVELS: Record<string, string> = { lista: "RET · Lista (menudeo)" };
export const DOC_DELIVERY_LABEL: Record<string, string> = { correo: "Correo", whatsapp: "WhatsApp", impreso: "Impreso", fax: "Fax" };
export const TAX_EXEMPT_LABEL: Record<string, string> = { revendedor: "Revendedor", prestador_servicios: "Prestador de servicios" };

export function formatAddress(a: Pick<Address, "street" | "ext_number" | "int_number" | "neighborhood" | "city" | "state" | "postal_code"> | null | undefined): string[] {
  if (!a) return [];
  const line1 = [a.street, a.ext_number].filter(Boolean).join(" ") + (a.int_number ? ` Int. ${a.int_number}` : "");
  return [line1.trim(), a.neighborhood ?? "", [a.city, a.state, a.postal_code].filter(Boolean).join(", ")].filter((x) => x && x.trim());
}

export const pickAddress = (list: Address[] | null | undefined, kind: Address["kind"]) =>
  (list ?? []).filter((a) => a.kind === kind && a.is_active).sort((x, y) => Number(y.is_default) - Number(x.is_default))[0] ?? null;

export const customerName = (c: { legal_name: string; trade_name: string | null }) => c.trade_name || c.legal_name;

/** Para facturar (CFDI 4.0) el cliente necesita RFC, régimen fiscal y código postal fiscal. «Público en general» no cuenta. */
export const missingFiscal = (r: { is_generic: boolean | null; rfc: string | null; tax_regime: string | null; fiscal_postal_code: string | null }) =>
  !r.is_generic && (!r.rfc || !r.tax_regime || !r.fiscal_postal_code);
