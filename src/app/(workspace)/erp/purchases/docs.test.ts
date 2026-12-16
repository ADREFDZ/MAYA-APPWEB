import { describe, expect, it } from "vitest";
import { guessDocType } from "./shared";

const ALL = ["bl", "factura_comercial", "packing_list", "certificado_origen", "seguro", "aviso_arribo", "pedimento", "cuenta_gastos", "fotos_carga"];

describe("guessDocType (tipo probable por el nombre del archivo)", () => {
  it("reconoce los nombres que usan proveedores y agentes", () => {
    expect(guessDocType("BL_H_110679_8918.pdf", ALL)).toBe("bl");
    expect(guessDocType("ESC2618402A_Invoice_Packing_List_8919.xls", ALL)).toBe("packing_list");
    expect(guessDocType("ESC2618402A_Invoice.pdf", ALL)).toBe("factura_comercial");
    expect(guessDocType("Pedimento 26 47 3456.pdf", ALL)).toBe("pedimento");
    expect(guessDocType("FOTOS_CARGA_DE_CNTDR_8537.zip", ALL)).toBe("fotos_carga");
    expect(guessDocType("Arrival notice CMAU.pdf", ALL)).toBe("aviso_arribo");
    expect(guessDocType("Certificate of origin.pdf", ALL)).toBe("certificado_origen");
  });
  it("si no reconoce el nombre o el tipo no está activo, no adivina", () => {
    expect(guessDocType("20260918123026_001_6918.pdf", ALL)).toBeNull();
    expect(guessDocType("BL_123.pdf", ["factura_comercial"])).toBeNull();
  });
});
