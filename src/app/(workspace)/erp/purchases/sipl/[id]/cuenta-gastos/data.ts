import type { createClient } from "@/lib/supabase/server";
import { parseCfdi, type Cfdi } from "@/lib/erp/cfdi";
import { buildExpenseAccount, suggestPartida, type BuildInput, type ExpenseAccount, type ReadFields } from "@/lib/erp/expense-account";

/**
 * Cuenta de gastos (ADR-118), lado servidor: junta lo que ya está guardado en la SIPL (XML de los CFDI, lo leído con IA
 * del pedimento, de la cuenta de gastos, del comprobante y de las facturas sin XML) y lo arma con buildExpenseAccount.
 * Lo usan la página y la acción de registrar: los importes nunca vienen del navegador.
 */

type Supa = Awaited<ReturnType<typeof createClient>>;

export const CG_DOC_TYPES = ["pedimento", "cuenta_gastos", "comprobante_pago", "factura_gasto"] as const;
const XML_MIMES = ["application/xml", "text/xml"];

type DocRow = {
  id: string;
  doc_type_code: string;
  path: string;
  file_name: string;
  mime: string;
  notes: string | null;
  read_status: string;
  read_error: string | null;
  read_started_at: string | null;
  extraction: { fields?: ReadFields; warnings?: string[] } | null;
  applied: { cuenta_gastos?: boolean } | null;
  created_at: string;
};

export type CgDoc = Pick<DocRow, "id" | "doc_type_code" | "file_name" | "mime" | "read_status" | "read_error" | "read_started_at"> & { warnings: string[] };
export type CgLine = { id: string; description: string; tariff_code: string | null; igi_rate: number | null; suggested: number | null };
export type CgBank = { id: string; label: string; last4: string };
export type CgAdvance = { id: string; folio: string; paid_on: string; amount: number; unapplied: number; sipl_folio: string | null };

export type CgData = {
  account: ExpenseAccount;
  docs: CgDoc[];
  lines: CgLine[];
  banks: CgBank[];
  advances: CgAdvance[];
  /** Anticipo ya registrado que coincide con el comprobante (mismo importe y fecha). */
  matchedAdvance: string | null;
  defaultBank: string | null;
  /** Documentos que se marcan como usados al registrar. */
  usedDocs: string[];
};

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

