import { describe, expect, it } from "vitest";
import { parseCfdi, uuidsIn } from "./cfdi";
import { buildExpenseAccount, classifyPdf, docTypeFor, fractionCode, guessExpenseType, partidasOf, pedimentoIn, suggestPartida } from "./expense-account";

// Datos inventados (RFC y UUID de ejemplo).
const U1 = "11111111-2222-3333-4444-555555555555";
const U2 = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";
const U3 = "99999999-8888-7777-6666-555555555555";
const xml = (o: { uuid: string; rfc: string; name: string; serie?: string; folio: string; sub: string; iva: string; total: string; conceptos: string; ret?: string; tipo?: string; receptor?: string }) => `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" ${o.serie ? `Serie="${o.serie}"` : ""} Folio="${o.folio}" Fecha="2026-06-25T10:00:00" SubTotal="${o.sub}" Moneda="MXN" TipoCambio="1" Total="${o.total}" TipoDeComprobante="${o.tipo ?? "I"}" MetodoPago="PPD">
  <cfdi:Emisor Rfc="${o.rfc}" Nombre="${o.name}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="EJE010101AB1" Nombre="${o.receptor ?? "MAYA STONE IMPORTS"}" UsoCFDI="G03"/>
  <cfdi:Conceptos>${o.conceptos}</cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="${o.iva}"${o.ret ? ` TotalImpuestosRetenidos="${o.ret}"` : ""}><cfdi:Traslados><cfdi:Traslado Base="${o.sub}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${o.iva}"/></cfdi:Traslados></cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="${o.uuid.toLowerCase()}"/></cfdi:Complemento>
</cfdi:Comprobante>`;
const concepto = (d: string, imp: string, iva: string) =>
  `<cfdi:Concepto ClaveProdServ="78141800" Cantidad="1" ClaveUnidad="E48" Descripcion="${d}" ValorUnitario="${imp}" Importe="${imp}" ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="${imp}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${iva}"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>`;

const AGENTE = xml({ uuid: U1, rfc: "AAA010101AAA", name: "AGENCIA ADUANAL EJEMPLO", serie: "C", folio: "100", sub: "1000.00", iva: "160.00", total: "1160.00", conceptos: concepto("Honorarios", "1000.00", "160.00") });
const TERMINAL = xml({ uuid: U2, rfc: "TTT010101TTT", name: "TERMINAL EJEMPLO &amp; CIA", serie: "A", folio: "55", sub: "500.00", iva: "80.00", total: "580.00", conceptos: concepto("Maniobras", "300.00", "48.00") + concepto("Almacenaje", "200.00", "32.00") });

describe("cfdi", () => {
  it("lee emisor, folio, importes y conceptos", () => {
    const c = parseCfdi(TERMINAL)!;
    expect(c.uuid).toBe(U2);
    expect(c.number).toBe("A-55");
    expect(c.issuer).toEqual({ rfc: "TTT010101TTT", name: "TERMINAL EJEMPLO & CIA" });
    expect([c.subtotal, c.ivaTransferred, c.total, c.ivaRate]).toEqual([500, 80, 580, 0.16]);
    expect(c.concepts.map((x) => [x.description, x.amount, x.taxable, x.iva])).toEqual([["Maniobras", 300, true, 48], ["Almacenaje", 200, true, 32]]);
    expect(c.date).toBe("2026-06-25");
  });
  it("rechaza lo que no es CFDI timbrado", () => {
    expect(parseCfdi("<x/>")).toBeNull();
    expect(parseCfdi(TERMINAL.replace(/<tfd:[^>]+>/, ""))).toBeNull();
  });
  it("encuentra folios fiscales en texto", () => {
    expect(uuidsIn(`Folio fiscal ${U1.toLowerCase()} y ${U1}`)).toEqual([U1]);
  });
});

