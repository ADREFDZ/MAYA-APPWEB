/**
 * Cuenta de gastos del agente aduanal (ADR-118): qué es cada archivo del ZIP y cómo se arma lo que se registra.
 *
 * - classifyPdf: con el texto del PDF decide si es el pedimento pagado (o un borrador), la cuenta de gastos, el
 *   comprobante del anticipo, el PDF de un CFDI que ya vino en XML, una factura sin XML, otro documento de MAYA,
 *   un documento de otro cliente o un PDF sin texto (imagen). Solo decide a dónde va el archivo; los importes
 *   salen del XML o de la lectura con IA guardada en la base.
 * - buildExpenseAccount: con los CFDI (XML), la lectura del pedimento, de la cuenta de gastos y del comprobante,
 *   arma las facturas de gasto, los impuestos del pedimento, la fracción por renglón y el pago al agente, y cuadra
 *   la cuenta (pagos hechos por cuenta de MAYA = facturas pagadas por el agente + pedimento).
 */
import type { Cfdi } from "./cfdi";
import { uuidsIn } from "./cfdi";

// ------------------------------------------------------------------ archivos
export type PdfKind =
  | "pedimento"
  | "pedimento_borrador"
  | "cuenta_gastos"
  | "comprobante_pago"
  | "cfdi_pdf"
  | "factura_sin_xml"
  | "otro_maya"
  | "otro_cliente"
  | "sin_texto";

export type PdfClass = { kind: PdfKind; uuid?: string; pedimento?: string | null; docType?: string | null };

const MAYA = /MAYA\s*STONE/i;
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

