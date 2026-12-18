import { describe, expect, it } from "vitest";
import { toCurrency, toDate, toDimensions, toNumber, toPoStatus, toThicknessMm } from "./parse";
import { TEMPLATES, templateByCode } from "./templates";
import { validateRows } from "./validate";

// Encabezados reales de las exportaciones de SPS (solo estructura; los datos de prueba son inventados).
const SPS_HEADERS: Record<string, string[]> = {
  productos: ["ID", "Product Name", "SKU", "Kind", "Alternate Name", "Type", "Category", "Sub Category", "Groups", "Finish", "Base Colors", "Origin", "Thickness", "Family", "Series Name", "UOM Group", "Units of Measure", "Weight", "Product Size", "Product is NonSerialized", "Product is Indivisible", "Product is Manufactured", "Notes", "Special Instructions", "Disclaimer", "Status", "CreatedBy", "CreatedOn", "GL Inventory Link Account", "GL Income Account", "GL Expense Account", "Safety Stock", "Reorder Qty", "Lead Time", "Assigned Bin", "Preferred Supplier", "Generic Name", "Generic SKU", "Purchasing Units", "Supplier Cost", "AVG Est Cost", "Default Length", "Default Width", "Alternate UOM1", "Alternate UOM2", "Alternate UOM3", "Alternate UOM4", "Alternate UOM5", "Alternate UOM6", "Minimum Picking Unit", "Product is New Arrival", "Hide on Website", "Is Feature Product", "Web Name", "Website Description", "RET", "Price Range"],
  inventario: ["Product", "SKU", "Generic SKU", "Type", "Category", "Sub Category", "Group", "Kind", "Serial#", "BarcodeID", "Block", "Bundle", "Supp Num", "IDFour", "IDFive", "Supp BarcodeID", "Bin", "Dimensions", "Instock Qty", "Available Slabs", "Available Quantity", "Units", "Supplier", "Unit FOB Cost", "Unit Landed Cost", "Asset Value", "Location", "Slab Status", "Customer Ref", "Notes", "Remnant", "Received Date"],
  clientes: ["Customer Name", "Customer ID", "Code", "Customer Type", "Contact Name", "Print Name", "Parent Customer", "Referred By", "Status", "Delivery Instructions", "Collection Notes", "Internal Notes", "Phone1", "Phone2", "Mobile", "Fax", "Email", "Accounting Email", "Website", "Bill To Address", "Bill To Address2", "Bill To City", "Bill To State", "Bill To Zip", "Bill To County", "Bill To Country", "Ship To Address", "Ship To Address2", "Ship To City", "Ship To State", "Ship To Zip", "Ship To County", "Ship To Country", "Parent Location", "Division", "MultiLocation", "Generic", "Route", "Customer Zone", "Primary Sales Person", "Secondary Sales Person", "Project Manager", "Price Level", "Secondary Price Level", "Payment Terms", "Sales Tax", "Tax Exempt", "Tax Exempt Reason", "Exempt Certificate No", "Exempt Expiry Date", "Use Tax", "Use Tax Account", "Default Fulfillment Method", "Project Type", "End Use Segment", "How Did You Hear About Us", "Preferred Way Of Sending Documents", "No of Days for Hold", "Currency", "Customer Since", "EIN Number", "Language", "IsPoRequired", "Credit Limit", "Sales Alert Note", "Sales Lock Note", "Grace Period"],
  ordenes_compra: ["P.O.#", "Created by", "Date", "Req. ShipDate", "ETA Date", "Age", "Supplier SO#", "Inventory Supplier", "Supplier Type", "Container#", "Customer Reference", "Payment Terms", "SO #", "Job Name", "Status", "Purchase Location", "Ship To", "Foreign Total", "Total", "Approval Status", "No. of Inv", "Internal Notes", "Printed Notes"],
  anticipos: ["Receipt#", "Type", "Days", "Loc", "Customer", "Date", "Check/Ref No.", "Method", "Advance Ref#", "Amount in HC", "Amount", "App. Amt.", "Balance", "Dep#/Bank", "Rec. On", "Memo"],
  cxc: ["Customer", "Customer Code", "Sales Lock Note", "Contact Number", "Cust. Sales Rep", "Cust. Type", "Cust.Terms", "0 - 30", "31 - 60", "61 - 90", "Over90", "Balance Due"],
  cxp: ["Party Name", "Code", "Type", "Location", "Consignment", "Payment on Hold", "Transaction #", "Invoice #", "Invoice Date", "Due Date", "Past Due(days)", "Current", "1 - 30", "31 - 60", "61 - 90", "Over 90", "Balance Due"],
};
// Encabezados de las pantallas de SPS (lista y formulario) al 18-dic-2026; se confirman con el Excel en la Fase 6.
const SPS_SCREEN_HEADERS: Record<string, string[]> = {
  proveedores: ["Name", "Code", "Contact Name", "Type", "Currency", "Address", "Country", "Phones", "Email Address", "RFC Number", "Pmt.Terms", "Location", "Status"],
  sipl_transito: ["SIPL#", "P.O.#", "Entry Dt.", "Invoice#", "PaymentTerms", "Supplier SO#", "Container#", "Supplier", "Ship To", "Ship Dt.", "Status", "ETA Dt.", "SIPL Status", "Freight Forwarder", "Received Dt.", "Amount", "Balance Due"],
  transito_lineas: ["Product", "SKU", "PO#", "PO Date", "PO ETA Date", "Supplier SO#", "SIPL#", "Slabs", "Quantity", "Units", "Location", "Supplier", "Freight Forwarder", "Ship Date", "Port ETA Date", "ETA Date", "Container#", "Vessel", "Customer/Loc/SO Ref.", "Status", "Supp./Pur. Note"],
  pagos_proveedor: ["Payment Date", "Type", "Payee", "Print on Check As", "Check/Ref No.#", "Check/Ref. Date", "Bank", "Payment Method", "Memo", "Payment Amt.in HC", "Payment Amt.", "Applied Amt.", "Unapplied Balance"],
  notas_credito_proveedor: ["Sup. Return#", "Sup. Credit Memo#", "Date", "Sup. Invoice#", "P.O.#", "Container#", "Supplier", "Ship To", "Status", "Amount", "Balance Due"],
};
const QUALITY = ["placas_completas", "placas_ubicacion", "placas_cliente", "clientes_duplicados", "clientes_completos", "oc_resueltas", "anticipos_conciliados", "residuos", "saldos_migracion", "cxp_antiguas"];