describe("clasificar PDF", () => {
  const xmls = new Set([U1, U2]);
  it("pedimento pagado vs borrador", () => {
    const base = "PEDIMENTO NUM. PEDIMENTO: 26 81 3667 1234567 MAYA STONE IMPORTS CUADRO DE LIQUIDACION DTA 462";
    expect(classifyPdf(base + " ***PAGO ELECTRÓNICO***", xmls)).toEqual({ kind: "pedimento", pedimento: "26 81 3667 1234567" });
    expect(classifyPdf(base + " ACUSE NO VALIDO", xmls).kind).toBe("pedimento_borrador");
  });
  it("cuenta de gastos, comprobante, PDF de un XML y factura sin XML", () => {
    expect(classifyPdf(`MAYA STONE IMPORTS Cuenta De Gastos UUID: ${U1} Pedimento: 1234567`, xmls)).toMatchObject({ kind: "cuenta_gastos", uuid: U1 });
    expect(classifyPdf("Transferencia Interbancaria SPEI Nombre del Ordenante: MAYA STONE IMPORTS Beneficiario: AGENCIA Importe: $1,000.00", xmls).kind).toBe("comprobante_pago");
    expect(classifyPdf(`FACTURA MAYA STONE IMPORTS FOLIO FISCAL ${U2.toLowerCase()} total 580`, xmls)).toEqual({ kind: "cfdi_pdf", uuid: U2 });
    expect(classifyPdf(`FACTURA MAYA STONE IMPORTS FOLIO FISCAL ${U3} total 580`, xmls)).toEqual({ kind: "factura_sin_xml", uuid: U3 });
  });
  it("otro cliente, sin texto y otros de MAYA", () => {
    expect(classifyPdf("Transferencia a favor de OTRA EMPRESA SA importe 910,395.00 referencia 26A0710", xmls).kind).toBe("otro_cliente");
    expect(classifyPdf("   ", xmls).kind).toBe("sin_texto");
    expect(classifyPdf("BILL OF LADING consignee MAYA STONE IMPORTS", xmls)).toMatchObject({ kind: "otro_maya", docType: "bl" });
    expect(classifyPdf("DOCUMENTO DE OPERACION PARA DESPACHO ADUANERO RFC EJE010101AB1 contenedor ABCU1234567", xmls).kind).toBe("otro_cliente");
    expect(classifyPdf("DOCUMENTO DE OPERACION PARA DESPACHO ADUANERO RFC EJE010101AB1", xmls, { mayaRfcs: ["EJE010101AB1"] }).kind).toBe("otro_maya");
    expect(classifyPdf("DOCUMENTO DE OPERACION PARA DESPACHO ADUANERO contenedor ABCU 1234567", xmls, { refs: ["ABCU1234567"] }).kind).toBe("otro_maya");
    expect(docTypeFor({ kind: "otro_cliente" })).toBeUndefined();
    expect(docTypeFor({ kind: "otro_maya", docType: null })).toBeNull();
    expect(docTypeFor({ kind: "cfdi_pdf" })).toBe("factura_gasto");
  });
  it("número de pedimento y fracción", () => {
    expect(pedimentoIn("NUM. PEDIMENTO: 26 81 3667   6000001")).toBe("26 81 3667 6000001");
    expect(fractionCode("68029101")).toBe("6802.91.01");
    expect(fractionCode("6802.91.01")).toBe("6802.91.01");
    expect(fractionCode("68")).toBeNull();
  });
});