/** Número de pedimento en el texto (26 81 3667 6000970 → «26 81 3667 6000970»). */
export function pedimentoIn(text: string): string | null {
  const m = norm(text).match(/\b(\d{2})\s+(\d{2})\s+(\d{4})\s+(\d{7})\b/);
  return m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]}` : null;
}

/** Tipo de documento de la SIPL para un PDF de MAYA que no es factura ni pedimento. */
function otherDocType(t: string): string | null {
  if (/\bCOVE\b|ACUSE DE VALOR|E-?DOCUMENT|NUM\.? PEDIMENTO|DOCUMENTO DE OPERACION PARA DESPACHO/.test(t)) return null;
  if (/BILL OF LADING|CONOCIMIENTO (DE EMBARQUE|MARITIMO)/.test(t)) return "bl";
  if (/CERTIFICA\w* DE ORIGEN|CERTIFICATE OF ORIGIN|ORIGIN DECLARATION/.test(t)) return "certificado_origen";
  if (/AVISO DE ARRIBO|NOTIFICACION DE ARRIBO|ARRIVAL NOTICE/.test(t)) return "aviso_arribo";
  if (/PACKING LIST|LISTA DE EMPAQUE/.test(t)) return "packing_list";
  return null;
}

/**
 * Clasifica un PDF por su texto. `xmlUuids`: folios fiscales de los XML del mismo ZIP. `ctx.mayaRfcs`: RFC de MAYA
 * (de Sucursales o del receptor de los XML). `ctx.refs`: datos del embarque (pedimento de 7 dígitos, contenedores,
 * BL): un documento que los menciona es del embarque aunque no diga «MAYA».
 */
export function classifyPdf(text: string, xmlUuids: ReadonlySet<string>, ctx: { mayaRfcs?: readonly string[]; refs?: readonly string[] } = {}): PdfClass {
  const t = norm(text ?? "");
  if (t.replace(/\s+/g, "").length < 20) return { kind: "sin_texto" };
  const flat = t.replace(/\s+/g, "");
  const isMaya =
    MAYA.test(t) ||
    (ctx.mayaRfcs ?? []).some((r) => r && flat.includes(r.toUpperCase())) ||
    (ctx.refs ?? []).some((r) => r && r.length >= 7 && flat.includes(r.toUpperCase().replace(/\s+/g, "")));
  if (!isMaya) return { kind: "otro_cliente" };
  const uuids = uuidsIn(t);
  const ped = pedimentoIn(t);
  if (/PEDIMENTO/.test(t) && /CUADRO DE LIQUIDACION/.test(t)) {
    const draft = /ACUSE NO VALIDO|SIN PAGO|BORRADOR|PRELIMINAR/.test(t);
    const paid = /PAGO ELECTRONICO|CERTIFICACION BANCARIA|PAGADO EL|BANCO:/.test(t);
    return { kind: paid && !draft ? "pedimento" : "pedimento_borrador", pedimento: ped };
  }
  if (/CUENTA\s+DE\s+GASTOS/.test(t)) return { kind: "cuenta_gastos", uuid: uuids[0], pedimento: ped };
  if (/\bSPEI\b|TRANSFERENCIA/.test(t) && /BENEFICIARIO|ORDENANTE|CUENTA DESTINO/.test(t) && /IMPORTE|MONTO/.test(t) && !/FOLIO FISCAL/.test(t)) {
    return { kind: "comprobante_pago" };
  }
  const known = uuids.find((u) => xmlUuids.has(u));
  if (known) return { kind: "cfdi_pdf", uuid: known };
  if (uuids.length && /FOLIO FISCAL|TIMBRE FISCAL|SELLO DIGITAL DEL SAT|SELLO DEL SAT/.test(t) && !/DOCUMENTO DE OPERACION PARA DESPACHO/.test(t)) {
    return { kind: "factura_sin_xml", uuid: uuids[0] };
  }
  return { kind: "otro_maya", docType: otherDocType(t), pedimento: ped };
}

/** Tipo de documento de la SIPL con que se guarda cada clase (null = no se guarda). */
export function docTypeFor(c: PdfClass): string | null | undefined {
  switch (c.kind) {
    case "pedimento":
      return "pedimento";
    case "cuenta_gastos":
      return "cuenta_gastos";
    case "comprobante_pago":
      return "comprobante_pago";
    case "cfdi_pdf":
    case "factura_sin_xml":
      return "factura_gasto";
    case "otro_maya":
      return c.docType ?? null; // se guarda sin tipo
    default:
      return undefined; // borradores, de otro cliente o sin texto: no se guardan
  }
}

/** 68029101 → 6802.91.01 */
export function fractionCode(raw: string | null | undefined): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : null;
}

// ------------------------------------------------------------------ armado
export type ExpenseTypeCode = "flete_maritimo" | "flete_terrestre" | "agente_aduanal" | "seguro" | string;

/** Tipo de gasto propuesto por los conceptos de la factura. */
export function guessExpenseType(descriptions: string[], isAgent: boolean): ExpenseTypeCode {
  const t = norm(descriptions.join(" "));
  if (/SEGURO/.test(t)) return "seguro";
  if (/FLETE MARITIMO|OCEAN FREIGHT|NAVIERA|DEMORA|LIBERACION DE BL|REVALIDACION/.test(t)) return "flete_maritimo";
  if (!isAgent && /FLETE|ARRASTRE|AUTOTRANSPORTE|TRANSPORTE TERRESTRE|DRAYAGE/.test(t)) return "flete_terrestre";
  return "agente_aduanal";
}

export type BillState = "nueva" | "registrada" | "retencion" | "no_ingreso" | "otro_receptor" | "sin_xml";

export type ProposedBill = {
  key: string; // UUID del CFDI
  source: "xml" | "pdf";
  docIds: string[];
  vendor: { rfc: string; name: string };
  number: string;
  date: string;
  currency: string;
  fx: number;
  subtotal: number;
  iva: number;
  ivaRate: number | null;
  total: number;
  withheld: number;
  lines: { description: string; amount: number; taxable: boolean }[];
  isAgent: boolean;
  paidByAgent: boolean;
  expenseType: ExpenseTypeCode;
  state: BillState;
  registeredFolio?: string | null;
};

export type ReadField = { value: unknown; page?: number | null };
export type ReadFields = Record<string, ReadField | undefined>;

export type Partida = { seq: number; fraction: string | null; description: string; rate: number | null; igi: number; customsValue: number | null };

export type PedimentoSummary = {
  docId: string;
  number: string | null;
  paidOn: string | null;
  fx: number | null;
  dta: number;
  prv: number;
  igi: number;
  iva: number;
  other: number; // contribuciones que no son DTA, PRV, IGI ni IVA (van al costo)
  total: number;
  partidas: Partida[];
  registeredFolio?: string | null;
};

export type ReceiptSummary = { docId: string; date: string | null; amount: number | null; currency: string; reference: string | null; beneficiary: string | null; originAccount: string | null };

export type ExpenseAccount = {
  agent: { rfc: string; name: string } | null;
  bills: ProposedBill[];
  pedimento: PedimentoSummary | null;
  account: { docId: string; phxcc: number | null; fees: number | null; advances: number | null; pedimento: string | null } | null;
  receipt: ReceiptSummary | null;
  /** Lo que el agente pagó por cuenta de MAYA: facturas de terceros pagadas por él + pedimento. */
  paidByAgent: number;
  /** Facturas propias del agente (honorarios). */
  agentFees: number;
  /** Lo que se le debe al agente en total. */
  charges: number;
  /** Anticipo − cargos (positivo: saldo a favor de MAYA). */
  balance: number | null;
  /** Diferencia entre la cuenta de gastos (PHxCC) y lo que se encontró. null si no se leyó. */
  phxccDiff: number | null;
  warnings: string[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const numOf = (f: ReadField | undefined): number | null => {
  const v = f?.value;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[,$\s]/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
};
const strOf = (f: ReadField | undefined): string | null => (typeof f?.value === "string" && f.value.trim() ? f.value.trim() : null);

/** Convierte las partidas leídas del pedimento (arreglo de objetos) validando cada dato. */
export function partidasOf(f: ReadField | undefined): Partida[] {
  const raw = Array.isArray(f?.value) ? (f!.value as Record<string, unknown>[]) : [];
  return raw.slice(0, 99).map((p, i) => {
    const rate = p.tasa_igi == null || p.tasa_igi === "" ? null : Number(p.tasa_igi);
    return {
      seq: Number(p.secuencia) || i + 1,
      fraction: fractionCode(String(p.fraccion ?? "")),
      description: String(p.descripcion ?? "").trim().slice(0, 200),
      rate: rate != null && Number.isFinite(rate) && rate >= 0 && rate <= 100 ? rate : null,
      igi: Number.isFinite(Number(p.igi)) ? Math.max(0, Number(p.igi)) : 0,
      customsValue: Number.isFinite(Number(p.valor_aduana)) && Number(p.valor_aduana) > 0 ? Number(p.valor_aduana) : null,
    };
  });
}

/** Resumen del pedimento leído: contribuciones y partidas. El IVA incluye el IVA de la prevalidación. */
export function pedimentoSummary(docId: string, f: ReadFields): PedimentoSummary {
  const dta = numOf(f.dta) ?? 0;
  const prv = numOf(f.prv) ?? 0;
  const igi = numOf(f.igi) ?? 0;
  const iva = r2((numOf(f.iva_importacion) ?? 0) + (numOf(f.iva_prv) ?? 0));
  const total = numOf(f.total_contribuciones) ?? r2(dta + prv + igi + iva);
  return {
    docId,
    number: strOf(f.pedimento_number),
    paidOn: strOf(f.customs_cleared_on),
    fx: numOf(f.pedimento_exchange_rate),
    dta,
    prv,
    igi,
    iva,
    other: Math.max(0, r2(total - dta - prv - igi - iva)),
    total,
    partidas: partidasOf(f.partidas),
  };
}

export type BuildInput = {
  cfdis: { docIds: string[]; cfdi: Cfdi; accountDoc: boolean }[];
  pdfInvoices: { docId: string; fields: ReadFields }[];
  registered: Record<string, string>; // UUID → folio de la factura de gasto
  pedimento: { docId: string; fields: ReadFields; registeredFolio?: string | null } | null;
  account: { docId: string; fields: ReadFields } | null;
  receipt: { docId: string; fields: ReadFields } | null;
  mayaRfcs: string[];
  choices?: { types?: Record<string, string>; paidBy?: Record<string, boolean> };
};

/** Arma la cuenta de gastos. Función pura: la usa la pantalla y el servidor la repite antes de registrar. */
export function buildExpenseAccount(input: BuildInput): ExpenseAccount {
  const warnings: string[] = [];
  const isMaya = (rfc: string, name: string) => (input.mayaRfcs.length ? input.mayaRfcs.includes(rfc) : MAYA.test(name));
  const accountCfdi = input.cfdis.find((c) => c.accountDoc)?.cfdi ?? null;
  const agentRfc = accountCfdi?.issuer.rfc ?? strOf(input.account?.fields.emisor_rfc)?.toUpperCase() ?? null;
  const agent = accountCfdi ? accountCfdi.issuer : agentRfc ? { rfc: agentRfc, name: strOf(input.account?.fields.supplier_name) ?? agentRfc } : null;

  const bills: ProposedBill[] = [];
  const seen = new Set<string>();
  for (const { docIds, cfdi } of input.cfdis) {
    if (seen.has(cfdi.uuid)) continue;
    seen.add(cfdi.uuid);
    const isAgent = !!agentRfc && cfdi.issuer.rfc === agentRfc;
    const state: BillState = input.registered[cfdi.uuid]
      ? "registrada"
      : cfdi.type !== "I"
        ? "no_ingreso"
        : !isMaya(cfdi.receiver.rfc, cfdi.receiver.name)
          ? "otro_receptor"
          : cfdi.withheld > 0
            ? "retencion"
            : "nueva";
    const descs = cfdi.concepts.map((c) => c.description);
    bills.push({
      key: cfdi.uuid,
      source: "xml",
      docIds,
      vendor: cfdi.issuer,
      number: cfdi.number,
      date: cfdi.date,
      currency: cfdi.currency,
      fx: cfdi.exchangeRate || 1,
      subtotal: r2(cfdi.subtotal - cfdi.discount),
      iva: cfdi.ivaTransferred,
      ivaRate: cfdi.ivaRate,
      total: cfdi.total,
      withheld: cfdi.withheld,
      lines: cfdi.concepts.map((c) => ({ description: c.description || "Servicio", amount: c.amount, taxable: c.taxable })),
      isAgent,
      paidByAgent: input.choices?.paidBy?.[cfdi.uuid] ?? !isAgent,
      expenseType: input.choices?.types?.[cfdi.uuid] ?? guessExpenseType(descs, isAgent),
      state,
      registeredFolio: input.registered[cfdi.uuid] ?? null,
    });
  }
  // Facturas que solo vinieron en PDF (leídas con IA): se registran con lo leído, sin XML.
  for (const { docId, fields } of input.pdfInvoices) {
    const uuid = strOf(fields.cfdi_uuid)?.toUpperCase() ?? `PDF-${docId}`;
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    const subtotal = numOf(fields.subtotal);
    const iva = numOf(fields.iva_trasladado) ?? 0;
    const total = numOf(fields.invoice_total);
    const rfc = strOf(fields.emisor_rfc)?.toUpperCase() ?? "";
    if (subtotal == null || total == null || !rfc) {
      warnings.push("Una factura sin XML no se pudo leer completa (proveedor, subtotal o total). Pide el XML al agente.");
      continue;
    }
    const isAgent = !!agentRfc && rfc === agentRfc;
    const desc = strOf(fields.concepto) ?? "Servicio";
    bills.push({
      key: uuid,
      source: "pdf",
      docIds: [docId],
      vendor: { rfc, name: strOf(fields.supplier_name) ?? rfc },
      number: strOf(fields.invoice_number) ?? uuid.slice(0, 8),
      date: strOf(fields.invoice_date) ?? "",
      currency: (strOf(fields.invoice_currency) ?? "MXN").toUpperCase(),
      fx: 1,
      subtotal,
      iva,
      ivaRate: subtotal > 0 && iva > 0 ? Math.round((iva / subtotal) * 100) / 100 : null,
      total,
      withheld: numOf(fields.iva_retenido) ?? 0,
      lines: [{ description: desc, amount: subtotal, taxable: iva > 0 }],
      isAgent,
      paidByAgent: input.choices?.paidBy?.[uuid] ?? !isAgent,
      expenseType: input.choices?.types?.[uuid] ?? guessExpenseType([desc], isAgent),
      state: input.registered[uuid] ? "registrada" : (numOf(fields.iva_retenido) ?? 0) > 0 ? "retencion" : "sin_xml",
      registeredFolio: input.registered[uuid] ?? null,
    });
  }
  bills.sort((a, b) => Number(b.isAgent) - Number(a.isAgent) || a.date.localeCompare(b.date) || a.number.localeCompare(b.number));

  const pedimento = input.pedimento ? { ...pedimentoSummary(input.pedimento.docId, input.pedimento.fields), registeredFolio: input.pedimento.registeredFolio ?? null } : null;
  const account = input.account
    ? {
        docId: input.account.docId,
        phxcc: numOf(input.account.fields.phxcc_total),
        fees: numOf(input.account.fields.honorarios_total),
        advances: numOf(input.account.fields.anticipos_total),
        pedimento: strOf(input.account.fields.pedimento_number),
      }
    : null;
  const receipt = input.receipt
    ? {
        docId: input.receipt.docId,
        date: strOf(input.receipt.fields.payment_date),
        amount: numOf(input.receipt.fields.payment_amount),
        currency: (strOf(input.receipt.fields.payment_currency) ?? "MXN").toUpperCase(),
        reference: strOf(input.receipt.fields.payment_reference),
        beneficiary: strOf(input.receipt.fields.beneficiary),
        originAccount: strOf(input.receipt.fields.origin_account),
      }
    : null;

  const usable = (b: ProposedBill) => b.state !== "no_ingreso" && b.state !== "otro_receptor";
  const paidByAgent = r2(bills.filter((b) => usable(b) && b.paidByAgent && !b.isAgent).reduce((s, b) => s + b.total, 0) + (pedimento?.total ?? 0));
  const agentFees = r2(bills.filter((b) => usable(b) && b.isAgent).reduce((s, b) => s + b.total, 0));
  const charges = r2(paidByAgent + agentFees);
  const advance = receipt?.amount ?? account?.advances ?? null;
  const balance = advance == null ? null : r2(advance - charges);
  const phxccDiff = account?.phxcc == null ? null : r2(account.phxcc - paidByAgent);

  if (!agent) warnings.push("No se encontró la factura del agente (cuenta de gastos en XML).");
  if (!pedimento) warnings.push("No se encontró el pedimento pagado.");
  if (pedimento && pedimento.number && account?.pedimento && pedimento.number.replace(/\D/g, "").slice(-7) !== account.pedimento.replace(/\D/g, "").slice(-7)) {
    warnings.push(`La cuenta de gastos es del pedimento ${account.pedimento} y el pedimento leído es ${pedimento.number}.`);
  }
  if (receipt && account?.advances != null && receipt.amount != null && Math.abs(receipt.amount - account.advances) > 0.5) {
    warnings.push("El comprobante del anticipo no coincide con los anticipos que dice la cuenta de gastos.");
  }
  if (receipt?.currency && receipt.currency !== "MXN") warnings.push("El comprobante del anticipo no está en pesos.");
  return { agent, bills, pedimento, account, receipt, paidByAgent, agentFees, charges, balance, phxccDiff, warnings };
}

/** Partida propuesta para cada renglón de la SIPL: la de descripción más parecida; si no, la de mayor valor. */
export function suggestPartida(lineText: string, partidas: Partida[]): number | null {
  if (!partidas.length) return null;
  const words = (s: string) => new Set(norm(s).split(/[^A-Z0-9]+/).filter((w) => w.length > 3));
  const lw = words(lineText);
  let best: Partida | null = null;
  let score = 0;
  for (const p of partidas) {
    const pw = words(p.description);
    const s = [...lw].filter((w) => pw.has(w)).length;
    if (s > score) [best, score] = [p, s];
  }
  if (best) return best.seq;
  const main = [...partidas].sort((a, b) => (b.customsValue ?? 0) - (a.customsValue ?? 0))[0];
  return main.seq;
}