export async function gatherExpenseAccount(supabase: Supa, siplId: string, choices?: BuildInput["choices"]): Promise<CgData> {
  const [docsRes, linesRes, branchRes, banksRes, landedRes] = await Promise.all([
    supabase
      .from("sipl_documents")
      .select("id, doc_type_code, path, file_name, mime, notes, read_status, read_error, read_started_at, extraction, applied, created_at")
      .eq("sipl_id", siplId)
      .is("removed_at", null)
      .in("doc_type_code", CG_DOC_TYPES as unknown as string[])
      .order("created_at"),
    supabase
      .from("supplier_invoice_lines")
      .select("id, position, description, line_kind, products(name)")
      .eq("sipl_id", siplId)
      .eq("line_kind", "producto")
      .order("position"),
    supabase.from("branches").select("rfc").not("rfc", "is", null),
    supabase.from("bank_accounts").select("id, bank_name, currency_code, account_number, clabe").eq("is_active", true).eq("currency_code", "MXN").order("position"),
    // Fracción y tasa que hoy usa cada renglón (vienen del reparto del costo aterrizado).
    supabase.rpc("erp_sipl_landed", { p_sipl: siplId }),
  ]);
  const landed = new Map(
    (((landedRes.data as { lines?: { line_id: string; tariff_code?: string | null; igi_rate?: number | null }[] } | null)?.lines) ?? []).map((l) => [l.line_id, l]),
  );
  const docs = (docsRes.data ?? []) as DocRow[];
  const mayaRfcs = ((branchRes.data ?? []) as { rfc: string }[]).map((b) => b.rfc.toUpperCase());

  // XML de los CFDI (se descargan con la sesión de la persona: el bucket solo da lo registrado que puede ver).
  const xmlDocs = docs.filter((d) => XML_MIMES.includes(d.mime) && (d.doc_type_code === "factura_gasto" || d.doc_type_code === "cuenta_gastos"));
  const parsed = await Promise.all(
    xmlDocs.map(async (d) => {
      const { data } = await supabase.storage.from("embarques").download(d.path);
      const cfdi = data ? parseCfdi(await data.text()) : null;
      return cfdi ? { doc: d, cfdi } : null;
    }),
  );
  const byUuid = new Map<string, { docIds: string[]; cfdi: Cfdi; accountDoc: boolean }>();
  for (const x of parsed) {
    if (!x) continue;
    const cur = byUuid.get(x.cfdi.uuid);
    if (cur) cur.docIds.push(x.doc.id);
    else byUuid.set(x.cfdi.uuid, { docIds: [x.doc.id], cfdi: x.cfdi, accountDoc: x.doc.doc_type_code === "cuenta_gastos" });
  }
  // El PDF de cada CFDI (notas «CFDI <UUID>») va con su XML.
  const pdfs = docs.filter((d) => !XML_MIMES.includes(d.mime));
  for (const d of pdfs) {
    const u = d.notes?.match(/^CFDI ([0-9A-F-]{36})/i)?.[1]?.toUpperCase();
    if (u && byUuid.has(u)) byUuid.get(u)!.docIds.push(d.id);
  }
  // La cuenta de gastos en PDF dice cuál XML es del agente.
  const accountPdf = [...pdfs].reverse().find((d) => d.doc_type_code === "cuenta_gastos" && (d.read_status === "leido" || d.read_status === "aplicado"));
  const accountUuid = accountPdf?.notes?.match(/^CFDI ([0-9A-F-]{36})/i)?.[1]?.toUpperCase() ?? String(accountPdf?.extraction?.fields?.cfdi_uuid?.value ?? "").toUpperCase();
  if (accountUuid && byUuid.has(accountUuid)) byUuid.get(accountUuid)!.accountDoc = true;

  const pdfInvoices = pdfs
    .filter((d) => d.doc_type_code === "factura_gasto" && (d.read_status === "leido" || d.read_status === "aplicado") && !(d.notes ?? "").startsWith("CFDI "))
    .filter((d) => !byUuid.has(String(d.extraction?.fields?.cfdi_uuid?.value ?? "").toUpperCase()))
    .map((d) => ({ docId: d.id, fields: d.extraction?.fields ?? {} }));
  const latest = (type: string, states: string[]) => [...pdfs].reverse().find((d) => d.doc_type_code === type && states.includes(d.read_status) && d.extraction?.fields);
  const ped = latest("pedimento", ["leido", "aplicado"]);
  const receipt = latest("comprobante_pago", ["leido", "aplicado"]);

  // Ya registradas (por UUID) y pedimento ya registrado.
  const uuids = [...byUuid.keys(), ...pdfInvoices.map((p) => String(p.fields.cfdi_uuid?.value ?? "").toUpperCase()).filter((u) => u.length === 36)];
  const pedNumber = typeof ped?.extraction?.fields?.pedimento_number?.value === "string" ? ped.extraction.fields.pedimento_number.value.trim() : null;
  const [regRes, pedRes] = await Promise.all([
    uuids.length ? supabase.from("vendor_bills").select("folio, cfdi_uuid").in("cfdi_uuid", uuids).neq("status", "cancelada") : Promise.resolve({ data: [] }),
    pedNumber
      ? supabase.from("vendor_bills").select("folio").eq("sipl_id", siplId).eq("invoice_number", `Pedimento ${pedNumber}`.slice(0, 60)).neq("status", "cancelada").maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const registered = Object.fromEntries(((regRes.data ?? []) as { folio: string; cfdi_uuid: string }[]).map((r) => [r.cfdi_uuid, r.folio]));

  const account = buildExpenseAccount({
    cfdis: [...byUuid.values()],
    pdfInvoices,
    registered,
    pedimento: ped ? { docId: ped.id, fields: ped.extraction!.fields!, registeredFolio: (pedRes.data as { folio: string } | null)?.folio ?? null } : null,
    account: accountPdf ? { docId: accountPdf.id, fields: accountPdf.extraction?.fields ?? {} } : null,
    receipt: receipt ? { docId: receipt.id, fields: receipt.extraction!.fields! } : null,
    mayaRfcs,
    choices,
  });

  // Renglones de la SIPL con la partida propuesta.
  const partidas = account.pedimento?.partidas ?? [];
  const lines: CgLine[] = ((linesRes.data ?? []) as unknown as { id: string; description: string | null; products: { name: string } | null }[]).map((l) => {
    const description = l.description ?? l.products?.name ?? "—";
    const t = landed.get(l.id);
    return { id: l.id, description, tariff_code: t?.tariff_code ?? null, igi_rate: num(t?.igi_rate), suggested: suggestPartida(description, partidas) };
  });

  // Cuentas de banco (pesos) y anticipos del agente que siguen sin aplicar.
  const banks: CgBank[] = ((banksRes.data ?? []) as { id: string; bank_name: string; account_number: string | null; clabe: string | null }[]).map((b) => {
    const last4 = (b.account_number || b.clabe || "").replace(/\D/g, "").slice(-4);
    return { id: b.id, label: last4 ? `${b.bank_name} ····${last4}` : b.bank_name, last4 };
  });
  const origin = (account.receipt?.originAccount ?? "").replace(/\D/g, "").slice(-4);
  const defaultBank = (origin && banks.find((b) => b.last4 === origin)?.id) || (banks.length === 1 ? banks[0].id : null);
  let advances: CgAdvance[] = [];
  if (account.agent) {
    const { data: agent } = await supabase.from("accounts").select("id").eq("rfc", account.agent.rfc).eq("is_supplier", true).limit(1).maybeSingle();
    if (agent) {
      const { data } = await supabase.rpc("erp_supplier_payables", { p_supplier: agent.id, p_currency: "MXN" });
      advances = (((data as { advances?: CgAdvance[] } | null)?.advances ?? []) as CgAdvance[]).map((a) => ({ ...a, amount: Number(a.amount), unapplied: Number(a.unapplied) }));
    }
  }
  const r = account.receipt;
  const matchedAdvance = r?.amount != null ? advances.find((a) => Math.abs(a.amount - r.amount!) < 0.01 && (!r.date || a.paid_on === r.date))?.id ?? null : null;

  const usedDocs = [
    ...(accountPdf?.read_status === "leido" ? [accountPdf.id] : []),
    ...(receipt?.read_status === "leido" ? [receipt.id] : []),
    ...pdfInvoices.filter((p) => docs.find((x) => x.id === p.docId)?.read_status === "leido").map((p) => p.docId),
  ];
  return {
    account,
    docs: docs.map((d) => ({
      id: d.id, doc_type_code: d.doc_type_code, file_name: d.file_name, mime: d.mime, read_status: d.read_status, read_error: d.read_error,
      read_started_at: d.read_started_at, warnings: d.extraction?.warnings ?? [],
    })),
    lines,
    banks,
    advances,
    matchedAdvance,
    defaultBank,
    usedDocs,
  };
}