describe("armar la cuenta de gastos", () => {
  const ped = {
    docId: "p1",
    fields: {
      pedimento_number: { value: "26 81 3667 1234567" }, customs_cleared_on: { value: "2026-06-24" }, pedimento_exchange_rate: { value: 17.5 },
      dta: { value: 462 }, prv: { value: 330 }, igi: { value: 329 }, iva_importacion: { value: 1000 }, iva_prv: { value: 53 }, total_contribuciones: { value: 2174 },
      partidas: { value: [{ secuencia: 1, fraccion: "68029101", descripcion: "LOSAS DE MARMOL BRECCIA", tasa_igi: 0, igi: 0, valor_aduana: 800000 }, { secuencia: 2, fraccion: "68029101", descripcion: "MUESTRAS", tasa_igi: 15, igi: 329, valor_aduana: 2000 }] },
    },
  };
  const build = (extra: Partial<Parameters<typeof buildExpenseAccount>[0]> = {}) =>
    buildExpenseAccount({
      cfdis: [{ docIds: ["x1"], cfdi: parseCfdi(AGENTE)!, accountDoc: true }, { docIds: ["x2", "x3"], cfdi: parseCfdi(TERMINAL)!, accountDoc: false }],
      pdfInvoices: [],
      registered: {},
      pedimento: ped,
      account: { docId: "c1", fields: { phxcc_total: { value: 2754 }, anticipos_total: { value: 5000 }, pedimento_number: { value: "1234567" } } },
      receipt: { docId: "r1", fields: { payment_date: { value: "2026-06-24" }, payment_amount: { value: 5000 }, payment_currency: { value: "MXN" } } },
      mayaRfcs: [],
      ...extra,
    });
  it("agente, facturas pagadas por el agente y saldo a favor", () => {
    const a = build();
    expect(a.agent?.rfc).toBe("AAA010101AAA");
    expect(a.bills.map((b) => [b.number, b.isAgent, b.paidByAgent, b.state])).toEqual([["C-100", true, false, "nueva"], ["A-55", false, true, "nueva"]]);
    expect(a.pedimento).toMatchObject({ dta: 462, prv: 330, igi: 329, iva: 1053, other: 0, total: 2174 });
    expect(a.paidByAgent).toBe(2754); // 580 + 2174
    expect(a.charges).toBe(3914); // + 1160
    expect(a.balance).toBe(1086);
    expect(a.phxccDiff).toBe(0);
    expect(a.warnings).toEqual([]);
  });
  it("ya registradas, retenciones, otro receptor y elecciones", () => {
    const ret = parseCfdi(xml({ uuid: U3, rfc: "FFF010101FFF", name: "FLETES", folio: "9", sub: "100.00", iva: "16.00", ret: "4.00", total: "112.00", conceptos: concepto("Flete terrestre", "100.00", "16.00") }))!;
    const otro = parseCfdi(xml({ uuid: "12345678-1234-1234-1234-123456789012", rfc: "FFF010101FFF", name: "FLETES", folio: "10", sub: "1.00", iva: "0.16", total: "1.16", conceptos: concepto("X", "1.00", "0.16"), receptor: "OTRA EMPRESA" }))!;
    const a = build({
      cfdis: [{ docIds: ["x1"], cfdi: parseCfdi(AGENTE)!, accountDoc: true }, { docIds: ["x2"], cfdi: parseCfdi(TERMINAL)!, accountDoc: false }, { docIds: ["x4"], cfdi: ret, accountDoc: false }, { docIds: ["x5"], cfdi: otro, accountDoc: false }],
      registered: { [U2]: "GA-7" },
      choices: { types: { [U3]: "seguro" }, paidBy: { [U2]: false } },
    });
    expect(a.bills.find((b) => b.key === U2)).toMatchObject({ state: "registrada", registeredFolio: "GA-7", paidByAgent: false });
    expect(a.bills.find((b) => b.key === U3)).toMatchObject({ state: "retencion", expenseType: "seguro", withheld: 4 });
    expect(a.bills.find((b) => b.number === "10")?.state).toBe("otro_receptor");
  });
  it("avisa cuando falta el pedimento o no coincide", () => {
    expect(build({ pedimento: null }).warnings).toContain("No se encontró el pedimento pagado.");
    const w = build({ account: { docId: "c1", fields: { pedimento_number: { value: "7654321" }, anticipos_total: { value: 4000 } } } }).warnings;
    expect(w.some((x) => x.includes("7654321"))).toBe(true);
    expect(w.some((x) => x.includes("no coincide con los anticipos"))).toBe(true);
  });
  it("tipo de gasto y partida propuestos", () => {
    expect(guessExpenseType(["Honorarios"], true)).toBe("agente_aduanal");
    expect(guessExpenseType(["Flete León"], false)).toBe("flete_terrestre");
    expect(guessExpenseType(["Seguro de carga"], false)).toBe("seguro");
    const parts = partidasOf(ped.fields.partidas);
    expect(parts[1]).toMatchObject({ seq: 2, fraction: "6802.91.01", rate: 15, igi: 329 });
    expect(suggestPartida("Breccia Damascata Honed 2cm", parts)).toBe(1);
    expect(suggestPartida("Muestras", parts)).toBe(2);
    expect(suggestPartida("Zzz", parts)).toBe(1);
  });
});