describe("conversión de valores de SPS", () => {
  it("números con símbolos", () => {
    expect(toNumber("Mx$773,085.50")).toBe(773085.5);
    expect(toNumber("$40,370.00")).toBe(40370);
    expect(toNumber("(1,200.00)")).toBe(-1200);
    expect(toNumber("-0.01")).toBe(-0.01);
    expect(toNumber("")).toBeNull();
  });
  it("fechas, monedas, medidas, espesor y estatus de OC", () => {
    expect(toDate("10/30/2026")).toBe("2026-10-30"); expect(toDate("Dec 3, 2026")).toBe("2026-12-03"); expect(toDate("Jan 9, 2027")).toBe("2027-01-09");
    expect(toDate(new Date("2025-02-28T00:00:00Z"))).toBe("2025-02-28");
    expect(toCurrency("USD - USD")).toBe("USD");
    expect(toCurrency("MXN - Mexican")).toBe("MXN"); expect(toCurrency("Mexican")).toBe("MXN"); expect(toCurrency("Euro")).toBe("EUR"); expect(toCurrency("USD")).toBe("USD");
    expect(toDimensions("325 x 200")).toEqual({ length: 325, width: 200 });
    expect(toThicknessMm("2CM")).toBe(20);
    expect(toThicknessMm("18MM")).toBe(18);
    expect(toPoStatus("73% Fulfilled - ")).toEqual({ pct: 73, stage: null });
    expect(toPoStatus("Pending - In Transit")).toEqual({ pct: 0, stage: "in_transit" });
  });
});

describe("plantillas de importación", () => {
  it("todas las columnas existen en SPS (Excel real o, si aún no se exporta, su pantalla)", () => {
    for (const t of TEMPLATES) {
      const headers = (t.headersFrom === "excel" ? SPS_HEADERS : SPS_SCREEN_HEADERS)[t.code];
      expect(headers, t.code).toBeDefined();
      for (const f of t.fields) expect(headers, `${t.code}: ${f.source}`).toContain(f.source);
    }
  });
  it("cada revisión apunta a un indicador de calidad existente", () => {
    for (const t of TEMPLATES) for (const c of t.checks) if (c.quality) expect(QUALITY, `${t.code}.${c.code}`).toContain(c.quality);
  });

  it("productos: tipos, unidades y placas incompletas", () => {
    const t = templateByCode("productos")!;
    const r = validateRows(t, [
      { "Product Name": "MÁRMOL DE PRUEBA PULIDO", SKU: "X-001", Type: "SLAB", Kind: "Stock", Finish: "Polished", Origin: "Italy", Thickness: "2CM", "Units of Measure": "SQM", RET: "4,500.00" },
      { "Product Name": "PLACA SIN DATOS", SKU: "X-002", Type: "SLAB", Kind: "Non Stock", "Units of Measure": "SQM" },
      { "Product Name": "LLAVE DE PRUEBA", SKU: "X-003", Type: "ACCESORIES", "Units of Measure": "EA" },
      { "Product Name": "REPETIDO", SKU: "X-003", Type: "ACCESORIES", "Units of Measure": "EA" },
    ], SPS_HEADERS.productos);
    expect(r.missingColumns).toEqual([]);
    expect(r.rows[0]).toMatchObject({ product_type: "placa", stock_kind: "existencia", finish: "Pulido", thickness_mm: 20, unit: "M2", list_price: 4500 });
    expect(r.rows[2]).toMatchObject({ product_type: "accesorio", unit: "PZA" });
    expect(r.byQuality.placas_completas).toBe(1);
    expect(r.byCheck.clave_repetida).toBe(1);
    expect(r.valid).toBe(2);
  });

  it("inventario: ubicación y placas de cliente sin pedido", () => {
    const r = validateRows(templateByCode("inventario")!, [
      { Product: "MÁRMOL DE PRUEBA", SKU: "X-001", Type: "SLAB", "Serial#": "9001-1", Bin: "R-01", Dimensions: "325 x 200", "Instock Qty": 6.5, Units: "SQM", "Unit FOB Cost": 2000, "Unit Landed Cost": 2400, Location: "MSI" },
      { Product: "MÁRMOL DE PRUEBA", SKU: "X-001", Type: "SLAB", "Serial#": "9001-2", Dimensions: "325 x 200", "Instock Qty": 6.5, Units: "SQM", Location: "MSI", "Customer Ref": "CLIENTE DE PRUEBA" },
      { Product: "MÁRMOL DE PRUEBA", SKU: "X-001", Type: "SLAB", "Serial#": "9001-3", Bin: "R-02", Dimensions: "325 x 200", "Instock Qty": 6.5, Units: "SQM", Location: "MSI", "Customer Ref": "CLIENTE DE PRUEBA", "Slab Status": "ONSO" },
    ]);
    expect(r.rows[0]).toMatchObject({ warehouse: "LEON", unit: "M2", dimensions: { length: 325, width: 200 } });
    expect(r.byQuality.placas_ubicacion).toBe(1);
    expect(r.byQuality.placas_cliente).toBe(1);
  });

  it("clientes: duplicados por moneda y RFC inválido", () => {
    const r = validateRows(templateByCode("clientes")!, [
      { "Customer Name": "CONSTRUCTORA EJEMPLO", "Customer ID": "1", Currency: "MXN - Mexican", "EIN Number": "CEJ010101AB1", "Customer Type": "Custom Builder", "Primary Sales Person": "Vendedora Uno" },
      { "Customer Name": "CONSTRUCTORA EJEMPLO USD", "Customer ID": "2", Currency: "USD - USD", "EIN Number": "CEJ010101AB1", "Primary Sales Person": "Pool" },
      { "Customer Name": "OTRO CLIENTE", "Customer ID": "3", Currency: "MXN - Mexican", "EIN Number": "12345" },
    ]);
    expect(r.rows[0]).toMatchObject({ account_type: "constructor", currency: "MXN" });
    expect(r.byQuality.clientes_duplicados).toBe(1);
    expect(r.byCheck.rfc_invalido).toBe(1);
    expect(r.byCheck.sin_vendedor).toBe(2);
  });

  it("órdenes de compra, anticipos, CxC y CxP", () => {
    const oc = validateRows(templateByCode("ordenes_compra")!, [
      { "P.O.#": "1", Date: "2026-10-01", "Inventory Supplier": "PROVEEDOR DE PRUEBA", Status: "91% Fulfilled - Received", Total: "Mx$100.00" },
      { "P.O.#": "2", Date: "2024-01-01", "Inventory Supplier": "PROVEEDOR DE PRUEBA", Status: "Pending - ", Total: "Mx$0.00" },
    ]);
    expect(oc.byQuality.oc_resueltas).toBe(2);
    const ant = validateRows(templateByCode("anticipos")!, [{ "Receipt#": "1", Customer: "CLIENTE DE PRUEBA", Date: "2024-01-01", Amount: "1,000.00", Balance: "1,000.00" }]);
    expect(ant.byCheck.anticipo_viejo).toBe(1);
    const cxc = validateRows(templateByCode("cxc")!, [
      { Customer: "A", "Customer Code": "1", "Balance Due": -500 },
      { Customer: "B", "Customer Code": "2", "Balance Due": 0.4 },
    ]);
    expect(cxc.byQuality.anticipos_conciliados).toBe(1);
    expect(cxc.byQuality.residuos).toBe(1);
    const cxp = validateRows(templateByCode("cxp")!, [
      { "Party Name": "AGENCIA DE PRUEBA", "Transaction #": 10, "Past Due(days)": 120, "Balance Due": 50 },
      { "Party Name": "AGENCIA DE PRUEBA", "Balance Due": 50 },
    ]);
    expect(cxp.total).toBe(1);
    expect(cxp.byQuality.cxp_antiguas).toBe(1);
  });

  it("proveedores: moneda escrita como en SPS, RFC y duplicados", () => {
    const r = validateRows(templateByCode("proveedores")!, [
      { Name: "PROVEEDOR DE PRUEBA SA DE CV", Currency: "Mexican", "RFC Number": "PPR010101AB1", "Pmt.Terms": "C.O.D", Location: "MSI" },
      { Name: "Proveedor de Prueba S.A. de C.V.", Currency: "Mexican" },
      { Name: "CANTERAS DE EJEMPLO ITALIA", Currency: "Euro", "Pmt.Terms": "70% Advance - 30% Upon Shipping Notice" },
      { Name: "SIN MONEDA", Currency: "" },
    ], SPS_SCREEN_HEADERS.proveedores);
    expect(r.missingColumns).toEqual([]);
    expect(r.rows[0]).toMatchObject({ currency: "MXN", supplier_terms: "contado", warehouse: "LEON" });
    expect(r.rows[2]).toMatchObject({ currency: "EUR", supplier_terms: "70% Advance - 30% Upon Shipping Notice" });
    expect(r.byCheck.posible_duplicado).toBe(1);
    expect(r.byCheck.mx_sin_rfc).toBe(1);
    expect(r.byCheck.obligatorio).toBe(1);
  });

  it("SIPL sin recibir y material en tránsito", () => {
    const s = validateRows(templateByCode("sipl_transito")!, [
      { "SIPL#": "9001", "P.O.#": "9001", "Entry Dt.": "Dec 3, 2026", Supplier: "PROVEEDOR DE PRUEBA", "Ship Dt.": "Oct 30, 2026", "ETA Dt.": "Jan 9, 2027", "SIPL Status": "On the water", "Container#": "ABCU1234567 || ABCU7654321", Amount: "Mx$20,296.98", "Balance Due": "Mx$0.00" },
      { "SIPL#": "9002", Supplier: "PROVEEDOR DE PRUEBA", "Entry Dt.": "Feb 24, 2024", "SIPL Status": "At Port", Amount: "Mx$1,000.00" },
    ]);
    expect(s.rows[0]).toMatchObject({ transit_status: "en_el_mar", amount_mxn: 20296.98, eta: "2027-01-09" });
    expect(s.byCheck.sin_contenedor).toBe(1);
    expect(s.byCheck.sin_oc).toBe(1);
    expect(s.byCheck.vieja_sin_recibir).toBe(1);
    const l = validateRows(templateByCode("transito_lineas")!, [
      { Product: "MÁRMOL DE PRUEBA 2CM", SKU: "X-001", "SIPL#": "9001", Slabs: 12, Quantity: "229.38", Units: "SQM", Location: "MSI" },
      { Product: "MÁRMOL DE PRUEBA 2CM", SKU: "X-001", "SIPL#": "9001", Quantity: "29.00", Units: "SQM" },
    ]);
    expect(l.rows[0]).toMatchObject({ unit: "M2", quantity: 229.38, warehouse: "LEON" });
    expect(l.byCheck.sin_placas).toBe(1);
  });

  it("anticipos a proveedor y notas de crédito: solo lo que tiene saldo", () => {
    const p = validateRows(templateByCode("pagos_proveedor")!, [
      { "Payment Date": "12/18/2026", Type: "Vendor", Payee: "AGENCIA DE PRUEBA", "Check/Ref No.#": "7", "Payment Amt.": "$15,472.89", "Applied Amt.": "", "Unapplied Balance": "$15,472.89" },
      { "Payment Date": "12/17/2026", Type: "Vendor", Payee: "AGENCIA DE PRUEBA", "Payment Amt.": "Mx$346.17", "Applied Amt.": "Mx$346.17", "Unapplied Balance": "Mx$0.00" },
      { "Payment Date": "01/10/2026", Type: "Vendor", Payee: "PROVEEDOR VIEJO DE PRUEBA", "Payment Amt.": "Mx$100.00", "Unapplied Balance": "Mx$100.00" },
    ]);
    expect(p.total).toBe(2);
    expect(p.rows[0]).toMatchObject({ balance: 15472.89 });
    expect(p.byCheck.anticipo_viejo).toBe(1);
    const n = validateRows(templateByCode("notas_credito_proveedor")!, [
      { "Sup. Return#": "9001 - R1", Date: "Dec 9, 2026", "Sup. Invoice#": "9001", Supplier: "PROVEEDOR DE PRUEBA", Amount: "- Mx$1,000.00", "Balance Due": "Mx$400.00" },
      { "Sup. Return#": "9002 - R1", Date: "Feb 25, 2026", "Sup. Invoice#": "9002", Supplier: "PROVEEDOR DE PRUEBA", Amount: "- Mx$500.00", "Balance Due": "Mx$0.00" },
    ]);
    expect(n.total).toBe(1);
    expect(n.rows[0]).toMatchObject({ amount: -1000, balance: 400 });
  });
});
